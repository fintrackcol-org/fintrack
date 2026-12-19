import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { env } from './config/env.js';
import { parseSpokenTransaction } from './services/entry-parser.js';
import { sendText } from './services/whatsapp-client.service.js';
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

/**
 * Servicio con repositorio en memoria.
 * @param {{ linked?: boolean, recent?: number, save?: (userId: string, input: object) => Promise<object>, income?: number, expense?: number, savings?: number, byCategory?: object[], summary?: (userId: string, query: object) => Promise<object>, plan?: object|(() => Promise<object>) }} [options]
 *   `plan`: lo que devuelve Mi plata; por defecto, sin configurar.
 * @returns {{ service: ReturnType<typeof createWhatsappService>, sent: string[], saved: object[], queries: object[] }}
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
  const service = createWhatsappService({
    repository: {
      findUserIdBySender: async () => (linked ? 'usuario-1' : null),
      confirmLink: async (data) => {
        links.push(data);
        return 'linked';
      },
      countRecentMessages: async () => recent,
      findContact: async () => ({ phone: PHONE }),
      findAccess: async () => options.access ?? 'aprobado',
      countStrangerSends: async () => options.strangerSends ?? 0,
      countMonthSends: async () => (options.monthSends ?? 0) + sent.length,
      recordSend: async () => (options.monthSends ?? 0) + sent.length,
      claimMessage: async ({ messageId }) => {
        if (claimed.has(messageId)) return false;
        claimed.add(messageId);
        return true;
      },
    },
    createTransaction:
      save ??
      (async (_userId, input) => {
        saved.push(input);
        return { ...input, category: 'alimentacion' };
      }),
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
    sendText: async (to, body) => {
      recipients.push(to);
      sent.push(body);
    },
    findUser: async () => ({ email: 'ana@ejemplo.co', ...options.user }),
    sendEmail: async (mail) => mails.push(mail),
    monthlyMax: options.monthlyMax ?? 900,
    now: () => new Date('2026-11-02T15:00:00Z'),
    dailyMax: 3,
  });
  return { service, sent, saved, queries, mails, links, recipients, alerts };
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
    { id: 'm1', from: '57300', bsuid: null, text: 'hola' },
    { id: 'm2', from: '57300', bsuid: null, text: null },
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
    { id: 'm1', from: null, bsuid: 'CO.555', text: 'FT-AB23CD45' },
    { id: 'm2', from: null, bsuid: 'CO.555', text: 'hola' },
  ]);
  const nobody = {
    ...value,
    contacts: [],
    messages: [{ id: 'm3', type: 'text', text: { body: 'x' } }],
  };
  assert.deepEqual(extractMessages({ entry: [{ changes: [{ value: nobody }] }] }, 'bot'), []);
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
    ['hola', REPLIES.noAmount],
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
