import { pool } from '../config/db.js';

/**
 * @typedef {object} BusinessMovementRecord
 * @property {string} id UUID del movimiento.
 * @property {'sale'|'otherIncome'|'cost'|'fixed'|'variable'|'withdrawal'} kind Venta, otro ingreso, costo de venta, gasto fijo o variable, o retiro de un socio.
 * @property {string} category Clave de la categoría del negocio.
 * @property {number} amount Monto.
 * @property {string} description Descripción.
 * @property {string} date AAAA-MM-DD.
 * @property {{ id: string, name: string|null }|null} registeredBy Quién lo registró (`null` si borró su cuenta).
 * @property {Date} createdAt Cuándo se registró.
 */

const KIND = `CASE m.tipo WHEN 'venta' THEN 'sale' WHEN 'otro_ingreso' THEN 'otherIncome'
  WHEN 'costo_venta' THEN 'cost' WHEN 'gasto_fijo' THEN 'fixed' WHEN 'retiro' THEN 'withdrawal'
  ELSE 'variable' END`;

const COLUMNS = `m.id, ${KIND} AS kind, m.categoria AS category, m.monto::float8 AS amount,
  m.descripcion AS description, to_char(m.fecha, 'YYYY-MM-DD') AS date, m.created_at AS "createdAt",
  CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.nombre) END
    AS "registeredBy",
  (SELECT k.nombre FROM negocio_categorias k WHERE k.negocio_id = m.negocio_id AND k.clave = m.categoria)
    AS "categoryName"`;

/**
 * Movimientos del negocio entre dos fechas, del más reciente al más viejo.
 * @param {string} businessId
 * @param {string} from AAAA-MM-DD.
 * @param {string} to AAAA-MM-DD.
 * @returns {Promise<BusinessMovementRecord[]>}
 */
export async function listMovements(businessId, from, to) {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM negocio_movimientos m LEFT JOIN usuarios u ON u.id = m.usuario_id
     WHERE m.negocio_id = $1 AND m.fecha BETWEEN $2 AND $3
     ORDER BY m.fecha DESC, m.created_at DESC`,
    [businessId, from, to],
  );
  return rows;
}

/**
 * Registra un movimiento. Si ya hay uno con el mismo `localId` en el negocio no hace nada.
 * @param {{ businessId: string, userId: string, kindDb: string, category: string, amount: number, description: string, date: string, localId?: string|null, transactionId?: string|null }} data
 * @param {import('pg').PoolClient|import('pg').Pool} [client] Cliente de una transacción SQL.
 * @returns {Promise<BusinessMovementRecord|undefined>} `undefined` si el `localId` ya existía.
 */
export async function insertMovement(data, client = pool) {
  const { rows } = await client.query(
    `WITH ins AS (
       INSERT INTO negocio_movimientos
         (negocio_id, usuario_id, tipo, categoria, monto, descripcion, fecha, local_id, transaccion_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (negocio_id, local_id) WHERE local_id IS NOT NULL DO NOTHING
       RETURNING *
     )
     SELECT ${COLUMNS} FROM ins m LEFT JOIN usuarios u ON u.id = m.usuario_id`,
    [
      data.businessId,
      data.userId,
      data.kindDb,
      data.category,
      data.amount,
      data.description,
      data.date,
      data.localId ?? null,
      data.transactionId ?? null,
    ],
  );
  return rows[0];
}

/**
 * @param {string} businessId
 * @param {string} localId
 * @returns {Promise<BusinessMovementRecord|null>}
 */
export async function findByLocalId(businessId, localId) {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM negocio_movimientos m LEFT JOIN usuarios u ON u.id = m.usuario_id
     WHERE m.negocio_id = $1 AND m.local_id = $2`,
    [businessId, localId],
  );
  return rows[0] ?? null;
}

/**
 * @param {string} businessId
 * @param {string} id
 * @returns {Promise<{ id: string, authorId: string|null, kind: string, transactionId: string|null }|null>}
 */
export async function findMovement(businessId, id) {
  const { rows } = await pool.query(
    `SELECT m.id, m.usuario_id AS "authorId", ${KIND} AS kind, m.transaccion_id AS "transactionId"
     FROM negocio_movimientos m WHERE m.negocio_id = $1 AND m.id = $2`,
    [businessId, id],
  );
  return rows[0] ?? null;
}

/**
 * @param {string} businessId
 * @param {string} id
 * @param {import('pg').PoolClient|import('pg').Pool} [client] Cliente de una transacción SQL.
 * @returns {Promise<boolean>}
 */
export async function deleteMovement(businessId, id, client = pool) {
  const { rowCount } = await client.query(
    'DELETE FROM negocio_movimientos WHERE negocio_id = $1 AND id = $2',
    [businessId, id],
  );
  return rowCount > 0;
}

/* ---------- Categorías propias del negocio (FT-0058) ---------- */

/**
 * @param {string} businessId
 * @returns {Promise<Array<{ key: string, name: string }>>} En orden alfabético.
 */
export async function listCustomCategories(businessId) {
  const { rows } = await pool.query(
    'SELECT clave AS key, nombre AS name FROM negocio_categorias WHERE negocio_id = $1 ORDER BY lower(nombre)',
    [businessId],
  );
  return rows;
}

/**
 * Crea una categoría. Si ya hay una con el mismo nombre (sin importar mayúsculas), no hace nada.
 * @param {string} businessId
 * @param {{ key: string, name: string }} data
 * @returns {Promise<{ key: string, name: string }|undefined>} `undefined` si el nombre ya existía.
 */
export async function insertCustomCategory(businessId, { key, name }) {
  const { rows } = await pool.query(
    `INSERT INTO negocio_categorias (negocio_id, clave, nombre) VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING RETURNING clave AS key, nombre AS name`,
    [businessId, key, name],
  );
  return rows[0];
}

/**
 * Borra una categoría propia; sus movimientos pasan a "otros". Todo en una transacción.
 * @param {string} businessId
 * @param {string} key
 * @returns {Promise<boolean>} `false` si no existía.
 */
export async function deleteCustomCategory(businessId, key) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rowCount } = await client.query(
      'DELETE FROM negocio_categorias WHERE negocio_id = $1 AND clave = $2',
      [businessId, key],
    );
    if (rowCount > 0) {
      await client.query(
        "UPDATE negocio_movimientos SET categoria = 'otros' WHERE negocio_id = $1 AND categoria = $2",
        [businessId, key],
      );
    }
    await client.query('COMMIT');
    return rowCount > 0;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
