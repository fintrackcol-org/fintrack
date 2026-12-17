import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withRegion } from './i18n/index.js';
import {
  cardReminderPayload,
  commitmentReminderPayload,
  createReminderScheduler,
  debtReminderPayload,
} from './services/reminder-scheduler.service.js';

/** Sin avisos de negocios (FT-0058): estas pruebas no los miran. */
const NO_BUSINESS_ALERTS = {
  listAccountAlerts: async () => [],
  listTaxDateAlerts: async () => [],
  listRecorders: async () => [],
  markAccountAlert: async () => {},
  markTaxDateAlert: async () => {},
};

const CARD = {
  id: 'c1',
  name: 'Amex Blue ••1234',
  used: 500000,
  nextPaymentDate: '2026-11-15',
  daysToPayment: 3,
  paidThisCycle: false,
  cycleStatus: 'partial',
  reserveAmount: 316000,
  reminderSentFor: null,
};

/** Arma un programador con una tarjeta y un usuario (09:00 en Bogotá = 14:00 UTC). */
function setup(card = {}) {
  const sent = [];
  const cards = [{ ...CARD, ...card }];
  const scheduler = createReminderScheduler({
    listDueDebts: async () => [],
    businessReminders: NO_BUSINESS_ALERTS,
    listLiquidityUsers: async () => [],
    listCommitments: async () => [],
    listCandidates: async () => [],
    listCardUsers: async () => [{ id: 'u1', timezone: 'America/Bogota', time: '09:00' }],
    listUserCards: async () => cards.map((c) => ({ ...c })),
    sendToUser: async (id, payload) => sent.push([id, payload]),
    markCardReminded: async (_id, _user, date) => {
      cards[0].reminderSentFor = date;
    },
    now: () => new Date('2026-11-12T14:00:00Z'),
    log: { info: () => {}, error: (m) => assert.fail(m) },
  });
  return { scheduler, sent };
}

test('una tarjeta a 3 días del pago envía un solo push aunque el tick corra dos veces', async () => {
  const { scheduler, sent } = setup();
  await scheduler.tick();
  await scheduler.tick();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], [
    'u1',
    {
      title: 'Pago de tarjeta',
      // B12-1 R17: sin monto.
      body: 'Tu Amex Blue ••1234 se paga el 15 nov. Revisa en Rinde cuánto te falta.',
      url: '/app/tarjetas/c1',
    },
  ]);
});

test('el aviso no lleva monto en ningún idioma', () => {
  const bodies = ['es', 'en', 'pt'].map((language) =>
    withRegion({ language }, () => cardReminderPayload(CARD).body),
  );
  assert.deepEqual(bodies.slice(1), [
    'Your Amex Blue ••1234 is due on 15 Nov. Check in Rinde how much you have left to pay.',
    'Seu Amex Blue ••1234 vence em 15 nov. Veja no Rinde quanto falta pagar.',
  ]);
  for (const body of bodies) assert.doesNotMatch(body, /\$|316/);
});

test('con la tarjeta pagada o a otra distancia no envía nada', async () => {
  for (const change of [{ paidThisCycle: true }, { daysToPayment: 4 }, { daysToPayment: 0 }]) {
    const { scheduler, sent } = setup(change);
    await scheduler.tick();
    assert.equal(sent.length, 0);
  }
});

test('si el día 3 no salió, el aviso sale a 2 o a 1 día del pago, una sola vez', async () => {
  for (const daysToPayment of [2, 1]) {
    const { scheduler, sent } = setup({ daysToPayment });
    await scheduler.tick();
    await scheduler.tick();
    assert.equal(sent.length, 1, `a ${daysToPayment} días`);
  }
  // Ya salió para esta fecha de pago (el día 3): no se repite.
  const { scheduler, sent } = setup({ daysToPayment: 2, reminderSentFor: CARD.nextPaymentDate });
  await scheduler.tick();
  assert.equal(sent.length, 0);
});

test('sin nada que apartar no envía el aviso', async () => {
  const { scheduler, sent } = setup({ used: 0, reserveAmount: 0 });
  await scheduler.tick();
  assert.equal(sent.length, 0);
});

test('fuera de la hora del usuario no envía nada', async () => {
  const { scheduler, sent } = setup();
  const late = createReminderScheduler({
    listDueDebts: async () => [],
    businessReminders: NO_BUSINESS_ALERTS,
    listLiquidityUsers: async () => [],
    listCommitments: async () => [],
    listCandidates: async () => [],
    listCardUsers: async () => [{ id: 'u1', timezone: 'America/Bogota', time: '20:00' }],
    listUserCards: async () => [CARD],
    sendToUser: async (id, p) => sent.push([id, p]),
    now: () => new Date('2026-11-12T14:00:00Z'),
    log: { info: () => {}, error: (m) => assert.fail(m) },
  });
  await late.tick();
  await scheduler.tick(); // control: sí envía a su hora
  assert.equal(sent.length, 1);
});

test('con cardReminders en false no hay usuarios que avisar', async () => {
  // El filtro vive en listCardReminderUsers (recordar_tarjetas); aquí se verifica que sin usuarios no se envía.
  const sent = [];
  const scheduler = createReminderScheduler({
    listDueDebts: async () => [],
    businessReminders: NO_BUSINESS_ALERTS,
    listLiquidityUsers: async () => [],
    listCommitments: async () => [],
    listCandidates: async () => [],
    listCardUsers: async () => [],
    sendToUser: async (id, p) => sent.push([id, p]),
    now: () => new Date('2026-11-12T14:00:00Z'),
  });
  await scheduler.tick();
  assert.equal(sent.length, 0);
});

test('una cuenta personal que vence mañana avisa una vez, a la hora del usuario', async () => {
  const sent = [];
  const marked = [];
  const due = [
    {
      id: 'd1',
      userId: 'u1',
      timezone: 'America/Bogota',
      time: '09:00',
      kind: 'receivable',
      person: 'Juan',
      amount: 50000,
      dueDate: '2026-11-13',
      daysBefore: 1,
      channel: 'push',
    },
    {
      id: 'd2',
      userId: 'u2',
      timezone: 'America/Bogota',
      time: '20:00',
      kind: 'payable',
      person: 'Ana',
      amount: 12500,
      dueDate: '2026-11-13',
      daysBefore: 1,
      channel: 'push',
    },
  ];
  const scheduler = createReminderScheduler({
    businessReminders: NO_BUSINESS_ALERTS,
    listLiquidityUsers: async () => [],
    listCommitments: async () => [],
    listCandidates: async () => [],
    listCardUsers: async () => [],
    listDueDebts: async () => due.filter((d) => !marked.includes(d.id)),
    markReminderSent: async ({ id }) => marked.push(id) > 0,
    sendToUser: async (id, payload) => sent.push([id, payload]),
    now: () => new Date('2026-11-12T14:00:00Z'), // 09:00 en Bogotá
    log: { info: () => {}, error: (m) => assert.fail(m) },
  });
  await scheduler.tick();
  await scheduler.tick();
  assert.deepEqual(sent, [
    ['u1', { title: 'Te deben', body: 'Mañana Juan te debe pagar.', url: '/app/cuentas' }],
  ]);
  assert.deepEqual(debtReminderPayload(due[1]), {
    title: 'Tienes que pagar',
    body: 'Mañana vence lo que le debes a Ana.',
    url: '/app/cuentas',
  });
});

test('el motor entrega por el canal elegido y no pierde el aviso si WhatsApp falla (FT-0063)', async () => {
  const pushed = [];
  const texted = [];
  const kept = [];
  const item = (id, channel, daysBefore) => ({
    id,
    userId: id,
    timezone: 'America/Bogota',
    time: '09:00',
    kind: 'payable',
    person: 'Ana',
    amount: 12500,
    dueDate: '2026-11-15',
    daysBefore,
    channel,
  });
  const scheduler = createReminderScheduler({
    businessReminders: NO_BUSINESS_ALERTS,
    listLiquidityUsers: async () => [],
    listCommitments: async () => [],
    listCandidates: async () => [],
    listCardUsers: async () => [],
    listDueDebts: async () => [
      item('solo-push', 'push', 3),
      item('ambos', 'both', 0),
      item('solo-whatsapp', 'whatsapp', 7),
      item('sin-bot', 'whatsapp', 1),
      item('otra-hora', 'push', 1),
    ].map((d) => (d.id === 'otra-hora' ? { ...d, time: '20:00' } : d)),
    markReminderSent: async () => true,
    sendToUser: async (id, payload) => pushed.push([id, payload.body]),
    // Quien no tiene el bot conectado recibe `false`.
    notifyWhatsapp: async (id, text) => id !== 'sin-bot' && texted.push([id, text]) > 0,
    // sendToUser (aquí `pushed`) ya guarda en la bandeja; esto es solo lo que salió por WhatsApp.
    inbox: { record: async (id, payload) => kept.push([id, payload.body]) },
    now: () => new Date('2026-11-12T14:00:00Z'), // 09:00 en Bogotá
    log: { info: () => {}, error: (m) => assert.fail(m) },
  });
  const { sent } = await scheduler.tick();
  assert.equal(sent, 4, 'la de las 20:00 no sale a las 09:00');
  assert.deepEqual(pushed, [
    ['solo-push', 'En 3 días vence lo que le debes a Ana.'],
    ['ambos', 'Hoy vence lo que le debes a Ana.'],
    ['sin-bot', 'Mañana vence lo que le debes a Ana.'],
  ]);
  assert.deepEqual(texted, [
    ['ambos', 'Tienes que pagar: Hoy vence lo que le debes a Ana.'],
    ['solo-whatsapp', 'Tienes que pagar: En 7 días vence lo que le debes a Ana.'],
  ]);
  // El que salió solo por WhatsApp también queda en la bandeja; el de 'both' no se guarda dos veces.
  assert.deepEqual(kept, [['solo-whatsapp', 'En 7 días vence lo que le debes a Ana.']]);
});

test('pagos fijos, suscripciones y cuentas avisan en el idioma del usuario; los pagos abren Pagos fijos', () => {
  const fixed = { name: 'Arriendo', amount: 900000, kind: 'fixed', daysBefore: 1 };
  assert.equal(commitmentReminderPayload(fixed).url, '/app/mi-plata/pagos');
  withRegion({ language: 'en' }, () => {
    assert.match(commitmentReminderPayload(fixed).body, /^Tomorrow Arriendo is due\.$/);
    const netflix = commitmentReminderPayload({ name: 'Netflix', amount: 38900, kind: 'subscription', daysBefore: 3 });
    assert.match(netflix.body, /^In 3 days Netflix charges you\.$/);
    assert.equal(netflix.url, '/app/mi-plata/pagos');
    const debt = { kind: 'payable', person: 'Ana', amount: 12500, dueDate: '2026-11-13', daysBefore: 0 };
    assert.match(debtReminderPayload(debt).body, /^Today you have to pay Ana\.$/);
  });
  withRegion({ language: 'pt' }, () => {
    assert.match(commitmentReminderPayload(fixed).body, /^Amanhã vence Arriendo\.$/);
  });
});

test('los avisos de cuentas, pagos fijos y suscripciones no llevan montos (política PUB-13 §9)', () => {
  const debt = { kind: 'payable', person: 'Ana', amount: 750000, dueDate: '2026-12-15', daysBefore: 1, paid: 300000, installments: 3, frequency: 'monthly', firstDueDate: '2026-11-15' };
  const receivable = { kind: 'receivable', person: 'Juan', amount: 50000, dueDate: '2026-11-13', daysBefore: 1, paid: 20000 };
  const bodies = [
    debtReminderPayload(debt).body,
    debtReminderPayload(receivable).body,
    commitmentReminderPayload({ name: 'Arriendo', amount: 900000, kind: 'fixed', daysBefore: 0 }).body,
    commitmentReminderPayload({ name: 'Netflix', amount: 38900, kind: 'subscription', daysBefore: 3 }).body,
  ];
  for (const body of bodies) assert.doesNotMatch(body, /\$|\d{2}/, body);
  assert.equal(bodies[0], 'Mañana vence lo que le debes a Ana.');
});
