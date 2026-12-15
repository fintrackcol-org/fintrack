import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addPeriods, hasCentPerInstallment, progress, remaining, schedule } from './services/debt-schedule.js';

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

// B20-2: plazos largos (120 y 360 cuotas) con fin de mes, año bisiesto y las tres frecuencias.

/**
 * Días entre dos fechas.
 * @param {string} a AAAA-MM-DD
 * @param {string} b AAAA-MM-DD
 * @returns {number}
 */
const daysBetween = (a, b) =>
  (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000;

test('120 cuotas mensuales desde un 31: cada mes cae en su último día y no se corre', () => {
  const cuotas = schedule({
    amount: 12000000,
    installments: 120,
    frequency: 'monthly',
    firstDueDate: '2027-01-31',
    currency: 'COP',
  });
  assert.equal(cuotas.length, 120);
  assert.equal(cuotas[1].date, '2027-02-28'); // febrero normal
  assert.equal(cuotas[2].date, '2027-03-31'); // vuelve al 31: no se queda en 28
  assert.equal(cuotas[3].date, '2027-04-30');
  assert.equal(cuotas[13].date, '2028-02-29'); // febrero de año bisiesto
  assert.equal(cuotas.at(-1).date, '2036-12-31');
  // Fechas en orden, sin repetir y una por mes.
  const meses = cuotas.map((c) => c.date.slice(0, 7));
  assert.equal(new Set(meses).size, 120);
  assert.ok(cuotas.every((c, i) => i === 0 || c.date > cuotas[i - 1].date));
  // 12.000.000 en 120 son 100.000 exactos.
  assert.ok(cuotas.every((c) => c.amount === 100000));
});

test('360 cuotas mensuales desde un 29 de febrero: en años normales cae el 28 y en bisiestos el 29', () => {
  const cuotas = schedule({
    amount: 250000000,
    installments: 360,
    frequency: 'monthly',
    firstDueDate: '2028-02-29',
    currency: 'COP',
  });
  assert.equal(cuotas.length, 360);
  assert.equal(cuotas[1].date, '2028-03-29'); // los demás meses siguen en 29
  assert.equal(cuotas[12].date, '2029-02-28');
  assert.equal(cuotas[48].date, '2032-02-29');
  assert.equal(cuotas.at(-1).date, '2058-01-29');
  // Pesos enteros y la suma da exacto el monto.
  assert.ok(cuotas.every((c) => Number.isInteger(c.amount) && c.amount > 0));
  assert.equal(
    cuotas.reduce((sum, c) => sum + c.amount, 0),
    250000000,
  );
  // 250.000.000 / 360 = 694.444,44…: las primeras van en 694.444 y la última absorbe la diferencia.
  assert.equal(cuotas[0].amount, 694444);
  assert.equal(cuotas.at(-1).amount, 694604);
});

test('semanal y quincenal a 360 cuotas: siempre 7 o 15 días entre cuotas, también al cruzar febrero bisiesto', () => {
  // Fechas finales revisadas aparte con otra herramienta, sumando 7 o 15 días.
  for (const [frequency, days, last] of [
    ['weekly', 7, '2034-11-17'],
    ['biweekly', 15, '2042-09-28'],
  ]) {
    const cuotas = schedule({
      amount: 36000000,
      installments: 360,
      frequency,
      firstDueDate: '2027-12-31',
      currency: 'COP',
    });
    assert.equal(cuotas.length, 360);
    assert.ok(
      cuotas.every((c, i) => i === 0 || daysBetween(cuotas[i - 1].date, c.date) === days),
      frequency,
    );
    assert.equal(cuotas.at(-1).date, last, frequency);
    assert.equal(
      cuotas.reduce((sum, c) => sum + c.amount, 0),
      36000000,
    );
  }
  // Una quincena y una semana que caen justo en el 29 de febrero.
  assert.equal(addPeriods('2028-02-14', 'biweekly', 1), '2028-02-29');
  assert.equal(addPeriods('2028-02-22', 'weekly', 1), '2028-02-29');
});

test('104 cuotas semanales y 104 quincenales: dos años y cuatro años de calendario', () => {
  const semanal = schedule({
    amount: 5200000,
    installments: 104,
    frequency: 'weekly',
    firstDueDate: '2027-01-04',
    currency: 'COP',
  });
  assert.equal(semanal.at(-1).date, '2028-12-25'); // 103 semanas después
  assert.ok(semanal.every((c) => c.amount === 50000));
  // Quincenal son 15 días, no «el 15 y el 30»: en un año caen unas 24,3 cuotas y algunos meses
  // tienen 3 (contrato del motor de deuda §3.3). Pagar siempre «el 15 y el 30» sería otra forma
  // de calcular, que en 1.0 no se usa.
  const quincenal = schedule({
    amount: 5200000,
    installments: 104,
    frequency: 'biweekly',
    firstDueDate: '2027-01-15',
    currency: 'COP',
  });
  assert.equal(quincenal.at(-1).date, '2031-04-09');
  assert.equal(quincenal.filter((c) => c.date.startsWith('2027-03')).length, 3);
});

test('lo pendiente de una deuda larga: abonos a mitad de camino en 360 cuotas', () => {
  const debt = {
    amount: 36000000,
    installments: 360,
    frequency: 'monthly',
    firstDueDate: '2027-01-31',
    currency: 'COP',
  };
  // 100 cuotas de 100.000 más 40.000 de la 101.
  const p = progress(debt, 10040000);
  assert.equal(p.paidInstallments, 100);
  assert.equal(p.pending, 25960000);
  assert.deepEqual(p.next, { number: 101, date: '2035-05-31', amount: 60000 });
  const falta = remaining(debt, 10040000);
  assert.equal(falta.length, 260);
  assert.equal(
    falta.reduce((sum, c) => sum + c.amount, 0),
    p.pending,
  );
  assert.deepEqual(falta.at(-1), { number: 360, date: '2056-12-31', amount: 100000 });
});

test('mensual desde un 30: en febrero bisiesto cae el 29 y en marzo vuelve al 30', () => {
  assert.equal(addPeriods('2028-01-30', 'monthly', 1), '2028-02-29');
  assert.equal(addPeriods('2028-01-30', 'monthly', 2), '2028-03-30');
  assert.equal(addPeriods('2028-01-30', 'monthly', 13), '2029-02-28');
});

test('en dólares (con centavos) 360 cuotas no acumulan error de redondeo', () => {
  const debt = {
    amount: 1000000.01,
    installments: 360,
    frequency: 'monthly',
    firstDueDate: '2027-01-15',
    currency: 'USD',
  };
  const cuotas = schedule(debt);
  // 1.000.000,01 / 360 = 2.777,7778: 359 cuotas de 2.777,77 y la última con la diferencia.
  assert.equal(cuotas[0].amount, 2777.77);
  assert.equal(cuotas.at(-1).amount, 2780.58);
  const antesDeLaUltima = cuotas.slice(0, 359).reduce((sum, c) => sum + c.amount, 0);
  const p = progress(debt, antesDeLaUltima);
  assert.equal(p.paidInstallments, 359);
  assert.deepEqual(p.next, { number: 360, date: '2056-12-15', amount: 2780.58 });
  assert.equal(progress(debt, 1000000.01).next, null);
});

// B20-2b: en monedas con centavos se reparte en unidades enteras, sin perder un centavo por cuota.
test('en dólares, 414 en 360 y 13,20 en 12 dan cuotas exactas, no un centavo menos', () => {
  const grande = schedule({ amount: 414, installments: 360, frequency: 'monthly', firstDueDate: '2027-01-15', currency: 'USD' });
  assert.ok(grande.every((c) => c.amount === 1.15));
  const chica = schedule({ amount: 13.2, installments: 12, frequency: 'monthly', firstDueDate: '2027-01-15', currency: 'USD' });
  assert.ok(chica.every((c) => c.amount === 1.1));
  // Lo que no reparte exacto sigue truncando a centavos y la última absorbe la diferencia.
  const resto = schedule({ amount: 10, installments: 3, frequency: 'monthly', firstDueDate: '2027-01-15', currency: 'USD' });
  assert.deepEqual(resto.map((c) => c.amount), [3.33, 3.33, 3.34]);
});

test('un centavo por cuota como mínimo', () => {
  assert.equal(hasCentPerInstallment(3.6, 360), true);
  assert.equal(hasCentPerInstallment(3.59, 360), false);
  assert.equal(hasCentPerInstallment(1, 360), false);
});
