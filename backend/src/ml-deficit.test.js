import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pool, withTransaction } from './config/db.js';
import { listUserIds as allUserIds } from './repositories/ml-signals.repository.js';
import { writeDeficits } from './services/ml-deficit.service.js';

// B15-2a: S14 (déficit) en ml.senales, con el mismo cálculo de GET /liquidity/free.
const { rows } = await pool.query("SELECT to_regclass('public.compromisos') AS tabla");
const options = {
  skip: rows[0].tabla ? false : 'Esquema no aplicado: ejecuta db/init/*.sql sobre la base de datos',
};
const TEST_DOMAIN = '@ml-deficit-test.fintrack.test';
const ids = [];

after(async () => {
  if (!options.skip) {
    await pool.query('DELETE FROM ml.senales WHERE usuario_id = ANY($1)', [ids]);
    await pool.query('DELETE FROM usuarios WHERE email LIKE $1', [`%${TEST_DOMAIN}`]);
  }
  await pool.end();
});

const newUser = async (balance) => {
  const { rows: created } = await pool.query(
    "INSERT INTO usuarios (email, password_hash) VALUES ($1, 'x') RETURNING id",
    [`u-${randomUUID()}${TEST_DOMAIN}`],
  );
  const { id } = created[0];
  ids.push(id);
  if (balance !== undefined)
    await pool.query(
      `INSERT INTO perfiles_financieros (usuario_id, tipo_ingreso, saldo_inicial, saldo_at, saldo_corregido)
       VALUES ($1, 'sin_fecha', $2, now(), true)`,
      [id, balance],
    );
  return id;
};
const signal = async (id) =>
  (await pool.query('SELECT deficit, deficit_at FROM ml.senales WHERE usuario_id = $1', [id]))
    .rows[0];

test(
  'B15-2a: true si no alcanza, false si alcanza y null si faltan datos o falla',
  options,
  async () => {
    const schema = await readFile(
      new URL('../../ml/esquema/00_rol_y_vistas.sql', import.meta.url),
      'utf8',
    );
    await withTransaction((client) => client.query(schema));

    const short = await newUser(100000);
    const zero = await newUser(0);
    const unknown = await newUser();
    // Debe 300.000 sin fecha: se aparta todo y quedan −200.000.
    await pool.query(
      `INSERT INTO cuentas_personales (usuario_id, tipo, persona, monto) VALUES ($1, 'por_pagar', 'X', 300000)`,
      [short],
    );

    const listUserIds = async () => ids;
    assert.deepEqual(await writeDeficits({ listUserIds }), { total: 3, failed: 0 });
    assert.equal((await signal(short)).deficit, true);
    assert.equal((await signal(zero)).deficit, false);
    assert.equal((await signal(unknown)).deficit, null);

    const all = await allUserIds();
    assert.ok(
      ids.every((id) => all.includes(id)),
      'por defecto van todas las cuentas',
    );

    await pool.query(
      "UPDATE ml.senales SET deficit_at = now() - interval '1 day' WHERE usuario_id = ANY($1)",
      [ids],
    );
    // Al otro día falla el cálculo de una persona: su valor viejo se borra y las demás siguen.
    const free = async (id) => {
      if (id === short) throw new Error('dato privado');
      return { free: -1 };
    };
    assert.deepEqual(await writeDeficits({ listUserIds, free }), { total: 3, failed: 1 });
    assert.equal((await signal(short)).deficit, null);
    assert.equal((await signal(zero)).deficit, true);
    assert.ok(Date.now() - (await signal(short)).deficit_at < 3_600_000, 'renueva la hora');
  },
);
