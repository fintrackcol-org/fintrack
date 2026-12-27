import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freeNumber, toCents } from './services/free-number.logic.js';
import { addDays } from './services/insights.service.js';
import { saveFirstProgress, saveFirstView, windowStart } from './services/save-first.logic.js';
import { parseSaveFirst } from './validators/money-profile.validator.js';

// Casos de la tabla del contrato B17-1 V1.1 (§10) con la respuesta de su programa de referencia, en centavos.
// Faltan A25 y A26: son del retiro de una meta (DG4-11), que todavía no existe.
const { base, casos, ejemplos } = JSON.parse(
  readFileSync(new URL('./save-first.b17-1-casos.json', import.meta.url), 'utf8'),
);
const L01 = JSON.parse(
  readFileSync(new URL('./liquidity.b03-1-casos.json', import.meta.url), 'utf8'),
).find((c) => c.id === 'L01').input;
const TODAY = base.today;

/** De un caso del contrato a lo que devolvería `readSaveFirst` (que ya no trae los cobros de «me deben»). */
const savedOf = ({ saveFirst: { meta, ...config }, incomes, aportes }) => ({
  ...config,
  metaId: '7d3f0c2a-1b4e-4c8a-9f6d-2e5b8a1c0d93',
  goal: meta.available ? meta.goal : null,
  total: meta.available ? meta.total : null,
  incomes: incomes.filter((i) => !i.debtLink),
  contributions: aportes,
});
/** El número libre con `others` apartados por lo demás; `null` en `money`: falta un dato. */
const free = (saved, money, others = base.others) => {
  const saveFirst = saveFirstProgress(saved, TODAY);
  const debts = Number(others) > 0 ? [{ id: 'o', amount: others, date: TODAY }] : [];
  const r = freeNumber({
    today: TODAY,
    incomeType: 'fecha_fija',
    payDays: [30],
    money,
    debts,
    saveFirst,
  });
  return { r, p: saveFirst.progress };
};
const cents = (n) => Math.round(n * 100);

test('B17-1 §10: los 25 casos del contrato que no dependen del retiro', () => {
  assert.equal(casos.length, 25);
  for (const c of casos) {
    const e = c.expected;
    const { r, p } = free(savedOf(c), c.missingData ? null : c.money);
    assert.equal(r.status, e.status, c.id);
    assert.deepEqual(r.warnings, e.warnings, c.id);
    assert.equal(r.rulesVersion, 'libre-1.3');
    // Sin progreso solo A01 (apagado) y A15 (la meta no está disponible).
    assert.equal(p === null, ['A01', 'A15'].includes(c.id), c.id);
    if (e.due !== undefined) assert.equal(Number(p.due), e.due, c.id);
    if (e.windowFrom) assert.equal(p.windowFrom, e.windowFrom, c.id);
    if (c.missingData) {
      // A17: ninguna cifra del libre, pero el progreso sí sale (R11, R17).
      assert.equal(r.deducted, null);
      assert.equal(r.free, null);
      assert.deepEqual([p.due, p.contributed, p.pending], [10000000n, 0n, 10000000n]);
      continue;
    }
    assert.deepEqual(
      [cents(r.deducted.setAside), cents(r.free), cents(r.shortfall), r.perDay],
      [e.setAside, e.free, e.shortfall, e.perDay],
      c.id,
    );
    if (p)
      assert.deepEqual([Number(p.contributed), Number(p.pending)], [e.contributed, e.pending], c.id);
  }
});

test('B17-1 §6.4: las respuestas de ejemplo salen iguales, campo por campo', () => {
  for (const [id, expected] of Object.entries(ejemplos)) {
    const c = casos.find((x) => x.id === id);
    const saveFirst = saveFirstProgress(savedOf(c), TODAY);
    assert.deepEqual(freeNumber({ ...L01, money: c.money, saveFirst }), expected, id);
  }
  // El de `GET /money-profile` (A06): faltan 100.000 aunque ahora solo se puedan apartar 40.000.
  assert.deepEqual(saveFirstView(savedOf(casos.find((c) => c.id === 'A06')), TODAY), {
    active: true,
    mode: 'percent',
    value: 10,
    metaId: '7d3f0c2a-1b4e-4c8a-9f6d-2e5b8a1c0d93',
    since: '2026-12-01',
    progress: {
      windowFrom: '2026-12-01',
      windowTo: TODAY,
      due: 100000,
      contributed: 0,
      pending: 100000,
    },
  });
  assert.equal(saveFirstView(null, TODAY), null);
});

test('B17-1 P1 a P7: 5.000 personas al azar', () => {
  let seed = 17;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const upTo = (n) => Math.floor(rnd() * n);
  const amount = (max) => (upTo(max * 100) / 100 + 0.01).toFixed(2);
  const day = (from, span) => addDays(TODAY, from - upTo(span));
  const seen = { reduced: 0, paused: 0, moved: 0 };
  for (let k = 0; k < 5000; k++) {
    const percent = rnd() < 0.5;
    const contributions = Array.from({ length: upTo(4) }, () => ({
      date: day(0, 80),
      amount: amount(200000),
    }));
    const total = contributions.reduce((a, c) => a + Number(c.amount), upTo(400000)).toFixed(2);
    const saved = {
      active: rnd() < 0.85,
      mode: percent ? 'percent' : 'fixed',
      value: percent ? String(1 + upTo(100)) : amount(300000),
      since: day(0, 90),
      goal: rnd() < 0.9 ? amount(1500000) : null,
      total,
      incomes: Array.from({ length: upTo(8) }, () => ({ date: day(10, 80), amount: amount(1500000) })),
      contributions,
    };
    const others = String(upTo(1500000));
    const money = (rnd() < 0.1 ? '-' : '') + amount(2000000);
    const { r, p } = free(saved, money, others);
    const before = free({ ...saved, active: false }, money, others).r;
    const setAside = cents(r.deducted.setAside);
    assert.equal(before.deducted.setAside, 0); // P7: apagado, como antes
    assert.ok(setAside >= 0 && setAside <= Math.max(0, cents(before.free))); // P2
    assert.equal(r.status, before.status); // P3
    assert.equal(cents(r.free), cents(before.free) - setAside); // P6
    seen.reduced += r.warnings.includes('save_first_reduced') ? 1 : 0;
    seen.paused += r.warnings.includes('save_first_paused') ? 1 : 0;
    if (!p) continue;
    assert.ok(setAside <= Number(p.pending) && p.pending <= p.due); // P1
    // R8: el pendiente es lo que toca menos lo aportado, sin pasar de lo que le falta a la meta.
    const left = toCents(saved.goal) - toCents(total);
    assert.ok(p.pending <= (left > 0n ? left : 0n));
    const shuffled = {
      ...saved,
      incomes: [...saved.incomes].reverse(),
      contributions: [...contributions].reverse(),
    };
    assert.deepEqual(free(shuffled, money, others), { r, p }); // P4
    // P5: aportar baja el libre solo en lo que pasa del apartado; hasta ahí, no se resta dos veces.
    const extra = 1 + upTo(30000000);
    const after = free(
      {
        ...saved,
        total: (Number(total) + extra / 100).toFixed(2),
        contributions: [...contributions, { date: TODAY, amount: (extra / 100).toFixed(2) }],
      },
      (Number(money) - extra / 100).toFixed(2),
      others,
    ).r;
    assert.equal(cents(after.free), cents(r.free) - Math.max(0, extra - setAside), String(k));
    seen.moved++;
  }
  // La prueba solo vale si de verdad pasó por cada situación.
  for (const [k, n] of Object.entries(seen)) assert.ok(n > 100, `${k}: ${n}`);
});

test('B17-1 R5: la ventana son hoy y los 30 días anteriores, también al cambiar de mes o de año', () => {
  assert.equal(windowStart('2026-12-14'), '2026-11-14');
  assert.equal(windowStart('2027-01-05'), '2026-12-06');
  assert.equal(windowStart('2028-03-01'), '2028-01-31');
});

test('B17-1 §7: validación de lo que manda la app', () => {
  const metaId = '7D3F0C2A-1B4E-4C8A-9F6D-2E5B8A1C0D93';
  const ok = { active: true, mode: 'percent', value: 10, metaId };
  assert.deepEqual(parseSaveFirst(ok), { ...ok, metaId: metaId.toLowerCase() });
  for (const value of [1, 100]) assert.equal(parseSaveFirst({ ...ok, value }).value, value);
  assert.equal(parseSaveFirst({ ...ok, mode: 'fixed', value: 5000.5 }).value, 5000.5);
  assert.equal(parseSaveFirst({ ...ok, mode: 'fixed', value: 0.01 }).value, 0.01);
  assert.equal(parseSaveFirst({ ...ok, mode: 'fixed', value: 0.005 }).value, 0.01); // redondea al centavo
  assert.deepEqual(parseSaveFirst({ active: false, mode: 'x', value: -1 }), { active: false });

  const fails = (body, status, fields) =>
    assert.throws(
      () => parseSaveFirst(body),
      (e) => {
        assert.equal(e.statusCode, status, JSON.stringify(body));
        if (fields) assert.deepEqual(e.details.map((d) => d.field).sort(), fields);
        return true;
      },
    );
  for (const body of [null, undefined, [], 'x']) fails(body, 400);
  fails({}, 422, ['active']);
  fails({ ...ok, active: 'true' }, 422, ['active']);
  fails({ active: true }, 422, ['metaId', 'mode']);
  fails({ ...ok, mode: 'otro' }, 422, ['mode']);
  for (const value of [0, 101, 10.5, '10', null, undefined, NaN]) fails({ ...ok, value }, 422, ['value']);
  for (const value of [0, -5, 0.004, 10_000_000_000, '5000', null, Infinity])
    fails({ ...ok, mode: 'fixed', value }, 422, ['value']);
  for (const id of [undefined, null, 'abc', 7]) fails({ ...ok, metaId: id }, 422, ['metaId']);
});
