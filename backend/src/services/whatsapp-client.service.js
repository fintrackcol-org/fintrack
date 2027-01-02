import { env } from '../config/env.js';

/** Versión de la Graph API de Meta. */
const GRAPH_URL = 'https://graph.facebook.com/v25.0';
const SEND_TIMEOUT_MS = 8000;
const MEDIA_TIMEOUT_MS = 10_000;

/**
 * @param {Response} response Respuesta de error de Meta.
 * @returns {Promise<Error>} Solo con el código de Meta (p. ej. 131047), sin el número ni el texto.
 */
async function metaError(response) {
  const code = await response
    .json()
    .then((data) => data?.error?.code)
    .catch(() => undefined);
  return new Error(`Meta respondió ${response.status}${code ? ` (${code})` : ''}`);
}

/**
 * Envía un mensaje por WhatsApp. No registra el número ni el contenido si falla.
 * @param {string} to Número con indicativo (solo dígitos) o BSUID (lleva punto, p. ej. `CO.123`).
 * @param {object} content `type` y su contenido, como los pide Meta.
 * @param {typeof fetch} http
 * @returns {Promise<void>}
 * @throws {Error} Si Meta no acepta el mensaje.
 */
async function sendMessage(to, content, http) {
  // A quien Meta solo identifica por BSUID se le escribe con `recipient` en vez de `to`.
  const target = to.includes('.') ? { recipient_type: 'individual', recipient: to } : { to };
  const response = await http(`${GRAPH_URL}/${env.whatsappPhoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.whatsappAccessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      ...target,
      ...content,
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (!response.ok) throw await metaError(response);
}

/**
 * Envía un texto.
 * @param {string} to
 * @param {string} body
 * @param {typeof fetch} [http]
 * @returns {Promise<void>}
 */
export const sendText = (to, body, http = fetch) => sendMessage(to, { type: 'text', text: { body } }, http);

/**
 * Envía un texto con botones para responder de un toque.
 * @param {string} to
 * @param {string} body Hasta 1024 caracteres.
 * @param {Array<{ id: string, title: string }>} buttons Hasta 3; `id` de hasta 256 caracteres y `title` de hasta 20.
 * @param {typeof fetch} [http]
 * @returns {Promise<void>}
 */
export const sendButtons = (to, body, buttons, http = fetch) =>
  sendMessage(
    to,
    {
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: body },
        action: { buttons: buttons.map((reply) => ({ type: 'reply', reply })) },
      },
    },
    http,
  );

/**
 * Baja un archivo que alguien le envió al bot. Meta da primero una dirección, que dura 5 minutos y solo abre
 * con el token. El archivo queda en memoria: no se guarda en disco ni en la base.
 * @param {string} mediaId
 * @param {number} maxBytes
 * @param {typeof fetch} [http]
 * @returns {Promise<Buffer|null>} `null` si pesa más de `maxBytes`.
 * @throws {Error} Si Meta no lo entrega.
 */
export async function downloadMedia(mediaId, maxBytes, http = fetch) {
  const get = async (url) => {
    const response = await http(url, {
      headers: { Authorization: `Bearer ${env.whatsappAccessToken}` },
      signal: AbortSignal.timeout(MEDIA_TIMEOUT_MS),
    });
    if (!response.ok) throw await metaError(response);
    return response;
  };
  const media = await get(
    `${GRAPH_URL}/${encodeURIComponent(mediaId)}?phone_number_id=${env.whatsappPhoneNumberId}`,
  );
  const { url, file_size: size } = await media.json();
  if (size > maxBytes) return null;
  const file = Buffer.from(await (await get(url)).arrayBuffer());
  return file.length > maxBytes ? null : file;
}
