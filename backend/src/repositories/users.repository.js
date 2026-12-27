import { pool } from '../config/db.js';

/**
 * @typedef {object} UserRecord
 * @property {string} id Identificador UUID.
 * @property {string} email Correo en minúsculas.
 * @property {string|null} name Nombre visible; `null` si el usuario no lo ha puesto.
 * @property {string} passwordHash Hash bcrypt de la contraseña (nunca sale de la API).
 * @property {string} timezone Zona horaria del usuario.
 * @property {boolean} emailVerified Si ya abrió el enlace del correo de verificación (FT-0016).
 * @property {string|null} termsVersion Versión de los términos y la privacidad que aceptó (FT-0017).
 * @property {string} country País donde está ahora (ISO 3166, `CO`).
 * @property {string} currency Moneda principal (ISO 4217, `COP`): la de todos sus montos.
 * @property {string} language Idioma de la app (`es`, `en`, `pt`, `zh`).
 */

const USER_COLUMNS = `id, email, nombre AS name, password_hash AS "passwordHash", timezone,
  email_verificado_at IS NOT NULL AS "emailVerified", terminos_version AS "termsVersion",
  pais AS country, moneda AS currency, idioma AS language`;

/** Campo del perfil → columna de `usuarios`. Solo estos se pueden cambiar con `updateUserProfile`. */
const PROFILE_COLUMNS = { name: 'nombre', country: 'pais', currency: 'moneda', language: 'idioma' };

/**
 * Crea un usuario. Si el correo ya existe no inserta nada.
 * @param {{ email: string, passwordHash: string, name?: string|null, verified?: boolean, termsVersion?: string|null }} data
 *   `verified`: la cuenta nace con el correo verificado (entrar con Google ya lo demuestra).
 *   `termsVersion`: versión de los términos que aceptó al crearla; se guarda con la fecha (FT-0017).
 * @returns {Promise<UserRecord|null>} El usuario creado, o `null` si el correo ya estaba registrado.
 */
export async function createUser({
  email,
  passwordHash,
  name = null,
  verified = false,
  termsVersion = null,
}) {
  const { rows } = await pool.query(
    `INSERT INTO usuarios
       (email, password_hash, nombre, email_verificado_at, terminos_version, terminos_aceptados_at)
     VALUES ($1, $2, $3, CASE WHEN $4 THEN now() END, $5::varchar, CASE WHEN $5 IS NOT NULL THEN now() END)
     ON CONFLICT (email) DO NOTHING
     RETURNING ${USER_COLUMNS}`,
    [email, passwordHash, name, verified, termsVersion],
  );
  return rows[0] ?? null;
}

/**
 * Busca un usuario por correo.
 * @param {string} email
 * @returns {Promise<UserRecord|null>}
 */
export async function findUserByEmail(email) {
  const { rows } = await pool.query(`SELECT ${USER_COLUMNS} FROM usuarios WHERE email = $1`, [
    email,
  ]);
  return rows[0] ?? null;
}

/**
 * Busca un usuario por id.
 * @param {string} id
 * @returns {Promise<UserRecord|null>}
 */
export async function findUserById(id) {
  const { rows } = await pool.query(`SELECT ${USER_COLUMNS} FROM usuarios WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

/**
 * Busca un usuario por id y bloquea su fila hasta el final de la transacción.
 * @param {string} id
 * @param {import('pg').PoolClient} client
 * @returns {Promise<UserRecord|null>}
 */
export async function lockUserById(id, client) {
  const { rows } = await client.query(`SELECT ${USER_COLUMNS} FROM usuarios WHERE id = $1 FOR UPDATE`, [id]);
  return rows[0] ?? null;
}

/**
 * Cambia el nombre visible, el país, la moneda principal o el idioma de un usuario.
 * @param {string} id
 * @param {{ name?: string|null, country?: string, currency?: string, language?: string }} changes
 *   Datos ya validados; solo se tocan los que vienen.
 * @returns {Promise<UserRecord|null>} El usuario actualizado, o `null` si no existe.
 */
export async function updateUserProfile(id, changes) {
  const fields = Object.keys(PROFILE_COLUMNS).filter((field) => field in changes);
  const sets = fields.map((field, i) => `${PROFILE_COLUMNS[field]} = $${i + 2}`);
  const { rows } = await pool.query(
    `UPDATE usuarios SET ${sets.join(', ')} WHERE id = $1 RETURNING ${USER_COLUMNS}`,
    [id, ...fields.map((field) => changes[field])],
  );
  return rows[0] ?? null;
}

/**
 * Si el usuario ya guardó algún monto en su moneda principal: movimientos, saldo de Mi plata,
 * compromisos, presupuestos, fuentes de ingreso, tarjetas, cuentas con personas, pagos por confirmar,
 * o es parte de una vaca o un negocio. Con cualquiera de ellos la moneda no se cambia: esos montos se
 * leerían en otra moneda (RIN-012).
 * @param {string} id
 * @returns {Promise<boolean>}
 */
export async function hasMoneyData(id) {
  const { rows } = await pool.query(
    `SELECT EXISTS (SELECT 1 FROM transacciones WHERE usuario_id = $1)
         OR EXISTS (SELECT 1 FROM perfiles_financieros WHERE usuario_id = $1 AND saldo_inicial IS NOT NULL)
         OR EXISTS (SELECT 1 FROM compromisos WHERE usuario_id = $1)
         OR EXISTS (SELECT 1 FROM presupuestos WHERE usuario_id = $1)
         OR EXISTS (SELECT 1 FROM fuentes_ingreso WHERE usuario_id = $1)
         OR EXISTS (SELECT 1 FROM tarjetas WHERE usuario_id = $1 AND deleted_at IS NULL)
         OR EXISTS (SELECT 1 FROM cuentas_personales WHERE usuario_id = $1)
         OR EXISTS (SELECT 1 FROM pagos_por_confirmar WHERE usuario_id = $1)
         OR EXISTS (SELECT 1 FROM vaca_miembros WHERE usuario_id = $1)
         OR EXISTS (SELECT 1 FROM negocio_socios WHERE usuario_id = $1) AS has`,
    [id],
  );
  return rows[0].has;
}

/**
 * Una cuenta sin verificar pasa a quien demostró que el correo es suyo (entró con Google). En una
 * sola sentencia: la marca verificada, cambia la contraseña por una que nadie conoce y revoca los
 * refresh tokens. Así, si otra persona la registró con ese correo, su contraseña deja de servir.
 * @param {{ id: string, passwordHash: string }} data `passwordHash`: hash de una cadena aleatoria.
 * @returns {Promise<UserRecord|null>} El usuario actualizado, o `null` si ya estaba verificado.
 */
export async function claimUnverifiedAccount({ id, passwordHash }) {
  const { rows } = await pool.query(
    `WITH usuario AS (
       UPDATE usuarios
       SET email_verificado_at = now(), password_hash = $2
       WHERE id = $1 AND email_verificado_at IS NULL
       RETURNING ${USER_COLUMNS}
     ),
     sesiones AS (
       UPDATE refresh_tokens
       SET revoked_at = now()
       WHERE usuario_id = (SELECT id FROM usuario) AND revoked_at IS NULL
     ),
     -- Un celular robado o ajeno deja de recibir los avisos (con montos); la app lo vuelve a registrar al entrar.
     celulares AS (
       DELETE FROM push_devices WHERE usuario_id = (SELECT id FROM usuario)
     )
     SELECT * FROM usuario`,
    [id, passwordHash],
  );
  return rows[0] ?? null;
}

/**
 * Deja inservible la contraseña de una cuenta sin verificar que alguien registró con un correo que
 * quizá no es suyo (F-02), en una sola sentencia: cambia el hash por uno que nadie conoce, revoca
 * los refresh tokens, borra los celulares y anula los enlaces de verificación pendientes. No la
 * marca verificada: el titular la reclama con el enlace de poner contraseña.
 * @param {{ id: string, passwordHash: string }} data `passwordHash`: hash de una cadena aleatoria.
 * @returns {Promise<void>}
 */
export async function disownUnverifiedAccount({ id, passwordHash }) {
  await pool.query(
    `WITH usuario AS (
       UPDATE usuarios SET password_hash = $2
       WHERE id = $1 AND email_verificado_at IS NULL
       RETURNING id
     ),
     sesiones AS (
       UPDATE refresh_tokens SET revoked_at = now()
       WHERE usuario_id = (SELECT id FROM usuario) AND revoked_at IS NULL
     ),
     celulares AS (
       DELETE FROM push_devices WHERE usuario_id = (SELECT id FROM usuario)
     )
     UPDATE email_verification_tokens SET used_at = now()
     WHERE usuario_id = (SELECT id FROM usuario) AND used_at IS NULL`,
    [id, passwordHash],
  );
}

/**
 * Guarda que el usuario aceptó una versión de los términos y la privacidad, con la fecha de hoy.
 * @param {string} id
 * @param {string} version
 * @returns {Promise<UserRecord|null>} El usuario actualizado, o `null` si no existe.
 */
export async function acceptTerms(id, version) {
  const { rows } = await pool.query(
    `UPDATE usuarios SET terminos_version = $2, terminos_aceptados_at = now()
     WHERE id = $1 RETURNING ${USER_COLUMNS}`,
    [id, version],
  );
  return rows[0] ?? null;
}
