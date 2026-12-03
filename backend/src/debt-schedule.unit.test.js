import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addPeriods, progress, remaining, schedule } from './services/debt-schedule.js';

// Cuotas y abonos de las cuentas con personas (FT-0064), sin base de datos.

test('suma periodos: semanal, quincenal (15 días) y mensual con fin de mes', () => {
  assert.equal(addPeriods('2026-11-15', 'weekly', 1), '2026-11-22');
  assert.equal(addPeriods('2026-11-15', 'biweekly', 2), '2026-12-15');
  assert.equal(addPeriods('2026-01-31', 'monthly', 1), '2026-02-28');
  assert.equal(addPeriods('2026-11-30', 'monthly', 3), '2027-02-28');
});

test('reparte el monto en cuotas iguales y la última absorbe los centavos', () => {
  const cuotas = schedule({ amount: 100000, installments: 3, frequency: 'monthly', firstDueDate: '2026-11-15' });
  assert.deepEqual(
    cuotas.map((c) => [c.number, c.date, c.amount]),
    [
      [1, '2026-11-15', 33333.33],
      [2, '2026-12-15', 33333.33],
      [3, '2027-01-15', 33333.34],
    ],
  );
});

test('en pesos (COP) las cuotas van en unidades enteras, suman exacto y llegan a 360', () => {
  const plan = { amount: 20000000, installments: 3, frequency: 'monthly', firstDueDate: '2026-12-15' };
  assert.deepEqual(schedule({ ...plan, currency: 'COP' }).map((c) => c.amount), [6666666, 6666666, 6666668]);
  // En monedas con centavos sigue igual.
  assert.deepEqual(schedule({ ...plan, currency: 'USD' }).map((c) => c.amount), [6666666.66, 6666666.66, 6666666.68]);
  const largo = schedule({ ...plan, installments: 360, currency: 'COP' });
  assert.equal(largo.length, 360);
  assert.ok(largo.every((c) => Number.isInteger(c.amount)));
  assert.equal(largo.reduce((sum, c) => sum + c.amount, 0), 20000000);
  assert.deepEqual(largo.at(-1), { number: 360, date: '2056-11-15', amount: 55755 });
  // Si no alcanza para un peso por cuota, ninguna sale en 0: se reparte con centavos.
  const poquito = schedule({ ...plan, amount: 300, installments: 360, currency: 'COP' });
  assert.ok(poquito.every((c) => c.amount > 0));
  assert.equal(progress({ ...plan, amount: 300, installments: 360, currency: 'COP' }, 0).paidInstallments, 0);
  const p = progress({ ...plan, currency: 'COP' }, 6666666);
  assert.equal(p.paidInstallments, 1);
  assert.deepEqual(p.next, { number: 2, date: '2027-01-15', amount: 6666666 });
});

test('el saldo pendiente siempre es el monto menos los abonos', () => {
  const debt = { amount: 750000, installments: 5, frequency: 'biweekly', firstDueDate: '2026-10-15' };
  const p = progress(debt, 300000);
  assert.equal(p.paid, 300000);
  assert.equal(p.pending, 450000);
  assert.equal(p.paidInstallments, 2);
  assert.deepEqual(p.next, { number: 3, date: '2026-11-14', amount: 150000 });
});

test('un abono parcial deja la cuota en curso con lo que le falta', () => {
  const debt = { amount: 300000, installments: 3, frequency: 'monthly', firstDueDate: '2026-11-01' };
  const p = progress(debt, 150000);
  assert.equal(p.paidInstallments, 1);
  assert.deepEqual(p.next, { number: 2, date: '2026-12-01', amount: 50000 });
});

test('pagada completa no tiene próxima cuota', () => {
  const debt = { amount: 300000, installments: 3, frequency: 'monthly', firstDueDate: '2026-11-01' };
  const p = progress(debt, 300000);
  assert.equal(p.pending, 0);
  assert.equal(p.next, null);
});

test('a fecha fija, lo pendiente vence en la fecha límite', () => {
  const p = progress({ amount: 60000, dueDate: '2026-11-30' }, 20000);
  assert.deepEqual(p.next, { number: 1, date: '2026-11-30', amount: 40000 });
});

test('lo que falta va cuota por cuota: la próxima con lo que le falta y las demás completas', () => {
  const debt = { amount: 750000, installments: 3, frequency: 'monthly', firstDueDate: '2026-11-15' };
  assert.deepEqual(remaining(debt, 300000), [
    { number: 2, date: '2026-12-15', amount: 200000 },
    { number: 3, date: '2027-01-15', amount: 250000 },
  ]);
  assert.deepEqual(remaining(debt, 750000), []);
  assert.deepEqual(remaining({ amount: 60000, dueDate: '2026-11-30' }, 20000), [{ number: 1, date: '2026-11-30', amount: 40000 }]);
  assert.deepEqual(remaining({ amount: 60000, dueDate: null }, 0), []);
});
