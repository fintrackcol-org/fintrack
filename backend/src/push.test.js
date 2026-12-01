import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from './errors/app-error.js';
import {
  parseDeviceBody,
  parseDeviceTokenBody,
  parseReminderSettings,
  parseSubscribeBody,
  parseUnsubscribeBody,
} from './validators/push.validator.js';
import { createPushSender } from './services/push-sender.service.js';
import { createFcmSender } from './services/fcm-sender.service.js';
import { createPushService } from './services/push.service.js';
import {
  checkReminderDue,
  createReminderScheduler,
  dailyReminderPayload,
  reminderSince,
} from './services/reminder-scheduler.service.js';

/** Sin avisos de negocios (FT-0058): estas pruebas no los miran. */
const NO_BUSINESS_ALERTS = {
  listAccountAlerts: async () => [],
  listTaxDateAlerts: async () => [],
  listRecorders: async () => [],
  markAccountAlert: async () => {},
  markTaxDateAlert: async () => {},
};

const SUBSCRIPTION = {
  endpoint: 'https://push.example.com/abc',
  keys: { p256dh: 'clave-publica', auth: 'secreto' },
};

/**
 * @param {() => unknown} fn
 * @param {number} status
 * @param {string} [field] Campo que debe aparecer en `details`.
 * @returns {void}
 */
function assertAppError(fn, status, field) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof AppError);
    assert.equal(err.statusCode, status);
    assert.equal(err.code, 'VALIDATION_ERROR');
    if (field)
      assert.ok(
        err.details.some((d) => d.field === field),
        `falta detalle de ${field}`,
      );
    return true;
  });
}

// ---------------------------------------------------------------- validadores

test('parseSubscribeBody acepta una suscripción válida', () => {
  assert.deepEqual(parseSubscribeBody({ subscription: SUBSCRIPTION }), SUBSCRIPTION);
});

test('parseSubscribeBody rechaza con 400 cuerpos sin la forma de una suscripción', () => {
  const bad = [
    undefined,
    {},
    { subscription: 'texto' },
    { subscription: { endpoint: 'http://inseguro.test/x', keys: SUBSCRIPTION.keys } },
    { subscription: { endpoint: 'no-es-url', keys: SUBSCRIPTION.keys } },
    { subscription: { endpoint: SUBSCRIPTION.endpoint } },
    { subscription: { endpoint: SUBSCRIPTION.endpoint, keys: { p256dh: 'a' } } },
    { subscription: { endpoint: SUBSCRIPTION.endpoint, keys: { p256dh: '', auth: 'b' } } },
  ];
  for (const body of bad) assertAppError(() => parseSubscribeBody(body), 400);
});

test('parseUnsubscribeBody exige un endpoint de texto', () => {
  assert.equal(parseUnsubscribeBody({ endpoint: SUBSCRIPTION.endpoint }), SUBSCRIPTION.endpoint);
  assertAppError(() => parseUnsubscribeBody({}), 400);
  assertAppError(() => parseUnsubscribeBody({ endpoint: 5 }), 400);
});

test('parseReminderSettings acepta varias horas (ordenadas y sin repetir) y [] para desactivar', () => {
  assert.deepEqual(
    parseReminderSettings({ times: ['20:00', '08:30', '20:00'], timezone: 'America/Bogota' }),
    { times: ['08:30', '20:00'], timezone: 'America/Bogota' },
  );
  assert.deepEqual(parseReminderSettings({ times: [], timezone: 'UTC' }), {
    times: [],
    timezone: 'UTC',
  });
});

test('parseReminderSettings sigue aceptando `time` de los clientes anteriores', () => {
  assert.deepEqual(parseReminderSettings({ time: '20:00', timezone: 'UTC' }), {
    times: ['20:00'],
    timezone: 'UTC',
  });
  assert.deepEqual(parseReminderSettings({ time: null, timezone: 'UTC' }), {
    times: [],
    timezone: 'UTC',
  });
});

test('parseReminderSettings: tipos incorrectos → 400; horas, cantidad o zona inválidas → 422 con details', () => {
  assertAppError(() => parseReminderSettings({ time: 20, timezone: 'UTC' }), 400);
  assertAppError(() => parseReminderSettings({ times: '20:00', timezone: 'UTC' }), 400);
  assertAppError(() => parseReminderSettings({ times: [20], timezone: 'UTC' }), 400);
  assertAppError(() => parseReminderSettings({ times: ['20:00'] }), 400);
  assertAppError(() => parseReminderSettings({ timezone: 'UTC' }), 400);
  assertAppError(() => parseReminderSettings(null), 400);
  assertAppError(() => parseReminderSettings({ time: '24:00', timezone: 'UTC' }), 422, 'time');
  assertAppError(() => parseReminderSettings({ times: ['8:00'], timezone: 'UTC' }), 422, 'times');
  assertAppError(
    () =>
      parseReminderSettings({
        times: ['06:00', '09:00', '12:00', '15:00', '18:00', '21:00'],
        timezone: 'UTC',
      }),
    422,
    'times',
  );
  assertAppError(
    () => parseReminderSettings({ times: ['20:00'], timezone: 'Marte/Olimpo' }),
    422,
    'timezone',
  );
});

test('parseDeviceBody acepta un token FCM con android o ios y descarta lo demás', () => {
  assert.deepEqual(parseDeviceBody({ token: 'fcm:APA91b-x_y', platform: 'android', otro: 1 }), {
    token: 'fcm:APA91b-x_y',
    platform: 'android',
  });
  assert.deepEqual(parseDeviceBody({ token: 'x'.repeat(1024), platform: 'ios' }), {
    token: 'x'.repeat(1024),
    platform: 'ios',
  });
});

test('parseDeviceBody: token muy largo o con caracteres raros → 422, no un 500 de la base', () => {
  for (const token of ['x'.repeat(1025), 'abc\u0000def', 'ñandú', 'a b']) {
    assertAppError(() => parseDeviceBody({ token, platform: 'android' }), 422, 'token');
  }
});

test('parseDeviceBody: cuerpo que no sirve → 422 con details por campo', () => {
  /**
   * @param {unknown} body
   * @returns {string[]} Campos marcados en `details`.
   */
  const fields = (body) => {
    try {
      parseDeviceBody(body);
    } catch (err) {
      assert.ok(err instanceof AppError);
      assert.equal(err.statusCode, 422);
      assert.equal(err.code, 'VALIDATION_ERROR');
      return err.details.map((d) => d.field);
    }
    return assert.fail('debía rechazarlo');
  };
  assert.deepEqual(fields(undefined), ['token', 'platform']);
  assert.deepEqual(fields({}), ['token', 'platform']);
  assert.deepEqual(fields({ token: '', platform: 'android' }), ['token']);
  assert.deepEqual(fields({ token: 'con espacio', platform: 'android' }), ['token']);
  assert.deepEqual(fields({ token: 'salto\nde-linea', platform: 'android' }), ['token']);
  assert.deepEqual(fields({ token: 5, platform: 'android' }), ['token']);
  assert.deepEqual(fields({ token: 'x'.repeat(4097), platform: 'android' }), ['token']);
  assert.deepEqual(fields({ token: 'abc', platform: 'web' }), ['platform']);
  assert.deepEqual(fields({ token: 'abc', platform: 'Android' }), ['platform']);
});

test('parseDeviceTokenBody exige el token con las mismas reglas (422)', () => {
  assert.equal(parseDeviceTokenBody({ token: 'fcm-token' }), 'fcm-token');
  assertAppError(() => parseDeviceTokenBody(undefined), 422, 'token');
  assertAppError(() => parseDeviceTokenBody({ token: 'a b' }), 422, 'token');
  assertAppError(() => parseDeviceTokenBody({ token: '' }), 422, 'token');
});

// ---------------------------------------------------------------- emisor

test('el emisor firma con VAPID y reporta ok', async () => {
  const calls = [];
  const sender = createPushSender({
    publicKey: 'pub',
    privateKey: 'priv',
    subject: 'mailto:a@b.co',
    client: {
      sendNotification: async (...args) => {
        calls.push(args);
      },
    },
  });
  assert.equal(sender.isConfigured, true);
  assert.deepEqual(await sender.send(SUBSCRIPTION, { title: 'Hola' }), { ok: true, gone: false });
  assert.equal(calls[0][1], JSON.stringify({ title: 'Hola' }));
  assert.deepEqual(calls[0][2].vapidDetails, {
    subject: 'mailto:a@b.co',
    publicKey: 'pub',
    privateKey: 'priv',
  });
});

test('el emisor marca como "gone" las suscripciones 404/410 y no lanza con otros errores', async () => {
  const failing = (statusCode) =>
    createPushSender({
      publicKey: 'pub',
      privateKey: 'priv',
      client: {
        sendNotification: async () => {
          throw Object.assign(new Error('fallo'), { statusCode });
        },
      },
    });
  assert.deepEqual(await failing(410).send(SUBSCRIPTION, {}), { ok: false, gone: true });
  assert.deepEqual(await failing(404).send(SUBSCRIPTION, {}), { ok: false, gone: true });
  const original = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await failing(500).send(SUBSCRIPTION, {}), { ok: false, gone: false });
  } finally {
    console.error = original;
  }
});

test('sin llaves VAPID el emisor queda desconfigurado', () => {
  assert.equal(
    createPushSender({ publicKey: undefined, privateKey: undefined }).isConfigured,
    false,
  );
});

/**
 * @param {(message: object) => Promise<object>} sendEachForMulticast
 * @returns {{ sender: ReturnType<typeof createFcmSender>, messages: object[] }}
 */
function fakeFcm(sendEachForMulticast) {
  const messages = [];
  const sender = createFcmSender({
    client: {
      sendEachForMulticast: async (message) => {
        messages.push(message);
        return sendEachForMulticast(message);
      },
    },
  });
  return { sender, messages };
}

test('el emisor FCM arma el mensaje: notification, data.url en texto y canal "avisos" de Android', async () => {
  const { sender, messages } = fakeFcm(async ({ tokens }) => ({
    responses: tokens.map(() => ({ success: true })),
  }));
  assert.equal(sender.isConfigured, true);
  const result = await sender.send(['t1', 't2'], {
    title: 'Pago del mes',
    body: 'Mañana vence el arriendo',
    url: '/app/calendario',
  });
  assert.deepEqual(result, { sent: 2, invalid: [] });
  assert.deepEqual(messages[0], {
    tokens: ['t1', 't2'],
    notification: { title: 'Pago del mes', body: 'Mañana vence el arriendo' },
    data: { url: '/app/calendario' },
    android: { priority: 'high', notification: { channelId: 'avisos' } },
  });

  // Sin url no hay data; y lo que vaya en data siempre es texto.
  await sender.send(['t1'], { title: 'Hola', body: 'x' });
  assert.equal('data' in messages[1], false);
  await sender.send(['t1'], { title: 'Hola', body: 'x', url: 42 });
  assert.deepEqual(messages[2].data, { url: '42' });
});

test('el emisor FCM reconoce los tokens inválidos o no registrados y no lanza con otros errores', async () => {
  // invalid-argument no borra: también sale con un mensaje mal armado, y borraría todos los celulares.
  const codes = [
    null,
    'messaging/registration-token-not-registered',
    'messaging/invalid-registration-token',
    'messaging/invalid-argument',
    'messaging/internal-error',
  ];
  const { sender } = fakeFcm(async () => ({
    responses: codes.map((code) =>
      code ? { success: false, error: { code } } : { success: true },
    ),
  }));
  const errors = [];
  const original = console.error;
  console.error = (text) => errors.push(text);
  try {
    assert.deepEqual(await sender.send(['ok', 'viejo', 'roto', 'malo', 'lento'], { title: 'x' }), {
      sent: 1,
      invalid: ['viejo', 'roto'],
    });
    // Si FCM falla del todo (red, credenciales) tampoco lanza.
    const down = fakeFcm(async () => Promise.reject(new Error('sin red'))).sender;
    assert.deepEqual(await down.send(['t1'], { title: 'x' }), { sent: 0, invalid: [] });
  } finally {
    console.error = original;
  }
  assert.equal(errors.length, 3);
  assert.match(errors.join(' '), /invalid-argument/);
  assert.match(errors.join(' '), /internal-error/);
  assert.doesNotMatch(errors.join(' '), /lento/, 'no registra los tokens');
});

test('el emisor FCM no llama a Firebase si el usuario no tiene celulares', async () => {
  const { sender, messages } = fakeFcm(async () => assert.fail('no debía enviar'));
  assert.deepEqual(await sender.send([], { title: 'x' }), { sent: 0, invalid: [] });
  assert.equal(messages.length, 0);
});

test('sin cuenta de servicio, o si no es JSON válido, FCM queda apagado sin imprimir el secreto', async () => {
  const warnings = [];
  const original = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    assert.equal(createFcmSender({ serviceAccount: undefined }).isConfigured, false);
    assert.equal(warnings.length, 0, 'si falta no se queja aquí (lo dice server.js al arrancar)');
    for (const serviceAccount of [
      '{"private_key":"SECRETO-123", roto',
      '{"project_id":"rinde","private_key_id":"SECRETO-123"}',
    ]) {
      const sender = createFcmSender({ serviceAccount });
      assert.equal(sender.isConfigured, false);
      assert.deepEqual(await sender.send(['t1'], { title: 'x' }), { sent: 0, invalid: [] });
    }
  } finally {
    console.warn = original;
  }
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /FIREBASE_SERVICE_ACCOUNT/);
  assert.doesNotMatch(warnings.join(' '), /SECRETO/);
});

// ---------------------------------------------------------------- servicio

/**
 * @param {object} [overrides]
 * @returns {{ service: ReturnType<typeof createPushService>, store: object }}
 */
function buildService(overrides = {}) {
  const store = {
    saved: [],
    deleted: [],
    devices: [SUBSCRIPTION],
    removedOnSend: [],
    inbox: [],
    phones: [],
    removedPhones: [],
  };
  const service = createPushService({
    vapidPublicKey: 'clave-vapid',
    sender: overrides.sender ?? {
      isConfigured: true,
      send: async () => ({ ok: true, gone: false }),
    },
    subscriptions: {
      upsertSubscription: async (data) => store.saved.push(data),
      deleteSubscription: async (data) => {
        store.deleted.push(data);
        return overrides.deleteResult ?? true;
      },
      deleteSubscriptionByEndpoint: async (endpoint) => store.removedOnSend.push(endpoint),
      listSubscriptionsByUser: async () => store.devices,
    },
    fcm: overrides.fcm ?? { isConfigured: false, send: async () => assert.fail('FCM apagado') },
    devices: {
      upsertDevice: async (data) => store.phones.push(['upsert', data]),
      deleteDevice: async (data) => store.phones.push(['delete', data]),
      deleteDevicesByToken: async (tokens) => store.removedPhones.push(tokens),
      listDeviceTokensByUser: overrides.listDeviceTokensByUser ?? (async () => ['tok-1', 'tok-2']),
    },
    reminders: {
      findReminderSettings: async () =>
        'settings' in overrides
          ? overrides.settings
          : { times: ['08:00', '20:00'], timezone: 'UTC', cardReminders: true },
      saveReminderSettings: async (_id, settings) =>
        overrides.settings === null ? null : settings,
    },
    inbox: overrides.inbox ?? {
      record: async (userId, payload) => store.inbox.push([userId, payload]),
    },
  });
  return { service, store };
}

test('getVapidPublicKey devuelve la llave, o 500 si el push no está configurado', () => {
  assert.deepEqual(buildService().service.getVapidPublicKey(), { key: 'clave-vapid' });
  const unconfigured = createPushService({ vapidPublicKey: undefined });
  assert.throws(
    () => unconfigured.getVapidPublicKey(),
    (err) => err.statusCode === 500 && err.code === 'INTERNAL_ERROR',
  );
});

test('subscribe guarda la suscripción del usuario', async () => {
  const { service, store } = buildService();
  await service.subscribe('u1', SUBSCRIPTION);
  assert.deepEqual(store.saved, [{ userId: 'u1', ...SUBSCRIPTION }]);
});

test('unsubscribe responde 404 si la suscripción no existe o es de otro usuario', async () => {
  const { service } = buildService({ deleteResult: false });
  await assert.rejects(
    () => service.unsubscribe('u1', SUBSCRIPTION.endpoint),
    (err) => err.statusCode === 404 && err.code === 'NOT_FOUND',
  );
  await buildService().service.unsubscribe('u1', SUBSCRIPTION.endpoint);
});

test('sendToUser envía a cada dispositivo y borra los que el navegador dio de baja', async () => {
  const { service, store } = buildService({
    sender: { isConfigured: true, send: async () => ({ ok: false, gone: true }) },
  });
  assert.deepEqual(await service.sendToUser('u1', { title: 'x' }), { sent: 0, removed: 1 });
  assert.deepEqual(store.removedOnSend, [SUBSCRIPTION.endpoint]);

  const ok = buildService();
  assert.deepEqual(await ok.service.sendToUser('u1', { title: 'x' }), { sent: 1, removed: 0 });
});

test('sendToUser no envía push si no está configurado, pero el aviso queda en la bandeja', async () => {
  const { service, store } = buildService({
    sender: { isConfigured: false, send: async () => assert.fail() },
  });
  assert.deepEqual(await service.sendToUser('u1', { title: 'Vaca' }), { sent: 0, removed: 0 });
  assert.deepEqual(store.inbox, [['u1', { title: 'Vaca' }]]);
});

test('sendToUser: con inbox false no guarda, y si la bandeja falla el push igual sale (FT-0045)', async () => {
  const quiet = buildService();
  assert.deepEqual(await quiet.service.sendToUser('u1', { title: 'x' }, { inbox: false }), {
    sent: 1,
    removed: 0,
  });
  assert.deepEqual(quiet.store.inbox, []);

  const errors = [];
  const original = console.error;
  console.error = (text) => errors.push(text);
  try {
    const broken = buildService({
      inbox: { record: async () => Promise.reject(new Error('sin base')) },
    });
    assert.deepEqual(await broken.service.sendToUser('u1', { title: 'x' }), {
      sent: 1,
      removed: 0,
    });
  } finally {
    console.error = original;
  }
  assert.match(errors[0], /bandeja/);
});

test('registerDevice y unregisterDevice pasan el token del usuario al repositorio', async () => {
  const { service, store } = buildService();
  await service.registerDevice('u1', { token: 'tok-1', platform: 'android' });
  await service.unregisterDevice('u1', 'tok-1');
  assert.deepEqual(store.phones, [
    ['upsert', { userId: 'u1', token: 'tok-1', platform: 'android' }],
    ['delete', { userId: 'u1', token: 'tok-1' }],
  ]);
});

test('sendToUser suma Web Push y FCM, y borra los tokens que FCM marca como inválidos', async () => {
  const calls = [];
  const { service, store } = buildService({
    fcm: {
      isConfigured: true,
      send: async (tokens, payload) => {
        calls.push([tokens, payload]);
        return { sent: 1, invalid: ['tok-2'] };
      },
    },
  });
  assert.deepEqual(await service.sendToUser('u1', { title: 'x', url: '/app' }), {
    sent: 2,
    removed: 1,
  });
  assert.deepEqual(calls, [[['tok-1', 'tok-2'], { title: 'x', url: '/app' }]]);
  assert.deepEqual(store.removedPhones, [['tok-2']]);

  // Solo FCM (sin llaves VAPID): igual llega al celular.
  const mobileOnly = buildService({
    sender: { isConfigured: false, send: async () => assert.fail() },
    fcm: { isConfigured: true, send: async (tokens) => ({ sent: tokens.length, invalid: [] }) },
  });
  assert.deepEqual(await mobileOnly.service.sendToUser('u1', { title: 'x' }), {
    sent: 2,
    removed: 0,
  });
  assert.deepEqual(mobileOnly.store.removedPhones, []);
});

test('sendToUser: si FCM falla, el Web Push y la bandeja siguen igual', async () => {
  const errors = [];
  const original = console.error;
  console.error = (text) => errors.push(text);
  try {
    const { service, store } = buildService({
      fcm: { isConfigured: true, send: async () => assert.fail('no debía llegar') },
      listDeviceTokensByUser: async () => Promise.reject(new Error('sin base')),
    });
    assert.deepEqual(await service.sendToUser('u1', { title: 'Vaca' }), { sent: 1, removed: 0 });
    assert.deepEqual(store.inbox, [['u1', { title: 'Vaca' }]]);
  } finally {
    console.error = original;
  }
  assert.match(errors[0], /app móvil/);
});

test('reminder-settings: lee y actualiza; con cuenta inexistente responde 401', async () => {
  const { service } = buildService();
  assert.deepEqual(await service.getReminderSettings('u1'), {
    times: ['08:00', '20:00'],
    time: '08:00',
    timezone: 'UTC',
    cardReminders: true,
  });
  assert.deepEqual(
    await service.updateReminderSettings('u1', {
      times: [],
      timezone: 'UTC',
      cardReminders: false,
    }),
    { times: [], time: null, timezone: 'UTC', cardReminders: false },
  );
  const gone = buildService({ settings: null }).service;
  await assert.rejects(
    () => gone.getReminderSettings('u1'),
    (err) => err.statusCode === 401,
  );
});

// ---------------------------------------------------------------- programador

test('checkReminderDue respeta la zona horaria del usuario', () => {
  // 01:00 UTC del 14/10 = 20:00 del 13/10 en Bogotá (UTC-5).
  const now = new Date('2026-10-14T01:00:00Z');
  assert.equal(checkReminderDue({ time: '20:00', timezone: 'America/Bogota', now }).due, true);
  assert.equal(checkReminderDue({ time: '20:00', timezone: 'UTC', now }).due, false);
  assert.equal(checkReminderDue({ time: '01:00', timezone: 'UTC', now }).due, true);
});

test('checkReminderDue tolera unos minutos de retraso y no avisa antes de la hora', () => {
  const at = (hhmm) => new Date(`2026-10-14T${hhmm}:00Z`);
  const due = (hhmm) => checkReminderDue({ time: '20:00', timezone: 'UTC', now: at(hhmm) }).due;
  assert.equal(due('19:59'), false);
  assert.equal(due('20:00'), true);
  assert.equal(due('20:04'), true);
  assert.equal(due('20:05'), false);
});

test('checkReminderDue usa la misma clave de día al cruzar la medianoche local', () => {
  const before = checkReminderDue({
    time: '23:58',
    timezone: 'UTC',
    now: new Date('2026-10-14T23:58:00Z'),
  });
  const after = checkReminderDue({
    time: '23:58',
    timezone: 'UTC',
    now: new Date('2026-10-15T00:01:00Z'),
  });
  assert.equal(before.due, true);
  assert.equal(after.due, true);
  assert.equal(before.key, after.key);
});

test('el programador envía una vez al día y omite a quien no tiene notificaciones activadas', async () => {
  const sent = [];
  const logs = [];
  let clock = new Date('2026-10-14T01:00:00Z');
  const scheduler = createReminderScheduler({
    listDueDebts: async () => [],
    businessReminders: NO_BUSINESS_ALERTS,
    listLiquidityUsers: async () => [],
    listCommitments: async () => [],
    hasMovementSince: async () => false,
    listCardUsers: async () => [],
    listCandidates: async () => [
      { id: 'con-push', times: ['20:00'], timezone: 'America/Bogota', hasSubscription: true },
      { id: 'sin-push', times: ['20:00'], timezone: 'America/Bogota', hasSubscription: false },
      { id: 'otra-hora', times: ['07:00'], timezone: 'America/Bogota', hasSubscription: true },
    ],
    sendToUser: async (id, payload) => sent.push([id, payload]),
    now: () => clock,
    log: { info: (m) => logs.push(m), error: (m) => assert.fail(m) },
  });

  assert.deepEqual(await scheduler.tick(), { sent: 1, skipped: 1 });
  // 01:00 UTC del 14 son las 20:00 del 13 en Bogotá.
  assert.deepEqual(sent, [['con-push', dailyReminderPayload('20:00', '2026-10-13')]]);
  assert.match(logs[0], /sin-push/);

  // Un minuto después, dentro de la ventana: no se repite.
  clock = new Date('2026-10-14T01:01:00Z');
  assert.deepEqual(await scheduler.tick(), { sent: 0, skipped: 0 });

  // Al día siguiente vuelve a enviarse.
  clock = new Date('2026-10-15T01:00:00Z');
  assert.deepEqual(await scheduler.tick(), { sent: 1, skipped: 1 });
});

test('un fallo con un usuario no impide avisar a los demás', async () => {
  const sent = [];
  const errors = [];
  const scheduler = createReminderScheduler({
    listDueDebts: async () => [],
    businessReminders: NO_BUSINESS_ALERTS,
    listLiquidityUsers: async () => [],
    listCommitments: async () => [],
    hasMovementSince: async () => false,
    listCardUsers: async () => [],
    listCandidates: async () => [
      { id: 'falla', times: ['20:00'], timezone: 'UTC', hasSubscription: true },
      { id: 'bien', times: ['20:00'], timezone: 'UTC', hasSubscription: true },
    ],
    sendToUser: async (id) => {
      if (id === 'falla') throw new Error('boom');
      sent.push(id);
    },
    now: () => new Date('2026-10-14T20:00:00Z'),
    log: { info: () => {}, error: (m) => errors.push(m) },
  });
  assert.deepEqual(await scheduler.tick(), { sent: 1, skipped: 0 });
  assert.deepEqual(sent, ['bien']);
  assert.match(errors[0], /falla/);
});

test('el programador envía cada hora del usuario por separado, una vez al día cada una', async () => {
  const sent = [];
  let clock = new Date('2026-10-14T13:00:00Z'); // 08:00 en Bogotá
  const scheduler = createReminderScheduler({
    listDueDebts: async () => [],
    businessReminders: NO_BUSINESS_ALERTS,
    listLiquidityUsers: async () => [],
    listCommitments: async () => [],
    hasMovementSince: async () => false,
    listCardUsers: async () => [],
    listCandidates: async () => [
      { id: 'u1', times: ['08:00', '20:00'], timezone: 'America/Bogota', hasSubscription: true },
    ],
    sendToUser: async (id) => sent.push(id),
    now: () => clock,
    log: { info: () => {}, error: (m) => assert.fail(m) },
  });

  assert.deepEqual(await scheduler.tick(), { sent: 1, skipped: 0 }); // la de las 8
  assert.deepEqual(await scheduler.tick(), { sent: 0, skipped: 0 }); // no se repite

  clock = new Date('2026-10-15T01:00:00Z'); // 20:00 en Bogotá
  assert.deepEqual(await scheduler.tick(), { sent: 1, skipped: 0 }); // la de las 20
  assert.deepEqual(sent, ['u1', 'u1']);
});

test('el recordatorio abre Anotar gasto; tarde y noche tienen sus mensajes y cambian cada día', () => {
  const morning = dailyReminderPayload('08:00', '2026-11-30');
  assert.deepEqual(morning, {
    title: 'Rinde',
    body: '¿Ya registraste tus gastos de hoy?',
    url: '/app/anotar?tipo=gasto',
  });
  const afternoon = dailyReminderPayload('14:45', '2026-11-30');
  const night = dailyReminderPayload('20:45', '2026-11-30');
  assert.equal(afternoon.url, '/app/anotar?tipo=gasto');
  assert.equal(night.url, '/app/anotar?tipo=gasto');
  assert.notEqual(afternoon.title, night.title);
  assert.deepEqual(
    dailyReminderPayload('14:45', '2026-11-30'),
    afternoon,
    'el mismo día, el mismo mensaje',
  );

  const week = ['2026-12-01', '2026-12-02', '2026-12-03'].map(
    (day) => dailyReminderPayload('20:45', day).title,
  );
  assert.equal(new Set(week).size, 3, 'tres días seguidos, tres mensajes distintos');
  // 16:59 aún es tarde; 17:00 ya es noche.
  assert.equal(
    dailyReminderPayload('16:59', '2026-11-30').title,
    dailyReminderPayload('12:00', '2026-11-30').title,
  );
  assert.equal(dailyReminderPayload('17:00', '2026-11-30').title, night.title);
});

test('reminderSince: desde el recordatorio anterior del día, o desde la medianoche local', () => {
  const times = ['14:45', '20:45'];
  // 20:45:30 en Bogotá (UTC-5).
  const now = new Date('2026-12-01T01:45:30Z');
  assert.equal(
    reminderSince({ time: '20:45', times, timezone: 'America/Bogota', now }).toISOString(),
    '2026-11-30T19:45:00.000Z',
  );
  // El primero del día mira desde la medianoche local (05:00 UTC).
  assert.equal(
    reminderSince({
      time: '14:45',
      times,
      timezone: 'America/Bogota',
      now: new Date('2026-11-30T19:47:10Z'),
    }).toISOString(),
    '2026-11-30T05:00:00.000Z',
  );
});

test('reminderSince: el día del cambio de horario mira desde la medianoche local real', () => {
  const times = ['14:45', '20:45'];
  // Nueva York: el 8-mar-2026 se adelanta el reloj (medianoche = 05:00 UTC) y el 1-nov se atrasa (04:00 UTC).
  assert.equal(
    reminderSince({
      time: '14:45',
      times,
      timezone: 'America/New_York',
      now: new Date('2026-03-08T18:45:20Z'),
    }).toISOString(),
    '2026-03-08T05:00:00.000Z',
  );
  assert.equal(
    reminderSince({
      time: '14:45',
      times,
      timezone: 'America/New_York',
      now: new Date('2026-11-01T19:45:20Z'),
    }).toISOString(),
    '2026-11-01T04:00:00.000Z',
  );
});

test('si no se puede ver si ya anotó, el recordatorio sale igual', async () => {
  const sent = [];
  const errors = [];
  const scheduler = createReminderScheduler({
    listDueDebts: async () => [],
    businessReminders: NO_BUSINESS_ALERTS,
    listLiquidityUsers: async () => [],
    listCommitments: async () => [],
    listCardUsers: async () => [],
    findUser: async () => null,
    hasMovementSince: async () => {
      throw new Error('base caída');
    },
    listCandidates: async () => [
      { id: 'u1', times: ['20:45'], timezone: 'America/Bogota', hasSubscription: true },
    ],
    sendToUser: async (id) => sent.push(id),
    now: () => new Date('2026-12-01T01:45:00Z'),
    log: { info: () => {}, error: (m) => errors.push(m) },
  });
  assert.deepEqual(await scheduler.tick(), { sent: 1, skipped: 0 });
  assert.deepEqual(sent, ['u1']);
  assert.match(errors[0], /ya anotó/);
});

test('quien ya anotó desde el recordatorio anterior no recibe el siguiente', async () => {
  const sent = [];
  const logs = [];
  const asked = [];
  let anoto = true;
  let clock = new Date('2026-11-30T19:45:00Z'); // 14:45 en Bogotá
  const scheduler = createReminderScheduler({
    listDueDebts: async () => [],
    businessReminders: NO_BUSINESS_ALERTS,
    listLiquidityUsers: async () => [],
    listCommitments: async () => [],
    listCardUsers: async () => [],
    findUser: async () => null,
    hasMovementSince: async (id, since) => {
      asked.push([id, since.toISOString()]);
      return anoto;
    },
    listCandidates: async () => [
      { id: 'u1', times: ['14:45', '20:45'], timezone: 'America/Bogota', hasSubscription: true },
    ],
    sendToUser: async (id, payload) => sent.push([id, payload.url]),
    now: () => clock,
    log: { info: (m) => logs.push(m), error: (m) => assert.fail(m) },
  });

  // Anotó en la mañana: el de la tarde sobra.
  assert.deepEqual(await scheduler.tick(), { sent: 0, skipped: 1 });
  assert.match(logs[0], /ya anotó/);
  assert.deepEqual(asked, [['u1', '2026-11-30T05:00:00.000Z']]);

  // En la noche no ha anotado desde las 14:45: sí sale, y abre Anotar gasto.
  anoto = false;
  clock = new Date('2026-12-01T01:45:00Z');
  assert.deepEqual(await scheduler.tick(), { sent: 1, skipped: 0 });
  assert.deepEqual(asked[1], ['u1', '2026-11-30T19:45:00.000Z']);
  assert.deepEqual(sent, [['u1', '/app/anotar?tipo=gasto']]);
});
