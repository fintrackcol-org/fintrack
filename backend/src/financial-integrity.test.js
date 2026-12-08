import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from './app.js';
import { createVerifiedSession } from './verified-session.helper.js';
import { pool } from './config/db.js';

// Integridad financiera (auditoría del 7-dic-2026, RIN-008 a RIN-012). Corren contra PostgreSQL real:
// las fallas a mitad de camino se provocan con un trigger de verdad, no con dobles. Cada prueba
// lleva el id de la matriz RINDE_FINANCIAL_INTEGRITY_TEST_MATRIX.csv.
const { rows } = await pool.query("SELECT to_regclass('public.vaca_aportes') AS tabla");
const options = {
  skip: rows[0].tabla ? false : 'Esquema no aplicado: ejecuta db/init/*.sql sobre la base de datos',
};

const TEST_DOMAIN = '@integridad-test.fintrack.test';
/** Nota o descripción que hace fallar el trigger de prueba. */
const FAIL_MARK = '__falla_prueba__';

after(async () => {
  if (!options.skip) {
    for (const table of ['vaca_aportes', 'negocio_movimientos']) {
      await pool.query(`DROP TRIGGER IF EXISTS prueba_falla ON ${table}`);
    }
    await pool.query('DROP FUNCTION IF EXISTS prueba_falla()');
    const mine = `SELECT id FROM usuarios WHERE email LIKE $1`;
    await pool.query(
      `DELETE FROM vacas WHERE id IN (SELECT vaca_id FROM vaca_miembros WHERE usuario_id IN (${mine}))`,
      [`%${TEST_DOMAIN}`],
    );
    await pool.query(
      `DELETE FROM negocios WHERE id IN (SELECT negocio_id FROM negocio_socios WHERE usuario_id IN (${mine}))`,
      [`%${TEST_DOMAIN}`],
    );
    await pool.query('DELETE FROM usuarios WHERE email LIKE $1', [`%${TEST_DOMAIN}`]);
  }
  await pool.end();
});

/**
 * Levanta la app, ejecuta `fn` con un cliente JSON y cierra el servidor.
 * @param {(api: (path: string, init?: { method?: string, body?: unknown, token?: string, headers?: object }) => Promise<{ status: number, body: any }>) => Promise<void>} fn
 * @returns {Promise<void>}
 */
async function withApi(fn) {
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = async (path, { method = 'GET', body, token, headers = {} } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  try {
    await fn(api);
  } finally {
    server.close();
  }
}

/** @returns {Promise<{ token: string, id: string }>} */
async function newUser() {
  const session = await createVerifiedSession({
    email: `u-${randomUUID()}${TEST_DOMAIN}`,
    password: 'clave-segura-1',
  });
  return { token: session.accessToken, id: session.user.id };
}

/** @returns {string} Hoy en Bogotá (AAAA-MM-DD), la zona por defecto de los usuarios. */
function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
}

/**
 * Hace fallar los INSERT en `table` cuyo `column` sea FAIL_MARK: un error real de PostgreSQL a mitad
 * de una operación compuesta.
 * @param {'vaca_aportes'|'negocio_movimientos'} table
 * @param {'nota'|'descripcion'} column
 * @returns {Promise<void>}
 */
async function failInsertsOn(table, column) {
  await pool.query(`CREATE OR REPLACE FUNCTION prueba_falla() RETURNS trigger AS $$
    BEGIN
      IF to_jsonb(NEW) ->> '${column}' = '${FAIL_MARK}' THEN RAISE EXCEPTION 'falla de prueba'; END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql`);
  await pool.query(`DROP TRIGGER IF EXISTS prueba_falla ON ${table}`);
  await pool.query(
    `CREATE TRIGGER prueba_falla BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION prueba_falla()`,
  );
}

/**
 * Movimientos de un usuario (borrados o no) con ese `local_id`.
 * @param {string} userId
 * @param {string} localId
 * @returns {Promise<number>}
 */
async function movementsWithLocalId(userId, localId) {
  const { rows: found } = await pool.query(
    'SELECT count(*)::int AS n FROM transacciones WHERE usuario_id = $1 AND local_id = $2',
    [userId, localId],
  );
  return found[0].n;
}

/**
 * Crea una vaca y mete a `others` con el código.
 * @returns {Promise<string>} Id de la vaca.
 */
async function vacaWith(api, owner, others = [], body = {}) {
  const created = await api('/vacas', {
    method: 'POST',
    token: owner.token,
    body: { name: 'Paseo', goal: 1_000_000, ...body },
  });
  assert.equal(created.status, 201);
  for (const other of others) {
    const joined = await api('/vacas/join', {
      method: 'POST',
      token: other.token,
      body: { code: created.body.code },
    });
    assert.equal(joined.status, 201, JSON.stringify(joined.body));
  }
  return created.body.id;
}

/**
 * Crea una deuda por la API.
 * @param {Function} api
 * @param {{token: string}} user
 * @param {number} [amount]
 * @param {string} [kind]
 * @returns {Promise<string>} Id de una deuda nueva.
 */
async function newDebt(api, user, amount = 100_000, kind = 'payable') {
  const res = await api('/debts', {
    method: 'POST',
    token: user.token,
    body: { kind, person: 'Juan', amount },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id;
}

/* ---------- RIN-008: atomicidad ---------- */

test('FI-02 aporte a una vaca que falla a mitad de camino no deja el gasto suelto', options, async () => {
  await withApi(async (api) => {
    const owner = await newUser();
    const vacaId = await vacaWith(api, owner);
    await failInsertsOn('vaca_aportes', 'nota');
    const localId = randomUUID();
    const res = await api(`/vacas/${vacaId}/contributions`, {
      method: 'POST',
      token: owner.token,
      body: { amount: 50_000, date: today(), note: FAIL_MARK, localId },
    });
    await pool.query('DROP TRIGGER IF EXISTS prueba_falla ON vaca_aportes');
    assert.equal(res.status, 500);
    assert.equal(await movementsWithLocalId(owner.id, `vaca-${localId}`), 0, 'quedó un gasto sin aporte');

    // El reintento con el mismo localId, ya sin la falla, deja exactamente un aporte y un gasto.
    const retry = await api(`/vacas/${vacaId}/contributions`, {
      method: 'POST',
      token: owner.token,
      body: { amount: 50_000, date: today(), note: 'ok', localId },
    });
    assert.equal(retry.status, 201, JSON.stringify(retry.body));
    assert.equal(await movementsWithLocalId(owner.id, `vaca-${localId}`), 1);
    assert.equal(retry.body.vaca.total, 50_000);
  });
});

test('FI-02b aporte sin localId que falla no deja el gasto suelto', options, async () => {
  await withApi(async (api) => {
    const owner = await newUser();
    const vacaId = await vacaWith(api, owner);
    await failInsertsOn('vaca_aportes', 'nota');
    const res = await api(`/vacas/${vacaId}/contributions`, {
      method: 'POST',
      token: owner.token,
      body: { amount: 30_000, date: today(), note: FAIL_MARK },
    });
    await pool.query('DROP TRIGGER IF EXISTS prueba_falla ON vaca_aportes');
    assert.equal(res.status, 500);
    const { rows: left } = await pool.query(
      "SELECT count(*)::int AS n FROM transacciones WHERE usuario_id = $1 AND local_id LIKE 'vaca-%'",
      [owner.id],
    );
    assert.equal(left[0].n, 0);
  });
});

test('FI-03 aportes simultáneos de varios participantes: el total cuadra con los aportes y los gastos', options, async () => {
  await withApi(async (api) => {
    const owner = await newUser();
    const members = await Promise.all([newUser(), newUser(), newUser(), newUser()]);
    const vacaId = await vacaWith(api, owner, members);
    const everyone = [owner, ...members];
    const results = await Promise.all(
      everyone.flatMap((u, i) => [
        api(`/vacas/${vacaId}/contributions`, {
          method: 'POST',
          token: u.token,
          body: { amount: 10_000 + i, date: today(), localId: randomUUID() },
        }),
        api(`/vacas/${vacaId}/contributions`, {
          method: 'POST',
          token: u.token,
          body: { amount: 1_000, date: today(), localId: randomUUID() },
        }),
      ]),
    );
    for (const r of results) assert.equal(r.status, 201, JSON.stringify(r.body));
    const detail = await api(`/vacas/${vacaId}`, { token: owner.token });
    const expected = everyone.reduce((sum, _u, i) => sum + 10_000 + i + 1_000, 0);
    assert.equal(detail.body.total, expected);
    const { rows: sums } = await pool.query(
      `SELECT sum(a.monto)::float8 AS aportes, sum(t.monto)::float8 AS gastos, count(*)::int AS n
       FROM vaca_aportes a JOIN transacciones t ON t.id = a.transaccion_id AND t.deleted_at IS NULL
       WHERE a.vaca_id = $1 AND a.deleted_at IS NULL`,
      [vacaId],
    );
    assert.deepEqual(sums[0], { aportes: expected, gastos: expected, n: everyone.length * 2 });
  });
});

test('FI-09 el mismo aporte enviado dos veces a la vez queda una sola vez', options, async () => {
  await withApi(async (api) => {
    const owner = await newUser();
    const vacaId = await vacaWith(api, owner);
    const body = { amount: 25_000, date: today(), localId: randomUUID() };
    const send = () => api(`/vacas/${vacaId}/contributions`, { method: 'POST', token: owner.token, body });
    const replies = await Promise.all([send(), send(), send()]);
    for (const r of replies) assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
    assert.equal(await movementsWithLocalId(owner.id, `vaca-${body.localId}`), 1);
    const detail = await api(`/vacas/${vacaId}`, { token: owner.token });
    assert.equal(detail.body.total, 25_000);
  });
});

test('FI-18 retiro de un negocio que falla a mitad de camino no deja el ingreso suelto', options, async () => {
  await withApi(async (api) => {
    const owner = await newUser();
    const business = await api('/businesses', { method: 'POST', token: owner.token, body: { name: 'Tienda' } });
    await api(`/businesses/${business.body.id}/movements`, {
      method: 'POST',
      token: owner.token,
      body: { kind: 'sale', amount: 300_000, description: 'Ventas' },
    });
    await failInsertsOn('negocio_movimientos', 'descripcion');
    const localId = randomUUID();
    const res = await api(`/businesses/${business.body.id}/withdrawals`, {
      method: 'POST',
      token: owner.token,
      body: { amount: 100_000, note: FAIL_MARK, localId },
    });
    await pool.query('DROP TRIGGER IF EXISTS prueba_falla ON negocio_movimientos');
    assert.equal(res.status, 500);
    assert.equal(await movementsWithLocalId(owner.id, `retiro-${localId}`), 0, 'quedó un ingreso sin retiro');
  });
});

/* ---------- RIN-009: movimientos vinculados ---------- */

test('FI-04 el gasto de un aporte no cambia de monto ni se borra desde Movimientos; la descripción sí', options, async () => {
  await withApi(async (api) => {
    const owner = await newUser();
    const vacaId = await vacaWith(api, owner);
    const made = await api(`/vacas/${vacaId}/contributions`, {
      method: 'POST',
      token: owner.token,
      body: { amount: 50_000, date: today(), localId: randomUUID() },
    });
    const txId = made.body.transaction.id;
    assert.deepEqual(made.body.transaction.link, { kind: 'vaca_contribution', id: made.body.contribution.id, parentId: vacaId });

    const edit = await api(`/transactions/${txId}`, { method: 'PUT', token: owner.token, body: { amount: 5_000 } });
    assert.equal(edit.status, 409);
    assert.equal(edit.body.error.code, 'LINKED_MOVEMENT');
    const remove = await api(`/transactions/${txId}`, { method: 'DELETE', token: owner.token });
    assert.equal(remove.status, 409);

    const rename = await api(`/transactions/${txId}`, {
      method: 'PUT',
      token: owner.token,
      body: { description: 'Aporte del paseo' },
    });
    assert.equal(rename.status, 200, JSON.stringify(rename.body));

    const detail = await api(`/vacas/${vacaId}`, { token: owner.token });
    assert.equal(detail.body.total, 50_000);
    const tx = await api(`/transactions/${txId}`, { token: owner.token });
    assert.equal(tx.body.amount, 50_000);

    // Borrar el aporte desde la meta sí borra su gasto.
    const undo = await api(`/vacas/${vacaId}/contributions/${made.body.contribution.id}`, {
      method: 'DELETE',
      token: owner.token,
    });
    assert.equal(undo.status, 200, JSON.stringify(undo.body));
    assert.equal((await api(`/transactions/${txId}`, { token: owner.token })).status, 404);
  });
});

test('FI-05 el movimiento de un abono y el de saldar no se editan ni se borran por separado', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const debtId = await newDebt(api, me, 100_000);
    const paid = await api(`/debts/${debtId}/payments`, {
      method: 'POST',
      token: me.token,
      body: { amount: 30_000, createTransaction: true },
    });
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    const txId = paid.body.transaction.id;
    assert.equal(paid.body.transaction.link.kind, 'debt_payment');
    assert.equal(paid.body.transaction.link.parentId, debtId);

    for (const req of [
      { method: 'PUT', body: { amount: 1_000 } },
      { method: 'PUT', body: { type: 'ingreso' } },
      { method: 'PUT', body: { date: '2020-01-01' } },
      { method: 'DELETE' },
    ]) {
      const res = await api(`/transactions/${txId}`, { ...req, token: me.token });
      assert.equal(res.status, 409, `${req.method} ${JSON.stringify(req.body)}`);
      assert.equal(res.body.error.code, 'LINKED_MOVEMENT');
    }

    const settled = await api(`/debts/${debtId}/settle`, {
      method: 'POST',
      token: me.token,
      body: { createTransaction: true },
    });
    assert.equal(settled.status, 200, JSON.stringify(settled.body));
    assert.equal(settled.body.transaction.link.kind, 'debt_settlement');
    const del = await api(`/transactions/${settled.body.transaction.id}`, { method: 'DELETE', token: me.token });
    assert.equal(del.status, 409);
  });
});

test('FI-05b la sincronización sin conexión tampoco cambia el monto de un movimiento vinculado, y el resto del lote sí entra', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const debtId = await newDebt(api, me, 80_000);
    const paid = await api(`/debts/${debtId}/payments`, {
      method: 'POST',
      token: me.token,
      body: { amount: 20_000, createTransaction: true },
    });
    const tx = paid.body.transaction;
    const [changeId, deleteId, createId] = [randomUUID(), randomUUID(), randomUUID()];
    const res = await api('/sync/batch', {
      method: 'POST',
      token: me.token,
      body: {
        lastSyncedAt: new Date(Date.now() + 60_000).toISOString(),
        operations: [
          { op: 'update', localId: changeId, serverId: tx.id, updatedAt: new Date().toISOString(), transaction: { amount: 1 } },
          { op: 'delete', localId: deleteId, serverId: tx.id, updatedAt: new Date().toISOString() },
          {
            op: 'create',
            localId: createId,
            updatedAt: new Date().toISOString(),
            transaction: { amount: 5_000, type: 'gasto', description: 'Almuerzo', date: today() },
          },
        ],
      },
    });
    // Un 409 de todo el lote dejaba trabada para siempre la cola de la web, que no conoce `link`.
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(
      res.body.conflicts.map((c) => [c.localId, c.resolution]),
      [[changeId, 'server_wins'], [deleteId, 'server_wins']],
    );
    assert.deepEqual(
      res.body.notices.filter((n) => n.code === 'linkedMovement').map((n) => n.localId),
      [changeId, deleteId],
    );
    assert.deepEqual(res.body.synced.map((s) => s.localId), [createId]);
    const after = await api(`/transactions/${tx.id}`, { token: me.token });
    assert.equal(after.body.amount, 20_000);
    assert.equal(after.body.deletedAt, null);
  });
});

test('FI-19 el ingreso de un retiro de negocio no se edita ni se borra desde Movimientos', options, async () => {
  await withApi(async (api) => {
    const owner = await newUser();
    const business = await api('/businesses', { method: 'POST', token: owner.token, body: { name: 'Tienda 2' } });
    const out = await api(`/businesses/${business.body.id}/withdrawals`, {
      method: 'POST',
      token: owner.token,
      body: { amount: 40_000, localId: randomUUID() },
    });
    assert.equal(out.status, 201, JSON.stringify(out.body));
    assert.equal(out.body.transaction.link.kind, 'business_withdrawal');
    const edit = await api(`/transactions/${out.body.transaction.id}`, {
      method: 'PUT',
      token: owner.token,
      body: { amount: 1 },
    });
    assert.equal(edit.status, 409);
  });
});

test('FI-23 dos gastos legítimos iguales (mismo monto y descripción) se guardan los dos', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const body = { amount: 3_500, description: 'Tinto', type: 'gasto', date: today(), category: 'alimentacion' };
    const a = await api('/transactions', { method: 'POST', token: me.token, body: { ...body, localId: randomUUID() } });
    const b = await api('/transactions', { method: 'POST', token: me.token, body: { ...body, localId: randomUUID() } });
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);
    assert.notEqual(a.body.transaction.id, b.body.transaction.id);
    assert.equal(a.body.transaction.link, null);
  });
});

/* ---------- RIN-010: concurrencia en deudas ---------- */

test('FI-06 saldar mientras entra otro abono: abonos más el movimiento al saldar suman exactamente la deuda', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const debtId = await newDebt(api, me, 100_000);
    // Otra petición tiene la cuenta bloqueada y está metiendo un abono de 30.000 que aún no confirma.
    const other = await pool.connect();
    try {
      await other.query('BEGIN');
      await other.query('SELECT 1 FROM cuentas_personales WHERE id = $1 FOR UPDATE', [debtId]);
      await other.query(
        'INSERT INTO abonos_cuenta (cuenta_id, usuario_id, monto, fecha) VALUES ($1, $2, 30000, $3)',
        [debtId, me.id, today()],
      );
      const settling = api(`/debts/${debtId}/settle`, {
        method: 'POST',
        token: me.token,
        body: { createTransaction: true },
      });
      await new Promise((r) => setTimeout(r, 300));
      await other.query('COMMIT');
      const settled = await settling;
      assert.equal(settled.status, 200, JSON.stringify(settled.body));
      assert.equal(settled.body.transaction.amount, 70_000, 'el movimiento al saldar debe ser solo lo que faltaba');
    } finally {
      other.release();
    }
  });
});

test('FI-06b editar el monto de la deuda por debajo de lo abonado se rechaza aunque el abono llegue a la vez', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const debtId = await newDebt(api, me, 100_000);
    const other = await pool.connect();
    try {
      await other.query('BEGIN');
      await other.query('SELECT 1 FROM cuentas_personales WHERE id = $1 FOR UPDATE', [debtId]);
      await other.query(
        'INSERT INTO abonos_cuenta (cuenta_id, usuario_id, monto, fecha) VALUES ($1, $2, 60000, $3)',
        [debtId, me.id, today()],
      );
      const editing = api(`/debts/${debtId}`, { method: 'PUT', token: me.token, body: { amount: 50_000 } });
      await new Promise((r) => setTimeout(r, 300));
      await other.query('COMMIT');
      const edited = await editing;
      assert.equal(edited.status, 422, JSON.stringify(edited.body));
    } finally {
      other.release();
    }
  });
});

test('FI-24 crear la misma deuda dos veces con la misma Idempotency-Key deja una sola', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const key = randomUUID();
    const body = { kind: 'receivable', person: 'Ana', amount: 45_000 };
    const send = () => api('/debts', { method: 'POST', token: me.token, body, headers: { 'Idempotency-Key': key } });
    const [a, b] = await Promise.all([send(), send()]);
    assert.ok([200, 201].includes(a.status) && [200, 201].includes(b.status), `${a.status} ${b.status}`);
    assert.equal(a.body.id, b.body.id);
    const { rows: n } = await pool.query('SELECT count(*)::int AS n FROM cuentas_personales WHERE usuario_id = $1', [me.id]);
    assert.equal(n[0].n, 1);
  });
});

/* ---------- RIN-011: Mi plata y la cola sin conexión ---------- */

test('FI-07 un gasto anotado sin conexión antes de corregir el saldo no se descuenta otra vez al subir', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const set = await api('/money-profile', {
      method: 'PUT',
      token: me.token,
      body: { incomeType: 'sin_fecha', balance: 500_000, resetBalance: true },
    });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    const before = (await api('/money-profile', { token: me.token })).body.money;

    // Se anotó hace una hora (antes de la corrección) y llega ahora.
    const late = await api('/transactions', {
      method: 'POST',
      token: me.token,
      body: { amount: 20_000, description: 'Almuerzo', type: 'gasto', date: today(), category: 'alimentacion', localId: randomUUID(), pendingMs: 60 * 60 * 1000 },
    });
    assert.equal(late.status, 201, JSON.stringify(late.body));
    assert.equal((await api('/money-profile', { token: me.token })).body.money, before, 'se descontó dos veces');

    // Uno anotado después de la corrección sí se descuenta.
    await api('/transactions', {
      method: 'POST',
      token: me.token,
      body: { amount: 10_000, description: 'Bus', type: 'gasto', date: today(), category: 'transporte', localId: randomUUID(), pendingMs: 0 },
    });
    assert.equal((await api('/money-profile', { token: me.token })).body.money, before - 10_000);

    // Una app vieja (sin pendingMs) sigue como antes: cuenta desde que llega.
    await api('/transactions', {
      method: 'POST',
      token: me.token,
      body: { amount: 5_000, description: 'Pan', type: 'gasto', date: today(), category: 'alimentacion', localId: randomUUID() },
    });
    assert.equal((await api('/money-profile', { token: me.token })).body.money, before - 15_000);
  });
});

test('FI-07b pendingMs fuera de rango se rechaza', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    for (const pendingMs of [-1, 1.5, 'x', 400 * 24 * 60 * 60 * 1000]) {
      const res = await api('/transactions', {
        method: 'POST',
        token: me.token,
        body: { amount: 1_000, description: 'x', type: 'gasto', date: today(), category: 'alimentacion', pendingMs },
      });
      assert.equal(res.status, 422, String(pendingMs));
    }
  });
});

/* ---------- RIN-012: moneda ---------- */

test('FI-11 no se cambia la moneda principal con saldo inicial, deudas o metas guardadas', options, async () => {
  await withApi(async (api) => {
    const withBalance = await newUser();
    await api('/money-profile', { method: 'PUT', token: withBalance.token, body: { incomeType: 'sin_fecha', balance: 2_000_000 } });
    const res = await api('/users/me', { method: 'PATCH', token: withBalance.token, body: { currency: 'USD' } });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'CURRENCY_LOCKED');

    const withDebt = await newUser();
    await newDebt(api, withDebt);
    assert.equal((await api('/users/me', { method: 'PATCH', token: withDebt.token, body: { currency: 'USD' } })).status, 409);

    const withGoal = await newUser();
    await vacaWith(api, withGoal);
    assert.equal((await api('/users/me', { method: 'PATCH', token: withGoal.token, body: { currency: 'USD' } })).status, 409);

    const fresh = await newUser();
    assert.equal((await api('/users/me', { method: 'PATCH', token: fresh.token, body: { currency: 'USD' } })).status, 200);
  });
});

test('FI-10 una vaca en COP no recibe a alguien con otra moneda principal (no se mezclan)', options, async () => {
  await withApi(async (api) => {
    const owner = await newUser();
    const created = await api('/vacas', { method: 'POST', token: owner.token, body: { name: 'Paseo', goal: 500_000 } });
    assert.equal(created.body.currency, 'COP');
    const usd = await newUser();
    await api('/users/me', { method: 'PATCH', token: usd.token, body: { currency: 'USD' } });
    const join = await api('/vacas/join', { method: 'POST', token: usd.token, body: { code: created.body.code } });
    assert.equal(join.status, 409, JSON.stringify(join.body));
    assert.equal(join.body.error.code, 'CURRENCY_MISMATCH');
  });
});

test('FI-10b un socio con otra moneda no entra a un negocio en COP', options, async () => {
  await withApi(async (api) => {
    const owner = await newUser();
    const business = await api('/businesses', { method: 'POST', token: owner.token, body: { name: 'Tienda 3' } });
    const usd = await newUser();
    await api('/users/me', { method: 'PATCH', token: usd.token, body: { currency: 'USD' } });
    const join = await api('/businesses/join', { method: 'POST', token: usd.token, body: { code: business.body.code } });
    assert.equal(join.status, 409, JSON.stringify(join.body));
    assert.equal(join.body.error.code, 'CURRENCY_MISMATCH');
  });
});

/* ---------- Vacas compartidas ---------- */

test('FI-16 una vaca con aportes de otros no se borra (se perdería su historial)', options, async () => {
  await withApi(async (api) => {
    const owner = await newUser();
    const member = await newUser();
    const vacaId = await vacaWith(api, owner, [member]);
    await api(`/vacas/${vacaId}/contributions`, {
      method: 'POST',
      token: member.token,
      body: { amount: 10_000, date: today(), localId: randomUUID() },
    });
    const res = await api(`/vacas/${vacaId}`, { method: 'DELETE', token: owner.token });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'HAS_CONTRIBUTIONS');

    // Sin aportes de otros, sí se borra.
    const alone = await vacaWith(api, owner);
    assert.equal((await api(`/vacas/${alone}`, { method: 'DELETE', token: owner.token })).status, 204);
  });
});

/* ---------- Sincronización ---------- */

test('FI-14 sync: un celular con la hora adelantada no pisa un cambio más nuevo del servidor', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const made = await api('/transactions', {
      method: 'POST',
      token: me.token,
      body: { amount: 10_000, description: 'Mercado', type: 'gasto', date: today(), category: 'alimentacion', localId: randomUUID() },
    });
    const seen = made.body.transaction.updatedAt;
    // Otro dispositivo lo corrige después de que este lo vio.
    await new Promise((r) => setTimeout(r, 20));
    await api(`/transactions/${made.body.transaction.id}`, { method: 'PUT', token: me.token, body: { amount: 12_000 } });
    const res = await api('/sync/batch', {
      method: 'POST',
      token: me.token,
      body: {
        lastSyncedAt: seen,
        operations: [
          { op: 'update', localId: randomUUID(), serverId: made.body.transaction.id, updatedAt: '2030-01-01T00:00:00.000Z', transaction: { amount: 99_000 } },
        ],
      },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.conflicts[0].resolution, 'server_wins');
    assert.equal((await api(`/transactions/${made.body.transaction.id}`, { token: me.token })).body.amount, 12_000);
  });
});

test('FI-10c sync: un gasto en otra moneda creado sin conexión conserva lo pagado y la tasa', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const res = await api('/sync/batch', {
      method: 'POST',
      token: me.token,
      body: {
        lastSyncedAt: null,
        operations: [
          {
            op: 'create',
            localId: randomUUID(),
            transaction: {
              amount: 1, description: 'Taxi en Miami', type: 'gasto', date: today(), category: 'transporte',
              original: { currency: 'USD', amount: 20, rate: 4000 },
            },
          },
        ],
      },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const tx = res.body.synced[0].transaction;
    assert.deepEqual(tx.original, { currency: 'USD', amount: 20, rate: 4000 });
    assert.equal(tx.amount, 80_000);
  });
});

test('FI-25 quien sale de la vaca puede corregir el gasto de su aporte; la vaca conserva el aporte', options, async () => {
  await withApi(async (api) => {
    const owner = await newUser();
    const member = await newUser();
    const vacaId = await vacaWith(api, owner, [member]);
    const made = await api(`/vacas/${vacaId}/contributions`, {
      method: 'POST',
      token: member.token,
      body: { amount: 40_000, date: today(), localId: randomUUID() },
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const txId = made.body.transaction.id;

    const left = await api(`/vacas/${vacaId}/members/${member.id}`, { method: 'DELETE', token: member.token });
    assert.equal(left.status, 204, JSON.stringify(left.body));
    // Ya no es miembro: el gasto deja de estar vinculado y se corrige en Movimientos.
    const tx = await api(`/transactions/${txId}`, { token: member.token });
    assert.equal(tx.body.link, null);
    const edit = await api(`/transactions/${txId}`, { method: 'PUT', token: member.token, body: { amount: 30_000 } });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal((await api(`/transactions/${txId}`, { method: 'DELETE', token: member.token })).status, 204);
    // El registro del grupo no se toca.
    const { rows } = await pool.query(
      'SELECT monto::float8 AS amount FROM vaca_aportes WHERE id = $1 AND deleted_at IS NULL',
      [made.body.contribution.id],
    );
    assert.deepEqual(rows, [{ amount: 40_000 }]);
  });
});

test('FI-26 una compra con tarjeta anotada sin conexión antes de ajustar con el banco no se suma otra vez', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const created = await api('/cards', {
      method: 'POST',
      token: me.token,
      body: { network: 'amex', tier: 'blue', last4: '1234', limit: 1_000_000, available: 600_000, paymentDay: 15 },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const cardId = created.body.id;
    // El banco ya muestra la compra de 300.000 que sigue en la cola del teléfono.
    const synced = await api(`/cards/${cardId}/sync-with-bank`, { method: 'POST', token: me.token, body: { available: 300_000 } });
    assert.equal(synced.status, 200, JSON.stringify(synced.body));
    assert.equal(synced.body.card.used, 700_000);
    // La cola sube la compra: se anotó hace un minuto, antes del ajuste.
    const late = await api('/transactions', {
      method: 'POST',
      token: me.token,
      body: { amount: 300_000, description: 'Mercado', type: 'gasto', date: today(), category: 'alimentacion', card: cardId, pendingMs: 60_000 },
    });
    assert.equal(late.status, 201, JSON.stringify(late.body));
    const card = await api(`/cards/${cardId}`, { token: me.token });
    assert.equal(card.body.used, 700_000, 'la compra ya estaba en lo que dijo el banco');
  });
});

test('FI-27 confirmar un pago por confirmar después de corregir el saldo no lo descuenta otra vez', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    // El pago llegó hace una hora; después la persona corrigió el saldo con lo que dice el banco.
    const { rows } = await pool.query(
      `INSERT INTO pagos_por_confirmar (usuario_id, comercio, monto, fecha, llave, created_at)
       VALUES ($1, 'Tienda', 60000, $2, $3, now() - interval '1 hour') RETURNING id`,
      [me.id, today(), randomUUID().replaceAll('-', '').padEnd(64, '0')],
    );
    const set = await api('/money-profile', {
      method: 'PUT',
      token: me.token,
      body: { incomeType: 'sin_fecha', balance: 500_000, resetBalance: true },
    });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    const before = (await api('/money-profile', { token: me.token })).body.money;
    const ok = await api(`/pending-payments/${rows[0].id}/confirm`, {
      method: 'POST',
      token: me.token,
      body: { category: 'alimentacion' },
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal((await api('/money-profile', { token: me.token })).body.money, before, 'se descontó dos veces');
  });
});

test('FI-28 dos «Actualizar con el banco» a la vez dejan un solo «Cargos del banco»', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const created = await api('/cards', {
      method: 'POST',
      token: me.token,
      body: { network: 'amex', tier: 'blue', last4: '4321', limit: 1_000_000, available: 600_000, paymentDay: 15 },
    });
    const cardId = created.body.id;
    // Otra petición tiene la tarjeta tomada mientras llegan los dos ajustes (celular y web).
    const other = await pool.connect();
    try {
      await other.query('BEGIN');
      await other.query('SELECT 1 FROM tarjetas WHERE id = $1 FOR UPDATE', [cardId]);
      const sync = () =>
        api(`/cards/${cardId}/sync-with-bank`, { method: 'POST', token: me.token, body: { available: 400_000 } });
      const both = Promise.all([sync(), sync()]);
      await new Promise((r) => setTimeout(r, 300));
      await other.query('COMMIT');
      const results = await both;
      for (const r of results) assert.equal(r.status, 200, JSON.stringify(r.body));
    } finally {
      other.release();
    }
    const { rows } = await pool.query(
      'SELECT count(*)::int AS n FROM transacciones WHERE usuario_id = $1 AND deleted_at IS NULL',
      [me.id],
    );
    assert.equal(rows[0].n, 1, 'un solo gasto de cargos');
    assert.equal((await api(`/cards/${cardId}`, { token: me.token })).body.used, 600_000);
  });
});

/* ---------- Revisión independiente (8-dic-2026) ---------- */

test('FI-29 borrar un abono mientras se salda la cuenta: espera y no lo saca de una cuenta ya saldada', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const debtId = await newDebt(api, me, 100_000);
    const paid = await api(`/debts/${debtId}/payments`, {
      method: 'POST',
      token: me.token,
      body: { amount: 40_000, createTransaction: true },
    });
    const paymentId = paid.body.payment.id;
    // Otra petición está saldando: tiene la cuenta bloqueada y ya contó el abono de 40.000.
    const other = await pool.connect();
    let removing;
    try {
      await other.query('BEGIN');
      await other.query('SELECT 1 FROM cuentas_personales WHERE id = $1 FOR UPDATE', [debtId]);
      removing = api(`/debts/${debtId}/payments/${paymentId}`, { method: 'DELETE', token: me.token });
      await new Promise((r) => setTimeout(r, 300));
      await other.query('UPDATE cuentas_personales SET saldada_at = now() WHERE id = $1', [debtId]);
      await other.query('COMMIT');
    } finally {
      other.release();
    }
    const removed = await removing;
    assert.equal(removed.status, 404, JSON.stringify(removed.body));
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM abonos_cuenta WHERE id = $1', [paymentId]);
    assert.equal(rows[0].n, 1, 'el abono sigue: la cuenta saldada lo contó');
    const { rows: tx } = await pool.query('SELECT deleted_at FROM transacciones WHERE id = $1', [
      paid.body.transaction.id,
    ]);
    assert.equal(tx[0].deleted_at, null, 'su movimiento también sigue');
  });
});

test('FI-30 el «Cargos del banco» de un ajuste de tarjeta se puede borrar desde Movimientos', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const created = await api('/cards', {
      method: 'POST',
      token: me.token,
      body: { network: 'amex', tier: 'blue', last4: '4321', limit: 1_000_000, available: 600_000, paymentDay: 15 },
    });
    // Un error de digitación: 100.000 en vez de 1.000.000 deja un cargo grande que nadie más deshace.
    await api(`/cards/${created.body.id}/sync-with-bank`, { method: 'POST', token: me.token, body: { available: 100_000 } });
    const { rows } = await pool.query(
      'SELECT id FROM transacciones WHERE usuario_id = $1 AND deleted_at IS NULL',
      [me.id],
    );
    assert.equal(rows.length, 1);
    const charge = await api(`/transactions/${rows[0].id}`, { token: me.token });
    assert.equal(charge.body.link, null);
    const res = await api(`/transactions/${rows[0].id}`, { method: 'DELETE', token: me.token });
    assert.equal(res.status, 204, JSON.stringify(res.body));
  });
});

test('FI-31 borrar una vaca mientras otro miembro aporta: el aporte no se pierde en cascada', options, async () => {
  await withApi(async (api) => {
    const owner = await newUser();
    const member = await newUser();
    const vacaId = await vacaWith(api, owner, [member]);
    // El aporte del otro miembro va a mitad de su transacción (todavía sin confirmar).
    const other = await pool.connect();
    let deleting;
    try {
      await other.query('BEGIN');
      await other.query(
        'INSERT INTO vaca_aportes (vaca_id, usuario_id, monto, fecha) VALUES ($1, $2, 10000, $3)',
        [vacaId, member.id, today()],
      );
      deleting = api(`/vacas/${vacaId}`, { method: 'DELETE', token: owner.token });
      await new Promise((r) => setTimeout(r, 300));
      await other.query('COMMIT');
    } finally {
      other.release();
    }
    const res = await deleting;
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'HAS_CONTRIBUTIONS');
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM vaca_aportes WHERE vaca_id = $1', [vacaId]);
    assert.equal(rows[0].n, 1);
  });
});
