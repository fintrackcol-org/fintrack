import { pool } from '../config/db.js';

/**
 * @typedef {object} PushSubscriptionRecord
 * @property {string} endpoint URL única que el navegador asigna a la suscripción.
 * @property {{ p256dh: string, auth: string }} keys Llaves de cifrado de la suscripción.
 */

/**
 * Guarda la suscripción de un navegador. El `endpoint` es único: si ya existía
 * (p. ej. otra cuenta inició sesión en el mismo navegador) pasa a ser del usuario actual.
 * @param {{ userId: string, endpoint: string, keys: { p256dh: string, auth: string } }} data
 * @returns {Promise<void>}
 */
export async function upsertSubscription({ userId, endpoint, keys }) {
  await pool.query(
    `INSERT INTO push_subscriptions (usuario_id, endpoint, keys)
     VALUES ($1, $2, $3)
     ON CONFLICT (endpoint) DO UPDATE SET usuario_id = EXCLUDED.usuario_id, keys = EXCLUDED.keys`,
    [userId, endpoint, JSON.stringify(keys)],
  );
}

/**
 * Elimina la suscripción de un usuario.
 * @param {{ userId: string, endpoint: string }} data
 * @returns {Promise<boolean>} `true` si existía y era del usuario (RN-01).
 */
export async function deleteSubscription({ userId, endpoint }) {
  const { rowCount } = await pool.query(
    'DELETE FROM push_subscriptions WHERE usuario_id = $1 AND endpoint = $2',
    [userId, endpoint],
  );
  return rowCount > 0;
}

/**
 * Elimina una suscripción por su endpoint (la usa el envío cuando el navegador la dio de baja).
 * @param {string} endpoint
 * @returns {Promise<void>}
 */
export async function deleteSubscriptionByEndpoint(endpoint) {
  await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
}

/**
 * Lista las suscripciones de un usuario (puede tener varios dispositivos).
 * @param {string} userId
 * @returns {Promise<PushSubscriptionRecord[]>}
 */
export async function listSubscriptionsByUser(userId) {
  const { rows } = await pool.query(
    'SELECT endpoint, keys FROM push_subscriptions WHERE usuario_id = $1',
    [userId],
  );
  return rows;
}

/**
 * Guarda el token FCM de un celular. El `token` es único: si ya existía (el celular cambió de
 * cuenta) pasa a ser del usuario actual y se actualiza `updated_at`.
 * @param {{ userId: string, token: string, platform: 'android'|'ios' }} data
 * @returns {Promise<void>}
 */
export async function upsertDevice({ userId, token, platform }) {
  await pool.query(
    `INSERT INTO push_devices (usuario_id, token, plataforma)
     VALUES ($1, $2, $3)
     ON CONFLICT (token) DO UPDATE
       SET usuario_id = EXCLUDED.usuario_id, plataforma = EXCLUDED.plataforma, updated_at = now()`,
    [userId, token, platform],
  );
}

/**
 * Borra el token de un celular solo si es del usuario (RN-01). Si no existe no pasa nada.
 * @param {{ userId: string, token: string }} data
 * @returns {Promise<void>}
 */
export async function deleteDevice({ userId, token }) {
  await pool.query('DELETE FROM push_devices WHERE usuario_id = $1 AND token = $2', [
    userId,
    token,
  ]);
}

/**
 * Borra los tokens que FCM marcó como inválidos o no registrados.
 * @param {string[]} tokens
 * @returns {Promise<void>}
 */
export async function deleteDevicesByToken(tokens) {
  await pool.query('DELETE FROM push_devices WHERE token = ANY($1)', [tokens]);
}

/**
 * Tokens FCM de los celulares de un usuario.
 * @param {string} userId
 * @returns {Promise<string[]>}
 */
export async function listDeviceTokensByUser(userId) {
  const { rows } = await pool.query('SELECT token FROM push_devices WHERE usuario_id = $1', [
    userId,
  ]);
  return rows.map((row) => row.token);
}
