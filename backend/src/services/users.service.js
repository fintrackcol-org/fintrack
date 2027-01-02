import { withTransaction } from '../config/db.js';
import { isAdminEmail } from '../config/env.js';
import { ACCEPTED_LEGAL_VERSIONS } from '../config/legal.js';
import { AppError } from '../errors/app-error.js';
import { findCurrentConsentVersion, findDataConsent, insertDataConsent } from '../repositories/data-consent.repository.js';
import { deleteInsights } from '../repositories/insights.repository.js';
import { acceptTerms, findUserById, hasMoneyData, lockUserById, updateUserProfile } from '../repositories/users.repository.js';
import { t, withRegion } from '../i18n/index.js';

/**
 * @typedef {object} Profile
 * @property {string} id
 * @property {string} email
 * @property {string|null} name Nombre visible; `null` si no lo ha puesto.
 * @property {string} timezone
 * @property {boolean} termsAccepted Si aceptó la versión vigente de los términos y la privacidad.
 * @property {string} country País donde está ahora (ISO 3166).
 * @property {string} currency Moneda principal (ISO 4217): la de todos sus montos y totales.
 * @property {string} language Idioma de la app.
 * @property {boolean} dataConsent Si el permiso «Ayúdanos a mejorar Rinde» vale hoy para la analítica (E0-15 R13).
 * @property {string|null} dataConsentVersion Versión del texto que aceptó; `null` si no vale.
 * @property {string} dataConsentRevision Revisión del permiso guardado; `"0"` si nunca ha respondido.
 */

/**
 * Una vaca o un negocio lleva todos sus montos en una moneda (RIN-012). Mientras no se conviertan,
 * alguien con otra moneda principal no entra ni registra plata ahí: se sumarían pesos con dólares.
 * @param {{ currency?: string|null }} group Vaca o negocio (`currency` nulo: sin moneda fija aún).
 * @param {{ currency?: string }|null} user
 * @param {(currency: string) => string} message Texto para quien no puede entrar.
 * @returns {void}
 * @throws {AppError} 409 `CURRENCY_MISMATCH`.
 */
export function assertSameCurrency(group, user, message) {
  if (group.currency && user?.currency && user.currency !== group.currency) {
    throw new AppError(409, 'CURRENCY_MISMATCH', message(group.currency));
  }
}

/**
 * Perfil público a partir del registro de la base (sin el hash de la contraseña).
 * @param {import('../repositories/users.repository.js').UserRecord} user
 * @param {import('pg').PoolClient} [db] La transacción en curso, si la hay.
 * @returns {Promise<Profile>}
 */
async function toProfile(user, db) {
  const consent = await findDataConsent(user.id, db);
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    timezone: user.timezone,
    isAdmin: isAdminEmail(user.email),
    termsAccepted: ACCEPTED_LEGAL_VERSIONS.includes(user.termsVersion),
    country: user.country,
    currency: user.currency,
    language: user.language,
    dataConsent: consent?.effective ?? false,
    dataConsentVersion: consent?.effective ? consent.version : null,
    dataConsentRevision: consent?.revision ?? '0',
  };
}

/** @returns {AppError} 401: el token es válido pero la cuenta ya no existe. */
function accountGone() {
  return new AppError(401, 'UNAUTHORIZED', t('Token inválido o ausente'));
}

/**
 * Corre `fn` en el idioma y la moneda guardados de otra persona: un aviso de una vaca o un negocio
 * se escribe para quien lo recibe, no para quien hizo algo. Sin el usuario, español con pesos.
 * @template T
 * @param {string} userId
 * @param {() => T} fn
 * @returns {Promise<Awaited<T>>}
 */
export async function asUser(userId, fn) {
  const user = await findUserById(userId).catch(() => null);
  return withRegion(user ?? {}, fn);
}

/**
 * Devuelve el perfil público del usuario autenticado.
 * @param {string} userId
 * @returns {Promise<Profile>}
 */
export async function getProfile(userId) {
  const user = await findUserById(userId);
  if (!user) throw accountGone();
  return toProfile(user);
}

/**
 * Cambia el nombre visible, el país, la moneda principal o el idioma del usuario autenticado. La
 * moneda principal solo cambia mientras no haya ningún monto guardado (`hasMoneyData`): si no, se
 * leería en otra moneda. Nada histórico se convierte. Quien viaja cambia el país, no la moneda.
 * @param {string} userId
 * @param {{ name?: string|null, country?: string, currency?: string, language?: string }} changes Datos ya validados.
 * @returns {Promise<Profile>}
 */
export async function updateProfile(userId, changes) {
  if (changes.currency) {
    const current = await findUserById(userId);
    if (!current) throw accountGone();
    if (current.currency !== changes.currency && (await hasMoneyData(userId))) {
      throw new AppError(409, 'CURRENCY_LOCKED', t('Ya tienes datos en {currency}: tu moneda principal no se puede cambiar', { currency: current.currency }));
    }
  }
  const user = await updateUserProfile(userId, changes);
  if (!user) throw accountGone();
  // Las recomendaciones guardadas están en el idioma y la moneda de antes: se vuelven a pedir.
  if (changes.language || changes.currency) await deleteInsights(userId);
  return toProfile(user);
}

/**
 * Guarda que el usuario aceptó los términos y la política de privacidad (FT-0017), con la versión que
 * leyó. Solo valen la vigente y, mientras dure el cambio, la anterior (PUB-14): con otra más vieja (su
 * service worker sigue sirviendo el código de antes) responde 409 `TERMS_OUTDATED`. La app se actualiza
 * sola al recibirlo y la persona ve el texto nuevo antes de aceptar. El `problem` lo muestran tal cual las
 * apps viejas, que no saben actualizarse: les dice cómo salir.
 * @param {string} userId
 * @param {string} version Ya validada como texto.
 * @returns {Promise<Profile>}
 */
export async function acceptCurrentTerms(userId, version) {
  if (!ACCEPTED_LEGAL_VERSIONS.includes(version)) {
    throw new AppError(409, 'TERMS_OUTDATED', t('Hay una versión más reciente de los términos'), [
      {
        field: 'version',
        problem: t('Hay una versión más reciente de los términos. Cierra Rinde por completo y vuelve a abrirla para verla.'),
      },
    ]);
  }
  const user = await acceptTerms(userId, version);
  if (!user) throw accountGone();
  return toProfile(user);
}

/**
 * Da o retira el permiso «Ayúdanos a mejorar Rinde» (contrato E0-15 V1.1). Cada cambio agrega una fila.
 * Dar exige la versión vigente del texto; retirar siempre se puede. La bienvenida y el registro solo
 * inicializan (R12): no reviven un retiro. Cuenta manda la revisión que vio, para que una petición vieja
 * no pise una nueva (R8).
 * @param {string} userId
 * @param {import('../validators/users.validator.js').DataConsentChange} change Ya validado.
 * @returns {Promise<Profile>} Con el permiso que vale de verdad, que puede no ser el que se pidió.
 * @throws {AppError} 401; 403 `EMAIL_NOT_VERIFIED`; 409 `CONSENT_OUTDATED` o `CONSENT_CONFLICT`; 503 `CONSENT_UNAVAILABLE`.
 */
export async function setDataConsent(userId, change) {
  return withTransaction(async (client) => {
    const user = await lockUserById(userId, client);
    if (!user) throw accountGone();
    if (!user.emailVerified) {
      throw new AppError(403, 'EMAIL_NOT_VERIFIED', t('Confirma tu correo para entrar. Revisa tu bandeja o pide un enlace nuevo.'));
    }
    if (change.granted) {
      const current = await findCurrentConsentVersion(change.locale, client);
      if (!current) throw new AppError(503, 'CONSENT_UNAVAILABLE', t('Este permiso todavía no está disponible en tu idioma'));
      if (current !== change.version) {
        throw new AppError(409, 'CONSENT_OUTDATED', t('Hay una versión más reciente de este permiso'), [
          { field: 'version', problem: t('Actualiza la app para leer el texto nuevo de este permiso.') },
        ]);
      }
    }

    const saved = await findDataConsent(userId, client);
    const same = saved?.granted === change.granted && saved.version === change.version && saved.locale === change.locale;
    const fromAccount = change.source === 'cuenta';
    if (fromAccount && !same && change.expectedRevision !== (saved?.revision ?? '0')) {
      throw new AppError(409, 'CONSENT_CONFLICT', t('Este permiso cambió en otro lugar. Mira cómo quedó antes de cambiarlo.'));
    }
    if (fromAccount ? !same : change.granted && !saved) await insertDataConsent(userId, change, client);
    return toProfile(user, client);
  });
}
