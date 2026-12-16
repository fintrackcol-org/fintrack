import pg from 'pg';
import { env } from './env.js';

/**
 * Pool de conexiones a PostgreSQL compartido por toda la aplicación.
 * Reutiliza conexiones abiertas en vez de abrir una nueva por petición.
 * Solo la capa `repositories/` debe usarlo.
 */
export const pool = new pg.Pool({
  connectionString: env.databaseUrl,
  // Máximo de conexiones simultáneas; debe quedar por debajo del límite del plan de la BD.
  max: env.dbPoolMax,
  // Si la BD no responde en 5 s, falla en vez de esperar para siempre.
  connectionTimeoutMillis: 5000,
});

// Si una conexión inactiva del pool falla (p. ej. se reinicia la BD),
// se registra el error en vez de tumbar todo el servidor.
pool.on('error', (err) => {
  console.error('Error en una conexión inactiva de PostgreSQL:', err.message);
});

/**
 * Ejecuta `fn` dentro de una transacción SQL con un solo cliente: o se guarda todo o nada. Si el
 * ROLLBACK también falla (la conexión se cayó), el cliente se descarta en vez de volver al pool.
 * @template T
 * @param {(client: import('pg').PoolClient) => Promise<T>} fn
 * @param {{ snapshot?: boolean }} [options] `snapshot`: solo lectura y una sola foto de los datos
 *   (REPEATABLE READ READ ONLY), para que todas las consultas vean el mismo momento (B03-1 R4).
 * @returns {Promise<T>}
 */
export async function withTransaction(fn, { snapshot = false } = {}) {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query(snapshot ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {
      broken = true;
    });
    throw err;
  } finally {
    client.release(broken);
  }
}
