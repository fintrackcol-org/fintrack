import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DebtStrategyError,
  monthlyPayment,
  obligationOrder,
  simulateStrategies,
} from './services/debt-strategy.js';

// Motor de deuda, parte 1 (B20-4). Las cifras esperadas salen de los casos de César (B20-3 y B20-3b) y
// del contrato (docs/contratos/motor-deuda.md §8 y §9), no de este código. `current`, `identical` y
// `assumptions` los agrega y los prueba B20-4b.
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const BASE = { today: '2027-01-12', start: '2027-01', currency: 'COP', extra: 0 };
const debt = (id, balance, rate, minimumPayment, frequency = 'monthly') => ({
  id,
  balance,
  rate: rate === null ? { type: 'unknown', value: null } : { type: 'monthly', value: rate },
  minimumPayment,
  frequency,
  dueDate: null,
  createdAt: null,
});

test('B20-3 y B20-3b: los 10 casos de César, al centavo', () => {
  const cases = JSON.parse(read('./debt-strategy.b20-3-casos.json'));
  assert.equal(cases.length, 10);
  for (const { id, input, expected } of cases) {
    const { scenarios } = simulateStrategies(input);
    const wanted = expected.scenarios.filter((s) => s.method !== 'current');
    assert.equal(scenarios.length, 2, id);
    wanted.forEach((s, i) => {
      const got = Object.fromEntries(Object.keys(s).map((key) => [key, scenarios[i][key]]));
      assert.deepEqual(got, s, `${id} ${s.method}`);
    });
  }
});

// Los demás casos de cálculo del §8. En todos, los dos métodos dan las mismas cifras.
// Deuda: [id, saldo, tasa mensual o null, cuota, frecuencia]. `both`: [meses, mes final, intereses, total] o el límite.
const CONTRACT = [
  { id: 'C05', debts: [['a', 50000, 0.02, 200000]], both: [1, '2027-01', 1000, 51000] },
  {
    id: 'C06',
    debts: [
      ['a', 100000, 0.01, 20000],
      ['b', 50000, 0, 10000],
    ],
    extra: 1000000,
    both: [1, '2027-01', 1000, 151000],
    orders: [
      ['a', 'b'],
      ['b', 'a'],
    ],
  },
  {
    id: 'C07',
    debts: [
      ['b', 300000, 0.02, 50000],
      ['a', 300000, 0.02, 50000],
    ],
    extra: 50000,
    both: [5, '2027-05', 32591.09, 632591.09],
    orders: [
      ['a', 'b'],
      ['a', 'b'],
    ],
  },
  { id: 'C08', debts: [['a', 600000, 0, 100000]], both: [6, '2027-06', 0, 600000] },
  {
    id: 'C09',
    debts: [
      ['a', 200000, null, 40000],
      ['b', 90000, null, 30000],
    ],
    extra: 20000,
    both: [4, '2027-04', 0, 290000],
    orders: [
      ['b', 'a'],
      ['b', 'a'],
    ],
    notices: [
      ['a', 'rate_unknown'],
      ['b', 'rate_unknown'],
    ],
  },
  {
    id: 'C10',
    debts: [['a', 1000000, 0.02, 20000]],
    extra: 30000,
    both: [26, '2029-02', 289872.85, 1289872.85],
    notices: [['a', 'interest_only']],
  },
  {
    id: 'C11',
    debts: [['a', 1000000, 0.2, 80000]],
    extra: 50000,
    both: 'balance_limit_exceeded',
    notices: [
      ['a', 'rate_high'],
      ['a', 'negative_amortization'],
    ],
  },
  {
    id: 'C13',
    debts: [['a', 2000000, 0.03, 100000, 'weekly']],
    both: [6, '2027-06', 185126.98, 2185126.98],
  },
  {
    id: 'C14',
    debts: [['a', 300000, 0, 100000]],
    start: '2027-11',
    both: [3, '2028-01', 0, 300000],
  },
  { id: 'C15', debts: [['a', 360000, 0, 1000]], both: [360, '2056-12', 0, 360000] },
  { id: 'C16', debts: [['a', 360000.01, 0, 1000]], both: 'horizon_exceeded' },
  { id: 'C17', debts: [['a', 0.5, 0.03, 0.3]], both: [2, '2027-02', 0.03, 0.53] },
  { id: 'C18', debts: [['a', 0.24, 0.02, 0.2]], both: [2, '2027-02', 0, 0.24] },
  {
    id: 'C20',
    debts: [
      ['a', 100000, 0.1, 50000],
      ['b', 100000, 0.100001, 50000],
    ],
    both: [3, '2027-03', 35200.2, 235200.2],
    orders: [
      ['b', 'a'],
      ['a', 'b'],
    ],
    notices: [['b', 'rate_high']],
  },
  {
    id: 'C21',
    debts: [['a', 9999999999.99, 0, 9999999999.99]],
    both: [1, '2027-01', 0, 9999999999.99],
  },
  { id: 'C23', debts: [['a', 100000, 0, 100000]], extra: 50000, both: [1, '2027-01', 0, 100000] },
  { id: 'C24', debts: [['a', 250000, 0, 100000]], extra: 10000, both: [3, '2027-03', 0, 250000] },
  {
    id: 'C25',
    debts: [['a', 9000000000, 0.2, 9000000000]],
    both: [2, '2027-02', 2160000000, 11160000000],
    notices: [['a', 'rate_high']],
  },
  {
    id: 'C37',
    debts: [['a', 1000000, 0.02, 20000]],
    both: 'horizon_exceeded',
    notices: [['a', 'interest_only']],
  },
];

test('contrato §8: los otros 19 casos de cálculo, al centavo', () => {
  assert.equal(CONTRACT.length, 19);
  for (const c of CONTRACT) {
    const { debts, extra = 0, start = '2027-01' } = c;
    const result = simulateStrategies({
      ...BASE,
      extra,
      start,
      debts: debts.map((d) => debt(...d)),
    });
    result.scenarios.forEach((s, i) => {
      const figures = s.limits[0] ?? [s.months, s.payoffMonth, s.interest, s.total];
      assert.deepEqual(figures, c.both, `${c.id} ${s.method}`);
      assert.deepEqual(s.order, c.orders?.[i] ?? ['a'], `${c.id} orden`);
      if (s.limits.length)
        assert.deepEqual([s.months, s.total, s.perPeriod], [null, null, []], c.id);
    });
    assert.deepEqual(
      result.notices.map((n) => [n.debtId, n.code]),
      c.notices ?? [],
      `${c.id} avisos`,
    );
  }
});

test('contrato §9: las respuestas completas de los ejemplos, mes a mes y deuda por deuda', () => {
  const [, ...blocks] = read('../../docs/contratos/motor-deuda.md')
    .split('\n## 9. ')[1]
    .split('```json');
  const [a, b, c, d, e] = blocks.map((block) => JSON.parse(block.split('```')[0]));
  const moto = { ...debt('moto', 300000, 0.02, 100000), dueDate: '2027-01-20' };
  const celular = { ...debt('celular', 150000, 0, 50000), dueDate: '2027-01-15' };
  const gota = { ...debt('gota', 500000, 0.2, 80000), dueDate: '2027-01-05' };
  const amigo = { ...debt('amigo', 300000, null, 25000, 'biweekly'), dueDate: '2027-01-15' };
  const tia = debt('tia', 200000, null, null, null);
  const examples = [
    ['A', a, 50000, [moto, celular]],
    ['B', b, 50000, [gota, amigo, tia]],
    ['C', c, 0, []],
    ['D', d, 0, [tia]],
    ['E', e, 0, [debt('lote', 360000.01, 0, 1000)]],
  ];
  for (const [name, example, extra, debts] of examples) {
    const expected = { ...example };
    for (const key of ['identical', 'assumptions', 'eligibleDebts']) delete expected[key];
    expected.scenarios = example.scenarios.filter((s) => s.method !== 'current');
    assert.deepEqual(simulateStrategies({ ...BASE, extra, debts }), expected, name);
  }
});

test('límites: gana el tope de lo pagado aunque la deuda termine ese mes (C42) y el mes 360 cabe', () => {
  const c05 = { ...BASE, debts: [debt('a', 50000, 0.02, 200000)] };
  assert.deepEqual(simulateStrategies(c05, { maxPaid: 5_100_000n }).scenarios[0].limits, []);
  const [s] = simulateStrategies(c05, { maxPaid: 5_099_999n }).scenarios;
  assert.deepEqual([s.limits, s.months, s.perPeriod], [['amount_limit_exceeded'], null, []]);
  // La deuda que sí se liquidó conserva sus cifras (§3.8).
  assert.deepEqual(s.debts, [
    { id: 'a', payoffMonth: '2027-01', months: 1, interest: 1000, totalPaid: 51000 },
  ]);

  const many = Array.from({ length: 50 }, (_, i) => debt(`d${i}`, 9.9e9, 1, 9.9e9));
  for (const { limits } of simulateStrategies({ ...BASE, debts: many }).scenarios) {
    assert.deepEqual(limits, ['amount_limit_exceeded']);
  }

  const last = { ...BASE, start: '9970-01', debts: [debt('a', 360000, 0, 1000)] };
  assert.equal(simulateStrategies(last).scenarios[0].payoffMonth, '9999-12');
});

test('tasas: E.A. a mensual exacta, y sin `start` usa el mes de hoy', () => {
  const rateOf = (type, value) => {
    const debts = [{ ...debt('a', 1000, 0, 100), rate: { type, value } }];
    const { simulated, start } = simulateStrategies({
      today: '2028-02-29',
      currency: 'COP',
      debts,
    });
    assert.equal(start, '2028-02');
    return simulated[0].monthlyRate;
  };
  assert.equal(rateOf('ea', 0.25), 0.018769265122);
  assert.equal(rateOf('ea', 0.268242), 0.020000013769);
  assert.equal(rateOf('ea', 100), 0.469016863059);
  assert.equal(rateOf('ea', 0), 0);
  assert.equal(rateOf('monthly', 0.123456), 0.123456);
  assert.equal(rateOf('unknown', null), null);
});

test('desempate: con el mismo saldo va primero la más antigua y sin fecha va de última', () => {
  const at = (id, createdAt) => ({ ...debt(id, 1000, 0.01, 100), createdAt });
  const debts = [at('a', null), at('b', '2026-05-01'), at('c', '2026-01-01')];
  for (const s of simulateStrategies({ ...BASE, debts }).scenarios) {
    assert.deepEqual(s.order, ['c', 'b', 'a']);
  }
});

test('entrada mala: el error nombra el campo y nunca el valor', () => {
  const ok = debt('a', 1000, 0.02, 100);
  const withDebt = (change) => ({ debts: [{ ...ok, ...change }] });
  const bad = [
    ['today', { today: '2027-02-30' }],
    ['today', { today: undefined }],
    ['start', { start: '2027-13' }],
    ['start', { start: '9971-01' }],
    ['start', { start: '1999-12' }],
    ['start', { start: ['2027-01'] }],
    ['currency', { currency: undefined }],
    ['extra', { extra: -1 }],
    ['extra', { extra: null }],
    ['extra', { extra: 0.004 }],
    ['debts', { debts: undefined }],
    ['debts', { debts: [ok, ok] }],
    ['debts', { debts: Array.from({ length: 51 }, (_, i) => ({ ...ok, id: `d${i}` })) }],
    ['debts[0].id', { debts: [null] }],
    ['debts[0].id', withDebt({ id: '' })],
    ['debts[0].balance', withDebt({ balance: 0 })],
    ['debts[0].balance', withDebt({ balance: 0.004 })],
    ['debts[0].balance', withDebt({ balance: 0.1 + 0.2 })],
    ['debts[0].balance', withDebt({ balance: '1000' })],
    ['debts[0].balance', withDebt({ balance: NaN })],
    ['debts[0].balance', withDebt({ balance: 1e10 })],
    ['debts[0].minimumPayment', withDebt({ minimumPayment: 0 })],
    ['debts[0].minimumPayment', withDebt({ minimumPayment: undefined })],
    ['debts[0].frequency', withDebt({ frequency: null })],
    ['debts[0].frequency', withDebt({ frequency: 'daily' })],
    ['debts[0].frequency', withDebt({ minimumPayment: null, frequency: 'daily' })],
    ['debts[0].dueDate', withDebt({ dueDate: '2027-02-30' })],
    ['debts[0].createdAt', withDebt({ createdAt: 'ayer' })],
    ['debts[0].rate.type', withDebt({ rate: undefined })],
    ['debts[0].rate.type', withDebt({ rate: { type: 'daily', value: 0.1 } })],
    ['debts[0].rate.value', withDebt({ rate: { type: 'unknown', value: 0.1 } })],
    ['debts[0].rate.value', withDebt({ rate: { type: 'monthly', value: null } })],
    ['debts[0].rate.value', withDebt({ rate: { type: 'monthly', value: 0.1234567 } })],
    ['debts[0].rate.value', withDebt({ rate: { type: 'monthly', value: 1.000001 } })],
    ['debts[0].rate.value', withDebt({ rate: { type: 'ea', value: 100.000001 } })],
  ];
  for (const [field, change] of bad) {
    assert.throws(
      () => simulateStrategies({ ...BASE, debts: [ok], ...change }),
      (e) => e instanceof DebtStrategyError && e.field === field && !/\d{3}/.test(e.problem),
      `${field} ${JSON.stringify(change)}`,
    );
  }
});

test('§3.3 y §3.9: la cuota al mes y el orden de obligaciones se pueden usar sin simular', () => {
  assert.equal(monthlyPayment(100000, 'weekly'), 433333.33);
  assert.equal(monthlyPayment(50000, 'weekly'), 216666.67);
  assert.equal(monthlyPayment(100000, 'biweekly'), 200000);
  assert.equal(monthlyPayment(0.1, 'monthly'), 0.1);
  assert.throws(() => monthlyPayment(100, 'daily'), DebtStrategyError);

  const due = (id, dueDate) => ({ id, dueDate });
  const debts = [
    due('z', null),
    due('hoy', '2027-01-12'),
    due('b', '2027-01-20'),
    due('a', '2027-01-20'),
  ];
  debts.push(due('mora', '2027-01-05'), due('mora-vieja', '2026-11-30'), due('c', undefined));
  const order = ['mora-vieja', 'mora', 'hoy', 'a', 'b', 'c', 'z'];
  assert.deepEqual(obligationOrder(debts), order);
  assert.equal(debts[0].id, 'z'); // no reordena la lista que recibe
});

test('§7: los invariantes se cumplen con 500 entradas al azar', () => {
  let seed = 20270104;
  const random = (max) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((seed / 0x80000000) * max);
  };
  const cents = (x) => Math.round(x * 100);
  const sum = (list, key) => list.reduce((total, x) => total + cents(x[key]), 0);
  let finished = 0;

  for (let n = 0; n < 500; n += 1) {
    const debts = Array.from({ length: 1 + random(6) }, (_, i) => ({
      ...debt(`d${i}`, 0, 0, 0, ['weekly', 'biweekly', 'monthly'][random(3)]),
      balance: (1 + random(500_000_000)) / 100,
      minimumPayment: random(8) === 0 ? null : (1 + random(30_000_000)) / 100,
      createdAt: random(2) ? `2026-0${1 + random(9)}-15` : null,
      dueDate: random(2) ? `2027-0${1 + random(9)}-15` : null,
      rate: [
        { type: 'unknown', value: null },
        { type: 'monthly', value: random(150_000) / 1e6 },
        { type: 'ea', value: random(900_000) / 1e6 },
      ][random(3)],
    }));
    const input = { ...BASE, extra: random(20_000_000) / 100, debts };
    const result = simulateStrategies(input);
    assert.deepEqual(simulateStrategies(input), result);

    const reversed = simulateStrategies({ ...input, debts: [...debts].reverse() });
    const byId = (a, b) => (a.id < b.id ? -1 : 1);
    reversed.simulated.sort(byId);
    for (const s of reversed.scenarios) s.debts.sort(byId);
    assert.deepEqual(reversed, result);

    const monthly = cents(result.extra) + sum(result.simulated, 'monthlyPayment');
    for (const s of result.scenarios) {
      if (s.months === null) continue;
      finished += 1;
      assert.equal(cents(s.total), sum(result.simulated, 'balance') + cents(s.interest));
      assert.equal(sum(s.perPeriod, 'paid'), cents(s.total));
      assert.equal(sum(s.perPeriod, 'interest'), cents(s.interest));
      assert.equal(sum(s.debts, 'totalPaid'), cents(s.total));
      // Ningún mes sale más plata que las cuotas y el excedente: nada se usa dos veces.
      assert.ok(s.perPeriod.every((p) => cents(p.paid) <= monthly && p.balance >= 0));
      assert.equal(
        s.interestComplete,
        s.debts.every((d) => d.interest !== null),
      );
    }
  }
  assert.ok(finished > 300, `solo terminaron ${finished} escenarios`);
});
