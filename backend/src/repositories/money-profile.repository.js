import { pool } from '../config/db.js';
import { DEBT_PAYMENT_IDS, VACA_CONTRIBUTION_IDS } from './analytics.repository.js';
import { claimKey } from './idempotency.repository.js';

/**
 * @typedef {object} CommitmentRecord
 * @property {string} id UUID del compromiso.
 * @property {string} name Nombre con el que el usuario lo reconoce.
 * @property {number} amount Lo que se paga cada vez.
 * @property {number} dayOfMonth Día del mes en que se paga; en los anclados a una fecha, el día de `startDate`.
 * @property {'fixed'|'subscription'} kind Pago fijo o suscripción (FT-0067).
 * @property {'monthly'|'yearly'|'twice_monthly'|'biweekly'|'weekly'|'once'} frequency
 * @property {number|null} month Mes del cobro si es anual.
 * @property {string|null} startDate AAAA-MM-DD del primer pago (semanal, cada 15 días o una sola vez).
 * @property {number|null} secondDay Segundo día del mes si es dos veces al mes.
 */

/**
 * @typedef {object} ProfileRecord
 * @property {'fecha_fija'|'sin_fecha'|null} incomeType
 * @property {number[]} payDays
 * @property {number|null} balance Plata que el usuario dijo tener.
 * @property {Date|null} balanceAt Cuándo lo dijo.
 * @property {boolean} balanceCorrected `true` si el usuario fijó ese saldo a propósito.
 * @property {Date|null} welcomeAt Cuándo respondió u omitió la bienvenida.
 * @property {Date|null} tutorialAt Cuándo terminó u omitió el tutorial (FT-0071).
 * @property {number} version Sube con cada escritura del perfil (saldo, tipo, días, fuentes).
 */

/** Tipo y frecuencia de la API a la base (FT-0067). 'quincenal' es cada 15 días, como en las deudas. */
const KIND_DB = { fixed: 'pago_fijo', subscription: 'suscripcion' };
const FREQUENCY_DB = {
  monthly: 'mensual',
  yearly: 'anual',
  twice_monthly: 'dos_al_mes',
  biweekly: 'quincenal',
  weekly: 'semanal',
  once: 'unico',
};

/**
 * Columnas de un compromiso como las devuelve la API.
 * @param {string} [p] Alias de la tabla con punto (`'c.'`).
 * @returns {string}
 */
export const commitmentColumns = (p = '') => `${p}id, ${p}nombre AS name, ${p}monto::float8 AS amount, ${p}dia_mes::int AS "dayOfMonth",
  CASE ${p}tipo WHEN 'suscripcion' THEN 'subscription' ELSE 'fixed' END AS kind,
  CASE ${p}frecuencia ${Object.entries(FREQUENCY_DB).map(([api, db]) => `WHEN '${db}' THEN '${api}'`).join(' ')} END AS frequency,
  ${p}mes::int AS month, to_char(${p}fecha_inicio, 'YYYY-MM-DD') AS "startDate", ${p}dia_mes_2::int AS "secondDay"`;
const COMMITMENT_COLUMNS = commitmentColumns();

/**
 * Crea un compromiso; si ya hay uno con ese nombre no hace nada. Valores de `commitmentValues` y $10. Con $10
 * (`createdOn`) queda creado al empezar ese día en la zona de la persona: el número libre cuenta desde ahí.
 */
const INSERT_COMMITMENT = `INSERT INTO compromisos (usuario_id, nombre, monto, dia_mes, tipo, frecuencia, mes, fecha_inicio, dia_mes_2, created_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
          COALESCE((SELECT $10::date::timestamp AT TIME ZONE u.timezone FROM usuarios u WHERE u.id = $1), now()))
  ON CONFLICT (usuario_id, lower(nombre)) DO NOTHING`;

/**
 * @param {string} userId
 * @param {import('../validators/money-profile.validator.js').NewCommitment} data
 * @returns {unknown[]} Valores para `INSERT_COMMITMENT` ($1 a $9).
 */
function commitmentValues(userId, { name, amount, dayOfMonth, kind = 'fixed', frequency = 'monthly', month = null, startDate = null, secondDay = null }) {
  return [userId, name, amount, dayOfMonth, KIND_DB[kind], FREQUENCY_DB[frequency], month, startDate, secondDay];
}

/**
 * Guarda el perfil. La hora del saldo solo cambia si cambió el saldo o si el usuario lo corrigió
 * ($6): si no, lo registrado desde entonces dejaría de contar. Con $8 (`expectedVersion`) solo
 * actualiza si la versión guardada es esa; si no, no devuelve fila y no cambia nada. Con $9 (hace cuántos
 * milisegundos dijo el saldo, B04-8) manda esa hora, aunque el saldo sea el mismo.
 */
const SAVE_PROFILE = `INSERT INTO perfiles_financieros AS p
    (usuario_id, tipo_ingreso, dias_pago, saldo_inicial, saldo_at, bienvenida_at, saldo_corregido)
  VALUES ($1, $2, $3, $4, CASE WHEN $4::numeric IS NULL THEN NULL ELSE now() - make_interval(secs => COALESCE($9::numeric, 0) / 1000) END, CASE WHEN $5 THEN now() END, $7)
  ON CONFLICT (usuario_id) DO UPDATE SET
    tipo_ingreso = EXCLUDED.tipo_ingreso,
    dias_pago = EXCLUDED.dias_pago,
    saldo_inicial = EXCLUDED.saldo_inicial,
    saldo_at = CASE WHEN NOT $6 AND $9::numeric IS NULL AND p.saldo_inicial IS NOT DISTINCT FROM EXCLUDED.saldo_inicial
                    THEN p.saldo_at ELSE EXCLUDED.saldo_at END,
    bienvenida_at = COALESCE(p.bienvenida_at, EXCLUDED.bienvenida_at),
    saldo_corregido = p.saldo_corregido OR EXCLUDED.saldo_corregido,
    version = p.version + 1,
    updated_at = now()
  WHERE $8::int IS NULL OR p.version = $8::int
  RETURNING version`;

/** Respuestas nuevas de la bienvenida (B02-8): nombre en la API → columna. */
const ANSWER_COLUMNS = { debts: 'deudas_declaradas', improveFirst: 'que_mejorar', usuallyEnough: 'te_alcanza' };

const UNIQUE_VIOLATION = '23505';

/**
 * Perfil del usuario.
 * @param {string} userId
 * @returns {Promise<ProfileRecord|null>} `null` si todavía no tiene.
 */
export async function findProfile(userId) {
  const { rows } = await pool.query(
    `SELECT tipo_ingreso AS "incomeType", dias_pago::int[] AS "payDays",
            saldo_inicial::float8 AS balance, saldo_at AS "balanceAt",
            saldo_corregido AS "balanceCorrected", bienvenida_at AS "welcomeAt",
            tutorial_at AS "tutorialAt", version,
            deudas_declaradas AS debts, que_mejorar AS "improveFirst", te_alcanza AS "usuallyEnough"
     FROM perfiles_financieros WHERE usuario_id = $1`,
    [userId],
  );
  return rows[0] ?? null;
}

/**
 * El perfil interno ya calculado (B02-7). Va aparte de `findProfile` para que no llegue a ninguna
 * respuesta (B04-1 §5.4).
 * @param {string} userId
 * @returns {Promise<string|null>} `null` si todavía no se calcula.
 */
export async function findInitialProfile(userId) {
  const { rows } = await pool.query('SELECT perfil_inicial AS perfil FROM perfiles_financieros WHERE usuario_id = $1', [userId]);
  return rows[0]?.perfil ?? null;
}

/**
 * Guarda el perfil interno una sola vez y devuelve el que quedó: con dos cierres a la vez los dos
 * leen el mismo (B04-1 §5.3). No sube `version`: la persona no cambió nada.
 * @param {string} userId
 * @param {string} perfil
 * @param {string} rulesVersion
 * @returns {Promise<string>}
 */
export async function saveInitialProfile(userId, perfil, rulesVersion) {
  await pool.query(
    `UPDATE perfiles_financieros SET perfil_inicial = $2, perfil_reglas_version = $3, updated_at = now()
     WHERE usuario_id = $1 AND perfil_inicial IS NULL`,
    [userId, perfil, rulesVersion],
  );
  return findInitialProfile(userId);
}

/**
 * Lo registrado después de que el usuario dijo cuánta plata tenía. Un movimiento nuevo con fecha
 * anterior a ese día ya estaba incluido en el saldo: no se cuenta. «Después» es cuando la persona lo
 * anotó (`registrado_at`, RIN-011), no cuando llegó al servidor: lo anotado sin conexión antes de
 * corregir el saldo ya estaba en el saldo que dio. Sin `registrado_at` (apps viejas), `created_at`. Las compras con tarjeta no
 * restan (todavía no salió la plata); los pagos de tarjeta sí.
 * @param {string} userId
 * @returns {Promise<{ income: number, expense: number }>}
 */
export async function changesSinceBalance(userId) {
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(t.monto) FILTER (WHERE t.tipo = 'ingreso'), 0)::float8 AS income,
            (COALESCE(SUM(t.monto) FILTER (WHERE t.tipo = 'gasto' AND t.tarjeta_id IS NULL), 0)
             + COALESCE((SELECT SUM(g.monto) FROM pagos_tarjeta g
                         JOIN perfiles_financieros p2 ON p2.usuario_id = g.usuario_id
                         JOIN usuarios u2 ON u2.id = g.usuario_id
                         WHERE g.usuario_id = $1 AND g.deleted_at IS NULL
                           AND g.created_at > p2.saldo_at
                           AND g.fecha >= (p2.saldo_at AT TIME ZONE u2.timezone)::date), 0))::float8 AS expense
     FROM perfiles_financieros p
     JOIN usuarios u ON u.id = p.usuario_id
     JOIN transacciones t ON t.usuario_id = p.usuario_id
     WHERE p.usuario_id = $1 AND t.deleted_at IS NULL AND COALESCE(t.registrado_at, t.created_at) > p.saldo_at
       AND t.fecha >= (p.saldo_at AT TIME ZONE u.timezone)::date`,
    [userId],
  );
  return rows[0];
}

/**
 * Todo lo que el usuario ha registrado, sin importar la fecha (gastos sin tarjeta + pagos de tarjeta).
 * @param {string} userId
 * @returns {Promise<{ income: number, expense: number }>}
 */
export async function movementTotals(userId) {
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(monto) FILTER (WHERE tipo = 'ingreso'), 0)::float8 AS income,
            (COALESCE(SUM(monto) FILTER (WHERE tipo = 'gasto' AND tarjeta_id IS NULL), 0)
             + COALESCE((SELECT SUM(monto) FROM pagos_tarjeta WHERE usuario_id = $1 AND deleted_at IS NULL), 0))::float8 AS expense
     FROM transacciones WHERE usuario_id = $1 AND deleted_at IS NULL`,
    [userId],
  );
  return rows[0];
}

/**
 * Gastos de un día, con la hora en que la persona los anotó (la misma regla de `changesSinceBalance`). `debtPayment`: salió de abonar o saldar una
 * cuenta personal.
 * @param {string} userId
 * @param {string} date AAAA-MM-DD
 * @returns {Promise<Array<{ description: string, amount: number, createdAt: Date, debtPayment: boolean }>>}
 */
export async function expensesOfDay(userId, date) {
  const { rows } = await pool.query(
    `SELECT t.descripcion AS description, t.monto::float8 AS amount,
            COALESCE(t.registrado_at, t.created_at) AS "createdAt",
            (d.id IS NOT NULL) AS "debtPayment",
            (t.id IN (${VACA_CONTRIBUTION_IDS})) AS "vacaContribution", c.key AS category
     FROM transacciones t LEFT JOIN (${DEBT_PAYMENT_IDS}) d ON d.id = t.id
     LEFT JOIN categorias c ON c.id = t.categoria_id
     WHERE t.usuario_id = $1 AND t.deleted_at IS NULL AND t.tipo = 'gasto' AND t.fecha = $2`,
    [userId, date],
  );
  return rows;
}

/**
 * Crea o reemplaza el perfil.
 * @param {string} userId
 * @param {import('../validators/money-profile.validator.js').ProfileData} data
 * @param {{ before: number, after: number }|null} [adjustment] Rastro de la corrección de saldo (FT-0062).
 * @param {number|null} [expectedVersion] Solo guarda si la versión guardada es esta.
 * @returns {Promise<boolean>} `false` si la versión no coincidía: no se guardó nada.
 */
export async function saveProfile(userId, { incomeType, payDays, balance, resetBalance = false }, adjustment = null, expectedVersion = null) {
  const values = [userId, incomeType, payDays, balance, false, resetBalance, resetBalance, expectedVersion, null];
  if (!adjustment) return (await pool.query(SAVE_PROFILE, values)).rowCount > 0;
  // El saldo y su rastro se guardan juntos o no se guarda ninguno.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if ((await client.query(SAVE_PROFILE, values)).rowCount === 0) {
      await client.query('ROLLBACK');
      return false;
    }
    await client.query(
      'INSERT INTO ajustes_saldo (usuario_id, saldo_antes, saldo_despues) VALUES ($1, $2, $3)',
      [userId, adjustment.before, adjustment.after],
    );
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Tope de ajustes por consulta: nadie corrige el saldo tantas veces en un mes. */
const MAX_ADJUSTMENTS = 100;

/**
 * Correcciones de saldo del usuario, de la más reciente a la más antigua (FT-0062).
 * @param {string} userId
 * @param {{ from?: string, to?: string }} [range] Días (AAAA-MM-DD) en la zona del usuario.
 * @returns {Promise<Array<{ id: string, before: number, after: number, date: string, createdAt: Date }>>}
 */
export async function listAdjustments(userId, { from = null, to = null } = {}) {
  const { rows } = await pool.query(
    `SELECT a.id, a.saldo_antes::float8 AS before, a.saldo_despues::float8 AS after,
            to_char(a.created_at AT TIME ZONE u.timezone, 'YYYY-MM-DD') AS date,
            a.created_at AS "createdAt"
     FROM ajustes_saldo a JOIN usuarios u ON u.id = a.usuario_id
     WHERE a.usuario_id = $1
       AND ($2::date IS NULL OR (a.created_at AT TIME ZONE u.timezone)::date >= $2::date)
       AND ($3::date IS NULL OR (a.created_at AT TIME ZONE u.timezone)::date <= $3::date)
     ORDER BY a.created_at DESC LIMIT ${MAX_ADJUSTMENTS}`,
    [userId, from, to],
  );
  return rows;
}

/**
 * Guarda de una vez lo respondido en la bienvenida y la marca como vista. Reintentar no repite
 * compromisos ni pisa los que ya existían.
 * @param {string} userId
 *
 * Con `claim` (cabecera `Idempotency-Key`) la llave se reclama en la misma transacción: si ya se
 * usó con la misma huella no se aplica nada otra vez; si falla algo, la llave tampoco queda.
 * @param {import('../validators/money-profile.validator.js').ProfileData & { commitments: import('../validators/money-profile.validator.js').NewCommitment[] }} data
 * @param {{ scope: string, key: string, fingerprint: string }|null} [claim]
 * @param {number|null} [expectedVersion] Se revisa después de la llave: una repetición no choca.
 * @param {{ balancePendingMs?: number|null, check?: () => void }} [dates] `check` lanza si una fecha no sirve. Corre
 * después de reclamar la llave y antes de escribir: una repetición no lo ejecuta y un rechazo deja la llave libre.
 * @returns {Promise<'applied'|'replayed'|'reused'|'conflict'>} `'reused'`: la llave ya se usó con otros
 * datos; `'conflict'`: la versión no coincidía (en ninguno de los dos se aplicó nada ni queda la llave).
 */
export async function saveWelcome(userId, { incomeType, payDays, balance, balanceCorrected, commitments, answers = {} }, claim = null, expectedVersion = null, { balancePendingMs = null, check = () => {} } = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (claim) {
      const outcome = await claimKey(client, userId, claim);
      if (outcome !== 'applied') {
        await client.query('ROLLBACK');
        return outcome;
      }
    }
    check();
    const saved = await client.query(SAVE_PROFILE, [userId, incomeType, payDays, balance, true, false, balanceCorrected ?? balance !== null, expectedVersion, balancePendingMs]);
    if (saved.rowCount === 0) {
      await client.query('ROLLBACK');
      return 'conflict';
    }
    // Solo las respuestas que vinieron: una app vieja no borra lo que respondió en la nueva (B04-1 §5.2).
    const sets = Object.keys(answers).map((field, i) => `${ANSWER_COLUMNS[field]} = $${i + 2}`);
    if (sets.length > 0) {
      await client.query(`UPDATE perfiles_financieros SET ${sets.join(', ')} WHERE usuario_id = $1`, [userId, ...Object.values(answers)]);
    }
    // Con su tipo y su frecuencia: antes se guardaban todos como pago fijo mensual.
    for (const commitment of commitments) {
      await client.query(INSERT_COMMITMENT, [...commitmentValues(userId, commitment), commitment.createdOn ?? null]);
    }
    await client.query('COMMIT');
    return 'applied';
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Compromisos del usuario, por día de pago.
 * @param {string} userId
 * @returns {Promise<CommitmentRecord[]>}
 */
export async function listCommitments(userId) {
  const { rows } = await pool.query(
    `SELECT ${COMMITMENT_COLUMNS} FROM compromisos WHERE usuario_id = $1 ORDER BY dia_mes, lower(nombre)`,
    [userId],
  );
  return rows;
}

/**
 * Cuántos compromisos tiene el usuario.
 * @param {string} userId
 * @returns {Promise<number>}
 */
export async function countCommitments(userId) {
  const { rows } = await pool.query('SELECT count(*)::int AS total FROM compromisos WHERE usuario_id = $1', [userId]);
  return rows[0].total;
}

/**
 * Crea un compromiso. Si ya hay uno con ese nombre no inserta nada.
 * @param {string} userId
 * @param {import('../validators/money-profile.validator.js').NewCommitment} data
 * @returns {Promise<CommitmentRecord|null>} `null` si el nombre ya existía.
 */
export async function insertCommitment(userId, data) {
  const { rows } = await pool.query(`${INSERT_COMMITMENT} RETURNING ${COMMITMENT_COLUMNS}`, [...commitmentValues(userId, data), null]);
  return rows[0] ?? null;
}

/**
 * Cambia un compromiso propio (RN-01: nunca el de otro usuario).
 * @param {string} id
 * @param {string} userId
 * @param {import('../validators/money-profile.validator.js').NewCommitment} data
 * @returns {Promise<CommitmentRecord|'duplicate'|null>} `'duplicate'` si el nombre ya lo usa otro; `null` si no existe.
 */
export async function updateCommitment(id, userId, data) {
  try {
    const [, ...values] = commitmentValues(userId, data);
    const { rows } = await pool.query(
      `UPDATE compromisos SET nombre = $3, monto = $4, dia_mes = $5, tipo = $6, frecuencia = $7, mes = $8,
              fecha_inicio = $9, dia_mes_2 = $10
       WHERE id = $1 AND usuario_id = $2 RETURNING ${COMMITMENT_COLUMNS}`,
      [id, userId, ...values],
    );
    return rows[0] ?? null;
  } catch (err) {
    if (err.code === UNIQUE_VIOLATION) return 'duplicate';
    throw err;
  }
}

/**
 * Elimina un compromiso propio.
 * @param {string} id
 * @param {string} userId
 * @param {import('pg').Pool|import('pg').PoolClient} [client] Para hacerlo dentro de otra transacción.
 * @returns {Promise<boolean>} `false` si no existe o es de otro usuario.
 */
export async function deleteCommitment(id, userId, client = pool) {
  const { rowCount } = await client.query('DELETE FROM compromisos WHERE id = $1 AND usuario_id = $2', [id, userId]);
  return rowCount > 0;
}

/**
 * Compromisos con "Avisarme" configurado (FT-0067), con lo necesario para decidir si hoy toca avisar.
 * Sin configuración no se avisa: así nadie empieza a recibir avisos de pagos que ya tenía.
 * @returns {Promise<Array<CommitmentRecord & { userId: string, timezone: string, time: string, daysBefore: number[], channel: string }>>}
 */
export async function listCommitmentsWithReminder() {
  const { rows } = await pool.query(
    `SELECT ${commitmentColumns('c.')},
            c.usuario_id AS "userId", u.timezone,
            COALESCE(to_char(a.hora, 'HH24:MI'),
                     to_char((SELECT min(t) FROM unnest(u.reminder_times) AS t), 'HH24:MI'), '09:00') AS time,
            a.dias_antes::int[] AS "daysBefore", a.canal AS channel
     FROM compromisos c
     JOIN usuarios u ON u.id = c.usuario_id
     JOIN avisos a ON a.origen_tipo = 'compromiso' AND a.origen_id = c.id
     WHERE cardinality(a.dias_antes) > 0`,
  );
  return rows;
}

/**
 * Marca el tutorial de primera vez como visto (FT-0071). Crea la fila si el usuario aún no tiene
 * perfil; si ya lo había visto, conserva la primera fecha.
 * @param {string} userId
 * @returns {Promise<void>}
 */
export async function markTutorialSeen(userId) {
  await pool.query(
    `INSERT INTO perfiles_financieros (usuario_id, tutorial_at) VALUES ($1, now())
     ON CONFLICT (usuario_id) DO UPDATE SET tutorial_at = COALESCE(perfiles_financieros.tutorial_at, now()), updated_at = now()`,
    [userId],
  );
}
