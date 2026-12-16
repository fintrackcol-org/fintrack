import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { followingDue } from './services/cards.logic.js';
import { FreeNumberError, freeNumber, toCents } from './services/free-number.logic.js';

// Los 67 casos del contrato B03-1 V1.2 con la respuesta del programa de referencia (anticipacion-sprints/verificacion).
const CASES = JSON.parse(
  readFileSync(new URL('./liquidity.b03-1-casos.json', import.meta.url), 'utf8'),
);
const run = (input) => {
  try {
    return freeNumber(input);
  } catch (e) {
    if (e instanceof FreeNumberError) return { error: e.code };
    throw e;
  }
};
const BASE = { today: '2026-12-14', incomeType: 'fecha_fija', payDays: [30], money: 1000000 };

test('B03-1: los 67 casos de referencia del contrato', () => {
  assert.equal(CASES.length, 67);
  for (const { id, input, expected } of CASES) assert.deepEqual(run(input), expected, id);
});

test('B03-1 §5: las invariantes de cada estado se cumplen en todas las respuestas', () => {
  for (const { id, input } of CASES) {
    const r = run(input);
    if (r.error) continue;
    assert.equal(r.rulesVersion, 'libre-1.2', id);
    if (r.status === 'missing_data') {
      assert.ok(r.missing.length > 0, id);
      assert.deepEqual(r.warnings, [], id);
      for (const k of [
        'free',
        'shortfall',
        'perDay',
        'days',
        'horizonKind',
        'horizonEnd',
        'nextIncomeDate',
        'deducted',
      ]) {
        assert.equal(r[k], null, `${id} ${k}`);
      }
      continue;
    }
    assert.deepEqual(r.missing, [], id);
    const d = r.deducted;
    // R13 en centavos: total = suma de grupos y free = money − total.
    const c = (x) => Math.round(x * 100);
    assert.equal(
      c(d.total),
      c(d.commitments) + c(d.cards) + c(d.debts) + c(d.vacas) + c(d.setAside),
      id,
    );
    assert.equal(c(r.free), c(r.money) - c(d.total), id);
    assert.ok(r.days >= 1, id);
    assert.ok(r.perDay * r.days <= Math.max(0, r.free), id); // R15: nunca sugiere gastar más de lo libre
    if (r.status === 'ok') {
      assert.ok(r.free >= 0 && r.shortfall === 0, id);
    } else {
      assert.equal(r.status, 'negative', id);
      assert.ok(r.free < 0 && r.shortfall === -r.free && r.perDay === 0, id);
    }
    assert.equal(r.nextIncomeDate, r.horizonKind === 'next_income' ? r.horizonEnd : null, id);
  }
});

test('B03-1 R17: el resultado no depende del orden de los datos', () => {
  const groups = ['commitments', 'expenses', 'cards', 'vacas', 'debts', 'movements'];
  for (const { id, input, expected } of CASES) {
    const reversed = { ...input };
    for (const g of groups) if (Array.isArray(input[g])) reversed[g] = [...input[g]].reverse();
    assert.deepEqual(run(reversed), expected, id);
  }
});

test('B03-1 R12: el texto de la base pasa a centavos exactos, ida y vuelta', () => {
  for (const s of ['0.00', '100000.50', '33333.33', '9999999999.99', '-20000.00', '0.01', '7']) {
    const c = toCents(s);
    const back = `${c < 0n ? '-' : ''}${(c < 0n ? -c : c) / 100n}.${String((c < 0n ? -c : c) % 100n).padStart(2, '0')}`;
    assert.equal(Number(back), Number(s), s);
  }
  assert.equal(toCents('0.1') + toCents('0.2'), 30n); // en coma flotante daría 0.30000000000000004
  for (const bad of [
    'NaN',
    '1.001',
    '1e5',
    '',
    ' 5',
    '10000000000.00',
    null,
    undefined,
    Infinity,
    0.001,
  ]) {
    assert.throws(() => toCents(bad), FreeNumberError, String(bad));
  }
  const r = freeNumber({
    ...BASE,
    money: '100000.50',
    commitments: [
      { id: 'p', name: 'Plan', amount: '33333.33', dayOfMonth: 20, createdOn: '2026-12-01' },
    ],
  });
  assert.equal(r.free, 66667.17);
});

test('B03-1 R19: el error del cálculo solo lleva el código, sin montos ni nombres', () => {
  try {
    freeNumber({ ...BASE, money: 123456.789 });
    assert.fail('debía fallar');
  } catch (e) {
    assert.ok(e instanceof FreeNumberError);
    assert.equal(e.message, 'INVALID_DATA');
    assert.deepEqual(Object.keys(e).sort(), ['code', 'name']);
    assert.doesNotMatch(String(e.stack), /123456/);
  }
});

test('B03-1 R5: una frecuencia de pago fijo desconocida es un dato roto', () => {
  const c = {
    id: 'p',
    name: 'Plan',
    amount: 1000,
    dayOfMonth: 20,
    createdOn: '2026-12-01',
    frequency: 'mensual',
  };
  assert.deepEqual(run({ ...BASE, commitments: [c] }), { error: 'INVALID_DATA' });
});

test('D11: el ciclo siguiente de una tarjeta se aparta si vence dentro del horizonte', () => {
  // Hoy 16-feb, sin fecha de ingreso: el horizonte llega al 31-mar. Extracto del 22-feb con 200.000 por pagar
  // y 800.000 usados: los 600.000 de compras nuevas vencen el 22-mar, dentro del horizonte.
  const card = {
    id: 'k1',
    hasStatement: true,
    remaining: 200000,
    used: 800000,
    due: '2027-02-22',
    followingDue: '2027-03-22',
  };
  const r = freeNumber({
    today: '2027-02-16',
    incomeType: 'sin_fecha',
    money: 1000000,
    cards: [card],
  });
  assert.equal(r.horizonEnd, '2027-03-31');
  assert.equal(r.deducted.cards, 800000);
  assert.equal(r.free, 200000);
  assert.deepEqual(r.warnings, []);

  // Con fecha fija el 30 el horizonte acaba antes del 22-mar: solo el extracto.
  const fixed = freeNumber({
    today: '2027-02-16',
    incomeType: 'fecha_fija',
    payDays: [30],
    money: 1000000,
    cards: [card],
  });
  assert.equal(fixed.deducted.cards, 200000);

  // Sin extracto la reserva ya es todo lo usado: no hay nada más que apartar en el ciclo siguiente.
  const noStatement = {
    id: 'k1',
    hasStatement: false,
    remaining: null,
    used: 800000,
    due: '2027-02-22',
    followingDue: '2027-03-22',
  };
  const r2 = freeNumber({
    today: '2027-02-16',
    incomeType: 'sin_fecha',
    money: 1000000,
    cards: [noStatement],
  });
  assert.equal(r2.deducted.cards, 800000);
  assert.deepEqual(r2.warnings, ['card_without_statement']);

  // Lo usado no puede ser menor que la reserva: no resta nada.
  const r3 = freeNumber({
    today: '2027-02-16',
    incomeType: 'sin_fecha',
    money: 1000000,
    cards: [{ ...card, used: 100000 }],
  });
  assert.equal(r3.deducted.cards, 200000);
});

test('D11: el ciclo siguiente sale del mismo ancla de B12-1, también con fechas corridas', () => {
  // [fecha límite del extracto, día de pago, vencimiento siguiente]
  for (const [due, day, next] of [
    ['2026-12-22', 22, '2027-01-22'],
    ['2027-01-31', 31, '2027-02-28'],
    ['2026-11-16', 1, '2026-12-01'], // empate entre 1-nov y 1-dic: ancla el anterior
    ['2027-02-14', 31, '2027-02-28'],
    ['2027-02-15', 1, '2027-03-01'],
    ['2027-04-16', 1, '2027-05-01'],
  ])
    assert.equal(followingDue(due, day), next, `${due} día ${day}`);
});
