import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from './app.js';
import { createVerifiedSession } from './verified-session.helper.js';
import { pool } from './config/db.js';
import { createPushService } from './services/push.service.js';
import { listReminderCandidates } from './repositories/reminders.repository.js';
import {
  createPasswordResetToken,
  resetPasswordWithToken,
} from './repositories/password-reset-tokens.repository.js';

// Tokens FCM de la app móvil (parche 040). Sin base o sin la tabla se omite con un aviso.
const { rows } = await pool
  .query("SELECT to_regclass('public.push_devices') AS tabla")
  .catch(() => ({ rows: [{ tabla: null }] }));
const options = {
  skip: rows[0].tabla ? false : 'Esquema no aplicado: falta push_devices (parche 040)',
};

const TEST_DOMAIN = '@push-devices-test.fintrack.test';

after(async () => {
  if (!options.skip)
    await pool.query('DELETE FROM usuarios WHERE email LIKE $1', [`%${TEST_DOMAIN}`]);
  await pool.end();
});

/**
 * Levanta la app en un puerto libre, ejecuta `fn` y cierra el servidor.
 * @param {(api: (path: string, init?: object) => Promise<{ status: number, body: object|null }>) => Promise<void>} fn
 * @returns {Promise<void>}
 */
async function withApi(fn) {
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = async (path, { method = 'GET', body, token } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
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

/** @returns {Promise<{ token: string, userId: string }>} */
async function newUser() {
  const session = await createVerifiedSession({
    email: `u-${randomUUID()}${TEST_DOMAIN}`,
    password: 'clave-segura-1',
  });
  return { token: session.accessToken, userId: session.user.id };
}

/**
 * @param {string} token Token FCM.
 * @returns {Promise<{ userId: string, platform: string, updatedAt: Date }|undefined>}
 */
async function stored(token) {
  const { rows: found } = await pool.query(
    'SELECT usuario_id AS "userId", plataforma AS platform, updated_at AS "updatedAt" FROM push_devices WHERE token = $1',
    [token],
  );
  return found[0];
}

test(
  'POST /push/devices: 204, y si el token ya era de otra cuenta pasa a la actual',
  options,
  async () => {
    await withApi(async (api) => {
      const ana = await newUser();
      const beto = await newUser();
      const fcmToken = `fcm-${randomUUID()}`;
      const register = (user, platform) =>
        api('/push/devices', {
          method: 'POST',
          token: user.token,
          body: { token: fcmToken, platform },
        });

      assert.equal(
        (
          await api('/push/devices', {
            method: 'POST',
            body: { token: fcmToken, platform: 'android' },
          })
        ).status,
        401,
      );

      const created = await register(ana, 'android');
      assert.equal(created.status, 204);
      assert.equal(created.body, null);
      assert.equal((await stored(fcmToken)).userId, ana.userId);

      // El celular cambia de cuenta: el token queda de Beto y se actualiza updated_at.
      await pool.query(
        "UPDATE push_devices SET updated_at = now() - interval '1 day' WHERE token = $1",
        [fcmToken],
      );
      const before = (await stored(fcmToken)).updatedAt;
      assert.equal((await register(beto, 'ios')).status, 204);
      const moved = await stored(fcmToken);
      assert.equal(moved.userId, beto.userId);
      assert.equal(moved.platform, 'ios');
      assert.ok(moved.updatedAt > before, 'actualiza updated_at');
      const { rows: count } = await pool.query(
        'SELECT count(*)::int AS n FROM push_devices WHERE token = $1',
        [fcmToken],
      );
      assert.equal(count[0].n, 1, 'un token, una fila');
    });
  },
);

test('POST /push/devices: 422 VALIDATION_ERROR con details por campo', options, async () => {
  await withApi(async (api) => {
    const { token } = await newUser();
    const res = await api('/push/devices', {
      method: 'POST',
      token,
      body: { token: 'con espacio', platform: 'web' },
    });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(
      res.body.error.details.map((d) => d.field),
      ['token', 'platform'],
    );
    const empty = await api('/push/devices', { method: 'POST', token, body: {} });
    assert.equal(empty.status, 422);
  });
});

test(
  'DELETE /push/devices: solo borra el token de la cuenta actual; si no existe, igual 204',
  options,
  async () => {
    await withApi(async (api) => {
      const ana = await newUser();
      const beto = await newUser();
      const fcmToken = `fcm-${randomUUID()}`;
      await api('/push/devices', {
        method: 'POST',
        token: ana.token,
        body: { token: fcmToken, platform: 'android' },
      });
      const remove = (user, body) =>
        api('/push/devices', { method: 'DELETE', token: user.token, body });

      assert.equal((await remove(beto, { token: fcmToken })).status, 204);
      assert.ok(await stored(fcmToken), 'el de otra cuenta sigue');

      assert.equal((await remove(ana, { token: fcmToken })).status, 204);
      assert.equal(await stored(fcmToken), undefined);

      assert.equal((await remove(ana, { token: `no-existe-${randomUUID()}` })).status, 204);
      const bad = await remove(ana, { token: '' });
      assert.equal(bad.status, 422);
      assert.deepEqual(
        bad.body.error.details.map((d) => d.field),
        ['token'],
      );
    });
  },
);

test('sendToUser borra de la base los tokens que FCM marca como inválidos', options, async () => {
  const { userId } = await newUser();
  const good = `fcm-bueno-${randomUUID()}`;
  const stale = `fcm-viejo-${randomUUID()}`;
  const service = createPushService({
    sender: { isConfigured: false, send: async () => assert.fail() },
    fcm: {
      isConfigured: true,
      send: async (tokens) => ({ sent: tokens.length - 1, invalid: [stale] }),
    },
    inbox: { record: async () => {} },
  });
  await service.registerDevice(userId, { token: good, platform: 'android' });
  await service.registerDevice(userId, { token: stale, platform: 'android' });

  assert.deepEqual(await service.sendToUser(userId, { title: 'x', body: 'y' }), {
    sent: 1,
    removed: 1,
  });
  assert.ok(await stored(good));
  assert.equal(await stored(stale), undefined);
});

test('el recordatorio diario cuenta a quien solo tiene la app móvil', options, async () => {
  const { userId } = await newUser();
  await pool.query("UPDATE usuarios SET reminder_times = '{20:00}' WHERE id = $1", [userId]);
  const find = async () => (await listReminderCandidates()).find((c) => c.id === userId);
  assert.equal((await find()).hasSubscription, false);

  await createPushService().registerDevice(userId, {
    token: `fcm-${randomUUID()}`,
    platform: 'android',
  });
  assert.equal((await find()).hasSubscription, true);
});

test(
  'al restablecer la contraseña se borran los celulares de esa cuenta, no los de otras',
  options,
  async () => {
    const ana = await newUser();
    const beto = await newUser();
    const service = createPushService();
    const anaPhone = `fcm-ana-${randomUUID()}`;
    const betoPhone = `fcm-beto-${randomUUID()}`;
    await service.registerDevice(ana.userId, { token: anaPhone, platform: 'android' });
    await service.registerDevice(beto.userId, { token: betoPhone, platform: 'android' });
    const tokenHash = `hash-${randomUUID()}`;
    await createPasswordResetToken({
      userId: ana.userId,
      tokenHash,
      expiresAt: new Date(Date.now() + 60_000),
    });

    assert.equal(await resetPasswordWithToken({ tokenHash, passwordHash: 'x' }), ana.userId);

    // Un celular robado deja de mostrar los avisos (con montos); la app lo registra de nuevo al entrar.
    assert.equal(await stored(anaPhone), undefined);
    assert.ok(await stored(betoPhone));
  },
);
