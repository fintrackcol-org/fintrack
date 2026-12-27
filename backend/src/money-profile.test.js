import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from './app.js';
import { createVerifiedSession } from './verified-session.helper.js';
import { pool } from './config/db.js';
import { guestFree } from './services/guest-free.service.js';
import { addDays, todayIso } from './services/insights.service.js';

// Estas pruebas usan la base de datos real: necesitan el esquema de `db/init/`.
const { rows } = await pool.query("SELECT to_regclass('public.compromisos') AS tabla");
const options = {
  skip: rows[0].tabla ? false : 'Esquema no aplicado: ejecuta db/init/*.sql sobre la base de datos',
};

const TEST_DOMAIN = '@money-profile-test.fintrack.test';
const ARRIENDO = { name: 'Arriendo', amount: 350000, dayOfMonth: 30 };

// Borra los usuarios de prueba; su perfil y compromisos caen por ON DELETE CASCADE.
after(async () => {
  if (!options.skip) await pool.query('DELETE FROM usuarios WHERE email LIKE $1', [`%${TEST_DOMAIN}`]);
  await pool.end();
});

/**
 * Levanta la app en un puerto libre, ejecuta `fn` y cierra el servidor.
 * @param {(api: (path: string, init?: { method?: string, body?: unknown, token?: string }) => Promise<{ status: number, body: object }>) => Promise<void>} fn
 * @returns {Promise<void>}
 */
async function withApi(fn) {
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = async (path, { method = 'GET', body, token } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  };
  try {
    await fn(api);
  } finally {
    server.close();
  }
}

/** @returns {Promise<string>} Access token de un usuario nuevo. */
async function newUserToken() {
  const body = await createVerifiedSession({
    email: `u-${randomUUID()}${TEST_DOMAIN}`,
    password: 'clave-segura-1',
  });
  return body.accessToken;
}

test('exige sesión', options, async () => {
  await withApi(async (api) => {
    assert.equal((await api('/money-profile')).status, 401);
  });
});

test('un usuario nuevo tiene un perfil vacío y la bienvenida pendiente', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const { status, body } = await api('/money-profile', { token });
    assert.equal(status, 200);
    assert.deepEqual(body, {
      incomeType: null,
      payDays: [],
      balance: null,
      balanceAt: null,
      money: null,
      totals: { income: 0, expense: 0 },
      version: 0,
      welcomeDone: false,
      tutorialDone: false,
      debts: null,
      improveFirst: null,
      usuallyEnough: null,
      saveFirst: null,
      commitments: [],
      subscriptions: { count: 0, monthly: 0 },
    });
  });
});

test('la bienvenida guarda deudas, qué mejorar y si le alcanza; ausente no borra y null sí (B02-8)', options, async () => {
  await withApi(async (api) => {
    const session = await createVerifiedSession({ email: `u-${randomUUID()}${TEST_DOMAIN}`, password: 'clave-segura-1' });
    const token = session.accessToken;
    const welcome = (body) => api('/money-profile/welcome', { method: 'POST', token, body });
    const answers = { debts: ['tarjeta', 'prestamo_informal'], improveFirst: 'deudas', usuallyEnough: 'a_veces' };

    const saved = await welcome({ incomeType: 'sin_fecha', balance: 1000, ...answers });
    assert.equal(saved.status, 200);
    assert.deepEqual({ debts: saved.body.debts, improveFirst: saved.body.improveFirst, usuallyEnough: saved.body.usuallyEnough }, answers);

    // Una app vieja (sin las claves) y el «Ahora no» ({}) no borran lo respondido.
    await welcome({ incomeType: 'sin_fecha', balance: 2000 });
    const skipped = await welcome({});
    assert.equal(skipped.status, 200);
    assert.deepEqual(skipped.body.debts, answers.debts);
    assert.equal(skipped.body.usuallyEnough, 'a_veces');
    assert.equal(skipped.body.balance, 2000);

    // Solo las respuestas nuevas, sin la parte de plata: guarda esas y no toca el saldo.
    const only = await welcome({ debts: ['ninguna'], improveFirst: null });
    assert.deepEqual(only.body.debts, ['ninguna']);
    assert.equal(only.body.improveFirst, null, '«Prefiero omitir» guarda null');
    assert.equal(only.body.usuallyEnough, 'a_veces', 'la que no vino no cambia');
    assert.equal(only.body.balance, 2000);

    // El perfil interno nunca sale por la API (B04-1 §5.4).
    await pool.query("UPDATE perfiles_financieros SET perfil_inicial = 'prioritario', perfil_reglas_version = 'perfil-1' WHERE usuario_id = $1", [session.user.id]);
    // Ni en el GET, ni en la respuesta de la bienvenida, ni en un error.
    for (const res of [await api('/money-profile', { token }), await welcome({}), await welcome({ debts: [] })]) {
      const text = JSON.stringify(res.body);
      assert.ok(!text.includes('prioritario') && !text.includes('perfil-1') && !/perfil_?inicial/i.test(text), text);
    }
  });
});

test('la bienvenida rechaza respuestas nuevas fuera de la lista con 422 y no guarda nada (B02-8)', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const welcome = (body) => api('/money-profile/welcome', { method: 'POST', token, body });
    for (const [body, field] of [
      [{ debts: [] }, 'debts'],
      [{ debts: ['tarjeta', 'tarjeta'] }, 'debts'],
      [{ debts: ['ninguna', 'tarjeta'] }, 'debts'],
      [{ debts: ['hipoteca'] }, 'debts'],
      [{ debts: 'tarjeta' }, 'debts'],
      [{ improveFirst: 'todo' }, 'improveFirst'],
      [{ usuallyEnough: 'no' }, 'usuallyEnough'],
      [{ usuallyEnough: '' }, 'usuallyEnough'],
    ]) {
      const res = await welcome(body);
      assert.equal(res.status, 422, JSON.stringify(body));
      assert.equal(res.body.error.details[0].field, field);
    }
    const { body } = await api('/money-profile', { token });
    assert.equal(body.welcomeDone, false, 'un 422 no marca la bienvenida');
    assert.equal(body.debts, null);
  });
});

test('la bienvenida guarda todo de una vez y reintentarla no repite compromisos', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const answers = {
      incomeType: 'fecha_fija',
      payDays: [30, 15, 15],
      balance: 900000,
      commitments: [ARRIENDO, { name: 'Celular', amount: 50000, dayOfMonth: 22 }],
    };
    const first = await api('/money-profile/welcome', { method: 'POST', token, body: answers });
    assert.equal(first.status, 200);
    assert.equal(first.body.welcomeDone, true);
    assert.deepEqual(first.body.payDays, [15, 30]);
    assert.equal(first.body.balance, 900000);
    assert.deepEqual(first.body.commitments.map((c) => c.name), ['Celular', 'Arriendo']);

    const again = await api('/money-profile/welcome', { method: 'POST', token, body: answers });
    assert.equal(again.body.commitments.length, 2);
    assert.equal(again.body.balanceAt, first.body.balanceAt, 'el mismo saldo conserva su hora');
  });
});

test('omitir marca la bienvenida como vista y no borra lo guardado', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const skipped = await api('/money-profile/welcome', { method: 'POST', token });
    assert.equal(skipped.status, 200);
    assert.equal(skipped.body.welcomeDone, true);
    assert.equal(skipped.body.incomeType, null);

    await api('/money-profile', { method: 'PUT', token, body: { incomeType: 'sin_fecha', balance: 1000 } });
    const later = await api('/money-profile/welcome', { method: 'POST', token, body: {} });
    assert.equal(later.body.incomeType, 'sin_fecha');
    assert.equal(later.body.balance, 1000);
  });
});

test('PUT sin fecha limpia los días, y cambiar el saldo actualiza su hora', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const fixed = await api('/money-profile', {
      method: 'PUT',
      token,
      body: { incomeType: 'fecha_fija', payDays: [1], balance: 100 },
    });
    assert.deepEqual(fixed.body.payDays, [1]);

    const same = await api('/money-profile', {
      method: 'PUT',
      token,
      body: { incomeType: 'sin_fecha', payDays: [1], balance: 100 },
    });
    assert.deepEqual(same.body.payDays, []);
    assert.equal(same.body.balanceAt, fixed.body.balanceAt, 'el mismo saldo conserva su hora');

    const changed = await api('/money-profile', { method: 'PUT', token, body: { incomeType: 'sin_fecha', balance: 200 } });
    assert.ok(new Date(changed.body.balanceAt) > new Date(same.body.balanceAt));
  });
});

test('rechaza datos inválidos', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const put = (body) => api('/money-profile', { method: 'PUT', token, body });
    assert.equal((await put({ incomeType: 'otro' })).status, 422);
    assert.equal((await put({ incomeType: 'fecha_fija', payDays: [] })).status, 422);
    assert.equal((await put({ incomeType: 'fecha_fija', payDays: [32] })).status, 422);
    assert.equal((await put({ balance: -1 })).status, 422);
    assert.equal((await put([])).status, 400);

    const post = (body) => api('/money-profile/commitments', { method: 'POST', token, body });
    assert.equal((await post({ ...ARRIENDO, name: ' ' })).status, 422);
    assert.equal((await post({ ...ARRIENDO, amount: 0 })).status, 422);
    assert.equal((await post({ ...ARRIENDO, dayOfMonth: 0 })).status, 422);
  });
});

test('crea, cambia y elimina compromisos sin repetir nombres', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const path = '/money-profile/commitments';
    const created = await api(path, { method: 'POST', token, body: ARRIENDO });
    assert.equal(created.status, 201);
    const repeated = await api(path, { method: 'POST', token, body: { ...ARRIENDO, name: ' arriendo ' } });
    assert.equal(repeated.status, 409);
    assert.equal(repeated.body.error.code, 'COMMITMENT_EXISTS');

    const other = await api(path, { method: 'POST', token, body: { ...ARRIENDO, name: 'Internet' } });
    const clash = await api(`${path}/${other.body.id}`, { method: 'PUT', token, body: ARRIENDO });
    assert.equal(clash.status, 409);

    const edited = await api(`${path}/${created.body.id}`, {
      method: 'PUT',
      token,
      body: { ...ARRIENDO, amount: 400000 },
    });
    assert.equal(edited.body.amount, 400000);

    assert.equal((await api(`${path}/${created.body.id}`, { method: 'DELETE', token })).status, 204);
    assert.equal((await api(`${path}/${created.body.id}`, { method: 'DELETE', token })).status, 404);
    assert.equal((await api(`${path}/no-es-un-id`, { method: 'DELETE', token })).status, 404);
  });
});

test('no deja ver ni tocar los compromisos de otro usuario', options, async () => {
  await withApi(async (api) => {
    const [alice, bob] = [await newUserToken(), await newUserToken()];
    const path = '/money-profile/commitments';
    const { body } = await api(path, { method: 'POST', token: alice, body: ARRIENDO });

    assert.deepEqual((await api('/money-profile', { token: bob })).body.commitments, []);
    assert.equal((await api(`${path}/${body.id}`, { method: 'PUT', token: bob, body: ARRIENDO })).status, 404);
    assert.equal((await api(`${path}/${body.id}`, { method: 'DELETE', token: bob })).status, 404);
  });
});

test('el plan empieza sin datos y se calcula con lo registrado después del saldo', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    assert.deepEqual((await api('/money-profile/plan', { token })).body, { ready: false });

    await api('/money-profile', { method: 'PUT', token, body: { incomeType: 'sin_fecha', balance: 500000 } });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
    const add = (type, amount, date) =>
      api('/transactions', {
        method: 'POST',
        token,
        body: { type, amount, date, description: 'Prueba', category: type === 'gasto' ? 'otros' : 'otros_ingresos' },
      });
    assert.equal((await add('gasto', 100000, today)).status, 201);
    await add('ingreso', 30000, today);
    await add('gasto', 70000, '2020-01-15');

    const { status, body } = await api('/money-profile/plan', { token });
    assert.equal(status, 200);
    assert.equal(body.money, 430000, 'el gasto con fecha vieja ya estaba en el saldo');
    assert.equal(body.ledger, -140000);

    const profile = await api('/money-profile', { token });
    assert.equal(profile.body.money, 430000, 'el perfil y el plan dicen lo mismo');
    assert.deepEqual(profile.body.totals, { income: 30000, expense: 170000 });
  });
});

test('corregir el saldo al mismo número reinicia la cuenta', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const put = (body) => api('/money-profile', { method: 'PUT', token, body });
    await put({ incomeType: 'sin_fecha', balance: 1000000, resetBalance: true });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
    await api('/transactions', {
      method: 'POST',
      token,
      body: { type: 'ingreso', amount: 200000, date: today, description: 'Prueba', category: 'otros_ingresos' },
    });

    const untouched = await put({ incomeType: 'sin_fecha', balance: 1000000 });
    assert.equal(untouched.body.money, 1200000, 'cambiar otra cosa no reinicia la cuenta');

    const corrected = await put({ incomeType: 'sin_fecha', balance: 1000000, resetBalance: true });
    assert.equal(corrected.body.money, 1000000);
  });
});

test('corregir el saldo deja un ajuste en el historial y no cambia los totales (FT-0062)', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const put = (body) => api('/money-profile', { method: 'PUT', token, body });
    const adjustments = async (query = '') => (await api(`/money-profile/adjustments${query}`, { token })).body.data;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());

    // Decir el saldo por primera vez no es una corrección: no había un "antes".
    await put({ incomeType: 'sin_fecha', balance: 1000000, resetBalance: true });
    assert.deepEqual(await adjustments(), []);

    await api('/transactions', {
      method: 'POST',
      token,
      body: { type: 'ingreso', amount: 200000, date: today, description: 'Prueba', category: 'otros_ingresos' },
    });
    await put({ incomeType: 'sin_fecha', balance: 900000, resetBalance: true });
    // Guardar otra vez el mismo saldo no repite el ajuste.
    await put({ incomeType: 'sin_fecha', balance: 900000, resetBalance: true });

    const list = await adjustments(`?from=${today}&to=${today}`);
    assert.equal(list.length, 1);
    assert.deepEqual(
      { before: list[0].before, after: list[0].after, date: list[0].date },
      { before: 1200000, after: 900000, date: today },
    );
    assert.deepEqual(await adjustments('?to=2020-01-01'), []);

    // El ajuste no es ingreso ni gasto: el resumen del mes sigue igual.
    const summary = (await api(`/transactions/summary?period=month&date=${today}`, { token })).body;
    assert.equal(summary.income.total, 200000);
    assert.equal(summary.expense.total, 0);
    assert.equal((await api('/transactions', { token })).body.total, 1);

    assert.equal((await api('/money-profile/adjustments?from=ayer', { token })).status, 422);
    assert.deepEqual((await api('/money-profile/adjustments', { token: await newUserToken() })).body.data, []);
  });
});

test('sin corregir, la plata sale de los movimientos; al corregir, del saldo', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const put = (body) => api('/money-profile', { method: 'PUT', token, body });
    await put({ incomeType: 'sin_fecha', balance: 1000000 });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
    await api('/transactions', {
      method: 'POST',
      token,
      body: { type: 'ingreso', amount: 7000000, date: today, description: 'Prueba', category: 'otros_ingresos' },
    });
    assert.equal((await api('/money-profile/plan', { token })).body.money, 7000000);

    await put({ incomeType: 'sin_fecha', balance: 1000000, resetBalance: true });
    assert.equal((await api('/money-profile/plan', { token })).body.money, 1000000);
  });
});

test('limita los compromisos por usuario', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const commitments = Array.from({ length: 30 }, (_, i) => ({ ...ARRIENDO, name: `Pago ${i}` }));
    await api('/money-profile/welcome', { method: 'POST', token, body: { commitments } });
    const extra = await api('/money-profile/commitments', { method: 'POST', token, body: ARRIENDO });
    assert.equal(extra.status, 409);
    assert.equal(extra.body.error.code, 'COMMITMENT_LIMIT');
  });
});

test('el calendario muestra los pagos del mes y cuánto queda después (FT-0025)', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    assert.equal((await api('/money-profile/calendar')).status, 401);
    const bad = await api('/money-profile/calendar?month=2026-13', { token });
    assert.equal(bad.status, 422);
    assert.equal(bad.body.error.details[0].field, 'month');

    await api('/money-profile', { method: 'PUT', token, body: { incomeType: 'sin_fecha', balance: 3000000 } });
    await api('/money-profile/commitments', { method: 'POST', token, body: ARRIENDO });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
    const { status, body } = await api(`/money-profile/calendar?month=${today.slice(0, 7)}`, { token });
    assert.equal(status, 200);
    assert.equal(body.money, 3000000);
    const [event] = body.events;
    assert.equal(event.kind, 'compromiso');
    assert.equal(event.name, ARRIENDO.name);
    assert.equal(event.balanceAfter, 3000000 - ARRIENDO.amount);
  });
});

test('con saldo: la compra con tarjeta no baja la plata en mano y el pago sí', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    await api('/money-profile', { method: 'PUT', token, body: { incomeType: 'sin_fecha', balance: 500000 } });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
    const { body: c } = await api('/cards', {
      method: 'POST',
      token,
      body: { network: 'amex', tier: 'blue', last4: '1234', limit: 1000000, available: 600000, paymentDay: 15 },
    });
    const buy = await api('/transactions', {
      method: 'POST',
      token,
      body: { type: 'gasto', amount: 16000, date: today, description: 'Cena', category: 'otros', card: c.id },
    });
    assert.equal(buy.status, 201);
    assert.equal((await api('/money-profile/plan', { token })).body.money, 500000);
    const pay = await api(`/cards/${c.id}/payments`, { method: 'POST', token, body: { amount: 16000 } });
    assert.equal(pay.status, 201);
    assert.equal((await api('/money-profile/plan', { token })).body.money, 484000);
  });
});

test('sin saldo: la compra con tarjeta no baja la plata en mano y el pago sí', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
    const add = (body) =>
      api('/transactions', { method: 'POST', token, body: { date: today, description: 'Prueba', ...body } });
    await add({ type: 'ingreso', amount: 100000, category: 'otros_ingresos' });
    const { body: c } = await api('/cards', {
      method: 'POST',
      token,
      body: { network: 'amex', tier: 'blue', last4: '1234', limit: 1000000, available: 600000, paymentDay: 15 },
    });
    await add({ type: 'gasto', amount: 16000, category: 'otros', card: c.id });
    assert.equal((await api('/money-profile', { token })).body.totals.expense, 0);
    await api(`/cards/${c.id}/payments`, { method: 'POST', token, body: { amount: 16000 } });
    assert.deepEqual((await api('/money-profile', { token })).body.totals, { income: 100000, expense: 16000 });
  });
});

test('el tutorial se marca como visto una vez y queda en el perfil (FT-0071)', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const seen = await api('/money-profile/tutorial', { method: 'POST', token });
    assert.equal(seen.status, 200);
    assert.equal(seen.body.tutorialDone, true);
    assert.equal(seen.body.welcomeDone, false, 'ver el tutorial no marca la bienvenida');
    const again = await api('/money-profile/tutorial', { method: 'POST', token });
    assert.equal(again.body.tutorialDone, true);
    const unauth = await api('/money-profile/tutorial', { method: 'POST' });
    assert.equal(unauth.status, 401);
  });
});

test('la bienvenida guarda el tipo y la frecuencia de cada pago, con la misma validación', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const commitments = [
      { name: 'Gimnasio', amount: 30000, frequency: 'weekly', startDate: '2026-12-04' },
      { name: 'Ahorro', amount: 50000, dayOfMonth: 15, secondDay: 30, frequency: 'twice_monthly' },
      { name: 'Antivirus', amount: 120000, dayOfMonth: 5, kind: 'subscription', frequency: 'yearly', month: 3 },
      { name: 'Cuota', amount: 80000, frequency: 'biweekly', startDate: '2028-02-29' },
      { name: 'SOAT', amount: 500000, frequency: 'once', startDate: '2027-01-15' },
    ];
    const bad = await api('/money-profile/welcome', {
      method: 'POST',
      token,
      body: { commitments: [{ name: 'Mal', amount: 1, frequency: 'weekly' }] },
    });
    assert.equal(bad.status, 422);
    assert.equal(bad.body.error.details[0].field, 'commitments[0].startDate');

    const saved = await api('/money-profile/welcome', { method: 'POST', token, body: { incomeType: 'sin_fecha', balance: 1000000, commitments } });
    assert.equal(saved.status, 200);
    const byName = Object.fromEntries(saved.body.commitments.map((c) => [c.name, c]));
    assert.deepEqual(
      ['Gimnasio', 'Ahorro', 'Antivirus', 'Cuota', 'SOAT'].map((n) => {
        const c = byName[n];
        return [n, c.kind, c.frequency, c.dayOfMonth, c.month, c.startDate, c.secondDay];
      }),
      [
        ['Gimnasio', 'fixed', 'weekly', 4, null, '2026-12-04', null],
        ['Ahorro', 'fixed', 'twice_monthly', 15, null, null, 30],
        ['Antivirus', 'subscription', 'yearly', 5, 3, null, null],
        ['Cuota', 'fixed', 'biweekly', 29, null, '2028-02-29', null],
        ['SOAT', 'fixed', 'once', 15, null, '2027-01-15', null],
      ],
    );
  });
});

test('Mi plata resta la cuota de una deuda, y el gasto del abono no cuenta como gasto del día', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
    // Cobra el mismo día del mes que hoy: la cuota del mes que viene ya cae con el próximo pago.
    const payDay = Number(today.slice(8, 10));
    await api('/money-profile', { method: 'PUT', token, body: { incomeType: 'fecha_fija', payDays: [payDay], balance: 1000000 } });
    const debt = await api('/debts', {
      method: 'POST',
      token,
      body: { kind: 'payable', person: 'Banco', amount: 300000, installments: 3, frequency: 'monthly', dueDate: today },
    });
    assert.equal(debt.status, 201);

    const before = (await api('/money-profile/plan', { token })).body;
    assert.deepEqual(before.pendingDebts, [{ debtId: debt.body.id, name: 'Banco', amount: 100000, date: today }]);
    assert.deepEqual(before.pending, []);
    assert.equal(before.pendingTotal, 100000);
    assert.equal(before.free, 900000);

    const paid = await api(`/debts/${debt.body.id}/payments`, { method: 'POST', token, body: { amount: 100000, date: today } });
    assert.equal(paid.status, 201);
    assert.equal(paid.body.transaction.description, 'Abono a Banco');
    await api('/transactions', {
      method: 'POST',
      token,
      body: { type: 'gasto', amount: 5000, date: today, description: 'Almuerzo', category: 'otros' },
    });

    const after = (await api('/money-profile/plan', { token })).body;
    assert.deepEqual(after.pendingDebts, [], 'la cuota del mes que viene cae con el próximo pago');
    assert.equal(after.money, 895000);
    assert.equal(after.free, 895000, 'la cuota ya no se resta dos veces');
    assert.equal(after.spentToday, 5000, 'el abono no es gasto del día');
  });
});

test('Mi plata: solo el gasto con el nombre exacto paga el pago fijo; aportes y ahorro no son consumo del día (L3)', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
    const day = Math.min(28, Number(today.slice(8, 10)));
    await api('/money-profile', { method: 'PUT', token, body: { incomeType: 'fecha_fija', payDays: [day], balance: 1000000 } });
    await api('/money-profile/commitments', { method: 'POST', token, body: { name: 'Arriendo', amount: 100000, dayOfMonth: day } });
    const gasto = (description, amount, category = 'otros') =>
      api('/transactions', { method: 'POST', token, body: { type: 'gasto', amount, date: today, description, category } });
    const month = today.slice(0, 7);
    const status = async () => (await api(`/money-profile/calendar?month=${month}`, { token })).body.events.find((e) => e.name === 'Arriendo').status;

    await gasto('Compra para el arriendo', 5000);
    const vaca = await api('/vacas', { method: 'POST', token, body: { name: 'Paseo', goal: 400000 } });
    assert.equal(vaca.status, 201);
    const aporte = await api(`/vacas/${vaca.body.id}/contributions`, {
      method: 'POST',
      token,
      body: { amount: 50000, date: today, localId: randomUUID() },
    });
    assert.equal(aporte.status, 201);
    await gasto('Fondo', 7000, 'ahorro_inversion');

    const before = (await api('/money-profile/plan', { token })).body;
    assert.deepEqual(before.pending.map((p) => [p.name, p.amount]), [['Arriendo', 100000]]);
    assert.equal(before.free, 1000000 - 5000 - 50000 - 7000 - 100000);
    assert.equal(before.spentToday, 5000, 'solo «Compra para el arriendo» es consumo');
    assert.equal(before.perDay, Math.floor(before.free / before.days), 'R15: no suma lo gastado hoy');
    assert.notEqual(await status(), 'pagado');

    await gasto('Arriendo', 100000);
    const after = (await api('/money-profile/plan', { token })).body;
    assert.deepEqual(after.pending, []);
    assert.equal(after.free, before.free, 'pagarlo no cambia lo libre: ya estaba apartado');
    assert.equal(await status(), 'pagado');
  });
});

// B04-8: lo dicho como invitado conserva su hora y su día al guardarse en la cuenta (contrato B04-1 §2.5).
const FREE_WELCOME = { incomeType: 'fecha_fija', payDays: [15, 30], balance: 300000 };
const cuota = (startDate, createdOn) => ({
  name: 'Cuota del celular',
  amount: 180000,
  frequency: 'once',
  startDate,
  ...(createdOn && { createdOn }),
});

test('B04-8: un gasto anterior al saldo no se resta y uno posterior sí, y la cuota vencida sigue contando', options, async () => {
  await withApi(async (api) => {
    const today = todayIso();
    // [edad del gasto en ms, libre]; el saldo se dijo hace 30 s.
    for (const [pendingMs, free] of [[50_000, 120000], [10_000, 112000]]) {
      const token = await newUserToken();
      const saved = await api('/money-profile/welcome', {
        method: 'POST',
        token,
        body: { ...FREE_WELCOME, balancePendingMs: 30_000, commitments: [cuota(addDays(today, -2), addDays(today, -5))] },
      });
      assert.equal(saved.status, 200);
      const expense = { type: 'gasto', amount: 8000, date: today, description: 'Almuerzo', category: 'alimentacion', pendingMs };
      assert.equal((await api('/transactions', { method: 'POST', token, body: expense })).status, 201);
      const { body } = await api('/liquidity/free', { token });
      assert.equal(body.free, free, `gasto de hace ${pendingMs} ms`);
      assert.ok(body.warnings.includes('overdue'), 'la cuota sale como atrasada');
    }
  });
});

test('B04-8: un pago único anotado cuando ya había vencido se resta, también sin fecha de alta', options, async () => {
  await withApi(async (api) => {
    const today = todayIso();
    const yesterday = addDays(today, -1);
    const viaWelcome = await newUserToken();
    await api('/money-profile/welcome', { method: 'POST', token: viaWelcome, body: { ...FREE_WELCOME, commitments: [cuota(yesterday, today)] } });
    const viaApp = await newUserToken();
    await api('/money-profile/welcome', { method: 'POST', token: viaApp, body: FREE_WELCOME });
    assert.equal((await api('/money-profile/commitments', { method: 'POST', token: viaApp, body: cuota(yesterday) })).status, 201);
    for (const token of [viaWelcome, viaApp]) assert.equal((await api('/liquidity/free', { token })).body.free, 120000);
  });
});

test('B04-8: el pago queda creado al empezar su día en la zona de la persona; sin fecha, ahora', options, async () => {
  await withApi(async (api) => {
    const { accessToken: token, user } = await createVerifiedSession({ email: `u-${randomUUID()}${TEST_DOMAIN}`, password: 'clave-segura-1' });
    await pool.query("UPDATE usuarios SET timezone = 'Asia/Tokyo' WHERE id = $1", [user.id]);
    const createdOn = todayIso(new Date(), 'Asia/Tokyo'); // de noche en Colombia ya es mañana allá: igual se acepta
    const res = await api('/money-profile/welcome', {
      method: 'POST',
      token,
      body: { ...FREE_WELCOME, commitments: [{ ...ARRIENDO, createdOn }, { name: 'Celular', amount: 50000, dayOfMonth: 22 }] },
    });
    assert.equal(res.status, 200);
    const { rows: found } = await pool.query(
      `SELECT nombre, created_at, now() AS ahora FROM compromisos WHERE usuario_id = $1 ORDER BY nombre`,
      [user.id],
    );
    assert.equal(found[0].created_at.toISOString(), new Date(`${createdOn}T00:00:00+09:00`).toISOString());
    assert.ok(found[1].ahora - found[1].created_at < 60_000);
  });
});

test('B04-8: sin `balancePendingMs`, repetir el mismo saldo no cambia su hora; `PUT /money-profile` lo ignora', options, async () => {
  await withApi(async (api) => {
    const token = await newUserToken();
    const send = (body) => api('/money-profile/welcome', { method: 'POST', token, body });
    const first = await send(FREE_WELCOME);
    assert.equal((await send(FREE_WELCOME)).body.balanceAt, first.body.balanceAt);
    const put = await api('/money-profile', { method: 'PUT', token, body: { ...FREE_WELCOME, balancePendingMs: 86_400_000 } });
    assert.equal(put.body.balanceAt, first.body.balanceAt);
    const older = await send({ ...FREE_WELCOME, balancePendingMs: 86_400_000 });
    assert.ok(Math.abs(Date.now() - 86_400_000 - Date.parse(older.body.balanceAt)) < 60_000);
    // Sin saldo no hay hora que guardar.
    assert.equal((await send({ balancePendingMs: 1000, incomeType: 'sin_fecha' })).body.balanceAt, null);
  });
});

test('primer paso: igual con y sin cuenta en los tres casos de Q04, y nunca sale el perfil (B02-7)', options, async () => {
  const today = todayIso(new Date(), 'America/Bogota');
  // Un día de pago lejos de hoy: la cuota de mañana cae siempre antes del próximo ingreso.
  const sources = [{ kind: 'sueldo', name: 'Sueldo', payDays: [Number(addDays(today, 10).slice(8))] }];
  const quota = { name: 'Cuota del celular', amount: 180000, frequency: 'once', startDate: addDays(today, 1), createdOn: today };
  await withApi(async (api) => {
    for (const [balance, usuallyEnough, debts, expected, profile] of [
      [440000, 'si', null, 'repartir', 'estable'],
      [300000, 'a_veces', ['cuotas'], 'anotar', 'por_organizar'],
      [120000, 'a_veces', ['cuotas'], 'pagos', 'prioritario'],
    ]) {
      const session = await createVerifiedSession({ email: `u-${randomUUID()}${TEST_DOMAIN}`, password: 'clave-segura-1' });
      const token = session.accessToken;
      const answers = { balance, usuallyEnough, debts, improveFirst: 'llegar', commitments: [quota] };
      const welcome = await api('/money-profile/welcome', { method: 'POST', token, body: answers });
      assert.equal(welcome.status, 200);
      assert.equal(welcome.body.improveFirst, 'llegar');
      assert.ok(!('firstStep' in welcome.body), 'la bienvenida no trae el primer paso');
      assert.equal((await api('/money-profile/sources', { method: 'PUT', token, body: { sources } })).status, 200);

      const closing = await api('/money-profile/first-step', { method: 'POST', token });
      assert.equal(closing.status, 200);
      assert.deepEqual(closing.body, { firstStep: expected });
      const guest = guestFree({ ...answers, sources });
      assert.equal(guest.firstStep, expected);
      assert.equal(guest.free, (await api('/liquidity/free', { token })).body.free);

      const { rows: saved } = await pool.query(
        'SELECT perfil_inicial, perfil_reglas_version, version FROM perfiles_financieros WHERE usuario_id = $1',
        [session.user.id],
      );
      assert.equal(saved[0].perfil_inicial, profile);
      assert.equal(saved[0].perfil_reglas_version, 'perfil-2');
      const read = await api('/money-profile', { token });
      assert.equal(read.body.version, saved[0].version);
      assert.doesNotMatch(JSON.stringify([read.body, welcome.body, closing.body, guest]), /"(estable|por_organizar|prioritario)"|perfil/);
    }
  });
});

test('primer paso: 401 sin sesión, 409 antes de la bienvenida, y repetir no recalcula ni sube la versión (B02-7)', options, async () => {
  await withApi(async (api) => {
    const close = (token) => api('/money-profile/first-step', { method: 'POST', token });
    const closed = [await close()];
    assert.equal(closed[0].status, 401);
    const session = await createVerifiedSession({ email: `u-${randomUUID()}${TEST_DOMAIN}`, password: 'clave-segura-1' });
    const token = session.accessToken;
    const stored = async () =>
      (await pool.query('SELECT perfil_inicial, version FROM perfiles_financieros WHERE usuario_id = $1', [session.user.id])).rows[0];

    // Sin fila, y con fila pero sin la bienvenida.
    for (const prepare of [() => {}, () => api('/money-profile/tutorial', { method: 'POST', token })]) {
      await prepare();
      const early = await close(token);
      assert.equal(early.status, 409);
      assert.equal(early.body.error.code, 'WELCOME_PENDING');
      closed.push(early);
    }
    assert.equal((await stored()).perfil_inicial, null);

    // Omitió todo: la regla de respaldo. Varios cierres a la vez responden lo mismo.
    await api('/money-profile/welcome', { method: 'POST', token, body: {} });
    const { version } = await stored();
    const together = await Promise.all([1, 2, 3, 4].map(() => close(token)));
    for (const res of together) assert.deepEqual([res.status, res.body], [200, { firstStep: 'anotar' }]);
    for (const res of [...closed, ...together]) assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await stored(), { perfil_inicial: 'por_organizar', version });

    // Aunque después cambien las respuestas, sigue el guardado.
    await api('/money-profile/welcome', { method: 'POST', token, body: { debts: ['prestamo_informal'], usuallyEnough: 'casi_nunca' } });
    assert.deepEqual((await close(token)).body, { firstStep: 'anotar' });
  });
});

test('primer paso: si otro cierre guardó antes, responde el guardado; si falla la cifra, no guarda nada (B02-7)', options, async (t) => {
  await withApi(async (api) => {
    const session = await createVerifiedSession({ email: `u-${randomUUID()}${TEST_DOMAIN}`, password: 'clave-segura-1' });
    const token = session.accessToken;
    const id = session.user.id;
    await api('/money-profile/welcome', { method: 'POST', token, body: {} });
    const close = () => api('/money-profile/first-step', { method: 'POST', token });
    const stored = async () => (await pool.query('SELECT perfil_inicial FROM perfiles_financieros WHERE usuario_id = $1', [id])).rows[0].perfil_inicial;

    // Una zona horaria que no se reconoce hace fallar el número libre.
    const log = t.mock.method(console, 'error', () => {});
    await pool.query("UPDATE usuarios SET timezone = 'No/Existe' WHERE id = $1", [id]);
    const failed = await close();
    assert.equal(failed.status, 500);
    assert.equal(failed.body.error.code, 'INTERNAL_ERROR');
    assert.equal(await stored(), null);
    assert.doesNotMatch(log.mock.calls.map((c) => c.arguments.map((a) => String(a?.stack ?? a)).join(' ')).join(' '), /por_organizar|anotar/);
    log.mock.restore();
    await pool.query("UPDATE usuarios SET timezone = 'America/Bogota' WHERE id = $1", [id]);

    // El otro cierre guarda justo entre la lectura y el guardado de este.
    const query = pool.query;
    const race = t.mock.method(pool, 'query', async function (sql, params) {
      if (String(sql).includes('SET perfil_inicial')) {
        await query.call(pool, "UPDATE perfiles_financieros SET perfil_inicial = 'prioritario', perfil_reglas_version = 'perfil-2' WHERE usuario_id = $1", [id]);
      }
      return query.call(pool, sql, params);
    });
    assert.deepEqual((await close()).body, { firstStep: 'pagos' });
    race.mock.restore();
    assert.equal(await stored(), 'prioritario');
  });
});
