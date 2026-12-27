import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from './app.js';
import { createVerifiedSession } from './verified-session.helper.js';
import { pool } from './config/db.js';

// Permiso «Ayúdanos a mejorar Rinde» (E0-16) contra la base real. Los códigos C## y N## son los casos
// del contrato E0-15 V1.1 §9; los que son de la app o del esquema `ml` se prueban en sus tarjetas.
const { rows: tables } = await pool.query("SELECT to_regclass('public.autorizaciones_datos') AS tabla");
const options = { skip: tables[0].tabla ? false : 'Falta el parche 046: aplica db/patches/046_permiso_datos.sql' };

const TEST_DOMAIN = '@data-consent-test.fintrack.test';
const V1 = 'prueba-1';
const V2 = 'prueba-2';
let server;
let base;
let realTexts = [];

/** Pone textos de prueba en el catálogo; `current` es el único vigente en su idioma. */
const addText = (version, { locale = 'es', purposes = ['analitica', 'historia', 'entrenamiento'], current = true } = {}) =>
  pool.query(
    `INSERT INTO textos_autorizacion (tipo, version, idioma, finalidades, sha256, vigente, publicado_at)
     VALUES ('mejorar', $1, $2, $3, repeat('0', 64), $4, now())`,
    [version, locale, purposes, current],
  );
const retire = (version) => pool.query('UPDATE textos_autorizacion SET vigente = false WHERE version = $1', [version]);
const clean = async () => {
  await pool.query('DELETE FROM usuarios WHERE email LIKE $1', [`%${TEST_DOMAIN}`]);
  await pool.query("DELETE FROM textos_autorizacion WHERE version LIKE 'prueba-%'");
};

before(async () => {
  if (options.skip) return;
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  // Si la base ya trae textos aprobados de verdad, se apartan y al final vuelven a quedar vigentes.
  ({ rows: realTexts } = await pool.query(
    "UPDATE textos_autorizacion SET vigente = false WHERE vigente AND version NOT LIKE 'prueba-%' RETURNING tipo, version, idioma",
  ));
});
beforeEach(async () => {
  if (options.skip) return;
  await clean();
  await addText(V1);
});
after(async () => {
  if (!options.skip) {
    await clean();
    for (const { tipo, version, idioma } of realTexts) {
      await pool.query('UPDATE textos_autorizacion SET vigente = true WHERE tipo = $1 AND version = $2 AND idioma = $3', [tipo, version, idioma]);
    }
    server.close();
  }
  await pool.end();
});

/** Crea una cuenta y devuelve atajos para leer y cambiar su permiso. */
async function account() {
  const session = await createVerifiedSession({ email: `c-${randomUUID()}${TEST_DOMAIN}`, password: 'clave-segura-1' });
  const call = async (method, path, body, token = session.accessToken) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, cache: res.headers.get('cache-control'), body: await res.json().catch(() => null) };
  };
  const me = await call('GET', '/users/me');
  const put = (body, token) => call('PUT', '/users/me/data-consent', body, token);
  const revision = async () => (await call('GET', '/users/me')).body.dataConsentRevision;
  return {
    id: me.body.id,
    call,
    put,
    revision,
    give: (extra) => put({ granted: true, version: V1, locale: 'es', source: 'bienvenida', ...extra }),
    giveInAccount: async (extra) => put({ granted: true, version: V1, locale: 'es', source: 'cuenta', expectedRevision: await revision(), ...extra }),
    withdraw: async (extra) => put({ granted: false, source: 'cuenta', expectedRevision: await revision(), ...extra }),
    rows: async () =>
      (await pool.query('SELECT otorgada, version, idioma, canal FROM autorizaciones_datos WHERE usuario_id = $1 ORDER BY id', [me.body.id])).rows,
  };
}

const consentOf = ({ body }) => [body.dataConsent, body.dataConsentVersion];

test('dar, retirar y volver a dar: cada cambio deja una fila y manda la última (C01-C05, N01, N07)', options, async () => {
  const user = await account();
  const fresh = await user.call('GET', '/users/me');
  assert.deepEqual([...consentOf(fresh), fresh.body.dataConsentRevision], [false, null, '0']);
  assert.equal((await user.rows()).length, 0, 'leer no guarda nada');

  const given = await user.give();
  assert.equal(given.status, 200);
  assert.deepEqual(consentOf(given), [true, V1]);
  assert.match(given.body.dataConsentRevision, /^[1-9]\d*$/);
  assert.equal((await user.give()).status, 200);
  assert.equal((await user.rows()).length, 1, 'repetirlo no agrega otra');

  assert.deepEqual(consentOf(await user.withdraw()), [false, null]);
  assert.deepEqual(consentOf(await user.giveInAccount()), [true, V1]);
  assert.deepEqual(await user.rows(), [
    { otorgada: true, version: V1, idioma: 'es', canal: 'bienvenida' },
    { otorgada: false, version: null, idioma: null, canal: 'cuenta' },
    { otorgada: true, version: V1, idioma: 'es', canal: 'cuenta' },
  ]);
});

test('un dato mal escrito responde 422 con el campo, y un cuerpo que no es objeto 400 (C06, C08-C10, N33)', options, async () => {
  const user = await account();
  const good = { granted: true, version: V1, locale: 'es', source: 'cuenta', expectedRevision: '0' };
  for (const [field, change] of [
    ['granted', { granted: 'true' }],
    ['granted', { granted: 1 }],
    ['version', { version: undefined }],
    ['version', { version: '' }],
    ['version', { version: '2026-12-170' }],
    ['locale', { locale: 'fr' }],
    ['locale', { locale: undefined }],
    ['source', { source: 'web' }],
    ['expectedRevision', { expectedRevision: undefined }],
    ['expectedRevision', { expectedRevision: 0 }],
    ['expectedRevision', { expectedRevision: '-1' }],
  ]) {
    const res = await user.put({ ...good, ...change });
    assert.equal(res.status, 422, JSON.stringify(change));
    assert.equal(res.body.error.details[0].field, field);
  }
  assert.equal((await user.put([])).status, 400);
  assert.equal((await user.put(undefined)).status, 400);
  assert.equal((await user.rows()).length, 0);
  assert.equal((await user.withdraw({ version: 'vieja', locale: 'fr' })).status, 200, 'al retirar se ignoran');
});

test('solo la persona del token, con cuenta viva y correo verificado (C11, C12, C14, C22, N26)', options, async () => {
  const [ana, beto] = [await account(), await account()];
  assert.equal((await ana.put({ granted: false, source: 'cuenta', expectedRevision: '0' }, null)).status, 401);
  await ana.give({ userId: beto.id });
  assert.deepEqual([(await ana.rows()).length, (await beto.rows()).length], [1, 0]);

  await pool.query('UPDATE usuarios SET email_verificado_at = NULL WHERE id = $1', [beto.id]);
  const unverified = await beto.give();
  assert.deepEqual([unverified.status, unverified.body.error.code], [403, 'EMAIL_NOT_VERIFIED']);
  assert.equal((await beto.rows()).length, 0);

  const removed = await ana.call('DELETE', '/users/me', { password: 'clave-segura-1' });
  assert.equal(removed.status, 204);
  assert.equal((await ana.rows()).length, 0, 'eliminar la cuenta borra su historial');
  assert.equal((await ana.give()).status, 401);
});

test('sin texto aprobado nadie lo da, pero siempre se puede retirar (C07, N08, N11, N29)', options, async () => {
  const user = await account();
  const old = await user.give({ version: 'prueba-0' });
  assert.deepEqual([old.status, old.body.error.code, old.body.error.details[0].field], [409, 'CONSENT_OUTDATED', 'version']);
  const english = await user.give({ locale: 'en' });
  assert.deepEqual([english.status, english.body.error.code], [503, 'CONSENT_UNAVAILABLE']);
  assert.equal((await user.rows()).length, 0);

  await addText(V1, { locale: 'en' });
  assert.equal((await user.give({ locale: 'en' })).status, 200);
  assert.equal((await user.rows())[0].idioma, 'en');

  await retire(V1);
  assert.equal((await user.giveInAccount()).status, 503);
  assert.deepEqual(consentOf(await user.withdraw()), [false, null]);

  await pool.query('UPDATE textos_autorizacion SET vigente = true, revocada_at = now() WHERE version = $1', [V1]);
  assert.equal((await user.giveInAccount()).status, 503, 'un texto revocado tampoco se ofrece');
});

test('un texto nuevo pide permiso nuevo; el viejo vale para lo que cubría hasta que se revoque (C20, N12, N13)', options, async () => {
  const [ana, beto] = [await account(), await account()];
  await ana.give();
  await retire(V1);
  await addText(V2, { purposes: ['historia'] });
  assert.deepEqual(consentOf(await ana.call('GET', '/users/me')), [true, V1], 'no vigente, pero sin revocar');

  // V2 no cubre la analítica: el permiso queda guardado, pero la app no la enciende.
  const partial = await beto.give({ version: V2 });
  assert.deepEqual([partial.status, ...consentOf(partial)], [200, false, null]);
  assert.notEqual(partial.body.dataConsentRevision, '0');

  await pool.query('UPDATE textos_autorizacion SET revocada_at = now() WHERE version = $1', [V1]);
  assert.deepEqual(consentOf(await ana.call('GET', '/users/me')), [false, null]);

  await pool.query("UPDATE textos_autorizacion SET finalidades = ARRAY['analitica'] WHERE version = $1", [V2]);
  assert.deepEqual(consentOf(await ana.giveInAccount({ version: V2 })), [true, V2]);
  assert.equal((await ana.rows()).length, 2);
});

test('la bienvenida y el registro solo inicializan: no reviven un retiro (C23, C25, N02, N28)', options, async () => {
  const [ana, beto] = [await account(), await account()];
  for (const source of ['bienvenida', 'registro']) {
    assert.equal((await ana.put({ granted: false, source })).status, 200);
  }
  assert.equal((await ana.rows()).length, 0, 'no marcar la casilla no escribe');

  await beto.withdraw();
  assert.equal((await beto.rows()).length, 1, 'la primera negativa en Cuenta sí queda guardada');
  for (const source of ['bienvenida', 'registro']) {
    const late = await beto.give({ source });
    assert.deepEqual([late.status, ...consentOf(late)], [200, false, null]);
  }
  assert.equal((await beto.rows()).length, 1);
});

test('una petición vieja de Cuenta no pisa una nueva (N05, N06)', options, async () => {
  const user = await account();
  const first = { granted: true, version: V1, locale: 'es', source: 'cuenta', expectedRevision: '0' };
  await user.put(first);
  assert.equal((await user.put(first)).status, 200, 'reintento: ya está como lo pidió');
  assert.equal((await user.rows()).length, 1);

  await user.withdraw();
  const late = await user.put(first);
  assert.deepEqual([late.status, late.body.error.code], [409, 'CONSENT_CONFLICT']);
  assert.deepEqual(consentOf(await user.call('GET', '/users/me')), [false, null]);
  assert.equal((await user.rows()).length, 2);
});

test('peticiones a la vez: una sola fila si son iguales, un 409 si se contradicen (C13, C21, N03, N04)', options, async () => {
  const [ana, beto, caro] = [await account(), await account(), await account()];
  const no = { granted: false, source: 'cuenta', expectedRevision: '0' };
  const yes = { granted: true, version: V1, locale: 'es', source: 'cuenta', expectedRevision: '0' };

  const equal = await Promise.all([1, 2, 3, 4].map(() => ana.give()));
  assert.deepEqual(equal.map((r) => r.status), [200, 200, 200, 200]);
  assert.equal((await ana.rows()).length, 1);

  const refusals = await Promise.all([beto.put(no), beto.put(no)]);
  assert.deepEqual(refusals.map((r) => r.status), [200, 200]);
  assert.equal((await beto.rows()).length, 1);

  const opposite = await Promise.all([caro.put(yes), caro.put(no)]);
  assert.deepEqual(opposite.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await caro.rows()).length, 1);
});

test('toda respuesta con el perfil trae el permiso y no se guarda en caché (C15)', options, async () => {
  const user = await account();
  await user.give();
  const { LEGAL_VERSION } = await import('./config/legal.js');
  for (const res of [
    await user.call('GET', '/users/me'),
    await user.call('PATCH', '/users/me', { name: 'Ana' }),
    await user.call('POST', '/users/me/terms', { version: LEGAL_VERSION }),
    await user.withdraw(),
  ]) {
    assert.equal(res.status, 200);
    assert.equal(res.cache, 'no-store');
    assert.equal(typeof res.body.dataConsent, 'boolean');
    assert.ok('dataConsentVersion' in res.body);
    assert.match(res.body.dataConsentRevision, /^\d+$/);
  }
});

test('el historial no se puede editar, ni desde el servidor (N25)', options, async () => {
  const user = await account();
  await user.withdraw();
  await assert.rejects(pool.query('UPDATE autorizaciones_datos SET otorgada = false WHERE usuario_id = $1', [user.id]), /no se edita/);
});
