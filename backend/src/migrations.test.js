import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pool, withTransaction } from './config/db.js';
import { MIGRATIONS, runMigrations } from './config/migrations.js';

// Usa la base real; sin el esquema de db/init/ se omite con un aviso.
const { rows } = await pool.query("SELECT to_regclass('public.usuarios') AS tabla");
const options = { skip: rows[0].tabla ? false : 'Esquema no aplicado: ejecuta db/init/*.sql' };

after(() => pool.end());

/** @returns {Promise<boolean>} */
async function columnExists(table, column) {
  const { rows: found } = await pool.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
    [table, column],
  );
  return found.length > 0;
}

test(
  'runMigrations deja las columnas de los parches y se puede correr dos veces',
  options,
  async () => {
    assert.deepEqual(
      await runMigrations(),
      MIGRATIONS.map((m) => m.id),
    );
    assert.deepEqual(
      await runMigrations(),
      MIGRATIONS.map((m) => m.id),
      'es idempotente',
    );
    assert.ok(await columnExists('transacciones', 'local_id'));
    assert.ok(await columnExists('usuarios', 'nombre'));
    assert.ok(await columnExists('usuarios', 'reminder_times'));
    assert.ok(await columnExists('push_devices', 'token'), 'parche 040');
    assert.ok(await columnExists('push_devices', 'updated_at'), 'parche 040');
    assert.ok(await columnExists('compromisos', 'fecha_inicio'), 'parche 041');
    assert.ok(await columnExists('compromisos', 'dia_mes_2'), 'parche 041');
  },
);

test('los parches corren igual con las vistas de ml ya creadas (B15-2a)', options, async () => {
  const views = await readFile(
    new URL('../../ml/esquema/00_rol_y_vistas.sql', import.meta.url),
    'utf8',
  );
  await withTransaction((client) => client.query(views));
  assert.deepEqual(
    await runMigrations(),
    MIGRATIONS.map((m) => m.id),
  );
});

test('el parche 014 crea tarjetas y es idempotente', options, async () => {
  await runMigrations();
  await runMigrations();
  assert.ok(await columnExists('transacciones', 'tarjeta_id'));
  assert.ok(await columnExists('transacciones', 'cuotas'));
  assert.ok(await columnExists('usuarios', 'recordar_tarjetas'));
  const { rows: tablas } = await pool.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = ANY($1)`,
    [['tarjetas', 'pagos_tarjeta', 'ajustes_tarjeta']],
  );
  assert.equal(tablas.length, 3);
});

test('RLS queda activo en todas las tablas y el backend sigue leyendo', options, async () => {
  await runMigrations();
  const { rows: sinRls } = await pool.query(
    `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity`,
  );
  assert.deepEqual(
    sinRls.map((r) => r.relname),
    [],
    'tablas sin RLS',
  );
  // El backend es el dueño de las tablas: sin FORCE, RLS no lo frena.
  const { rows: count } = await pool.query('SELECT count(*)::int AS n FROM categorias');
  assert.ok(count[0].n > 0);
});

test('RLS también cubre una tabla creada por un parche posterior', options, async () => {
  await pool.query('CREATE TABLE IF NOT EXISTS rls_tabla_nueva (id int)');
  try {
    await runMigrations();
    const { rows: tabla } = await pool.query(
      "SELECT relrowsecurity FROM pg_class WHERE relname = 'rls_tabla_nueva'",
    );
    assert.equal(tabla[0].relrowsecurity, true);
  } finally {
    await pool.query('DROP TABLE IF EXISTS rls_tabla_nueva');
  }
});

test('runMigrations no hace nada si la base no tiene el esquema', async () => {
  const fakeDb = {
    queries: [],
    async query(sql) {
      this.queries.push(sql);
      return { rows: [{ tabla: null }] };
    },
  };
  assert.deepEqual(await runMigrations(fakeDb), []);
  assert.equal(fakeDb.queries.length, 1, 'solo consulta si existe la tabla');
});

test('el parche 041 acepta las frecuencias nuevas, rechaza las incompletas y sobrevive otro arranque', options, async () => {
  const email = `migra-041-${Date.now()}@migrations-test.fintrack.test`;
  const { rows: user } = await pool.query("INSERT INTO usuarios (email, password_hash) VALUES ($1, 'x') RETURNING id", [email]);
  const insert = (values) =>
    pool.query(
      'INSERT INTO compromisos (usuario_id, nombre, monto, dia_mes, frecuencia, mes, fecha_inicio, dia_mes_2) VALUES ($1, $2, 1, $3, $4, $5, $6, $7)',
      [user[0].id, ...values],
    );
  try {
    await insert(['Semanal', 4, 'semanal', null, '2026-12-04', null]);
    await insert(['Dos al mes', 15, 'dos_al_mes', null, null, 30]);
    await insert(['Unico', 15, 'unico', null, '2027-01-15', null]);
    for (const bad of [
      ['Sin fecha', 4, 'quincenal', null, null, null],
      ['Mismo dia', 15, 'dos_al_mes', null, null, 15],
      ['Mes de mas', 4, 'semanal', 3, '2026-12-04', null],
      ['Dia 32', 15, 'dos_al_mes', null, null, 32],
    ]) {
      await assert.rejects(insert(bad), { code: '23514' }, bad[0]);
    }
    // Volver a arrancar con estas filas no falla (el CHECK viejo del 030 ya no se repone).
    await runMigrations();
    const { rows: kept } = await pool.query('SELECT count(*)::int AS n FROM compromisos WHERE usuario_id = $1', [user[0].id]);
    assert.equal(kept[0].n, 3);
  } finally {
    await pool.query('DELETE FROM usuarios WHERE id = $1', [user[0].id]);
  }
});

test('el parche 042 acepta hasta 360 cuotas, rechaza 361 y sobrevive otro arranque', options, async () => {
  const email = `migra-042-${Date.now()}@migrations-test.fintrack.test`;
  const { rows: user } = await pool.query("INSERT INTO usuarios (email, password_hash) VALUES ($1, 'x') RETURNING id", [email]);
  const insert = (cuotas) =>
    pool.query(
      `INSERT INTO cuentas_personales (usuario_id, tipo, persona, monto, fecha_limite, cuotas, frecuencia, primera_cuota)
       VALUES ($1, 'por_pagar', 'Banco', 1000, '2026-12-15', $2, 'mensual', '2026-12-15')`,
      [user[0].id, cuotas],
    );
  try {
    await insert(360);
    await insert(120);
    await assert.rejects(insert(361), { code: '23514' });
    await assert.rejects(insert(1), { code: '23514' });
    // Volver a arrancar con estas filas no falla (el CHECK viejo del 034 ya no se repone).
    await runMigrations();
    const { rows: kept } = await pool.query('SELECT count(*)::int AS n FROM cuentas_personales WHERE usuario_id = $1', [user[0].id]);
    assert.equal(kept[0].n, 2);
  } finally {
    await pool.query('DELETE FROM usuarios WHERE id = $1', [user[0].id]);
  }
});

test('el parche 044 agrega las respuestas de la bienvenida, limita sus valores y sobrevive otro arranque', options, async () => {
  await runMigrations();
  for (const column of ['deudas_declaradas', 'que_mejorar', 'te_alcanza', 'perfil_inicial', 'perfil_reglas_version']) {
    assert.ok(await columnExists('perfiles_financieros', column), column);
  }
  const email = `migra-044-${Date.now()}@migrations-test.fintrack.test`;
  const { rows: user } = await pool.query("INSERT INTO usuarios (email, password_hash) VALUES ($1, 'x') RETURNING id", [email]);
  try {
    await pool.query(
      `INSERT INTO perfiles_financieros (usuario_id, deudas_declaradas, que_mejorar, te_alcanza, perfil_inicial, perfil_reglas_version)
       VALUES ($1, ARRAY['tarjeta', 'prestamo_informal'], 'deudas', 'casi_nunca', 'prioritario', 'perfil-1')`,
      [user[0].id],
    );
    for (const [column, value] of [
      ['deudas_declaradas', "ARRAY['hipoteca']"],
      ['deudas_declaradas', 'ARRAY[]::text[]'],
      ['deudas_declaradas', "ARRAY['ninguna', 'tarjeta']"],
      ['deudas_declaradas', "ARRAY['tarjeta', 'cuotas', 'prestamo_banco', 'prestamo_informal', 'tarjeta']"],
      ['deudas_declaradas', "ARRAY['tarjeta', NULL]"],
      ['que_mejorar', "'todo'"],
      ['te_alcanza', "'no'"],
      ['perfil_inicial', "'otro'"],
    ]) {
      await assert.rejects(
        pool.query(`UPDATE perfiles_financieros SET ${column} = ${value} WHERE usuario_id = $1`, [user[0].id]),
        { code: '23514' },
        column,
      );
    }
    // Volver a arrancar no duplica los CHECK ni toca la fila.
    await runMigrations();
    const { rows: kept } = await pool.query('SELECT te_alcanza, perfil_inicial FROM perfiles_financieros WHERE usuario_id = $1', [user[0].id]);
    assert.deepEqual(kept[0], { te_alcanza: 'casi_nunca', perfil_inicial: 'prioritario' });
  } finally {
    await pool.query('DELETE FROM usuarios WHERE id = $1', [user[0].id]);
  }
});

test('el parche 045 acepta «llegar» sobre el CHECK del 044 y corre dos veces', options, async () => {
  const { statements } = MIGRATIONS.find((m) => m.id === '045_objetivo_llegar');
  const client = await pool.connect();
  try {
    // Una tabla temporal con el CHECK viejo tapa a la real: las otras pruebas no se enteran.
    await client.query(`CREATE TEMP TABLE perfiles_financieros (
      que_mejorar VARCHAR(10) NULL CHECK (que_mejorar IN ('gastos', 'ahorro', 'deudas', 'aprender')))`);
    const save = (value) => client.query('INSERT INTO perfiles_financieros VALUES ($1)', [value]);
    await save('deudas');
    await assert.rejects(save('llegar'), { code: '23514' });
    for (let i = 0; i < 2; i += 1) for (const sql of statements) await client.query(sql);
    await save('llegar');
    await assert.rejects(save('todo'), { code: '23514' });
  } finally {
    await client.query('DROP TABLE IF EXISTS pg_temp.perfiles_financieros');
    client.release();
  }
  // La tabla real queda con un solo CHECK, venga de db/init o de los parches.
  await runMigrations();
  const { rows: checks } = await pool.query(
    `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
     WHERE conrelid = 'public.perfiles_financieros'::regclass AND pg_get_constraintdef(oid) LIKE '%que_mejorar%'`,
  );
  assert.equal(checks.length, 1);
  assert.match(checks[0].def, /llegar/);
});

/**
 * Crea las tablas de un parche en un esquema aparte, lo corre dos veces y las compara con las de db/init.
 * @param {string} id Id del parche.
 * @param {string[]} tables Tablas que crea.
 * @param {number} minParts Mínimo de columnas, restricciones e índices que debe encontrar.
 */
async function assertPatchMatchesInit(id, tables, minParts) {
  await runMigrations();
  const { statements } = MIGRATIONS.find((m) => m.id === id);
  const client = await pool.connect();
  const describe = async (schema) => {
    const { rows: found } = await client.query(
      `SELECT concat_ws(' ', table_name, column_name, data_type, udt_name, character_maximum_length, is_nullable, column_default) AS que
         FROM information_schema.columns WHERE table_schema = $1 AND table_name = ANY($2)
       UNION ALL
       SELECT concat_ws(' ', conrelid::regclass, conname, pg_get_constraintdef(oid)) FROM pg_constraint
        WHERE conrelid::regclass::text = ANY(SELECT unnest($2::text[]) UNION SELECT $1 || '.' || unnest($2::text[]))
          AND connamespace = $1::regnamespace
       UNION ALL
       SELECT indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = ANY($2)
       UNION ALL
       SELECT pg_get_triggerdef(tg.oid) FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid
        WHERE NOT tg.tgisinternal AND c.relnamespace = $1::regnamespace AND c.relname = ANY($2)`,
      [schema, tables],
    );
    return found.map((r) => r.que.replaceAll(`${schema}.`, '')).sort();
  };
  try {
    // Una base sin el parche: las tablas se crean en un esquema aparte y todo se deshace al final.
    await client.query('BEGIN');
    await client.query('CREATE SCHEMA parche_prueba');
    await client.query('SET LOCAL search_path TO parche_prueba, public');
    for (let i = 0; i < 2; i += 1) for (const sql of statements) await client.query(sql);
    const patched = await describe('parche_prueba');
    assert.ok(patched.length >= minParts, `solo se describieron ${patched.length} partes`);
    assert.deepEqual(patched, await describe('public'));
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

test('el parche 046 deja las mismas tablas que db/init y corre dos veces (E0-15 N32)', options, () =>
  assertPatchMatchesInit('046_permiso_datos', ['textos_autorizacion', 'autorizaciones_datos'], 26));

test('el parche 050 deja la misma tabla que db/init y corre dos veces (E0-13a)', options, () =>
  assertPatchMatchesInit('050_eventos_lecciones', ['eventos_lecciones'], 21));
