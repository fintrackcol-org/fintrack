import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMoneyPlan,
  commitmentOccurrences,
  currentMoney,
  dailyRhythm,
  dateInMonth,
  monthlyAmount,
  nextPayDate,
  pendingCommitments,
  saveAdvice,
} from './services/money-plan.service.js';
import { addPeriods } from './services/debt-schedule.js';
import { buildPaymentCalendar } from './services/payment-calendar.service.js';

const TODAY = '2026-11-16';
const NO_CHANGES = { income: 0, expense: 0 };
const ARRIENDO = { id: 'a', name: 'Arriendo', amount: 350000, dayOfMonth: 30 };
const CELULAR = { id: 'c', name: 'Celular', amount: 45000, dayOfMonth: 20 };

const gasto = (amount, date, description = 'Almuerzo', category = 'alimentacion') => ({
  type: 'gasto',
  amount,
  date,
  description,
  category,
});
const ingreso = (amount, date) => ({ type: 'ingreso', amount, date, description: 'Pago', category: 'salario' });

/** Un gasto al día durante 30 días, hasta `TODAY`. */
const dailyExpenses = (amount) =>
  Array.from({ length: 30 }, (_, i) => {
    const date = new Date(Date.UTC(2026, 10, 16 - i)).toISOString().slice(0, 10);
    return gasto(amount, date);
  });

test('un 31 cae el último día en los meses cortos', () => {
  assert.equal(dateInMonth('2026-11', 31), '2026-11-30');
  assert.equal(dateInMonth('2027-02', 30), '2027-02-28');
  assert.equal(dateInMonth('2026-12', 31), '2026-12-31');
});

test('el próximo pago es el siguiente día de pago después de hoy', () => {
  assert.equal(nextPayDate([15, 30], '2026-11-02'), '2026-11-15');
  assert.equal(nextPayDate([15, 30], '2026-11-15'), '2026-11-30', 'hoy no cuenta');
  assert.equal(nextPayDate([1], '2026-11-30'), '2026-12-01');
  assert.equal(nextPayDate([31], '2026-11-30'), '2026-12-31', 'el día 31 de noviembre ya fue hoy');
});

test('sin fecha de corte, cuenta los compromisos del mes sin un gasto con su nombre', () => {
  const pending = pendingCommitments({
    commitments: [ARRIENDO, CELULAR],
    expenses: [gasto(350000, '2026-11-03', 'ARRIÉNDO')],
    today: TODAY,
  });
  assert.deepEqual(pending.map((p) => p.name), ['Celular']);
});

test('con fecha de corte, cuenta los atrasados y lo que vence antes del pago, no ese día', () => {
  const list = (until, commitments) =>
    pendingCommitments({ commitments, expenses: [], today: TODAY, until }).map((p) => p.date);
  assert.deepEqual(list('2026-11-30', [ARRIENDO, CELULAR]), ['2026-11-20'], 'el arriendo se paga con el pago del 30');
  assert.deepEqual(list('2026-11-30', [{ ...CELULAR, dayOfMonth: 5 }]), ['2026-11-05'], 'atrasado');
  assert.deepEqual(list('2026-12-15', [{ ...CELULAR, dayOfMonth: 5 }]), ['2026-11-05', '2026-12-05'], 'también el del mes siguiente');
});

test('fecha fija: la estudiante con mesada puede gastar $10.000 al día', () => {
  const plan = buildMoneyPlan({
    profile: { incomeType: 'fecha_fija', payDays: [1], balance: 180000 },
    commitments: [{ id: 'p', name: 'Plan', amount: 30000, dayOfMonth: 25 }],
    changes: NO_CHANGES,
    movements: [],
    today: TODAY,
  });
  assert.equal(plan.mode, 'daily');
  assert.equal(plan.free, 150000);
  assert.equal(plan.days, 15);
  assert.equal(plan.perDay, 10000);
  assert.equal(plan.nextPay, '2026-12-01');
  assert.equal(plan.shortfall, 0);
});

test('fecha fija: si no alcanza, dice cuánto falta y no da un monto por día', () => {
  const plan = buildMoneyPlan({
    profile: { incomeType: 'fecha_fija', payDays: [30], balance: 200000 },
    commitments: [{ ...ARRIENDO, dayOfMonth: 25 }],
    changes: NO_CHANGES,
    movements: [],
    today: TODAY,
  });
  assert.equal(plan.perDay, 0);
  assert.equal(plan.shortfall, 150000);
});

test('sin fecha fija: el domiciliario necesita hacer $45.400 al día', () => {
  const plan = buildMoneyPlan({
    profile: { incomeType: 'sin_fecha', payDays: [], balance: 320000 },
    commitments: [{ ...ARRIENDO, dayOfMonth: 30 }, { ...CELULAR, dayOfMonth: 20 }],
    changes: NO_CHANGES,
    movements: [...dailyExpenses(40000), ingreso(38000, TODAY)],
    today: TODAY,
  });
  assert.equal(plan.mode, 'goal');
  assert.equal(plan.days, 14);
  assert.equal(plan.goal, 45400);
  assert.equal(plan.until, 'Arriendo');
  assert.equal(plan.todayIncome, 38000);
});

test('sin fecha fija: la plata que no ha entrado nunca reduce lo que debe', () => {
  const plan = buildMoneyPlan({
    profile: { incomeType: 'sin_fecha', payDays: [], balance: 100000 },
    commitments: [ARRIENDO],
    changes: NO_CHANGES,
    movements: [ingreso(60000, '2026-11-01'), ingreso(60000, '2026-11-15')],
    today: TODAY,
  });
  assert.equal(plan.free, -250000);
  assert.equal(plan.shortfall, 250000);
});

test('sin fecha fija: si ya cubre todo, dice para cuántos días le alcanza', () => {
  const plan = buildMoneyPlan({
    profile: { incomeType: 'sin_fecha', payDays: [], balance: 500000 },
    commitments: [],
    changes: NO_CHANGES,
    movements: dailyExpenses(40000),
    today: TODAY,
  });
  assert.equal(plan.mode, 'runway');
  assert.equal(plan.runwayDays, 12);
  assert.equal(plan.hasCommitments, false);
});

test('sin historial suficiente no habla de ritmo', () => {
  const plan = buildMoneyPlan({
    profile: { incomeType: 'sin_fecha', payDays: [], balance: 500000 },
    commitments: [],
    changes: NO_CHANGES,
    movements: [gasto(10000, TODAY)],
    today: TODAY,
  });
  assert.equal(plan.pace, null);
  assert.equal(plan.runwayDays, null);
  assert.equal(plan.free, 500000);
});

test('el ritmo no cuenta compromisos, fijos, ahorro ni compras grandes', () => {
  const { pace } = dailyRhythm({
    movements: [
      ...dailyExpenses(10000),
      gasto(350000, TODAY, 'Arriendo', 'otros'),
      gasto(90000, TODAY, 'Luz', 'servicios_publicos'),
      gasto(100000, TODAY, 'Ahorro', 'ahorro_inversion'),
      gasto(1000000, TODAY, 'Ropa', 'ropa'),
    ],
    commitments: [ARRIENDO],
    today: TODAY,
  });
  assert.equal(pace, 10000);
});

test('la plata actual suma y resta lo registrado después del saldo', () => {
  const plan = buildMoneyPlan({
    profile: { incomeType: 'sin_fecha', payDays: [], balance: 100000 },
    commitments: [],
    changes: { income: 50000, expense: 20000 },
    movements: [],
    today: TODAY,
  });
  assert.equal(plan.money, 130000);
});

test('sin perfil, tipo de ingreso o saldo no calcula nada', () => {
  const build = (profile) => buildMoneyPlan({ profile, commitments: [], changes: NO_CHANGES, movements: [], today: TODAY });
  assert.deepEqual(build(null), { ready: false });
  assert.deepEqual(build({ incomeType: null, payDays: [], balance: 100 }), { ready: false });
  assert.deepEqual(build({ incomeType: 'sin_fecha', payDays: [], balance: null }), { ready: false });
});

test('un saldo de 0 sí es un saldo', () => {
  const plan = buildMoneyPlan({
    profile: { incomeType: 'sin_fecha', payDays: [], balance: 0 },
    commitments: [],
    changes: NO_CHANGES,
    movements: [],
    today: TODAY,
  });
  assert.equal(plan.ready, true);
});

test('la plata sale de los movimientos, salvo que el usuario la haya corregido', () => {
  const totals = { income: 7000000, expense: 1500000 };
  const changes = { income: 20000, expense: 5000 };
  const profile = { balance: 1000000 };
  assert.equal(currentMoney({ profile, changes, totals }), 5500000);
  assert.equal(currentMoney({ profile: { ...profile, balanceCorrected: true }, changes, totals }), 1015000);
  assert.equal(currentMoney({ profile: null, changes: NO_CHANGES, totals }), 5500000);
});

test('si los movimientos no dicen nada útil, usa el saldo que dio', () => {
  const totals = { income: 0, expense: 90000 };
  assert.equal(currentMoney({ profile: { balance: 500000 }, changes: { income: 0, expense: 90000 }, totals }), 410000);
  assert.equal(currentMoney({ profile: { balance: null }, changes: NO_CHANGES, totals }), null);
  assert.equal(currentMoney({ profile: null, changes: NO_CHANGES, totals: { income: 0, expense: 0 } }), null);
});

/** Plan de fecha fija: 160.000 libres antes de hoy, 16 días hasta el pago, $10.000 al día. */
const dayPlan = (spent, extra = {}) =>
  buildMoneyPlan({
    profile: { incomeType: 'fecha_fija', payDays: [2], balance: 160000 - spent, balanceCorrected: true, ...extra },
    commitments: [],
    changes: NO_CHANGES,
    todayExpenses: [{ description: 'Almuerzo', amount: spent }],
    movements: [],
    today: TODAY,
  });

test('el límite del día no baja con cada gasto', () => {
  // R15: perDay no suma lo gastado hoy (baja con cada gasto); lo que queda de hoy se mide contra el presupuesto fijo.
  assert.equal(dayPlan(0).perDay, 10000);
  assert.equal(dayPlan(4000).perDay, 9750, 'piso(156.000 ÷ 16)');
  assert.equal(dayPlan(4000).leftToday, 6000);
  assert.equal(dayPlan(4000).dayStatus, 'ok');
});

test('avisa al 80 % del límite y cuando se pasa', () => {
  assert.equal(dayPlan(7900).dayStatus, 'ok');
  assert.equal(dayPlan(8000).dayStatus, 'near');
  assert.equal(dayPlan(10000).dayStatus, 'near');
  const over = dayPlan(13000);
  assert.equal(over.dayStatus, 'over');
  assert.equal(over.overBy, 3000);
  assert.equal(over.leftToday, 0);
});

test('pagar un compromiso no cuenta como gasto del día', () => {
  const plan = buildMoneyPlan({
    profile: { incomeType: 'fecha_fija', payDays: [30], balance: 140000, balanceCorrected: true },
    commitments: [{ id: 'c', name: 'Celular', amount: 50000, dayOfMonth: 10 }],
    changes: NO_CHANGES,
    todayExpenses: [{ description: 'Celular', amount: 50000 }],
    movements: [gasto(50000, TODAY, 'Celular')],
    today: TODAY,
  });
  assert.equal(plan.spentToday, 0);
  assert.equal(plan.perDay, 10000);
});

test('lo gastado antes de corregir el saldo ya estaba en él', () => {
  const balanceAt = new Date('2026-11-16T15:00:00Z');
  const plan = buildMoneyPlan({
    profile: { incomeType: 'fecha_fija', payDays: [30], balance: 140000, balanceAt, balanceCorrected: true },
    commitments: [],
    changes: { income: 0, expense: 2000 },
    todayExpenses: [
      { description: 'Antes', amount: 5000, createdAt: new Date('2026-11-16T14:00:00Z') },
      { description: 'Después', amount: 2000, createdAt: new Date('2026-11-16T16:00:00Z') },
    ],
    movements: [],
    today: TODAY,
  });
  assert.equal(plan.spentToday, 2000);
});

test('aconseja apartar la mitad de lo que sobra sobre el gasto normal', () => {
  assert.equal(saveAdvice({ free: 1000000, pace: 20000, days: 10 }), 380000);
  assert.equal(saveAdvice({ free: 300000, pace: 20000, days: 10 }), 0, 'sobra menos de 100.000');
});

test('sin historial solo aconseja si hay bastante plata libre', () => {
  assert.equal(saveAdvice({ free: 5370000, pace: null, days: 16 }), 1070000);
  assert.equal(saveAdvice({ free: 400000, pace: null, days: 16 }), 0);
});

test('no aconseja ahorrar a quien hoy va en el límite o ya se pasó', () => {
  const plan = (spent) =>
    buildMoneyPlan({
      profile: { incomeType: 'fecha_fija', payDays: [2], balance: 1600000 - spent, balanceCorrected: true },
      commitments: [],
      changes: NO_CHANGES,
      todayExpenses: [{ description: 'Almuerzo', amount: spent }],
      movements: [],
      today: TODAY,
    });
  assert.ok(plan(0).saveAdvice > 0);
  assert.equal(plan(90000).saveAdvice, 0);
  assert.equal(plan(150000).saveAdvice, 0);
});

test('no aconseja ahorrar a quien necesita ganar para cubrir sus pagos', () => {
  const plan = buildMoneyPlan({
    profile: { incomeType: 'sin_fecha', payDays: [], balance: 100000, balanceCorrected: true },
    commitments: [ARRIENDO],
    changes: NO_CHANGES,
    movements: [],
    today: TODAY,
  });
  assert.equal(plan.mode, 'goal');
  assert.equal(plan.saveAdvice, 0);
});

/* ---------- Frecuencias de los pagos fijos ---------- */

const occ = (c, from, to) => commitmentOccurrences({ dayOfMonth: 1, ...c }, from, to);

test('mensual: un 31 cae el 30 o el 28/29, también en año bisiesto y al cambiar de año', () => {
  assert.deepEqual(occ({ frequency: 'monthly', dayOfMonth: 31 }, '2026-11-01', '2027-03-31'), [
    '2026-11-30',
    '2026-12-31',
    '2027-01-31',
    '2027-02-28',
    '2027-03-31',
  ]);
  assert.deepEqual(occ({ frequency: 'monthly', dayOfMonth: 30 }, '2028-02-01', '2028-02-29'), ['2028-02-29'], 'bisiesto');
  assert.deepEqual(occ({ dayOfMonth: 15 }, '2026-12-16', '2027-01-15'), ['2027-01-15'], 'sin frecuencia es mensual');
});

test('anual: solo en su mes; el 29 de febrero cae el 28 en los años no bisiestos', () => {
  const seguro = { frequency: 'yearly', dayOfMonth: 29, month: 2 };
  assert.deepEqual(occ(seguro, '2026-12-01', '2028-12-31'), ['2027-02-28', '2028-02-29']);
  assert.deepEqual(occ(seguro, '2027-03-01', '2027-12-31'), []);
});

test('dos veces al mes: 15 y 30, en febrero el 30 cae el 28; si coinciden, un solo cobro', () => {
  const quincena = { frequency: 'twice_monthly', dayOfMonth: 15, secondDay: 30 };
  assert.deepEqual(occ(quincena, '2027-01-01', '2027-02-28'), ['2027-01-15', '2027-01-30', '2027-02-15', '2027-02-28']);
  assert.deepEqual(occ(quincena, '2028-02-01', '2028-02-29'), ['2028-02-15', '2028-02-29']);
  assert.deepEqual(occ({ frequency: 'twice_monthly', dayOfMonth: 29, secondDay: 31 }, '2027-02-01', '2027-02-28'), ['2027-02-28']);
});

test('cada 15 días y semanal: desde startDate con la misma fórmula de las cuotas, nada antes', () => {
  const cada15 = { frequency: 'biweekly', startDate: '2026-12-20' };
  const dates = occ(cada15, '2026-12-01', '2027-03-31');
  assert.deepEqual(dates, Array.from({ length: dates.length }, (_, k) => addPeriods('2026-12-20', 'biweekly', k)));
  assert.deepEqual(dates.slice(0, 4), ['2026-12-20', '2027-01-04', '2027-01-19', '2027-02-03'], 'cruza el año');
  assert.deepEqual(occ(cada15, '2026-12-01', '2026-12-19'), [], 'nada antes del primer pago');

  const gym = { frequency: 'weekly', startDate: '2026-11-27' };
  assert.deepEqual(occ(gym, '2026-12-01', '2026-12-31'), ['2026-12-04', '2026-12-11', '2026-12-18', '2026-12-25']);
  assert.deepEqual(occ(gym, '2027-02-20', '2027-03-10'), ['2027-02-26', '2027-03-05'], 'cruza de mes');
  assert.deepEqual(occ({ frequency: 'weekly', startDate: '2028-02-22' }, '2028-02-20', '2028-03-07'), ['2028-02-22', '2028-02-29', '2028-03-07']);
});

test('una sola vez: solo su fecha; si ya pasó, no vuelve', () => {
  const soat = { frequency: 'once', startDate: '2026-11-10' };
  assert.deepEqual(occ(soat, '2026-11-01', '2026-11-30'), ['2026-11-10']);
  assert.deepEqual(occ(soat, '2026-12-01', '2027-12-31'), []);
  assert.deepEqual(
    pendingCommitments({ commitments: [{ id: 's', name: 'SOAT', amount: 500000, ...soat }], expenses: [], today: '2026-12-03' }),
    [],
    'el único de noviembre no sale en diciembre',
  );
});

test('lo que pesa al mes cada frecuencia', () => {
  assert.equal(monthlyAmount({ amount: 120, frequency: 'weekly' }), 520);
  assert.equal(Math.round(monthlyAmount({ amount: 120, frequency: 'biweekly' }) * 100), 24333, '365 ÷ 15 ÷ 12 pagos al mes');
  assert.equal(monthlyAmount({ amount: 120, frequency: 'twice_monthly' }), 240);
  assert.equal(monthlyAmount({ amount: 120, frequency: 'monthly' }), 120);
  assert.equal(monthlyAmount({ amount: 120 }), 120);
  assert.equal(monthlyAmount({ amount: 120, frequency: 'yearly' }), 10);
  assert.equal(monthlyAmount({ amount: 120, frequency: 'once' }), 0);
});

test('pagado por cobro: con 2 gastos del gimnasio en el mes, quedan pagadas las 2 primeras semanas', () => {
  const gym = { id: 'g', name: 'Gimnasio', amount: 30000, dayOfMonth: 4, frequency: 'weekly', startDate: '2026-12-04' };
  const expenses = [gasto(30000, '2026-12-04', 'Gimnasio'), gasto(30000, '2026-12-12', 'gimnasio')];
  const pending = pendingCommitments({ commitments: [gym], expenses, today: '2026-12-15', until: '2027-01-05' });
  assert.deepEqual(pending.map((p) => p.date), ['2026-12-18', '2026-12-25', '2027-01-01']);
  assert.deepEqual(
    pendingCommitments({ commitments: [gym], expenses: [], today: '2026-12-15' }).map((p) => p.date),
    ['2026-12-04', '2026-12-11', '2026-12-18', '2026-12-25'],
    'sin pagos, las atrasadas siguen pendientes',
  );
});

test('Mi plata resta las cuotas de lo que debo: con fecha fija, las de antes del pago', () => {
  const debts = [
    // 300.000 en 3 cuotas mensuales desde el 10 de noviembre, con la primera ya pagada.
    { id: 'd1', kind: 'payable', person: 'Banco', amount: 300000, paid: 100000, settledAt: null, installments: 3, frequency: 'monthly', firstDueDate: '2026-11-10' },
    { id: 'd2', kind: 'receivable', person: 'Ana', amount: 50000, paid: 0, settledAt: null, dueDate: '2026-11-20' },
    { id: 'd3', kind: 'payable', person: 'Saldada', amount: 50000, paid: 0, settledAt: new Date(), dueDate: '2026-11-20' },
  ];
  const plan = buildMoneyPlan({
    profile: { incomeType: 'fecha_fija', payDays: [15], balance: 500000, balanceCorrected: true },
    commitments: [],
    changes: NO_CHANGES,
    movements: [],
    today: TODAY,
    debts,
  });
  assert.deepEqual(plan.pendingDebts, [{ debtId: 'd1', name: 'Banco', amount: 100000, date: '2026-12-10' }]);
  assert.deepEqual(plan.pending, [], 'las deudas no van en `pending`');
  assert.equal(plan.pendingTotal, 100000);
  assert.equal(plan.free, 400000);

  const sinFecha = buildMoneyPlan({
    profile: { incomeType: 'sin_fecha', payDays: [], balance: 500000, balanceCorrected: true },
    commitments: [ARRIENDO],
    changes: NO_CHANGES,
    movements: [],
    today: TODAY,
    debts: [{ ...debts[0], paid: 0 }],
  });
  assert.deepEqual(
    sinFecha.pendingDebts.map((d) => [d.date, d.amount]),
    [['2026-11-10', 100000]],
    'sin fecha fija: la atrasada del mes cuenta y la de diciembre no',
  );
  assert.equal(sinFecha.pendingTotal, 450000);
});

test('el gasto de un abono no cuenta como gasto del día ni en el ritmo', () => {
  const abono = { ...gasto(200000, TODAY, 'Abono a Banco', 'otros'), debtPayment: true };
  const plan = buildMoneyPlan({
    profile: { incomeType: 'fecha_fija', payDays: [30], balance: 140000, balanceCorrected: true },
    commitments: [],
    changes: NO_CHANGES,
    todayExpenses: [{ description: 'Abono a Banco', amount: 200000, debtPayment: true }, { description: 'Almuerzo', amount: 2000 }],
    movements: [...dailyExpenses(10000), abono],
    today: TODAY,
  });
  assert.equal(plan.spentToday, 2000);
  assert.equal(plan.pace, 10000);
});

// ---- L3 · F-01 y F-07: lo pagado y el valor por día, con la regla del contrato B03-1 V1.2 (R9 y R15) ----

const PAGO_FIJO = 'fecha_fija';
/** Plan de fecha fija a 14 días: cobra el 30, hoy es 16. `balance` es la plata de hoy, sin lo anotado. */
const l3Plan = ({ balance, commitments = [], expenses = [], todayExpenses = [], payDays = [30], spent = 0 }) =>
  buildMoneyPlan({
    profile: { incomeType: PAGO_FIJO, payDays, balance, balanceCorrected: true },
    commitments,
    changes: { income: 0, expense: spent },
    todayExpenses,
    movements: expenses,
    today: TODAY,
  });
const pagoFijo = (name, amount, dayOfMonth = 28) => ({ id: name, name, amount, dayOfMonth });

test('R9: «Compra para el arriendo» no paga el Arriendo; «Arriendo» sí', () => {
  const arriendo = pagoFijo('Arriendo', 100000);
  const compra = l3Plan({ balance: 120000, spent: 5000, commitments: [arriendo], expenses: [gasto(5000, '2026-11-10', 'Compra para el arriendo')] });
  assert.equal(compra.money, 115000);
  assert.equal(compra.free, 15000);
  assert.deepEqual(compra.pending.map((p) => [p.name, p.amount]), [['Arriendo', 100000]]);

  const pagado = l3Plan({ balance: 120000, spent: 105000, commitments: [arriendo], expenses: [gasto(100000, '2026-11-10', 'Arriendo'), gasto(5000, '2026-11-10', 'Compra para el arriendo')] });
  assert.equal(pagado.money, 15000);
  assert.equal(pagado.free, 15000);
  assert.deepEqual(pagado.pending, []);
});

test('R9: 35.000 de «Compra para el arriendo» no bajan el arriendo de 1.200.000', () => {
  const plan = l3Plan({
    balance: 2000000,
    spent: 35000,
    commitments: [pagoFijo('Arriendo', 1200000)],
    expenses: [gasto(35000, '2026-11-10', 'Compra para el arriendo')],
  });
  assert.equal(plan.free, 765000, '1.965.000 en mano menos 1.200.000');
});

test('R9: «Gasolina» no paga «Gas» ni «Luz de la sala» paga «Luz»', () => {
  // 500.000 antes de gastar 20.000: quedan 480.000 y el pago de 100.000 sigue apartado.
  const gas = l3Plan({ balance: 500000, spent: 20000, commitments: [pagoFijo('Gas', 100000)], expenses: [gasto(20000, '2026-11-10', 'Gasolina')] });
  assert.equal(gas.free, 380000);
  const luz = l3Plan({ balance: 500000, spent: 20000, commitments: [pagoFijo('Luz', 100000)], expenses: [gasto(20000, '2026-11-10', 'Luz de la sala')] });
  assert.equal(luz.free, 380000);
});

test('R9: dos pagos fijos con el mismo nombre no los paga ningún gasto', () => {
  const plan = l3Plan({
    balance: 500000,
    commitments: [{ ...pagoFijo('Internet', 80000), id: 'i1' }, { ...pagoFijo('Internet', 80000, 20), id: 'i2' }],
    expenses: [gasto(80000, '2026-11-10', 'Internet')],
  });
  assert.equal(plan.pending.length, 2);
  assert.equal(plan.free, 340000);
});

test('R9: un pago parcial deja apartado lo que falta', () => {
  const plan = l3Plan({ balance: 100000, spent: 95000, commitments: [pagoFijo('Arriendo', 100000)], expenses: [gasto(95000, '2026-11-10', 'Arriendo')] });
  assert.deepEqual(plan.pending.map((p) => [p.name, p.amount]), [['Arriendo', 5000]]);
  assert.equal(plan.pendingTotal, 5000);
  assert.equal(plan.free, 0);
});

test('R9: no paga un gasto futuro, un abono a deuda ni un aporte a una meta; un gasto borrado ya no está', () => {
  const arriendo = pagoFijo('Arriendo', 100000);
  const pendiente = (movements) => l3Plan({ balance: 500000, commitments: [arriendo], expenses: movements }).pending.length;
  assert.equal(pendiente([gasto(100000, '2026-11-20', 'Arriendo')]), 1, 'fecha futura');
  assert.equal(pendiente([{ ...gasto(100000, '2026-11-10', 'Arriendo'), debtPayment: true }]), 1, 'abono a deuda');
  assert.equal(pendiente([{ ...gasto(100000, '2026-11-10', 'Arriendo'), vacaContribution: true }]), 1, 'aporte a una meta');
  assert.equal(pendiente([]), 1, 'reverso: sin el gasto (borrado) vuelve a quedar pendiente');
  assert.equal(pendiente([gasto(100000, '2026-11-10', 'Arriendo')]), 0);
});

test('R9: varias cuotas en el mes, los pagos suman y cubren en orden de fecha sin pasarse de cada cobro', () => {
  const gym = { id: 'g', name: 'Gimnasio', amount: 30000, dayOfMonth: 4, frequency: 'weekly', startDate: '2026-11-04' };
  // Cobros 4, 11, 18, 25: 45.000 en dos gastos pagan el 1.º y la mitad del 2.º.
  const plan = l3Plan({
    balance: 500000,
    commitments: [gym],
    payDays: [2],
    expenses: [gasto(30000, '2026-11-05', 'Gimnasio'), gasto(15000, '2026-11-12', 'gimnasio')],
  });
  assert.deepEqual(plan.pending.map((p) => [p.date, p.amount]), [['2026-11-11', 15000], ['2026-11-18', 30000], ['2026-11-25', 30000]]);
});

test('el calendario no marca pagado el Arriendo por «Compra para el arriendo»', () => {
  const arriendo = pagoFijo('Arriendo', 100000);
  const evento = (expenses) =>
    buildPaymentCalendar({
      month: '2026-11',
      today: TODAY,
      profile: { incomeType: PAGO_FIJO, payDays: [30] },
      commitments: [arriendo],
      currentExpenses: expenses,
      monthExpenses: expenses,
      vacas: [],
      plan: { ready: true, money: 115000, pace: null, nextPay: '2026-11-30' },
    }).events.find((e) => e.name === 'Arriendo').status;
  assert.equal(evento([gasto(5000, '2026-11-10', 'Compra para el arriendo')]), 'pendiente');
  assert.equal(evento([gasto(95000, '2026-11-10', 'Arriendo')]), 'pendiente', 'parcial: sigue pendiente');
  assert.equal(evento([gasto(100000, '2026-11-10', 'Arriendo')]), 'pagado');
});

test('R15: el valor por día es piso(libre ÷ días) y un aporte a una meta no es consumo', () => {
  const aporte = { description: 'Aporte a Viaje', amount: 300000, vacaContribution: true };
  const plan = l3Plan({ balance: 320000, spent: 300000, todayExpenses: [aporte], payDays: [29] });
  assert.equal(plan.free, 20000);
  assert.equal(plan.days, 13);
  assert.equal(plan.perDay, 1538);
  assert.ok(plan.perDay * plan.days <= plan.free);
  assert.equal(plan.spentToday, 0);
  assert.equal(plan.dayStatus, 'ok');
  assert.equal(l3Plan({ balance: 15000, payDays: [29] }).perDay, 1153);
});

test('R15: solo el consumo real de hoy mide el estado del día (no ahorro, aporte, abono ni pago fijo)', () => {
  const hoy = [
    { description: 'Almuerzo', amount: 50000, category: 'alimentacion' },
    { description: 'Aporte a Viaje', amount: 300000, vacaContribution: true },
    { description: 'Fondo', amount: 200000, category: 'ahorro_inversion' },
    { description: 'Abono a Banco', amount: 100000, debtPayment: true },
    { description: 'Celular', amount: 45000 },
  ];
  const plan = l3Plan({ balance: 2045000, spent: 695000, commitments: [CELULAR], expenses: [gasto(45000, TODAY, 'Celular')], todayExpenses: hoy, payDays: [29] });
  assert.equal(plan.free, 1350000);
  assert.equal(plan.spentToday, 50000);
  assert.equal(plan.perDay, 103846, 'piso(1.350.000 ÷ 13)');
  assert.equal(plan.dayStatus, 'ok', 'presupuesto del día 107.692 (1.400.000 ÷ 13) contra 50.000');
  assert.equal(plan.leftToday, 57692);
  assert.equal(plan.overBy, 0);
});

test('R15: se pasa del presupuesto del día con consumo real; libre negativo no da divisiones inválidas', () => {
  const pasado = l3Plan({ balance: 100000, spent: 50000, todayExpenses: [{ description: 'Cena', amount: 50000 }], payDays: [29] });
  assert.equal(pasado.free, 50000);
  assert.equal(pasado.dayStatus, 'over');
  assert.equal(pasado.overBy, 50000 - Math.floor(100000 / 13));
  assert.equal(pasado.perDay, Math.floor(50000 / 13));
  const negativo = l3Plan({ balance: 10000, commitments: [pagoFijo('Arriendo', 100000)] });
  assert.equal(negativo.perDay, 0);
  assert.equal(negativo.leftToday, 0);
  assert.equal(negativo.dayStatus, 'ok');
});

// ---- L3 ronda 2: montos con centavos, pago parcial en el calendario y límite del aviso ----

test('un gasto grande con centavos no tumba el plan ni el calendario', () => {
  const lote = gasto(145360368.17, '2026-11-10', 'Lote');
  const plan = l3Plan({ balance: 200000000, spent: 145360368.17, commitments: [pagoFijo('Arriendo', 100000)], expenses: [lote] });
  assert.equal(plan.pending.length, 1);
  const calendario = buildPaymentCalendar({
    month: '2026-11',
    today: TODAY,
    profile: { incomeType: PAGO_FIJO, payDays: [30] },
    commitments: [pagoFijo('Arriendo', 100000)],
    currentExpenses: [lote],
    monthExpenses: [lote],
    vacas: [],
    plan: { ready: true, money: 54639631.83, pace: null, nextPay: '2026-11-30' },
  });
  assert.equal(calendario.events.find((e) => e.name === 'Arriendo').status, 'pendiente');
});

test('calendario: un cobro cubierto a medias muestra y suma solo lo que falta', () => {
  const arriendo = pagoFijo('Arriendo', 100000);
  const calendario = (expenses) =>
    buildPaymentCalendar({
      month: '2026-11',
      today: TODAY,
      profile: { incomeType: PAGO_FIJO, payDays: [30] },
      commitments: [arriendo],
      currentExpenses: expenses,
      monthExpenses: expenses,
      vacas: [],
      plan: { ready: true, money: 500000, pace: null, nextPay: '2026-11-30' },
    });
  const parcial = calendario([gasto(40000, '2026-11-10', 'Arriendo')]);
  const evento = parcial.events.find((e) => e.name === 'Arriendo');
  assert.equal(evento.status, 'pendiente');
  assert.equal(evento.amount, 60000);
  assert.equal(parcial.totals.pending, 60000);
  assert.equal(evento.balanceAfter, 440000);
  // «Ya lo pagué» anota lo que muestra el evento y el cobro queda pagado.
  const completo = calendario([gasto(40000, '2026-11-10', 'Arriendo'), gasto(60000, TODAY, 'Arriendo')]);
  assert.equal(completo.events.find((e) => e.name === 'Arriendo').status, 'pagado');
  assert.equal(calendario([]).events.find((e) => e.name === 'Arriendo').amount, 100000, 'sin pagos, el monto completo');
});

test('R15: dayBudget es el límite del día y es contra el que se mide «te pasaste»', () => {
  const plan = l3Plan({ balance: 130000, spent: 30000, todayExpenses: [{ description: 'Cena', amount: 30000 }], payDays: [29] });
  assert.equal(plan.dayBudget, Math.floor(130000 / 13));
  assert.equal(plan.overBy, 30000 - plan.dayBudget);
});
