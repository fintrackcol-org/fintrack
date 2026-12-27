import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from './app.js';
import { createVerifiedSession } from './verified-session.helper.js';
import { pool } from './config/db.js';

// Estas pruebas usan la base de datos real: necesitan el esquema de `db/init/` (o el parche 007).
const { rows } = await pool.query("SELECT to_regclass('public.vaca_aportes') AS tabla");
const options = {
  skip: rows[0].tabla ? false : 'Esquema no aplicado: ejecuta db/init/*.sql sobre la base de datos',
};

const TEST_DOMAIN = '@vacas-test.fintrack.test';

// Borra los usuarios de prueba y sus vacas (las vacas no caen solas: su creador queda en NULL).
after(async () => {
  if (!options.skip) {
    await pool.query(
      `DELETE FROM vacas WHERE id IN (
         SELECT m.vaca_id FROM vaca_miembros m JOIN usuarios u ON u.id = m.usuario_id
         WHERE u.email LIKE $1)`,
      [`%${TEST_DOMAIN}`],
    );
    await pool.query('DELETE FROM usuarios WHERE email LIKE $1', [`%${TEST_DOMAIN}`]);
  }
  await pool.end();
});

/**
 * Cliente de prueba: hace una petición a la API y devuelve el código y el cuerpo.
 * @typedef {(path: string, init?: { method?: string, body?: unknown, token?: string, key?: string }) => Promise<{ status: number, body: object, replayed: string|null }>} Api
 */

/**
 * Levanta la app en un puerto libre, ejecuta `fn` y cierra el servidor.
 * @param {(api: Api) => Promise<void>} fn
 * @returns {Promise<void>}
 */
async function withApi(fn) {
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = async (path, { method = 'GET', body, token, key } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(key && { 'Idempotency-Key': key }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, replayed: res.headers.get('idempotent-replayed') };
  };
  try {
    await fn(api);
  } finally {
    server.close();
  }
}

/**
 * Registra un usuario nuevo y devuelve su token, id y correo.
 * @returns {Promise<{ token: string, id: string, email: string }>}
 */
async function newUser() {
  const email = `u-${randomUUID()}${TEST_DOMAIN}`;
  const body = await createVerifiedSession({ email, password: 'clave-segura-1' });
  return { token: body.accessToken, id: body.user.id, email };
}

/** @returns {string} Hoy en Bogotá (AAAA-MM-DD), la zona por defecto de los usuarios. */
function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
}

/**
 * Crea una vaca con su dueño y un segundo miembro que entra con el código.
 * @param {Api} api
 * @param {object} [overrides]
 * @returns {Promise<{ owner: object, member: object, vaca: object }>}
 */
async function vacaWithTwo(api, overrides = {}) {
  const owner = await newUser();
  const member = await newUser();
  const created = await api('/vacas', {
    method: 'POST',
    token: owner.token,
    body: { name: 'Paseo a Melgar', goal: 400000, ...overrides },
  });
  assert.equal(created.status, 201);
  const joined = await api('/vacas/join', {
    method: 'POST',
    token: member.token,
    body: { code: created.body.code },
  });
  assert.equal(joined.status, 201);
  return { owner, member, vaca: joined.body };
}

test('todas las rutas de vacas exigen access token (401)', options, async () => {
  await withApi(async (api) => {
    assert.equal((await api('/vacas')).status, 401);
    assert.equal((await api('/vacas', { method: 'POST', body: {} })).status, 401);
    assert.equal(
      (await api('/vacas/join', { method: 'POST', body: { code: 'ABCDEF' } })).status,
      401,
    );
  });
});

test(
  'crear una vaca: 201, el creador queda de administrador y aparece en su lista',
  options,
  async () => {
    await withApi(async (api) => {
      const owner = await newUser();
      const res = await api('/vacas', {
        method: 'POST',
        token: owner.token,
        body: { name: 'Regalo de mamá', goal: 300000, description: 'Para el cumpleaños' },
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.role, 'admin');
      assert.equal(res.body.membersCount, 1);
      assert.equal(res.body.myQuota, 300000);
      assert.match(res.body.code, /^[A-Z0-9]{6}$/);
      assert.deepEqual(res.body.invitations, []);

      const list = await api('/vacas', { token: owner.token });
      assert.equal(list.status, 200);
      assert.equal(list.body.length, 1);
      assert.equal(list.body[0].id, res.body.id);
      assert.ok(!('members' in list.body[0]));

      const invalid = await api('/vacas', {
        method: 'POST',
        token: owner.token,
        body: { name: '' },
      });
      assert.equal(invalid.status, 422);
      const past = await api('/vacas', {
        method: 'POST',
        token: owner.token,
        body: { name: 'Vieja', goal: 10, deadline: '2020-01-01' },
      });
      assert.equal(past.status, 422);
    });
  },
);

test(
  'unirse con el código: vista previa, 201 la primera vez y 200 si ya era miembro',
  options,
  async () => {
    await withApi(async (api) => {
      const owner = await newUser();
      const guest = await newUser();
      const { body: vaca } = await api('/vacas', {
        method: 'POST',
        token: owner.token,
        body: { name: 'Mercado', goal: 200000 },
      });

      const preview = await api(`/vacas/invitations/${vaca.code.toLowerCase()}`, {
        token: guest.token,
      });
      assert.equal(preview.status, 200);
      assert.equal(preview.body.name, 'Mercado');
      assert.equal(preview.body.isMember, false);
      assert.equal(preview.body.membersCount, 1);

      const first = await api('/vacas/join', {
        method: 'POST',
        token: guest.token,
        body: { code: vaca.code },
      });
      assert.equal(first.status, 201);
      assert.equal(first.body.role, 'miembro');
      assert.equal(first.body.membersCount, 2);
      assert.equal(first.body.myQuota, 100000, 'reparto igual entre los dos');

      const again = await api('/vacas/join', {
        method: 'POST',
        token: guest.token,
        body: { code: vaca.code },
      });
      assert.equal(again.status, 200);

      const unknown = await api('/vacas/join', {
        method: 'POST',
        token: guest.token,
        body: { code: 'ZZZZZZ' },
      });
      assert.equal(unknown.status, 404);
    });
  },
);

test('quien no es miembro no ve la vaca (404, RN-01)', options, async () => {
  await withApi(async (api) => {
    const { vaca } = await vacaWithTwo(api);
    const stranger = await newUser();
    assert.equal((await api(`/vacas/${vaca.id}`, { token: stranger.token })).status, 404);
    const contribute = await api(`/vacas/${vaca.id}/contributions`, {
      method: 'POST',
      token: stranger.token,
      body: { amount: 1000, date: today() },
    });
    assert.equal(contribute.status, 404);
    assert.equal((await api('/vacas/no-es-uuid', { token: stranger.token })).status, 404);
  });
});

test(
  'aportar suma al total y deja un gasto en los movimientos; reenviar el localId no duplica',
  options,
  async () => {
    await withApi(async (api) => {
      const { owner, member, vaca } = await vacaWithTwo(api);
      const localId = randomUUID();
      const body = { amount: 50000, date: today(), note: 'Mi parte', localId };

      const res = await api(`/vacas/${vaca.id}/contributions`, {
        method: 'POST',
        token: member.token,
        body,
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.contribution.amount, 50000);
      assert.equal(res.body.contribution.note, 'Mi parte');
      assert.equal(res.body.transaction.type, 'gasto');
      assert.equal(res.body.transaction.category, 'ahorro_inversion');
      assert.equal(res.body.transaction.source, 'manual');
      assert.match(res.body.transaction.description, /Paseo a Melgar/);
      assert.equal(res.body.vaca.total, 50000);
      assert.equal(res.body.vaca.myContributed, 50000);
      assert.equal(res.body.vaca.myRemaining, 150000);

      const retry = await api(`/vacas/${vaca.id}/contributions`, {
        method: 'POST',
        token: member.token,
        body,
      });
      assert.equal(retry.status, 201);
      assert.equal(retry.body.vaca.total, 50000, 'el reenvío no suma otra vez');
      assert.equal(retry.body.transaction.id, res.body.transaction.id);

      const tx = await api(`/transactions/${res.body.transaction.id}`, { token: member.token });
      assert.equal(tx.status, 200);
      assert.equal(tx.body.amount, 50000);

      // El administrador ve el aporte del otro miembro con su nombre visible (sin el correo).
      const detail = await api(`/vacas/${vaca.id}`, { token: owner.token });
      assert.equal(detail.body.total, 50000);
      assert.equal(detail.body.contributions.length, 1);
      assert.equal(detail.body.contributions[0].isMe, false);
      assert.equal(detail.body.contributions[0].name, member.email.split('@')[0]);
      assert.ok(!JSON.stringify(detail.body.members).includes(TEST_DOMAIN), 'no expone correos');
    });
  },
);

test('aporte con otra categoría de gasto, fecha futura o categoría inválida', options, async () => {
  await withApi(async (api) => {
    const { member, vaca } = await vacaWithTwo(api);
    const ok = await api(`/vacas/${vaca.id}/contributions`, {
      method: 'POST',
      token: member.token,
      body: { amount: 1000, date: today(), category: 'entretenimiento' },
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.transaction.category, 'entretenimiento');

    const future = await api(`/vacas/${vaca.id}/contributions`, {
      method: 'POST',
      token: member.token,
      body: { amount: 1000, date: '2999-01-01' },
    });
    assert.equal(future.status, 422);

    const income = await api(`/vacas/${vaca.id}/contributions`, {
      method: 'POST',
      token: member.token,
      body: { amount: 1000, date: today(), category: 'salario' },
    });
    assert.equal(income.status, 422);
    assert.equal(income.body.error.details[0].field, 'category');
  });
});

test('solo quien aportó puede borrar su aporte, y se borra también su gasto', options, async () => {
  await withApi(async (api) => {
    const { owner, member, vaca } = await vacaWithTwo(api);
    const { body } = await api(`/vacas/${vaca.id}/contributions`, {
      method: 'POST',
      token: member.token,
      body: { amount: 30000, date: today() },
    });
    const path = `/vacas/${vaca.id}/contributions/${body.contribution.id}`;

    assert.equal((await api(path, { method: 'DELETE', token: owner.token })).status, 403);

    const removed = await api(path, { method: 'DELETE', token: member.token });
    assert.equal(removed.status, 200);
    assert.equal(removed.body.transactionId, body.transaction.id);
    assert.equal(
      (await api(`/transactions/${body.transaction.id}`, { token: member.token })).status,
      404,
    );
    assert.equal((await api(`/vacas/${vaca.id}`, { token: owner.token })).body.total, 0);
    assert.equal((await api(path, { method: 'DELETE', token: member.token })).status, 404);
  });
});

test('editar, cuotas personalizadas y roles: solo administradores', options, async () => {
  await withApi(async (api) => {
    const { owner, member, vaca } = await vacaWithTwo(api);

    const denied = await api(`/vacas/${vaca.id}`, {
      method: 'PATCH',
      token: member.token,
      body: { goal: 1 },
    });
    assert.equal(denied.status, 403);

    const noSplit = await api(`/vacas/${vaca.id}/members/${member.id}`, {
      method: 'PATCH',
      token: owner.token,
      body: { quota: 100000 },
    });
    assert.equal(noSplit.status, 422, 'con reparto igual no se ponen cuotas');

    const edited = await api(`/vacas/${vaca.id}`, {
      method: 'PATCH',
      token: owner.token,
      body: { split: 'personalizado', name: 'Paseo a Girardot' },
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.name, 'Paseo a Girardot');

    const quota = await api(`/vacas/${vaca.id}/members/${member.id}`, {
      method: 'PATCH',
      token: owner.token,
      body: { quota: 100000 },
    });
    assert.equal(quota.status, 200);
    const quotas = Object.fromEntries(quota.body.members.map((m) => [m.userId, m.quota]));
    assert.equal(quotas[member.id], 100000);
    assert.equal(quotas[owner.id], 300000, 'al resto le toca lo que falta');

    const lastAdmin = await api(`/vacas/${vaca.id}/members/${owner.id}`, {
      method: 'PATCH',
      token: owner.token,
      body: { role: 'miembro' },
    });
    assert.equal(lastAdmin.status, 409);
    assert.equal(lastAdmin.body.error.code, 'LAST_ADMIN');

    const back = await api(`/vacas/${vaca.id}`, {
      method: 'PATCH',
      token: owner.token,
      body: { split: 'igual' },
    });
    assert.ok(
      back.body.members.every((m) => m.customQuota === null),
      'reparto igual borra las cuotas',
    );
  });
});

test('invitar por correo: 201, sin repetir a un miembro', options, async () => {
  await withApi(async (api) => {
    const { owner, member, vaca } = await vacaWithTwo(api);
    const email = `nuevo-${randomUUID()}${TEST_DOMAIN}`;
    const res = await api(`/vacas/${vaca.id}/invitations`, {
      method: 'POST',
      token: member.token,
      body: { email: email.toUpperCase() },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.email, email);

    const detail = await api(`/vacas/${vaca.id}`, { token: owner.token });
    assert.deepEqual(
      detail.body.invitations.map((i) => i.email),
      [email],
    );
    assert.ok(!('invitations' in (await api(`/vacas/${vaca.id}`, { token: member.token })).body));

    const repeated = await api(`/vacas/${vaca.id}/invitations`, {
      method: 'POST',
      token: owner.token,
      body: { email: member.email },
    });
    assert.equal(repeated.status, 409);

    const cancel = await api(`/vacas/${vaca.id}/invitations?email=${encodeURIComponent(email)}`, {
      method: 'DELETE',
      token: owner.token,
    });
    assert.equal(cancel.status, 204);
  });
});

test('cambiar el código invalida el anterior', options, async () => {
  await withApi(async (api) => {
    const { owner, vaca } = await vacaWithTwo(api);
    const res = await api(`/vacas/${vaca.id}/code`, { method: 'POST', token: owner.token });
    assert.equal(res.status, 200);
    assert.notEqual(res.body.code, vaca.code);
    const guest = await newUser();
    const old = await api('/vacas/join', {
      method: 'POST',
      token: guest.token,
      body: { code: vaca.code },
    });
    assert.equal(old.status, 404);
  });
});

test(
  'consejo para el grupo y recordatorio a los atrasados (uno cada 12 horas)',
  options,
  async () => {
    await withApi(async (api) => {
      const { owner, member, vaca } = await vacaWithTwo(api);
      const advice = await api(`/vacas/${vaca.id}/advice`, { token: member.token });
      assert.equal(advice.status, 200);
      assert.ok(advice.body.advice.length > 0);
      assert.ok(['ia', 'reglas'].includes(advice.body.source));

      assert.equal(
        (await api(`/vacas/${vaca.id}/reminders`, { method: 'POST', token: member.token })).status,
        403,
      );
      const sent = await api(`/vacas/${vaca.id}/reminders`, { method: 'POST', token: owner.token });
      assert.equal(sent.status, 200);
      assert.equal(sent.body.reminded, 1);
      const again = await api(`/vacas/${vaca.id}/reminders`, {
        method: 'POST',
        token: owner.token,
      });
      assert.equal(again.status, 429);
      assert.equal(again.body.error.code, 'REMINDER_RECENT');
    });
  },
);

test(
  'salirse: el aporte se conserva; si se va el único administrador, pasa a otro; el último no puede irse si borraría aportes de otros',
  options,
  async () => {
    await withApi(async (api) => {
      const { owner, member, vaca } = await vacaWithTwo(api);
      await api(`/vacas/${vaca.id}/contributions`, {
        method: 'POST',
        token: owner.token,
        body: { amount: 10000, date: today() },
      });

      assert.equal(
        (
          await api(`/vacas/${vaca.id}/members/${owner.id}`, {
            method: 'DELETE',
            token: member.token,
          })
        ).status,
        403,
      );
      const left = await api(`/vacas/${vaca.id}/members/${owner.id}`, {
        method: 'DELETE',
        token: owner.token,
      });
      assert.equal(left.status, 204);

      const detail = await api(`/vacas/${vaca.id}`, { token: member.token });
      assert.equal(detail.body.role, 'admin', 'el miembro que queda pasa a administrador');
      assert.equal(detail.body.total, 10000, 'el aporte de quien se fue sigue contando');

      // Antes (F-05) esta última salida borraba la vaca y con ella el aporte de quien ya se había ido.
      const last = await api(`/vacas/${vaca.id}/members/${member.id}`, {
        method: 'DELETE',
        token: member.token,
      });
      assert.equal(last.status, 409);
      const { rows: still } = await pool.query('SELECT 1 FROM vacas WHERE id = $1', [vaca.id]);
      assert.equal(still.length, 1, 'con aportes de otros, la vaca se conserva');
    });
  },
);

/** Hace un aporte y devuelve la respuesta. */
function contribute(api, user, vacaId, body) {
  return api(`/vacas/${vacaId}/contributions`, { method: 'POST', token: user.token, body: { date: today(), ...body } });
}

test(
  'última salida con aportes de ex miembros: 409, y la vaca, la membresía, el aporte y su gasto siguen (F-05)',
  options,
  async () => {
    await withApi(async (api) => {
      const { owner, member, vaca } = await vacaWithTwo(api);
      const paid = await contribute(api, member, vaca.id, { amount: 600000 });
      assert.equal(paid.status, 201);
      assert.equal((await api(`/vacas/${vaca.id}/members/${member.id}`, { method: 'DELETE', token: member.token })).status, 204);

      const blocked = await api(`/vacas/${vaca.id}/members/${owner.id}`, { method: 'DELETE', token: owner.token });
      assert.equal(blocked.status, 409);
      assert.equal(blocked.body.error.code, 'HAS_CONTRIBUTIONS');

      const detail = await api(`/vacas/${vaca.id}`, { token: owner.token });
      assert.equal(detail.status, 200);
      assert.equal(detail.body.role, 'admin', 'quien intentó salir sigue como administrador');
      assert.equal(detail.body.total, 600000);
      const { rows: aportes } = await pool.query('SELECT 1 FROM vaca_aportes WHERE id = $1 AND deleted_at IS NULL', [paid.body.contribution.id]);
      assert.equal(aportes.length, 1, 'el aporte de quien se fue sigue en su sitio');
      assert.equal((await api(`/transactions/${paid.body.transaction.id}`, { token: member.token })).status, 200);
    });
  },
);

test('última salida sin aportes de otros: la vaca se borra como antes (F-05)', options, async () => {
  await withApi(async (api) => {
    const { owner, member, vaca } = await vacaWithTwo(api);
    await contribute(api, owner, vaca.id, { amount: 10000 });
    await api(`/vacas/${vaca.id}/members/${member.id}`, { method: 'DELETE', token: member.token });
    assert.equal((await api(`/vacas/${vaca.id}/members/${owner.id}`, { method: 'DELETE', token: owner.token })).status, 204);
    const { rows } = await pool.query('SELECT 1 FROM vacas WHERE id = $1', [vaca.id]);
    assert.equal(rows.length, 0);
  });
});

test('expulsar al penúltimo miembro con aportes sigue funcionando (F-05)', options, async () => {
  await withApi(async (api) => {
    const { owner, member, vaca } = await vacaWithTwo(api);
    await contribute(api, member, vaca.id, { amount: 20000 });
    assert.equal((await api(`/vacas/${vaca.id}/members/${member.id}`, { method: 'DELETE', token: owner.token })).status, 204);
    const detail = await api(`/vacas/${vaca.id}`, { token: owner.token });
    assert.equal(detail.body.total, 20000);
    assert.equal(detail.body.members.length, 1);
  });
});

test('carrera: aportar y salir a la vez nunca deja un aporte sin vaca ni sin su gasto (F-05)', options, async () => {
  await withApi(async (api) => {
    for (let i = 0; i < 6; i += 1) {
      const { owner, member, vaca } = await vacaWithTwo(api);
      const localId = randomUUID();
      const [paid, left, ownerLeft] = await Promise.all([
        contribute(api, member, vaca.id, { amount: 30000, localId }),
        api(`/vacas/${vaca.id}/members/${member.id}`, { method: 'DELETE', token: member.token }),
        api(`/vacas/${vaca.id}/members/${owner.id}`, { method: 'DELETE', token: owner.token }),
      ]);
      const { rows: vacas } = await pool.query('SELECT 1 FROM vacas WHERE id = $1', [vaca.id]);
      const { rows: aportes } = await pool.query('SELECT transaccion_id FROM vaca_aportes WHERE local_id = $1', [localId]);
      const { rows: gastos } = await pool.query('SELECT 1 FROM transacciones WHERE usuario_id = $1 AND local_id = $2 AND deleted_at IS NULL', [member.id, `vaca-${localId}`]);
      const resumen = JSON.stringify({ i, paid: paid.status, left: left.status, ownerLeft: ownerLeft.status });
      assert.equal(aportes.length, gastos.length, `aporte y gasto van juntos ${resumen}`);
      if (paid.status === 201) {
        assert.equal(aportes.length, 1, `lo confirmado existe ${resumen}`);
        assert.equal(vacas.length, 1, `un aporte confirmado conserva la vaca ${resumen}`);
      }
      if (aportes.length > 0) assert.equal(vacas.length, 1, `nunca un aporte sin vaca ${resumen}`);
    }
  });
});

test('mismo localId con otro monto: 409 IDEMPOTENCY_KEY_REUSED y nada cambia; igual o con otro localId se comporta como se espera (V07)', options, async () => {
  await withApi(async (api) => {
    const { member, vaca } = await vacaWithTwo(api);
    const localId = randomUUID();
    const first = await contribute(api, member, vaca.id, { amount: 50000, note: 'a', localId });
    assert.equal(first.status, 201);

    const same = await contribute(api, member, vaca.id, { amount: 50000, note: 'a', localId });
    assert.equal(same.status, 201);
    assert.equal(same.body.contribution.id, first.body.contribution.id);

    for (const change of [{ amount: 70000 }, { note: 'b' }, { date: '2020-01-01' }]) {
      const clash = await contribute(api, member, vaca.id, { amount: 50000, note: 'a', localId, ...change });
      assert.equal(clash.status, 409, JSON.stringify(change));
      assert.equal(clash.body.error.code, 'IDEMPOTENCY_KEY_REUSED');
    }
    assert.equal((await api(`/vacas/${vaca.id}`, { token: member.token })).body.total, 50000, 'el total no cambia');

    // Dos aportes reales del mismo valor, con identidades distintas, son dos aportes.
    const twin = await contribute(api, member, vaca.id, { amount: 50000, note: 'a', localId: randomUUID() });
    assert.equal(twin.status, 201);
    assert.equal((await api(`/vacas/${vaca.id}`, { token: member.token })).body.total, 100000);
  });
});

test('un aporte anulado no revive al reenviar su localId (V07)', options, async () => {
  await withApi(async (api) => {
    const { member, vaca } = await vacaWithTwo(api);
    const localId = randomUUID();
    const first = await contribute(api, member, vaca.id, { amount: 40000, localId });
    await api(`/vacas/${vaca.id}/contributions/${first.body.contribution.id}`, { method: 'DELETE', token: member.token });
    await contribute(api, member, vaca.id, { amount: 40000, localId });
    assert.equal((await api(`/vacas/${vaca.id}`, { token: member.token })).body.total, 0);
  });
});

test(
  'eliminar la vaca: solo administradores, y no mientras tenga aportes de otros (RIN-009, D4)',
  options,
  async () => {
    await withApi(async (api) => {
      const { owner, member, vaca } = await vacaWithTwo(api);
      const { body } = await api(`/vacas/${vaca.id}/contributions`, {
        method: 'POST',
        token: member.token,
        body: { amount: 5000, date: today() },
      });
      assert.equal(
        (await api(`/vacas/${vaca.id}`, { method: 'DELETE', token: member.token })).status,
        403,
      );
      // Con el aporte de otro miembro no se borra: se perdería su historial.
      const blocked = await api(`/vacas/${vaca.id}`, { method: 'DELETE', token: owner.token });
      assert.equal(blocked.status, 409);
      assert.equal(blocked.body.error.code, 'HAS_CONTRIBUTIONS');
      assert.equal(
        (await api(`/transactions/${body.transaction.id}`, { token: member.token })).status,
        200,
      );
      // Si quien aportó lo deshace, ya se puede borrar.
      await api(`/vacas/${vaca.id}/contributions/${body.contribution.id}`, {
        method: 'DELETE',
        token: member.token,
      });
      assert.equal(
        (await api(`/vacas/${vaca.id}`, { method: 'DELETE', token: owner.token })).status,
        204,
      );
      assert.equal((await api(`/vacas/${vaca.id}`, { token: owner.token })).status, 404);
    });
  },
);

test(
  'meta personal: solo del creador, sin código, no se comparte y sale aparte de las vacas en grupo',
  options,
  async () => {
    await withApi(async (api) => {
      const owner = await newUser();
      const other = await newUser();
      const created = await api('/vacas', {
        method: 'POST',
        token: owner.token,
        body: { name: 'Moto', goal: 2000000, personal: true, split: 'personalizado' },
      });
      assert.equal(created.status, 201);
      assert.equal(created.body.personal, true);
      assert.equal(created.body.code, null);
      assert.equal(created.body.split, 'igual');
      assert.equal(created.body.myQuota, 2000000);
      const id = created.body.id;

      const group = await api('/vacas', {
        method: 'POST',
        token: owner.token,
        body: { name: 'Paseo', goal: 100000 },
      });
      assert.equal(group.body.personal, false);

      const personal = await api('/vacas?tipo=personal', { token: owner.token });
      assert.deepEqual(
        personal.body.map((v) => v.id),
        [id],
      );
      const grupal = await api('/vacas?tipo=grupo', { token: owner.token });
      assert.deepEqual(
        grupal.body.map((v) => v.id),
        [group.body.id],
      );
      assert.equal((await api('/vacas', { token: owner.token })).body.length, 2);
      assert.equal((await api('/vacas?tipo=otro', { token: owner.token })).status, 422);

      // Nadie entra aunque consiga el código guardado en la base.
      const {
        rows: [row],
      } = await pool.query('SELECT codigo FROM vacas WHERE id = $1', [id]);
      assert.equal(
        (await api(`/vacas/invitations/${row.codigo}`, { token: other.token })).status,
        404,
      );
      const join = await api('/vacas/join', {
        method: 'POST',
        token: other.token,
        body: { code: row.codigo },
      });
      assert.equal(join.status, 404);

      for (const [path, method, body] of [
        [`/vacas/${id}/invitations`, 'POST', { email: 'amigo@example.com' }],
        [`/vacas/${id}/code`, 'POST', undefined],
        [`/vacas/${id}/reminders`, 'POST', undefined],
        [`/vacas/${id}/members/${owner.id}`, 'DELETE', undefined],
      ]) {
        const res = await api(path, { method, token: owner.token, body });
        assert.equal(res.status, 409, path);
        assert.equal(res.body.error.code, 'PERSONAL_VACA');
      }

      // El reparto de una meta personal no se cambia; lo demás sí.
      const patched = await api(`/vacas/${id}`, {
        method: 'PATCH',
        token: owner.token,
        body: { split: 'personalizado', goal: 2500000 },
      });
      assert.equal(patched.status, 200);
      assert.equal(patched.body.split, 'igual');
      assert.equal(patched.body.goal, 2500000);

      // Aportar funciona igual que en una vaca: queda el gasto de ahorro en sus movimientos.
      const aporte = await api(`/vacas/${id}/contributions`, {
        method: 'POST',
        token: owner.token,
        body: { amount: 50000, date: today() },
      });
      assert.equal(aporte.status, 201);
      assert.equal(aporte.body.vaca.total, 50000);
      assert.equal(aporte.body.transaction.category, 'ahorro_inversion');
    });
  },
);

test('pasar a Metas una vaca de un solo integrante (FT-0066)', options, async () => {
  await withApi(async (api) => {
    const owner = await newUser();
    const solo = await api('/vacas', { method: 'POST', token: owner.token, body: { name: 'Moto', goal: 3000000 } });
    await api(`/vacas/${solo.body.id}/invitations`, {
      method: 'POST',
      token: owner.token,
      body: { email: `x-${randomUUID()}${TEST_DOMAIN}` },
    });
    await api(`/vacas/${solo.body.id}/contributions`, {
      method: 'POST',
      token: owner.token,
      body: { amount: 50000, date: today() },
    });

    const moved = await api(`/vacas/${solo.body.id}/personal`, { method: 'POST', token: owner.token });
    assert.equal(moved.status, 200);
    assert.equal(moved.body.personal, true);
    assert.equal(moved.body.code, null, 'una meta no muestra el código');
    assert.equal(moved.body.total, 50000, 'los aportes se conservan');
    assert.deepEqual(moved.body.invitations ?? [], [], 'se cancelan las invitaciones');
    const metas = await api('/vacas?tipo=personal', { token: owner.token });
    assert.ok(metas.body.some((v) => v.id === solo.body.id));
    assert.equal((await api(`/vacas/${solo.body.id}/personal`, { method: 'POST', token: owner.token })).status, 409);

    // Con más integrantes no se puede, y solo el administrador puede intentarlo.
    const { owner: other, member, vaca } = await vacaWithTwo(api);
    assert.equal((await api(`/vacas/${vaca.id}/personal`, { method: 'POST', token: member.token })).status, 403);
    const blocked = await api(`/vacas/${vaca.id}/personal`, { method: 'POST', token: other.token });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, 'HAS_MEMBERS');

    // Si alguien más aportó y luego salió, tampoco.
    await api(`/vacas/${vaca.id}/contributions`, { method: 'POST', token: member.token, body: { amount: 1000, date: today() } });
    await api(`/vacas/${vaca.id}/members/${member.id}`, { method: 'DELETE', token: member.token });
    const left = await api(`/vacas/${vaca.id}/personal`, { method: 'POST', token: other.token });
    assert.equal(left.status, 409);
  });
});

/**
 * Vaca con `count` miembros (el primero es el dueño), unidos en orden con el código.
 * @param {Api} api
 * @param {number} count
 * @param {object} [overrides]
 * @returns {Promise<{ users: object[], vaca: object }>}
 */
async function vacaWithMany(api, count, overrides = {}) {
  const users = [await newUser()];
  const created = await api('/vacas', {
    method: 'POST',
    token: users[0].token,
    body: { name: 'Vaca de cuentas', goal: 1800000, ...overrides },
  });
  assert.equal(created.status, 201);
  for (let i = 1; i < count; i += 1) {
    users.push(await newUser());
    const joined = await api('/vacas/join', { method: 'POST', token: users[i].token, body: { code: created.body.code } });
    assert.equal(joined.status, 201);
  }
  return { users, vaca: created.body };
}

/** Detalle de la vaca como lo ve `user`, con cuota y pendiente por miembro (en el orden dado). */
async function shares(api, vacaId, viewer, users) {
  const { body } = await api(`/vacas/${vacaId}`, { token: viewer.token });
  const by = Object.fromEntries(body.members.map((m) => [m.userId, m]));
  return {
    detail: body,
    quotas: users.map((u) => by[u.id]?.quota),
    pending: users.map((u) => by[u.id]?.remaining),
  };
}

/** El miembro sale de la vaca. */
async function leave(api, vacaId, user) {
  assert.equal((await api(`/vacas/${vacaId}/members/${user.id}`, { method: 'DELETE', token: user.token })).status, 204);
}

const sumOf = (list) => list.reduce((a, b) => a + b, 0);

test('partes iguales: pendientes propios y suma igual a lo que falta (L4)', options, async () => {
  await withApi(async (api) => {
    const { users, vaca } = await vacaWithMany(api, 3);
    await contribute(api, users[0], vaca.id, { amount: 300000 });
    await contribute(api, users[1], vaca.id, { amount: 120000 });
    const s = await shares(api, vaca.id, users[0], users);
    assert.deepEqual(s.quotas, [600000, 600000, 600000]);
    assert.deepEqual(s.pending, [300000, 480000, 600000]);
    assert.equal(s.detail.total, 420000);
    assert.equal(s.detail.projection.remaining, 1380000);
    assert.equal(sumOf(s.pending), 1380000);
    assert.equal(s.detail.myRemaining, 300000);
    assert.deepEqual(s.detail.allocation, { unassigned: 0, overAssigned: 0 });
  });
});

test('F-04: quien sale deja sus aportes y lo que falta se reparte entre los activos', options, async () => {
  await withApi(async (api) => {
    // Ejemplo 1: C aporta 600.000 y se va; A y B deben 600.000 cada uno.
    let { users, vaca } = await vacaWithMany(api, 3);
    await contribute(api, users[2], vaca.id, { amount: 600000 });
    await leave(api, vaca.id, users[2]);
    let s = await shares(api, vaca.id, users[0], users.slice(0, 2));
    assert.deepEqual(s.pending, [600000, 600000]);
    assert.equal(sumOf(s.pending), 1800000 - s.detail.total);

    // Si C vuelve a unirse, su aporte cuenta una sola vez: pendientes 600.000, 600.000 y 0.
    const back = await api('/vacas/join', { method: 'POST', token: users[2].token, body: { code: vaca.code } });
    assert.equal(back.status, 201);
    s = await shares(api, vaca.id, users[0], users);
    assert.equal(s.detail.total, 600000);
    assert.deepEqual(s.pending, [600000, 600000, 0]);
    assert.equal(sumOf(s.pending), 1200000);

    // Ejemplo 2: A ya había aportado 300.000 -> A 300.000 y B 600.000 (suma 900.000).
    ({ users, vaca } = await vacaWithMany(api, 3));
    await contribute(api, users[0], vaca.id, { amount: 300000 });
    await contribute(api, users[2], vaca.id, { amount: 600000 });
    await leave(api, vaca.id, users[2]);
    s = await shares(api, vaca.id, users[0], users.slice(0, 2));
    assert.deepEqual(s.pending, [300000, 600000]);
    assert.equal(sumOf(s.pending), 900000);

    // Ejemplo 3: A aportó 800.000 y C 600.000 -> faltan 400.000: A 0 y B 400.000.
    ({ users, vaca } = await vacaWithMany(api, 3));
    await contribute(api, users[0], vaca.id, { amount: 800000 });
    await contribute(api, users[2], vaca.id, { amount: 600000 });
    await leave(api, vaca.id, users[2]);
    s = await shares(api, vaca.id, users[0], users.slice(0, 2));
    assert.deepEqual(s.pending, [0, 400000]);
    assert.equal(sumOf(s.pending), 400000);
    assert.ok(s.pending.every((p) => p >= 0));
  });
});

test('F-06: $100.000 entre 3 son 33.334/33.333/33.333 y "poner lo que me falta" completa la meta', options, async () => {
  await withApi(async (api) => {
    const { users, vaca } = await vacaWithMany(api, 3, { goal: 100000 });
    let s = await shares(api, vaca.id, users[0], users);
    assert.deepEqual(s.quotas, [33334, 33333, 33333]);
    assert.equal(sumOf(s.quotas), 100000);
    for (const u of users) {
      const mine = (await api(`/vacas/${vaca.id}`, { token: u.token })).body.myRemaining;
      assert.equal((await contribute(api, u, vaca.id, { amount: mine })).status, 201);
    }
    s = await shares(api, vaca.id, users[0], users);
    assert.equal(s.detail.status, 'completada');
    assert.deepEqual(s.pending, [0, 0, 0]);
    assert.equal(s.detail.projection.remaining, 0);

    // Con 99.999 reunidos sigue activa y falta 1 peso (no se oculta tras el 100 % redondeado).
    const other = await vacaWithMany(api, 3, { goal: 100000 });
    await contribute(api, other.users[0], other.vaca.id, { amount: 33334 });
    await contribute(api, other.users[1], other.vaca.id, { amount: 33333 });
    await contribute(api, other.users[2], other.vaca.id, { amount: 33332 });
    s = await shares(api, other.vaca.id, other.users[0], other.users);
    assert.equal(s.detail.total, 99999);
    assert.equal(s.detail.status, 'activa');
    assert.equal(s.detail.projection.remaining, 1);
    assert.deepEqual(s.pending, [0, 0, 1]);
    assert.ok(s.detail.percentage < 100);
  });
});

test('VAC-05: cuotas a medida que no cuadran se informan en allocation, sin redistribuir en silencio', options, async () => {
  await withApi(async (api) => {
    const setQuota = (vacaId, owner, user, quota) =>
      api(`/vacas/${vacaId}/members/${user.id}`, { method: 'PATCH', token: owner.token, body: { quota } });
    const { users, vaca } = await vacaWithMany(api, 3, { split: 'personalizado' });
    const [owner] = users;

    // Tres fijas de 500.000 en 1.800.000: 300.000 sin responsable.
    for (const u of users) await setQuota(vaca.id, owner, u, 500000);
    let s = await shares(api, vaca.id, owner, users);
    assert.deepEqual(s.quotas, [500000, 500000, 500000]);
    assert.deepEqual(s.detail.allocation, { unassigned: 300000, overAssigned: 0 });

    // Dos fijas de 1.500.000: se pasan 1.200.000 y el tercero queda en 0, no en negativo.
    await setQuota(vaca.id, owner, users[0], 1500000);
    await setQuota(vaca.id, owner, users[1], 1500000);
    await setQuota(vaca.id, owner, users[2], null);
    s = await shares(api, vaca.id, owner, users);
    assert.deepEqual(s.quotas, [1500000, 1500000, 0]);
    assert.deepEqual(s.detail.allocation, { unassigned: 0, overAssigned: 1200000 });

    // 80/10/10 en montos: una fija de 1.440.000 y dos automáticas de 180.000 cuadran.
    await setQuota(vaca.id, owner, users[0], 1440000);
    await setQuota(vaca.id, owner, users[1], null);
    s = await shares(api, vaca.id, owner, users);
    assert.deepEqual(s.quotas, [1440000, 180000, 180000]);
    assert.deepEqual(s.detail.allocation, { unassigned: 0, overAssigned: 0 });

    // Fijas 1.440.000/180.000/180.000 y la meta sube a 2.000.000: faltan 200.000 por asignar.
    await setQuota(vaca.id, owner, users[1], 180000);
    await setQuota(vaca.id, owner, users[2], 180000);
    const raised = await api(`/vacas/${vaca.id}`, { method: 'PATCH', token: owner.token, body: { goal: 2000000 } });
    assert.equal(raised.status, 200);
    s = await shares(api, vaca.id, owner, users);
    assert.deepEqual(s.quotas, [1440000, 180000, 180000]);
    assert.deepEqual(s.detail.allocation, { unassigned: 200000, overAssigned: 0 });
  });
});

test('cambiar entre partes iguales y cuotas a medida muestra el desfase sin redistribuir (L4)', options, async () => {
  await withApi(async (api) => {
    const { users, vaca } = await vacaWithMany(api, 3);
    const [owner] = users;
    const patch = (body) => api(`/vacas/${vaca.id}`, { method: 'PATCH', token: owner.token, body });
    await patch({ split: 'personalizado' });
    await api(`/vacas/${vaca.id}/members/${users[1].id}`, { method: 'PATCH', token: owner.token, body: { quota: 1000000 } });
    await api(`/vacas/${vaca.id}/members/${users[2].id}`, { method: 'PATCH', token: owner.token, body: { quota: 1000000 } });
    let s = await shares(api, vaca.id, owner, users);
    assert.deepEqual(s.quotas, [0, 1000000, 1000000]);
    assert.deepEqual(s.detail.allocation, { unassigned: 0, overAssigned: 200000 });

    // De vuelta a partes iguales se borran las fijas y todo cuadra.
    await patch({ split: 'igual' });
    s = await shares(api, vaca.id, owner, users);
    assert.deepEqual(s.quotas, [600000, 600000, 600000]);
    assert.deepEqual(s.detail.allocation, { unassigned: 0, overAssigned: 0 });
  });
});

test('partes iguales no divisibles con ex miembros: la suma de pendientes es exacta (D-B + D-C)', options, async () => {
  await withApi(async (api) => {
    const { users, vaca } = await vacaWithMany(api, 4, { goal: 100001 });
    await contribute(api, users[3], vaca.id, { amount: 10000 });
    await leave(api, vaca.id, users[3]);
    const active = users.slice(0, 3);
    const s = await shares(api, vaca.id, users[0], active);
    assert.deepEqual(s.quotas, [30001, 30000, 30000]);
    assert.equal(sumOf(s.pending), 100001 - 10000);
    assert.ok(s.pending.every(Number.isInteger));
  });
});

test('crear con Idempotency-Key: repetirla no crea otra meta; sin llave, como siempre (B04-9)', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const other = await newUser();
    const create = (body, key, token = me.token) => api('/vacas', { method: 'POST', token, key, body });
    const names = async (token = me.token) => (await api('/vacas', { token })).body.map((v) => v.name).sort();
    const key = `meta-${randomUUID()}`;
    const moto = { name: 'Moto', goal: 5000000, personal: true };

    const first = await create(moto, key);
    assert.equal(first.status, 201);
    assert.equal(first.replayed, null);
    assert.ok(!('replayed' in first.body), 'la marca va en la cabecera, no en el cuerpo');
    const again = await create(moto, key);
    assert.equal(again.status, 201);
    assert.equal(again.replayed, 'true');
    assert.deepEqual(again.body, first.body);

    for (const change of [{ name: 'Carro' }, { goal: 1 }, { personal: false }]) {
      const reused = await create({ ...moto, ...change }, key);
      assert.equal(reused.status, 409);
      assert.equal(reused.body.error.code, 'IDEMPOTENCY_KEY_REUSED');
    }
    assert.equal((await create(moto, 'corta')).status, 400);
    assert.deepEqual(await names(), ['Moto']);

    // Varias a la vez con la misma llave: una sola vaca (también en grupo).
    const twin = `vaca-${randomUUID()}`;
    const many = await Promise.all([1, 2, 3, 4, 5].map(() => create({ name: 'Paseo', goal: 900000 }, twin)));
    assert.deepEqual(many.map((r) => r.status), [201, 201, 201, 201, 201]);
    assert.equal(new Set(many.map((r) => r.body.id)).size, 1);
    assert.equal(many.filter((r) => r.replayed === 'true').length, 4);

    // La llave es de cada persona.
    const theirs = await create(moto, key, other.token);
    assert.equal(theirs.status, 201);
    assert.equal(theirs.replayed, null);
    assert.notEqual(theirs.body.id, first.body.id);

    for (let i = 0; i < 2; i += 1) assert.equal((await create({ name: 'Viaje', goal: 100 })).status, 201);
    assert.deepEqual(await names(), ['Moto', 'Paseo', 'Viaje', 'Viaje']);
    assert.deepEqual(await names(other.token), ['Moto']);
  });
});

test('crear con Idempotency-Key: el reintento no falla porque la fecha ya pasó, y un 422 deja la llave libre (B04-9)', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const create = (body, key) => api('/vacas', { method: 'POST', token: me.token, key, body });
    // Entre estas dos zonas hay 25 horas: el «hoy» de la primera siempre es un día pasado en la segunda.
    const zone = (tz) => pool.query('UPDATE usuarios SET timezone = $2 WHERE id = $1', [me.id, tz]);
    const dayIn = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
    const meta = { name: 'Regalo', goal: 80000, deadline: dayIn('Pacific/Pago_Pago'), personal: true };
    const key = `meta-${randomUUID()}`;

    await zone('Pacific/Pago_Pago');
    const first = await create(meta, key);
    assert.equal(first.status, 201);
    await zone('Pacific/Kiritimati');
    const again = await create(meta, key);
    assert.equal(again.status, 201);
    assert.equal(again.replayed, 'true');
    assert.equal(again.body.id, first.body.id);

    const fresh = `meta-${randomUUID()}`;
    const late = await create(meta, fresh);
    assert.equal(late.status, 422);
    assert.equal(late.body.error.details[0].field, 'deadline');
    const fixed = await create({ ...meta, deadline: dayIn('Pacific/Kiritimati') }, fresh);
    assert.equal(fixed.status, 201);
    assert.equal(fixed.replayed, null);
    assert.equal((await api('/vacas', { token: me.token })).body.length, 2);
  });
});

test('crear con Idempotency-Key: una meta ya borrada no revive (B04-9)', options, async () => {
  await withApi(async (api) => {
    const me = await newUser();
    const send = { method: 'POST', token: me.token, key: `meta-${randomUUID()}`, body: { name: 'Fondo', goal: 1000, personal: true } };
    const first = await api('/vacas', send);
    assert.equal((await api(`/vacas/${first.body.id}`, { method: 'DELETE', token: me.token })).status, 204);
    const again = await api('/vacas', send);
    assert.equal(again.status, 404);
    assert.equal(again.body.error.code, 'NOT_FOUND');
    assert.deepEqual((await api('/vacas', { token: me.token })).body, []);
  });
});
