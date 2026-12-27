import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { pool } from './config/db.js';
import { env } from './config/env.js';
import { guestFree } from './services/guest-free.service.js';

// B04-7: el número libre de un invitado (contrato B04-1 V1.4 §5.6). No usa la base: «hoy» va inyectado.
const DEC_16 = new Date('2026-12-16T17:00:00Z'); // mediodía en Bogotá
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const quota = (extra = {}) => ({
  name: 'Cuota del celular',
  amount: 180000,
  frequency: 'once',
  startDate: '2026-12-18',
  createdOn: '2026-12-16',
  ...extra,
});
const spent = (extra = {}) => ({
  amount: 8000,
  type: 'gasto',
  date: '2026-12-16',
  description: 'Almuerzo',
  category: 'Comida',
  pendingMs: 10 * MIN,
  ...extra,
});
const body = (extra = {}) => ({
  balance: 300000,
  balancePendingMs: 90 * MIN,
  commitments: [quota()],
  sources: [{ kind: 'sueldo', name: 'Sueldo', payDays: [30] }],
  ...extra,
});
const free = (extra, now = DEC_16) => guestFree(body(extra), now);

test('las cifras del diseño', () => {
  const base = free();
  assert.equal(base.free, 120000);
  assert.equal(base.horizonEnd, '2026-12-30');
  assert.equal(base.currency, 'COP');
  assert.equal(free({ commitments: [quota({ amount: 190000 })] }).free, 110000); // Q02
  assert.equal(free({ expenses: [spent()] }).free, 112000); // Q05: anotado después del saldo
  assert.equal(free({ expenses: [spent({ pendingMs: 100 * MIN })] }).free, 120000); // Q01: anotado antes
  assert.equal(free({ expenses: [spent({ pendingMs: 90 * MIN })] }).free, 120000); // a la misma hora: ya estaba
  const short = free({ balance: 120000 });
  assert.equal(short.status, 'negative');
  assert.equal(short.shortfall, 60000);
  assert.equal(free({ balance: 0 }).shortfall, 180000);
});

test('sin saldo no hay cifra, salvo que lo anotado alcance (igual que en la cuenta)', () => {
  for (const extra of [{ balance: null }, { balance: undefined, expenses: [spent()] }]) {
    const r = free(extra);
    assert.equal(r.status, 'missing_data');
    assert.deepEqual(r.missing, ['balance']);
    assert.equal(r.free, null);
    assert.equal(r.money, null);
  }
  const income = spent({ type: 'ingreso', amount: 500000, description: 'Venta' });
  assert.equal(free({ balance: null, expenses: [income, spent()] }).money, 492000);
});

test('un gasto con el nombre del pago lo paga aunque se anotara antes del saldo (Q24)', () => {
  const paid = spent({ description: 'Cuota del celular', amount: 180000, pendingMs: 100 * MIN });
  assert.equal(free({ expenses: [paid] }).free, 300000);
  assert.equal(free({ expenses: [{ ...paid, pendingMs: MIN }] }).free, 120000); // después: sale de la plata una vez
  // La ventana para reconocer pagos empieza el día 1 del mes anterior.
  const monthly = { name: 'Cuota', amount: 180000, dayOfMonth: 20, createdOn: '2026-11-16' };
  const november = spent({
    description: 'Cuota',
    amount: 180000,
    date: '2026-11-20',
    pendingMs: 26 * DAY,
  });
  assert.equal(free({ commitments: [monthly], expenses: [november] }).free, 120000);
  // Un ingreso con ese nombre no paga nada, y uno con fecha futura tampoco cuenta.
  assert.equal(free({ expenses: [{ ...paid, type: 'ingreso' }] }).free, 120000);
  assert.equal(free({ expenses: [{ ...paid, date: '2026-12-17', pendingMs: 0 }] }).free, 120000);
  // Dos nombres que el motor lee igual: no adivina cuál se pagó.
  const twins = ['Teléfono', 'Telefono'].map((name) => quota({ name, amount: 50000 }));
  assert.equal(
    free({ commitments: twins, expenses: [{ ...paid, description: 'Telefono', amount: 50000 }] })
      .free,
    200000,
  );
  // Mismo nombre salvo mayúsculas: la cuenta guarda uno solo, el primero.
  assert.equal(
    free({ commitments: [quota(), quota({ name: 'CUOTA DEL CELULAR', amount: 1 })] }).free,
    120000,
  );
});

test('saldo viejo: resta lo anotado después aunque sea de hace meses, no lo de días anteriores (Q14, Q24)', () => {
  const old = { balancePendingMs: 90 * DAY };
  assert.equal(
    free({ ...old, expenses: [spent({ date: '2026-09-27', pendingMs: 80 * DAY })] }).free,
    112000,
  );
  // Anotado después, pero de un día anterior al del saldo: ya estaba incluido.
  assert.equal(
    free({ ...old, expenses: [spent({ date: '2026-09-16', pendingMs: 80 * DAY })] }).free,
    120000,
  );
  assert.equal(free({ ...old, expenses: [spent({ type: 'ingreso', pendingMs: 0 })] }).free, 128000);
});

test('fechas: atrasado, fin de mes, día 30 con ingreso el 30 y día 31 en mes de 30', () => {
  const monthly = (dayOfMonth, createdOn) => ({
    name: 'Cuota',
    amount: 180000,
    dayOfMonth,
    createdOn,
  });
  const late = free(
    { commitments: [monthly(18, '2026-12-15')], expenses: [spent({ date: '2026-12-20' })] },
    new Date('2026-12-20T17:00:00Z'),
  );
  assert.equal(late.free, 112000);
  assert.deepEqual(late.warnings, ['overdue']);

  assert.equal(free({ commitments: [monthly(30, '2026-12-16')] }).free, 120000); // el mismo día del ingreso se aparta
  const nov = new Date('2026-11-10T17:00:00Z');
  const last = free({ commitments: [monthly(31, '2026-11-10')] }, nov); // noviembre tiene 30
  assert.equal(last.horizonEnd, '2026-11-30');
  assert.equal(last.free, 120000);

  const noDate = { sources: [{ kind: 'proyectos' }] };
  assert.equal(free(noDate, new Date('2026-12-16T17:00:00Z')).horizonEnd, '2026-12-31');
  assert.equal(
    free({ ...noDate, commitments: [] }, new Date('2026-12-20T17:00:00Z')).horizonEnd,
    '2027-01-31',
  );

  // El día es el de Bogotá, no el de UTC.
  assert.equal(free({ commitments: [] }, new Date('2026-12-17T03:00:00Z')).today, '2026-12-16');
});

test('la fecha del próximo ingreso sale de todas las fuentes (DB10)', () => {
  for (const kind of ['mesada', 'proyectos', 'diario', 'comisiones']) {
    assert.equal(free({ sources: [{ kind, payDays: [20] }] }).nextIncomeDate, '2026-12-20', kind);
  }
  const two = [
    { kind: 'sueldo', payDays: [30] },
    { kind: 'proyectos', payDays: [22] },
  ];
  assert.equal(free({ sources: two }).nextIncomeDate, '2026-12-22');
});

test('montos en el tope con centavos no fallan ni pierden centavos', () => {
  const r = free({ balance: 9_999_999_999.99, commitments: [quota({ amount: 9_999_999_999.97 })] });
  assert.equal(r.free, 0.02);
});

const invalid = (extra) => {
  try {
    free(extra);
  } catch (err) {
    assert.equal(err.statusCode, 422);
    return err.details.map((d) => d.field);
  }
  return [];
};

test('entrada: topes y campos; lo que sobra se ignora', () => {
  const many = (n, x) => Array.from({ length: n }, () => x);
  assert.deepEqual(invalid({ commitments: many(30, quota()), expenses: many(200, spent()) }), []);
  assert.deepEqual(invalid({ commitments: many(31, quota()) }), ['commitments']);
  assert.deepEqual(invalid({ expenses: many(201, spent()) }), ['expenses']);
  assert.deepEqual(invalid({ sources: many(9, { kind: 'sueldo' }) }), ['sources']);
  assert.deepEqual(invalid({ sources: [] }), ['sources']);
  assert.deepEqual(invalid({ sources: undefined }), ['sources']);
  assert.deepEqual(invalid({ balance: -1 }), ['balance']);
  assert.deepEqual(invalid({ balancePendingMs: 180 * DAY }), []);
  assert.deepEqual(invalid({ balancePendingMs: 180 * DAY + 1 }), ['balancePendingMs']);
  assert.deepEqual(invalid({ balancePendingMs: null }), ['balancePendingMs']);

  // Lo opcional que no viene: sin pagos, y un gasto sin espera se anotó ahora mismo.
  assert.equal(
    guestFree({ balance: 5, sources: [{ kind: 'sueldo', payDays: [30] }] }, DEC_16).free,
    5,
  );
  assert.equal(
    free({ expenses: [spent({ pendingMs: undefined })].map(({ pendingMs: _, ...e }) => e) }).free,
    112000,
  );
  assert.equal(free({ balancePendingMs: undefined, expenses: [spent()] }).free, 120000);
  assert.deepEqual(invalid({ sources: many(8, { kind: 'sueldo' }) }), []);

  // Tipos raros: 422 con su campo, nunca 500, y sin un problema por cada elemento que sobra.
  assert.deepEqual(invalid({ commitments: [quota({ name: { trim: 1 } })] }), [
    'commitments[0].name',
  ]);
  assert.deepEqual(invalid({ sources: [{ kind: { toString: 1 } }] }), ['sources[0].kind']);
  assert.ok(invalid({ sources: [{ kind: 'sueldo', lastMonths: many(30_000, -1) }] }).length <= 7);

  for (const createdOn of [undefined, '2026-12-17', '2026-11-14', '2026-02-30', 5]) {
    assert.deepEqual(
      invalid({ commitments: [quota({ createdOn })] }),
      ['commitments[0].createdOn'],
      String(createdOn),
    );
  }
  assert.deepEqual(invalid({ commitments: [quota({ createdOn: '2026-11-15' })] }), []); // 31 días
  assert.deepEqual(invalid({ expenses: [spent(), spent({ amount: 0, pendingMs: -1 })] }), [
    'expenses[1].amount',
    'expenses[1].pendingMs',
  ]);
  assert.deepEqual(invalid({ expenses: [null] }).length, 4);
  assert.deepEqual(invalid({ commitments: [null] }).includes('commitments[0].name'), true);

  // «hoy», datos de cuenta y tarjeta no cambian nada ni dan error; las respuestas no cambian la cifra.
  const extra = {
    today: '2020-01-01',
    userId: 'x',
    improveFirst: 'llegar',
    usuallyEnough: 'a_veces',
    debts: ['cuotas'],
  };
  assert.deepEqual(
    free({ ...extra, expenses: [spent({ card: 'x', original: 1 })] }),
    free({ expenses: [spent()] }),
  );
  for (const bad of [undefined, null, [], 'x'])
    assert.throws(() => guestFree(bad, DEC_16), { statusCode: 400 });
});

/**
 * Levanta la app con la ruta encendida o apagada.
 * @param {boolean} enabled
 * @param {(post: (data: unknown, headers?: object, path?: string) => Promise<{ status: number, headers: Headers, text: string }>) => Promise<void>} fn
 * @returns {Promise<void>}
 */
async function withApi(enabled, fn) {
  const before = env.guestFreeEnabled;
  env.guestFreeEnabled = enabled;
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  try {
    await fn(async (data, headers = {}, path = '/liquidity/free/guest') => {
      const res = await fetch(base + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: typeof data === 'string' ? data : JSON.stringify(data),
      });
      return { status: res.status, headers: res.headers, text: await res.text() };
    });
  } finally {
    env.guestFreeEnabled = before;
    server.close();
  }
}
// Cuerpo válido sin importar el día en que corra la prueba: la ruta usa el reloj real.
const live = (extra = {}) => body({ commitments: [], ...extra });

test('ruta: apagada por defecto responde 404', async () => {
  assert.equal(env.guestFreeEnabled, process.env.GUEST_FREE_ENABLED === 'true');
  await withApi(false, async (post) => {
    const res = await post(live());
    assert.equal(res.status, 404);
    assert.equal(JSON.parse(res.text).error.code, 'NOT_FOUND');
  });
});

test('ruta: sin token, sin consultas a la base y no-store en 200, 400, 413, 422 y 429', async (t) => {
  const query = t.mock.method(pool, 'query', async () => assert.fail('consultó la base'));
  const connect = t.mock.method(pool, 'connect', async () => assert.fail('abrió una conexión'));
  await withApi(true, async (post) => {
    const seen = [];
    const ok = await post(live());
    assert.equal(JSON.parse(ok.text).money, 300000);
    const withToken = await post(live(), { Authorization: 'Bearer de-otra-persona' });
    assert.equal(withToken.text, ok.text);
    const huge = await post(live({ relleno: 'x'.repeat(110_000) }));
    assert.equal(JSON.parse(huge.text).error.code, 'PAYLOAD_TOO_LARGE');
    assert.doesNotMatch(huge.text, /audio/);
    seen.push(ok, withToken, huge, await post('{mal'), await post(live({ balance: -1 })));
    assert.deepEqual(
      seen.map((r) => r.status),
      [200, 200, 413, 400, 422],
    );
    // 60 por minuto: van 5.
    for (let i = 5; i < 60; i += 1) assert.equal((await post(live())).status, 200);
    const limited = await post(live());
    assert.equal(limited.status, 429);
    assert.equal(JSON.parse(limited.text).error.code, 'RATE_LIMITED');
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    // Contador propio: ni crear movimientos ni el inicio de sesión quedan frenados.
    for (const path of ['/transactions', '/auth/login'])
      assert.notEqual((await post({}, {}, path)).status, 429, path);
    for (const r of [...seen, limited])
      assert.equal(r.headers.get('cache-control'), 'private, no-store');
  });
  assert.equal(query.mock.callCount() + connect.mock.callCount(), 0);
});

test('registros: ningún dato del invitado sale por el proceso, ni con un error forzado', async (t) => {
  const MARK = 'ZZ-PRUEBA-INVITADO';
  const out = [];
  for (const m of ['log', 'info', 'warn', 'error', 'debug']) {
    t.mock.method(console, m, (...args) =>
      out.push(args.map((a) => String(a?.stack ?? a)).join(' ')),
    );
  }
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write;
    t.mock.method(stream, 'write', function (chunk, ...rest) {
      out.push(String(chunk));
      return write.call(this, chunk, ...rest);
    });
  }
  const token = { Authorization: `Bearer ${MARK}` };
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  const marked = live({ expenses: [spent({ description: MARK, amount: 1234567, date: today })] });
  await withApi(true, async (post) => {
    assert.equal((await post(marked, token)).status, 200);
    const bad = await post({ ...marked, sources: [{ kind: MARK }] });
    assert.equal(bad.status, 422);
    assert.doesNotMatch(bad.text, /ZZ-PRUEBA|1234567/);
    const toFixed = Number.prototype.toFixed;
    t.mock.method(Number.prototype, 'toFixed', function (digits) {
      if (Number(this) === 1234567) throw new Error(`dato roto ${MARK} 1234567`);
      return toFixed.call(this, digits);
    });
    const failed = await post(marked, token);
    assert.equal(failed.status, 500);
    assert.equal(failed.headers.get('cache-control'), 'private, no-store');
    assert.doesNotMatch(failed.text, /ZZ-PRUEBA|1234567/);
  });
  t.mock.restoreAll();
  assert.ok(
    out.some((line) => line.includes('Error no controlado')),
    'el fallo queda registrado',
  );
  assert.doesNotMatch(out.join('\n'), /ZZ-PRUEBA|1234567/);
});

test('B04-8: un pago único del mes pasado que se paga este mes no se resta dos veces', () => {
  const paid = (amount, date = '2026-12-16') => ({
    commitments: [quota({ startDate: '2026-11-30', createdOn: '2026-12-01' })],
    expenses: [spent({ description: 'Cuota del celular', amount, date, pendingMs: MIN })],
  });
  assert.equal(free(paid(180000)).free, 120000);
  assert.equal(free(paid(80000)).free, 120000); // abono parcial: 220.000 menos los 100.000 que faltan
  assert.equal(free(paid(180000, '2026-12-20')).free, 120000); // con fecha futura aún no paga
  // Uno que se repite sigue exigiendo el mismo mes: el pago de diciembre no cubre el de noviembre.
  const monthly = { ...paid(180000), commitments: [quota({ frequency: 'monthly', startDate: null, dayOfMonth: 30, createdOn: '2026-11-20' })] };
  assert.equal(free(monthly).free, -60000);
});

test('B04-8: un pago único ya vencido al anotarlo se resta; los que se repiten cuentan desde su alta', () => {
  assert.equal(free({ commitments: [quota({ startDate: '2026-12-10' })] }).free, 120000);
  assert.equal(free({ commitments: [quota({ startDate: '2026-11-18', createdOn: '2026-11-23' })] }).free, 120000); // alta recortada a 31 días
  assert.equal(free({ commitments: [quota({ startDate: '2026-10-31' })] }).free, 300000); // antes de la ventana de R8
  assert.equal(free({ commitments: [quota({ frequency: 'monthly', startDate: null, dayOfMonth: 10 })] }).free, 300000);
});

test('B02-7: el primer paso del invitado sale de sus respuestas, sus pagos y la cifra', () => {
  const step = (extra) => free(extra).firstStep;
  const calm = { usuallyEnough: 'si', improveFirst: 'llegar' };
  assert.equal(step(calm), 'repartir');
  assert.equal(step({ ...calm, commitments: [] }), 'anotar');
  assert.equal(step({ ...calm, balance: 120000 }), 'pagos'); // le faltan 60.000
  assert.equal(step({ debts: ['prestamo_informal'] }), 'pagos');
  assert.equal(step(), 'anotar'); // sin respuestas: la regla de respaldo
  assert.equal(step({ usuallyEnough: null, debts: null, improveFirst: null }), 'anotar');
  // Sin saldo: dice qué falta y el paso sale de las demás reglas, sin un cuarto perfil.
  const noBalance = free({ ...calm, balance: null });
  assert.deepEqual([noBalance.status, noBalance.missing, noBalance.firstStep], ['missing_data', ['balance'], 'repartir']);
  // El perfil y su versión no salen.
  assert.doesNotMatch(JSON.stringify(free({ ...calm, balance: 120000 })), /prioritario|perfil/i);
  for (const [field, value] of [['improveFirst', 'todo'], ['usuallyEnough', 'no'], ['debts', []]])
    assert.throws(() => free({ [field]: value }), (err) => err.statusCode === 422 && err.details[0].field === field, field);
});
