import { pool, withTransaction } from '../config/db.js';

/** Código de error de PostgreSQL por violar un índice único. */
const UNIQUE_VIOLATION = '23505';

/**
 * Con qué se vinculó el usuario: su número, su BSUID o ambos.
 * @param {string} userId
 * @returns {Promise<{ phone: string|null, bsuid: string|null }|null>} `null` si nunca pidió un código.
 */
export async function findContact(userId) {
  const { rows } = await pool.query(
    'SELECT telefono AS phone, wa_usuario AS bsuid FROM whatsapp_vinculos WHERE usuario_id = $1',
    [userId],
  );
  return rows[0] ?? null;
}

/**
 * Dueño del remitente, por número o por BSUID. De paso guarda el dato que le faltaba, para
 * reconocerlo aunque Meta deje de mandar el número (quien adopta nombre de usuario).
 * @param {{ phone: string|null, bsuid: string|null }} sender
 * @returns {Promise<string|null>}
 */
export async function findUserIdBySender({ phone, bsuid }) {
  try {
    const { rows } = await pool.query(
      `UPDATE whatsapp_vinculos
       SET wa_usuario = COALESCE(wa_usuario, $2), telefono = COALESCE(telefono, $1)
       WHERE wa_usuario = $2 OR telefono = $1
       RETURNING usuario_id AS "userId"`,
      [phone, bsuid],
    );
    return rows[0]?.userId ?? null;
  } catch (err) {
    // El dato que faltaba ya es de otra fila: se reconoce sin guardarlo.
    if (err.code !== UNIQUE_VIOLATION) throw err;
    const { rows } = await pool.query(
      'SELECT usuario_id AS "userId" FROM whatsapp_vinculos WHERE wa_usuario = $2 OR telefono = $1',
      [phone, bsuid],
    );
    return rows[0]?.userId ?? null;
  }
}

/**
 * Guarda el código para vincular. Reemplaza el anterior y no toca el número ya vinculado.
 * @param {{ userId: string, codeHash: string, expiresAt: Date }} data
 * @returns {Promise<void>}
 */
export async function saveLinkCode({ userId, codeHash, expiresAt }) {
  await pool.query(
    `INSERT INTO whatsapp_vinculos (usuario_id, codigo_hash, codigo_expira)
     VALUES ($1, $2, $3)
     ON CONFLICT (usuario_id)
     DO UPDATE SET codigo_hash = EXCLUDED.codigo_hash, codigo_expira = EXCLUDED.codigo_expira`,
    [userId, codeHash, expiresAt],
  );
}

/**
 * Gasta un código vigente y le asigna el remitente a su usuario, en una sola sentencia.
 * @param {{ codeHash: string, phone: string|null, bsuid?: string|null }} data
 * @returns {Promise<'linked'|'invalid'|'taken'>} `taken` si el número o el BSUID es de otra cuenta.
 */
export async function confirmLink({ codeHash, phone, bsuid = null }) {
  try {
    const { rowCount } = await pool.query(
      `UPDATE whatsapp_vinculos
       SET telefono = $2, wa_usuario = $3, codigo_hash = NULL, codigo_expira = NULL
       WHERE codigo_hash = $1 AND codigo_expira > now()`,
      [codeHash, phone, bsuid],
    );
    return rowCount > 0 ? 'linked' : 'invalid';
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) return 'taken';
    throw err;
  }
}

/**
 * Desconecta el número del usuario.
 * @param {string} userId
 * @returns {Promise<void>}
 */
export async function removeLink(userId) {
  await pool.query('DELETE FROM whatsapp_vinculos WHERE usuario_id = $1', [userId]);
}

/**
 * Reserva un mensaje para procesarlo, como `pendiente`, y borra los de más de 62 días. El bot
 * descarta los que llegan con más de 30: todo reenvío que acepta encuentra aquí su id (B07-3 R10b).
 * @param {{ messageId: string, userId: string, type: 'texto'|'voz'|'foto'|'otro' }} data
 * @returns {Promise<boolean>} `false` si ya se había procesado.
 */
export async function claimMessage({ messageId, userId, type }) {
  const { rowCount } = await pool.query(
    `WITH viejos AS (
       DELETE FROM whatsapp_mensajes WHERE created_at < now() - interval '62 days'
     )
     INSERT INTO whatsapp_mensajes (mensaje_id, usuario_id, tipo, estado)
     VALUES ($1, $2, $3, 'pendiente')
     ON CONFLICT (mensaje_id) DO NOTHING`,
    [messageId, userId, type],
  );
  return rowCount > 0;
}

/**
 * Anota qué pasó con un mensaje reservado.
 * @param {string} messageId
 * @param {'atendido'|'falla'|'aviso_tope'|'ignorado'} status
 * @returns {Promise<void>}
 */
export async function setMessageStatus(messageId, status) {
  await pool.query('UPDATE whatsapp_mensajes SET estado = $2 WHERE mensaje_id = $1', [messageId, status]);
}

/**
 * Mensajes de un usuario en las últimas 24 horas.
 * @param {string} userId
 * @returns {Promise<number>}
 */
export async function countRecentMessages(userId) {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM whatsapp_mensajes
     WHERE usuario_id = $1 AND created_at > now() - interval '1 day'`,
    [userId],
  );
  return rows[0].n;
}

/**
 * Fotos de un usuario que el bot leyó en las últimas 24 horas. No cuenta las que no se pudieron leer.
 * @param {string} userId
 * @returns {Promise<number>}
 */
export async function countRecentPhotos(userId) {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM whatsapp_mensajes
     WHERE usuario_id = $1 AND created_at > now() - interval '1 day'
       AND tipo = 'foto' AND estado IN ('pendiente', 'atendido')`,
    [userId],
  );
  return rows[0].n;
}

/** Inicio del mes en curso, en hora de Colombia. */
const MONTH_START =
  "date_trunc('month', now() AT TIME ZONE 'America/Bogota') AT TIME ZONE 'America/Bogota'";

/**
 * Respuestas enviadas en el mes en curso (las que Meta cobra).
 * @param {import('pg').Pool|import('pg').PoolClient} [client]
 * @returns {Promise<number>}
 */
export async function countMonthSends(client = pool) {
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS n FROM whatsapp_envios WHERE created_at >= ${MONTH_START}`,
  );
  return rows[0].n;
}

/**
 * Aparta una respuesta del tope del mes antes de enviarla y borra las de más de 62 días. El candado
 * hace que, si queda una sola y llegan dos mensajes a la vez, solo uno la consiga (B07-3 R4b).
 * @param {{ userId: string|null, phoneHash: string, max: number }} data `userId` es `null` si el número no está conectado.
 * @returns {Promise<{ id: string, total: number }|null>} `total`: respuestas del mes, contando esta. `null` si ya no quedan.
 */
export async function reserveSend({ userId, phoneHash, max }) {
  return withTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('whatsapp_envios'))");
    const total = (await countMonthSends(client)) + 1;
    if (total > max) return null;
    const { rows } = await client.query(
      `WITH viejos AS (
         DELETE FROM whatsapp_envios WHERE created_at < now() - interval '62 days'
       )
       INSERT INTO whatsapp_envios (usuario_id, telefono_hash) VALUES ($1, $2) RETURNING id`,
      [userId, phoneHash],
    );
    return { id: rows[0].id, total };
  });
}

/**
 * Devuelve al tope una respuesta apartada que no se envió: Meta no la cobró.
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function releaseSend(id) {
  await pool.query('DELETE FROM whatsapp_envios WHERE id = $1', [id]);
}

/**
 * Respuestas de las últimas 24 horas a un número sin conectar.
 * @param {string} phoneHash
 * @returns {Promise<number>}
 */
export async function countStrangerSends(phoneHash) {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM whatsapp_envios
     WHERE telefono_hash = $1 AND usuario_id IS NULL AND created_at > now() - interval '1 day'`,
    [phoneHash],
  );
  return rows[0].n;
}

/**
 * Estado del acceso de un usuario al bot.
 * @param {string} userId
 * @returns {Promise<'pendiente'|'aprobado'|'rechazado'|null>} `null` si no lo ha pedido.
 */
export async function findAccess(userId) {
  const { rows } = await pool.query('SELECT estado FROM whatsapp_accesos WHERE usuario_id = $1', [
    userId,
  ]);
  return rows[0]?.estado ?? null;
}

/**
 * Guarda la solicitud de acceso. No cambia una que ya existe.
 * @param {string} userId
 * @returns {Promise<boolean>} `false` si ya había una.
 */
export async function requestAccess(userId) {
  const { rowCount } = await pool.query(
    'INSERT INTO whatsapp_accesos (usuario_id) VALUES ($1) ON CONFLICT (usuario_id) DO NOTHING',
    [userId],
  );
  return rowCount > 0;
}

/**
 * Aprueba o rechaza el acceso de un usuario, lo haya pedido o no.
 * @param {string} userId
 * @param {'aprobado'|'rechazado'} status
 * @returns {Promise<string|null>} Correo del usuario, o `null` si no existe.
 */
export async function setAccess(userId, status) {
  const { rows } = await pool.query(
    `WITH acceso AS (
       INSERT INTO whatsapp_accesos (usuario_id, estado, resuelto_at)
       SELECT id, $2, now() FROM usuarios WHERE id = $1
       ON CONFLICT (usuario_id) DO UPDATE SET estado = EXCLUDED.estado, resuelto_at = now()
       RETURNING usuario_id
     )
     SELECT u.email FROM usuarios u JOIN acceso a ON a.usuario_id = u.id`,
    [userId, status],
  );
  return rows[0]?.email ?? null;
}

/**
 * Quienes pidieron acceso, con las respuestas que llevan en el mes. Primero los pendientes.
 * @returns {Promise<Array<{ userId: string, email: string, name: string|null, status: string, requestedAt: Date, linked: boolean, monthSends: number }>>}
 */
export async function listAccess() {
  const { rows } = await pool.query(
    `SELECT a.usuario_id AS "userId", u.email, u.nombre AS name, a.estado AS status,
            a.solicitado_at AS "requestedAt",
            COALESCE(v.telefono IS NOT NULL OR v.wa_usuario IS NOT NULL, false) AS linked,
            COALESCE(v.telefono IS NOT NULL, false) AS "hasPhone",
            (SELECT COUNT(*)::int FROM whatsapp_envios e
              WHERE e.usuario_id = a.usuario_id AND e.created_at >= ${MONTH_START}) AS "monthSends"
     FROM whatsapp_accesos a
     JOIN usuarios u ON u.id = a.usuario_id
     LEFT JOIN whatsapp_vinculos v ON v.usuario_id = a.usuario_id
     ORDER BY (a.estado = 'pendiente') DESC, a.solicitado_at DESC`,
  );
  return rows;
}
