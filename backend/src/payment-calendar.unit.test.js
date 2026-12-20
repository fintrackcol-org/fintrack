import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RISK_DAYS, buildPaymentCalendar, riskOf } from './services/payment-calendar.service.js';

// Calendario de pagos (FT-0025). Hoy es martes 3 de noviembre de 2026.
const TODAY = '2026-11-03';

const commitment = (name, amount, dayOfMonth) => ({
  id: name.toLowerCase(),
  name,
  amount,
  dayOfMonth,
});

/** Quien cobra los 15 y 30, tiene $1.000.000 hoy y gasta $20.000 en un día normal. */
const base = {
  month: '2026-11',
  today: TODAY,
  profile: { incomeType: 'fecha_fija', payDays: [15, 30] },
  commitments: [
    commitment('Internet', 89000, 5),
    commitment('Netflix', 33900, 9),
    commitment('Arriendo', 850000, 10),
    commitment('Gimnasio', 90000, 20),
  ],
  currentExpenses: [],
  monthExpenses: [],
  vacas: [],
  plan: { ready: true, money: 1000000, pace: 20000, nextPay: '2026-11-15' },
};

const byName = (calendar) => Object.fromEntries(calendar.events.map((e) => [e.name, e]));

test('resta cada pago en orden y dice cuánto queda después', () => {
  const events = byName(buildPaymentCalendar(base));
  assert.equal(events.Internet.balanceAfter, 911000);
  assert.equal(events.Netflix.balanceAfter, 877100);
  assert.equal(events.Arriendo.balanceAfter, 27100);
  assert.equal(events.Internet.risk, 'ok');
});

test(`marca en riesgo el pago que deja menos de ${RISK_DAYS} días de gasto normal`, () => {
  // Después del arriendo quedan $27.100 y una semana normal cuesta $140.000.
  assert.equal(byName(buildPaymentCalendar(base)).Arriendo.risk, 'riesgo');
});

test('marca en negativo el pago que no alcanza a cubrir', () => {
  const calendar = buildPaymentCalendar({ ...base, plan: { ...base.plan, money: 900000 } });
  const events = byName(calendar);
  assert.equal(events.Arriendo.balanceAfter, -72900);
  assert.equal(events.Arriendo.risk, 'negativo');
});

test('después del próximo día de pago no inventa un saldo: no sabe cuánto le pagan', () => {
  const calendar = buildPaymentCalendar(base);
  const { Gimnasio } = byName(calendar);
  assert.equal(Gimnasio.balanceAfter, null);
  assert.equal(Gimnasio.risk, null);
  assert.equal(calendar.projectedUntil, '2026-11-15');
});

test('los días de pago aparecen sin monto', () => {
  const paydays = buildPaymentCalendar(base).events.filter((e) => e.kind === 'ingreso');
  assert.deepEqual(
    paydays.map((e) => [e.date, e.amount]),
    [
      ['2026-11-15', null],
      ['2026-11-30', null],
    ],
  );
});

test('un compromiso ya pagado no se vuelve a restar', () => {
  const calendar = buildPaymentCalendar({
    ...base,
    currentExpenses: [{ description: 'Internet', amount: 89000, date: '2026-11-02' }], // R9: nombre exacto, monto completo
  });
  const events = byName(calendar);
  assert.equal(events.Internet.status, 'pagado');
  assert.equal(events.Internet.balanceAfter, null);
  assert.equal(events.Netflix.balanceAfter, 966100, 'parte de $1.000.000 sin restar internet');
  assert.equal(calendar.totals.paid, 89000);
});

test('lo atrasado se resta primero, como si se pagara hoy', () => {
  const calendar = buildPaymentCalendar({
    ...base,
    commitments: [commitment('Celular', 50000, 1), ...base.commitments],
  });
  const events = byName(calendar);
  assert.equal(events.Celular.status, 'atrasado');
  assert.equal(events.Celular.balanceAfter, 950000);
  assert.equal(events.Internet.balanceAfter, 861000);
});

test('el aporte que falta a una vaca cuenta en su fecha límite', () => {
  const calendar = buildPaymentCalendar({
    ...base,
    vacas: [
      { id: 'v1', name: 'Viaje a Cartagena', deadline: '2026-11-12', myRemaining: 100000 },
      { id: 'v2', name: 'Regalo de Ana', deadline: '2026-11-08', myRemaining: 0 },
    ],
  });
  const events = byName(calendar);
  assert.equal(events['Viaje a Cartagena'].kind, 'vaca');
  assert.equal(events['Viaje a Cartagena'].balanceAfter, 27100 - 100000);
  assert.equal(events['Viaje a Cartagena'].risk, 'negativo');
  assert.equal(events['Regalo de Ana'].status, 'pagado', 'ya aportó todo');
});

test('sin Mi plata configurada muestra los pagos pero no calcula saldos', () => {
  const calendar = buildPaymentCalendar({ ...base, plan: { ready: false } });
  assert.equal(calendar.money, null);
  assert.ok(calendar.events.every((e) => e.balanceAfter === null));
  assert.equal(calendar.totals.pending, 89000 + 33900 + 850000 + 90000);
});

test('sin fecha fija proyecta hasta el fin del mes siguiente', () => {
  const variable = {
    ...base,
    profile: { incomeType: 'sin_fecha', payDays: [] },
    plan: { ready: true, money: 2000000, pace: null },
  };
  const november = buildPaymentCalendar(variable);
  assert.equal(november.projectedUntil, '2027-01-01');
  assert.equal(byName(november).Gimnasio.balanceAfter, 2000000 - 1062900);

  const december = byName(buildPaymentCalendar({ ...variable, month: '2026-12' }));
  // Diciembre empieza con lo que queda después de todo noviembre.
  assert.equal(december.Internet.balanceAfter, 2000000 - 1062900 - 89000);
  assert.equal(december.Internet.status, 'pendiente');
});

test('en un mes pasado solo dice si hubo un gasto con su nombre', () => {
  const october = byName(
    buildPaymentCalendar({
      ...base,
      month: '2026-10',
      monthExpenses: [{ description: 'Arriendo', amount: 850000, date: '2026-10-05' }],
    }),
  );
  assert.equal(october.Arriendo.status, 'pagado');
  assert.equal(october.Internet.status, 'sin_registro');
  assert.equal(october.Internet.balanceAfter, null);
});

test('sin historial de gasto solo se avisa el negativo', () => {
  assert.equal(riskOf(1000, null), 'ok');
  assert.equal(riskOf(-1, null), 'negativo');
  assert.equal(riskOf(139999, 20000), 'riesgo');
  assert.equal(riskOf(140000, 20000), 'ok');
});

// Forma que arma getCalendar desde cards.service: nextPaymentDate es siempre el primer pago sin hacer.
const CARD = {
  id: 'c1',
  name: 'Amex 1234',
  nextPaymentDate: '2026-11-20',
  amount: 400000,
  paidDueDate: null,
  paidAmount: 0,
};
const findCard = (cards, m = '2026-11') =>
  buildPaymentCalendar({ ...base, month: m, cards }).events.filter((e) => e.kind === 'card');

test('la tarjeta aparece con su próximo pago: pendiente o atrasada', () => {
  const [e] = findCard([CARD]);
  assert.deepEqual([e.date, e.amount, e.status, e.name], ['2026-11-20', 400000, 'pendiente', 'Amex 1234']);
  assert.equal(findCard([{ ...CARD, nextPaymentDate: '2026-11-01' }])[0].status, 'atrasado');
  assert.deepEqual(findCard([CARD], '2026-12'), []);
});

test('una tarjeta pagada sale "pagado" en la fecha del ciclo pagado con lo que se pagó', () => {
  // Pagó el ciclo del 20 nov: el próximo pago ya es el 20 dic.
  const paid = { ...CARD, nextPaymentDate: '2026-12-20', amount: 16000, paidDueDate: '2026-11-20', paidAmount: 616000 };
  const cal = buildPaymentCalendar({ ...base, cards: [paid] });
  const [e] = cal.events.filter((x) => x.kind === 'card');
  assert.deepEqual([e.date, e.status, e.amount], ['2026-11-20', 'pagado', 616000]);
  assert.equal(cal.totals.paid, 616000);
  const [dec] = findCard([paid], '2026-12');
  assert.deepEqual([dec.date, dec.status, dec.amount], ['2026-12-20', 'pendiente', 16000]);
});

test('una tarjeta sin deuda no sale como pendiente de $0', () => {
  const zero = { ...CARD, amount: 0 };
  assert.deepEqual(findCard([zero]), []);
  assert.equal(buildPaymentCalendar({ ...base, cards: [zero] }).totals.pending, 1062900);
});

test('el corte y la fecha límite de la tarjeta salen aparte, sin monto ni cambiar los totales', () => {
  const dates = (card) =>
    buildPaymentCalendar({ ...base, cards: [card] }).cardDates.map((d) => [d.kind, d.date, d.amount]);
  // Con deuda: el pago ya marca la fecha límite, solo se agrega el corte.
  assert.deepEqual(dates({ ...CARD, cutoffDay: 5, paymentDay: 20 }), [['corte', '2026-11-05', null]]);
  // Sin deuda: no hay pago, así que sale la fecha límite.
  assert.deepEqual(dates({ ...CARD, amount: 0, cutoffDay: 5, paymentDay: 20 }), [
    ['corte', '2026-11-05', null],
    ['limite', '2026-11-20', null],
  ]);
  // Sin día de corte, no se inventa uno.
  assert.deepEqual(dates({ ...CARD, amount: 0, cutoffDay: null, paymentDay: 31 }), [['limite', '2026-11-30', null]]);
  const cal = buildPaymentCalendar({ ...base, cards: [{ ...CARD, amount: 0, cutoffDay: 5, paymentDay: 20 }] });
  assert.equal(cal.events.some((e) => e.kind === 'corte' || e.kind === 'limite'), false);
  assert.equal(cal.totals.pending, 1062900);
});

test('el pago de tarjeta pendiente se descuenta antes de los pagos que vienen después', () => {
  const card = { ...CARD, nextPaymentDate: '2026-11-07' };
  const events = byName(buildPaymentCalendar({ ...base, cards: [card] }));
  assert.equal(events['Amex 1234'].balanceAfter, 511000); // 1.000.000 - 89.000 (Internet, día 5) - 400.000
  assert.equal(events['Amex 1234'].risk, 'ok');
  assert.equal(events.Netflix.balanceAfter, 477100);
  const paid = { ...card, nextPaymentDate: '2026-12-07', paidDueDate: '2026-11-07', paidAmount: 400000 };
  assert.equal(byName(buildPaymentCalendar({ ...base, cards: [paid] })).Netflix.balanceAfter, 877100);
});

test('las cuentas personales con fecha salen en el calendario (FT-0069)', () => {
  const debt = (id, kind, person, amount, dueDate, settledAt = null) => ({ id, kind, person, amount, dueDate, settledAt });
  const calendar = buildPaymentCalendar({
    ...base,
    commitments: [commitment('Internet', 89000, 5)],
    debts: [
      debt('d1', 'payable', 'Ana', 300000, '2026-11-08'),
      debt('d2', 'receivable', 'Juan', 500000, '2026-11-04'),
      debt('d3', 'payable', 'Vieja', 10000, '2026-11-01'),
      debt('d4', 'payable', 'Saldada', 99999, '2026-11-09', new Date()),
      debt('d5', 'payable', 'Sin fecha', 99999, null),
      debt('d6', 'payable', 'Diciembre', 50000, '2026-12-02'),
    ],
  });
  const events = byName(calendar);
  assert.deepEqual(Object.keys(events).sort(), ['Ana', 'Día de pago', 'Internet', 'Juan', 'Vieja']);

  // Lo atrasado se resta hoy: 1.000.000 − 10.000; luego Internet y después lo que le debe a Ana.
  assert.deepEqual([events.Vieja.kind, events.Vieja.status, events.Vieja.balanceAfter], ['cuenta', 'atrasado', 990000]);
  assert.equal(events.Internet.balanceAfter, 901000);
  assert.deepEqual([events.Ana.kind, events.Ana.balanceAfter, events.Ana.risk], ['cuenta', 601000, 'ok']);

  // Lo que le deben se muestra, pero no suma al saldo ni a "por pagar".
  assert.deepEqual([events.Juan.kind, events.Juan.balanceAfter, events.Juan.risk], ['cobro', null, null]);
  assert.equal(calendar.totals.pending, 10000 + 89000 + 300000);
});

test('con cuotas y abonos sale cada cuota con lo que le falta, no el total (FT-0064)', () => {
  const debts = [
    // 300.000 en 3 cuotas mensuales desde el 8 de noviembre, con 50.000 abonados.
    { id: 'd1', kind: 'payable', person: 'Ana', amount: 300000, dueDate: '2026-11-08', settledAt: null, paid: 50000, installments: 3, frequency: 'monthly', firstDueDate: '2026-11-08' },
    // A fecha fija, con un abono: lo que falta.
    { id: 'd2', kind: 'receivable', person: 'Juan', amount: 200000, dueDate: '2026-11-12', settledAt: null, paid: 150000 },
  ];
  const november = buildPaymentCalendar({ ...base, commitments: [], debts });
  const events = byName(november);
  assert.deepEqual([events.Ana.date, events.Ana.amount, events.Ana.balanceAfter], ['2026-11-08', 50000, 950000]);
  assert.deepEqual([events.Juan.kind, events.Juan.amount], ['cobro', 50000]);
  assert.equal(november.totals.pending, 50000);

  const december = buildPaymentCalendar({ ...base, month: '2026-12', commitments: [], debts });
  assert.deepEqual(
    december.events.filter((e) => e.kind === 'cuenta').map((e) => [e.date, e.amount]),
    [['2026-12-08', 100000]],
  );
});

test('un pago semanal sale cada semana del mes; con un gasto con su nombre, la primera queda pagada', () => {
  const gym = { id: 'gym', name: 'Gimnasio', amount: 30000, dayOfMonth: 30, frequency: 'weekly', startDate: '2026-10-30' };
  const calendar = buildPaymentCalendar({
    ...base,
    commitments: [gym],
    currentExpenses: [{ description: 'Gimnasio', amount: 30000, date: '2026-11-02' }],
  });
  const weeks = calendar.events.filter((e) => e.kind === 'compromiso').map((e) => [e.date, e.status]);
  assert.deepEqual(weeks, [
    ['2026-11-06', 'pagado'],
    ['2026-11-13', 'pendiente'],
    ['2026-11-20', 'pendiente'],
    ['2026-11-27', 'pendiente'],
  ]);
  // Hasta el pago del 15 solo resta la semana del 13 (la del 6 ya está pagada).
  assert.equal(calendar.events.find((e) => e.date === '2026-11-13').balanceAfter, 970000);
  assert.equal(calendar.events.find((e) => e.date === '2026-11-20').balanceAfter, null);
});

test('meses pasados: con un pago de dos, el segundo cobro del mes queda sin registro', () => {
  const quincena = { id: 'q', name: 'Ahorro', amount: 50000, dayOfMonth: 15, secondDay: 30, frequency: 'twice_monthly' };
  const calendar = buildPaymentCalendar({
    ...base,
    month: '2026-10',
    commitments: [quincena],
    monthExpenses: [{ description: 'Ahorro', amount: 50000, date: '2026-10-15' }],
  });
  assert.deepEqual(
    calendar.events.filter((e) => e.kind === 'compromiso').map((e) => [e.date, e.status]),
    [
      ['2026-10-15', 'pagado'],
      ['2026-10-30', 'sin_registro'],
    ],
  );
});
