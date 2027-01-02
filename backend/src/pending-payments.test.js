import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from './app.js';
import { pool } from './config/db.js';
import { env } from './config/env.js';
import {
  createPendingPaymentsService,
  foreignPaymentPayload,
  paymentKey,
  pendingPaymentPayload,
} from './services/pending-payments.service.js';
import { withRegion } from './i18n/index.js';
import {
  isForeignAmount,
  parseAmountText,
  parseBankNotice,
  parseConfirm,
  parseIncomingPayment,
  parsePaymentDate,
} from './validators/pending-payments.validator.js';
import { createVerifiedSession } from './verified-session.helper.js';

// Pagos por confirmar desde Atajos del iPhone (FT-0047).

/* ---------- Sin base de datos ---------- */

test('parseAmountText entiende cómo escribe el monto el iPhone', () => {
  assert.equal(parseAmountText(12500), 12500);
  assert.equal(parseAmountText('$12.500'), 12500);
  assert.equal(parseAmountText('COP 12.500,50'), 12500.5);
  assert.equal(parseAmountText('12,500.50'), 12500.5);
  assert.equal(parseAmountText('1.234.567'), 1234567);
  assert.equal(parseAmountText('12,5'), 12.5);
  assert.equal(parseAmountText('$0,99'), 0.99);
  assert.equal(parseAmountText('gratis'), null);
  assert.equal(parseAmountText(Number.NaN), null);
  assert.equal(parseAmountText(null), null);
});

test('isForeignAmount: solo es ajeno lo que nombra otra moneda', () => {
  const check = (region, own, foreign) =>
    withRegion(region, () => {
      for (const text of own) assert.equal(isForeignAmount(text), false, `${region.currency}: ${text}`);
      for (const text of foreign) assert.equal(isForeignAmount(text), true, `${region.currency}: ${text}`);
    });
  check(
    { currency: 'COP', country: 'CO' },
    [12500, '12500', '$12.500', '$ 12.500,00', 'COP 12,500.00', '$12.500 COP', 'cop 12500', '-$12.500'],
    ['US$5.99', 'USD 5.99', '5,99 US$', '€7,50', 'R$ 10,00', 'MX$150', 'PEN 20.00', '£3', '¥500'],
  );
  check({ currency: 'USD', country: 'US' }, ['$5.99', 'US$5.99', 'USD 5.99'], ['COP 12,500.00', 'CA$5', '€7.50']);
  check({ currency: 'BRL', country: 'BR' }, ['R$ 1.234,56', 'BRL 10'], ['US$ 5,99', '$5.99', 'COP 12.500']);
  check({ currency: 'MXN', country: 'MX' }, ['$150.00', 'MX$150', 'MXN 150'], ['US$5.99', 'USD 5.99']);
  check({ currency: 'PEN', country: 'PE' }, ['S/ 20.00', 'S/20', 'PEN 20.00'], ['US$ 5.99', 'COP 12,500']);
});

test('parsePaymentDate acepta fecha sola o fecha con hora local', () => {
  assert.deepEqual(parsePaymentDate('2026-11-04'), { date: '2026-11-04', minute: null });
  assert.deepEqual(parsePaymentDate('2026-11-04T14:03:27-05:00'), {
    date: '2026-11-04',
    minute: '2026-11-04T14:03',
  });
  assert.equal(parsePaymentDate('2026-02-30'), null);
  assert.equal(parsePaymentDate('4 nov 2026'), null);
});

test('parseIncomingPayment valida lo que manda el Atajo', () => {
  assert.deepEqual(parseIncomingPayment({ merchant: ' Éxito ', amount: '$45.900', card: 'Visa' }), {
    merchant: 'Éxito',
    amount: 45900,
    foreign: false,
    date: null,
    minute: null,
    card: 'Visa',
    externalId: null,
  });
  assert.throws(
    () => parseIncomingPayment({ merchant: '', amount: 0, date: 'ayer' }),
    (err) =>
      err.statusCode === 422 &&
      ['merchant', 'amount', 'date'].every((f) => err.details.some((d) => d.field === f)),
  );
  assert.throws(
    () => parseIncomingPayment([]),
    (err) => err.statusCode === 400,
  );
});

test('parseConfirm deja todo opcional', () => {
  assert.deepEqual(parseConfirm(undefined), {});
  assert.deepEqual(parseConfirm({ category: 'mercado', description: ' Mercado ' }), {
    category: 'mercado',
    description: 'Mercado',
  });
  assert.throws(
    () => parseConfirm({ description: '' }),
    (err) => err.statusCode === 422,
  );
  const card = randomUUID();
  assert.deepEqual(parseConfirm({ card }), { card });
  assert.deepEqual(parseConfirm({ card: null }), {});
  assert.throws(
    () => parseConfirm({ card: 'Visa 1234' }),
    (err) => err.statusCode === 422 && err.details[0].field === 'card',
  );
});

test('paymentKey: el mismo pago da la misma llave; el id del Atajo manda', () => {
  const base = {
    merchant: 'Éxito',
    amount: 45900,
    date: '2026-11-04',
    minute: null,
    externalId: null,
  };
  assert.equal(paymentKey(base), paymentKey({ ...base, merchant: 'ÉXITO' }));
  assert.notEqual(paymentKey(base), paymentKey({ ...base, minute: '2026-11-04T10:00' }));
  assert.notEqual(paymentKey(base), paymentKey({ ...base, amount: 45901 }));
  assert.equal(
    paymentKey({ ...base, externalId: 'abc' }),
    paymentKey({ ...base, amount: 1, externalId: 'abc' }),
  );
  assert.match(paymentKey(base), /^[0-9a-f]{64}$/);
});

test('pendingPaymentPayload lleva a Por confirmar, sin el monto', () => {
  assert.deepEqual(pendingPaymentPayload({ merchant: 'Éxito', amount: 45900 }), {
    title: 'Pago por confirmar',
    body: 'Llegó un pago en Éxito. Confírmalo para anotarlo en tus movimientos.',
    url: '/app/por-confirmar',
  });
});

test('foreignPaymentPayload lleva a Anotar, sin el monto', () => {
  assert.deepEqual(foreignPaymentPayload({ merchant: 'Netflix', amount: 5.99 }), {
    title: 'Pago en otra moneda',
    body: 'Tu pago en Netflix no quedó anotado porque es en otra moneda. Anótalo a mano.',
    url: '/app/anotar?tipo=gasto',
  });
});

test('isEnabledFor: en producción solo la lista; fuera, vacío es para todos', () => {
  const svc = (nodeEnv, list) =>
    createPendingPaymentsService({
      repository: {},
      config: { nodeEnv, shortcutsAllowedEmails: list },
    });
  assert.equal(svc('development', []).isEnabledFor('a@b.co'), true);
  assert.equal(svc('production', []).isEnabledFor('a@b.co'), false);
  assert.equal(svc('production', ['a@b.co']).isEnabledFor('A@B.co'), true);
  assert.equal(svc('production', ['*']).isEnabledFor('x@y.co'), true);
});

const NOTICE = { app: 'nequi', type: 'ingreso', merchant: 'Transferencia recibida', amount: 120000, date: '2026-11-03T10:00:00-05:00', id: 'huella-1' };

test('parseBankNotice pide banco, tipo, fecha y huella', () => {
  const notice = parseBankNotice({ ...NOTICE, doubt: 'maybe_own_account' });
  assert.deepEqual(
    [notice.app, notice.type, notice.card, notice.doubt, notice.externalId, notice.date],
    ['nequi', 'ingreso', 'Nequi', 'maybe_own_account', 'huella-1', '2026-11-03'],
  );
  for (const [field, value] of [
    ['app', 'mercadopago'],
    ['app', 'toString'],
    ['type', 'retiro'],
    ['doubt', 'otra'],
    ['id', ''],
    ['date', undefined],
    ['merchant', ''],
    ['amount', 0],
  ]) {
    assert.throws(
      () => parseBankNotice({ ...NOTICE, [field]: value }),
      (err) => err.statusCode === 422 && err.details.some((d) => d.field === field),
      `${field}: ${value}`,
    );
  }
});

test('bankNoticeApps: vacío apaga todo y solo sirve a quien lleva sus cuentas en pesos', () => {
  const svc = (bankNoticesApps) => createPendingPaymentsService({ repository: {}, config: { bankNoticesApps } });
  assert.deepEqual(svc([]).bankNoticeApps(), []);
  assert.deepEqual(svc(['nequi', 'nu']).bankNoticeApps(), ['nequi', 'nu']);
  withRegion({ currency: 'USD', country: 'US' }, () => assert.deepEqual(svc(['nequi']).bankNoticeApps(), []));
});

/* ---------- Con la base real ---------- */

const { rows } = await pool.query("SELECT to_regclass('public.pagos_por_confirmar') AS tabla");
const options = {
  skip: !rows[0].tabla && 'Esquema no aplicado: falta la tabla pagos_por_confirmar',
};

const TEST_DOMAIN = '@atajos-test.fintrack.test';

after(async () => {
  if (!options.skip) {
    await pool.query('DELETE FROM usuarios WHERE email LIKE $1', [`%${TEST_DOMAIN}`]);
  }
  await pool.end();
});

/**
 * Levanta la app, ejecuta `fn` con un cliente JSON y cierra el servidor.
 * @param {(api: (url: string, init?: { method?: string, token?: string, body?: unknown }) => Promise<{ status: number, body: object|null }>) => Promise<void>} fn
 * @returns {Promise<void>}
 */
async function withApi(fn) {
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = async (url, { method = 'GET', token, body } = {}) => {
    const res = await fetch(`${base}${url}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  try {
    await fn(api);
  } finally {
    server.close();
  }
}

/** @returns {Promise<{ token: string, id: string }>} */
async function newUser() {
  const session = await createVerifiedSession({
    email: `u-${randomUUID()}${TEST_DOMAIN}`,
    password: 'clave-segura-1',
  });
  return { token: session.accessToken, id: session.user.id };
}

test('las rutas exigen sesión y la entrada del Atajo exige su token', options, async () => {
  await withApi(async (api) => {
    assert.equal((await api('/pending-payments')).status, 401);
    assert.equal((await api('/pending-payments/token', { method: 'POST' })).status, 401);
    const me = await newUser();
    // La sesión de la app no sirve como token del Atajo.
    const withSession = await api('/shortcuts/payments', {
      method: 'POST',
      token: me.token,
      body: { merchant: 'Éxito', amount: 1000 },
    });
    assert.equal(withSession.status, 401);
    const bogus = await api('/shortcuts/payments', {
      method: 'POST',
      token: 'ftk_no-existe',
      body: { merchant: 'Éxito', amount: 1000 },
    });
    assert.equal(bogus.status, 401);
  });
});

test('token: se crea una vez, se reemplaza y se revoca', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const before = await api('/pending-payments/token', { token: me.token });
    assert.deepEqual(before.body, { enabled: true, token: null });

    const first = await api('/pending-payments/token', { method: 'POST', token: me.token });
    assert.equal(first.status, 201);
    assert.match(first.body.token, /^ftk_[\w-]{43}$/);
    const stored = await pool.query('SELECT token_hash FROM atajo_tokens WHERE usuario_id = $1', [
      me.id,
    ]);
    assert.notEqual(stored.rows[0].token_hash, first.body.token, 'solo se guarda el hash');

    const second = await api('/pending-payments/token', { method: 'POST', token: me.token });
    const send = (token) =>
      api('/shortcuts/payments', { method: 'POST', token, body: { merchant: 'D1', amount: 3500 } });
    assert.equal((await send(first.body.token)).status, 401, 'el anterior deja de servir');
    assert.equal((await send(second.body.token)).status, 201);

    const status = await api('/pending-payments/token', { token: me.token });
    assert.ok(status.body.token.lastUsedAt);
    assert.equal(status.body.token.token, undefined, 'nunca se vuelve a mostrar');

    assert.equal(
      (await api('/pending-payments/token', { method: 'DELETE', token: me.token })).status,
      204,
    );
    assert.equal((await send(second.body.token)).status, 401);
  });
});

test(
  'llega un pago, no se duplica, se confirma como gasto y no se confirma dos veces',
  options,
  async () => {
    await withApi(async (api) => {
      const me = await newUser();
      const other = await newUser();
      const { body } = await api('/pending-payments/token', { method: 'POST', token: me.token });
      const payment = {
        merchant: 'Éxito Calle 80',
        amount: '$45.900',
        date: '2026-11-03T18:20:00-05:00',
        card: 'Visa Bancolombia',
      };
      const sent = await api('/shortcuts/payments', {
        method: 'POST',
        token: body.token,
        body: payment,
      });
      assert.equal(sent.status, 201);
      assert.equal(sent.body.duplicate, false);
      assert.equal(sent.body.payment.amount, 45900);
      assert.equal(sent.body.payment.date, '2026-11-03');
      assert.equal(sent.body.payment.status, 'pending');

      const again = await api('/shortcuts/payments', {
        method: 'POST',
        token: body.token,
        body: payment,
      });
      assert.equal(again.status, 200);
      assert.equal(again.body.duplicate, true);
      assert.equal(again.body.payment.id, sent.body.payment.id);
      const notices = await pool.query('SELECT titulo FROM notificaciones WHERE usuario_id = $1', [me.id]);
      assert.deepEqual(notices.rows, [{ titulo: 'Pago por confirmar' }], 'se avisa una sola vez');

      // Nada entra a los movimientos sin confirmar.
      const tx = await pool.query(
        'SELECT count(*)::int AS n FROM transacciones WHERE usuario_id = $1',
        [me.id],
      );
      assert.equal(tx.rows[0].n, 0);

      const list = await api('/pending-payments', { token: me.token });
      assert.equal(list.body.items.length, 1);
      assert.equal(list.body.items[0].possibleDuplicate, false);
      assert.equal((await api('/pending-payments', { token: other.token })).body.items.length, 0);

      const id = sent.body.payment.id;
      const foreign = await api(`/pending-payments/${id}/confirm`, {
        method: 'POST',
        token: other.token,
      });
      assert.equal(foreign.status, 404);

      const ok = await api(`/pending-payments/${id}/confirm`, {
        method: 'POST',
        token: me.token,
        body: { category: 'alimentacion', description: 'Mercado del mes' },
      });
      assert.equal(ok.status, 200);
      assert.equal(ok.body.payment.status, 'confirmed');
      assert.equal(ok.body.transaction.type, 'gasto');
      assert.equal(ok.body.transaction.amount, 45900);
      assert.equal(ok.body.transaction.date, '2026-11-03');
      assert.equal(ok.body.transaction.category, 'alimentacion');
      assert.equal(ok.body.transaction.source, 'manual');
      assert.equal(ok.body.payment.transactionId, ok.body.transaction.id);

      const twice = await api(`/pending-payments/${id}/confirm`, {
        method: 'POST',
        token: me.token,
      });
      assert.equal(twice.status, 409);
      assert.equal(twice.body.error.code, 'ALREADY_RESOLVED');
      assert.equal((await api('/pending-payments', { token: me.token })).body.items.length, 0);
    });
  },
);

test('un pago en otra moneda no se guarda: se avisa en el idioma de la persona', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    await pool.query("UPDATE usuarios SET idioma = 'en' WHERE id = $1", [me.id]);
    const { body } = await api('/pending-payments/token', { method: 'POST', token: me.token });
    const send = (amount) =>
      api('/shortcuts/payments', { method: 'POST', token: body.token, body: { merchant: 'Hotel Lima', amount } });

    const foreign = await send('US$5.99');
    assert.equal(foreign.status, 422);
    assert.equal(foreign.body.error.code, 'CURRENCY_MISMATCH');
    assert.equal(foreign.body.error.message, 'This payment is in another currency. Add it by hand in Rinde.');
    assert.equal((await api('/pending-payments', { token: me.token })).body.items.length, 0);
    const notices = await pool.query('SELECT titulo, url FROM notificaciones WHERE usuario_id = $1', [me.id]);
    assert.deepEqual(notices.rows, [{ titulo: 'Payment in another currency', url: '/app/anotar?tipo=gasto' }]);

    // Quien lleva sus cuentas en dólares sí lo recibe.
    await pool.query("UPDATE usuarios SET moneda = 'USD', pais = 'US' WHERE id = $1", [me.id]);
    const own = await send('US$5.99');
    assert.equal(own.status, 201);
    assert.equal(own.body.payment.amount, 5.99);
  });
});

test('descartar, categoría inválida y aviso de posible duplicado', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const { body } = await api('/pending-payments/token', { method: 'POST', token: me.token });
    await api('/transactions', {
      method: 'POST',
      token: me.token,
      body: {
        amount: 8000,
        description: 'Almuerzo',
        type: 'gasto',
        date: '2026-11-02',
        category: 'alimentacion',
      },
    });
    const send = (merchant, amount, date) =>
      api('/shortcuts/payments', {
        method: 'POST',
        token: body.token,
        body: { merchant, amount, date },
      });
    const dup = (await send('Corral', 8000, '2026-11-03')).body.payment;
    assert.equal(dup.possibleDuplicate, true, 'ya hay un gasto de 8.000 el día antes');
    const fresh = (await send('Rappi', 21000, '2026-11-03')).body.payment;
    assert.equal(fresh.possibleDuplicate, false);

    const badCategory = await api(`/pending-payments/${fresh.id}/confirm`, {
      method: 'POST',
      token: me.token,
      body: { category: 'salario' },
    });
    assert.equal(badCategory.status, 422);

    const discarded = await api(`/pending-payments/${dup.id}/discard`, {
      method: 'POST',
      token: me.token,
    });
    assert.equal(discarded.status, 200);
    assert.equal(discarded.body.status, 'discarded');
    assert.equal(
      (await api(`/pending-payments/${dup.id}/discard`, { method: 'POST', token: me.token }))
        .status,
      409,
    );
    assert.equal(
      (await api('/pending-payments/no-es-uuid/discard', { method: 'POST', token: me.token }))
        .status,
      404,
    );

    // Si el Atajo vuelve a mandar el descartado, no revive.
    const resent = await send('Corral', 8000, '2026-11-03');
    assert.equal(resent.body.duplicate, true);
    assert.equal(resent.body.payment.status, 'discarded');
    const left = (await api('/pending-payments', { token: me.token })).body.items;
    assert.deepEqual(
      left.map((p) => p.merchant),
      ['Rappi'],
    );
  });
});

test('confirmar con tarjeta: el gasto va a la tarjeta y no resta de Mi plata', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const other = await newUser();
    const newCard = (token, last4) =>
      api('/cards', {
        method: 'POST',
        token,
        body: { network: 'visa', tier: 'clasica', last4, limit: 1000000, available: 1000000, paymentDay: 10 },
      });
    const mine = (await newCard(me.token, '4321')).body;
    const foreign = (await newCard(other.token, '4321')).body;
    const gone = (await newCard(me.token, '9999')).body;
    await api(`/cards/${gone.id}`, { method: 'DELETE', token: me.token });

    const { body } = await api('/pending-payments/token', { method: 'POST', token: me.token });
    const sent = await api('/shortcuts/payments', {
      method: 'POST',
      token: body.token,
      // Hoy: lo de antes de crear la tarjeta ya estaba en su deuda.
      body: { merchant: 'Rappi', amount: 30000, date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }), card: 'Visa 4321' },
    });
    const id = sent.body.payment.id;
    const confirm = (extra) =>
      api(`/pending-payments/${id}/confirm`, { method: 'POST', token: me.token, body: { category: 'alimentacion', ...extra } });

    for (const card of [foreign.id, gone.id]) {
      const bad = await confirm({ card });
      assert.equal(bad.status, 422);
      assert.deepEqual(bad.body.error.details, [{ field: 'card', problem: 'No es una de tus tarjetas' }]);
    }
    const ok = await confirm({ card: mine.id });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.payment.status, 'confirmed');
    const { rows: tx } = await pool.query('SELECT tarjeta_id, cuotas FROM transacciones WHERE id = $1', [
      ok.body.transaction.id,
    ]);
    assert.deepEqual(tx[0], { tarjeta_id: mine.id, cuotas: 1 });
    // Antes se contaba dos veces: restaba de Mi plata y luego otra vez al pagar la tarjeta.
    const profile = await api('/money-profile', { token: me.token });
    assert.equal(profile.body.totals.expense, 0);
    const card = await api(`/cards/${mine.id}`, { token: me.token });
    assert.equal(card.body.used, 30000);
  });
});

test('confirmar un pago avisa del presupuesto que llegó al 80 %, una sola vez', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    await api('/budgets', { method: 'POST', token: me.token, body: { category: 'alimentacion', month: '2026-11', amount: 50000 } });
    const { body } = await api('/pending-payments/token', { method: 'POST', token: me.token });
    for (const merchant of ['Éxito', 'D1']) {
      const sent = await api('/shortcuts/payments', {
        method: 'POST',
        token: body.token,
        body: { merchant, amount: 21000, date: '2026-11-03' },
      });
      await api(`/pending-payments/${sent.body.payment.id}/confirm`, {
        method: 'POST',
        token: me.token,
        body: { category: 'alimentacion' },
      });
    }
    // 42.000 de 50.000 es el 84 %: un aviso aunque se confirmaron dos pagos.
    const inbox = (await api('/notifications', { token: me.token })).body.items;
    const budget = inbox.filter((n) => n.url === '/app/presupuestos');
    assert.equal(budget.length, 1);
    assert.match(budget[0].body, /Ya llevas el 84 %/);
  });
});

test('avisos de bancos: un ingreso se confirma como ingreso, sin repetirse y sin otro aviso', options, async (t) => {
  const before = env.bankNoticesApps;
  env.bankNoticesApps = ['nequi'];
  t.after(() => {
    env.bankNoticesApps = before;
  });
  await withApi(async (api) => {
    const me = await newUser();
    const send = (extra) =>
      api('/pending-payments/bank-notices', { method: 'POST', token: me.token, body: { ...NOTICE, ...extra } });
    assert.equal((await api('/pending-payments/bank-notices')).status, 401);
    assert.deepEqual((await api('/pending-payments/bank-notices', { token: me.token })).body, { apps: ['nequi'] });
    const off = await send({ app: 'nu' });
    assert.deepEqual([off.status, off.body.error.code], [403, 'FEATURE_DISABLED']);

    const first = await send({ doubt: 'maybe_own_account' });
    assert.equal(first.status, 201);
    const { id, type, doubt, card, amount } = first.body.payment;
    assert.deepEqual([type, doubt, card, amount], ['ingreso', 'maybe_own_account', 'Nequi', 120000]);
    const again = await send();
    assert.deepEqual([again.status, again.body.duplicate, again.body.payment.id], [200, true, id]);
    // Dos movimientos iguales con otra huella son dos (contrato B26-1, C21).
    assert.equal((await send({ id: 'huella-2' })).status, 201);
    // El celular ya avisó: el servidor no manda otro aviso.
    const notices = await pool.query('SELECT 1 FROM notificaciones WHERE usuario_id = $1', [me.id]);
    assert.equal(notices.rowCount, 0);

    const confirm = (body) => api(`/pending-payments/${id}/confirm`, { method: 'POST', token: me.token, body });
    const asExpense = await confirm({ category: 'alimentacion' });
    assert.deepEqual([asExpense.status, asExpense.body.error.details[0].field], [422, 'category']);
    const onCard = await confirm({ card: randomUUID() });
    assert.deepEqual([onCard.status, onCard.body.error.details[0].problem], [422, 'Solo un gasto puede ir a una tarjeta']);
    const ok = await confirm({ category: 'salario' });
    assert.equal(ok.status, 200);
    assert.deepEqual([ok.body.transaction.type, ok.body.transaction.amount, ok.body.transaction.category], ['ingreso', 120000, 'salario']);
  });
});

test('avisos de bancos: el posible duplicado compara gasto con gasto e ingreso con ingreso', options, async (t) => {
  const before = env.bankNoticesApps;
  env.bankNoticesApps = ['nequi'];
  t.after(() => {
    env.bankNoticesApps = before;
  });
  await withApi(async (api) => {
    const me = await newUser();
    await api('/transactions', {
      method: 'POST',
      token: me.token,
      body: { amount: 120000, description: 'Zapatos', type: 'gasto', date: '2026-11-03', category: 'alimentacion' },
    });
    const send = (body) =>
      api('/pending-payments/bank-notices', { method: 'POST', token: me.token, body: { ...NOTICE, ...body } });
    assert.equal((await send()).body.payment.possibleDuplicate, false);
    assert.equal((await send({ type: 'gasto', id: 'huella-2' })).body.payment.possibleDuplicate, true);
  });
});
