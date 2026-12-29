import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createApp } from './app.js';
import { createVerifiedSession } from './verified-session.helper.js';
import { pool } from './config/db.js';

// Tabla y ruta de las lecciones de Rin (E0-13a, contrato E0-12) contra la base real.
const { rows: tables } = await pool.query("SELECT to_regclass('public.eventos_lecciones') AS tabla");
const options = { skip: tables[0].tabla ? false : 'Falta el parche 050: aplica db/patches/050_eventos_lecciones.sql' };

const TEST_DOMAIN = '@lessons-test.fintrack.test';

after(async () => {
  await pool.query('DELETE FROM usuarios WHERE email LIKE $1', [`%${TEST_DOMAIN}`]);
  await pool.end();
});

const newSession = () => createVerifiedSession({ email: `l-${randomUUID()}${TEST_DOMAIN}`, password: 'clave-segura-1' });
const newLocalId = () => `l-${randomBytes(16).toString('hex')}`;

/**
 * Inserta un evento directo en la tabla.
 * @param {string} userId
 * @param {object} [fields] Lo que cambia frente a un evento normal.
 * @returns {Promise<import("pg").QueryResult>}
 */
function insertEvent(userId, fields = {}) {
  const row = { lesson: 'L01', version: 1, type: 'ofrecida', correct: null, useful: null, localId: newLocalId(), ...fields };
  return pool.query(
    `INSERT INTO eventos_lecciones (usuario_id, leccion_id, leccion_version, tipo, correcta, util, local_id, ocurrido_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now())`,
    [userId, row.lesson, row.version, row.type, row.correct, row.useful, row.localId],
  );
}

test('la tabla acepta los 12 tipos y rechaza lo que el contrato no permite', options, async () => {
  const { user } = await newSession();
  const plain = [
    'ofrecida', 'abierta', 'iniciada', 'terminada', 'despues', 'no_me_interesa', 'no_es_asi', 'accion_elegida', 'accion_hecha',
  ];
  for (const type of plain) await insertEvent(user.id, { type });
  for (const type of ['respuesta', 'seguimiento']) await insertEvent(user.id, { type, correct: false });
  await insertEvent(user.id, { type: 'utilidad', useful: true, lesson: 'L35', version: 9999 });

  const invalid = [
    { lesson: 'L00' }, { lesson: 'L36' }, { lesson: 'l01' }, { version: 0 }, { version: 10000 }, { type: 'otro' },
    { type: 'respuesta' }, { type: 'seguimiento' }, { type: 'utilidad' }, { correct: true }, { useful: false },
    { localId: `m-${'0'.repeat(32)}` }, { localId: `l-${'A'.repeat(32)}` }, { localId: 'l-123' },
  ];
  for (const fields of invalid) {
    await assert.rejects(insertEvent(user.id, fields), { code: '23514' }, JSON.stringify(fields));
  }
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM eventos_lecciones WHERE usuario_id = $1', [user.id]);
  assert.equal(rows[0].n, 12);
});

test('un evento no se repite en la misma persona y se borra con su cuenta', options, async () => {
  const [{ user: ana }, { user: beto }] = [await newSession(), await newSession()];
  const localId = newLocalId();
  await insertEvent(ana.id, { localId });
  await assert.rejects(insertEvent(ana.id, { localId }), { code: '23505' });
  await insertEvent(beto.id, { localId });

  await pool.query('DELETE FROM usuarios WHERE id = $1', [ana.id]);
  const { rows } = await pool.query('SELECT usuario_id FROM eventos_lecciones WHERE local_id = $1', [localId]);
  assert.deepEqual(rows, [{ usuario_id: beto.id }]);
  await assert.rejects(insertEvent(ana.id), { code: '23503' }, 'la cuenta ya no existe');
});

test('/lessons pide sesión y, con ella, responde 404 hasta que se programe (E0-13b)', options, async () => {
  const { accessToken } = await newSession();
  const server = createApp().listen(0);
  try {
    const send = (headers) =>
      fetch(`http://127.0.0.1:${server.address().port}/api/v1/lessons/L01/events`, { method: 'POST', headers });
    for (const [headers, status] of [[{}, 401], [{ Authorization: `Bearer ${accessToken}` }, 404]]) {
      const res = await send(headers);
      assert.equal(res.status, status);
      assert.equal(res.headers.get('cache-control'), 'private, no-store');
    }
  } finally {
    server.close();
  }
});
