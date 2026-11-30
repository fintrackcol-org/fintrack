import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { env } from '../config/env.js';

/**
 * Códigos de FCM que dicen que el token ya no sirve: se borra en vez de reintentarlo. No va
 * `messaging/invalid-argument`: también sale cuando el MENSAJE está mal armado, y entonces se
 * borrarían de golpe todos los celulares de la persona.
 */
const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

/** Canal de Android donde la app muestra los avisos (lo crea la app con este mismo id). */
const ANDROID_CHANNEL = 'avisos';

/** Nombre propio de la app de Firebase, para no chocar con otra inicialización. */
const FIREBASE_APP = 'rinde-fcm';

/**
 * @typedef {object} FcmSendResult
 * @property {number} sent Tokens que FCM aceptó.
 * @property {string[]} invalid Tokens que FCM marcó como inválidos o no registrados (hay que borrarlos).
 */

/**
 * Arma el mensaje de FCM para varios celulares a partir del aviso que ya usa el Web Push.
 * En `data` todo debe ser texto: FCM rechaza otros tipos.
 * @param {string[]} tokens
 * @param {{ title?: string, body?: string, url?: string }} payload
 * @returns {import('firebase-admin/messaging').MulticastMessage}
 */
function buildFcmMessage(tokens, payload) {
  return {
    tokens,
    notification: { title: payload.title, body: payload.body },
    ...(payload.url && { data: { url: String(payload.url) } }),
    android: { priority: 'high', notification: { channelId: ANDROID_CHANNEL } },
  };
}

/**
 * Conecta con Firebase usando la cuenta de servicio. Si el texto no sirve, avisa sin mostrarlo.
 * @param {string|undefined} serviceAccount JSON de la cuenta de servicio.
 * @returns {{ sendEachForMulticast: (message: object) => Promise<{ responses: { success: boolean, error?: { code: string } }[] }> }|null}
 */
function connect(serviceAccount) {
  if (!serviceAccount) return null;
  try {
    const credential = cert(JSON.parse(serviceAccount));
    const app =
      getApps().find((a) => a.name === FIREBASE_APP) ?? initializeApp({ credential }, FIREBASE_APP);
    return getMessaging(app);
  } catch {
    // Sin err.message: el error de JSON.parse cita un pedazo del texto, y ese texto es el secreto.
    console.warn(
      'FIREBASE_SERVICE_ACCOUNT no es el JSON de una cuenta de servicio: los avisos a la app móvil quedan apagados',
    );
    return null;
  }
}

/**
 * Crea el emisor de avisos a la app móvil por Firebase Cloud Messaging.
 * El cliente de FCM se inyecta para poder probarlo sin red.
 *
 * @param {object} [options]
 * @param {string} [options.serviceAccount] JSON de la cuenta de servicio (`FIREBASE_SERVICE_ACCOUNT`).
 * @param {{ sendEachForMulticast: (message: object) => Promise<{ responses: { success: boolean, error?: { code: string } }[] }> }} [options.client] Cliente de FCM (`getMessaging()`).
 * @returns {{ isConfigured: boolean, send: (tokens: string[], payload: object) => Promise<FcmSendResult> }}
 */
export function createFcmSender({ serviceAccount = env.firebaseServiceAccount, client } = {}) {
  const messaging = client ?? connect(serviceAccount);

  return {
    isConfigured: Boolean(messaging),
    /**
     * Envía el aviso a todos los celulares. Nunca lanza: un fallo de FCM no debe frenar lo demás.
     * @param {string[]} tokens
     * @param {object} payload `{ title, body, url }`.
     * @returns {Promise<FcmSendResult>}
     */
    async send(tokens, payload) {
      if (!messaging || tokens.length === 0) return { sent: 0, invalid: [] };
      try {
        // shortcut: sendEachForMulticast acepta hasta 500 tokens; nadie tiene tantos celulares.
        const { responses } = await messaging.sendEachForMulticast(
          buildFcmMessage(tokens, payload),
        );
        const invalid = [];
        let sent = 0;
        responses.forEach((response, i) => {
          if (response.success) sent += 1;
          else if (INVALID_TOKEN_CODES.has(response.error?.code)) invalid.push(tokens[i]);
          else console.error(`No se pudo enviar el aviso a un celular (${response.error?.code})`);
        });
        return { sent, invalid };
      } catch (err) {
        console.error(`No se pudo enviar el aviso a la app móvil (${err?.code ?? err?.message})`);
        return { sent: 0, invalid: [] };
      }
    },
  };
}
