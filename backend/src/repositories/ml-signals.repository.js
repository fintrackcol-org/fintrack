import { pool } from '../config/db.js';

/**
 * Ids de todas las cuentas.
 * @returns {Promise<string[]>}
 */
export async function listUserIds() {
  const { rows } = await pool.query('SELECT id FROM usuarios ORDER BY id');
  return rows.map((r) => r.id);
}

/**
 * Guarda S14 (déficit) con la hora en que se calculó. Las demás señales las escribe la noche.
 * @param {string} userId
 * @param {boolean|null} deficit `null` si no se pudo saber.
 * @returns {Promise<void>}
 */
export async function saveDeficit(userId, deficit) {
  await pool.query(
    `INSERT INTO ml.senales (usuario_id, deficit, deficit_at) VALUES ($1, $2, now())
     ON CONFLICT (usuario_id) DO UPDATE SET deficit = EXCLUDED.deficit, deficit_at = EXCLUDED.deficit_at`,
    [userId, deficit],
  );
}
