import { pool } from '../config/db.js';

/**
 * @typedef {object} PendingPaymentRecord
 * @property {string} id UUID del pago.
 * @property {'gasto'|'ingreso'} type Si salió o llegó plata. Del Atajo solo llegan gastos.
 * @property {string} merchant Comercio que mandó el Atajo o el aviso del banco.
 * @property {number} amount Monto.
 * @property {string} date Fecha AAAA-MM-DD.
 * @property {string|null} card Nombre de la tarjeta en Wallet, o del banco que avisó, si vino.
 * @property {'own_account'|'maybe_own_account'|'what_for'|null} doubt Lo que el aviso del banco no dice y hay que preguntar.
 * @property {'pending'|'confirmed'|'discarded'} status Estado.
 * @property {string|null} transactionId Movimiento creado al confirmarlo.
 * @property {boolean} possibleDuplicate Ya hay un movimiento igual (tipo y monto) entre un día antes y uno después.
 * @property {Date} createdAt Cuándo llegó.
 */

const STATUS = `CASE p.estado WHEN 'pendiente' THEN 'pending' WHEN 'confirmado' THEN 'confirmed'
  ELSE 'discarded' END`;

// Un pago es "posible duplicado" si el usuario ya anotó uno igual a mano (o por WhatsApp).
const DOUBT = `CASE p.duda WHEN 'propia' THEN 'own_account' WHEN 'quiza_propia' THEN 'maybe_own_account'
  WHEN 'en_que' THEN 'what_for' END`;
const DOUBT_TO_DB = { own_account: 'propia', maybe_own_account: 'quiza_propia', what_for: 'en_que' };

const COLUMNS = `p.id, p.tipo AS type, ${DOUBT} AS doubt, p.comercio AS merchant, p.monto::float8 AS amount,
  to_char(p.fecha, 'YYYY-MM-DD') AS date, p.tarjeta AS card, ${STATUS} AS status,
  p.transaccion_id AS "transactionId", p.created_at AS "createdAt",
  EXISTS (
    SELECT 1 FROM transacciones t
    WHERE t.usuario_id = p.usuario_id AND t.deleted_at IS NULL AND t.tipo = p.tipo
      AND t.monto = p.monto AND t.fecha BETWEEN p.fecha - 1 AND p.fecha + 1
      AND t.id IS DISTINCT FROM p.transaccion_id
  ) AS "possibleDuplicate"`;

/* ---------- Token del Atajo ---------- */

/**
 * Guarda el hash del token nuevo; reemplaza el anterior, que deja de servir.
 * @param {string} userId
 * @param {string} tokenHash SHA-256 en hexadecimal.
 * @returns {Promise<{ createdAt: Date, lastUsedAt: Date|null }>}
 */
export async function saveToken(userId, tokenHash) {
  const { rows } = await pool.query(
    `INSERT INTO atajo_tokens (usuario_id, token_hash) VALUES ($1, $2)
     ON CONFLICT (usuario_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, created_at = now(),
       usado_at = NULL
     RETURNING created_at AS "createdAt", usado_at AS "lastUsedAt"`,
    [userId, tokenHash],
  );
  return rows[0];
}

/**
 * @param {string} userId
 * @returns {Promise<{ createdAt: Date, lastUsedAt: Date|null }|null>}
 */
export async function findToken(userId) {
  const { rows } = await pool.query(
    `SELECT created_at AS "createdAt", usado_at AS "lastUsedAt" FROM atajo_tokens
     WHERE usuario_id = $1`,
    [userId],
  );
  return rows[0] ?? null;
}

/**
 * @param {string} userId
 * @returns {Promise<boolean>} Si había un token.
 */
export async function deleteToken(userId) {
  const { rowCount } = await pool.query('DELETE FROM atajo_tokens WHERE usuario_id = $1', [userId]);
  return rowCount > 0;
}

/**
 * Busca de quién es el token y anota que se usó.
 * @param {string} tokenHash
 * @returns {Promise<{ userId: string, email: string, timezone: string }|null>}
 */
export async function useToken(tokenHash) {
  const { rows } = await pool.query(
    `UPDATE atajo_tokens a SET usado_at = now() FROM usuarios u
     WHERE a.token_hash = $1 AND u.id = a.usuario_id
     RETURNING u.id AS "userId", u.email, u.timezone`,
    [tokenHash],
  );
  return rows[0] ?? null;
}

/* ---------- Pagos ---------- */

/**
 * Guarda un pago que mandó el Atajo o el celular. Si ya había uno con la misma llave no hace nada.
 * @param {{ userId: string, merchant: string, amount: number, date: string, card: string|null, key: string, type?: string, doubt?: string|null }} data
 * @returns {Promise<PendingPaymentRecord|undefined>} `undefined` si ya existía.
 */
export async function insertPayment(data) {
  const { rows } = await pool.query(
    `WITH ins AS (
       INSERT INTO pagos_por_confirmar (usuario_id, comercio, monto, fecha, tarjeta, llave, tipo, duda)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (usuario_id, llave) DO NOTHING
       RETURNING *
     )
     SELECT ${COLUMNS} FROM ins p`,
    [data.userId, data.merchant, data.amount, data.date, data.card, data.key, data.type ?? 'gasto', DOUBT_TO_DB[data.doubt] ?? null],
  );
  return rows[0];
}

/**
 * @param {string} userId
 * @param {string} key
 * @returns {Promise<PendingPaymentRecord|null>}
 */
export async function findPaymentByKey(userId, key) {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM pagos_por_confirmar p WHERE p.usuario_id = $1 AND p.llave = $2`,
    [userId, key],
  );
  return rows[0] ?? null;
}

/**
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<PendingPaymentRecord|null>}
 */
export async function findPayment(id, userId) {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM pagos_por_confirmar p WHERE p.id = $1 AND p.usuario_id = $2`,
    [id, userId],
  );
  return rows[0] ?? null;
}

/**
 * Pagos que esperan confirmación, del más nuevo al más viejo.
 * @param {string} userId
 * @returns {Promise<PendingPaymentRecord[]>}
 */
export async function listPending(userId) {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM pagos_por_confirmar p
     WHERE p.usuario_id = $1 AND p.estado = 'pendiente'
     ORDER BY p.created_at DESC`,
    [userId],
  );
  return rows;
}

/**
 * @param {string} userId
 * @returns {Promise<number>}
 */
export async function countPending(userId) {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM pagos_por_confirmar
     WHERE usuario_id = $1 AND estado = 'pendiente'`,
    [userId],
  );
  return rows[0].n;
}

/**
 * Cierra un pago pendiente. Solo cambia si sigue pendiente, así dos toques no crean dos gastos.
 * @param {{ id: string, userId: string, status: 'confirmado'|'descartado', transactionId?: string|null }} data
 * @param {import('pg').PoolClient|import('pg').Pool} [client]
 * @returns {Promise<PendingPaymentRecord|undefined>} `undefined` si ya no estaba pendiente.
 */
export async function resolvePayment({ id, userId, status, transactionId = null }, client = pool) {
  const { rows } = await client.query(
    `WITH upd AS (
       UPDATE pagos_por_confirmar SET estado = $3, transaccion_id = $4, updated_at = now()
       WHERE id = $1 AND usuario_id = $2 AND estado = 'pendiente'
       RETURNING *
     )
     SELECT ${COLUMNS} FROM upd p`,
    [id, userId, status, transactionId],
  );
  return rows[0];
}
