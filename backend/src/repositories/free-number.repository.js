import { DEBT_PAYMENT_IDS } from './analytics.repository.js';
import { commitmentColumns } from './money-profile.repository.js';

/**
 * Lecturas del número libre (B03-2). Todas reciben el cliente de una transacción de una sola foto
 * (B03-1 R4) y leen los montos como texto exacto (`NUMERIC::text`, R12), nunca con `float8`.
 */

/**
 * Zona horaria y moneda de la persona. Es la primera consulta de la foto.
 * @param {import('pg').PoolClient} client
 * @param {string} userId
 * @returns {Promise<{ timezone: string|null, currency: string }|null>}
 */
export async function readUser(client, userId) {
  const { rows } = await client.query(
    `SELECT timezone, moneda AS currency FROM usuarios WHERE id = $1`,
    [userId],
  );
  return rows[0] ?? null;
}

/**
 * Cómo le entra la plata y la plata de hoy, con la misma regla de `currentMoney`: lo anotado, salvo
 * que la persona haya corregido su saldo o lo anotado no diga nada útil (≤ 0); entonces el saldo
 * más lo anotado después. Diferencias con `/money-profile/plan` (B03-1 R11 y R12): solo cuenta
 * movimientos con fecha ≤ hoy y suma en NUMERIC. `money` es `null` si no hay saldo del que partir.
 * @param {import('pg').PoolClient} client
 * @param {string} userId
 * @param {string} today AAAA-MM-DD en la zona de la persona.
 * @returns {Promise<{ incomeType: string|null, payDays: number[]|null, money: string|null }>}
 */
export async function readMoney(client, userId, today) {
  const { rows } = await client.query(
    `WITH mv AS (
       SELECT CASE WHEN t.tipo = 'ingreso' THEN t.monto ELSE -t.monto END AS delta,
              t.fecha, COALESCE(t.registrado_at, t.created_at) AS at
       FROM transacciones t
       WHERE t.usuario_id = $1 AND t.deleted_at IS NULL AND t.fecha <= $2::date
         AND (t.tipo = 'ingreso' OR (t.tipo = 'gasto' AND t.tarjeta_id IS NULL))
       UNION ALL
       SELECT -g.monto, g.fecha, g.created_at
       FROM pagos_tarjeta g
       WHERE g.usuario_id = $1 AND g.deleted_at IS NULL AND g.fecha <= $2::date
     ),
     ledger AS (SELECT COALESCE(SUM(delta), 0) AS total FROM mv)
     SELECT p.tipo_ingreso AS "incomeType", p.dias_pago::int[] AS "payDays",
            (CASE WHEN COALESCE(p.saldo_corregido, false) OR ledger.total <= 0
                  THEN p.saldo_inicial + (SELECT COALESCE(SUM(delta), 0) FROM mv
                                          WHERE mv.at > p.saldo_at
                                            AND mv.fecha >= (p.saldo_at AT TIME ZONE u.timezone)::date)
                  ELSE ledger.total END)::text AS money
     FROM usuarios u LEFT JOIN perfiles_financieros p ON p.usuario_id = u.id, ledger
     WHERE u.id = $1`,
    [userId, today],
  );
  return rows[0];
}

/**
 * Pagos fijos con el monto exacto y el día en que se crearon, en la zona de la persona.
 * @param {import('pg').PoolClient} client
 * @param {string} userId
 * @returns {Promise<object[]>}
 */
export async function readCommitments(client, userId) {
  const { rows } = await client.query(
    `SELECT ${commitmentColumns('c.')}, c.monto::text AS "exactAmount",
            to_char(c.created_at AT TIME ZONE u.timezone, 'YYYY-MM-DD') AS "createdOn"
     FROM compromisos c JOIN usuarios u ON u.id = c.usuario_id
     WHERE c.usuario_id = $1`,
    [userId],
  );
  return rows.map(({ exactAmount, ...c }) => ({ ...c, amount: exactAmount }));
}

/**
 * Gastos no borrados entre dos fechas (incluidas). `linked`: ya pagó otra obligación (un abono o el
 * saldo de una deuda, o un aporte a una vaca) y no puede pagar un pago fijo (B03-1 R9.3).
 * @param {import('pg').PoolClient} client
 * @param {string} userId
 * @param {string} from AAAA-MM-DD
 * @param {string} to AAAA-MM-DD
 * @returns {Promise<Array<{ amount: string, description: string, date: string, linked: boolean }>>}
 */
export async function readExpenses(client, userId, from, to) {
  const { rows } = await client.query(
    `SELECT t.monto::text AS amount, COALESCE(t.descripcion, '') AS description,
            to_char(t.fecha, 'YYYY-MM-DD') AS date,
            (t.id IN (${DEBT_PAYMENT_IDS})
             OR t.id IN (SELECT transaccion_id FROM vaca_aportes WHERE usuario_id = $1 AND transaccion_id IS NOT NULL))
              AS linked
     FROM transacciones t
     WHERE t.usuario_id = $1 AND t.deleted_at IS NULL AND t.tipo = 'gasto' AND t.fecha BETWEEN $2 AND $3`,
    [userId, from, to],
  );
  return rows;
}
