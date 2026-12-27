import { pool } from '../config/db.js';

// Permiso opcional «Ayúdanos a mejorar Rinde» (contrato E0-15 V1.1). Hoy es el único `tipo`.

/**
 * @typedef {object} DataConsent Última fila de la persona: la de `id` más alto, no la de fecha mayor (R6).
 * @property {string} revision `id` como texto: un BIGINT puede no caber en un número de JSON.
 * @property {boolean} granted Lo que pidió la persona.
 * @property {string|null} version
 * @property {string|null} locale
 * @property {boolean} effective Si vale hoy para la analítica: otorgado con un texto no revocado que la cubre (R13).
 */

/**
 * @param {string} userId
 * @param {import('pg').Pool|import('pg').PoolClient} [db]
 * @returns {Promise<DataConsent|null>} `null` si nunca ha respondido.
 */
export async function findDataConsent(userId, db = pool) {
  const { rows } = await db.query(
    `SELECT a.id::text AS revision, a.otorgada AS granted, a.version, a.idioma AS locale,
            (a.otorgada AND t.revocada_at IS NULL AND 'analitica' = ANY(t.finalidades)) AS effective
     FROM autorizaciones_datos a
     LEFT JOIN textos_autorizacion t ON t.tipo = a.tipo AND t.version = a.version AND t.idioma = a.idioma
     WHERE a.usuario_id = $1 AND a.tipo = 'mejorar'
     ORDER BY a.id DESC LIMIT 1`,
    [userId],
  );
  return rows[0] ?? null;
}

/**
 * Versión aprobada del texto que se ofrece hoy en ese idioma.
 * @param {string} locale
 * @param {import('pg').PoolClient} db
 * @returns {Promise<string|null>} `null` si no hay texto aprobado: nadie puede dar el permiso.
 */
export async function findCurrentConsentVersion(locale, db) {
  const { rows } = await db.query(
    `SELECT version FROM textos_autorizacion
     WHERE tipo = 'mejorar' AND idioma = $1 AND vigente AND revocada_at IS NULL`,
    [locale],
  );
  return rows[0]?.version ?? null;
}

/**
 * Agrega un cambio al historial; las filas anteriores no se tocan. Exige tener bloqueada la fila de la
 * persona (`lockUserById`) en la misma transacción.
 * @param {string} userId
 * @param {{ granted: boolean, version: string|null, locale: string|null, source: string }} change
 * @param {import('pg').PoolClient} db
 * @returns {Promise<void>}
 */
export async function insertDataConsent(userId, { granted, version, locale, source }, db) {
  await db.query(
    `INSERT INTO autorizaciones_datos (usuario_id, tipo, otorgada, version, idioma, canal)
     VALUES ($1, 'mejorar', $2, $3, $4, $5)`,
    [userId, granted, version, locale, source],
  );
}
