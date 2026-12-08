import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from './app.js';
import { pool } from './config/db.js';
import { commitmentOccurrences, pendingCommitments } from './services/money-plan.service.js';
import { subscriptionsSummary } from './services/money-profile.service.js';
import { commitmentReminderPayload, dueCommitments } from './services/reminder-scheduler.service.js';
import { parseCommitment } from './validators/money-profile.validator.js';
import { createVerifiedSession } from './verified-session.helper.js';

// Suscripciones dentro de los compromisos de Mi plata (FT-0067).

test('validación: pago fijo por defecto; anual exige el mes; "Avisarme" opcional', () => {
  assert.deepEqual(parseCommitment({ name: 'Arriendo', amount: 900000, dayOfMonth: 15 }), {
    name: 'Arriendo',
    amount: 900000,
    dayOfMonth: 15,
    kind: 'fixed',
    frequency: 'monthly',
    month: null,
    startDate: null,
    secondDay: null,
  });
  const yearly = parseCommitment({
    name: 'Spotify anual',
    amount: 180000,
    dayOfMonth: 3,
    kind: 'subscription',
    frequency: 'yearly',
    month: 2,
    reminder: { daysBefore: [3, 1], channel: 'push' },
  });
  assert.equal(yearly.month, 2);
  assert.deepEqual(yearly.reminder, { daysBefore: [1, 3], time: null, channel: 'push' });
  assert.throws(
    () => parseCommitment({ name: 'X', amount: 1, dayOfMonth: 1, frequency: 'yearly' }),
    (err) => err.details.some((d) => d.field === 'month'),
  );
  assert.throws(() => parseCommitment({ name: 'X', amount: 1, dayOfMonth: 1, kind: 'gasto' }));
  assert.equal(parseCommitment({ name: 'X', amount: 1, dayOfMonth: 1, reminder: null }).reminder, null);
});

test('los anuales solo cuentan en su mes; el resumen de suscripciones suma la doceava parte', () => {
  const anual = { frequency: 'yearly', month: 2, dayOfMonth: 1 };
  assert.deepEqual(commitmentOccurrences(anual, '2027-02-01', '2027-02-28'), ['2027-02-01']);
  assert.deepEqual(commitmentOccurrences(anual, '2026-11-01', '2026-11-30'), []);
  assert.deepEqual(commitmentOccurrences({ frequency: 'monthly', dayOfMonth: 1 }, '2026-11-01', '2026-11-30'), ['2026-11-01']);

  const commitments = [
    { id: 'a', name: 'Netflix', amount: 38900, dayOfMonth: 20, frequency: 'monthly' },
    { id: 'b', name: 'Dominio', amount: 120000, dayOfMonth: 25, frequency: 'yearly', month: 11 },
    { id: 'c', name: 'Seguro', amount: 600000, dayOfMonth: 5, frequency: 'yearly', month: 3 },
  ];
  const pending = pendingCommitments({ commitments, expenses: [], today: '2026-11-12' });
  assert.deepEqual(pending.map((p) => p.name), ['Netflix', 'Dominio'], 'el seguro de marzo no sale en noviembre');

  assert.deepEqual(
    subscriptionsSummary([
      { kind: 'subscription', frequency: 'monthly', amount: 38900 },
      { kind: 'subscription', frequency: 'yearly', amount: 120000 },
      { kind: 'fixed', frequency: 'monthly', amount: 900000 },
    ]),
    { count: 2, monthly: 48900 },
  );
});

test('avisos: salen con la anticipación elegida y solo cuando hay cobro', () => {
  const now = new Date('2026-11-17T15:00:00Z'); // 10 a. m. en Bogotá, 17 de noviembre
  const base = { id: 'n1', userId: 'u1', timezone: 'America/Bogota', name: 'Netflix', amount: 38900, kind: 'subscription' };
  const items = dueCommitments(
    [
      { ...base, dayOfMonth: 20, frequency: 'monthly', month: null, daysBefore: [3, 1] },
      { ...base, id: 'n2', dayOfMonth: 18, frequency: 'yearly', month: 3, daysBefore: [1] },
      { ...base, id: 'n3', dayOfMonth: 31, frequency: 'monthly', month: null, daysBefore: [13] },
    ],
    now,
  );
  assert.deepEqual(
    items.map((i) => [i.id, i.dueDate, i.daysBefore]),
    [
      ['n1', '2026-11-20', 3],
      ['n3', '2026-11-30', 13],
    ],
    'el día 31 cae el 30 en noviembre; el anual de marzo no avisa en noviembre',
  );
  assert.equal(
    commitmentReminderPayload({ name: 'Netflix', amount: 38900, kind: 'subscription', daysBefore: 3 }).body,
    'En 3 días se cobra Netflix: $\u00a038.900.',
  );
  assert.equal(
    commitmentReminderPayload({ name: 'Arriendo', amount: 900000, kind: 'fixed', daysBefore: 0 }).body,
    'Hoy vence Arriendo: $\u00a0900.000.',
  );
});

test('validación de las frecuencias nuevas: fechas reales y campos que solo van con la suya', () => {
  const weekly = parseCommitment({ name: 'Gym', amount: 30000, frequency: 'weekly', startDate: '2026-12-04' });
  assert.equal(weekly.dayOfMonth, 4, 'el día sale de startDate');
  assert.equal(weekly.startDate, '2026-12-04');
  assert.equal(parseCommitment({ name: 'X', amount: 1, dayOfMonth: 9, frequency: 'once', startDate: '2028-02-29' }).dayOfMonth, 29);
  const twice = parseCommitment({ name: 'Q', amount: 1, dayOfMonth: 15, secondDay: 30, frequency: 'twice_monthly' });
  assert.deepEqual([twice.secondDay, twice.startDate, twice.month], [30, null, null]);
  // startDate con una frecuencia que no la usa: se valida pero no se guarda.
  assert.equal(parseCommitment({ name: 'X', amount: 1, dayOfMonth: 1, startDate: '2026-12-01' }).startDate, null);

  const fails = (body, field) =>
    assert.throws(() => parseCommitment({ name: 'X', amount: 1, ...body }), (err) => err.details.some((d) => d.field === field), field);
  fails({ frequency: 'weekly' }, 'startDate');
  fails({ frequency: 'biweekly', startDate: '2027-02-29' }, 'startDate'); // 2027 no es bisiesto
  fails({ frequency: 'once', startDate: '2026-13-01' }, 'startDate');
  fails({ frequency: 'weekly', startDate: '04/12/2026' }, 'startDate');
  fails({ frequency: 'once', startDate: '0000-01-01' }, 'startDate'); // PostgreSQL no tiene año 0: sería un 500
  fails({ dayOfMonth: 15, frequency: 'twice_monthly' }, 'secondDay');
  fails({ dayOfMonth: 15, secondDay: 15, frequency: 'twice_monthly' }, 'secondDay');
  fails({ dayOfMonth: 15, secondDay: 32, frequency: 'twice_monthly' }, 'secondDay');
  fails({ dayOfMonth: 15, secondDay: 30 }, 'secondDay');
  fails({ dayOfMonth: 15, month: 3 }, 'month');
  fails({ frequency: 'weekly', startDate: '2026-12-04', month: 3 }, 'month');
  fails({ frequency: 'daily', dayOfMonth: 1 }, 'frequency');
  fails({ frequency: 'twice_monthly', secondDay: 30 }, 'dayOfMonth');
});

test('avisos de las frecuencias nuevas y título: «Pago del mes» solo si es mensual', () => {
  const now = new Date('2027-02-25T15:00:00Z'); // 25 de febrero de 2027 en Bogotá
  const base = { userId: 'u1', timezone: 'America/Bogota', name: 'X', amount: 1, kind: 'fixed', month: null };
  const items = dueCommitments(
    [
      { ...base, id: 'semanal', frequency: 'weekly', startDate: '2027-02-05', dayOfMonth: 5, daysBefore: [0, 1] },
      { ...base, id: 'quince', frequency: 'biweekly', startDate: '2027-02-13', dayOfMonth: 13, daysBefore: [3] },
      { ...base, id: 'dos', frequency: 'twice_monthly', dayOfMonth: 15, secondDay: 30, daysBefore: [3] },
      { ...base, id: 'unico', frequency: 'once', startDate: '2027-03-01', dayOfMonth: 1, daysBefore: [4] },
      { ...base, id: 'unico-pasado', frequency: 'once', startDate: '2027-02-24', dayOfMonth: 24, daysBefore: [0, 1] },
    ],
    now,
  );
  assert.deepEqual(
    items.map((i) => [i.id, i.dueDate, i.daysBefore]),
    [
      ['semanal', '2027-02-26', 1],
      ['quince', '2027-02-28', 3],
      ['dos', '2027-02-28', 3],
      ['unico', '2027-03-01', 4],
    ],
    'el 30 de la quincena cae el 28 de febrero; el único que ya pasó no avisa',
  );
  assert.equal(commitmentReminderPayload({ name: 'Arriendo', amount: 1, kind: 'fixed', frequency: 'monthly' }).title, 'Pago del mes');
  assert.equal(commitmentReminderPayload({ name: 'Arriendo', amount: 1, kind: 'fixed' }).title, 'Pago del mes');
  for (const frequency of ['weekly', 'biweekly', 'twice_monthly', 'yearly', 'once']) {
    assert.equal(commitmentReminderPayload({ name: 'Gym', amount: 1, kind: 'fixed', frequency }).title, 'Pago fijo', frequency);
  }
  assert.equal(commitmentReminderPayload({ name: 'Netflix', amount: 1, kind: 'subscription', frequency: 'weekly' }).title, 'Suscripción');
});

test('el resumen de suscripciones normaliza cada frecuencia al mes', () => {
  assert.deepEqual(
    subscriptionsSummary([
      { kind: 'subscription', frequency: 'weekly', amount: 12000 },
      { kind: 'subscription', frequency: 'twice_monthly', amount: 10000 },
      { kind: 'subscription', frequency: 'once', amount: 99000 },
    ]),
    { count: 3, monthly: 72000 },
  );
});

/* ---------- Con la base real ---------- */

const { rows } = await pool.query(
  "SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'compromisos' AND column_name = 'frecuencia'",
);
const options = { skip: rows[0].n === 0 && 'Esquema no aplicado: falta compromisos.frecuencia (parche 030)' };
const TEST_DOMAIN = '@suscripciones-test.fintrack.test';

after(async () => {
  if (!options.skip) await pool.query('DELETE FROM usuarios WHERE email LIKE $1', [`%${TEST_DOMAIN}`]);
  await pool.end();
});

async function withApi(fn) {
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = async (url, { method = 'GET', token, body } = {}) => {
    const res = await fetch(`${base}${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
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

test('crear suscripciones con "Avisarme", verlas en Mi plata y en el calendario', options, async () => {
  await withApi(async (api) => {
    const session = await createVerifiedSession({ email: `u-${randomUUID()}${TEST_DOMAIN}`, password: 'clave-segura-1' });
    const token = session.accessToken;
    await api('/money-profile', { method: 'PUT', token, body: { incomeType: 'sin_fecha', balance: 1000000 } });

    const netflix = await api('/money-profile/commitments', {
      method: 'POST',
      token,
      body: {
        name: 'Netflix',
        amount: 38900,
        dayOfMonth: 20,
        kind: 'subscription',
        reminder: { daysBefore: [1], time: '08:00', channel: 'push' },
      },
    });
    assert.equal(netflix.status, 201);
    assert.equal(netflix.body.kind, 'subscription');
    assert.deepEqual(netflix.body.reminder, { daysBefore: [1], time: '08:00', channel: 'push' });

    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    const otherMonth = ((Number(today.slice(5, 7)) + 5) % 12) + 1; // un mes distinto al actual
    const yearly = await api('/money-profile/commitments', {
      method: 'POST',
      token,
      body: { name: 'Antivirus', amount: 120000, dayOfMonth: 5, kind: 'subscription', frequency: 'yearly', month: otherMonth },
    });
    assert.equal(yearly.status, 201);
    assert.equal(yearly.body.reminder, null, 'sin "Avisarme" no avisa');
    assert.equal(
      (await api('/money-profile/commitments', { method: 'POST', token, body: { name: 'Mal', amount: 1, dayOfMonth: 1, frequency: 'yearly' } })).status,
      422,
    );

    const profile = await api('/money-profile', { token });
    assert.deepEqual(profile.body.subscriptions, { count: 2, monthly: 48900 });
    assert.equal(profile.body.commitments.find((c) => c.name === 'Netflix').reminder.time, '08:00');

    // El calendario del mes actual trae Netflix marcada como suscripción y no el anual de otro mes.
    const calendar = await api('/money-profile/calendar', { token });
    const names = calendar.body.events.filter((e) => e.kind === 'compromiso').map((e) => [e.name, e.subscription]);
    assert.deepEqual(names, [['Netflix', true]]);

    // Quitar el aviso y borrar el compromiso limpia su configuración.
    const off = await api(`/money-profile/commitments/${netflix.body.id}`, {
      method: 'PUT',
      token,
      body: { name: 'Netflix', amount: 38900, dayOfMonth: 20, kind: 'subscription', reminder: null },
    });
    assert.equal(off.body.reminder, null);
    assert.equal((await api(`/money-profile/commitments/${yearly.body.id}`, { method: 'DELETE', token })).status, 204);
  });
});

test('los pagos fijos de cada frecuencia se guardan, se leen y se editan por la API', options, async () => {
  await withApi(async (api) => {
    const session = await createVerifiedSession({ email: `u-${randomUUID()}${TEST_DOMAIN}`, password: 'clave-segura-1' });
    const token = session.accessToken;
    const post = (body) => api('/money-profile/commitments', { method: 'POST', token, body });

    const gym = await post({ name: 'Gimnasio', amount: 30000, frequency: 'weekly', startDate: '2026-12-04' });
    assert.equal(gym.status, 201);
    assert.deepEqual(
      [gym.body.frequency, gym.body.dayOfMonth, gym.body.startDate, gym.body.secondDay, gym.body.month],
      ['weekly', 4, '2026-12-04', null, null],
    );
    const quincena = await post({ name: 'Ahorro', amount: 50000, dayOfMonth: 15, secondDay: 30, frequency: 'twice_monthly' });
    assert.deepEqual([quincena.body.frequency, quincena.body.secondDay, quincena.body.startDate], ['twice_monthly', 30, null]);
    const cada15 = await post({ name: 'Cuota moto', amount: 100000, frequency: 'biweekly', startDate: '2028-02-29' });
    assert.deepEqual([cada15.body.frequency, cada15.body.dayOfMonth], ['biweekly', 29]);
    const unico = await post({ name: 'SOAT', amount: 500000, frequency: 'once', startDate: '2027-01-15', kind: 'subscription' });
    assert.equal(unico.body.frequency, 'once');
    assert.equal((await post({ name: 'Mal', amount: 1, dayOfMonth: 15, secondDay: 15, frequency: 'twice_monthly' })).status, 422);
    assert.equal((await post({ name: 'Mal', amount: 1, frequency: 'weekly' })).status, 422);

    const put = (id, body) => api(`/money-profile/commitments/${id}`, { method: 'PUT', token, body });
    // La app vieja edita con el cuerpo de siempre (lee todo como mensual): se conservan la frecuencia y las fechas.
    const oldApp = await put(gym.body.id, { name: 'Gimnasio', amount: 35000, dayOfMonth: 4, kind: 'fixed', frequency: 'monthly', month: null });
    assert.deepEqual(
      [oldApp.status, oldApp.body.frequency, oldApp.body.startDate, oldApp.body.dayOfMonth, oldApp.body.amount],
      [200, 'weekly', '2026-12-04', 4, 35000],
    );
    const oldTwice = await put(quincena.body.id, { name: 'Ahorro', amount: 60000, dayOfMonth: 10, kind: 'fixed', frequency: 'monthly', month: null });
    assert.deepEqual([oldTwice.body.frequency, oldTwice.body.dayOfMonth, oldTwice.body.secondDay], ['twice_monthly', 10, 30]);
    // La web reenvía la frecuencia guardada, también sin fechas.
    const web = await put(cada15.body.id, { name: 'Cuota moto', amount: 110000, dayOfMonth: 29, kind: 'fixed', frequency: 'biweekly', month: null });
    assert.deepEqual([web.status, web.body.frequency, web.body.startDate], [200, 'biweekly', '2028-02-29']);
    // Un cliente nuevo manda las claves: pasar de semanal a mensual borra la fecha de inicio.
    const edited = await put(gym.body.id, { name: 'Gimnasio', amount: 90000, dayOfMonth: 5, startDate: null, secondDay: null });
    assert.deepEqual([edited.status, edited.body.frequency, edited.body.startDate, edited.body.dayOfMonth], [200, 'monthly', null, 5]);

    const profile = await api('/money-profile', { token });
    const byName = Object.fromEntries(profile.body.commitments.map((c) => [c.name, c]));
    assert.equal(byName['Cuota moto'].startDate, '2028-02-29');
    assert.equal(byName.Ahorro.secondDay, 30);
    assert.deepEqual(profile.body.subscriptions, { count: 1, monthly: 0 }, 'un pago único no pesa al mes');
  });
});
