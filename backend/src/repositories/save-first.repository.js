import { pool } from '../config/db.js';
import { DEBT_PAYMENT_IDS } from './analytics.repository.js';

const MODE_DB = { percent: 'porcentaje', fixed: 'fijo' };

/**
 * «Apartar primero» de la persona con todo lo que pide su cálculo (contrato B17-1 R4 a R8). Es una sola
 * sentencia: configuración, meta, ingresos y aportes salen de la misma foto (R13), también fuera de una
 * transacción. Montos como texto exacto (R15).
 *
 * Los ingresos no traen lo que le pagaron de una cuenta «me deben» (R4.3). Cuando exista el retiro de una meta
 * (DG4-11), aquí se excluye también su ingreso y `total` le resta los retiros (R4.4 y R8).
 * @param {string} userId
 * @param {string} from AAAA-MM-DD
 * @param {string} to AAAA-MM-DD
 * @param {import('pg').Pool|import('pg').PoolClient} [client]
 * @returns {Promise<{ active: boolean, mode: 'percent'|'fixed', value: string, metaId: string|null, since: string,
 *   goal: string|null, total: string|null, incomes: { amount: string, date: string }[],
 *   contributions: { amount: string, date: string }[] }|null>} `null` si nunca lo configuró. `goal` en `null`:
 *   la meta se borró, dejó de ser suya o no tiene su moneda.
 */
export async function readSaveFirst(userId, from, to, client = pool) {
  const { rows } = await client.query(
    `SELECT p.apartar_activo AS active,
            CASE p.apartar_modo WHEN 'porcentaje' THEN 'percent' ELSE 'fixed' END AS mode,
            p.apartar_valor::text AS value, p.apartar_meta_id AS "metaId",
            to_char(p.apartar_desde, 'YYYY-MM-DD') AS since,
            v.meta::text AS goal,
            (SELECT COALESCE(SUM(a.monto), 0)::text FROM vaca_aportes a
             WHERE a.vaca_id = v.id AND a.deleted_at IS NULL) AS total,
            (SELECT COALESCE(json_agg(json_build_object('amount', t.monto::text, 'date', t.fecha)), '[]')
             FROM transacciones t
             WHERE t.usuario_id = $1 AND t.deleted_at IS NULL AND t.tipo = 'ingreso'
               AND t.fecha BETWEEN $2 AND $3 AND t.id NOT IN (${DEBT_PAYMENT_IDS})) AS incomes,
            (SELECT COALESCE(json_agg(json_build_object('amount', a.monto::text, 'date', a.fecha)), '[]')
             FROM vaca_aportes a
             WHERE a.vaca_id = v.id AND a.usuario_id = $1 AND a.deleted_at IS NULL
               AND a.fecha BETWEEN $2 AND $3) AS contributions
     FROM perfiles_financieros p
     JOIN usuarios u ON u.id = p.usuario_id
     LEFT JOIN vacas v ON v.id = p.apartar_meta_id AND v.personal AND v.moneda = u.moneda
       AND EXISTS (SELECT 1 FROM vaca_miembros m WHERE m.vaca_id = v.id AND m.usuario_id = $1)
     WHERE p.usuario_id = $1 AND p.apartar_modo IS NOT NULL`,
    [userId, from, to],
  );
  return rows[0] ?? null;
}

/**
 * Activa o cambia «apartar primero» en una sola sentencia: dos toques a la vez no pueden dejar `since` ni
 * `version` mal. No escribe si ya está guardado lo mismo, o si `expectedVersion` ya no es la guardada.
 * `since` pasa a hoy solo al activar o al cambiar de meta (R3).
 * @param {string} userId
 * @param {{ mode: 'percent'|'fixed', value: number, metaId: string }} data
 * @param {string} today AAAA-MM-DD en la zona de la persona.
 * @param {number|null} expectedVersion
 * @returns {Promise<boolean>} `true` si guardó.
 */
export async function activate(userId, { mode, value, metaId }, today, expectedVersion) {
  const { rowCount } = await pool.query(
    `INSERT INTO perfiles_financieros AS p
       (usuario_id, apartar_activo, apartar_modo, apartar_valor, apartar_meta_id, apartar_desde)
     VALUES ($1, true, $2, $3, $4, $5)
     ON CONFLICT (usuario_id) DO UPDATE SET
       apartar_activo = true,
       apartar_modo = EXCLUDED.apartar_modo,
       apartar_valor = EXCLUDED.apartar_valor,
       apartar_meta_id = EXCLUDED.apartar_meta_id,
       apartar_desde = CASE WHEN p.apartar_activo AND p.apartar_meta_id = EXCLUDED.apartar_meta_id
                            THEN p.apartar_desde ELSE EXCLUDED.apartar_desde END,
       version = p.version + 1,
       updated_at = now()
     WHERE ($6::int IS NULL OR p.version = $6::int)
       AND (p.apartar_activo, p.apartar_modo, p.apartar_valor, p.apartar_meta_id)
           IS DISTINCT FROM (true, EXCLUDED.apartar_modo, EXCLUDED.apartar_valor, EXCLUDED.apartar_meta_id)`,
    [userId, MODE_DB[mode], value, metaId, today, expectedVersion],
  );
  return rowCount > 0;
}

/**
 * Lo apaga; el modo, el valor y la meta quedan guardados para volver a activarlo.
 * @param {string} userId
 * @param {number|null} expectedVersion
 * @returns {Promise<boolean>} `false` si ya estaba apagado, nunca se configuró o la versión no coincide.
 */
export async function deactivate(userId, expectedVersion) {
  const { rowCount } = await pool.query(
    `UPDATE perfiles_financieros SET apartar_activo = false, version = version + 1, updated_at = now()
     WHERE usuario_id = $1 AND apartar_activo AND ($2::int IS NULL OR version = $2::int)`,
    [userId, expectedVersion],
  );
  return rowCount > 0;
}
