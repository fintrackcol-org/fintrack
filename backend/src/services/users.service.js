import { isAdminEmail } from '../config/env.js';
import { LEGAL_VERSION } from '../config/legal.js';
import { AppError } from '../errors/app-error.js';
import { deleteInsights } from '../repositories/insights.repository.js';
import { acceptTerms, findUserById, hasMoneyData, updateUserProfile } from '../repositories/users.repository.js';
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
 * @returns {Profile}
 */
function toProfile(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    timezone: user.timezone,
    isAdmin: isAdminEmail(user.email),
    termsAccepted: user.termsVersion === LEGAL_VERSION,
    country: user.country,
    currency: user.currency,
    language: user.language,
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
 * Guarda que el usuario aceptó los términos y la política de privacidad (FT-0017). Solo vale la
 * versión vigente: si la app trae una vieja (su service worker sigue sirviendo el código de antes
 * de publicarse otra), responde 409 `TERMS_OUTDATED`. La app se actualiza sola al recibirlo y la persona ve el texto nuevo antes de aceptar. El
 * `problem` lo muestran tal cual las apps viejas, que no saben actualizarse: les dice cómo salir.
 * @param {string} userId
 * @param {string} version Ya validada como texto.
 * @returns {Promise<Profile>}
 */
export async function acceptCurrentTerms(userId, version) {
  if (version !== LEGAL_VERSION) {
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
