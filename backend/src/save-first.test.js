import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from './app.js';
import { createVerifiedSession } from './verified-session.helper.js';
import { pool } from './config/db.js';
import { addDays, todayIso } from './services/insights.service.js';

// B17-2: «apartar primero» por las rutas y la base reales (contrato B17-1 V1.1, §11).
const { rows } = await pool.query("SELECT to_regclass('public.compromisos') AS tabla");
const options = {
  skip: rows[0].tabla ? false : 'Esquema no aplicado: ejecuta db/init/*.sql sobre la base de datos',
};

const TEST_DOMAIN = '@save-first-test.fintrack.test';
const q = (text, params) => pool.query(text, params);
const today = () => todayIso(new Date(), 'America/Bogota');

after(async () => {
  if (!options.skip) {
    await q('DELETE FROM vacas WHERE creador_id IN (SELECT id FROM usuarios WHERE email LIKE $1)', [
      `%${TEST_DOMAIN}`,
    ]);
    await q('DELETE FROM usuarios WHERE email LIKE $1', [`%${TEST_DOMAIN}`]);
  }
  await pool.end();
});

/**
 * Una persona con sus acciones por la API. `free` y `saved` leen el número libre y lo guardado.
 * @param {string} base
 * @returns {Promise<object>}
 */
async function person(base) {
  const { user, accessToken } = await createVerifiedSession({
    email: `u-${randomUUID()}${TEST_DOMAIN}`,
    password: 'clave-segura-1',
  });
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  };
  const ok = async (...args) => {
    const res = await call(...args);
    assert.ok(res.status < 300, `${args[0]} ${args[1]}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  };
  return {
    id: user.id,
    call,
    ok,
    goal: async (goal = 2000000, extra = { personal: true }) =>
      (await ok('POST', '/vacas', { name: 'Colchón', goal, ...extra })).id,
    income: (amount, date = today()) =>
      ok('POST', '/transactions', { amount, date, type: 'ingreso', description: 'Sueldo', category: 'salario' }),
    // Con otra fecha o sin validar, directo a la base.
    insertIncome: (amount, date) =>
      q(
        `INSERT INTO transacciones (usuario_id, tipo, monto, descripcion, fecha, origen) VALUES ($1, 'ingreso', $2, 'Pago', $3, 'manual')`,
        [user.id, amount, date],
      ),
    contribute: (goalId, amount, date = today()) =>
      ok('POST', `/vacas/${goalId}/contributions`, { amount, date, localId: randomUUID() }),
    put: (body) => call('PUT', '/money-profile/save-first', body),
    profile: () => ok('GET', '/money-profile'),
    free: () => ok('GET', '/liquidity/free'),
    // Como si lo hubiera activado hace `days` días.
    since: (days) =>
      q('UPDATE perfiles_financieros SET apartar_desde = $2 WHERE usuario_id = $1', [
        user.id,
        addDays(today(), -days),
      ]),
  };
}

/** @param {(newPerson: () => Promise<object>, base: string) => Promise<void>} fn */
async function withApi(fn) {
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  try {
    await fn(() => person(base), base);
  } finally {
    server.close();
  }
}

/** Lo que importa del número libre. */
const brief = (f) => [f.status, f.free, f.deducted?.setAside ?? null, f.warnings];

test('B17-1 §7: cada error tiene su respuesta y no guarda nada', options, async () => {
  await withApi(async (newPerson, base) => {
    const me = await newPerson();
    const other = await newPerson();
    const mine = await me.goal();
    const body = { active: true, mode: 'percent', value: 10, metaId: mine };

    const anonymous = await fetch(`${base}/money-profile/save-first`, { method: 'PUT' });
    assert.equal(anonymous.status, 401);
    assert.equal((await me.put([])).status, 400);
    for (const [change, field] of [
      [{ active: null }, 'active'],
      [{ mode: 'semanal' }, 'mode'],
      [{ value: 101 }, 'value'],
      [{ mode: 'fixed', value: 0.004 }, 'value'], // redondeado da 0: 422, nunca 500 por el CHECK
      [{ metaId: 'x' }, 'metaId'],
      [{ expectedVersion: -1 }, 'expectedVersion'],
      [{ metaId: await me.goal(300000, {}) }, 'metaId'], // una vaca compartida ya se aparta en su grupo
    ]) {
      const res = await me.put({ ...body, ...change });
      assert.equal(res.status, 422, field);
      assert.deepEqual(res.body.error.details.map((d) => d.field), [field]);
    }
    // La de otra persona y la que no existe responden igual.
    const foreign = await me.put({ ...body, metaId: await other.goal() });
    const missing = await me.put({ ...body, metaId: randomUUID() });
    assert.equal(foreign.status, 404);
    assert.deepEqual(foreign.body, missing.body);
    for (const currency of ['USD', null]) {
      await q('UPDATE vacas SET moneda = $2 WHERE id = $1', [mine, currency]);
      const res = await me.put(body);
      assert.equal(res.status, 409);
      assert.equal(res.body.error.code, 'CURRENCY_MISMATCH');
    }
    const { saveFirst, version } = await me.profile();
    assert.deepEqual([saveFirst, version], [null, 0]);
  });
});

test('B17-1 §6.2: guardar, reintentar, cambiar, apagar y volver a activar', options, async () => {
  await withApi(async (newPerson) => {
    const me = await newPerson();

    // Apagar lo que nunca se configuró no crea nada, tampoco el perfil.
    const nothing = await me.put({ active: false, expectedVersion: 7 });
    assert.deepEqual([nothing.status, nothing.body.saveFirst, nothing.body.version], [200, null, 0]);
    const profiles = await q('SELECT 1 FROM perfiles_financieros WHERE usuario_id = $1', [me.id]);
    assert.equal(profiles.rowCount, 0);

    const [goal, second] = [await me.goal(), await me.goal()];
    const ten = { active: true, mode: 'percent', value: 10, metaId: goal };
    const created = await me.put({ ...ten, expectedVersion: 0 });
    assert.equal(created.status, 200);
    assert.equal(created.body.version, 1);
    assert.deepEqual(created.body.saveFirst, {
      ...ten,
      since: today(),
      progress: { windowFrom: today(), windowTo: today(), due: 0, contributed: 0, pending: 0 },
    });
    assert.deepEqual((await me.profile()).saveFirst, created.body.saveFirst);

    // Cambiar solo el valor no mueve `since` (R3); repetirlo con la versión vieja responde igual.
    await me.since(10);
    const fifteen = { ...ten, value: 15, expectedVersion: 1 };
    const changed = await me.put(fifteen);
    assert.equal(changed.body.version, 2);
    assert.equal(changed.body.saveFirst.since, addDays(today(), -10));
    assert.deepEqual((await me.put(fifteen)).body, changed.body);
    // Otro cambio con la versión vieja choca y no guarda.
    const stale = await me.put({ ...fifteen, value: 20 });
    assert.deepEqual([stale.status, stale.body.error.code], [409, 'PROFILE_CHANGED']);
    assert.equal((await me.put({ active: false, expectedVersion: 1 })).status, 409);
    assert.deepEqual((await me.profile()).saveFirst, changed.body.saveFirst);

    // A valor fijo, con la meta en mayúsculas: sigue siendo la misma meta.
    const fixed = await me.put({ active: true, mode: 'fixed', value: 5000.504, metaId: goal.toUpperCase() });
    assert.deepEqual([fixed.body.saveFirst.mode, fixed.body.saveFirst.value], ['fixed', 5000.5]);
    assert.equal(fixed.body.saveFirst.since, addDays(today(), -10));

    // Cambiar de meta empieza hoy.
    const moved = await me.put({ ...ten, metaId: second });
    assert.deepEqual([moved.body.saveFirst.metaId, moved.body.saveFirst.since], [second, today()]);

    // Apagar conserva lo elegido, sin progreso; repetirlo no sube la versión.
    await me.since(10);
    const off = await me.put({ active: false, expectedVersion: 4 });
    assert.equal(off.body.version, 5);
    assert.deepEqual(off.body.saveFirst, {
      ...ten,
      active: false,
      metaId: second,
      since: addDays(today(), -10),
      progress: null,
    });
    assert.equal((await me.put({ active: false, expectedVersion: 4 })).body.version, 5);
    // Volver a activar empieza hoy, aunque sea la misma meta.
    const again = await me.put({ ...ten, metaId: second });
    assert.deepEqual([again.body.saveFirst.since, again.body.version], [today(), 6]);

    // Lo demás del perfil no se toca, y guardar el perfil no toca esto.
    await me.ok('PUT', '/money-profile', { incomeType: 'fecha_fija', payDays: [30], balance: 500000 });
    const both = await me.profile();
    assert.deepEqual([both.payDays, both.saveFirst], [[30], again.body.saveFirst]);
    await me.put({ ...ten, metaId: second, value: 12 });
    const kept = await me.profile();
    assert.deepEqual([kept.incomeType, kept.payDays, kept.balance], ['fecha_fija', [30], 500000]);
  });
});

test('B17-1 §9: dos toques a la vez guardan una vez; dos celulares distintos, uno choca', options, async () => {
  await withApi(async (newPerson) => {
    const me = await newPerson();
    const body = { active: true, mode: 'percent', value: 10, metaId: await me.goal(), expectedVersion: 0 };
    await me.put(body);
    const change = { ...body, value: 15, expectedVersion: 1 };
    const taps = await Promise.all([1, 2, 3, 4].map(() => me.put(change)));
    assert.deepEqual(taps.map((r) => [r.status, r.body.version]), Array(4).fill([200, 2]));
    const phones = await Promise.all([20, 30].map((value) => me.put({ ...change, value, expectedVersion: 2 })));
    assert.deepEqual(phones.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await me.profile()).version, 3);
  });
});

test('B17-1 §7: si borran la meta mientras se guarda, 404 y no queda nada', options, async () => {
  await withApi(async (newPerson) => {
    const me = await newPerson();
    const goal = await me.goal();
    const client = await pool.connect();
    try {
      // La borran en otra conexión y todavía no confirman: la revisión la ve, el guardado espera.
      await client.query('BEGIN');
      await client.query('DELETE FROM vacas WHERE id = $1', [goal]);
      const saving = me.put({ active: true, mode: 'percent', value: 10, metaId: goal });
      for (let i = 0; i < 100; i++) {
        const { rowCount } = await q(
          `SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'INSERT INTO perfiles_financieros%'`,
        );
        if (rowCount > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await client.query('COMMIT');
      assert.equal((await saving).status, 404);
    } finally {
      client.release();
    }
    assert.equal((await me.profile()).saveFirst, null);
  });
});

test('B17-1 R9 y R10: lo aportado no se resta dos veces y el libre nunca queda negativo por ahorrar', options, async () => {
  await withApi(async (newPerson) => {
    const me = await newPerson();
    await me.ok('PUT', '/money-profile', { incomeType: 'sin_fecha', payDays: [], balance: null });
    await me.income(1000000); // anotado antes de activar, el mismo día: cuenta (R3)
    const plan = await me.ok('GET', '/money-profile/plan');
    assert.deepEqual(brief(await me.free()), ['ok', 1000000, 0, []]);

    const goal = await me.goal();
    await me.put({ active: true, mode: 'percent', value: 10, metaId: goal });
    assert.deepEqual(brief(await me.free()), ['ok', 900000, 100000, []]);
    // `/plan` sigue igual: nadie más resta el apartado (R1).
    assert.deepEqual(await me.ok('GET', '/money-profile/plan'), plan);

    // Aportar una parte, el resto y borrar: el libre no se mueve (A04, A03 y de vuelta a A02).
    const part = await me.contribute(goal, 40000);
    assert.deepEqual(brief(await me.free()), ['ok', 900000, 60000, []]);
    assert.deepEqual((await me.profile()).saveFirst.progress, {
      windowFrom: today(),
      windowTo: today(),
      due: 100000,
      contributed: 40000,
      pending: 60000,
    });
    const rest = await me.contribute(goal, 60000);
    assert.deepEqual(brief(await me.free()), ['ok', 900000, 0, []]);
    await me.ok('DELETE', `/vacas/${goal}/contributions/${rest.contribution.id}`);
    assert.deepEqual(brief(await me.free()), ['ok', 900000, 60000, []]);
    await me.ok('DELETE', `/vacas/${goal}/contributions/${part.contribution.id}`);
    assert.deepEqual(brief(await me.free()), ['ok', 900000, 100000, []]);
    // Aportar de más baja solo la diferencia (A05), y borrarlo la devuelve.
    const more = await me.contribute(goal, 150000);
    assert.deepEqual(brief(await me.free()), ['ok', 850000, 0, []]);
    await me.ok('DELETE', `/vacas/${goal}/contributions/${more.contribution.id}`);
    assert.deepEqual(brief(await me.free()), ['ok', 900000, 100000, []]);
    // Aportar a otra meta no es apartar para esta (DA7).
    const elsewhere = await me.contribute(await me.goal(), 50000);
    assert.deepEqual(brief(await me.free()), ['ok', 850000, 100000, []]);
    await me.ok('DELETE', `/vacas/${elsewhere.vaca.id}/contributions/${elsewhere.contribution.id}`);

    // Con una deuda que deja solo 40.000, baja hasta ahí y lo dice (A06, A22 y A24).
    const debt = await me.ok('POST', '/debts', { kind: 'payable', person: 'Juan', amount: 960000, dueDate: today() });
    assert.deepEqual(brief(await me.free()), ['ok', 0, 40000, ['save_first_reduced']]);
    assert.equal((await me.profile()).saveFirst.progress.pending, 100000);
    const possible = await me.contribute(goal, 40000);
    assert.deepEqual(brief(await me.free()), ['ok', 0, 0, ['save_first_reduced']]);
    await me.ok('DELETE', `/vacas/${goal}/contributions/${possible.contribution.id}`);
    await me.contribute(goal, 60000);
    assert.deepEqual(brief(await me.free()), ['negative', -20000, 0, ['save_first_reduced']]);

    // Sin saber cómo le entra la plata no hay cifra del libre, pero el progreso sí sale (A17).
    await me.ok('DELETE', `/debts/${debt.id}`);
    await q('UPDATE perfiles_financieros SET tipo_ingreso = NULL WHERE usuario_id = $1', [me.id]);
    const unknown = await me.call('GET', '/liquidity/free');
    assert.deepEqual(brief(unknown.body), ['missing_data', null, null, []]);
    assert.equal(unknown.headers.get('cache-control'), 'private, no-store');
    assert.equal((await me.profile()).saveFirst.progress.pending, 40000);
  });
});

test('B17-1 R4 a R7: qué ingresos y qué aportes cuentan', options, async () => {
  await withApi(async (newPerson) => {
    const me = await newPerson();
    const other = await newPerson();
    const goal = await me.goal();
    await other.insertIncome('9000000', today());
    await me.put({ active: true, mode: 'percent', value: 15, metaId: goal });
    await me.since(60);
    const progress = async () => (await me.profile()).saveFirst.progress;
    const day = (n) => addDays(today(), n);

    // Hace 30 días cuenta y hace 31 no; lo futuro tampoco. El 15 % de 333.333,33 se corta en 49.999,99 (A09).
    await me.insertIncome('777777', day(-31));
    await me.insertIncome('888888', day(1));
    assert.equal((await progress()).due, 0);
    await me.insertIncome('333333.33', day(-30));
    assert.deepEqual(await progress(), {
      windowFrom: day(-30),
      windowTo: today(),
      due: 49999.99,
      contributed: 0,
      pending: 49999.99,
    });

    // Lo que le pagan de una cuenta «me deben» es plata que vuelve: ni el abono ni el pago completo cuentan (R4.3).
    const lent = (amount) => me.ok('POST', '/debts', { kind: 'receivable', person: 'Ana', amount, dueDate: today() });
    const loan = await lent(200000);
    await me.ok('POST', `/debts/${loan.id}/payments`, { amount: 50000, createTransaction: true });
    const whole = await lent(100000);
    await me.ok('POST', `/debts/${whole.id}/settle`, { createTransaction: true });
    const incomes = await q(
      "SELECT count(*)::int AS n FROM transacciones WHERE usuario_id = $1 AND tipo = 'ingreso' AND deleted_at IS NULL",
      [me.id],
    );
    assert.equal(incomes.rows[0].n, 5, 'los dos cobros sí quedaron como ingresos');
    assert.equal((await progress()).due, 49999.99);

    // Un ingreso borrado deja de contar.
    const { transaction: extra } = await me.income(100000);
    assert.equal((await progress()).due, 64999.99);
    await me.ok('DELETE', `/transactions/${extra.id}`);
    assert.equal((await progress()).due, 49999.99);

    // Un aporte de antes de la ventana llena la meta, pero no cuenta como apartado (R7).
    await me.contribute(goal, 30000, day(-31));
    await me.contribute(goal, 10000, day(-30));
    const p = await progress();
    assert.deepEqual([p.due, p.contributed, p.pending], [49999.99, 10000, 39999.99]);

    // El valor fijo toca por cada ingreso, sin pasar del ingreso (A08).
    await me.insertIncome('30000', today());
    await me.put({ active: true, mode: 'fixed', value: 50000, metaId: goal });
    assert.equal((await progress()).due, 80000);
  });
});

test('B17-1 R8 y R11: meta casi llena, llena, borrada o en otra moneda', options, async () => {
  await withApi(async (newPerson) => {
    const me = await newPerson();
    await me.ok('PUT', '/money-profile', { incomeType: 'sin_fecha', payDays: [], balance: null });
    await me.income(1000000);
    const goal = await me.goal(50000);
    await me.put({ active: true, mode: 'percent', value: 10, metaId: goal });
    assert.deepEqual(brief(await me.free()), ['ok', 950000, 50000, []]); // solo lo que le falta (A13)
    // Un aporte borrado deja de llenar la meta: vuelve a faltar todo.
    const undone = await me.contribute(goal, 30000);
    await me.ok('DELETE', `/vacas/${goal}/contributions/${undone.contribution.id}`);
    assert.deepEqual(brief(await me.free()), ['ok', 950000, 50000, []]);
    await me.contribute(goal, 70000); // la pasa
    assert.deepEqual(brief(await me.free()), ['ok', 930000, 0, []]);
    const { due, contributed, pending } = (await me.profile()).saveFirst.progress;
    assert.deepEqual([due, contributed, pending], [50000, 70000, 0]); // A27

    const paused = async () => {
      const f = brief(await me.free());
      const { active, progress } = (await me.profile()).saveFirst;
      assert.deepEqual([f.slice(2), active, progress], [[0, ['save_first_paused']], true, null]);
    };
    await q("UPDATE vacas SET moneda = 'USD' WHERE id = $1", [goal]);
    await paused();
    await q('UPDATE vacas SET moneda = NULL WHERE id = $1', [goal]);
    await paused();
    await q("UPDATE vacas SET moneda = 'COP' WHERE id = $1", [goal]);
    assert.deepEqual(brief(await me.free())[3], []);
    // Borrada por la ruta real: la configuración queda sin meta y se puede apagar o cambiar.
    await me.ok('DELETE', `/vacas/${goal}`);
    await paused();
    assert.equal((await me.profile()).saveFirst.metaId, null);
    const next = await me.put({ active: true, mode: 'percent', value: 10, metaId: await me.goal() });
    assert.equal(next.body.saveFirst.progress.pending, 100000);
    await me.ok('DELETE', `/vacas/${next.body.saveFirst.metaId}`);
    assert.equal((await me.put({ active: false })).body.saveFirst.active, false);
    assert.deepEqual(brief(await me.free())[3], []); // apagado: sin aviso
  });
});

test('parche 049: la base no acepta una configuración a medias', options, async () => {
  await withApi(async (newPerson) => {
    const me = await newPerson();
    await q('INSERT INTO perfiles_financieros (usuario_id) VALUES ($1)', [me.id]);
    const set = (sql) => q(`UPDATE perfiles_financieros SET ${sql} WHERE usuario_id = $1`, [me.id]);
    for (const bad of [
      'apartar_activo = true',
      "apartar_modo = 'porcentaje'",
      "apartar_modo = 'porcentaje', apartar_valor = 10",
      "apartar_modo = 'porcentaje', apartar_valor = 101, apartar_desde = '2026-12-01'",
      "apartar_modo = 'porcentaje', apartar_valor = 10.5, apartar_desde = '2026-12-01'",
      "apartar_modo = 'fijo', apartar_valor = 0, apartar_desde = '2026-12-01'",
      "apartar_modo = 'otro', apartar_valor = 10, apartar_desde = '2026-12-01'",
    ])
      await assert.rejects(set(bad), { code: '23514' }, bad);
    await set("apartar_activo = true, apartar_modo = 'fijo', apartar_valor = 0.01, apartar_desde = '2026-12-01'");
  });
});
