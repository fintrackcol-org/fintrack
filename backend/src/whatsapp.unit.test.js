import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { env } from './config/env.js';
import { parseSpokenTransaction } from './services/entry-parser.js';
import { MAX_AUDIO_BYTES } from './services/transcription.service.js';
import { MAX_PHOTO_BYTES, parseReceipt } from './services/receipt-reader.service.js';
import { downloadMedia, sendButtons, sendText } from './services/whatsapp-client.service.js';
import {
  REPLIES,
  STRANGER_DAILY_MAX,
  createWhatsappService,
  extractMessages,
  isValidSignature,
  maskPhone,
  planProgress,
} from './services/whatsapp.service.js';

const PHONE = '573001112233';
const message = (text, id = 'wamid.1') => ({ id, from: PHONE, text });
const photo = (extra = {}, id = 'wamid.1') => ({
  ...message(null, id),
  photo: { id: 'media-1', mimeType: 'image/jpeg', caption: '', forwarded: false, ...extra },
});
const tap = (button, id = 'wamid.2') => ({ ...message(null, id), button });
const voice = (id = 'wamid.1', mimeType = 'audio/ogg') => ({ ...message(null, id), audio: { id: 'media-1', mimeType } });

/**
 * Servicio con repositorio en memoria.
 * @param {{ linked?: boolean, recent?: number, save?: (userId: string, input: object) => Promise<object>, income?: number, expense?: number, savings?: number, byCategory?: object[], summary?: (userId: string, query: object) => Promise<object>, plan?: object|(() => Promise<object>) }} [options]
 *   `plan`: lo que devuelve Mi plata; por defecto, sin configurar. `last`: el último movimiento del bot.
 *   `receipt`: enciende las fotos; es lo que lee el modelo (un `Error` si falla). `known`: movimientos por `localId`.
 *   `said`: enciende la voz; es lo que se oye en la nota (un `Error` si Groq falla). `media`: lo que entrega Meta.
 * @returns {{ service: ReturnType<typeof createWhatsappService>, sent: string[], saved: object[], queries: object[], statuses: Array<[string, string]>, changes: object[] }}
 */
function setup(options = {}) {
  const {
    linked = true,
    recent = 0,
    save,
    income = 0,
    expense = 0,
    savings = 0,
    byCategory = [],
    summary,
  } = options;
  const plan = options.plan ?? { ready: false };
  const sent = [];
  const saved = [];
  const queries = [];
  const claimed = new Set();
  const mails = [];
  const links = [];
  const recipients = [];
  const alerts = [];
  // Qué pasó con cada mensaje: [tipo, estado].
  const statuses = [];
  const changes = [];
  // Antes de qué hora se buscó el último movimiento.
  const asked = [];
  // Botones de cada propuesta y movimientos ya guardados, por `localId`.
  const offers = [];
  const known = options.known ?? {};
  // Audios pedidos a Meta y enviados a transcribir.
  const heard = [];
  let sends = options.monthSends ?? 0;
  const service = createWhatsappService({
    repository: {
      findUserIdBySender: async () => (linked ? 'usuario-1' : null),
      confirmLink: async (data) => {
        links.push(data);
        return 'linked';
      },
      countRecentMessages: async () => recent,
      countRecentPhotos: async () => options.recentPhotos ?? 0,
      findContact: async () => ({ phone: PHONE }),
      findAccess: async () => options.access ?? 'aprobado',
      countStrangerSends: async () => options.strangerSends ?? 0,
      reserveSend: async ({ max }) => (sends < max ? { id: '1', total: (sends += 1) } : null),
      releaseSend: async () => {
        sends -= 1;
      },
      claimMessage: async ({ messageId, type }) => {
        if (claimed.has(messageId)) return false;
        claimed.add(messageId);
        statuses.push([type, 'pendiente']);
        return true;
      },
      setMessageStatus: async (_messageId, status) => {
        statuses.at(-1)[1] = status;
      },
    },
    findLastFromBot: async (_userId, before) => {
      asked.push(before);
      return options.last ?? null;
    },
    updateTransaction: async (_userId, _id, patch) => {
      changes.push(patch);
      return { ...options.last, ...patch, category: 'alimentacion' };
    },
    removeTransaction: async () => {
      throw new Error('sin base');
    },
    createTransaction:
      save ??
      (async (_userId, input) => {
        saved.push(input);
        known[input.localId] = { ...input, category: 'alimentacion' };
        return known[input.localId];
      }),
    photosEnabled: options.receipt !== undefined,
    photoDailyMax: 1,
    readReceipt: async (file, mimeType, today) => {
      heard.push(['ver', String(file), mimeType]);
      if (options.receipt instanceof Error) throw options.receipt;
      return parseReceipt(JSON.stringify(options.receipt), today);
    },
    findByLocalId: async (_userId, localId) => known[localId] ?? null,
    findSimilar: async () => options.similar ?? null,
    listPending: async () => options.pending ?? [],
    sendButtons: async (to, body, buttons) => {
      recipients.push(to);
      sent.push(body);
      offers.push(buttons);
    },
    // Aviso del presupuesto: aquí solo se anota con qué movimiento se pidió.
    getTransactionAlert:
      options.budgetAlert ??
      (async (userId, transaction) => {
        alerts.push([userId, transaction]);
        return null;
      }),
    listCategories: async () => [{ key: 'alimentacion', name: 'Alimentación' }],
    summarize:
      summary ??
      (async (_userId, query) => {
        queries.push(query);
        return {
          income: { total: income },
          expense: { total: expense, byCategory },
          savings: { total: savings },
        };
      }),
    getPlan: typeof plan === 'function' ? plan : async () => plan,
    getLiquidity: async () => options.liquidity ?? { ready: false },
    voiceEnabled: options.said !== undefined,
    downloadMedia: async (id, maxBytes) => {
      heard.push(['bajar', id, maxBytes]);
      if (options.media instanceof Error) throw options.media;
      return options.media === undefined ? Buffer.from('audio') : options.media;
    },
    transcribe: async (audio, mimeType) => {
      heard.push(['oír', String(audio), mimeType]);
      if (options.said instanceof Error) throw options.said;
      return options.said;
    },
    sendText: async (to, body) => {
      if (options.sendFails) throw new Error('Meta respondió 500');
      recipients.push(to);
      sent.push(body);
    },
    findUser: async () => ({ email: 'ana@ejemplo.co', ...options.user }),
    sendEmail: async (mail) => mails.push(mail),
    monthlyMax: options.monthlyMax ?? 900,
    now: () => new Date('2026-11-02T15:00:00Z'),
    dailyMax: 3,
  });
  return { service, sent, saved, queries, mails, links, recipients, alerts, statuses, changes, asked, heard, offers, sends: () => sends };
}

test('la copia del analizador es igual a la del frontend', async () => {
  const body = (text) => text.slice(text.indexOf('/**\n * Convierte lo que el usuario dijo'));
  const clean = (text) => body(text.replace(/\r\n/g, '\n'));
  const [frontend, backend] = await Promise.all([
    readFile(new URL('../../frontend/src/lib/voiceEntry.js', import.meta.url), 'utf8'),
    readFile(new URL('./services/entry-parser.js', import.meta.url), 'utf8'),
  ]);
  assert.equal(clean(backend), clean(frontend));
});

test('el analizador toma "me entraron" como ingreso', () => {
  const parsed = parseSpokenTransaction('me entraron 15palos de un trabajo');
  assert.equal(parsed.type, 'ingreso');
  assert.equal(parsed.amount, 15_000_000);
  assert.equal(parsed.description, 'Un trabajo');
});

test('la mesada y lo que paga una sola persona se guardan como ingreso', async () => {
  for (const [text, amount, description] of [['me llegó la mesada 400 mil', 400000, 'Mesada'], ['juan me pagó los 50 mil', 50000, 'Juan']]) {
    const { service, saved } = setup();
    await service.handleMessage(message(text));
    assert.deepEqual([saved[0].type, saved[0].amount, saved[0].description], ['ingreso', amount, description]);
  }
});

test('el analizador entiende un gasto y un ingreso', () => {
  const now = new Date('2026-11-02T12:00:00');
  assert.deepEqual(
    (({ type, amount, description }) => ({ type, amount, description }))(
      parseSpokenTransaction('almuerzo 15 mil', now),
    ),
    { type: 'gasto', amount: 15000, description: 'Almuerzo' },
  );
  assert.equal(parseSpokenTransaction('me pagaron 1,2 millones', now).type, 'ingreso');
});

test('el analizador no confunde "doce mil pesos" con mil pesos', () => {
  for (const [text, amount] of [['taxi de doce mil pesos', 12000], ['arriendo doscientos mil pesos', 200000], ['pan mil pesos', 1000]]) {
    assert.equal(parseSpokenTransaction(text).amount, amount, text);
  }
});

test('la firma solo es válida con la clave y el cuerpo correctos', () => {
  const body = Buffer.from('{"a":1}');
  const good = `sha256=${createHmac('sha256', 'secreto').update(body).digest('hex')}`;
  assert.equal(isValidSignature(body, good, 'secreto'), true);
  assert.equal(isValidSignature(Buffer.from('{"a":2}'), good, 'secreto'), false);
  assert.equal(isValidSignature(body, good, 'otra'), false);
  assert.equal(isValidSignature(body, undefined, 'secreto'), false);
  assert.equal(isValidSignature(body, good, undefined), false);
});

test('extractMessages ignora avisos de estado y otros números', () => {
  const value = (id, extra) => ({
    changes: [{ value: { metadata: { phone_number_id: id }, ...extra } }],
  });
  const text = { id: 'm1', from: '+57 300', type: 'text', text: { body: ' hola ' } };
  const payload = {
    entry: [
      value('bot', { statuses: [{ id: 's1' }] }),
      value('otro', { messages: [text] }),
      value('bot', { messages: [text, { id: 'm2', from: '57300', type: 'image' }] }),
    ],
  };
  assert.deepEqual(extractMessages(payload, 'bot'), [
    { id: 'm1', from: '57300', bsuid: null, text: 'hola', sentAt: null },
    { id: 'm2', from: '57300', bsuid: null, text: null, sentAt: null },
  ]);
  assert.deepEqual(extractMessages({}, 'bot'), []);
});

test('extractMessages acepta a quien llega sin número, solo con su BSUID', () => {
  const value = {
    metadata: { phone_number_id: 'bot' },
    contacts: [{ profile: { username: 'jose' }, user_id: 'CO.555' }],
    messages: [
      { id: 'm1', from_user_id: 'CO.555', type: 'text', text: { body: 'FT-AB23CD45' } },
      { id: 'm2', type: 'text', text: { body: 'hola' } },
    ],
  };
  assert.deepEqual(extractMessages({ entry: [{ changes: [{ value }] }] }, 'bot'), [
    { id: 'm1', from: null, bsuid: 'CO.555', text: 'FT-AB23CD45', sentAt: null },
    { id: 'm2', from: null, bsuid: 'CO.555', text: 'hola', sentAt: null },
  ]);
  const nobody = {
    ...value,
    contacts: [],
    messages: [{ id: 'm3', type: 'text', text: { body: 'x' } }],
  };
  assert.deepEqual(extractMessages({ entry: [{ changes: [{ value: nobody }] }] }, 'bot'), []);
});

/**
 * Corre `fn` guardando lo que se escribiría en el log.
 * @param {'error'|'warn'} level
 * @param {() => Promise<void>|void} fn
 * @returns {Promise<string[]>}
 */
async function logged(level, fn) {
  const original = console[level];
  const lines = [];
  console[level] = (line) => lines.push(line);
  try {
    await fn();
  } finally {
    console[level] = original;
  }
  return lines;
}

test('extractMessages trae la hora de Meta, salta las reacciones y descarta un id que no cabe', async () => {
  const from = '573001112233';
  const messages = [
    { id: 'm1', from, type: 'text', text: { body: 'hola' }, timestamp: '1793631600' },
    { id: 'm2', from, type: 'reaction', reaction: { message_id: 'm1', emoji: '👍' }, timestamp: '1793631600' },
    { id: 'x'.repeat(129), from, type: 'text', text: { body: 'taxi 12 mil' } },
    { id: 'x'.repeat(128), from, type: 'text', text: { body: 'taxi 12 mil' }, timestamp: 'mal' },
  ];
  const payload = { entry: [{ changes: [{ value: { metadata: { phone_number_id: 'bot' }, messages } }] }] };
  let found;
  const warnings = await logged('warn', () => {
    found = extractMessages(payload, 'bot');
  });
  assert.deepEqual(
    found.map((m) => [m.id.length, m.sentAt?.toISOString() ?? null]),
    [
      [2, '2026-11-02T15:00:00.000Z'],
      [128, null],
    ],
  );
  assert.equal(warnings.length, 1);
});

test('conecta y le responde por BSUID a quien no trae número', async () => {
  const { service, sent, links, recipients } = setup({ linked: false });
  await service.handleMessage({ id: 'm1', from: null, bsuid: 'CO.555', text: 'FT-AB23CD45' });
  assert.equal(links[0].phone, null);
  assert.equal(links[0].bsuid, 'CO.555');
  assert.deepEqual(sent, [REPLIES.linked]);
  assert.deepEqual(recipients, ['CO.555']);
});

test('sendText usa recipient para un BSUID y to para un número', async () => {
  const bodies = [];
  const http = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true };
  };
  await sendText('CO.555', 'hola', http);
  await sendText('573001112233', 'hola', http);
  assert.equal(bodies[0].recipient, 'CO.555');
  assert.equal(bodies[0].recipient_type, 'individual');
  assert.equal(bodies[0].to, undefined);
  assert.equal(bodies[1].to, '573001112233');
  assert.equal(bodies[1].recipient, undefined);
  const failing = async () => ({
    ok: false,
    status: 400,
    json: async () => ({ error: { code: 131062 } }),
  });
  await assert.rejects(sendText('CO.555', 'hola', failing), /Meta respondió 400 \(131062\)/);
});

test('maskPhone solo deja los últimos cuatro dígitos', () => {
  assert.equal(maskPhone(PHONE), '•••• 2233');
});

test('registra el movimiento y confirma', async () => {
  const { service, sent, saved } = setup();
  await service.handleMessage(message('almuerzo 15 mil'));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].amount, 15000);
  assert.equal(saved[0].date, '2026-11-02');
  assert.ok(saved[0].localId.length <= 64);
  assert.match(sent[0], /^Guardé un gasto de \$\s15\.000 en Alimentación\.$/);
});

test('cada mensaje queda con su tipo y con lo que pasó (B07-8)', async () => {
  const cases = [
    [{}, 'almuerzo 15 mil', ['texto', 'atendido']],
    [{}, 'hola', ['texto', 'atendido']],
    [{}, null, ['otro', 'atendido']],
    [{ recent: 3 }, 'almuerzo 15 mil', ['texto', 'aviso_tope']],
    [{ monthlyMax: 5, monthSends: 5 }, 'almuerzo 15 mil', ['texto', 'ignorado']],
  ];
  for (const [options, text, expected] of cases) {
    const bot = setup(options);
    await logged('warn', () => bot.service.handleMessage(message(text)));
    assert.deepEqual(bot.statuses, [expected]);
  }
  const fail = async () => {
    throw new Error('sin base');
  };
  for (const [options, text, reply] of [
    [{ save: fail }, 'almuerzo 15 mil', REPLIES.failed],
    [{ summary: fail }, 'cuánto tengo', REPLIES.queryFailed],
    [{ last: MOVEMENT }, 'borrar', REPLIES.deleteFailed],
  ]) {
    const bot = setup(options);
    await logged('error', () => bot.service.handleMessage(message(text)));
    assert.deepEqual(bot.statuses, [['texto', 'falla']], text);
    assert.deepEqual(bot.sent, [reply]);
  }
});

test('con el tope del mes lleno no guarda lo que no puede confirmar', async () => {
  const { service, sent, saved } = setup({ monthlyMax: 5, monthSends: 5 });
  await logged('warn', () => service.handleMessage(message('almuerzo 15 mil')));
  assert.deepEqual([saved, sent], [[], []]);
});

test('un mensaje con más de 30 días es un reenvío tardío: no se atiende', async () => {
  const day = 24 * 60 * 60 * 1000;
  const today = new Date('2026-11-02T15:00:00Z').getTime();
  const { service, sent, saved, statuses } = setup();
  await service.handleMessage({ ...message('almuerzo 15 mil', 'viejo'), sentAt: new Date(today - 30 * day - 1000) });
  assert.deepEqual([sent, saved, statuses], [[], [], []]);
  await service.handleMessage({ ...message('almuerzo 15 mil', 'justo'), sentAt: new Date(today - 30 * day) });
  assert.equal(saved.length, 1);
});

/** Último movimiento del bot en las pruebas de «corregir» y «borrar». */
const MOVEMENT = { id: 't1', type: 'gasto', amount: 15000, description: 'Almuerzo', date: '2026-11-02' };

test('«corregir» dice el antes y el después, y sin un monto claro no cambia nada', async () => {
  const bot = setup({ last: MOVEMENT });
  await bot.service.handleMessage(message('Corregir: almuerzo 18 mil'));
  assert.deepEqual(bot.changes, [{ amount: 18000, description: 'Almuerzo', type: 'gasto', date: '2026-11-02' }]);
  assert.match(
    bot.sent[0],
    /^Corregí: era un gasto de \$\s15\.000 \("Almuerzo"\); ahora es un gasto de \$\s18\.000 \("Almuerzo"\) en Alimentación\.$/,
  );
  assert.equal(bot.alerts.length, 1, 'también revisa el presupuesto');
  assert.equal(bot.saved.length, 0);

  for (const [i, [text, reply]] of [
    ['corregir', REPLIES.howToCorrect],
    ['corregir almuerzo', REPLIES.howToCorrect],
    ['corregir 2 almuerzos de 12 mil', REPLIES.howToCorrect],
    ['corregir carro 50 millones', REPLIES.bigCorrection],
    ['corregir sí carro 50 millones', REPLIES.bigCorrection],
    ['borrar almuerzo 15 mil', REPLIES.howToDelete],
  ].entries()) {
    const other = setup({ last: MOVEMENT });
    await other.service.handleMessage(message(text, `c${i}`));
    assert.deepEqual(other.sent, [reply], text);
    assert.deepEqual([other.changes, other.saved], [[], []], text);
  }
});

test('«corregir» entiende las palabras en inglés y portugués', async () => {
  for (const [language, text] of [
    ['en', 'correct lunch 18'],
    ['pt', 'corrigir almoço 18'],
  ]) {
    const bot = setup({ last: MOVEMENT, user: { language, currency: 'USD', country: 'US' } });
    await bot.service.handleMessage(message(text));
    assert.equal(bot.changes[0]?.amount, 18, text);
  }
});

test('si la pregunta por un monto alto gasta el último mensaje del día, manda a la app', async () => {
  const last = setup({ recent: 2 });
  await last.service.handleMessage(message('carro 50 millones'));
  assert.deepEqual(last.sent, [REPLIES.bigAmountLast(50_000_000)]);
  assert.match(last.sent[0], /anótalo en la app/);
  assert.equal(last.saved.length, 0);
});

test('si Meta no recibe la respuesta, lo guardado queda y el envío vuelve al tope', async () => {
  const bot = setup({ sendFails: true });
  await assert.rejects(bot.service.handleMessage(message('almuerzo 15 mil')), /Meta/);
  assert.equal(bot.saved.length, 1);
  assert.equal(bot.sends(), 0);
  assert.deepEqual(bot.statuses, [['texto', 'atendido']]);
});

test('un gasto anotado por WhatsApp revisa el presupuesto, y si eso falla igual responde', async () => {
  const { service, saved, alerts } = setup();
  await service.handleMessage(message('almuerzo 15 mil'));
  assert.deepEqual(alerts, [['usuario-1', { ...saved[0], category: 'alimentacion' }]]);

  const failing = setup({
    budgetAlert: async () => {
      throw new Error('sin base');
    },
  });
  const logged = console.error;
  console.error = () => {};
  try {
    await failing.service.handleMessage(message('almuerzo 15 mil'));
  } finally {
    console.error = logged;
  }
  assert.match(failing.sent[0], /^Guardé un gasto de/);
});

test('un mensaje reenviado por Meta no se registra dos veces', async () => {
  const { service, sent, saved } = setup();
  await service.handleMessage(message('almuerzo 15 mil'));
  await service.handleMessage(message('almuerzo 15 mil'));
  assert.equal(saved.length, 1);
  assert.equal(sent.length, 1);
});

test('un monto muy alto pide confirmar con "sí" antes de guardarse', async () => {
  const { service, sent, saved } = setup();
  await service.handleMessage(message('carro 50 millones', 'big1'));
  assert.equal(saved.length, 0);
  assert.equal(sent[0], REPLIES.bigAmount(50_000_000, 'carro 50 millones'));
  assert.match(sent[0], /\$\s50\.000\.000.*"sí carro 50 millones"/);

  await service.handleMessage(message('Sí, carro 50 millones', 'big2'));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].amount, 50_000_000);
  assert.equal(saved[0].description, 'Carro');
  assert.match(sent[1], /^Guardé un gasto de \$\s50\.000\.000/);

  // Un "si" dentro de la descripción no confirma nada.
  await service.handleMessage(message('silla 6 millones', 'big3'));
  assert.equal(saved.length, 1);
});

test('pregunta en vez de adivinar', async () => {
  const cases = [
    ['almuerzo', REPLIES.noAmount],
    ['2 almuerzos de 12 mil', REPLIES.severalAmounts],
    ['15 mil', REPLIES.noDescription],
  ];
  for (const [i, [text, reply]] of cases.entries()) {
    const { service, sent, saved } = setup();
    await service.handleMessage(message(text, `m${i}`));
    assert.equal(sent[0], reply);
    assert.equal(saved.length, 0);
  }
});

test('un número sin vincular no registra nada', async () => {
  const { service, sent, saved } = setup({ linked: false });
  await service.handleMessage(message('almuerzo 15 mil'));
  assert.equal(sent[0], REPLIES.unlinked);
  assert.equal(saved.length, 0);
});

test('solo acepta texto y respeta el límite diario', async () => {
  const media = setup();
  await media.service.handleMessage(message(null));
  assert.equal(media.sent[0], REPLIES.textOnly);

  const limit = setup({ recent: 3 });
  await limit.service.handleMessage(message('almuerzo 15 mil'));
  assert.equal(limit.sent[0], REPLIES.dailyLimit);
  assert.equal(limit.saved.length, 0);
});

test('después del aviso de límite, el bot no responde más ese día', async () => {
  const over = setup({ recent: 4 });
  await over.service.handleMessage(message('almuerzo 15 mil'));
  await over.service.handleMessage(message('cuánto tengo'));
  assert.equal(over.sent.length, 0);
  assert.equal(over.saved.length, 0);
});

test('responde el balance del mes con varias formas de preguntarlo', async () => {
  for (const [i, text] of [
    'Cuánto tengo hasta ahora en total?',
    'cuanto tengo',
    'cuánto me queda',
    'saldo',
  ].entries()) {
    const { service, sent, saved, queries } = setup({ income: 1_200_000, expense: 450_000 });
    await service.handleMessage(message(text, `m${i}`));
    assert.equal(
      sent[0],
      'En noviembre llevas:\nIngresos: $\u00a01.200.000\nGastos: $\u00a0450.000\nBalance: $\u00a0750.000',
    );
    assert.equal(saved.length, 0);
    assert.deepEqual(queries, [{ period: 'month', date: '2026-11-02' }]);
  }
});

test('el balance resta lo apartado en ahorro y lo muestra en su propia línea', async () => {
  const { service, sent } = setup({ income: 1_200_000, expense: 450_000, savings: 200_000 });
  await service.handleMessage(message('saldo'));
  assert.equal(
    sent[0],
    'En noviembre llevas:\nIngresos: $\u00a01.200.000\nGastos: $\u00a0450.000\nAhorro: $\u00a0200.000\nBalance: $\u00a0550.000',
  );
});

test('el balance negativo lleva el signo antes del peso', async () => {
  const { service, sent } = setup({ income: 100_000, expense: 150_000 });
  await service.handleMessage(message('balance'));
  assert.match(sent[0], /Balance: -\$\s50\.000$/);
});

test('responde los gastos del mes y la categoría que más pesa', async () => {
  const { service, sent, saved } = setup({
    expense: 450_000,
    byCategory: [{ category: 'alimentacion', total: 180_000 }],
  });
  await service.handleMessage(message('Cuánto he gastado este mes'));
  assert.equal(
    sent[0],
    'En noviembre has gastado $\u00a0450.000.\nLo que más pesa: Alimentación, $\u00a0180.000.',
  );
  assert.equal(saved.length, 0);
});

test('los gastos sin categoría salen como Sin clasificar', async () => {
  const { service, sent } = setup({
    expense: 50_000,
    byCategory: [{ category: null, total: 50_000 }],
  });
  await service.handleMessage(message('cuánto gasté'));
  assert.match(sent[0], /Lo que más pesa: Sin clasificar, \$\s50\.000\.$/);
});

test('sin movimientos en el mes lo dice en vez de responder ceros', async () => {
  const balance = setup();
  await balance.service.handleMessage(message('cuánto tengo'));
  assert.equal(balance.sent[0], REPLIES.noMovements('noviembre'));

  const expenses = setup({ income: 100_000 });
  await expenses.service.handleMessage(message('cuánto he gastado'));
  assert.equal(expenses.sent[0], REPLIES.noExpenses('noviembre'));
});

test('una pregunta que no sabe responder explica qué puede hacer', async () => {
  // "¿me alcanza?" ya se entiende (FT-0059): responde el avance y la línea de liquidez.
  for (const [i, text] of ['Qué puedo gastar hoy', 'qué hora es?'].entries()) {
    const { service, sent, queries } = setup();
    await service.handleMessage(message(text, `m${i}`));
    assert.equal(sent[0], REPLIES.help);
    assert.equal(queries.length, 0);
  }
});

test('un mensaje con monto se registra aunque mencione el saldo', async () => {
  const { service, sent, saved, queries } = setup();
  await service.handleMessage(message('saldo de la tarjeta 50 mil'));
  assert.equal(saved.length, 1);
  assert.equal(queries.length, 0);
  assert.match(sent[0], /^Guardé un gasto de \$\s50\.000/);
});

test('las consultas respetan el límite diario y a quien no está vinculado', async () => {
  const limit = setup({ recent: 3, income: 100 });
  await limit.service.handleMessage(message('cuánto tengo'));
  assert.equal(limit.sent[0], REPLIES.dailyLimit);
  assert.equal(limit.queries.length, 0);

  const unlinked = setup({ linked: false, income: 100 });
  await unlinked.service.handleMessage(message('cuánto tengo'));
  assert.equal(unlinked.sent[0], REPLIES.unlinked);
  assert.equal(unlinked.queries.length, 0);
});

test('si la consulta falla, avisa sin hablar de guardar', async () => {
  const { service, sent } = setup({
    summary: async () => {
      throw new Error('falló');
    },
  });
  await service.handleMessage(message('cuánto tengo'));
  assert.equal(sent[0], REPLIES.queryFailed);
});

test('si no se puede guardar, avisa', async () => {
  const { service, sent } = setup({
    save: async () => {
      throw new Error('falló');
    },
  });
  await service.handleMessage(message('almuerzo 15 mil'));
  assert.equal(sent[0], REPLIES.failed);
});

/** Plan de quien no tiene fecha fija de pago, con meta del día. */
const GOAL_PLAN = {
  ready: true,
  mode: 'goal',
  goal: 45000,
  days: 7,
  until: 'Arriendo',
  todayIncome: 38000,
  usualIncome: 42000,
  shortfall: 0,
};
const GOAL_TEXT =
  'Hoy llevas $\u00a038.000 (sueles hacer $\u00a042.000).\nPara cubrir todo necesitas hacer $\u00a045.000 al día hasta Arriendo (7 días).';

test('Mi plata en el bot (FT-0038): avance del día según cómo le entra la plata', () => {
  assert.equal(planProgress({ ready: false }), null);
  assert.equal(planProgress(null), null);

  const daily = {
    ready: true,
    mode: 'daily',
    shortfall: 0,
    perDay: 30000,
    leftToday: 12000,
    overBy: 0,
    days: 5,
  };
  assert.equal(
    planProgress({ ...daily, dayStatus: 'ok' }),
    'Hoy puedes gastar $\u00a012.000 más; faltan 5 días para tu pago.',
  );
  assert.equal(
    planProgress({ ...daily, dayStatus: 'near', leftToday: 4000 }),
    'Ya casi llegas: hoy puedes gastar $\u00a04.000 más.',
  );
  assert.equal(
    planProgress({ ...daily, dayStatus: 'over', leftToday: 0, overBy: 8000, dayBudget: 32000 }),
    'Hoy te pasaste $\u00a08.000 de tu límite de $\u00a032.000.',
  );
  assert.equal(
    planProgress({ ...daily, shortfall: 150000, nextPay: '2026-11-15' }),
    'Te faltan $\u00a0150.000 para tus pagos antes del 15 de noviembre.',
  );

  assert.equal(planProgress(GOAL_PLAN), GOAL_TEXT);
  assert.equal(
    planProgress({ ...GOAL_PLAN, usualIncome: null, days: 1 }),
    'Hoy llevas $\u00a038.000.\nPara cubrir todo necesitas hacer $\u00a045.000 al día hasta Arriendo (1 día).',
  );

  const runway = { ready: true, mode: 'runway', shortfall: 0, free: 200000 };
  assert.equal(
    planProgress({ ...runway, runwayDays: 9 }),
    'Ya cubres tus pagos. Lo que tienes te alcanza para 9 días a tu ritmo.',
  );
  assert.equal(
    planProgress({ ...runway, runwayDays: null }),
    'Ya cubres tus pagos. Tienes libres $\u00a0200.000.',
  );
  assert.match(
    planProgress({ ...runway, shortfall: 5000, runwayDays: 0 }),
    /^Te faltan \$\s5\.000\./,
  );
});

test('"hice 38 mil" se guarda como ingreso y responde el avance del día', async () => {
  const { service, sent, saved } = setup({ plan: GOAL_PLAN });
  await service.handleMessage(message('hice 38 mil'));

  assert.equal(saved[0].type, 'ingreso');
  assert.equal(saved[0].amount, 38000);
  assert.equal(sent[0], `Guardé un ingreso de $\u00a038.000 en Alimentación.\n${GOAL_TEXT}`);
});

test('sin Mi plata, o si el avance falla, solo confirma lo guardado', async () => {
  const plain = setup();
  await plain.service.handleMessage(message('almuerzo 15 mil'));
  assert.equal(plain.sent[0], 'Guardé un gasto de $\u00a015.000 en Alimentación.');

  const broken = setup({
    plan: async () => {
      throw new Error('base caída');
    },
  });
  const errors = [];
  const original = console.error;
  console.error = (text) => errors.push(text);
  try {
    await broken.service.handleMessage(message('almuerzo 15 mil'));
  } finally {
    console.error = original;
  }
  assert.equal(broken.saved.length, 1);
  assert.equal(broken.sent[0], 'Guardé un gasto de $\u00a015.000 en Alimentación.');
  assert.match(errors[0], /Mi plata/);
});

test('"¿cómo voy?" responde el avance, o invita a configurar Mi plata', async () => {
  const withPlan = setup({ plan: GOAL_PLAN });
  await withPlan.service.handleMessage(message('¿Cómo voy hoy?'));
  assert.equal(withPlan.sent[0], GOAL_TEXT);
  assert.equal(withPlan.saved.length, 0);

  for (const [i, text] of ['cuánto puedo gastar', 'cuanto me falta', 'mi meta'].entries()) {
    const without = setup();
    await without.service.handleMessage(message(text, `wamid.${i}`));
    assert.equal(without.sent[0], REPLIES.noPlan, text);
  }
});

test('"¿me alcanza?" agrega la línea del motor de liquidez (FT-0059)', async () => {
  const liquidity = {
    ready: true,
    risk: 'falta',
    firstShortfall: { date: '2026-11-20', missing: 300_000, causes: [] },
    lowest: { date: '2026-11-20', amount: -300_000 },
    until: '2026-12-17',
  };
  const { service, sent } = setup({ plan: GOAL_PLAN, liquidity });
  await service.handleMessage(message('¿Me alcanza?'));
  assert.equal(sent[0], `${GOAL_TEXT}\nOjo: el 20 de noviembre te faltan $\u00a0300.000.`);
});

test('el analizador: "hice" + monto es lo que ganó; "hice mercado" sigue siendo gasto', () => {
  const now = new Date('2026-11-03T12:00:00');
  const cases = [
    ['hice 38 mil', 'ingreso', 38000, 'Pago recibido'],
    ['hoy me hice 40.000', 'ingreso', 40000, 'Pago recibido'],
    ['hice $45.000 en domicilios', 'ingreso', 45000, 'Domicilios'],
    ['hice mercado 80 mil', 'gasto', 80000, 'Hice mercado'],
    ['me hice un corte 20 mil', 'gasto', 20000, 'Me hice un corte'],
  ];
  for (const [text, type, amount, description] of cases) {
    const { type: t, amount: a, description: d } = parseSpokenTransaction(text, now);
    assert.deepEqual({ type: t, amount: a, description: d }, { type, amount, description }, text);
  }
  assert.equal(parseSpokenTransaction('ayer hice 52 mil', now).date, '2026-11-02');
});

test('al llegar al tope del mes el bot deja de responder y avisa al equipo una vez', async () => {
  env.adminEmails.push('equipo@ejemplo.co');
  try {
    const { service, sent, mails } = setup({ monthlyMax: 5, monthSends: 3 });
    await service.handleMessage(message('almuerzo 15 mil', 'm1'));
    assert.equal(mails.length, 1, 'aviso del 80 %');
    await service.handleMessage(message('bus 3 mil', 'm2'));
    await service.handleMessage(message('café 4 mil', 'm3'));
    assert.equal(sent.length, 2);
    assert.equal(mails.length, 2);
    assert.match(mails[1].subject, /tope del mes/);
  } finally {
    env.adminEmails.pop();
  }
});

test('a un número sin conectar le responde pocas veces al día', async () => {
  const fresh = setup({ linked: false });
  await fresh.service.handleMessage(message('hola'));
  assert.deepEqual(fresh.sent, [REPLIES.unlinked]);
  const spammer = setup({ linked: false, strangerSends: STRANGER_DAILY_MAX });
  await spammer.service.handleMessage(message('hola'));
  await spammer.service.handleMessage(message('FT-AB23CD45', 'm2'));
  assert.deepEqual(spammer.sent, []);
});

test('a quien le quitaron el acceso no le responde ni le guarda', async () => {
  const { service, sent, saved } = setup({ access: 'rechazado' });
  await service.handleMessage(message('almuerzo 15 mil'));
  assert.deepEqual(sent, []);
  assert.deepEqual(saved, []);
});

test('una cantidad en palabras después del monto describe la compra: no hace ambiguo el monto', () => {
  const parsed = parseSpokenTransaction(
    '11.000 de tomate ,papa amarilla ,y papa pastusa y dos cabezas de ajos.',
  );
  assert.equal(parsed.amount, 11_000);
  assert.equal(parsed.ambiguous, false);
  // Antes del monto sigue siendo una cantidad: se ofrece el precio y el total.
  assert.deepEqual(parseSpokenTransaction('tres almuerzos de 15 mil').options, [15_000, 45_000]);
});

test('las cantidades con cifra que describen la compra tampoco hacen ambiguo el monto', () => {
  for (const [text, amount] of [
    ['11.000 de tomate, papa y 2 cabezas de ajo', 11_000],
    ['compré 2 libras de arroz y 3 tomates por 8 mil', 8_000],
  ]) {
    const parsed = parseSpokenTransaction(text);
    assert.equal(parsed.amount, amount, text);
    assert.equal(parsed.ambiguous, false, text);
  }
  // Una sola cantidad antes del monto, o sola al final, sigue ofreciendo el total.
  assert.equal(parseSpokenTransaction('2 almuerzos de 12 mil').ambiguous, true);
  assert.equal(parseSpokenTransaction('almuerzo 12 mil x 2').ambiguous, true);
});

test('a quien usa la app en inglés con dólares le responde en inglés y no inventa miles', async () => {
  const { service, sent, saved } = setup({ user: { language: 'en', currency: 'USD', country: 'US' } });
  await service.handleMessage(message('coffee 4.50'));
  assert.equal(saved[0].amount, 4.5);
  assert.equal(sent[0], 'I saved an expense of $4.50 in Food.');
  await service.handleMessage({ ...message('how much have I spent?'), id: 'm-en-2' });
  assert.equal(sent[1], 'You have no expenses in November yet.');
});

test('un aviso solo sale por WhatsApp dentro de la ventana de 24 h; si no, va por push', async () => {
  const keys = [
    'whatsappAccessToken',
    'whatsappPhoneNumberId',
    'whatsappAppSecret',
    'whatsappVerifyToken',
  ];
  const before = keys.map((key) => env[key]);
  for (const key of keys) env[key] = 'x';
  try {
    const quiet = setup({ recent: 0 });
    assert.equal(await quiet.service.notify('usuario-1', 'Pago fijo: arriendo'), false);
    assert.deepEqual(quiet.sent, []);
    const talking = setup({ recent: 1 });
    assert.equal(await talking.service.notify('usuario-1', 'Pago fijo: arriendo'), true);
    assert.deepEqual(talking.sent, ['Pago fijo: arriendo']);
  } finally {
    keys.forEach((key, i) => (env[key] = before[i]));
  }
});

test('extractMessages trae el audio con su formato sin parámetros (B07-1)', () => {
  const messages = [
    { id: 'm1', from: '57300', type: 'audio', audio: { id: 'a1', mime_type: 'audio/ogg; codecs=opus', voice: true } },
    { id: 'm2', from: '57300', type: 'audio', audio: { id: 'a2' } },
    { id: 'm3', from: '57300', type: 'audio' },
    { id: 'm4', from: '57300', type: 'image', image: { id: 'i1', mime_type: 'image/jpeg' } },
  ];
  const payload = { entry: [{ changes: [{ value: { metadata: { phone_number_id: 'bot' }, messages } }] }] };
  const found = extractMessages(payload, 'bot');
  assert.deepEqual(found.map((m) => m.text), [null, null, null, null]);
  assert.deepEqual(found[0].audio, { id: 'a1', mimeType: 'audio/ogg' });
  assert.equal(found[1].audio.id, 'a2');
  assert.deepEqual(found.map((m) => 'audio' in m), [true, true, false, false]);
});

test('downloadMedia pide la dirección y baja el archivo con el token, sin pasar del tamaño', async () => {
  const run = async (info, file = 'audio', status = 200) => {
    const calls = [];
    const http = async (url, init) => {
      calls.push([url, init.headers.Authorization]);
      return calls.length === 1 ? Response.json(info, { status }) : new Response(file);
    };
    return { result: await downloadMedia('a/1', 5, http), calls };
  };
  const auth = `Bearer ${env.whatsappAccessToken}`;
  const ok = await run({ url: 'https://lookaside.fbsbx.com/x', file_size: '5' });
  assert.equal(String(ok.result), 'audio');
  assert.deepEqual(ok.calls, [
    [`https://graph.facebook.com/v25.0/a%2F1?phone_number_id=${env.whatsappPhoneNumberId}`, auth],
    ['https://lookaside.fbsbx.com/x', auth],
  ]);
  const big = await run({ url: 'https://lookaside.fbsbx.com/x', file_size: 6 });
  assert.deepEqual([big.result, big.calls.length], [null, 1], 'si ya se sabe que pesa mucho, no se baja');
  assert.equal((await run({ url: 'https://lookaside.fbsbx.com/x' }, 'audios')).result, null);
  await assert.rejects(run({ error: { code: 100 } }, 'x', 400), /Meta respondió 400 \(100\)/);
});

test('una nota de voz queda igual que el mismo mensaje escrito y dice lo que entendió (B07-1)', async () => {
  for (const [said, options] of [
    ['Almuerzo quince mil.', {}],
    ['Me pagaron 1,2 millones ayer.', { plan: GOAL_PLAN }],
    ['¿Cómo voy?', { plan: GOAL_PLAN }],
    ['¿Cuánto he gastado?', { expense: 5000, byCategory: [{ category: 'alimentacion', total: 5000 }] }],
    ['Taxi 12 mil y pan 3 mil.', {}],
    ['Corregir almuerzo 18 mil.', { last: MOVEMENT }],
    ['Corregir, 18 mil.', { last: MOVEMENT }],
    ['Borrar.', {}],
    ['Carro 50 millones.', {}],
    ['Sí, carro 50 millones.', {}],
  ]) {
    const spoken = setup({ ...options, said });
    const typed = setup(options);
    const sentAt = new Date('2026-11-02T14:00:00Z');
    await spoken.service.handleMessage({ ...voice(), sentAt });
    await typed.service.handleMessage({ ...message(said), sentAt });
    assert.deepEqual(spoken.saved, typed.saved, said);
    assert.deepEqual(spoken.changes, typed.changes, said);
    assert.deepEqual(spoken.asked, /corregir|borrar/i.test(said) ? [sentAt] : [], said);
    assert.deepEqual(spoken.sent, [`Entendí: "${said}"\n${typed.sent[0]}`]);
    assert.deepEqual(spoken.statuses, [['voz', 'atendido']]);
    assert.deepEqual(spoken.heard, [['bajar', 'media-1', MAX_AUDIO_BYTES], ['oír', 'audio', 'audio/ogg']]);
  }
});

test('si Meta reenvía la nota de voz, no se baja ni se transcribe otra vez', async () => {
  const bot = setup({ said: 'almuerzo 15 mil' });
  await bot.service.handleMessage(voice());
  await bot.service.handleMessage(voice());
  assert.deepEqual([bot.saved.length, bot.heard.length, bot.sent.length], [1, 2, 1]);
});

test('una nota de voz que no se entiende o que falla responde claro y no guarda nada', async () => {
  for (const [options, note, reply, status, steps] of [
    [{ said: '' }, voice(), REPLIES.voiceUnclear, 'atendido', 2],
    [{ said: 'x' }, voice('m', 'audio/amr'), REPLIES.voiceUnclear, 'atendido', 0],
    [{ said: 'x' }, voice('m', 'toString'), REPLIES.voiceUnclear, 'atendido', 0],
    [{ said: 'x', media: null }, voice(), REPLIES.voiceTooLong, 'atendido', 1],
    [{ said: 'x', media: new Error('Meta respondió 404') }, voice(), REPLIES.voiceFailed, 'falla', 1],
    [{ said: new Error('sin Groq') }, voice(), REPLIES.voiceFailed, 'falla', 2],
  ]) {
    const bot = setup(options);
    await logged('error', () => bot.service.handleMessage(note));
    assert.deepEqual(bot.sent, [reply]);
    assert.deepEqual(bot.statuses, [['voz', status]]);
    assert.deepEqual([bot.saved.length, bot.heard.length], [0, steps]);
  }
});

test('si no se pudo guardar lo dicho, el log no lleva lo que dijo la persona', async () => {
  const save = async () => {
    throw new Error('sin base');
  };
  const bot = setup({ said: 'regalo secreto 15 mil', save });
  const lines = await logged('error', () => bot.service.handleMessage(voice()));
  assert.deepEqual(bot.sent, [REPLIES.failed]);
  assert.deepEqual(bot.statuses, [['voz', 'falla']]);
  assert.doesNotMatch(lines.join(), /secreto/);
});

test('la voz no se escucha si está apagada, sin cupo, sin conectar o sin acceso', async () => {
  const off = setup();
  await off.service.handleMessage(voice());
  assert.deepEqual([off.sent, off.statuses, off.heard], [[REPLIES.textOnly], [['otro', 'atendido']], []]);

  const said = 'almuerzo 15 mil';
  for (const [options, sent] of [
    [{ recent: 3 }, [REPLIES.dailyLimit]],
    [{ recent: 4 }, []],
    [{ linked: false }, [REPLIES.unlinked]],
    [{ access: 'rechazado' }, []],
    [{ monthlyMax: 5, monthSends: 5 }, []],
  ]) {
    const bot = setup({ said, ...options });
    await logged('warn', () => bot.service.handleMessage(voice()));
    assert.deepEqual([bot.sent, bot.heard, bot.saved], [sent, [], []]);
  }

  // Las fotos están apagadas: no se bajan ni se leen.
  const picture = setup({ said });
  await picture.service.handleMessage(photo());
  assert.deepEqual([picture.sent, picture.statuses, picture.heard], [[REPLIES.textAndVoice], [['otro', 'atendido']], []]);
});

test('una nota de voz muy hablada repite solo el comienzo y la respuesta cabe en WhatsApp', async () => {
  const bot = setup({ said: `carro 50 millones ${'bla '.repeat(2000)}` });
  await bot.service.handleMessage(voice());
  assert.match(bot.sent[0], /^Entendí: "carro 50 millones [bla ]+…"\n¿Seguro que son/);
  assert.ok(bot.sent[0].length < 4096, String(bot.sent[0].length));
});

/* ---------- Preguntas frecuentes ---------- */

test('las preguntas frecuentes tienen una respuesta escrita por el equipo', async () => {
  for (const [text, reply] of [
    ['¿Qué es Rinde?', /la app que te dice cuánto puedes gastar/],
    ['es seguro?', /nunca te pide claves.*\/privacidad$/],
    ['¿me van a pedir la clave del banco?', /nunca te pide claves/],
    ['cuánto cuesta', /Hoy no se cobra nada/],
    ['cómo anoto un gasto?', /almuerzo 15 mil/],
    ['como corrijo algo', /corregir almuerzo 18 mil/],
    ['cómo elimino mi cuenta?', /Eliminar cuenta/],
    ['¿cómo conecto mi Nequi?', /no se conecta a tu banco/],
    ['quiero hablar con una persona', /rindeoficial@gmail\.com/],
    ['cuánto debo?', /\/app\/cuentas$/],
    ['gracias', /Con gusto/],
    ['how much does it cost?', /Hoy no se cobra nada/],
    ['Hola', /Esto es lo que puedo hacer/],
    ['ayuda', /Esto es lo que puedo hacer/],
  ]) {
    const { service, sent, saved, changes } = setup();
    await service.handleMessage(message(text));
    assert.match(sent[0], reply, text);
    assert.deepEqual([saved, changes], [[], []], text);
  }
});

test('una pregunta frecuente no le quita el paso a un movimiento ni a una consulta', async () => {
  const expense = setup();
  await expense.service.handleMessage(message('seguro del carro 300 mil'));
  assert.equal(expense.saved[0].description, 'Seguro del carro');
  const balance = setup({ income: 10 });
  await balance.service.handleMessage(message('hola, cuánto tengo?'));
  assert.match(balance.sent[0], /Balance/);
});

test('la ayuda solo ofrece voz y fotos si están encendidas', async () => {
  const off = setup();
  await off.service.handleMessage(message('ayuda'));
  assert.doesNotMatch(off.sent[0], /voz|foto/);
  const on = setup({ said: 'x', receipt: {} });
  await on.service.handleMessage(message('ayuda'));
  assert.match(on.sent[0], /notas de voz[^]*foto de un recibo/);
});

/* ---------- Fotos de recibos y comprobantes (B07-2) ---------- */

const PAPER = { clase: 'recibo', monto: '$45.000', fecha: '2026-11-02', comercio: 'Éxito', referencia: 'F-10' };
const VOUCHER = { clase: 'comprobante', frase: 'Envío realizado', monto: '$ 20.000,00', fecha: '2026-11-01', banco: 'Nequi', para: 'Ana Ruiz', referencia: 'M123' };

test('un recibo de papel se propone como gasto y solo se guarda con el «sí»', async () => {
  const bot = setup({ receipt: PAPER });
  await bot.service.handleMessage(photo());
  assert.match(bot.sent[0], /^Leí un gasto de \$\s45\.000 en Éxito\. ¿Lo guardo\?$/);
  assert.deepEqual(bot.heard, [['bajar', 'media-1', MAX_PHOTO_BYTES], ['ver', 'audio', 'image/jpeg']]);
  assert.deepEqual([bot.saved, bot.statuses], [[], [['foto', 'atendido']]]);
  assert.deepEqual(bot.offers[0].map((b) => b.title), ['Sí', 'Es ingreso', 'Corregir']);
  assert.ok(bot.offers[0].every((b) => b.id.length <= 256 && b.title.length <= 20));

  await bot.service.handleMessage(tap(bot.offers[0][0].id));
  const [{ amount, type, date, description, category, localId }] = bot.saved;
  assert.deepEqual([amount, type, date, description, category], [45000, 'gasto', '2026-11-02', 'Éxito', null]);
  // «corregir» y «borrar» buscan por «wa-».
  assert.match(localId, /^wa-foto-[0-9a-f]{24}$/);
  assert.match(bot.sent[1], /^Guardé un gasto de \$\s45\.000 en Alimentación\./);

  // Otro toque en el mismo botón, o la misma referencia en otra foto, no lo anotan dos veces.
  await bot.service.handleMessage(tap(bot.offers[0][0].id, 'wamid.3'));
  await bot.service.handleMessage(photo({}, 'wamid.4'));
  assert.equal(bot.saved.length, 1);
  for (const reply of bot.sent.slice(2)) assert.match(reply, /^Ese ya lo tenías anotado: un gasto de \$\s45\.000 \("Éxito"\)\.$/);
});

test('un envío a una persona se guarda como transferencia y pregunta para qué fue', async () => {
  const bot = setup({ receipt: VOUCHER });
  await bot.service.handleMessage(photo());
  assert.match(bot.sent[0], /^Leí un gasto de \$\s20\.000 a Ana Ruiz del 2026-11-01\. ¿Lo guardo\?$/);
  // El nombre de la otra persona no va en lo que se guarda.
  assert.doesNotMatch(bot.offers[0].map((b) => b.id).join(), /Ana/);
  await bot.service.handleMessage(tap(bot.offers[0][0].id));
  assert.equal(bot.saved[0].description, 'Transferencia');
  const order = /¿Para qué fue\? .*"(corregir almuerzo .*)"\.$/.exec(bot.sent[1])[1];
  assert.equal(parseSpokenTransaction(order.replace('corregir ', '')).amount, 20000);

  // Con una nota en la foto ya se sabe para qué fue.
  const noted = setup({ receipt: VOUCHER });
  await noted.service.handleMessage(photo({ caption: 'almuerzo' }));
  await noted.service.handleMessage(tap(noted.offers[0][0].id));
  assert.equal(noted.saved[0].description, 'Almuerzo');
  assert.doesNotMatch(noted.sent[1], /Para qué fue/);
});

test('reenviado, «Envío realizado» es plata que llegó; si no se sabe, pregunta', async () => {
  const forwarded = setup({ receipt: VOUCHER });
  await forwarded.service.handleMessage(photo({ forwarded: true }));
  assert.match(forwarded.sent[0], /^Leí un ingreso de/);
  await forwarded.service.handleMessage(tap(forwarded.offers[0][0].id));
  assert.deepEqual([forwarded.saved[0].type, forwarded.saved[0].description], ['ingreso', 'Pago recibido']);

  for (const options of [
    { receipt: { ...VOUCHER, frase: null } },
    // Dice que salió, pero quien recibe es la dueña de la cuenta.
    { receipt: VOUCHER, user: { name: 'Ana María Ruiz' } },
  ]) {
    const bot = setup(options);
    await bot.service.handleMessage(photo());
    assert.match(bot.sent[0], /¿Fue un gasto o un ingreso\?$/);
    assert.deepEqual(bot.offers[0].map((b) => b.title), ['Gasto', 'Ingreso', 'Corregir']);
    await bot.service.handleMessage(tap(bot.offers[0][1].id));
    assert.equal(bot.saved[0].type, 'ingreso');
  }
});

test('«Corregir» y un botón que no es del bot no guardan nada', async () => {
  const bot = setup({ receipt: PAPER });
  await bot.service.handleMessage(photo());
  await bot.service.handleMessage(tap(bot.offers[0][2].id));
  await bot.service.handleMessage(tap('foto|gasto|-5|2026-11-02|x|Éxito', 'wamid.3'));
  assert.deepEqual([bot.sent.slice(1), bot.saved], [[REPLIES.rewrite, REPLIES.rewrite], []]);
});

test('avisa si puede estar repetido, si no vio la fecha o si el monto es muy alto', async () => {
  const similar = { type: 'gasto', amount: 45000, description: 'Mercado', date: '2026-11-02' };
  const bot = setup({ receipt: PAPER, similar });
  await bot.service.handleMessage(photo());
  assert.match(bot.sent[0], /\nOjo: ya tienes anotado un gasto de \$\s45\.000 \("Mercado"\)\./);

  const waiting = setup({ receipt: PAPER, pending: [{ amount: 45000, date: '2026-11-01' }] });
  await waiting.service.handleMessage(photo());
  assert.match(waiting.sent[0], /\nOjo: hay uno igual en Por confirmar\./);

  const big = setup({ receipt: { ...PAPER, monto: '$5.000.000', fecha: null } });
  await big.service.handleMessage(photo());
  assert.match(big.sent[0], /\nNo vi la fecha.*\nEs un monto muy alto/);
});

test('borrar uno y mandar la foto otra vez lo deja anotar de nuevo', async () => {
  const known = {};
  const bot = setup({ receipt: PAPER, known });
  await bot.service.handleMessage(photo());
  await bot.service.handleMessage(tap(bot.offers[0][0].id));
  known[bot.saved[0].localId].deletedAt = new Date();
  await bot.service.handleMessage(tap(bot.offers[0][0].id, 'wamid.3'));
  assert.deepEqual([bot.sent[2], bot.saved.length], [REPLIES.photoDeleted, 1]);
  await bot.service.handleMessage(photo({}, 'wamid.4'));
  await bot.service.handleMessage(tap(bot.offers[1][0].id, 'wamid.5'));
  assert.equal(bot.saved.length, 2);
});

test('una foto que no se pudo leer responde claro, no guarda nada y no gasta la del día', async () => {
  for (const [options, picture, reply, steps] of [
    [{ receipt: { clase: 'otro' } }, photo(), REPLIES.photoNotReceipt, 2],
    [{ receipt: { ...PAPER, monto: null } }, photo(), REPLIES.photoUnclear, 2],
    [{ receipt: PAPER }, photo({ mimeType: 'image/gif' }), REPLIES.photoUnclear, 0],
    [{ receipt: PAPER, media: null }, photo(), REPLIES.photoUnclear, 1],
    [{ receipt: PAPER, media: new Error('Meta respondió 404') }, photo(), REPLIES.photoFailed, 1],
    [{ receipt: new Error('sin IA') }, photo(), REPLIES.photoFailed, 2],
  ]) {
    const bot = setup(options);
    await logged('error', () => bot.service.handleMessage(picture));
    assert.deepEqual([bot.sent, bot.statuses, bot.saved], [[reply], [['foto', 'falla']], []]);
    assert.equal(bot.heard.length, steps);
  }
});

test('el tope de fotos del día no deja leer otra, y en otra moneda manda a la app', async () => {
  const full = setup({ receipt: PAPER, recentPhotos: 1 });
  await full.service.handleMessage(photo());
  assert.deepEqual([full.sent, full.statuses, full.heard], [[REPLIES.photoLimit], [['foto', 'aviso_tope']], []]);
  const foreign = setup({ receipt: { ...PAPER, monto: 'US$ 5.99' } });
  await foreign.service.handleMessage(photo());
  assert.deepEqual([foreign.sent, foreign.saved], [[REPLIES.photoForeign], []]);
  // El último mensaje del día: el botón ya no serviría.
  const last = setup({ receipt: PAPER, recent: 2 });
  await last.service.handleMessage(photo());
  assert.match(last.sent[0], /Ya no te quedan registros por hoy/);
  assert.deepEqual(last.offers, []);
});

test('extractMessages trae la foto, si venía reenviada y el botón que se tocó', () => {
  const payload = (...messages) => ({ entry: [{ changes: [{ value: { metadata: { phone_number_id: '1' }, messages } }] }] });
  const base = { id: 'wamid.1', from: PHONE, timestamp: '1793631600' };
  const [plain, forwarded, button, list] = extractMessages(
    payload(
      { ...base, type: 'image', image: { id: 'm1', mime_type: 'image/jpeg', caption: ' mercado ' } },
      { ...base, type: 'image', context: { frequently_forwarded: true }, image: { id: 'm2', mime_type: 'image/png' } },
      { ...base, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'foto|corregir', title: 'Corregir' } } },
      { ...base, type: 'interactive', interactive: { type: 'list_reply' } },
    ),
    '1',
  );
  assert.deepEqual(plain.photo, { id: 'm1', mimeType: 'image/jpeg', caption: 'mercado', forwarded: false });
  assert.deepEqual(forwarded.photo, { id: 'm2', mimeType: 'image/png', caption: '', forwarded: true });
  assert.deepEqual([button.button, button.text], ['foto|corregir', null]);
  assert.equal('button' in list, false);
});

test('sendButtons manda el texto con sus botones, como los pide Meta', async () => {
  let body;
  await sendButtons(PHONE, '¿Lo guardo?', [{ id: 'a', title: 'Sí' }], async (_url, init) => {
    body = JSON.parse(init.body);
    return new Response('{}');
  });
  assert.deepEqual(body, {
    messaging_product: 'whatsapp',
    to: PHONE,
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: '¿Lo guardo?' },
      action: { buttons: [{ type: 'reply', reply: { id: 'a', title: 'Sí' } }] },
    },
  });
});
