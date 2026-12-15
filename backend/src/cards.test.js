import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from './app.js';
import { createVerifiedSession } from './verified-session.helper.js';
import { pool } from './config/db.js';
import { list as listCards } from './services/cards.service.js';
import { todayIso } from './services/insights.service.js';
import { createReminderScheduler } from './services/reminder-scheduler.service.js';

/** Sin avisos de negocios (FT-0058): estas pruebas no los miran. */
const NO_BUSINESS_ALERTS = {
  listAccountAlerts: async () => [],
  listTaxDateAlerts: async () => [],
  listRecorders: async () => [],
  markAccountAlert: async () => {},
  markTaxDateAlert: async () => {},
};

// Estas pruebas usan la base de datos real: necesitan el esquema de `db/init/`.
// Si la tabla `tarjetas` no existe se omiten con un aviso en vez de fallar.
const { rows } = await pool.query("SELECT to_regclass('public.tarjetas') AS tabla");
const options = {
  skip: rows[0].tabla ? false : 'Esquema no aplicado: ejecuta db/init/*.sql sobre la base de datos',
};

const TEST_DOMAIN = '@cards-test.fintrack.test';

// Borra los usuarios de prueba; sus tarjetas y transacciones caen por ON DELETE CASCADE.
after(async () => {
  if (!options.skip) {
    await pool.query('DELETE FROM usuarios WHERE email LIKE $1', [`%${TEST_DOMAIN}`]);
  }
  await pool.end();
});
/**
 * Cliente de prueba: hace una petición a la API y devuelve el código y el cuerpo.
 * @typedef {(path: string, init?: { method?: string, body?: unknown, token?: string, key?: string }) => Promise<{ status: number, body: object, replayed: string|null }>} Api
 */

/**
 * Levanta la app en un puerto libre, ejecuta `fn` y cierra el servidor.
 * @param {(api: Api) => Promise<void>} fn
 * @returns {Promise<void>}
 */
async function withApi(fn) {
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = async (path, { method = 'GET', body, token, key } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(key && { 'Idempotency-Key': key }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return {
      status: res.status,
      body: text ? JSON.parse(text) : null,
      replayed: res.headers.get('idempotent-replayed'),
    };
  };
  try {
    await fn(api);
  } finally {
    server.close();
  }
}

/**
 * Registra un usuario nuevo y devuelve su access token.
 * @returns {Promise<string>}
 */
async function newUserToken() {
  return (await newUser()).token;
}

/**
 * Registra un usuario nuevo y devuelve su token y su id.
 * @returns {Promise<{ token: string, id: string }>}
 */
async function newUser() {
  const body = await createVerifiedSession({
    email: `u-${randomUUID()}${TEST_DOMAIN}`,
    password: 'clave-segura-1',
  });
  return { token: body.accessToken, id: body.user.id };
}

/** Hoy y el día de mañana del usuario de prueba (zona por defecto, Bogotá). */
const TODAY = todayIso();
const dayAfter = (iso, n) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const card = (api, token, over = {}) =>
  api('/cards', {
    method: 'POST',
    token,
    body: {
      network: 'amex',
      tier: 'blue',
      last4: '1234',
      limit: 1000000,
      available: 600000,
      paymentDay: 15,
      ...over,
    },
  });

test('rutas de tarjetas exigen token (401)', options, async () => {
  await withApi(async (api) => {
    assert.equal((await api('/cards')).status, 401);
  });
});

test('crear: 201, used = limit - available y nombre por defecto', options, async () => {
  await withApi(async (api) => {
    const t = await newUserToken();
    const { status, body } = await card(api, t);
    assert.equal(status, 201);
    assert.equal(body.used, 400000);
    assert.equal(body.available, 600000);
    assert.equal(body.name, 'Amex Blue ••1234');
    const v = await card(api, t, { network: 'visa', tier: 'clasica', last4: '5678' });
    assert.equal(v.body.name, 'Visa Clásica ••5678');
  });
});

test('crear: 422 por datos inválidos y 409 por últimos 4 repetidos', options, async () => {
  await withApi(async (api) => {
    const t = await newUserToken();
    const field = async (over) => (await card(api, t, over)).body.error?.details?.[0]?.field;
    assert.equal((await card(api, t, { last4: '12a4' })).status, 422);
    assert.equal(await field({ available: 2000000 }), 'available');
    assert.equal(await field({ available: -1 }), 'available');
    assert.equal(await field({ network: 'visa', tier: 'blue' }), 'tier');
    assert.equal((await card(api, t)).status, 201);
    const dup = await card(api, t);
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'CARD_EXISTS');
  });
});

test(
  'editar: available -> 422; limit bajo lo usado -> 422; limit válido mantiene lo usado',
  options,
  async () => {
    await withApi(async (api) => {
      const t = await newUserToken();
      const { body: c } = await card(api, t);
      const put = (body) => api(`/cards/${c.id}`, { method: 'PUT', token: t, body });
      assert.equal((await put({ available: 1 })).status, 422);
      const low = await put({ limit: 300000 });
      assert.equal(low.status, 422);
      assert.equal(low.body.error.details[0].field, 'limit');
      const ok = await put({ limit: 2000000 });
      assert.equal(ok.status, 200);
      assert.equal(ok.body.used, 400000);
      assert.equal(ok.body.available, 1600000);
    });
  },
);

test('pago baja lo usado; sin extracto no marca «al día» y aparta lo usado (B12-1)', options, async () => {
  await withApi(async (api) => {
    const t = await newUserToken();
    const { body: c } = await card(api, t);
    const pay = await api(`/cards/${c.id}/payments`, {
      method: 'POST',
      token: t,
      body: { amount: 100000 },
    });
    assert.equal(pay.status, 201);
    assert.equal(pay.body.card.used, 300000);
    assert.equal(pay.body.card.paidThisCycle, false);
    assert.equal(pay.body.card.cycleStatus, 'unknown');
    assert.equal(pay.body.card.reserveAmount, 300000);
    assert.equal(pay.body.card.reserveBasis, 'estimated_used');
    const mv = await api(`/cards/${c.id}/movements`, { token: t });
    assert.equal(mv.body[0].kind, 'payment');
    assert.equal(
      (await api(`/cards/${c.id}/payments/${pay.body.payment.id}`, { method: 'DELETE', token: t }))
        .status,
      204,
    );
    assert.equal((await api(`/cards/${c.id}`, { token: t })).body.used, 400000);
  });
});

test('B12-2: un abono parcial deja lo que falta, no mueve la fecha y el calendario aparta solo eso', options, async () => {
  await withApi(async (api) => {
    const t = await newUserToken();
    const { body: c } = await card(api, t, { limit: 3000000, available: 2384000, paymentDay: 15 });
    const dueDate = new Date(Date.parse(`${TODAY}T00:00:00Z`) + 5 * 86_400_000).toISOString().slice(0, 10);
    const sync = await api(`/cards/${c.id}/sync-with-bank`, {
      method: 'POST',
      token: t,
      body: { available: 2384000, statementTotal: 616000, statementDueDate: dueDate },
    });
    assert.equal(sync.body.card.cycleStatus, 'pending');

    const pay = await api(`/cards/${c.id}/payments`, { method: 'POST', token: t, body: { amount: 200000 } });
    assert.equal(pay.status, 201);
    const got = (await api(`/cards/${c.id}`, { token: t })).body;
    for (const s of [pay.body.card, got]) {
      assert.equal(s.cycleStatus, 'partial');
      assert.equal(s.paidThisCycle, false);
      assert.equal(s.cycleTotal, 616000);
      assert.equal(s.cyclePaid, 200000);
      assert.equal(s.cycleRemaining, 416000);
      assert.equal(s.reserveAmount, 416000);
      assert.equal(s.reserveBasis, 'statement');
      assert.equal(s.nextPaymentDate, dueDate);
      // Lo usado y el disponible, como siempre.
      assert.equal(s.used, 416000);
      assert.equal(s.available, 2584000);
      assert.equal(s.statementTotal, null);
    }

    const cal = await api(`/money-profile/calendar?month=${dueDate.slice(0, 7)}`, { token: t });
    const ev = cal.body.events.find((e) => e.kind === 'card' && e.id === c.id && e.status === 'pendiente');
    assert.equal(ev?.amount, 416000);
    assert.ok(!cal.body.events.some((e) => e.kind === 'card' && e.id === c.id && e.status === 'pagado'));

    // Con el resto queda al día.
    const rest = await api(`/cards/${c.id}/payments`, { method: 'POST', token: t, body: { amount: 416000 } });
    assert.equal(rest.body.card.cycleStatus, 'paid');
    assert.equal(rest.body.card.cycleRemaining, 0);
    assert.ok(rest.body.card.nextPaymentDate > dueDate);
  });
});

test('sync con disponible menor crea el gasto de cargos y used = banco', options, async () => {
  await withApi(async (api) => {
    const t = await newUserToken();
    const { body: c } = await card(api, t);
    const r = await api(`/cards/${c.id}/sync-with-bank`, {
      method: 'POST',
      token: t,
      body: { available: 500000 },
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.card.used, 500000);
    assert.equal(r.body.card.available, 500000);
    const tx = r.body.chargeTransaction;
    assert.equal(tx.description, 'Cargos del banco · Amex Blue ••1234');
    assert.equal(tx.category, 'otros');
    assert.equal(tx.amount, 100000);
    assert.equal(tx.card.id, c.id);
    assert.equal((await api(`/cards/${c.id}`, { token: t })).body.used, 500000);
  });
});

test('sync con disponible mayor no crea gasto y deja un ajuste negativo', options, async () => {
  await withApi(async (api) => {
    const t = await newUserToken();
    const { body: c } = await card(api, t);
    const r = await api(`/cards/${c.id}/sync-with-bank`, {
      method: 'POST',
      token: t,
      body: { available: 700000 },
    });
    assert.equal(r.body.chargeTransaction, null);
    assert.equal(r.body.card.used, 300000);
    const mv = await api(`/cards/${c.id}/movements`, { token: t });
    assert.equal(mv.body[0].kind, 'adjustment');
    assert.equal(mv.body[0].amount, -100000);
  });
});

test('borrar: 204, ya no se lista y el gasto conserva la tarjeta', options, async () => {
  await withApi(async (api) => {
    const t = await newUserToken();
    const { body: c } = await card(api, t);
    const s = await api(`/cards/${c.id}/sync-with-bank`, {
      method: 'POST',
      token: t,
      body: { available: 500000 },
    });
    assert.equal((await api(`/cards/${c.id}`, { method: 'DELETE', token: t })).status, 204);
    assert.equal((await api('/cards', { token: t })).body.length, 0);
    const tx = await api(`/transactions/${s.body.chargeTransaction.id}`, { token: t });
    assert.equal(tx.body.card.id, c.id);
    assert.equal(tx.body.card.deleted, true);
  });
});

test('tarjeta de otro usuario -> 404', options, async () => {
  await withApi(async (api) => {
    const a = await newUserToken();
    const b = await newUserToken();
    const { body: c } = await card(api, a);
    for (const [method, path, body] of [
      ['GET', ''],
      ['PUT', '', { name: 'x' }],
      ['DELETE', ''],
      ['POST', '/payments', { amount: 1 }],
      ['POST', '/sync-with-bank', { available: 1 }],
      ['GET', '/movements'],
    ]) {
      assert.equal(
        (await api(`/cards/${c.id}${path}`, { method, token: b, body })).status,
        404,
        path,
      );
    }
  });
});

test(
  'flujo de la demo: gasto, Ya pagué y Actualizar con el banco no borran el pago del mes',
  options,
  async () => {
    await withApi(async (api) => {
      const { token: t, id: userId } = await newUser();
      const { body: c } = await card(api, t, {
        limit: 3000000,
        available: 2400000,
        paymentDay: 15,
      });
      const tx = await api('/transactions', {
        method: 'POST',
        token: t,
        body: { amount: 16000, description: 'Farmatodo', type: 'gasto', date: TODAY, card: c.id },
      });
      assert.equal(tx.status, 201);
      assert.equal((await api(`/cards/${c.id}`, { token: t })).body.used, 616000);

      const pay = await api(`/cards/${c.id}/payments`, {
        method: 'POST',
        token: t,
        body: { amount: 600000 },
      });
      // Sin extracto, el pago no basta para decir «al día» (B12-1 R9).
      assert.equal(pay.body.card.paidThisCycle, false);
      assert.equal(pay.body.card.used, 16000);

      // El extracto de 600.000 con fecha límite en 5 días: el pago de hoy lo cubre.
      const dueDate = new Date(Date.parse(`${TODAY}T00:00:00Z`) + 5 * 86_400_000).toISOString().slice(0, 10);
      const sync = await api(`/cards/${c.id}/sync-with-bank`, {
        method: 'POST',
        token: t,
        body: { available: 2350000, statementTotal: 600000, statementDueDate: dueDate },
      });
      assert.equal(sync.status, 200);
      const synced = sync.body.card;
      assert.equal(synced.used, 650000);
      assert.equal(synced.cycleStatus, 'paid');
      assert.equal(synced.paidThisCycle, true);
      assert.equal(synced.paidDueDate, dueDate);
      assert.ok(synced.nextPaymentDate > dueDate, 'el próximo pago es el del mes siguiente');

      // El cargo del banco y el pago salen en el historial.
      const mv = (await api(`/cards/${c.id}/movements`, { token: t })).body;
      const chargeId = sync.body.chargeTransaction.id;
      assert.ok(
        mv.some((m) => m.kind === 'purchase' && m.id === chargeId),
        'cargo en movimientos',
      );
      assert.ok(
        mv.some((m) => m.kind === 'payment' && m.id === pay.body.payment.id),
        'pago en movimientos',
      );

      // El calendario del mes del pago lo muestra pagado, con lo que se pagó.
      const cal = await api(`/money-profile/calendar?month=${synced.paidDueDate.slice(0, 7)}`, {
        token: t,
      });
      const ev = cal.body.events.find(
        (e) => e.kind === 'card' && e.id === c.id && e.status === 'pagado',
      );
      assert.ok(ev, 'evento pagado en el calendario');
      assert.equal(ev.date, synced.paidDueDate);
      assert.equal(ev.amount, 600000);

      // Aunque faltaran 3 días, no se recuerda un mes ya pagado.
      const now = new Date();
      const sent = [];
      const scheduler = createReminderScheduler({
        listDueDebts: async () => [],
        businessReminders: NO_BUSINESS_ALERTS,
        listLiquidityUsers: async () => [],
        listCommitments: async () => [],
        listCandidates: async () => [],
        listCardUsers: async () => [
          { id: userId, timezone: 'UTC', time: now.toISOString().slice(11, 16) },
        ],
        listUserCards: async (id) => (await listCards(id)).map((x) => ({ ...x, daysToPayment: 3 })),
        sendToUser: async (id, p) => sent.push([id, p]),
        markCardReminded: async () => {},
        now: () => now,
        log: { info: () => {}, error: (m) => assert.fail(m) },
      });
      await scheduler.tick();
      assert.equal(sent.length, 0);
    });
  },
);

test(
  'sync: el ajuste queda ligado al gasto de cargos; diferencia cero no deja rastro',
  options,
  async () => {
    await withApi(async (api) => {
      const t = await newUserToken();
      const { body: c } = await card(api, t);
      const same = await api(`/cards/${c.id}/sync-with-bank`, {
        method: 'POST',
        token: t,
        body: { available: 600000 },
      });
      assert.equal(same.status, 200);
      assert.equal(same.body.chargeTransaction, null);
      assert.equal(same.body.card.used, 400000);
      assert.deepEqual((await api(`/cards/${c.id}/movements`, { token: t })).body, []);

      const more = await api(`/cards/${c.id}/sync-with-bank`, {
        method: 'POST',
        token: t,
        body: { available: 550000 },
      });
      const { rows: adj } = await pool.query(
        'SELECT diferencia::float8 AS d, transaccion_id AS tx FROM ajustes_tarjeta WHERE tarjeta_id = $1',
        [c.id],
      );
      assert.deepEqual(adj, [{ d: 50000, tx: more.body.chargeTransaction.id }]);
    });
  },
);

test(
  'pago: fecha futura -> 422; fecha anterior a la base no baja lo usado dos veces',
  options,
  async () => {
    await withApi(async (api) => {
      const t = await newUserToken();
      const { body: c } = await card(api, t);
      const pay = (body) => api(`/cards/${c.id}/payments`, { method: 'POST', token: t, body });
      const future = await pay({ amount: 1000, date: dayAfter(TODAY, 1) });
      assert.equal(future.status, 422);
      assert.equal(future.body.error.details[0].field, 'date');
      // El banco ya descontó el pago de ayer: tras sincronizar, anotarlo no vuelve a bajar lo usado.
      await api(`/cards/${c.id}/sync-with-bank`, {
        method: 'POST',
        token: t,
        body: { available: 700000 },
      });
      const late = await pay({ amount: 100000, date: dayAfter(TODAY, -1) });
      assert.equal(late.status, 201);
      assert.equal(late.body.card.used, 300000);
    });
  },
);

test('B12-1 R14: el total y la fecha del extracto se guardan juntos', options, async () => {
  await withApi(async (api) => {
    const t = await newUserToken();
    const { body: c } = await card(api, t);
    const sync = (extra) =>
      api(`/cards/${c.id}/sync-with-bank`, { method: 'POST', token: t, body: { available: 600000, ...extra } });
    const stored = async () =>
      (
        await pool.query(
          `SELECT total_extracto::float8 AS total, to_char(fecha_limite_extracto, 'YYYY-MM-DD') AS due
           FROM tarjetas WHERE id = $1`,
          [c.id],
        )
      ).rows[0];
    const due = dayAfter(TODAY, 5);
    await sync({ statementTotal: 400000, statementDueDate: due });
    assert.deepEqual(await stored(), { total: 400000, due });
    // Sin extracto, lo guardado no cambia.
    await sync({});
    assert.deepEqual(await stored(), { total: 400000, due });
    // Un total nuevo sin fecha no hereda la fecha vieja.
    await sync({ statementTotal: 500000 });
    assert.deepEqual(await stored(), { total: 500000, due: null });
    assert.equal((await api(`/cards/${c.id}`, { token: t })).body.cycleStatus, 'unknown');
    // Y una fecha sin total tampoco hereda el total viejo.
    await sync({ statementDueDate: due });
    assert.deepEqual(await stored(), { total: null, due });
  });
});

/**
 * Espera a que una petición quede bloqueada por la transacción de `blocker`.
 * @param {import('pg').PoolClient} blocker
 * @returns {Promise<void>}
 */
async function waitUntilBlocked(blocker) {
  const { rows } = await blocker.query('SELECT pg_backend_pid() AS pid');
  for (let i = 0; i < 100; i += 1) {
    const { rows: waiting } = await pool.query(
      'SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))',
      [rows[0].pid],
    );
    if (waiting.length) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail('la petición nunca esperó el bloqueo');
}

test('B12-2: un pago que espera un «Actualizar con el banco» igual baja lo usado', options, async () => {
  await withApi(async (api) => {
    const t = await newUserToken();
    const { body: c } = await card(api, t, { limit: 1000000, available: 600000 });
    const blocker = await pool.connect();
    try {
      // Hace de un ajuste con el banco que tiene la tarjeta bloqueada.
      await blocker.query('BEGIN');
      await blocker.query('SELECT 1 FROM tarjetas WHERE id = $1 FOR UPDATE', [c.id]);
      const pending = api(`/cards/${c.id}/payments`, { method: 'POST', token: t, body: { amount: 100000 } });
      await waitUntilBlocked(blocker);
      // Su base queda después de que el pago empezó a esperar.
      await blocker.query('UPDATE tarjetas SET base_at = clock_timestamp() WHERE id = $1', [c.id]);
      await blocker.query('COMMIT');
      const pay = await pending;
      assert.equal(pay.status, 201);
      assert.equal(pay.body.card.used, 300000);
      assert.equal((await api(`/cards/${c.id}`, { token: t })).body.used, 300000);
    } finally {
      blocker.release();
    }
  });
});

test('B12-2: un pago guardado mientras el ajuste espera no se resta dos veces', options, async () => {
  await withApi(async (api) => {
    const { token: t, id: userId } = await newUser();
    const { body: c } = await card(api, t, { limit: 1000000, available: 600000 });
    const blocker = await pool.connect();
    try {
      // Hace de un pago que tiene la tarjeta bloqueada.
      await blocker.query('BEGIN');
      await blocker.query('SELECT 1 FROM tarjetas WHERE id = $1 FOR UPDATE', [c.id]);
      const pending = api(`/cards/${c.id}/sync-with-bank`, { method: 'POST', token: t, body: { available: 750000 } });
      await waitUntilBlocked(blocker);
      await blocker.query(
        `INSERT INTO pagos_tarjeta (usuario_id, tarjeta_id, monto, fecha, created_at)
         VALUES ($1, $2, 100000, $3, clock_timestamp())`,
        [userId, c.id, TODAY],
      );
      await blocker.query('COMMIT');
      const sync = await pending;
      assert.equal(sync.status, 200);
      // El banco dice 250.000 usados: el pago ya está en esa cifra.
      assert.equal(sync.body.card.used, 250000);
      assert.equal((await api(`/cards/${c.id}`, { token: t })).body.used, 250000);
    } finally {
      blocker.release();
    }
  });
});

test(
  'editar: nombre máximo 40; el nombre por defecto sigue a los dígitos y el nivel',
  options,
  async () => {
    await withApi(async (api) => {
      const t = await newUserToken();
      const { body: c } = await card(api, t);
      const put = (body) => api(`/cards/${c.id}`, { method: 'PUT', token: t, body });
      const long = await put({ name: 'x'.repeat(41) });
      assert.equal(long.status, 422);
      assert.equal(long.body.error.details[0].field, 'name');
      assert.equal((await put({ last4: '9999', tier: 'gold' })).body.name, 'Amex Gold ••9999');
      assert.equal((await put({ name: 'Mi Amex' })).body.name, 'Mi Amex');
      assert.equal((await put({ last4: '8888' })).body.name, 'Mi Amex');
      assert.equal((await put({ name: 'y'.repeat(40) })).status, 200);
    });
  },
);

test('pago con Idempotency-Key: repetirlo no paga otra vez; sin llave, como siempre', options, async () => {
  await withApi(async (api) => {
    const { token: t, id: userId } = await newUser();
    const { body: c } = await card(api, t);
    const key = `pago-${randomUUID()}`;
    const pay = (init) => api(`/cards/${c.id}/payments`, { method: 'POST', token: t, ...init });
    const first = await pay({ key, body: { amount: 100000 } });
    assert.equal(first.status, 201);
    assert.equal(first.replayed, null);
    assert.equal(first.body.card.used, 300000);
    const again = await pay({ key, body: { amount: 100000 } });
    assert.equal(again.status, 201);
    assert.equal(again.replayed, 'true');
    assert.equal(again.body.payment, null);
    assert.equal(again.body.card.used, 300000, 'no bajó otra vez');
    const reused = await pay({ key, body: { amount: 5000 } });
    assert.equal(reused.status, 409);
    assert.equal(reused.body.error.code, 'IDEMPOTENCY_KEY_REUSED');
    assert.equal((await pay({ key: 'corta', body: { amount: 1 } })).status, 400);

    // Dos a la vez con la misma llave: un solo pago.
    const twin = `pago-${randomUUID()}`;
    const both = await Promise.all([1, 2].map(() => pay({ key: twin, body: { amount: 1000 } })));
    assert.deepEqual(both.map((r) => r.status), [201, 201]);
    assert.equal(both.filter((r) => r.replayed === 'true').length, 1);
    // Sin llave, dos envíos iguales son dos pagos (como hoy).
    await pay({ body: { amount: 1000 } });
    await pay({ body: { amount: 1000 } });
    const { rows: found } = await pool.query(
      'SELECT count(*)::int AS n FROM pagos_tarjeta WHERE usuario_id = $1 AND deleted_at IS NULL',
      [userId],
    );
    assert.equal(found[0].n, 4);
  });
});

test('los cargos del banco avisan si el presupuesto se pasó', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    await api('/budgets', { method: 'POST', token: me.token, body: { category: 'otros', month: TODAY.slice(0, 7), amount: 80000 } });
    const { body: c } = await card(api, me.token);
    await api(`/cards/${c.id}/sync-with-bank`, { method: 'POST', token: me.token, body: { available: 500000 } });
    const inbox = (await api('/notifications', { token: me.token })).body.items;
    const budget = inbox.filter((n) => n.url === '/app/presupuestos');
    assert.equal(budget.length, 1);
    assert.match(budget[0].body, /Te pasaste/);
  });
});
