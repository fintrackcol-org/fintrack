import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from './app.js';
import { pool } from './config/db.js';
import { listDebtsDueTomorrow } from './repositories/debts.repository.js';
import { markReminderSent } from './repositories/reminder-configs.repository.js';
import { pendingTotals, settlementMovement } from './services/debts.service.js';
import { parseNewDebt, parseSettle } from './validators/debts.validator.js';
import { createVerifiedSession } from './verified-session.helper.js';

// Cuentas por cobrar y por pagar (FT-0046) con la base real.
const { rows } = await pool.query("SELECT to_regclass('public.cuentas_personales') AS tabla");
const options = {
  skip: !rows[0].tabla && 'Esquema no aplicado: falta la tabla cuentas_personales',
};

const TEST_DOMAIN = '@cuentas-test.fintrack.test';
// En la zona del usuario de prueba (Bogotá): en UTC ya es mañana desde las 7 p. m.
const TODAY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });

after(async () => {
  if (!options.skip) {
    await pool.query('DELETE FROM usuarios WHERE email LIKE $1', [`%${TEST_DOMAIN}`]);
  }
  await pool.end();
});

/**
 * Levanta la app, ejecuta `fn` con un cliente JSON y cierra el servidor.
 * @param {(api: (url: string, init?: { method?: string, token?: string, body?: unknown, key?: string }) => Promise<{ status: number, body: object|null, replayed: string|null }>) => Promise<void>} fn
 * @returns {Promise<void>}
 */
async function withApi(fn) {
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = async (url, { method = 'GET', token, body, key } = {}) => {
    const res = await fetch(`${base}${url}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, replayed: res.headers.get('idempotent-replayed') };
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

test('las rutas de cuentas exigen token (401)', options, async () => {
  await withApi(async (api) => {
    assert.equal((await api('/debts')).status, 401);
    assert.equal((await api('/debts', { method: 'POST', body: {} })).status, 401);
  });
});

test(
  'crear, listar con totales pendientes, editar y borrar; nadie ve las de otro',
  options,
  async () => {
    await withApi(async (api) => {
      const me = await newUser();
      const other = await newUser();
      const lent = await api('/debts', {
        method: 'POST',
        token: me.token,
        body: { kind: 'receivable', person: ' Juan ', amount: 50000, dueDate: '2026-12-01' },
      });
      assert.equal(lent.status, 201);
      assert.equal(lent.body.person, 'Juan');
      assert.equal(lent.body.dueDate, '2026-12-01');
      assert.equal(lent.body.settledAt, null);
      await api('/debts', {
        method: 'POST',
        token: me.token,
        body: { kind: 'payable', person: 'Tía Rosa', amount: 20000, note: 'Almuerzo' },
      });

      const listed = await api('/debts', { token: me.token });
      assert.equal(listed.status, 200);
      assert.equal(listed.body.items.length, 2);
      assert.deepEqual(listed.body.totals, { receivable: 50000, payable: 20000 });

      const edited = await api(`/debts/${lent.body.id}`, {
        method: 'PUT',
        token: me.token,
        body: { amount: 60000, dueDate: null },
      });
      assert.equal(edited.status, 200);
      assert.equal(edited.body.amount, 60000);
      assert.equal(edited.body.dueDate, null);

      // RN-01: otro usuario no la ve ni la toca.
      assert.equal((await api('/debts', { token: other.token })).body.items.length, 0);
      assert.equal(
        (await api(`/debts/${lent.body.id}`, { method: 'DELETE', token: other.token })).status,
        404,
      );
      assert.equal(
        (await api('/debts/no-es-uuid/settle', { method: 'POST', token: me.token })).status,
        404,
      );

      assert.equal(
        (await api(`/debts/${lent.body.id}`, { method: 'DELETE', token: me.token })).status,
        204,
      );
      assert.equal((await api('/debts', { token: me.token })).body.items.length, 1);
    });
  },
);

test(
  'saldar crea el ingreso o el gasto una sola vez; sin movimiento si no se pide',
  options,
  async () => {
    await withApi(async (api) => {
      const me = await newUser();
      const create = (body) => api('/debts', { method: 'POST', token: me.token, body });
      const owed = await create({ kind: 'receivable', person: 'Juan', amount: 50000 });
      const mine = await create({ kind: 'payable', person: 'Ana', amount: 12500 });
      const gift = await create({ kind: 'payable', person: 'Leo', amount: 8000 });

      const paid = await api(`/debts/${owed.body.id}/settle`, { method: 'POST', token: me.token });
      assert.equal(paid.status, 200);
      assert.ok(paid.body.debt.settledAt);
      assert.equal(paid.body.debt.transactionId, paid.body.transaction.id);
      assert.equal(paid.body.transaction.type, 'ingreso');
      assert.equal(paid.body.transaction.amount, 50000);
      assert.equal(paid.body.transaction.description, 'Juan me pagó');

      // Dos toques seguidos no crean dos movimientos.
      const again = await api(`/debts/${owed.body.id}/settle`, { method: 'POST', token: me.token });
      assert.equal(again.status, 409);
      assert.equal(again.body.error.code, 'ALREADY_SETTLED');
      // Una saldada ya no se edita.
      assert.equal(
        (
          await api(`/debts/${owed.body.id}`, {
            method: 'PUT',
            token: me.token,
            body: { amount: 1 },
          })
        ).status,
        409,
      );

      const out = await api(`/debts/${mine.body.id}/settle`, {
        method: 'POST',
        token: me.token,
        body: { date: TODAY },
      });
      assert.equal(out.body.transaction.type, 'gasto');
      assert.equal(out.body.transaction.description, 'Le pagué a Ana');

      const none = await api(`/debts/${gift.body.id}/settle`, {
        method: 'POST',
        token: me.token,
        body: { createTransaction: false },
      });
      assert.equal(none.body.transaction, null);
      assert.equal(none.body.debt.transactionId, null);

      const future = await create({ kind: 'payable', person: 'Eva', amount: 1000 });
      const tooLate = await api(`/debts/${future.body.id}/settle`, {
        method: 'POST',
        token: me.token,
        body: { date: '2999-01-01' },
      });
      assert.equal(tooLate.status, 422);

      const tx = await api('/transactions?limit=50', { token: me.token });
      const descriptions = (tx.body.items ?? tx.body.data ?? tx.body).map((t) => t.description);
      assert.deepEqual(descriptions.sort(), ['Juan me pagó', 'Le pagué a Ana']);

      const listed = await api('/debts', { token: me.token });
      assert.deepEqual(listed.body.totals, { receivable: 0, payable: 1000 });
      assert.equal(listed.body.items[0].person, 'Eva', 'las pendientes van primero');
    });
  },
);

test(
  'el aviso busca las pendientes que vencen mañana en la hora del usuario',
  options,
  async () => {
    const me = await newUser();
    const { rows: local } = await pool.query(
      `SELECT to_char((now() AT TIME ZONE timezone)::date + 1, 'YYYY-MM-DD') AS tomorrow
     FROM usuarios WHERE id = $1`,
      [me.id],
    );
    const insert = (person, date, settled = false) =>
      pool.query(
        `INSERT INTO cuentas_personales (usuario_id, tipo, persona, monto, fecha_limite, saldada_at)
       VALUES ($1, 'por_cobrar', $2, 1000, $3, $4)`,
        [me.id, person, date, settled ? new Date() : null],
      );
    await insert('Mañana', local[0].tomorrow);
    await insert('Saldada', local[0].tomorrow, true);
    await insert('Hoy', TODAY === local[0].tomorrow ? '2000-01-01' : TODAY);
    const due = (await listDebtsDueTomorrow()).filter((d) => d.userId === me.id);
    assert.deepEqual(
      due.map((d) => d.person),
      ['Mañana'],
    );
    assert.match(due[0].time, /^\d{2}:\d{2}$/);
  },
);

test('el bloque "Avisarme" se guarda con la cuenta y decide qué día se avisa (FT-0063)', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const { rows: local } = await pool.query(
      `SELECT to_char((now() AT TIME ZONE 'America/Bogota')::date + 3, 'YYYY-MM-DD') AS "inThree"`,
    );
    const post = (body) => api('/debts', { method: 'POST', token: me.token, body });
    const base = { kind: 'payable', person: 'Arriendo', amount: 500000, dueDate: local[0].inThree };

    // Sin tocar nada: un día antes, por notificación, a la hora de Notificaciones.
    const plain = await post(base);
    assert.deepEqual(plain.body.reminder, { daysBefore: [1], time: null, channel: 'push' });

    const custom = await post({
      ...base,
      person: 'Luz',
      reminder: { daysBefore: [3, 0, 3], time: '07:30', channel: 'both' },
    });
    assert.deepEqual(custom.body.reminder, { daysBefore: [0, 3], time: '07:30', channel: 'both' });
    const listed = (await api('/debts', { token: me.token })).body.items;
    assert.deepEqual(listed.find((d) => d.person === 'Luz').reminder, custom.body.reminder);

    // Vence en 3 días: solo avisa hoy la que pidió 3 días antes, a su hora y por su canal.
    const mine = async () => (await listDebtsDueTomorrow()).filter((d) => d.userId === me.id);
    const due = await mine();
    assert.deepEqual(
      due.map((d) => [d.person, d.daysBefore, d.time, d.channel, d.dueDate]),
      [['Luz', 3, '07:30', 'both', local[0].inThree]],
    );

    // Una vez marcado, no vuelve a salir; si se marca dos veces, la segunda dice que ya estaba.
    const mark = { type: 'cuenta', ...due[0] };
    assert.equal(await markReminderSent(mark), true);
    assert.equal(await markReminderSent(mark), false);
    assert.deepEqual(await mine(), []);

    // "No avisar" es una lista vacía; y se puede cambiar al editar.
    const off = await api(`/debts/${custom.body.id}`, {
      method: 'PUT',
      token: me.token,
      body: { reminder: { daysBefore: [], time: null, channel: 'push' } },
    });
    assert.deepEqual(off.body.reminder.daysBefore, []);

    const bad = await post({ ...base, reminder: { daysBefore: [2], time: '25:00', channel: 'correo' } });
    assert.equal(bad.status, 422);
    assert.deepEqual(
      bad.body.error.details.map((d) => d.field),
      ['reminder.daysBefore', 'reminder.time', 'reminder.channel'],
    );

    // Al borrar la cuenta se va su configuración.
    await api(`/debts/${custom.body.id}`, { method: 'DELETE', token: me.token });
    const { rows: left } = await pool.query('SELECT 1 FROM avisos WHERE origen_id = $1', [custom.body.id]);
    assert.equal(left.length, 0);
  });
});

test('validaciones y cálculos sin base', () => {
  assert.throws(
    () => parseNewDebt({ kind: 'otro', person: '', amount: -1 }),
    (err) => {
      assert.equal(err.statusCode, 422);
      assert.deepEqual(
        err.details.map((d) => d.field),
        ['kind', 'person', 'amount'],
      );
      return true;
    },
  );
  assert.deepEqual(parseSettle(undefined), { createTransaction: true });
  assert.deepEqual(settlementMovement({ kind: 'receivable', person: 'Juan' }), {
    type: 'ingreso',
    category: 'otros_ingresos',
    description: 'Juan me pagó',
  });
  assert.deepEqual(
    pendingTotals([
      { kind: 'receivable', amount: 0.1, settledAt: null },
      { kind: 'receivable', amount: 0.2, settledAt: null },
      { kind: 'payable', amount: 5, settledAt: new Date() },
    ]),
    { receivable: 0.3, payable: 0 },
  );
});

// Puntos 2 y 3 (dic-2026): hasta 360 cuotas y, en pesos, sin centavos.
test('a cuotas en pesos: hasta 360 cuotas y la cuota sin centavos', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const body = { kind: 'payable', person: 'Banco', amount: 20000000, installments: 360, frequency: 'monthly', dueDate: '2026-12-15' };
    const created = await api('/debts', { method: 'POST', token: me.token, body });
    assert.equal(created.status, 201);
    assert.equal(created.body.installments, 360);
    assert.equal(created.body.currency, 'COP');
    assert.deepEqual(created.body.nextInstallment, { number: 1, date: '2026-12-15', amount: 55555 });
    const tooMany = await api('/debts', { method: 'POST', token: me.token, body: { ...body, installments: 361 } });
    assert.equal(tooMany.status, 422);
  });
});

// FT-0064: cuotas y abonos, con la base real.
test(
  'a cuotas: abonos parciales mueven la próxima cuota y el último salda la cuenta',
  options,
  async () => {
    await withApi(async (api) => {
      const me = await newUser();
      const created = await api('/debts', {
        method: 'POST',
        token: me.token,
        body: {
          kind: 'receivable',
          person: 'Camila',
          amount: 300000,
          loanDate: '2026-10-02',
          installments: 3,
          frequency: 'monthly',
          dueDate: '2026-10-15',
        },
      });
      assert.equal(created.status, 201);
      assert.equal(created.body.installments, 3);
      assert.equal(created.body.frequency, 'monthly');
      assert.equal(created.body.loanDate, '2026-10-02');
      assert.equal(created.body.firstDueDate, '2026-10-15');
      assert.equal(created.body.pending, 300000);
      assert.deepEqual(created.body.nextInstallment, { number: 1, date: '2026-10-15', amount: 100000 });

      const id = created.body.id;
      const first = await api(`/debts/${id}/payments`, {
        method: 'POST',
        token: me.token,
        body: { amount: 100000, date: '2026-10-15' },
      });
      assert.equal(first.status, 201);
      assert.equal(first.body.transaction.type, 'ingreso');
      assert.equal(first.body.transaction.amount, 100000);
      assert.equal(first.body.debt.paid, 100000);
      assert.equal(first.body.debt.pending, 200000);
      assert.equal(first.body.debt.paidInstallments, 1);
      // La fecha límite pasa a la próxima cuota: así el motor de avisos avisa cada una.
      assert.equal(first.body.debt.dueDate, '2026-11-15');
      assert.equal(first.body.debt.payments.length, 1);

      // No se puede abonar más de lo pendiente.
      const tooMuch = await api(`/debts/${id}/payments`, {
        method: 'POST',
        token: me.token,
        body: { amount: 250000, date: '2026-10-20' },
      });
      assert.equal(tooMuch.status, 422);

      const last = await api(`/debts/${id}/payments`, {
        method: 'POST',
        token: me.token,
        body: { amount: 200000, date: '2026-10-20', createTransaction: false },
      });
      assert.equal(last.status, 201);
      assert.equal(last.body.transaction, null);
      assert.ok(last.body.debt.settledAt, 'queda saldada al completar el monto');
      assert.equal(last.body.debt.pending, 0);
      assert.equal(last.body.debt.nextInstallment, null);

      const listed = await api('/debts', { token: me.token });
      assert.deepEqual(listed.body.totals, { receivable: 0, payable: 0 });
    });
  },
);

test('borrar un abono vuelve a dejar pendiente su parte; nadie abona en la cuenta de otro', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const other = await newUser();
    const created = await api('/debts', {
      method: 'POST',
      token: me.token,
      body: { kind: 'payable', person: 'Mateo', amount: 60000, dueDate: '2026-11-30' },
    });
    const id = created.body.id;
    const paid = await api(`/debts/${id}/payments`, {
      method: 'POST',
      token: me.token,
      body: { amount: 20000, date: '2026-10-10' },
    });
    assert.equal(paid.body.transaction.type, 'gasto');
    assert.equal(paid.body.debt.pending, 40000);
    assert.deepEqual(paid.body.debt.nextInstallment, { number: 1, date: '2026-11-30', amount: 40000 });

    assert.equal(
      (await api(`/debts/${id}/payments`, { method: 'POST', token: other.token, body: { amount: 1000 } })).status,
      404,
    );

    const undone = await api(`/debts/${id}/payments/${paid.body.payment.id}`, { method: 'DELETE', token: me.token });
    assert.equal(undone.status, 200);
    assert.equal(undone.body.pending, 60000);
    assert.equal(undone.body.payments.length, 0);
    // El gasto que se anotó con el abono también se borra.
    const tx = await api(`/transactions/${paid.body.transaction.id}`, { token: me.token });
    assert.equal(tx.status, 404);

    // Saldar lo que falta crea el movimiento solo por lo pendiente.
    await api(`/debts/${id}/payments`, { method: 'POST', token: me.token, body: { amount: 10000, date: '2026-10-11' } });
    const settled = await api(`/debts/${id}/settle`, { method: 'POST', token: me.token, body: { date: '2026-10-12' } });
    assert.equal(settled.status, 200);
    assert.equal(settled.body.transaction.amount, 50000);
  });
});

test('valida cuotas y abonos', () => {
  assert.throws(
    () => parseNewDebt({ kind: 'receivable', person: 'A', amount: 100, installments: 3 }),
    (err) => err.details.some((d) => d.field === 'frequency') && err.details.some((d) => d.field === 'dueDate'),
  );
  assert.throws(
    () => parseNewDebt({ kind: 'receivable', person: 'A', amount: 100, installments: 1, frequency: 'monthly', dueDate: '2026-11-01' }),
    (err) => err.details.some((d) => d.field === 'installments'),
  );
  assert.throws(
    () => parseNewDebt({ kind: 'receivable', person: 'A', amount: 100, installments: 361, frequency: 'monthly', dueDate: '2026-11-01' }),
    (err) => err.details.some((d) => d.field === 'installments'),
  );
  assert.equal(
    parseNewDebt({ kind: 'payable', person: 'A', amount: 100, installments: 360, frequency: 'monthly', dueDate: '2026-11-01' }).installments,
    360,
  );
  assert.throws(
    () => parseNewDebt({ kind: 'receivable', person: 'A', amount: 100, loanDate: '2026-12-01', dueDate: '2026-11-01' }),
    (err) => err.details.some((d) => d.field === 'loanDate'),
  );
  // B20-2b: al menos un centavo por cuota.
  const cuotas = { kind: 'payable', person: 'A', installments: 360, frequency: 'monthly', dueDate: '2026-11-01' };
  assert.throws(
    () => parseNewDebt({ ...cuotas, amount: 3.59 }),
    (err) => err.details.some((d) => d.field === 'amount'),
  );
  assert.equal(parseNewDebt({ ...cuotas, amount: 3.6 }).amount, 3.6);
});

test('fechas de una cuenta: solo años de 1900 a 2200 (B20-2b)', () => {
  const base = { kind: 'payable', person: 'A', amount: 100 };
  for (const dueDate of ['0050-01-31', '1899-12-31', '2201-01-01', '9999-12-31']) {
    assert.throws(
      () => parseNewDebt({ ...base, dueDate }),
      (err) => err.details.some((d) => d.field === 'dueDate'),
      dueDate,
    );
  }
  for (const dueDate of ['1900-01-01', '2026-12-15', '2200-12-31']) assert.equal(parseNewDebt({ ...base, dueDate }).dueDate, dueDate);
  assert.throws(
    () => parseNewDebt({ ...base, loanDate: '0050-01-01' }),
    (err) => err.details.some((d) => d.field === 'loanDate'),
  );
});

test('editar sin dejar cuotas de 0: solo el monto o solo las cuotas (B20-2b)', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const body = { kind: 'payable', person: 'Banco', amount: 100, installments: 300, frequency: 'monthly', dueDate: '2027-01-15' };
    const created = await api('/debts', { method: 'POST', token: me.token, body });
    assert.equal(created.status, 201);
    const id = created.body.id;
    const poco = await api(`/debts/${id}`, { method: 'PUT', token: me.token, body: { amount: 2.99 } });
    assert.equal(poco.status, 422);
    assert.ok(poco.body.error.details.some((d) => d.field === 'amount'));
    const muchas = await api(`/debts/${id}`, { method: 'PUT', token: me.token, body: { amount: 3, installments: 360, frequency: 'monthly', dueDate: '2027-01-15' } });
    assert.equal(muchas.status, 422);
    // Nada cambió: la transacción se deshizo.
    const igual = (await api('/debts', { token: me.token })).body.items.find((d) => d.id === id);
    assert.equal(igual.amount, 100);
    assert.equal(igual.installments, 300);
    const ok = await api(`/debts/${id}`, { method: 'PUT', token: me.token, body: { amount: 3 } });
    assert.equal(ok.status, 200);
  });
});

test('editar el monto: no puede quedar en lo ya abonado o menos (422 en amount)', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const created = await api('/debts', {
      method: 'POST',
      token: me.token,
      body: { kind: 'payable', person: 'Lina', amount: 100000 },
    });
    const id = created.body.id;
    await api(`/debts/${id}/payments`, { method: 'POST', token: me.token, body: { amount: 40000 } });
    for (const amount of [40000, 30000]) {
      const res = await api(`/debts/${id}`, { method: 'PUT', token: me.token, body: { amount } });
      assert.equal(res.status, 422);
      assert.deepEqual(res.body.error.details, [
        { field: 'amount', problem: 'Tiene que ser mayor que lo que ya se abonó (40000)' },
      ]);
    }
    const ok = await api(`/debts/${id}`, { method: 'PUT', token: me.token, body: { amount: 40001 } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.pending, 1);
    // Sin abonos, cualquier monto mayor que 0 sirve, como siempre.
    const fresh = await api('/debts', { method: 'POST', token: me.token, body: { kind: 'payable', person: 'Ana', amount: 5000 } });
    assert.equal((await api(`/debts/${fresh.body.id}`, { method: 'PUT', token: me.token, body: { amount: 1 } })).status, 200);
  });
});

test('abono con Idempotency-Key: repetirlo no abona ni anota otra vez; sin llave, como siempre', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const created = await api('/debts', {
      method: 'POST',
      token: me.token,
      body: { kind: 'receivable', person: 'Sara', amount: 50000 },
    });
    const id = created.body.id;
    const key = `abono-${randomUUID()}`;
    const body = { amount: 50000, date: TODAY };
    const first = await api(`/debts/${id}/payments`, { method: 'POST', token: me.token, key, body });
    assert.equal(first.status, 201);
    assert.equal(first.replayed, null);
    assert.ok(first.body.debt.settledAt, 'el abono completo la salda');
    // La respuesta "se perdió": el reintento con la misma llave no choca con "ya saldada".
    const again = await api(`/debts/${id}/payments`, { method: 'POST', token: me.token, key, body });
    assert.equal(again.status, 201);
    assert.equal(again.replayed, 'true');
    assert.equal(again.body.payment, null);
    assert.equal(again.body.debt.payments.length, 1);
    const { rows: tx } = await pool.query(
      "SELECT count(*)::int AS n FROM transacciones WHERE usuario_id = $1 AND deleted_at IS NULL",
      [me.id],
    );
    assert.equal(tx[0].n, 1, 'un solo movimiento del abono');
    // La misma llave con otro cuerpo no aplica nada.
    const other = await api(`/debts/${id}/payments`, { method: 'POST', token: me.token, key, body: { amount: 1 } });
    assert.equal(other.status, 409);
    assert.equal(other.body.error.code, 'IDEMPOTENCY_KEY_REUSED');

    // Dos a la vez con la misma llave: uno solo se aplica.
    const open = await api('/debts', { method: 'POST', token: me.token, body: { kind: 'payable', person: 'Leo', amount: 90000 } });
    const twin = `abono-${randomUUID()}`;
    const both = await Promise.all(
      [1, 2].map(() => api(`/debts/${open.body.id}/payments`, { method: 'POST', token: me.token, key: twin, body: { amount: 10000 } })),
    );
    assert.deepEqual(both.map((r) => r.status), [201, 201]);
    assert.equal(both.filter((r) => r.replayed === 'true').length, 1);
    // Sin llave, dos envíos iguales son dos abonos (como hoy).
    for (let i = 0; i < 2; i++) {
      await api(`/debts/${open.body.id}/payments`, { method: 'POST', token: me.token, body: { amount: 10000 } });
    }
    const listed = await api('/debts', { token: me.token });
    assert.equal(listed.body.items.find((d) => d.id === open.body.id).payments.length, 3);
  });
});

test('replacesCommitmentId borra el pago fijo propio que era la cuota, y nunca el de otro', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const other = await newUser();
    const commitment = (user, name) =>
      api('/money-profile/commitments', {
        method: 'POST',
        token: user.token,
        body: { name, amount: 100000, dayOfMonth: 10, reminder: { daysBefore: [1], channel: 'push' } },
      });
    const mine = await commitment(me, 'Cuota celular');
    const theirs = await commitment(other, 'Cuota moto');
    assert.equal(mine.status, 201);
    const cuotas = { kind: 'payable', person: 'Claro', amount: 300000, installments: 3, frequency: 'monthly', dueDate: '2027-01-10' };

    const created = await api('/debts', { method: 'POST', token: me.token, body: { ...cuotas, replacesCommitmentId: mine.body.id } });
    assert.equal(created.status, 201);
    assert.equal(created.body.replacedCommitmentId, mine.body.id);
    const profile = await api('/money-profile', { token: me.token });
    assert.deepEqual(profile.body.commitments, []);
    const { rows: avisos } = await pool.query("SELECT 1 FROM avisos WHERE origen_tipo = 'compromiso' AND origen_id = $1", [mine.body.id]);
    assert.equal(avisos.length, 0, 'su "Avisarme" también se borra');

    // Reintento: el compromiso ya no existe y se ignora.
    const again = await api('/debts', { method: 'POST', token: me.token, body: { ...cuotas, replacesCommitmentId: mine.body.id } });
    assert.equal(again.status, 201);
    assert.equal(again.body.replacedCommitmentId, null);

    // El de otro usuario no se toca.
    const foreign = await api('/debts', { method: 'POST', token: me.token, body: { ...cuotas, replacesCommitmentId: theirs.body.id } });
    assert.equal(foreign.status, 201);
    assert.equal(foreign.body.replacedCommitmentId, null);
    assert.equal((await api('/money-profile', { token: other.token })).body.commitments.length, 1);

    // Sin el campo, la respuesta dice null.
    assert.equal((await api('/debts', { method: 'POST', token: me.token, body: cuotas })).body.replacedCommitmentId, null);

    for (const body of [
      { ...cuotas, replacesCommitmentId: 'no-es-uuid' },
      { ...cuotas, kind: 'receivable', replacesCommitmentId: theirs.body.id },
      { kind: 'payable', person: 'Claro', amount: 300000, dueDate: '2027-01-10', replacesCommitmentId: theirs.body.id },
    ]) {
      const res = await api('/debts', { method: 'POST', token: me.token, body });
      assert.equal(res.status, 422);
      assert.equal(res.body.error.details[0].field, 'replacesCommitmentId');
    }
  });
});

// B20-17: tasa, cuota y saldo de capital (contrato motor-deuda §12).
const LOAN = { kind: 'payable', person: 'Banco', amount: 1200000 };
const fieldsOf = (res) => {
  assert.equal(res.status, 422, JSON.stringify(res.body));
  return res.body.error.details.map((d) => d.field);
};

test('una deuda sin tasa, cuota ni capital queda igual que antes; con ellos vuelven tal cual (B20-17)', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const send = (body, id = '') => api(`/debts${id && `/${id}`}`, { method: id ? 'PUT' : 'POST', token: me.token, body });
    const empty = { rate: null, minimumPayment: null, principal: null, principalUpdatedAt: null };
    const pick = ({ rate, minimumPayment, principal, principalUpdatedAt }) => ({ rate, minimumPayment, principal, principalUpdatedAt });

    const old = await send(LOAN);
    assert.equal(old.status, 201);
    assert.deepEqual(pick(old.body), empty);
    const edited = await send({ note: 'Hipoteca' }, old.body.id);
    assert.equal(edited.status, 200);
    assert.deepEqual(pick(edited.body), empty, 'editar otra cosa no inventa datos');
    // «No lo sé» se guarda vacío, nunca como 0.
    assert.deepEqual(pick((await send({ ...LOAN, rate: null })).body), empty);

    const full = { rate: { type: 'ea', value: 0.268242 }, minimumPayment: { amount: 95000.5, frequency: 'biweekly' }, principal: 1500000 };
    const loan = await send({ ...LOAN, ...full });
    assert.equal(loan.status, 201);
    const { principalUpdatedAt, ...sent } = pick(loan.body);
    assert.deepEqual(sent, full, 'el capital puede ser mayor que el monto');
    assert.ok(Math.abs(Date.now() - new Date(principalUpdatedAt)) < 60_000);
    assert.equal(loan.body.pending, 1200000, 'no toca lo pendiente');
    const listed = (await api('/debts', { token: me.token })).body.items.find((d) => d.id === loan.body.id);
    assert.deepEqual(pick(listed), pick(loan.body));

    // Una tasa de 0 es un dato: no cobra intereses y no necesita el capital.
    const free = await send({ ...LOAN, rate: { type: 'monthly', value: 0 } });
    assert.deepEqual(free.body.rate, { type: 'monthly', value: 0 });
  });
});

test('la tasa mayor que 0 siempre va con su capital, también al editar por partes (B20-17)', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const send = (body, id = '') => api(`/debts${id && `/${id}`}`, { method: id ? 'PUT' : 'POST', token: me.token, body });
    const rate = { type: 'monthly', value: 0.02 };
    assert.deepEqual(fieldsOf(await send({ ...LOAN, rate })), ['principal']);

    const { id } = (await send(LOAN)).body;
    assert.deepEqual(fieldsOf(await send({ rate }, id)), ['principal']);
    assert.equal((await api('/debts', { token: me.token })).body.items[0].rate, null, 'el rechazo no guarda nada');
    assert.equal((await send({ principal: 900000 }, id)).status, 200);
    assert.equal((await send({ rate }, id)).status, 200, 'el capital ya estaba guardado');
    assert.deepEqual(fieldsOf(await send({ principal: null }, id)), ['principal'], 'no se puede quitar solo el capital');
    const cleared = await send({ rate: null, principal: null }, id);
    assert.equal(cleared.status, 200);
    assert.deepEqual([cleared.body.rate, cleared.body.principal, cleared.body.principalUpdatedAt], [null, null, null]);
    assert.equal((await send({ minimumPayment: { amount: 50000, frequency: 'weekly' } }, id)).body.minimumPayment.frequency, 'weekly');
    assert.equal((await send({ minimumPayment: null }, id)).body.minimumPayment, null);
  });
});

test('solo escribir el capital cambia su fecha; ni editar, ni abonar, ni el calendario (B20-17)', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const post = (path, body) => api(path, { method: 'POST', token: me.token, body });
    const put = (id, body) => api(`/debts/${id}`, { method: 'PUT', token: me.token, body });
    const { body: debt } = await post('/debts', {
      ...LOAN, installments: 12, frequency: 'monthly', dueDate: '2027-02-10', rate: { type: 'monthly', value: 0.03 }, principal: 1000000,
    });
    const { rows: aged } = await pool.query(
      `UPDATE cuentas_personales SET saldo_capital_actualizado = now() - interval '40 days' WHERE id = $1
       RETURNING saldo_capital_actualizado AS at`, [debt.id]);
    const before = aged[0].at.toISOString();

    assert.equal((await put(debt.id, { person: 'Otro banco', rate: { type: 'ea', value: 0.3 } })).body.principalUpdatedAt, before);
    const paid = await post(`/debts/${debt.id}/payments`, { amount: 100000 });
    assert.equal(paid.status, 201);
    assert.equal(paid.body.debt.principal, 1000000, 'el abono no le resta al capital');
    assert.equal(paid.body.debt.principalUpdatedAt, before);
    assert.equal(paid.body.debt.dueDate, '2027-03-10');

    // Mandar el mismo valor es confirmarlo hoy (quien solo paga intereses no baja el capital).
    const { body: same } = await put(debt.id, { principal: 1000000 });
    assert.ok(new Date(same.principalUpdatedAt) > new Date(before));
    assert.deepEqual([same.amount, same.paid, same.pending, same.dueDate, same.installments], [1200000, 100000, 1100000, '2027-03-10', 12]);
  });
});

test('valida la tasa, la cuota y el capital (B20-17)', () => {
  const problems = (extra) => {
    try {
      parseNewDebt({ ...LOAN, ...extra });
      return [];
    } catch (err) {
      assert.equal(err.statusCode, 422);
      return err.details.map((d) => d.field);
    }
  };
  const rate = (type, value) => problems({ rate: { type, value }, principal: 100 });
  for (const [type, max] of [['ea', 100], ['monthly', 1]]) {
    assert.deepEqual(rate(type, max), []);
    assert.deepEqual(rate(type, max + 0.000001), ['rate.value'], `${type}: tope`);
    for (const bad of [-0.01, 0.1234567, '0.2', null, undefined, NaN, Infinity]) assert.deepEqual(rate(type, bad), ['rate.value'], String(bad));
    assert.deepEqual(rate(type, 0.000001), []);
  }
  for (const type of ['unknown', 'mensual', undefined, ['ea'], 'constructor']) assert.deepEqual(rate(type, 0.02), ['rate.type']);
  for (const bad of ['ea', 0.02, [], true]) assert.deepEqual(problems({ rate: bad }), ['rate.type']);

  assert.deepEqual(problems({ minimumPayment: { amount: 50000 } }), ['minimumPayment.frequency']);
  assert.deepEqual(problems({ minimumPayment: { frequency: 'monthly' } }), ['minimumPayment.amount']);
  assert.deepEqual(problems({ minimumPayment: { amount: 0.004, frequency: 'monthly' } }), ['minimumPayment.amount']);
  assert.deepEqual(problems({ minimumPayment: 50000 }), ['minimumPayment.amount', 'minimumPayment.frequency']);
  assert.deepEqual(problems({ minimumPayment: { amount: 50000, frequency: 'yearly' } }), ['minimumPayment.frequency']);

  for (const bad of [0, -1, '100', 10_000_000_000, false]) assert.deepEqual(problems({ principal: bad }), ['principal'], String(bad));
  assert.deepEqual(problems({ rate: { type: 'ea', value: 0.2 }, principal: 0 }), ['principal'], 'un solo aviso por campo');
});

test('el parche 047 no deja datos a medias en la base (B20-17)', options, async () => {
  const me = await newUser();
  const insert = (columns, values) =>
    pool.query(`INSERT INTO cuentas_personales (usuario_id, tipo, persona, monto, ${columns}) VALUES ($1, 'por_pagar', 'X', 100, ${values})`, [me.id]);
  for (const [columns, values] of [
    ['tasa_tipo', "'ea'"], ['tasa_valor', '0.2'], ['tasa_tipo, tasa_valor', "'unknown', 0.2"],
    ['tasa_tipo, tasa_valor', "'mensual', 1.1"], ['tasa_tipo, tasa_valor', "'ea', -0.1"],
    ['cuota_minima', '10'], ['cuota_minima_frecuencia', "'mensual'"], ['cuota_minima, cuota_minima_frecuencia', "0, 'mensual'"],
    ['cuota_minima, cuota_minima_frecuencia', "10, 'anual'"], ['saldo_capital', '10'], ['saldo_capital_actualizado', 'now()'],
    ['saldo_capital, saldo_capital_actualizado', '0, now()'],
  ]) {
    await assert.rejects(insert(columns, values), { code: '23514' }, `${columns} = ${values}`);
  }
  await insert('tasa_tipo, tasa_valor, cuota_minima, cuota_minima_frecuencia, saldo_capital, saldo_capital_actualizado', "'ea', 100, 10, 'semanal', 5, now()");
});
