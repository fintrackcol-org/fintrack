import { pool } from '../config/db.js';
import { DEBT_PAYMENT_IDS, VACA_CONTRIBUTION_IDS } from './analytics.repository.js';

/**
 * @typedef {object} TransactionRecord
 * @property {string} id UUID de la transacción.
 * @property {string} userId UUID del dueño.
 * @property {number} amount Monto (siempre positivo; el signo lo da `type`).
 * @property {string} description Descripción libre.
 * @property {'ingreso'|'gasto'} type Tipo de movimiento.
 * @property {string|null} category Clave de la categoría, o `null` si está sin clasificar.
 * @property {'manual'|'ia'|'sin_clasificar'} source Cómo se asignó la categoría.
 * @property {string} date Fecha AAAA-MM-DD.
 * @property {Date} createdAt Fecha de creación.
 * @property {Date} updatedAt Fecha de última modificación.
 * @property {Date|null} deletedAt Fecha de borrado lógico (siempre `null` en lo que devuelve la API).
 * @property {{ id: string, name: string, last4: string, deleted: boolean }|null} card Tarjeta del gasto (también si ya se borró), o `null`.
 * @property {number|null} installments Cuotas (1–48) si el gasto lleva tarjeta; si no, `null`.
 * @property {string|null} emotion Cómo se sintió con el gasto (FT-0070), o `null`.
 * @property {string|null} kakeibo Grupo Kakeibo del gasto (FT-0070), o `null`.
 * @property {{ currency: string, amount: number, rate: number }|null} original Si se anotó en otra
 *   moneda (al viajar): lo pagado allá y la tasa; `amount` del movimiento ya está convertido.
 * @property {{ kind: LinkKind, id: string, parentId: string }|null} link De dónde salió, si lo creó otra
 *   función (RIN-009): su monto, fecha, tipo y tarjeta solo se cambian desde allá, y aquí no se borra.
 */

/**
 * @typedef {'vaca_contribution'|'debt_payment'|'debt_settlement'|'business_withdrawal'} LinkKind
 *   Aporte a una meta o vaca (`parentId` = la vaca), abono o saldo de una cuenta con personas
 *   (`parentId` = la cuenta) o retiro de un negocio (`parentId` = el negocio).
 */

/**
 * El vínculo de `t` con la función que lo creó. Uno confirmado desde Pagos por confirmar no cuenta:
 * ese registro solo dice que ya se confirmó, y el movimiento es la verdad. El aporte o el retiro de
 * quien ya salió de la vaca o del negocio tampoco: desde allá ya no lo puede corregir, así que su
 * movimiento vuelve a ser solo suyo (el registro del grupo se conserva). El «Cargos del banco» de un
 * ajuste de tarjeta tampoco: ningún lado deshace un ajuste, así que bloquearlo dejaría un error de
 * digitación sin arreglo; se corrige desde Movimientos, como antes.
 */
const LINK = `(SELECT json_build_object('kind', l.kind, 'id', l.id, 'parentId', l.parent_id) FROM (
    SELECT 'vaca_contribution' AS kind, a.id, a.vaca_id AS parent_id FROM vaca_aportes a
      WHERE a.transaccion_id = t.id AND a.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM vaca_miembros vm WHERE vm.vaca_id = a.vaca_id AND vm.usuario_id = t.usuario_id)
    UNION ALL SELECT 'debt_payment', b.id, b.cuenta_id FROM abonos_cuenta b WHERE b.transaccion_id = t.id
    UNION ALL SELECT 'debt_settlement', d.id, d.id FROM cuentas_personales d WHERE d.transaccion_id = t.id
    UNION ALL SELECT 'business_withdrawal', m.id, m.negocio_id FROM negocio_movimientos m WHERE m.transaccion_id = t.id
        AND EXISTS (SELECT 1 FROM negocio_socios ns WHERE ns.negocio_id = m.negocio_id AND ns.usuario_id = t.usuario_id)
  ) l LIMIT 1)`;

export const COLUMNS = `t.id, t.usuario_id AS "userId", t.monto::float8 AS amount,
  t.descripcion AS description, t.tipo AS type, c.key AS category, t.origen AS source,
  to_char(t.fecha, 'YYYY-MM-DD') AS date, t.created_at AS "createdAt",
  t.updated_at AS "updatedAt", t.deleted_at AS "deletedAt",
  CASE WHEN k.id IS NULL THEN NULL ELSE json_build_object('id', k.id, 'name', k.nombre,
    'last4', k.ultimos4, 'deleted', k.deleted_at IS NOT NULL) END AS card,
  t.cuotas::int AS installments, t.emocion AS emotion, t.kakeibo,
  CASE WHEN t.moneda_original IS NULL THEN NULL ELSE json_build_object('currency', t.moneda_original,
    'amount', t.monto_original::float8, 'rate', t.tasa::float8) END AS original,
  ${LINK} AS link`;

/** Une la transacción con su categoría (la clave) y con su tarjeta, incluso si se borró. */
export const JOIN = `LEFT JOIN categorias c ON c.id = t.categoria_id
  LEFT JOIN tarjetas k ON k.id = t.tarjeta_id`;

/**
 * Clave de la categoría de gasto que en realidad es plata apartada: no cuenta como gasto en el
 * resumen, la analítica, Mi plata, el asistente ni los consejos, pero sí sale del balance.
 */
export const SAVINGS_CATEGORY = 'ahorro_inversion';

/**
 * Inserta una transacción. Con `pendingMs` (lo que esperó en la cola del dispositivo) guarda en
 * `registrado_at` cuándo la anotó la persona: ahora menos esa espera, medida con el reloj del mismo
 * dispositivo, así que una hora mal puesta en el celular no la corre (RIN-011).
 * @param {{ userId: string, amount: number, description: string, type: 'ingreso'|'gasto', date: string, category: string|null, source: 'manual'|'ia'|'sin_clasificar', card?: string|null, installments?: number|null, pendingMs?: number|null }} data `card` ya validada; sin ella no hay cuotas.
 * @param {import("pg").PoolClient|import("pg").Pool} [client] Cliente de una transacción SQL (por defecto, el pool).
 * @returns {Promise<TransactionRecord>}
 */
export async function insertTransaction(data, client = pool) {
  const { rows } = await client.query(
    `WITH ins AS (
       INSERT INTO transacciones
         (usuario_id, categoria_id, monto, descripcion, tipo, fecha, origen, local_id, tarjeta_id, cuotas, emocion, kakeibo,
          moneda_original, monto_original, tasa, registrado_at)
       VALUES ($1, (SELECT id FROM categorias WHERE key = $2), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
               now() - make_interval(secs => $16::numeric / 1000))
       ON CONFLICT (usuario_id, local_id) WHERE local_id IS NOT NULL DO NOTHING
       RETURNING *
     )
     SELECT ${COLUMNS} FROM ins t ${JOIN}`,
    [
      data.userId,
      data.category,
      data.amount,
      data.description,
      data.type,
      data.date,
      data.source,
      data.localId ?? null,
      data.card ?? null,
      data.card ? (data.installments ?? 1) : null,
      data.emotion ?? null,
      data.kakeibo ?? null,
      data.original?.currency ?? null,
      data.original?.amount ?? null,
      data.original?.rate ?? null,
      data.pendingMs ?? null,
    ],
  );
  // `undefined` solo si otra petición ya guardó ese `localId` (se busca con `findByLocalId`).
  return rows[0];
}

/**
 * Busca una transacción no borrada de un usuario (RN-01: nunca la de otro).
 * @param {string} id
 * @param {string} userId
 * @param {import("pg").PoolClient|import("pg").Pool} [client] Con `FOR UPDATE` si es de una transacción SQL.
 * @returns {Promise<TransactionRecord|null>}
 */
export async function findTransaction(id, userId, client = pool) {
  const lock = client === pool ? '' : ' FOR UPDATE OF t';
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM transacciones t ${JOIN}
     WHERE t.id = $1 AND t.usuario_id = $2 AND t.deleted_at IS NULL${lock}`,
    [id, userId],
  );
  return rows[0] ?? null;
}

/**
 * Último movimiento que anotó el bot de WhatsApp y que todavía se puede corregir o borrar desde allá
 * (B07-3 R24 y R25): guardado hace menos de 24 horas y antes de la orden. Mira cuándo se guardó, no
 * la fecha del gasto ni la última edición, para que corregirlo no alargue el plazo.
 * @param {string} userId
 * @param {Date} before Hora de la orden.
 * @returns {Promise<TransactionRecord|null>}
 */
export async function findLastFromBot(userId, before) {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM transacciones t ${JOIN}
     WHERE t.usuario_id = $1 AND t.deleted_at IS NULL AND t.local_id LIKE 'wa-%'
       AND t.created_at > now() - interval '24 hours' AND t.created_at < $2
     ORDER BY t.created_at DESC LIMIT 1`,
    [userId, before],
  );
  return rows[0] ?? null;
}

/**
 * Un movimiento con el mismo monto entre un día antes y uno después: puede ser el mismo, anotado por
 * otro lado (la misma regla de «posible duplicado» de los pagos por confirmar).
 * @param {string} userId
 * @param {number} amount
 * @param {string} date AAAA-MM-DD.
 * @returns {Promise<TransactionRecord|null>}
 */
export async function findSimilar(userId, amount, date) {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM transacciones t ${JOIN}
     WHERE t.usuario_id = $1 AND t.deleted_at IS NULL AND t.monto = $2
       AND t.fecha BETWEEN $3::date - 1 AND $3::date + 1
     ORDER BY abs(t.fecha - $3::date), t.created_at DESC LIMIT 1`,
    [userId, amount, date],
  );
  return rows[0] ?? null;
}

/**
 * Lista las transacciones de un usuario, de la más reciente a la más antigua.
 * @param {{ userId: string, type?: string, category?: string, q?: string, from?: string, to?: string, limit: number, offset: number }} filters
 * @returns {Promise<{ rows: TransactionRecord[], total: number }>}
 */
export async function listTransactions({ userId, type, category, q, from, to, limit, offset }) {
  const params = [userId];
  const where = ['t.usuario_id = $1', 't.deleted_at IS NULL'];
  const add = (condition, value) => {
    params.push(value);
    where.push(condition.replace('?', `$${params.length}`));
  };
  if (type) add('t.tipo = ?', type);
  if (category) add('c.key = ?', category);
  // Búsqueda por texto en la descripción, sin distinguir tildes ni mayúsculas ("cafe" = "Café"; la
  // ñ se conserva). Se escapan % y _ para tomarlos literalmente.
  if (q) {
    const plain = (text) => `translate(lower(${text}), 'áéíóúüÁÉÍÓÚÜ', 'aeiouuaeiouu')`;
    add(`${plain('t.descripcion')} LIKE ${plain('?')} ESCAPE '\\'`, `%${q.replace(/[\\%_]/g, '\\$&')}%`);
  }
  if (from) add('t.fecha >= ?', from);
  if (to) add('t.fecha <= ?', to);
  const clause = where.join(' AND ');

  const [data, count] = await Promise.all([
    pool.query(
      `SELECT ${COLUMNS} FROM transacciones t ${JOIN}
       WHERE ${clause}
       ORDER BY t.fecha DESC, t.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    ),
    pool.query(
      `SELECT count(*)::int AS total FROM transacciones t ${JOIN} WHERE ${clause}`,
      params,
    ),
  ]);
  return { rows: data.rows, total: count.rows[0].total };
}

/**
 * Modifica los campos indicados de una transacción del usuario.
 * @param {string} id
 * @param {string} userId
 * @param {{ amount?: number, description?: string, type?: string, date?: string, category?: string|null, source?: string, card?: string|null, installments?: number|null }} changes `card` e `installments` ya resueltos por el servicio (`null` los quita).
 * @returns {Promise<TransactionRecord|null>} La transacción actualizada, o `null` si no existe o no es suya.
 */
export async function updateTransaction(id, userId, changes) {
  const params = [id, userId];
  const sets = ['updated_at = now()'];
  const set = (column, value) => {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  };
  if (changes.amount !== undefined) set('monto', changes.amount);
  if (changes.description !== undefined) set('descripcion', changes.description);
  if (changes.type !== undefined) set('tipo', changes.type);
  if (changes.date !== undefined) set('fecha', changes.date);
  if (changes.source !== undefined) set('origen', changes.source);
  if (changes.card !== undefined) set('tarjeta_id', changes.card);
  if (changes.installments !== undefined) set('cuotas', changes.installments);
  if (changes.emotion !== undefined) set('emocion', changes.emotion);
  if (changes.kakeibo !== undefined) set('kakeibo', changes.kakeibo);
  if (changes.original !== undefined) {
    set('moneda_original', changes.original?.currency ?? null);
    set('monto_original', changes.original?.amount ?? null);
    set('tasa', changes.original?.rate ?? null);
  }
  if (changes.category !== undefined) {
    params.push(changes.category);
    sets.push(`categoria_id = (SELECT id FROM categorias WHERE key = $${params.length})`);
  }

  const { rows } = await pool.query(
    `WITH upd AS (
       UPDATE transacciones t SET ${sets.join(', ')}
       WHERE t.id = $1 AND t.usuario_id = $2 AND t.deleted_at IS NULL
       RETURNING t.*
     )
     SELECT ${COLUMNS} FROM upd t ${JOIN}`,
    params,
  );
  return rows[0] ?? null;
}

/**
 * Borrado lógico: marca `deleted_at` para que la sincronización pueda propagarlo.
 * @param {string} id
 * @param {string} userId
 * @param {import("pg").PoolClient|import("pg").Pool} [client] Cliente de una transacción SQL.
 * @returns {Promise<boolean>} `true` si se borró; `false` si no existe o no es del usuario.
 */
export async function softDeleteTransaction(id, userId, client = pool) {
  const { rowCount } = await client.query(
    `UPDATE transacciones SET deleted_at = now(), updated_at = now()
     WHERE id = $1 AND usuario_id = $2 AND deleted_at IS NULL`,
    [id, userId],
  );
  return rowCount > 0;
}

/**
 * Suma los montos del usuario entre dos fechas (inclusive), sin contar las borradas.
 * Devuelve dos agrupaciones: por categoría (para la dona) y por día o mes (para las barras), con
 * el ahorro (`SAVINGS_CATEGORY`) en su propia fila (`saving: true`) para que el servicio lo aparte.
 * Con `groupBy: 'month'` cada punto de la serie usa el día 1 del mes como fecha.
 * @param {{ userId: string, from: string, to: string, groupBy: 'day'|'month' }} range
 * @returns {Promise<{
 *   byCategory: Array<{ type: 'ingreso'|'gasto', category: string|null, total: number }>,
 *   series: Array<{ date: string, type: 'ingreso'|'gasto', saving: boolean, total: number }>
 * }>}
 */
export async function summarizeTransactions({ userId, from, to, groupBy }) {
  const where = 't.usuario_id = $1 AND t.deleted_at IS NULL AND t.fecha BETWEEN $2 AND $3';
  const params = [userId, from, to];
  const bucket = groupBy === 'month' ? "date_trunc('month', t.fecha)" : 't.fecha';

  const [byCategory, series] = await Promise.all([
    pool.query(
      `SELECT t.tipo AS type, c.key AS category, round(sum(t.monto), 2)::float8 AS total
       FROM transacciones t ${JOIN}
       WHERE ${where}
       GROUP BY t.tipo, c.key
       ORDER BY total DESC`,
      params,
    ),
    pool.query(
      `SELECT to_char(${bucket}, 'YYYY-MM-DD') AS date, t.tipo AS type,
              (c.key IS NOT DISTINCT FROM $4) AS saving,
              round(sum(t.monto), 2)::float8 AS total
       FROM transacciones t ${JOIN}
       WHERE ${where}
       GROUP BY 1, t.tipo, 3
       ORDER BY 1`,
      [...params, SAVINGS_CATEGORY],
    ),
  ]);
  return { byCategory: byCategory.rows, series: series.rows };
}

/**
 * Gasto que creó Rinde y no la persona: abono o saldo de una cuenta, aporte a una vaca o meta, o ajuste
 * de tarjeta. Es el `gasto_del_sistema` de `ml/docs/senales.md`; `$1` es el usuario.
 */
const SYSTEM_EXPENSE = `t.id IN (${DEBT_PAYMENT_IDS} UNION ${VACA_CONTRIBUTION_IDS}
  UNION SELECT transaccion_id FROM ajustes_tarjeta WHERE usuario_id = $1 AND transaccion_id IS NOT NULL)`;

/**
 * Gastos de la semana para la reflexión (FT-0070): cuántos y cuánto por emoción, por grupo Kakeibo y
 * según si los creó Rinde (una fila por combinación; `null` si no se marcó); los que no convencieron,
 * del más grande al más chico; y hasta 5 sin grupo, del más reciente al más viejo, para clasificarlos
 * (B18-15). Sin lo apartado en ahorro (`SAVINGS_CATEGORY`), que no es un gasto.
 * @param {{ userId: string, from: string, to: string }} range Fechas AAAA-MM-DD, incluidas.
 * @returns {Promise<{ groups: Array<{ emotion: string|null, kakeibo: string|null, system: boolean, count: number, total: number }>, regrets: Array<{ id: string, description: string, amount: number, date: string, emotion: string }>, pendingKakeibo: TransactionRecord[] }>}
 */
export async function reflectionTotals({ userId, from, to }) {
  const where = `t.usuario_id = $1 AND t.deleted_at IS NULL AND t.tipo = 'gasto'
    AND t.fecha BETWEEN $2 AND $3 AND c.key IS DISTINCT FROM $4`;
  const params = [userId, from, to, SAVINGS_CATEGORY];
  const [groups, regrets, pending] = await Promise.all([
    pool.query(
      `SELECT t.emocion AS emotion, t.kakeibo, ${SYSTEM_EXPENSE} AS system, count(*)::int AS count,
              round(sum(t.monto), 2)::float8 AS total
       FROM transacciones t ${JOIN}
       WHERE ${where}
       GROUP BY 1, 2, 3`,
      params,
    ),
    pool.query(
      `SELECT t.id, t.descripcion AS description, t.monto::float8 AS amount,
              to_char(t.fecha, 'YYYY-MM-DD') AS date, t.emocion AS emotion
       FROM transacciones t ${JOIN}
       WHERE ${where} AND t.emocion IN ('no_lo_necesitaba', 'me_arrepiento')
       ORDER BY t.monto DESC, t.fecha DESC
       LIMIT 3`,
      params,
    ),
    pool.query(
      `SELECT ${COLUMNS}
       FROM transacciones t ${JOIN}
       WHERE ${where} AND t.kakeibo IS NULL AND NOT ${SYSTEM_EXPENSE}
       ORDER BY t.fecha DESC, t.created_at DESC
       LIMIT 5`,
      params,
    ),
  ]);
  return { groups: groups.rows, regrets: regrets.rows, pendingKakeibo: pending.rows };
}

/**
 * Movimientos de un usuario entre dos fechas (incluidas) para exportarlos, del más antiguo al
 * más reciente. Trae el nombre legible de la categoría en vez de su clave.
 * @param {{ userId: string, from: string, to: string }} filters Fechas AAAA-MM-DD ya validadas.
 * @returns {Promise<Array<{ date: string, type: 'ingreso'|'gasto', categoryName: string|null, description: string, amount: number, source: 'manual'|'ia'|'sin_clasificar' }>>}
 */
export async function listForExport({ userId, from, to }) {
  const { rows } = await pool.query(
    `SELECT to_char(t.fecha, 'YYYY-MM-DD') AS date, t.tipo AS type, c.key AS category, c.nombre AS "categoryName",
            t.descripcion AS description, t.monto::float8 AS amount, t.origen AS source
       FROM transacciones t ${JOIN}
      WHERE t.usuario_id = $1 AND t.deleted_at IS NULL AND t.fecha BETWEEN $2 AND $3
      ORDER BY t.fecha ASC, t.created_at ASC`,
    [userId, from, to],
  );
  return rows;
}
