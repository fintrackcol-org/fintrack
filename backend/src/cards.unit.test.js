import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bankAdjustment, cardState, dueDates } from './services/cards.logic.js';

const CARD = { limit: 3000000, debtBase: 600000, paymentDay: 15, createdOn: '2026-10-20' };
// Pagos de la tarjeta; por defecto registrados después de la base (cuentan en lo usado).
const pay = (date, amount, afterBase = true) => ({ date, amount, afterBase });
const state = (over) =>
  cardState({ card: CARD, purchases: 16000, payments: [], today: '2026-11-10', ...over });

test('usado y disponible suman la deuda base y las compras', () => {
  const s = state();
  assert.equal(s.used, 616000);
  assert.equal(s.available, 2384000);
});

test('un pago de lo usado deja 0 y uno mayor nunca da negativo', () => {
  assert.equal(state({ payments: [pay('2026-11-01', 616000)] }).used, 0);
  const s = state({ payments: [pay('2026-11-01', 900000)] });
  assert.equal(s.used, 0);
  assert.equal(s.available, 3000000);
});

test('dueDates: el 31 cae el último día del mes', () => {
  assert.deepEqual(dueDates(31, '2026-02-10'), { previous: '2026-01-31', next: '2026-02-28' });
});

test('dueDates: el día de pago de hoy cuenta como próximo', () => {
  assert.equal(dueDates(15, '2026-11-15').next, '2026-11-15');
  assert.equal(dueDates(15, '2026-11-16').next, '2026-12-15');
});

test('sin extracto, un pago no marca «al día» ni salta al mes siguiente (B12-1 R9)', () => {
  for (const date of ['2026-11-10', '2026-11-15']) {
    const s = state({ payments: [pay(date, 100000)] });
    assert.equal(s.paidThisCycle, false);
    assert.equal(s.cycleStatus, 'unknown');
    assert.equal(s.nextPaymentDate, '2026-11-15');
    // Sin extracto se aparta lo usado.
    assert.equal(s.reserveAmount, 516000);
    assert.equal(s.reserveBasis, 'estimated_used');
  }
});

test('sin pagos el próximo pago es el de este ciclo', () => {
  const s = state();
  assert.equal(s.paidThisCycle, false);
  assert.equal(s.nextPaymentDate, '2026-11-15');
  assert.equal(s.daysToPayment, 5);
});

test('un pago del ciclo anterior no cuenta', () => {
  assert.equal(state({ payments: [pay('2026-10-15', 1)] }).paidThisCycle, false);
});

test('bankAdjustment devuelve la diferencia con signo y la nueva deuda base', () => {
  assert.deepEqual(bankAdjustment({ used: 616000, limit: 3000000, available: 2350000 }), {
    difference: 34000,
    newDebtBase: 650000,
  });
  assert.equal(
    bankAdjustment({ used: 616000, limit: 3000000, available: 2400000 }).difference,
    -16000,
  );
});

test('un pago anterior a la base no baja lo usado ni marca «al día» sin extracto', () => {
  const s = state({ payments: [pay('2026-11-10', 616000, false)] });
  assert.equal(s.used, 616000);
  assert.equal(s.paidThisCycle, false);
  assert.equal(s.nextPaymentDate, '2026-11-15');
});

test('paidDueDate y paidAmount: solo con un extracto cubierto, con todo lo abonado (R12)', () => {
  const card = { ...CARD, statementTotal: 616000, statementDueDate: '2026-11-15' };
  const s = state({ card, payments: [pay('2026-11-05', 300000), pay('2026-11-08', 316000)] });
  assert.equal(s.cycleStatus, 'paid');
  assert.equal(s.paidDueDate, '2026-11-15');
  assert.equal(s.paidAmount, 616000);
  assert.equal(s.nextPaymentDate, '2026-12-15');
  // Sin extracto, los mismos pagos no dan fecha pagada.
  const noStatement = state({ payments: [pay('2026-11-05', 300000), pay('2026-11-08', 316000)] });
  assert.equal(noStatement.paidDueDate, null);
  assert.equal(noStatement.paidAmount, 0);
});

test('sin "Ya pagué" el pago queda atrasado y no salta al mes siguiente', () => {
  const s = state({ today: '2026-11-16' });
  assert.equal(s.nextPaymentDate, '2026-11-15');
  assert.equal(s.daysToPayment, -1);
  assert.equal(s.paidThisCycle, false);
});

test('una tarjeta creada después del vencimiento no queda atrasada', () => {
  const s = state({ today: '2026-11-20', card: { ...CARD, createdOn: '2026-11-18' } });
  assert.equal(s.nextPaymentDate, '2026-12-15');
  assert.equal(s.daysToPayment, 25);
});

test('sin extracto, un pago tardío no da fecha pagada; el siguiente sigue pendiente', () => {
  const s = state({ today: '2026-11-20', payments: [pay('2026-11-18', 616000)] });
  assert.equal(s.nextPaymentDate, '2026-12-15');
  assert.equal(s.paidThisCycle, false);
  assert.equal(s.paidDueDate, null);
  // Al mes siguiente ese pago tardío no paga diciembre.
  const dec = state({ today: '2026-12-16', payments: [pay('2026-11-18', 616000)] });
  assert.equal(dec.nextPaymentDate, '2026-12-15');
  assert.equal(dec.daysToPayment, -1);
});

test('el extracto: pendiente, atrasado, abono parcial y sin fecha (B12-1 R5, R11 y R12)', () => {
  const card = { ...CARD, statementTotal: 616000, statementDueDate: '2026-11-15' };
  const open = state({ card });
  assert.equal(open.cycleStatus, 'pending');
  assert.equal(open.statementTotal, 616000);
  assert.equal(open.statementDueDate, '2026-11-15');
  // Atrasado: el extracto sigue vigente.
  const late = state({ card, today: '2026-11-16' });
  assert.equal(late.cycleStatus, 'overdue');
  assert.equal(late.statementTotal, 616000);
  // Un abono de 100.000 no lo paga: falta el resto y la fecha no se mueve.
  const partial = state({ card, payments: [pay('2026-11-10', 100000)] });
  assert.equal(partial.cycleStatus, 'partial');
  assert.equal(partial.paidThisCycle, false);
  assert.equal(partial.cycleRemaining, 516000);
  assert.equal(partial.reserveAmount, 516000);
  assert.equal(partial.nextPaymentDate, '2026-11-15');
  // El total ya no sale para que nadie precargue 616.000 después de un abono.
  assert.equal(partial.statementTotal, null);
  // Sin fecha límite el extracto no es fiable: no se muestra, con o sin pagos.
  const undated = { ...card, statementDueDate: null };
  for (const amount of [600000, 616000]) {
    const s = state({ card: undated, payments: [pay('2026-10-25', amount)] });
    assert.equal(s.cycleStatus, 'unknown');
    assert.equal(s.statementTotal, null);
  }
});

test('cambio de año: diciembre a enero', () => {
  assert.deepEqual(dueDates(15, '2026-12-20'), { previous: '2026-12-15', next: '2027-01-15' });
  const card = { ...CARD, createdOn: '2026-11-20' };
  const paidDec = state({ card, today: '2027-01-03', payments: [pay('2026-12-10', 1)] });
  assert.equal(paidDec.nextPaymentDate, '2027-01-15');
  assert.equal(paidDec.paidThisCycle, false);
  const late = state({ card, today: '2027-01-16', payments: [pay('2026-12-10', 1)] });
  assert.equal(late.nextPaymentDate, '2027-01-15');
  assert.equal(late.daysToPayment, -1);
  // Con el extracto de enero pagado, el próximo es febrero.
  const january = { ...card, statementTotal: 616000, statementDueDate: '2027-01-15' };
  const paidJan = state({
    card: january,
    today: '2027-01-03',
    payments: [pay('2027-01-02', 616000)],
  });
  assert.equal(paidJan.cycleStatus, 'paid');
  assert.equal(paidJan.nextPaymentDate, '2027-02-15');
});

// Los 45 casos de referencia del contrato B12-1 V1.1, calculados aparte (anticipacion-sprints/verificacion).
const CASES = JSON.parse(
  readFileSync(new URL('./cards.b12-1-casos.json', import.meta.url), 'utf8'),
);

test('B12-1: los 45 casos de referencia del contrato', () => {
  assert.equal(CASES.length, 45);
  for (const { id, title, input, expected } of CASES) {
    assert.deepEqual(cardState(input), expected, `${id} · ${title}`);
  }
});

test('B12-1 R2 y R11: lo usado no cambia y lo abonado más lo que falta da el total', () => {
  for (const { id, input, expected } of CASES) {
    const s = cardState(input);
    assert.equal(s.used, expected.used, id);
    if (s.cycleStatus !== 'unknown') {
      assert.equal(
        Math.round(s.cyclePaid * 100) + Math.round(s.cycleRemaining * 100),
        Math.round(s.cycleTotal * 100),
        id,
      );
    }
    assert.equal(s.reserveBasis === 'none', s.reserveAmount === 0, id);
  }
});

test('B12-1 R3: una suma que no es un entero seguro deja la tarjeta sin extracto', () => {
  const card = { ...CARD, statementTotal: 616000, statementDueDate: '2026-11-15' };
  const huge = Number.MAX_SAFE_INTEGER / 100;
  const s = state({ card, payments: [pay('2026-11-05', huge), pay('2026-11-08', huge)] });
  assert.equal(s.cycleStatus, 'unknown');
  assert.equal(s.reserveBasis, s.used > 0 ? 'estimated_used' : 'none');
});

test('B12-1 R7, fin de mes: el pago del vencimiento anterior no paga el extracto nuevo', () => {
  const card = {
    limit: 2000000,
    debtBase: 0,
    paymentDay: 31,
    createdOn: '2026-07-01',
    statementTotal: 500000,
  };
  const at = (statementDueDate, date, today) =>
    cardState({
      card: { ...card, statementDueDate },
      purchases: 500000,
      payments: [pay(date, 500000)],
      today,
    });
  // Agosto se pagó el 31-ago, su fecha límite: septiembre (30-sep) sigue pendiente.
  const sep = at('2026-09-30', '2026-08-31', '2026-09-10');
  assert.equal(sep.cycleStatus, 'pending');
  assert.equal(sep.reserveAmount, 500000);
  assert.equal(sep.nextPaymentDate, '2026-09-30');
  // Febrero (28-feb) con enero pagado el 31-ene: también pendiente.
  assert.equal(at('2027-02-28', '2027-01-31', '2027-02-10').cycleStatus, 'pending');
  // Un pago del 1-sep sí paga septiembre.
  assert.equal(at('2026-09-30', '2026-09-01', '2026-09-10').cycleStatus, 'paid');
  // Un mes largo después de uno corto no cambia: el 30-sep no paga el 31-oct.
  assert.equal(at('2026-10-31', '2026-09-30', '2026-10-10').cycleStatus, 'pending');
  // Con día de corte manda el corte, como siempre.
  const withCutoff = cardState({
    card: { ...card, cutoffDay: 15, statementDueDate: '2026-09-30' },
    purchases: 500000,
    payments: [pay('2026-08-31', 500000)],
    today: '2026-09-10',
  });
  assert.equal(withCutoff.cycleStatus, 'pending');
});
