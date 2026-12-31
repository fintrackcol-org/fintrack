/**
 * Paso 0 de la noche de ML: escribe el déficit de cada persona en `ml.senales`, antes de `ml/run.py`.
 * Va con la credencial del servidor. Solo imprime conteos.
 *
 * Uso (desde `backend/`): DATABASE_URL=... node scripts/ml-deficit.js
 */
import { pool } from '../src/config/db.js';
import { writeDeficits } from '../src/services/ml-deficit.service.js';

try {
  const { total, failed } = await writeDeficits();
  console.log(`Déficit: ${total} personas, ${failed} sin poder calcular`);
  if (total > 0 && failed === total) process.exitCode = 1; // falló con todos: no es un caso aislado
} catch (err) {
  // Sin el mensaje: puede traer datos de la base o de la conexión.
  console.error(`Déficit: FALLÓ (${err.code ?? err.name})`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
