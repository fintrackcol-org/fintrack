import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { createApp } from './app.js';
import { createVerifiedSession } from './verified-session.helper.js';
import { pool, withTransaction } from './config/db.js';
import { env } from './config/env.js';
import { createFreeNumberService } from './services/free-number.service.js';
import { guestFree } from './services/guest-free.service.js';

// B03-2: el número libre contra la base real (contrato B03-1 V1.2, §11 criterios 2 a 4).
const { rows } = await pool.query("SELECT to_regclass('public.compromisos') AS tabla");
const options = {
  skip: rows[0].tabla ? false : 'Esquema no aplicado: ejecuta db/init/*.sql sobre la base de datos',
};

const TEST_DOMAIN = '@free-number-test.fintrack.test';
const CODE = `B3${randomUUID().slice(0, 4)}`.toUpperCase(); // prefijo de los códigos de vaca de estas pruebas
// Hoy fijo: 14-dic-2026 al mediodía en Bogotá. Cobra el 30: horizonte de 16 días.
const service = createFreeNumberService({ now: () => new Date('2026-12-14T17:00:00Z') });

after(async () => {
  if (!options.skip) {
    await pool.query('DELETE FROM vacas WHERE codigo LIKE $1', [`${CODE}%`]);
    await pool.query('DELETE FROM usuarios WHERE email LIKE $1', [`%${TEST_DOMAIN}`]);
  }
  await pool.end();
});

const q = (text, params) => pool.query(text, params);
const newUser = async () => {
  const { user, accessToken } = await createVerifiedSession({
    email: `u-${randomUUID()}${TEST_DOMAIN}`,
    password: 'clave-segura-1',
  });
  return { id: user.id, token: accessToken };
};
// Inserta un movimiento y devuelve su id.
const tx = async (userId, tipo, monto, descripcion, fecha, extra = {}) =>
  (
    await q(
      `INSERT INTO transacciones (usuario_id, tipo, monto, descripcion, fecha, origen, tarjeta_id, deleted_at, registrado_at)
       VALUES ($1, $2, $3, $4, $5, 'manual', $6, $7, $8) RETURNING id`,
      [
        userId,
        tipo,
        monto,
        descripcion,
        fecha,
        extra.cardId ?? null,
        extra.deletedAt ?? null,
        extra.registeredAt ?? null,
      ],
    )
  ).rows[0].id;
const profile = (
  userId,
  { type = 'fecha_fija', days = [30], balance = null, corrected = false } = {},
) =>
  q(
    `INSERT INTO perfiles_financieros (usuario_id, tipo_ingreso, dias_pago, saldo_inicial, saldo_at, saldo_corregido)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, type, days, balance, balance === null ? null : '2026-12-01T05:00:00Z', corrected],
  );

/**
 * Levanta la app y ejecuta `fn` con un `api` que devuelve estado, cabeceras y cuerpo.
 * @param {(api: (path: string, token?: string) => Promise<{status: number, headers: Headers, body: object}>, base: string) => Promise<void>} fn
 * @returns {Promise<void>}
 */
async function withApi(fn) {
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = async (path, token) => {
    const res = await fetch(base + path, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  };
  try {
    await fn(api, base);
  } finally {
    server.close();
  }
}

test(
  'B03-2: cada fuente sale de la base con montos exactos y las reglas del contrato',
  options,
  async () => {
    const me = await newUser();
    const other = await newUser();
    await profile(me.id);

    // Plata de hoy según lo anotado: lo futuro y lo borrado no cuentan (R11).
    await tx(me.id, 'ingreso', '3000000.50', 'Sueldo', '2026-12-01');
    await tx(me.id, 'ingreso', '500000', 'Prima', '2026-12-30');
    await tx(me.id, 'gasto', '100000', 'Mercado', '2026-12-05');
    await tx(me.id, 'gasto', '999', 'Arriendo', '2026-12-06', {
      deletedAt: '2026-12-07T12:00:00Z',
    });

    // Pago fijo «Arriendo» de 400.000 el 20. Lo paga solo un gasto ya ocurrido, sin enlace y de nombre igual (R9).
    await q(
      `INSERT INTO compromisos (usuario_id, nombre, monto, dia_mes, created_at) VALUES ($1, 'Arriendo', 400000, 20, '2026-12-01T15:00:00Z')`,
      [me.id],
    );
    await tx(me.id, 'gasto', '150000', 'arriendo', '2026-12-12'); // paga 150.000
    await tx(me.id, 'gasto', '50000', 'Arriendo carro', '2026-12-12'); // otro nombre: no paga
    await tx(me.id, 'gasto', '50000', 'Arriendo', '2026-12-20'); // fecha futura: no paga ni resta
    const debtPayment = await tx(me.id, 'gasto', '400000', 'Arriendo', '2026-12-10'); // abono a deuda: no paga

    // Cuenta por pagar de 1.000.000 al 20-dic con un abono de 400.000: faltan 600.000.
    const debt = (
      await q(
        `INSERT INTO cuentas_personales (usuario_id, tipo, persona, monto, fecha_limite)
       VALUES ($1, 'por_pagar', 'Juan', 1000000, '2026-12-20') RETURNING id`,
        [me.id],
      )
    ).rows[0].id;
    await q(
      `INSERT INTO abonos_cuenta (cuenta_id, usuario_id, monto, fecha, transaccion_id) VALUES ($1, $2, 400000, '2026-12-10', $3)`,
      [debt, me.id, debtPayment],
    );

    // Tarjeta con extracto de 500.000 al 22-dic y un abono de 100.000 (T01): faltan 400.000.
    const card = (
      await q(
        `INSERT INTO tarjetas (usuario_id, nombre, franquicia, nivel, ultimos4, cupo_total, deuda_base, base_at,
                             dia_pago, total_extracto, fecha_limite_extracto, created_at)
       VALUES ($1, 'Visa', 'visa', 'clasica', '1234', 3000000, 0, '2026-11-01T05:00:00Z', 22, 500000,
               '2026-12-22', '2026-10-01T15:00:00Z') RETURNING id`,
        [me.id],
      )
    ).rows[0].id;
    await tx(me.id, 'gasto', '500000', 'Compras', '2026-11-20', { cardId: card }); // con tarjeta: no resta plata
    await q(
      `INSERT INTO pagos_tarjeta (usuario_id, tarjeta_id, monto, fecha) VALUES ($1, $2, 100000, '2026-12-10')`,
      [me.id, card],
    );

    // Vaca en grupo de 300.000 entre dos (150.000 cada uno) al 24-dic, con un aporte de 50.000: faltan 100.000.
    const vaca = (
      await q(
        `INSERT INTO vacas (nombre, meta, fecha_limite, codigo, creador_id, moneda) VALUES ('Paseo', 300000, '2026-12-24', $1, $2, 'COP') RETURNING id`,
        [`${CODE}1`, me.id],
      )
    ).rows[0].id;
    await q(
      `INSERT INTO vaca_miembros (vaca_id, usuario_id, rol) VALUES ($1, $2, 'admin'), ($1, $3, 'miembro')`,
      [vaca, me.id, other.id],
    );
    const share = await tx(me.id, 'gasto', '50000', 'Arriendo', '2026-12-12'); // aporte a vaca: no paga el arriendo
    await q(
      `INSERT INTO vaca_aportes (vaca_id, usuario_id, monto, fecha, transaccion_id) VALUES ($1, $2, 50000, '2026-12-12', $3)`,
      [vaca, me.id, share],
    );
    // Meta personal: no se aparta (D9).
    const goal = (
      await q(
        `INSERT INTO vacas (nombre, meta, fecha_limite, codigo, creador_id, moneda, personal) VALUES ('Moto', 999999, '2026-12-20', $1, $2, 'COP', true) RETURNING id`,
        [`${CODE}2`, me.id],
      )
    ).rows[0].id;
    await q(`INSERT INTO vaca_miembros (vaca_id, usuario_id, rol) VALUES ($1, $2, 'admin')`, [
      goal,
      me.id,
    ]);

    const r = await service.getFree(me.id);
    // money = 3.000.000,50 − 100.000 − 150.000 − 50.000 − 400.000 − 50.000 (gastos) − 100.000 (pago de tarjeta)
    assert.equal(r.money, 2150000.5);
    assert.deepEqual(r.deducted, {
      commitments: 250000,
      cards: 400000,
      debts: 600000,
      vacas: 100000,
      setAside: 0,
      total: 1350000,
    });
    assert.equal(r.status, 'ok');
    assert.equal(r.free, 800000.5);
    assert.equal(r.days, 16);
    assert.equal(r.perDay, 50000);
    assert.equal(r.horizonEnd, '2026-12-30');
    assert.equal(r.currency, 'COP');
    assert.deepEqual(r.warnings, []);
  },
);

test('B03-2: deuda sin fecha (D10), saldo corregido y vaca sin moneda', options, async () => {
  const me = await newUser();
  await profile(me.id, { balance: '500000.00', corrected: true });
  await q(
    `INSERT INTO cuentas_personales (usuario_id, tipo, persona, monto) VALUES ($1, 'por_pagar', 'Ana', 200000)`,
    [me.id],
  );
  const r = await service.getFree(me.id);
  assert.equal(r.money, 500000);
  assert.equal(r.deducted.debts, 200000);
  assert.equal(r.free, 300000);
  assert.deepEqual(r.warnings, ['debt_without_due_date']);

  const vaca = (
    await q(
      `INSERT INTO vacas (nombre, meta, fecha_limite, codigo, creador_id) VALUES ('Regalo', 100000, '2026-12-20', $1, $2) RETURNING id`,
      [`${CODE}3`, me.id],
    )
  ).rows[0].id;
  await q(`INSERT INTO vaca_miembros (vaca_id, usuario_id, rol) VALUES ($1, $2, 'admin')`, [
    vaca,
    me.id,
  ]);
  const missing = await service.getFree(me.id);
  assert.equal(missing.status, 'missing_data');
  assert.deepEqual(missing.missing, ['currency_unsupported']);
  assert.equal(missing.free, null);
});

test(
  'B03-2: con saldo corregido solo cuenta lo anotado después y desde ese día',
  options,
  async () => {
    const me = await newUser();
    // Corrigió a 500.000 el 1-dic a medianoche de Bogotá (05:00Z).
    await profile(me.id, { balance: '500000.00', corrected: true });
    await tx(me.id, 'ingreso', '1000000', 'Sueldo', '2026-11-30', {
      registeredAt: '2026-11-30T15:00:00Z',
    }); // antes
    await tx(me.id, 'ingreso', '200000', 'Venta', '2026-12-01', {
      registeredAt: '2026-12-01T04:30:00Z',
    }); // anotado antes
    await tx(me.id, 'gasto', '70000', 'Taxi', '2026-11-28'); // anotado después, pero de antes del día del saldo
    await tx(me.id, 'gasto', '50000', 'Mercado', '2026-12-05'); // cuenta
    await tx(me.id, 'gasto', '90000', 'Cine', '2026-12-20'); // futuro: no cuenta
    // Lo anotado sumaría 1.080.000: aun así manda el saldo corregido.
    assert.equal((await service.getFree(me.id)).money, 450000);
  },
);

test(
  'GET /liquidity/free: 401, no-store en todas las respuestas y solo la persona del token',
  options,
  async (t) => {
    const me = await newUser();
    const other = await newUser();
    await profile(other.id, { balance: '700000.00', corrected: true });
    await withApi(async (api) => {
      const none = await api('/liquidity/free');
      assert.equal(none.status, 401);
      assert.equal(none.headers.get('cache-control'), 'private, no-store');
      const expired = jwt.sign({ sub: me.id }, env.jwtSecret, { expiresIn: -10 });
      assert.equal((await api('/liquidity/free', expired)).status, 401);

      // Sin perfil: faltan datos y no hay cifra. Un userId ajeno en la URL no cambia nada (R18).
      const mine = await api(`/liquidity/free?userId=${other.id}`, me.token);
      assert.equal(mine.status, 200);
      assert.equal(mine.headers.get('cache-control'), 'private, no-store');
      assert.equal(mine.body.status, 'missing_data');
      assert.deepEqual(mine.body.missing, ['income_type', 'balance']);
      assert.equal(mine.body.free, null);
      assert.equal(mine.body.rulesVersion, 'libre-1.2');
      assert.equal((await api('/liquidity/free', other.token)).body.money, 700000);

      // Si la lectura falla: 500 sin cifra, con no-store y sin el monto en el registro (R19, R20).
      const logged = [];
      t.mock.method(console, 'error', (...args) =>
        logged.push(args.map((a) => String(a?.stack ?? a)).join(' ')),
      );
      t.mock.method(pool, 'connect', async () => {
        throw new Error('invalid input syntax for type numeric: "123456.78"');
      });
      const failed = await api('/liquidity/free', other.token);
      t.mock.restoreAll();
      assert.equal(failed.status, 500);
      assert.equal(failed.headers.get('cache-control'), 'private, no-store');
      assert.equal(failed.body.error.code, 'INTERNAL_ERROR');
      assert.doesNotMatch(JSON.stringify(failed.body), /123456|700000/);
      assert.ok(logged.length > 0, 'el fallo queda registrado');
      assert.doesNotMatch(logged.join('\n'), /123456/);
    });
  },
);

test(
  'B03-1 R4: la foto de solo lectura no ve lo que otra conexión guarda en medio',
  options,
  async () => {
    // Tabla propia: con `transacciones`, si la prueba de migraciones la altera a la vez, las dos se
    // esperan para siempre y la base no lo detecta.
    const schema = `foto_${randomUUID().replaceAll('-', '')}`;
    await q(`CREATE SCHEMA ${schema}`);
    await q(`CREATE TABLE ${schema}.filas (n int)`);
    const count = (c) => c.query(`SELECT count(*)::int AS n FROM ${schema}.filas`);
    await withTransaction(
      async (client) => {
        const before = (await count(client)).rows[0].n;
        await q(`INSERT INTO ${schema}.filas VALUES (1)`); // otra conexión, ya guardado
        assert.equal((await count(client)).rows[0].n, before, 'la foto no cambia');
        await assert.rejects(
          client.query(`DELETE FROM ${schema}.filas`),
          /read-only/,
        );
      },
      { snapshot: true },
    ).catch((err) => {
      // El DELETE rechazado aborta la transacción; lo que importa son las aserciones de arriba.
      if (!/current transaction is aborted/.test(err.message)) throw err;
    });
    const after = (await count(pool)).rows[0].n;
    await q(`DROP SCHEMA ${schema} CASCADE`);
    assert.equal(after, 1);
  },
);

test(
  'B04-7: los mismos datos como invitado y ya guardados en la cuenta dan la misma respuesta',
  options,
  async () => {
    const now = new Date('2026-12-16T17:00:00Z');
    const MIN = 60_000;
    const ago = (ms) => new Date(now.getTime() - ms).toISOString();
    const base = {
      balance: 1_500_000.55,
      balancePendingMs: 3 * 24 * 60 * MIN, // 13-dic
      commitments: [
        { name: 'Arriendo', amount: 400000.1, dayOfMonth: 20, createdOn: '2026-12-13' },
        { name: 'ARRIENDO', amount: 1, dayOfMonth: 21, createdOn: '2026-12-13' }, // la cuenta no lo guarda
        { name: 'Cuota', amount: 180000, frequency: 'once', startDate: '2026-12-18', createdOn: '2026-12-13' },
        { name: 'Gym', amount: 30000, frequency: 'weekly', startDate: '2026-12-01', createdOn: '2026-12-13' },
        { name: 'Luz', amount: 50000, frequency: 'twice_monthly', dayOfMonth: 14, secondDay: 28, createdOn: '2026-12-13' },
      ],
      sources: [{ kind: 'sueldo', payDays: [30] }, { kind: 'proyectos', payDays: [28] }],
      expenses: [
        { type: 'gasto', amount: 400000.1, date: '2026-12-10', description: 'arriendo', pendingMs: 5 * 24 * 60 * MIN }, // paga, no resta
        { type: 'gasto', amount: 8000.33, date: '2026-12-16', description: 'Almuerzo', pendingMs: 10 * MIN },
        { type: 'gasto', amount: 7000, date: '2026-12-12', description: 'Taxi', pendingMs: MIN }, // de antes del día del saldo
        { type: 'ingreso', amount: 20000, date: '2026-12-15', description: 'Venta', pendingMs: 24 * 60 * MIN },
        { type: 'gasto', amount: 9000, date: '2026-12-20', description: 'Cine', pendingMs: 0 }, // futuro
      ],
    };
    const bodies = [
      base,
      { ...base, balance: null },
      { ...base, balance: null, expenses: base.expenses.filter((e) => e.type === 'gasto') },
      { ...base, balance: 0, sources: [{ kind: 'mesada' }], expenses: [] },
    ];
    const account = createFreeNumberService({ now: () => now });
    await withApi(async (_api, base_) => {
      for (const [i, data] of bodies.entries()) {
        const me = await newUser();
        // Se guarda por las rutas de siempre: lo mismo que haría la app al pasar el borrador a la cuenta.
        const send = async (method, path, payload) => {
          const res = await fetch(base_ + path, {
            method,
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${me.token}` },
            body: JSON.stringify(payload),
          });
          assert.ok(res.ok, `${path} ${res.status}`);
        };
        // Sin `createdOn`: el servidor lo compara con el día real y esta prueba usa un «hoy» fijo.
        const commitments = data.commitments.map((c) => ({ ...c, createdOn: undefined }));
        await send('POST', '/money-profile/welcome', { balance: data.balance, commitments });
        await send('PUT', '/money-profile/sources', { sources: data.sources });
        // Las horas reales son las de esta prueba: se llevan a las del «hoy» fijo (con las horas reales: B04-8, money-profile.test.js).
        await q(`UPDATE perfiles_financieros SET saldo_at = $2 WHERE usuario_id = $1 AND saldo_at IS NOT NULL`, [
          me.id,
          ago(data.balancePendingMs),
        ]);
        await q(`UPDATE compromisos SET created_at = '2026-12-13T17:00:00Z' WHERE usuario_id = $1`, [me.id]);
        for (const e of data.expenses) {
          await tx(me.id, e.type, e.amount, e.description, e.date, { registeredAt: ago(e.pendingMs) });
        }
        // El primer paso solo va en la ruta de invitado (B02-7).
        const { firstStep, ...guest } = guestFree(data, now);
        assert.equal(firstStep, i === 3 ? 'pagos' : 'anotar'); // con saldo 0 le falta plata para los pagos
        assert.deepEqual(guest, await account.getFree(me.id), `caso ${i}`);
      }
    });
    assert.equal(guestFree(base, now).money, 1_512_000.22);
  },
);
