import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';

// `env.js` lee las variables al importarse: estos valores van antes y evitan llamar a la IA real.
const SECRET = 'secreto-de-prueba';
const VERIFY = 'token-de-prueba';
const BOT_ID = '123456';
Object.assign(process.env, {
  WHATSAPP_ACCESS_TOKEN: 'token',
  WHATSAPP_PHONE_NUMBER_ID: BOT_ID,
  WHATSAPP_APP_SECRET: SECRET,
  WHATSAPP_VERIFY_TOKEN: VERIFY,
  WHATSAPP_BOT_NUMBER: '15551234567',
  WHATSAPP_VOICE_ENABLED: 'true',
  GROQ_API_KEY: 'clave-de-prueba',
  AI_API_KEY: '',
});
const { createApp } = await import('./app.js');
const { pool } = await import('./config/db.js');
const { env } = await import('./config/env.js');
const { signAccessToken } = await import('./services/token.service.js');
const { create: createMovement } = await import('./services/transactions.service.js');
const { createWhatsappService, REPLIES } = await import('./services/whatsapp.service.js');

// Usa la base real: necesita el esquema de `db/init/` (o los parches 010 y 032).
const { rows } = await pool.query("SELECT to_regclass('public.whatsapp_envios') AS tabla");
const options = {
  skip: rows[0].tabla ? false : 'Esquema no aplicado: ejecuta db/init/*.sql sobre la base de datos',
};

const TEST_DOMAIN = '@whatsapp-test.fintrack.test';
const realFetch = globalThis.fetch;
/** Mensajes que el bot le habría enviado a Meta. */
const outbox = [];
/** Lo que se oye en cada nota de voz, por el id de su audio, y los audios que llegaron a Groq. */
const spoken = new Map();
const transcribed = [];
globalThis.fetch = async (url, init) => {
  const media = /^https:\/\/graph\.facebook\.com\/v25\.0\/(media-[^?]+)\?phone_number_id=123456$/.exec(url);
  if (media) return Response.json({ url: `https://lookaside.fbsbx.com/${media[1]}`, file_size: 9 });
  if (String(url).startsWith('https://lookaside.fbsbx.com/')) return new Response(String(url).split('/').pop());
  if (String(url).startsWith('https://api.groq.com/')) {
    const file = init.body.get('file');
    transcribed.push([file.name, await file.text()]);
    return Response.json({ text: spoken.get(await file.text()) });
  }
  if (!String(url).startsWith('https://graph.facebook.com/')) return realFetch(url, init);
  outbox.push(JSON.parse(init.body));
  return new Response('{}', { status: 200 });
};

after(async () => {
  globalThis.fetch = realFetch;
  if (!options.skip) await pool.query('DELETE FROM usuarios WHERE email LIKE $1', [`%${TEST_DOMAIN}`]);
  await pool.end();
});

/**
 * Crea un usuario de prueba.
 * @param {{ allowed?: boolean, admin?: boolean }} [options] `allowed: false` lo deja fuera de la lista del bot; `admin` lo pone en `ADMIN_EMAILS`.
 * @returns {Promise<{ id: string, token: string }>}
 */
async function createUser({ allowed = true, admin = false } = {}) {
  const email = `${randomUUID()}${TEST_DOMAIN}`;
  const { rows: created } = await pool.query(
    'INSERT INTO usuarios (email, password_hash) VALUES ($1, $2) RETURNING id',
    [email, 'x'],
  );
  if (allowed) env.whatsappAllowedEmails.push(email);
  if (admin) env.adminEmails.push(email);
  return { id: created[0].id, token: signAccessToken(created[0].id) };
}

/**
 * Número de prueba único para cada corrida.
 * @returns {string}
 */
function randomPhone() {
  return `57300${Math.floor(Math.random() * 1e7)
    .toString()
    .padStart(7, '0')}`;
}

/**
 * Levanta la app en un puerto libre, ejecuta `fn` y cierra el servidor.
 * @param {(base: string) => Promise<void>} fn
 * @returns {Promise<void>}
 */
async function withServer(fn) {
  const server = createApp().listen(0);
  try {
    await fn(`http://127.0.0.1:${server.address().port}/api/v1/whatsapp`);
  } finally {
    server.close();
  }
}

/**
 * Envía un aviso al webhook; sin `secret` va sin firma.
 * @param {string} base
 * @param {object} payload
 * @param {string|null} [secret]
 * @returns {Promise<Response>}
 */
function postWebhook(base, payload, secret = SECRET) {
  const body = JSON.stringify(payload);
  const headers = { 'Content-Type': 'application/json' };
  if (secret) {
    headers['X-Hub-Signature-256'] =
      `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
  }
  return fetch(`${base}/webhook`, { method: 'POST', headers, body });
}

/**
 * Aviso de Meta con un mensaje de texto.
 * @param {string} from
 * @param {string} text
 * @param {string} [id]
 * @returns {object}
 */
function incoming(from, text, id = `wamid.${randomUUID()}`) {
  return {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: BOT_ID },
              messages: [{ id, from, type: 'text', text: { body: text } }],
            },
          },
        ],
      },
    ],
  };
}

/**
 * Espera a que el bot le responda a un número, porque el webhook procesa después de responder.
 * @param {string} to
 * @param {number} [count] Qué respuesta esperar, contando desde 1.
 * @returns {Promise<string>}
 */
async function waitReply(to, count = 1) {
  for (let i = 0; i < 100; i += 1) {
    const replies = outbox.filter((m) => m.to === to);
    if (replies.length >= count) return replies[count - 1].text.body;
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  }
  throw new Error('El bot no respondió');
}

/**
 * Un chat con el bot de alguien ya conectado, con la base real. `say` espera a que termine.
 * @param {object} [deps] Dependencias del servicio.
 * @returns {Promise<{ userId: string, sent: string[], say: (text: string|null, message?: object) => Promise<void>, movements: () => Promise<Array<[string, number, string, string]>>, age: (description: string, interval: string) => Promise<void> }>}
 *   `movements`: los que no se han borrado, como [descripción, monto, tipo, categoría]. `age`: hace cuánto se guardó uno.
 */
async function chat(deps = {}) {
  const { id: userId } = await createUser();
  const phone = randomPhone();
  await pool.query('INSERT INTO whatsapp_vinculos (usuario_id, telefono) VALUES ($1, $2)', [userId, phone]);
  const sent = [];
  const service = createWhatsappService({ sendText: async (_to, body) => sent.push(body), ...deps });
  return {
    userId,
    sent,
    say: (text, message = {}) =>
      service.handleMessage({ id: `wamid.${randomUUID()}`, from: phone, text, ...message }),
    movements: async () =>
      (
        await pool.query(
          `SELECT t.descripcion, t.monto::float8 AS monto, t.tipo, c.key FROM transacciones t
           LEFT JOIN categorias c ON c.id = t.categoria_id
           WHERE t.usuario_id = $1 AND t.deleted_at IS NULL ORDER BY t.created_at`,
          [userId],
        )
      ).rows.map((row) => Object.values(row)),
    age: async (description, interval) => {
      await pool.query(
        'UPDATE transacciones SET created_at = now() - $3::interval WHERE usuario_id = $1 AND descripcion = $2',
        [userId, description, interval],
      );
    },
  };
}

const json = (token, method = 'GET') => ({ method, headers: { Authorization: `Bearer ${token}` } });

test('Meta verifica el webhook solo con el token correcto', options, async () => {
  await withServer(async (base) => {
    const url = (token) =>
      `${base}/webhook?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=abc123`;
    const ok = await fetch(url(VERIFY));
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), 'abc123');
    assert.equal((await fetch(url('malo'))).status, 403);
  });
});

test('rechaza avisos sin firma o con firma falsa', options, async () => {
  await withServer(async (base) => {
    const payload = incoming(randomPhone(), 'almuerzo 15 mil');
    assert.equal((await postWebhook(base, payload, null)).status, 401);
    assert.equal((await postWebhook(base, payload, 'clave-falsa')).status, 401);
    assert.equal(outbox.length, 0);
  });
});

test('las rutas de conexión exigen sesión', options, async () => {
  await withServer(async (base) => {
    assert.equal((await fetch(`${base}/link`)).status, 401);
  });
});

test('quien no está en la lista no ve el bot ni puede pedir un código', options, async () => {
  const user = await createUser({ allowed: false });
  await withServer(async (base) => {
    const status = await (await fetch(`${base}/link`, json(user.token))).json();
    assert.equal(status.available, false);
    assert.equal((await fetch(`${base}/link`, json(user.token, 'POST'))).status, 403);
  });
});

test('con * en la lista, cualquiera pide acceso y el equipo lo aprueba', options, async () => {
  const user = await createUser({ allowed: false });
  const admin = await createUser({ allowed: false, admin: true });
  env.whatsappAllowedEmails.push('*');
  try {
    await withServer(async (base) => {
      const status = await (await fetch(`${base}/link`, json(user.token))).json();
      assert.equal(status.available, true);
      assert.equal(status.access, 'none');
      assert.equal((await fetch(`${base}/link`, json(user.token, 'POST'))).status, 403);

      const asked = await (await fetch(`${base}/link/request`, json(user.token, 'POST'))).json();
      assert.equal(asked.access, 'pending');
      assert.equal((await fetch(`${base}/link`, json(user.token, 'POST'))).status, 403);

      assert.equal((await fetch(`${base}/admin`, json(user.token))).status, 403);
      const panel = await (await fetch(`${base}/admin`, json(admin.token))).json();
      assert.equal(typeof panel.month.sent, 'number');
      assert.equal(panel.month.max, 900);
      const row = panel.users.find((u) => u.userId === user.id);
      assert.equal(row.status, 'pending');
      assert.equal(row.linked, false);
      assert.equal(row.monthSends, 0);

      const patch = (id, body) =>
        fetch(`${base}/admin/${id}`, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      assert.equal((await patch(user.id, { status: 'otro' })).status, 422);
      assert.equal((await patch(randomUUID(), { status: 'approved' })).status, 404);
      assert.equal((await patch(user.id, { status: 'approved' })).status, 204);
      assert.equal((await fetch(`${base}/link`, json(user.token, 'POST'))).status, 201);

      assert.equal((await patch(user.id, { status: 'rejected' })).status, 204);
      const after = await (await fetch(`${base}/link`, json(user.token))).json();
      assert.equal(after.access, 'rejected');
    });
  } finally {
    env.whatsappAllowedEmails.pop();
  }
});

test(
  'las respuestas se cuentan y a un desconocido se le responde pocas veces',
  options,
  async () => {
    const phone = randomPhone();
    const count = async () =>
      (await pool.query('SELECT COUNT(*)::int AS n FROM whatsapp_envios')).rows[0].n;
    await withServer(async (base) => {
      const before = await count();
      for (let i = 0; i < 5; i += 1) {
        await postWebhook(base, incoming(phone, `hola ${i}`));
        // Deja que el aviso termine de procesarse: se responde antes de procesar.
        await new Promise((resolve) => {
          setTimeout(resolve, 150);
        });
      }
      assert.equal(outbox.filter((m) => m.to === phone).length, 3);
      assert.equal((await count()) - before, 3);
    });
  },
);

test('vincula el número, registra y desconecta', options, async () => {
  const user = await createUser();
  const phone = randomPhone();
  await withServer(async (base) => {
    const before = await (await fetch(`${base}/link`, json(user.token))).json();
    assert.deepEqual(before, {
      available: true,
      access: 'approved',
      admin: false,
      linked: false,
      phone: null,
      botNumber: '15551234567',
    });

    assert.equal((await postWebhook(base, incoming(phone, 'almuerzo 15 mil'))).status, 200);
    assert.match(await waitReply(phone), /conecta tu número/);

    const created = await fetch(`${base}/link`, json(user.token, 'POST'));
    assert.equal(created.status, 201);
    const { code } = await created.json();
    assert.match(code, /^FT-[A-Z0-9]{8}$/);

    await postWebhook(base, incoming(phone, code.toLowerCase()));
    assert.match(await waitReply(phone, 2), /quedó conectado/);

    const linked = await (await fetch(`${base}/link`, json(user.token))).json();
    assert.equal(linked.linked, true);
    assert.equal(linked.phone, `•••• ${phone.slice(-4)}`);

    // El mismo aviso dos veces, como cuando Meta reintenta.
    const repeated = incoming(phone, 'almuerzo 15 mil');
    await postWebhook(base, repeated);
    await postWebhook(base, repeated);
    assert.match(await waitReply(phone, 3), /Guardé un gasto de \$\s15\.000/);
    await postWebhook(base, incoming(phone, 'taxi 12 mil'));
    assert.match(await waitReply(phone, 4), /\$\s12\.000/);

    const { rows: saved } = await pool.query(
      'SELECT monto::float8 AS amount, origen FROM transacciones WHERE usuario_id = $1 ORDER BY monto DESC',
      [user.id],
    );
    assert.deepEqual(
      saved.map((t) => t.amount),
      [15000, 12000],
    );

    assert.equal((await fetch(`${base}/link`, json(user.token, 'DELETE'))).status, 204);
    await postWebhook(base, incoming(phone, 'pan 3 mil'));
    assert.match(await waitReply(phone, 5), /conecta tu número/);
  });
});

test('un código vencido, usado o de un número ajeno no vincula', options, async () => {
  const first = await createUser();
  const second = await createUser();
  const phone = randomPhone();
  await withServer(async (base) => {
    const { code } = await (await fetch(`${base}/link`, json(first.token, 'POST'))).json();
    await postWebhook(base, incoming(phone, code));
    assert.match(await waitReply(phone), /quedó conectado/);

    await postWebhook(base, incoming(phone, code));
    assert.match(await waitReply(phone, 2), /no es válido/);

    const other = await (await fetch(`${base}/link`, json(second.token, 'POST'))).json();
    await postWebhook(base, incoming(phone, other.code));
    assert.match(await waitReply(phone, 3), /otra cuenta/);

    const expired = await (await fetch(`${base}/link`, json(second.token, 'POST'))).json();
    await pool.query(
      "UPDATE whatsapp_vinculos SET codigo_expira = now() - interval '1 minute' WHERE usuario_id = $1",
      [second.id],
    );
    await postWebhook(base, incoming(randomPhone(), expired.code));
    const status = await (await fetch(`${base}/link`, json(second.token))).json();
    assert.equal(status.linked, false);
  });
});

test('«corregir» cambia el último movimiento del bot, nunca uno anotado en la app (B07-8)', options, async () => {
  const { userId, sent, say, movements, age } = await chat();
  await say('almuerzo 15 mil');
  await age('Almuerzo', '2 hours');
  await createMovement(userId, { amount: 9000, description: 'Café', type: 'gasto', date: '2026-01-10', category: 'alimentacion' });

  await say('corregir almuerzo 18 mil');
  assert.match(sent[1], /^Corregí: era un gasto de \$\s15\.000 .*ahora es un gasto de \$\s18\.000/);
  assert.deepEqual(await movements(), [
    ['Almuerzo', 18000, 'gasto', 'alimentacion'],
    ['Café', 9000, 'gasto', 'alimentacion'],
  ]);

  // Con la misma descripción se respeta la categoría que eligió la persona; con otra se vuelve a decidir.
  await pool.query(
    "UPDATE transacciones SET categoria_id = (SELECT id FROM categorias WHERE key = 'salud'), origen = 'manual' WHERE usuario_id = $1 AND descripcion = 'Almuerzo'",
    [userId],
  );
  await say('corregir almuerzo 19 mil');
  assert.deepEqual((await movements())[0], ['Almuerzo', 19000, 'gasto', 'salud']);
  await say('corregir taxi 12 mil');
  assert.deepEqual((await movements())[0], ['Taxi', 12000, 'gasto', 'transporte']);
  await say('corregir me pagaron 40 mil');
  assert.deepEqual((await movements())[0].slice(0, 3), ['Pago recibido', 40000, 'ingreso']);
});

test('«corregir» solo con el monto deja la descripción, el tipo y la fecha', options, async () => {
  const { userId, say, movements } = await chat();
  const date = async () =>
    (await pool.query("SELECT ((now() AT TIME ZONE 'America/Bogota')::date - fecha) AS dias FROM transacciones WHERE usuario_id = $1", [userId])).rows[0].dias;
  await say('me pagaron 30 mil ayer');
  await say('corregir 35 mil');
  assert.deepEqual((await movements())[0].slice(0, 3), ['Pago recibido', 35000, 'ingreso']);
  assert.equal(await date(), 1);
  await say('corregir 35 mil antier');
  assert.equal(await date(), 2);
  // Con el movimiento completo manda lo que se escribió: sin fecha es hoy, como al anotar.
  await say('corregir almuerzo 20 mil');
  assert.equal(await date(), 0);
});

test('se corrige y se borra solo lo guardado hace menos de 24 horas, aunque se haya editado después', options, async () => {
  const { userId, sent, say, movements, age } = await chat();
  await say('almuerzo 15 mil');
  await age('Almuerzo', '24 hours 1 minute');
  await pool.query('UPDATE transacciones SET updated_at = now() WHERE usuario_id = $1', [userId]);
  await say('corregir almuerzo 18 mil');
  await say('borrar');
  assert.deepEqual(sent.slice(1), [REPLIES.nothingToCorrect, REPLIES.nothingToCorrect]);
  assert.equal((await movements())[0][1], 15000);

  // La ventana mira cuándo se guardó, no la fecha del gasto.
  await age('Almuerzo', '2 hours');
  await pool.query('UPDATE transacciones SET fecha = fecha - 7 WHERE usuario_id = $1', [userId]);
  await say('corregir 18 mil');
  assert.equal((await movements())[0][1], 18000);
});

test('cada «borrar» quita el último del bot y dice cuál; «borrador 5 mil» es un gasto', options, async () => {
  const { sent, say, movements } = await chat();
  await say('almuerzo 15 mil');
  await say('taxi 12 mil');
  await say('Borrar');
  assert.match(sent[2], /^Borré un gasto de \$\s12\.000 \("Taxi"\)/);
  await say('borrar.');
  assert.match(sent[3], /^Borré un gasto de \$\s15\.000 \("Almuerzo"\)/);
  assert.deepEqual(await movements(), []);
  await say('borrar');
  assert.equal(sent[4], REPLIES.nothingToCorrect);
  await say('borrador 5 mil');
  assert.deepEqual((await movements())[0].slice(0, 2), ['Borrador', 5000]);
});

test('una orden que llega tarde no toca lo que se anotó después de ella', options, async () => {
  const { say, movements, age } = await chat();
  const minutesAgo = (n) => new Date(Date.now() - n * 60 * 1000);
  await say('almuerzo 15 mil');
  await age('Almuerzo', '10 minutes');
  await say('taxi 12 mil');
  await age('Taxi', '1 minute');
  await say('borrar', { sentAt: minutesAgo(5) });
  assert.deepEqual((await movements()).map(([name]) => name), ['Taxi']);
  // Dos días después ya no encuentra nada que pudiera ser suyo.
  await say('borrar', { sentAt: minutesAgo(2 * 24 * 60) });
  assert.equal((await movements()).length, 1);
});

test('un mensaje reenviado por Meta no corrige, borra ni guarda dos veces', options, async () => {
  const { userId, sent, say, movements } = await chat();
  const lunch = { id: `wamid.${randomUUID()}` };
  await say('almuerzo 15 mil', lunch);
  await say('taxi 12 mil');
  const order = { id: `wamid.${randomUUID()}` };
  await say('borrar', order);
  await say('borrar', order);
  assert.equal(sent.length, 3);
  assert.equal((await movements()).length, 1);

  // Aunque su id ya no esté guardado: el gasto no se repite y la orden vieja se descarta.
  await pool.query('DELETE FROM whatsapp_mensajes WHERE usuario_id = $1', [userId]);
  await say('almuerzo 15 mil', lunch);
  await say('borrar', { ...order, sentAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) });
  assert.equal((await movements()).length, 1);
});

test('el conteo por tipo suma solo lo atendido; las filas de antes del parche no entran', options, async () => {
  const { userId, say } = await chat();
  await pool.query('INSERT INTO whatsapp_mensajes (mensaje_id, usuario_id) VALUES ($1, $2)', [randomUUID(), userId]);
  await say('almuerzo 15 mil');
  await say('borrar');
  await say(null);
  const { rows: found } = await pool.query(
    `SELECT tipo, estado, count(*)::int AS n FROM whatsapp_mensajes WHERE usuario_id = $1 GROUP BY 1, 2 ORDER BY 1, 2`,
    [userId],
  );
  assert.deepEqual(found, [
    { tipo: 'otro', estado: 'atendido', n: 1 },
    { tipo: 'texto', estado: 'atendido', n: 2 },
    { tipo: null, estado: null, n: 1 },
  ]);
});

test('si queda una respuesta del mes y escriben dos a la vez, solo uno guarda y recibe respuesta', options, async () => {
  const count = async () =>
    (await pool.query("SELECT count(*)::int AS n FROM whatsapp_envios WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'America/Bogota') AT TIME ZONE 'America/Bogota'")).rows[0].n;
  const monthlyMax = (await count()) + 1;
  const chats = await Promise.all([chat({ monthlyMax }), chat({ monthlyMax })]);
  await Promise.all(chats.map(({ say }) => say('almuerzo 15 mil')));
  assert.equal(await count(), monthlyMax);
  const results = await Promise.all(chats.map(async ({ sent, movements }) => [sent.length, (await movements()).length]));
  assert.deepEqual(results.sort(), [[0, 0], [1, 1]]);
});

test('una reacción no recibe respuesta ni cuenta como mensaje', options, async () => {
  const user = await createUser();
  const phone = randomPhone();
  await pool.query('INSERT INTO whatsapp_vinculos (usuario_id, telefono) VALUES ($1, $2)', [user.id, phone]);
  await withServer(async (base) => {
    const reaction = incoming(phone, '');
    const [message] = reaction.entry[0].changes[0].value.messages;
    Object.assign(message, { type: 'reaction', reaction: { message_id: 'wamid.x', emoji: '👍' } });
    await postWebhook(base, reaction);
    const text = incoming(phone, 'almuerzo 15 mil');
    text.entry[0].changes[0].value.messages[0].timestamp = String(Math.floor(Date.now() / 1000));
    await postWebhook(base, text);
    assert.match(await waitReply(phone), /Guardé un gasto/);
  });
  assert.equal(outbox.filter((m) => m.to === phone).length, 1);
  const { rows: found } = await pool.query('SELECT count(*)::int AS n FROM whatsapp_mensajes WHERE usuario_id = $1', [user.id]);
  assert.equal(found[0].n, 1);
});

test('una nota de voz por el webhook queda igual que el texto, una sola vez y sin guardar lo dicho (B07-1)', options, async () => {
  const user = await createUser();
  const phone = randomPhone();
  await pool.query('INSERT INTO whatsapp_vinculos (usuario_id, telefono) VALUES ($1, $2)', [user.id, phone]);
  const mediaId = `media-${randomUUID()}`;
  spoken.set(mediaId, ' Almuerzo 15 mil ayer. ');
  const note = incoming(phone, '');
  const [message] = note.entry[0].changes[0].value.messages;
  Object.assign(message, { type: 'audio', audio: { id: mediaId, mime_type: 'audio/ogg; codecs=opus', voice: true } });

  await withServer(async (base) => {
    await postWebhook(base, note);
    await postWebhook(base, note); // Meta lo reenvía
    const heard = await waitReply(phone);
    await postWebhook(base, incoming(phone, 'Almuerzo 15 mil ayer.'));
    assert.equal(heard, `Entendí: "Almuerzo 15 mil ayer."\n${await waitReply(phone, 2)}`);
  });

  assert.deepEqual(transcribed.filter(([, audio]) => audio === mediaId), [['voz.ogg', mediaId]]);
  const { rows: saved } = await pool.query(
    `SELECT descripcion, monto::float8 AS monto, tipo, fecha::text, categoria_id, origen
     FROM transacciones WHERE usuario_id = $1`,
    [user.id],
  );
  assert.equal(saved.length, 2);
  assert.equal(saved[0].monto, 15000);
  assert.deepEqual(saved[0], saved[1]);
  const { rows: claimed } = await pool.query(
    'SELECT * FROM whatsapp_mensajes WHERE usuario_id = $1 ORDER BY created_at',
    [user.id],
  );
  assert.deepEqual(claimed.map((m) => [m.tipo, m.estado]), [['voz', 'atendido'], ['texto', 'atendido']]);
  assert.doesNotMatch(JSON.stringify(claimed), /almuerzo/i);
});
