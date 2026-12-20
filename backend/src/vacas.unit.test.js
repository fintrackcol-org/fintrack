import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDetail,
  buildProjection,
  computeQuotas,
  computeShares,
  daysBetween,
  displayName,
  elapsedFraction,
  generateCode,
  memberStatus,
  advicePrompt,
  ruleAdvice,
  vacaStatus,
} from './services/vacas.service.js';
import {
  parseCode,
  parseContribution,
  parseMemberChanges,
  parseNewVaca,
  parseVacaChanges,
} from './validators/vacas.validator.js';

/**
 * Comprueba que `fn` lance un 422 con esos campos en `details`.
 * @param {() => unknown} fn
 * @param {string[]} fields
 * @returns {void}
 */
function assertInvalid(fn, fields) {
  assert.throws(fn, (err) => {
    assert.equal(err.statusCode, 422);
    assert.deepEqual(err.details.map((d) => d.field).sort(), [...fields].sort());
    return true;
  });
}

test('reparto igual: la meta se divide entre todos', () => {
  const quotas = computeQuotas(
    300000,
    [
      { userId: 'a', quota: null },
      { userId: 'b', quota: 50 },
      { userId: 'c', quota: null },
    ],
    'igual',
  );
  assert.deepEqual([...quotas.values()], [100000, 100000, 100000]);
});

test('reparto personalizado: las cuotas fijas se respetan y lo demás se divide', () => {
  const quotas = computeQuotas(
    300000,
    [
      { userId: 'a', quota: 200000 },
      { userId: 'b', quota: null },
      { userId: 'c', quota: null },
    ],
    'personalizado',
  );
  assert.equal(quotas.get('a'), 200000);
  assert.equal(quotas.get('b'), 50000);
  assert.equal(quotas.get('c'), 50000);
});

test('reparto personalizado: si las cuotas fijas superan la meta, a los demás no les toca nada', () => {
  const quotas = computeQuotas(
    100,
    [
      { userId: 'a', quota: 150 },
      { userId: 'b', quota: null },
    ],
    'personalizado',
  );
  assert.equal(quotas.get('b'), 0);
});

test('plazo transcurrido: sin fecha límite es null; se limita entre 0 y 1', () => {
  assert.equal(elapsedFraction('2026-10-01', null, '2026-10-15'), null);
  assert.equal(elapsedFraction('2026-10-01', '2026-10-31', '2026-10-16'), 0.5);
  assert.equal(elapsedFraction('2026-10-01', '2026-10-31', '2026-12-01'), 1);
  assert.equal(elapsedFraction('2026-10-10', '2026-10-31', '2026-10-01'), 0);
});

test('estado del miembro: cumplido, al día (con 10 % de margen), atrasado y pendiente', () => {
  assert.equal(memberStatus({ quota: 100, contributed: 100, fraction: 0.2 }), 'cumplido');
  assert.equal(memberStatus({ quota: 100, contributed: 45, fraction: 0.5 }), 'al_dia');
  assert.equal(memberStatus({ quota: 100, contributed: 40, fraction: 0.5 }), 'atrasado');
  assert.equal(memberStatus({ quota: 100, contributed: 10, fraction: null }), 'pendiente');
});

test('proyección: ritmo, fecha estimada y lo que falta por semana para llegar a tiempo', () => {
  const p = buildProjection({
    goal: 1000,
    total: 100,
    createdDate: '2026-10-01',
    firstContributionDate: '2026-10-01',
    deadline: '2026-10-31',
    today: '2026-10-10',
  });
  assert.equal(p.remaining, 900);
  assert.equal(p.averagePerDay, 10);
  assert.equal(p.estimatedDate, '2027-01-08');
  assert.equal(p.daysLeft, 21);
  assert.equal(p.neededPerDay, 43);
  assert.equal(p.neededPerWeek, 300);
  assert.equal(p.onTrack, false);
});

test('proyección: sin aportes no hay fecha estimada; completada va a tiempo', () => {
  const empty = buildProjection({
    goal: 1000,
    total: 0,
    createdDate: '2026-10-01',
    firstContributionDate: null,
    deadline: null,
    today: '2026-10-05',
  });
  assert.equal(empty.estimatedDate, null);
  assert.equal(empty.onTrack, null);
  const done = buildProjection({
    goal: 1000,
    total: 1200,
    createdDate: '2026-10-01',
    firstContributionDate: '2026-10-02',
    deadline: '2026-10-20',
    today: '2026-10-05',
  });
  assert.equal(done.remaining, 0);
  assert.equal(done.onTrack, true);
  assert.equal(done.neededPerDay, null);
});

test('estado de la vaca y días entre fechas', () => {
  assert.equal(vacaStatus(1000, 1000, null, '2026-10-01'), 'completada');
  assert.equal(vacaStatus(10, 1000, '2026-09-30', '2026-10-01'), 'vencida');
  assert.equal(vacaStatus(10, 1000, '2026-10-30', '2026-10-01'), 'activa');
  assert.equal(daysBetween('2026-02-27', '2026-03-01'), 2);
});

test('nombre visible: el del perfil o la parte del correo, nunca el correo completo', () => {
  assert.equal(displayName('Ana', 'ana@x.co'), 'Ana');
  assert.equal(displayName(null, 'beto.p@x.co'), 'beto.p');
  assert.equal(displayName(null, null), 'Ex miembro');
});

test('código de invitación: 6 caracteres sin letras que se confundan', () => {
  const code = generateCode();
  assert.match(code, /^[A-HJ-KM-NP-Z2-9]{6}$/);
  assert.equal(
    generateCode(() => 0),
    'AAAAAA',
  );
});

test('detalle: cuotas, estado de cada miembro y datos propios', () => {
  const detail = buildDetail({
    vaca: {
      id: 'v',
      name: 'Paseo',
      description: null,
      goal: 300,
      deadline: '2026-10-31',
      split: 'igual',
      code: 'ABCDEF',
      role: 'admin',
      total: 150,
      createdDate: '2026-10-01',
      firstContributionDate: '2026-10-02',
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    members: [
      {
        userId: 'a',
        name: 'Ana',
        email: 'ana@x.co',
        role: 'admin',
        quota: null,
        contributed: 100,
        joinedAt: new Date(),
      },
      {
        userId: 'b',
        name: null,
        email: 'beto@x.co',
        role: 'miembro',
        quota: null,
        contributed: 50,
        joinedAt: new Date(),
      },
      {
        userId: 'c',
        name: 'Caro',
        email: 'c@x.co',
        role: 'miembro',
        quota: null,
        contributed: 0,
        joinedAt: new Date(),
      },
    ],
    contributions: [],
    userId: 'b',
    today: '2026-10-16',
  });
  assert.equal(detail.percentage, 50);
  assert.deepEqual(
    detail.members.map((m) => [m.name, m.status]),
    [
      ['Ana', 'cumplido'],
      ['beto', 'al_dia'],
      ['Caro', 'atrasado'],
    ],
  );
  assert.equal(detail.myQuota, 100);
  assert.equal(detail.myRemaining, 50);
  assert.ok(!('email' in detail.members[0]), 'no expone el correo de los miembros');
});

test('consejo con reglas según el estado del grupo', () => {
  const base = {
    goal: 1000,
    total: 100,
    percentage: 10,
    membersCount: 3,
    behindCount: 0,
    doneCount: 0,
    status: 'activa',
    projection: { remaining: 900, onTrack: true, neededPerWeek: 100, estimatedDate: '2026-11-01' },
  };
  assert.match(ruleAdvice({ ...base, status: 'completada' }), /Meta cumplida/);
  assert.match(ruleAdvice({ ...base, total: 0 }), /Si cada uno de los 3 pone su parte/);
  // Con un solo miembro no hay "cada uno de los 1": se le habla a esa persona.
  const solo = ruleAdvice({ ...base, total: 0, membersCount: 1 });
  assert.doesNotMatch(solo, /cada uno de los 1/);
  assert.match(solo, /Si pones tu parte esta semana/);
  assert.match(
    ruleAdvice({ ...base, projection: { ...base.projection, onTrack: false } }),
    /no llegan a tiempo/,
  );
  assert.match(ruleAdvice({ ...base, behindCount: 2 }), /2 miembros atrasados/);
  assert.match(ruleAdvice(base), /Van al día/);
});

test('consejo con un solo miembro: le habla a esa persona, nunca al grupo', () => {
  const solo = {
    goal: 1000,
    total: 100,
    percentage: 10,
    membersCount: 1,
    behindCount: 0,
    doneCount: 0,
    status: 'activa',
    projection: {
      remaining: 900,
      onTrack: true,
      neededPerWeek: 100,
      estimatedDate: '2026-11-01',
      averagePerDay: 10,
      daysLeft: 30,
    },
  };
  for (const stats of [
    solo,
    { ...solo, projection: { ...solo.projection, onTrack: false } },
    { ...solo, projection: { ...solo.projection, estimatedDate: null } },
    { ...solo, behindCount: 1 },
  ]) {
    assert.doesNotMatch(ruleAdvice(stats), /entre todos|llegan|Van |Sigan|Registren/);
  }
  assert.match(
    ruleAdvice({ ...solo, projection: { ...solo.projection, onTrack: false } }),
    /no llegas a tiempo/,
  );
  // A la IA también se le pide hablar en singular.
  assert.match(advicePrompt(solo), /Solo hay un miembro/);
  assert.doesNotMatch(advicePrompt({ ...solo, membersCount: 3 }), /Solo hay un miembro/);
});

test('consejo de una meta personal: nunca sugiere invitar a nadie', () => {
  const meta = {
    goal: 1000,
    total: 0,
    percentage: 0,
    membersCount: 1,
    behindCount: 0,
    doneCount: 0,
    status: 'activa',
    personal: true,
    projection: {
      remaining: 1000,
      averagePerDay: 0,
      daysLeft: null,
      neededPerWeek: null,
      onTrack: null,
      estimatedDate: null,
    },
  };
  for (const status of ['activa', 'completada', 'vencida']) {
    assert.doesNotMatch(ruleAdvice({ ...meta, status }), /invit|grupo|pueden/i);
  }
  assert.match(ruleAdvice(meta), /no has apartado/);
  assert.match(advicePrompt(meta), /meta de ahorro personal/);
  assert.doesNotMatch(advicePrompt(meta), /sugiérele invitar/);
});

test('validar una vaca nueva: nombre y meta obligatorios, reparto igual por defecto', () => {
  assert.deepEqual(parseNewVaca({ name: ' Paseo ', goal: 500000.456 }), {
    name: 'Paseo',
    goal: 500000.46,
    description: null,
    deadline: null,
    split: 'igual',
    personal: false,
  });
  // Una meta personal es de una sola persona: el reparto siempre es igual.
  assert.equal(
    parseNewVaca({ name: 'Moto', goal: 1, personal: true, split: 'personalizado' }).split,
    'igual',
  );
  assertInvalid(() => parseNewVaca({ name: 'Moto', goal: 1, personal: 'si' }), ['personal']);
  assertInvalid(() => parseNewVaca({}), ['goal', 'name']);
  assertInvalid(
    () => parseNewVaca({ name: 'x'.repeat(61), goal: -1, deadline: '2026-02-30', split: 'otro' }),
    ['deadline', 'goal', 'name', 'split'],
  );
  assertInvalid(() => parseVacaChanges({}), ['body']);
});

test('validar cuota, código y aporte', () => {
  assert.deepEqual(parseMemberChanges({ quota: null }), { quota: null });
  assertInvalid(() => parseMemberChanges({ quota: -5, role: 'jefe' }), ['quota', 'role']);
  assert.equal(parseCode(' abc234 '), 'ABC234');
  assertInvalid(() => parseCode('a!'), ['code']);
  assert.deepEqual(
    parseContribution({ amount: 20000, date: '2026-10-20', note: '  ', localId: 'x1' }),
    {
      amount: 20000,
      date: '2026-10-20',
      note: null,
      category: null,
      localId: 'x1',
    },
  );
  assertInvalid(
    () => parseContribution({ amount: 0, date: 'ayer', localId: 'x'.repeat(57) }),
    ['amount', 'date', 'localId'],
  );
});

test('reparto igual en pesos enteros: el residuo va de a 1 por orden de alta (D-B)', () => {
  const quotas = computeQuotas(100000, [{ userId: 'a' }, { userId: 'b' }, { userId: 'c' }], 'igual');
  assert.deepEqual([...quotas.values()], [33334, 33333, 33333]);
});

test('reparto igual: nadie queda con pendiente negativo y la suma es el faltante (D-C)', () => {
  const members = [
    { userId: 'a', quota: null, contributed: 800000 },
    { userId: 'b', quota: null, contributed: 0 },
  ];
  const { shares, allocation } = computeShares(1800000, members, 'igual', { exContributed: 600000 });
  assert.equal(shares.get('a').remaining, 0);
  assert.equal(shares.get('b').remaining, 400000);
  assert.deepEqual(allocation, { unassigned: 0, overAssigned: 0 });
});

test('cuotas a medida: sin asignar solo si todas están fijadas; de más si superan la meta', () => {
  const fixed = (q) => ({ userId: String(q), quota: q });
  assert.deepEqual(computeShares(1800000, [fixed(500000), fixed(500000), fixed(500000)], 'personalizado').allocation, {
    unassigned: 300000,
    overAssigned: 0,
  });
  const { shares, allocation } = computeShares(1800000, [fixed(1500000), { userId: 'x', quota: 1500000 }, { userId: 'z', quota: null }], 'personalizado');
  assert.equal(shares.get('z').quota, 0);
  assert.deepEqual(allocation, { unassigned: 0, overAssigned: 1200000 });
  assert.deepEqual(computeShares(10, [{ userId: 'a', quota: 0 }, { userId: 'b', quota: null }], 'personalizado').allocation, { unassigned: 0, overAssigned: 0 });
});

/** Detalle mínimo para probar cuentas con `buildDetail`. */
function detailOf({ goal, split = 'igual', total, members, me = 'a', digits }) {
  const vaca = {
    id: 'v', name: 'v', goal, split, total, currency: digits === 2 ? 'USD' : 'COP', createdDate: '2026-12-01',
    deadline: null, firstContributionDate: null, personal: false, role: 'admin', code: 'X',
  };
  return buildDetail({ vaca, members, contributions: [], userId: me, today: '2026-12-19' });
}

test('cuotas a medida con ex miembro: las automáticas reparten lo que de verdad falta (F-04)', () => {
  // Meta 1.800.000, un ex miembro puso 600.000: A y B deben 600.000 cada uno y todo cuadra.
  const d = detailOf({
    goal: 1800000, split: 'personalizado', total: 600000,
    members: [{ userId: 'a', contributed: 0, quota: null }, { userId: 'b', contributed: 0, quota: null }],
  });
  assert.deepEqual(d.members.map((m) => m.remaining), [600000, 600000]);
  assert.deepEqual(d.allocation, { unassigned: 0, overAssigned: 0 });
  // Tres automáticas y A pone 1.000.000: faltan 800.000 y se reparten entre B y C.
  const e = detailOf({
    goal: 1800000, split: 'personalizado', total: 1000000,
    members: [{ userId: 'a', contributed: 1000000, quota: null }, { userId: 'b', contributed: 0, quota: null }, { userId: 'c', contributed: 0, quota: null }],
  });
  assert.deepEqual(e.members.map((m) => m.remaining), [0, 400000, 400000]);
  assert.deepEqual(e.allocation, { unassigned: 0, overAssigned: 0 });
  // Tres fijas de 600.000 y un ex miembro con 600.000: las fijas exceden en 600.000 lo que falta.
  const f = detailOf({
    goal: 1800000, split: 'personalizado', total: 600000,
    members: ['a', 'b', 'c'].map((userId) => ({ userId, contributed: 0, quota: 600000 })),
  });
  assert.deepEqual(f.allocation, { unassigned: 0, overAssigned: 600000 });
});

test('vacas en pesos con aportes con decimales no se traban: el faltante se redondea hacia arriba', () => {
  const members = [
    { userId: 'a', contributed: 66666.67, quota: null },
    { userId: 'b', contributed: 66666.67, quota: null },
    { userId: 'c', contributed: 0, quota: null },
  ];
  const before = detailOf({ goal: 200000, total: 133333.34, members, me: 'c' });
  assert.equal(before.myRemaining, 66667);
  assert.deepEqual(before.members.map((m) => m.remaining), [0, 0, 66667]);
  members[2].contributed = 66667;
  const after = detailOf({ goal: 200000, total: 200000.34, members, me: 'c' });
  assert.equal(after.status, 'completada');
  // Meta con centavos: no queda en 0 un faltante real.
  const odd = detailOf({ goal: 100000.4, total: 100000, members: [{ userId: 'a', contributed: 100000, quota: null }] });
  assert.equal(odd.status, 'activa');
  assert.equal(odd.myRemaining, 1);
  assert.ok(odd.percentage < 100);
});

test('fuzz: la suma de pendientes cubre lo que falta (exceso < 1 unidad) y nadie queda negativo', () => {
  let seed = 7;
  const rand = (n) => Math.floor(((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * n);
  for (let it = 0; it < 5000; it += 1) {
    const n = 1 + rand(6);
    const goal = 1 + rand(2000000);
    const split = rand(2) ? 'igual' : 'personalizado';
    const members = Array.from({ length: n }, (_, i) => ({
      userId: `u${i}`,
      quota: split === 'personalizado' && rand(2) ? rand(goal) : null,
      contributed: rand(3) ? 0 : rand(goal),
    }));
    const ex = rand(2) ? 0 : rand(goal);
    const { shares, allocation } = computeShares(goal, members, split, { exContributed: ex });
    const sum = members.reduce((a, m) => a + m.contributed, 0);
    const missing = Math.max(0, goal - ex - sum);
    const pending = [...shares.values()].reduce((a, x) => a + x.remaining, 0);
    for (const x of shares.values()) {
      assert.ok(x.remaining >= 0 && Number.isInteger(x.remaining));
    }
    assert.equal(pending - allocation.overAssigned + allocation.unassigned, missing);
    if (split === 'igual') assert.deepEqual(allocation, { unassigned: 0, overAssigned: 0 });
  }
});

test('al completarse la vaca la cuota de cada uno es lo que puso y todos quedan cumplidos (ronda 3)', () => {
  // Meta 100.000 en partes iguales: A 60.000 y B 30.000; B debe 10.000 (su cuota es 40.000).
  const members = [{ userId: 'a', contributed: 60000, quota: null }, { userId: 'b', contributed: 30000, quota: null }];
  const before = detailOf({ goal: 100000, total: 90000, members, me: 'b' });
  assert.equal(before.members[1].quota, 40000);
  assert.equal(before.myRemaining, 10000);
  members[1].contributed = 40000;
  const after = detailOf({ goal: 100000, total: 100000, members, me: 'b' });
  assert.equal(after.status, 'completada');
  assert.deepEqual(after.members.map((m) => [m.quota, m.remaining, m.status]), [[60000, 0, 'cumplido'], [40000, 0, 'cumplido']]);
  assert.equal(after.projection.remaining, 0);
  assert.equal(after.members.filter((m) => m.status === 'cumplido').length, 2);
  assert.equal(after.myStatus, 'cumplido');
});

test('cuotas fijas con centavos: pendiente 0 es cumplido (ronda 3)', () => {
  // Meta 2.001 con dos fijas de 1.000,5 y cada uno puso 1.000: solo falta 1 peso, a cargo de A.
  const fixed = (userId, contributed) => ({ userId, contributed, quota: 1000.5 });
  const before = detailOf({ goal: 2001, split: 'personalizado', total: 2000, members: [fixed('a', 1000), fixed('b', 1000)] });
  assert.deepEqual(before.members.map((m) => [m.remaining, m.status]), [[1, 'pendiente'], [0, 'cumplido']]);
  const after = detailOf({ goal: 2001, split: 'personalizado', total: 2001, members: [fixed('a', 1001), fixed('b', 1000)] });
  assert.equal(after.status, 'completada');
  assert.deepEqual(after.members.map((m) => [m.remaining, m.status]), [[0, 'cumplido'], [0, 'cumplido']]);
  // Cuota 0 explícita sin aportar sigue igual: ya era cumplido.
  const zero = detailOf({ goal: 100, split: 'personalizado', total: 0, members: [{ userId: 'a', contributed: 0, quota: 0 }, { userId: 'b', contributed: 0, quota: 100 }] });
  assert.equal(zero.members[0].status, 'cumplido');
  assert.equal(zero.members[1].status, 'pendiente');
});

test('fuzz: vaca completada implica que nadie debe nada y todos quedan cumplidos', () => {
  let seed = 11;
  const rand = (n) => Math.floor(((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * n);
  for (let it = 0; it < 5000; it += 1) {
    const n = 1 + rand(5);
    const goal = 1 + rand(1000000);
    const split = rand(2) ? 'igual' : 'personalizado';
    const members = Array.from({ length: n }, (_, i) => ({
      userId: `u${i}`,
      quota: split === 'personalizado' && rand(2) ? rand(goal) : null,
      contributed: rand(2) ? rand(goal) : 0,
    }));
    const ex = rand(2) ? 0 : rand(goal);
    const total = ex + members.reduce((a, m) => a + m.contributed, 0);
    const d = detailOf({ goal, split, total, members });
    if (d.status === 'completada') {
      assert.ok(d.members.every((m) => m.remaining === 0 && m.status === 'cumplido'), JSON.stringify({ goal, split, members, ex }));
      assert.deepEqual(d.allocation, { unassigned: 0, overAssigned: 0 });
    }
  }
});
