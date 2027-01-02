import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { env, isAdminEmail } from '../config/env.js';
import { AppError } from '../errors/app-error.js';
import { listCategories } from '../repositories/categories.repository.js';
import { listPending } from '../repositories/pending-payments.repository.js';
import { findByLocalId } from '../repositories/sync.repository.js';
import { findLastFromBot, findSimilar } from '../repositories/transactions.repository.js';
import { getTransactionAlert } from './budgets.service.js';
import { findUserById } from '../repositories/users.repository.js';
import * as repo from '../repositories/whatsapp.repository.js';
import { parseSpokenTransaction } from './entry-parser.js';
import { addDays, todayIso } from './insights.service.js';
import { liquidityLine } from './liquidity.logic.js';
import { sendEmail } from './mail.service.js';
import { getLiquidity } from './liquidity.service.js';
import { getPlan } from './money-plan.service.js';
import { MAX_PHOTO_BYTES, PHOTO_TYPES, readReceipt, receiptDirection } from './receipt-reader.service.js';
import { AUDIO_TYPES, MAX_AUDIO_BYTES, transcribeAudio } from './transcription.service.js';
import {
  create as createTransaction,
  remove as removeTransaction,
  summary as summarizePeriod,
  update as updateTransaction,
} from './transactions.service.js';
import { downloadMedia, sendButtons, sendText } from './whatsapp-client.service.js';
import { faqAnswer, isGreeting } from './whatsapp-faq.js';
import { categoryText, currentRegion, dateLocale, formatMoney, t, withRegion } from '../i18n/index.js';

/** Minutos que dura el código para vincular; la pantalla de Cuenta dice lo mismo. */
export const LINK_CODE_MINUTES = 10;

/** Sin 0, O, 1, I ni L, que se confunden al leerlos. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const CODE_RE = /^FT-[A-Z0-9]{8}$/;

/** Respuestas por día a un número sin conectar: cada una se cobra y cualquiera puede escribir. */
export const STRANGER_DAILY_MAX = 3;
/** Parte del tope mensual en la que se avisa al equipo. */
const WARN_RATIO = 0.8;
/** Cada cuántas respuestas se deja el conteo del mes en los logs. */
const LOG_EVERY = 50;
/** Lo que cabe en `whatsapp_mensajes.mensaje_id`. */
const MESSAGE_ID_MAX = 128;
/** Un mensaje más viejo es un reenvío tardío de Meta y se descarta; los ids se guardan 62 días. */
const MESSAGE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** De lo dicho en una nota de voz: cuánto se lee (la respuesta no puede pasar de 4096) y cuánto se repite. */
const SPOKEN_MAX = 3000;
const QUOTE_MAX = 200;

const ACCESS = { aprobado: 'approved', pendiente: 'pending', rechazado: 'rejected' };
const ACCESS_TO_DB = { approved: 'aprobado', rejected: 'rechazado' };

/** Preguntas que entiende el bot, sobre el texto en minúsculas y sin tildes. */
const BALANCE_QUESTION =
  /(?<!\p{L})(cuanto tengo|cuanta plata tengo|cuanto me queda|saldo|balance|how much do i have|how much money do i have|quanto tenho|quanto me sobra)(?!\p{L})/u;
const EXPENSE_QUESTION =
  /(?<!\p{L})(cuanto (he gastado|llevo gastado|gaste)|mis gastos|gastos del mes|how much (have i spent|did i spend)|my (expenses|spending)|quanto (gastei|ja gastei)|meus gastos)(?!\p{L})/u;
const PROGRESS_QUESTION =
  /(?<!\p{L})(como voy|como vamos|como va mi dia|mi meta|meta de hoy|cuanto puedo gastar|cuanto me falta|cuanto (tengo|debo|necesito) (que )?hacer|me alcanza|avance|how am i doing|how much can i spend|can i afford|my goal|progress|como estou|como vou|quanto posso gastar|da para|minha meta)(?!\p{L})/u;
const ANY_QUESTION = /\?|^¿?\s*(cuanto|cuanta|que|como|cual|how|what|which|quanto|qual|o que)(?!\p{L})/u;

/** Desde este monto el bot pregunta antes de guardar; la app usa el mismo (`BigAmountWarning.jsx`). */
export const BIG_AMOUNT = 5_000_000;
/** "sí" (o "yes", "sim") al inicio del mensaje confirma un monto muy alto: "sí carro 50 millones". */
const CONFIRM_PREFIX = /^\s*(s[ií]|yes|sim)(?![\p{L}\d])[\s,.:;!]*/iu;
/** Órdenes sobre el último movimiento del bot: al inicio y como palabra completa («borrador 5 mil» es un gasto). */
const CORRECT_ORDER = /^\s*(corregir|correct|corrigir)(?!\p{L})[\s,.:;!]*/iu;
const DELETE_ORDER = /^\s*(borrar|delete|apagar)(?!\p{L})[\s,.:;!]*/iu;

/**
 * Lo que va escondido en los botones de una foto: la propuesta completa. Así el bot no guarda nada hasta el
 * «sí» ni tiene que recordar en qué iba. `tipo|monto|fecha|huella|descripción`, hasta 256 caracteres.
 */
const PROPOSAL_RE = /^foto\|(gasto|ingreso)\|(\d{1,10}(?:\.\d{1,2})?)\|(\d{4}-\d{2}-\d{2})\|([0-9a-f]{24})\|(.{1,80})$/u;
/** El botón «Corregir» de una foto. */
const REWRITE_ID = 'foto|corregir';

export const REPLIES = {
  get unlinked() { return t('Hola. Para usar este chat, conecta tu número en Rinde, en Cuenta → WhatsApp.'); },
  get linked() { return t('Listo, tu número quedó conectado. Escríbeme algo como "almuerzo 15 mil". Si te equivocas, escribe "corregir almuerzo 18 mil" o "borrar".'); },
  get invalidCode() { return t('Ese código no es válido o ya venció. Genera uno nuevo en Rinde, en Cuenta.'); },
  get taken() { return t('Este número ya está conectado a otra cuenta de Rinde.'); },
  get textOnly() { return t('Por ahora solo leo mensajes de texto. Prueba con "almuerzo 15 mil".'); },
  get textAndVoice() { return t('Por ahora leo texto y notas de voz. Prueba con "almuerzo 15 mil".'); },
  get textAndPhotos() { return t('Por ahora leo texto y fotos de recibos o comprobantes. Prueba con "almuerzo 15 mil".'); },
  get textVoiceAndPhotos() { return t('Por ahora leo texto, notas de voz y fotos de recibos o comprobantes. Prueba con "almuerzo 15 mil".'); },
  get photoUnclear() { return t('No pude leer bien esa foto. Tómala de cerca y con luz, o escríbelo, como "almuerzo 15 mil".'); },
  get photoNotReceipt() { return t('En esa foto no vi un recibo ni un comprobante de pago. Si gastaste algo, escríbelo, como "almuerzo 15 mil".'); },
  get photoFailed() { return t('No pude leer tu foto en este momento. Escríbelo o envíala de nuevo más tarde.'); },
  get photoLimit() { return t('Ya leí tus fotos de hoy. Escríbelo, como "almuerzo 15 mil", o mándame la foto mañana.'); },
  get photoForeign() { return t('Ese pago está en otra moneda. Anótalo en la app, que hace el cambio.'); },
  get photoDeleted() { return t('Ese ya lo habías borrado. Si lo quieres de vuelta, envíame la foto otra vez.'); },
  get rewrite() { return t('Listo, no lo guardé. Escríbelo como debe quedar, por ejemplo "almuerzo 15 mil".'); },
  get voiceUnclear() { return t('No entendí esa nota de voz. Grábala de nuevo o escríbelo, como "almuerzo 15 mil".'); },
  get voiceTooLong() { return t('Esa nota de voz es muy larga. Graba una corta con un solo gasto o ingreso, como "almuerzo 15 mil".'); },
  get voiceFailed() { return t('No pude escuchar tu nota de voz en este momento. Escríbelo o envíala de nuevo más tarde.'); },
  get noAmount() { return t('No encontré el monto. Prueba con algo como "almuerzo 15 mil".'); },
  get severalAmounts() { return t('Vi varios números. Escríbelo con un solo monto, como "almuerzos 24 mil".'); },
  get noDescription() { return t('¿En qué fue? Agrega una palabra, como "almuerzo 15 mil".'); },
  get dailyLimit() { return t('Llegaste al límite de mensajes de hoy. Mañana sigo registrando.'); },
  get failed() { return t('No pude guardar ese movimiento. Inténtalo de nuevo en un momento.'); },
  get help() { return t('Esto es lo que puedo hacer aquí:\n• Anotar: "almuerzo 15 mil" o "me pagaron 200 mil".\n• Arreglar lo último: "corregir almuerzo 18 mil" o "borrar".\n• Contarte cómo vas: "cómo voy", "cuánto tengo" o "cuánto he gastado".\n• Responder dudas: "qué es Rinde", "es seguro" o "cuánto cuesta".'); },
  get nothingToCorrect() { return t('No encontré un movimiento reciente para corregir. Cámbialo en la app.'); },
  get howToCorrect() { return t('Para corregir lo último que anotaste aquí, escríbelo completo y con un solo monto, como "corregir almuerzo 18 mil".'); },
  get howToDelete() { return t('Para borrar lo último que anotaste aquí, escribe solo "borrar". No cambié nada.'); },
  get bigCorrection() { return t('Para un monto tan alto, cámbialo en la app.'); },
  get deleteFailed() { return t('No pude borrar ese movimiento. Inténtalo de nuevo en un momento.'); },
  get noPlan() { return t('Para decirte cómo vas hoy, primero cuéntame cómo te entra la plata en Rinde: {url}', { url: `${env.appUrl}/app/mi-plata` }); },
  get queryFailed() { return t('No pude consultar tus movimientos. Inténtalo de nuevo en un momento.'); },
  noMovements: (month) => t('En {month} aún no tienes movimientos.', { month }),
  noExpenses: (month) => t('En {month} aún no tienes gastos.', { month }),
  bigAmount: (amount, text) =>
    t('¿Seguro que son {amount}? Es un monto muy alto, revisa que no sobre un cero. Si está bien, envíalo de nuevo empezando con "sí", así: "sí {trim}".', { amount: money(amount), trim: text.trim() }),
  bigAmountLast: (amount) =>
    t('¿Seguro que son {amount}? Es un monto muy alto, revisa que no sobre un cero. Ya no te quedan registros por hoy: si está bien, anótalo en la app.', { amount: money(amount) }),
};

/**
 * ¿Está configurado todo lo que necesita el bot?
 * @returns {boolean}
 */
export function isAvailable() {
  return Boolean(
    env.whatsappAccessToken &&
    env.whatsappPhoneNumberId &&
    env.whatsappAppSecret &&
    env.whatsappVerifyToken,
  );
}

/**
 * Compara dos textos sin que el tiempo de respuesta revele cuánto coinciden.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function safeEqual(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * ¿La verificación del webhook trae el token configurado?
 * @param {string|undefined} mode
 * @param {string|undefined} token
 * @returns {boolean}
 */
export function isValidVerification(mode, token) {
  return (
    mode === 'subscribe' &&
    typeof token === 'string' &&
    Boolean(env.whatsappVerifyToken) &&
    safeEqual(token, env.whatsappVerifyToken)
  );
}

/**
 * ¿El cuerpo fue firmado por Meta con la clave secreta de la app?
 * @param {Buffer} rawBody Cuerpo tal como llegó.
 * @param {string|undefined} signature Cabecera `X-Hub-Signature-256`.
 * @param {string|undefined} [secret]
 * @returns {boolean}
 */
export function isValidSignature(rawBody, signature, secret = env.whatsappAppSecret) {
  if (!secret || typeof signature !== 'string') return false;
  const expected = `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  return safeEqual(signature, expected);
}

/**
 * @param {string} code
 * @returns {string} Huella del código; es lo único que se guarda.
 */
function hashCode(code) {
  return createHash('sha256').update(code).digest('hex');
}

/**
 * @returns {string} Código como `FT-AB23CD45`.
 */
function generateCode() {
  const chars = [...randomBytes(CODE_LENGTH)].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]);
  return `FT-${chars.join('')}`;
}

/**
 * @param {string} phone
 * @returns {string} Solo los últimos cuatro dígitos.
 */
export function maskPhone(phone) {
  return `•••• ${phone.slice(-4)}`;
}

/**
 * @typedef {object} IncomingMessage
 * @property {string} id Id de Meta.
 * @property {string|null} from Número, si Meta lo mandó.
 * @property {string|null} [bsuid] Su identificador si usa nombre de usuario en WhatsApp.
 * @property {string|null} text `null` si no es texto.
 * @property {{ id: string, mimeType: string }} [audio] Solo en las notas de voz y los audios.
 * @property {{ id: string, mimeType: string, caption: string, forwarded: boolean }} [photo] Solo en las fotos.
 * @property {string} [button] El `id` del botón que tocó.
 * @property {Date|null} [sentAt] `null` si Meta no mandó la hora.
 */

/**
 * Mensajes entrantes de un aviso de Meta. Los avisos de estado (entregado, leído) no traen ninguno, y
 * una reacción (un emoji sobre un mensaje) no es un mensaje que haya que atender.
 * @param {object} payload
 * @param {string|undefined} [phoneNumberId] Solo se aceptan los dirigidos a este número.
 * Desde 2026 Meta omite el número (`from`) de quien usa nombre de usuario en WhatsApp y solo manda su
 * identificador por negocio (BSUID, `from_user_id`): se acepta cualquiera de los dos.
 * @returns {Array<IncomingMessage>}
 */
export function extractMessages(payload, phoneNumberId = env.whatsappPhoneNumberId) {
  const messages = [];
  for (const entry of payload?.entry ?? []) {
    for (const { value } of entry?.changes ?? []) {
      if (value?.metadata?.phone_number_id !== phoneNumberId) continue;
      const onlyContact = value?.contacts?.length === 1 ? value.contacts[0]?.user_id : undefined;
      for (const message of value?.messages ?? []) {
        if (message?.type === 'reaction') continue;
        const phone = typeof message?.from === 'string' ? message.from.replace(/\D/g, '') : '';
        const bsuid = message?.from_user_id ?? onlyContact;
        if (!phone && typeof bsuid !== 'string') continue;
        if (typeof message?.id !== 'string' || message.id.length > MESSAGE_ID_MAX) {
          console.warn('WhatsApp: se descartó un mensaje con un id inválido');
          continue;
        }
        const seconds = Number(message.timestamp);
        const audio = message.type === 'audio' ? message.audio : null;
        const photo = message.type === 'image' ? message.image : null;
        const button = message.type === 'interactive' ? message.interactive?.button_reply?.id : null;
        // `audio/ogg; codecs=opus` → `audio/ogg`.
        const mimeType = (media) => String(media.mime_type).split(';')[0].trim();
        messages.push({
          id: message.id,
          from: phone || null,
          bsuid: typeof bsuid === 'string' ? bsuid : null,
          text: message.type === 'text' ? String(message.text?.body ?? '').trim() : null,
          ...(typeof audio?.id === 'string' && { audio: { id: audio.id, mimeType: mimeType(audio) } }),
          ...(typeof photo?.id === 'string' && {
            photo: {
              id: photo.id,
              mimeType: mimeType(photo),
              caption: String(photo.caption ?? '').trim(),
              forwarded: Boolean(message.context?.forwarded || message.context?.frequently_forwarded),
            },
          }),
          ...(typeof button === 'string' && { button }),
          sentAt: seconds > 0 ? new Date(seconds * 1000) : null,
        });
      }
    }
  }
  return messages;
}

/**
 * @param {number} value
 * @returns {string} Monto en pesos, p. ej. "$15.000" o "-$15.000".
 */
export function money(value) {
  return formatMoney(value);
}

/**
 * @param {string} date AAAA-MM-DD.
 * @returns {string} Nombre del mes, p. ej. "noviembre".
 */
function monthName(date) {
  return new Intl.DateTimeFormat(dateLocale(), { month: 'long', timeZone: 'UTC' }).format(
    new Date(`${date}T12:00:00Z`),
  );
}

/**
 * @param {number} days
 * @returns {string} `1 día` o `3 días`.
 */
const daysText = (days) => (days === 1 ? t('1 día') : t('{days} días', { days }));

/**
 * `15 de noviembre` a partir de `2026-11-15`.
 * @param {string} date AAAA-MM-DD
 * @returns {string}
 */
function dayAndMonth(date) {
  return new Intl.DateTimeFormat(dateLocale(), {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`));
}

/**
 * Avance del día según Mi plata (FT-0038), con las mismas cuentas y palabras que la tarjeta de la
 * app (`frontend/src/lib/moneyPlan.js`): quien cobra en fecha fija ve cuánto puede gastar hoy; quien
 * no, cuánto lleva hoy y cuánto necesita hacer al día para cubrir sus pagos.
 * @param {object} plan Respuesta de `getPlan` (`money-plan.service.js`).
 * @returns {string|null} `null` si el usuario no ha configurado Mi plata.
 */
export function planProgress(plan) {
  if (!plan?.ready) return null;
  if (plan.mode === 'daily') {
    if (plan.shortfall > 0) {
      return t('Te faltan {shortfall} para tus pagos antes del {nextPay}.', { shortfall: money(plan.shortfall), nextPay: dayAndMonth(plan.nextPay) });
    }
    if (plan.dayStatus === 'over') {
      return t('Hoy te pasaste {overBy} de tu límite de {perDay}.', { overBy: money(plan.overBy), perDay: money(plan.dayBudget ?? plan.perDay) });
    }
    const left = t('{leftToday} más', { leftToday: money(plan.leftToday) });
    if (plan.dayStatus === 'near') return t('Ya casi llegas: hoy puedes gastar {left}.', { left });
    return t('Hoy puedes gastar {left}; faltan {days} para tu pago.', { left, days: daysText(plan.days) });
  }
  if (plan.mode === 'goal') {
    const usual = plan.usualIncome ? t(' (sueles hacer {usualIncome})', { usualIncome: money(plan.usualIncome) }) : '';
    return [
      t('Hoy llevas {todayIncome}{usual}.', { todayIncome: money(plan.todayIncome), usual }),
      t('Para cubrir todo necesitas hacer {goal} al día hasta {until} ({days}).', { goal: money(plan.goal), until: plan.until, days: daysText(plan.days) }),
    ].join('\n');
  }
  if (plan.shortfall > 0) {
    return t('Te faltan {shortfall}. Revisa tus movimientos o corrige tu saldo en Rinde.', { shortfall: money(plan.shortfall) });
  }
  if (plan.runwayDays === null) return t('Ya cubres tus pagos. Tienes libres {free}.', { free: money(plan.free) });
  return t('Ya cubres tus pagos. Lo que tienes te alcanza para {runwayDays} a tu ritmo.', { runwayDays: daysText(plan.runwayDays) });
}

/**
 * Crea el servicio del bot. Las dependencias se inyectan para probarlo sin BD, IA ni Meta.
 * @param {object} [deps]
 * @param {typeof repo} [deps.repository]
 * @param {typeof createTransaction} [deps.createTransaction]
 * @param {typeof updateTransaction} [deps.updateTransaction]
 * @param {typeof removeTransaction} [deps.removeTransaction]
 * @param {typeof findLastFromBot} [deps.findLastFromBot] El movimiento que cambian «corregir» y «borrar».
 * @param {typeof getTransactionAlert} [deps.getTransactionAlert] Aviso del presupuesto (80 % / 100 %).
 * @param {typeof listCategories} [deps.listCategories]
 * @param {typeof summarizePeriod} [deps.summarize]
 * @param {typeof getPlan} [deps.getPlan]
 * @param {typeof sendText} [deps.sendText]
 * @param {typeof downloadMedia} [deps.downloadMedia]
 * @param {typeof transcribeAudio} [deps.transcribe]
 * @param {boolean} [deps.voiceEnabled] Si lee notas de voz.
 * @param {typeof sendButtons} [deps.sendButtons]
 * @param {typeof readReceipt} [deps.readReceipt] Lee la foto de un recibo o un comprobante.
 * @param {typeof findByLocalId} [deps.findByLocalId]
 * @param {typeof findSimilar} [deps.findSimilar]
 * @param {typeof listPending} [deps.listPending]
 * @param {boolean} [deps.photosEnabled] Si lee fotos.
 * @param {number} [deps.photoDailyMax]
 * @param {typeof findUserById} [deps.findUser]
 * @param {() => Date} [deps.now]
 * @param {number} [deps.dailyMax]
 * @param {number} [deps.monthlyMax]
 * @param {typeof sendEmail} [deps.sendEmail]
 * @returns {{ status: (userId: string) => Promise<object>, createLinkCode: (userId: string) => Promise<object>, unlink: (userId: string) => Promise<void>, handleMessage: (message: IncomingMessage) => Promise<void>, handleWebhook: (payload: object) => Promise<void> }}
 */
export function createWhatsappService(deps = {}) {
  const store = deps.repository ?? repo;
  const save = deps.createTransaction ?? createTransaction;
  const edit = deps.updateTransaction ?? updateTransaction;
  const erase = deps.removeTransaction ?? removeTransaction;
  const lastFromBot = deps.findLastFromBot ?? findLastFromBot;
  const budgetAlert = deps.getTransactionAlert ?? getTransactionAlert;
  const categoriesOf = deps.listCategories ?? listCategories;
  const summarize = deps.summarize ?? summarizePeriod;
  const planOf = deps.getPlan ?? getPlan;
  const liquidityOf = deps.getLiquidity ?? getLiquidity;
  const send = deps.sendText ?? sendText;
  const download = deps.downloadMedia ?? downloadMedia;
  const transcribe = deps.transcribe ?? transcribeAudio;
  const voiceEnabled = deps.voiceEnabled ?? env.whatsappVoiceEnabled;
  const offer = deps.sendButtons ?? sendButtons;
  const readPhoto = deps.readReceipt ?? readReceipt;
  const savedAs = deps.findByLocalId ?? findByLocalId;
  const similarTo = deps.findSimilar ?? findSimilar;
  const pendingOf = deps.listPending ?? listPending;
  const photosEnabled = deps.photosEnabled ?? env.whatsappPhotosEnabled;
  const photoDailyMax = deps.photoDailyMax ?? env.whatsappPhotoDailyMax;
  const findUser = deps.findUser ?? findUserById;
  const now = deps.now ?? (() => new Date());
  const dailyMax = deps.dailyMax ?? env.whatsappDailyMax;
  const monthlyMax = deps.monthlyMax ?? env.whatsappMonthlyMax;
  const mail = deps.sendEmail ?? sendEmail;

  /**
   * Le escribe al equipo (`ADMIN_EMAILS`). Un correo que falle no detiene nada.
   * @param {string} subject
   * @param {string} text
   * @returns {Promise<void>}
   */
  async function mailAdmins(subject, text) {
    await Promise.all(
      env.adminEmails.map((to) =>
        mail({ to, subject, text, html: `<p>${text.replaceAll('\n', '<br>')}</p>` }).catch(
          (err) => {
            console.error(`No se pudo avisar al equipo por correo (${err.message})`);
          },
        ),
      ),
    );
  }

  /**
   * Aparta una respuesta del tope del mes. Meta cobra cada una: al llegar al tope no se envía nada.
   * @param {string} to
   * @param {string|null} userId `null` si el número no está conectado.
   * @returns {Promise<{ id: string, total: number }|null>} `null` si el tope del mes ya se alcanzó.
   */
  async function reserve(to, userId) {
    const sending = await store.reserveSend({ userId, phoneHash: hashCode(to), max: monthlyMax });
    if (!sending) console.warn(`WhatsApp: tope del mes alcanzado (${monthlyMax}); no se respondió`);
    return sending;
  }

  /**
   * Envía una respuesta ya apartada. Si Meta no la recibe, la devuelve al tope.
   * @param {{ id: string, total: number }} sending
   * @param {string} to
   * @param {string|{ text: string, buttons: Array<{ id: string, title: string }> }} reply
   * @returns {Promise<void>}
   */
  async function dispatch({ id, total }, to, reply) {
    try {
      await (typeof reply === 'string' ? send(to, reply) : offer(to, reply.text, reply.buttons));
    } catch (err) {
      await store.releaseSend(id);
      throw err;
    }
    const warnAt = Math.floor(monthlyMax * WARN_RATIO);
    if (total % LOG_EVERY === 0 || total === warnAt || total === monthlyMax) {
      console.info(`WhatsApp: ${total} de ${monthlyMax} respuestas este mes`);
    }
    if (total === monthlyMax) {
      await mailAdmins(
        'Rinde: el bot de WhatsApp llegó al tope del mes',
        `El bot ya envió ${total} respuestas este mes y dejó de responder hasta el otro mes.\nPara subir el tope, cambia WHATSAPP_MONTHLY_MAX en Render.`,
      );
    } else if (total === warnAt) {
      await mailAdmins(
        'Rinde: el bot de WhatsApp va en el 80 % del mes',
        `El bot lleva ${total} de ${monthlyMax} respuestas este mes. Al llegar a ${monthlyMax} deja de responder.`,
      );
    }
  }

  /**
   * Aparta y envía una respuesta.
   * @param {string} to
   * @param {string} text
   * @param {string|null} [userId] `null` si el número no está conectado.
   * @returns {Promise<boolean>} `false` si el tope del mes ya se alcanzó.
   */
  async function deliver(to, text, userId = null) {
    const sending = await reserve(to, userId);
    if (!sending) return false;
    await dispatch(sending, to, text);
    return true;
  }

  /**
   * Acceso del usuario al bot. Los correos de `WHATSAPP_ALLOWED_EMAILS` y el equipo entran
   * directo; los demás lo piden y el equipo lo aprueba.
   * @param {string} userId
   * @returns {Promise<{ access: 'approved'|'pending'|'rejected'|'none', admin: boolean }>}
   */
  async function accessOf(userId) {
    const user = await findUser(userId);
    if (!user) return { access: 'none', admin: false };
    const admin = isAdminEmail(user.email);
    if (admin || env.whatsappAllowedEmails.includes(user.email.toLowerCase()))
      return { access: 'approved', admin };
    return { access: ACCESS[await store.findAccess(userId)] ?? 'none', admin };
  }

  /**
   * ¿Este usuario puede usar el bot?
   * @param {string} userId
   * @returns {Promise<boolean>}
   */
  async function canUse(userId) {
    return isAvailable() && (await accessOf(userId)).access === 'approved';
  }

  /**
   * Estado de la conexión para la pantalla de Cuenta. `available` es si el usuario ve el bot:
   * ya tiene acceso, lo pidió, o `*` deja que cualquiera lo pida.
   * @param {string} userId
   * @returns {Promise<{ available: boolean, access: 'approved'|'pending'|'rejected'|'none', admin: boolean, linked: boolean, phone: string|null, botNumber: string|null }>}
   */
  async function status(userId) {
    const [contact, { access, admin }] = await Promise.all([
      store.findContact(userId),
      accessOf(userId),
    ]);
    return {
      available: isAvailable() && (access !== 'none' || env.whatsappAllowedEmails.includes('*')),
      access,
      admin,
      linked: Boolean(contact?.phone || contact?.bsuid),
      phone: contact?.phone ? maskPhone(contact.phone) : null,
      botNumber: env.whatsappBotNumber ?? null,
    };
  }

  /**
   * Pide acceso al bot y le avisa al equipo por correo. Pedirlo dos veces no cambia nada.
   * @param {string} userId
   * @returns {Promise<object>} Estado de la conexión, como `status`.
   * @throws {AppError} 403 si el bot no está abierto a solicitudes.
   */
  async function requestAccess(userId) {
    const current = await status(userId);
    if (!current.available) {
      throw new AppError(403, 'FORBIDDEN', t('WhatsApp aún no está disponible para tu cuenta'));
    }
    if (current.access !== 'none' || !(await store.requestAccess(userId))) return current;
    const user = await findUser(userId);
    await mailAdmins(
      'Rinde: alguien pidió acceso al bot de WhatsApp',
      `${user.email} pidió usar el bot de WhatsApp.\nApruébalo o recházalo en ${env.appUrl}/app/whatsapp/admin`,
    );
    return { ...current, access: 'pending' };
  }

  /**
   * Panel del equipo: respuestas del mes y quién pidió acceso.
   * @returns {Promise<{ month: { sent: number, max: number }, users: object[] }>}
   */
  async function adminOverview() {
    const [sent, users] = await Promise.all([store.countMonthSends(), store.listAccess()]);
    return {
      month: { sent, max: monthlyMax },
      users: users.map((u) => ({ ...u, status: ACCESS[u.status] })),
    };
  }

  /**
   * Aprueba o rechaza el acceso de un usuario y, si lo aprueba, le avisa por correo.
   * @param {string} userId
   * @param {'approved'|'rejected'} access
   * @returns {Promise<void>}
   * @throws {AppError} 404 si el usuario no existe.
   */
  async function setAccess(userId, access) {
    const email = await store.setAccess(userId, ACCESS_TO_DB[access]);
    if (!email) throw new AppError(404, 'NOT_FOUND', t('Usuario no encontrado'));
    if (access !== 'approved') return;
    const text = t('Ya puedes anotar tus movimientos por WhatsApp.\nConecta tu número en {appUrl}/app/cuenta', { appUrl: env.appUrl });
    await mail({
      to: email,
      subject: t('Ya tienes WhatsApp en Rinde'),
      text,
      html: `<p>${text.replaceAll('\n', '<br>')}</p>`,
    }).catch((err) => {
      console.error(`No se pudo avisar la aprobación por correo (${err.message})`);
    });
  }

  /**
   * Genera el código de un solo uso que el usuario le envía al bot.
   * @param {string} userId
   * @returns {Promise<{ code: string, expiresAt: Date, botNumber: string|null }>}
   * @throws {AppError} 403 si el usuario no tiene acceso.
   */
  async function createLinkCode(userId) {
    if (!(await canUse(userId))) {
      throw new AppError(403, 'FORBIDDEN', t('WhatsApp aún no está disponible para tu cuenta'));
    }
    const code = generateCode();
    const expiresAt = new Date(now().getTime() + LINK_CODE_MINUTES * 60 * 1000);
    await store.saveLinkCode({ userId, codeHash: hashCode(code), expiresAt });
    return { code, expiresAt, botNumber: env.whatsappBotNumber ?? null };
  }

  /**
   * Desconecta el número del usuario.
   * @param {string} userId
   * @returns {Promise<void>}
   */
  async function unlink(userId) {
    await store.removeLink(userId);
  }

  /**
   * @param {string} userId
   * @param {string|null} key
   * @returns {Promise<string>} Nombre de la categoría.
   */
  async function categoryName(userId, key) {
    const categories = await categoriesOf(userId);
    const category = categories.find((c) => c.key === key);
    return category?.custom ? category.name : categoryText(category?.name);
  }

  /**
   * Responde el balance del mes con las mismas cuentas del dashboard: el ahorro va en su línea
   * y se resta del balance, pero no cuenta como gasto.
   * @param {string} userId
   * @param {string} today AAAA-MM-DD.
   * @returns {Promise<string>}
   */
  async function balanceReply(userId, today) {
    const month = monthName(today);
    const { income, expense, savings } = await summarize(userId, { period: 'month', date: today });
    if (income.total === 0 && expense.total === 0 && savings.total === 0)
      return REPLIES.noMovements(month);
    const balance = Math.round((income.total - expense.total - savings.total) * 100) / 100;
    const saved = savings.total > 0 ? t('\nAhorro: {total}', { total: money(savings.total) }) : '';
    return t('En {month} llevas:\nIngresos: {total}\nGastos: {total2}{saved}\nBalance: {balance}', { month, total: money(income.total), total2: money(expense.total), saved, balance: money(balance) });
  }

  /**
   * Responde cuánto se ha gastado en el mes y la categoría que más pesa.
   * @param {string} userId
   * @param {string} today AAAA-MM-DD.
   * @returns {Promise<string>}
   */
  async function expensesReply(userId, today) {
    const month = monthName(today);
    const { expense } = await summarize(userId, { period: 'month', date: today });
    if (expense.total === 0) return REPLIES.noExpenses(month);
    const [top] = expense.byCategory;
    const name = await categoryName(userId, top.category);
    return t('En {month} has gastado {total}.\nLo que más pesa: {name}, {total2}.', { month, total: money(expense.total), name, total2: money(top.total) });
  }

  /**
   * Avance del día, o la invitación a configurar Mi plata.
   * @param {string} userId
   * @returns {Promise<string>}
   */
  async function progressReply(userId) {
    const progress = planProgress(await planOf(userId));
    if (!progress) return REPLIES.noPlan;
    // El motor de liquidez (FT-0059) agrega una línea; si falla, se responde sin ella.
    const line = await liquidityOf(userId)
      .then(liquidityLine)
      .catch((err) => {
        console.error(`No se pudo calcular la liquidez por WhatsApp (${err.message})`);
        return null;
      });
    return line ? `${progress}\n${line}` : progress;
  }

  /**
   * Envía un aviso por WhatsApp a quien tiene el bot vinculado y habilitado.
   * @param {string} userId
   * @param {string} text
   * @returns {Promise<boolean>} `false` si el usuario no tiene el bot, no le escribió en las
   *   últimas 24 horas o ya se llegó al tope del mes: el llamador lo manda por push.
   */
  async function notify(userId, text) {
    if (!(await canUse(userId))) return false;
    // Fuera de la ventana de 24 h Meta acepta el texto libre (200) y lo rechaza después por webhook.
    if ((await store.countRecentMessages(userId)) === 0) return false;
    const contact = await store.findContact(userId);
    const address = contact?.phone ?? contact?.bsuid;
    if (!address) return false;
    return deliver(address, text, userId);
  }

  /** @returns {string} Lo que sabe hacer el bot, con lo que esté encendido. */
  function helpReply() {
    return [
      REPLIES.help,
      voiceEnabled && t('• Escuchar tus notas de voz.'),
      photosEnabled && t('• Leer la foto de un recibo o de un comprobante.'),
    ].filter(Boolean).join('\n');
  }

  /**
   * Responde un mensaje sin monto: una consulta del mes o, si no lo es, qué hace falta aclarar.
   * @param {string} userId
   * @param {string} text
   * @param {string} today AAAA-MM-DD.
   * @returns {Promise<string>} Respuesta para el usuario.
   * @throws {Error} Con `reply`, lo que se le responde, si la consulta falla.
   */
  async function answer(userId, text, today) {
    const asked = text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();
    let query = null;
    if (PROGRESS_QUESTION.test(asked)) query = progressReply;
    else if (BALANCE_QUESTION.test(asked)) query = balanceReply;
    else if (EXPENSE_QUESTION.test(asked)) query = expensesReply;
    if (!query) {
      return faqAnswer(asked) ?? (isGreeting(asked) || ANY_QUESTION.test(asked) ? helpReply() : REPLIES.noAmount);
    }
    return query(userId, today).catch((err) => {
      throw Object.assign(err, { reply: REPLIES.queryFailed });
    });
  }

  /**
   * Lee el texto con el analizador, que trabaja con la fecha local del servidor: se le pasa el
   * mediodía de hoy en Bogotá.
   * @param {string} text
   * @param {string} today AAAA-MM-DD.
   * @returns {ReturnType<typeof parseSpokenTransaction>}
   */
  function parse(text, today) {
    return parseSpokenTransaction(text, new Date(`${today}T12:00:00`), {
      // «almuerzo 15» son 15 mil solo en pesos; en dólares son 15.
      smallMeansThousands: currentRegion().currency === 'COP',
      receivedLabel: t('Pago recibido'),
    });
  }

  /**
   * Igual que al anotar en la app: avisa si el presupuesto llegó al 80 % o se pasó.
   * @param {string} userId
   * @param {object} transaction
   * @returns {Promise<void>}
   */
  async function checkBudget(userId, transaction) {
    await budgetAlert(userId, transaction).catch((err) => {
      console.error(`No se pudo revisar el presupuesto por WhatsApp (${err.message})`);
    });
  }

  /**
   * @param {string} date AAAA-MM-DD.
   * @param {string} today AAAA-MM-DD.
   * @returns {string} « del {fecha}», o vacío si es de hoy.
   */
  const whenText = (date, today) => (date === today ? '' : t(' del {date}', { date }));

  /**
   * @param {{ type: string, amount: number, description: string, date: string }} movement
   * @param {string} today AAAA-MM-DD.
   * @returns {string} Por ejemplo: un gasto de $15.000 ("Almuerzo").
   */
  function describe({ type, amount, description, date }, today) {
    return t('{what} de {amount} ("{description}"){when}', {
      what: type === 'ingreso' ? t('un ingreso') : t('un gasto'),
      amount: money(amount),
      description,
      when: whenText(date, today),
    });
  }

  /**
   * «corregir almuerzo 18 mil»: cambia el último movimiento del bot por lo que se escribió. Solo con
   * el monto («corregir 18 mil»), lo demás queda igual (B07-3 §6.5).
   * @param {string} userId
   * @param {{ text: string, sentAt?: Date|null }} message
   * @returns {Promise<string>} Respuesta para el usuario.
   */
  async function correct(userId, { text, sentAt }) {
    const today = todayIso(now());
    const { amount, description, type, date, ambiguous } = parse(text.replace(CORRECT_ORDER, ''), today);
    if (amount === null || ambiguous) return REPLIES.howToCorrect;
    // Sin el «sí»: si entre la pregunta y la respuesta anota otra cosa, se corregiría la que no es.
    if (amount >= BIG_AMOUNT) return REPLIES.bigCorrection;
    const before = await lastFromBot(userId, sentAt ?? now());
    if (!before) return REPLIES.nothingToCorrect;

    const changes = description ? { amount, description, type, date } : { amount };
    if (!description && date !== today) changes.date = date;
    // Con la misma descripción se respeta la categoría: pudo elegirla la persona en la app.
    if (description && description !== before.description) changes.category = null;
    const after = await edit(userId, before.id, changes);
    await checkBudget(userId, after);
    return t('Corregí: era {before}; ahora es {after} en {name}.', {
      before: describe(before, today),
      after: describe(after, today),
      name: await categoryName(userId, after.category),
    });
  }

  /**
   * «borrar»: borra el último movimiento del bot, igual que en la app. Con más palabras no borra ni
   * anota nada: «borrar almuerzo 15 mil» no puede terminar en un gasto nuevo.
   * @param {string} userId
   * @param {{ text: string, sentAt?: Date|null }} message
   * @returns {Promise<string>} Respuesta para el usuario.
   * @throws {Error} Con `reply`, lo que se le responde, si no se pudo borrar.
   */
  async function removeLast(userId, { text, sentAt }) {
    if (text.replace(DELETE_ORDER, '')) return REPLIES.howToDelete;
    const last = await lastFromBot(userId, sentAt ?? now());
    if (!last) return REPLIES.nothingToCorrect;
    await erase(userId, last.id).catch((err) => {
      throw Object.assign(err, { reply: REPLIES.deleteFailed });
    });
    return t('Borré {what}. Si no era ese, escríbelo de nuevo.', { what: describe(last, todayIso(now())) });
  }

  /**
   * Registra, corrige o borra un movimiento a partir del texto, o devuelve qué hace falta aclarar.
   * @param {string} userId
   * @param {{ id: string, text: string, sentAt?: Date|null }} message
   * @param {boolean} isLast Ya no le quedan mensajes para confirmar con «sí» (B07-3 R18b).
   * @returns {Promise<string>} Respuesta para el usuario.
   */
  async function register(userId, message, isLast) {
    const { id, text } = message;
    if (CORRECT_ORDER.test(text)) return correct(userId, message);
    if (DELETE_ORDER.test(text)) return removeLast(userId, message);
    const today = todayIso(now());
    // Sin estado: el "sí" viene en el mismo mensaje que el monto, no en uno aparte.
    const confirmed = CONFIRM_PREFIX.test(text);
    const parsed = parse(confirmed ? text.replace(CONFIRM_PREFIX, '') : text, today);
    if (parsed.amount === null) return answer(userId, text, today);
    if (parsed.ambiguous) return REPLIES.severalAmounts;
    if (!parsed.description) return REPLIES.noDescription;
    if (parsed.amount >= BIG_AMOUNT && !confirmed) {
      return isLast ? REPLIES.bigAmountLast(parsed.amount) : REPLIES.bigAmount(parsed.amount, text);
    }

    return saveMovement(userId, {
      amount: parsed.amount,
      description: parsed.description,
      type: parsed.type,
      date: parsed.date,
      // Como máximo 64 caracteres, igual que `transacciones.local_id`.
      localId: `wa-${hashCode(id).slice(0, 61)}`,
    }, today);
  }

  /**
   * Guarda un movimiento y cuenta cómo quedó, con el avance de Mi plata.
   * @param {string} userId
   * @param {{ amount: number, description: string, type: string, date: string, localId: string }} input
   * @param {string} today AAAA-MM-DD.
   * @returns {Promise<string>} Respuesta para el usuario.
   */
  async function saveMovement(userId, input, today) {
    const saved = await save(userId, { ...input, category: null });
    await checkBudget(userId, saved);
    const name = await categoryName(userId, saved.category);
    const when = whenText(saved.date, today);
    const what = saved.type === 'ingreso' ? t('un ingreso') : t('un gasto');
    const done = t('Guardé {what} de {amount}{when} en {name}.', { what, amount: money(saved.amount), when, name });
    // Lo guardado ya quedó: si el avance falla, se responde sin él.
    const progress = await planOf(userId)
      .then(planProgress)
      .catch((err) => {
        console.error(`No se pudo calcular Mi plata por WhatsApp (${err.message})`);
        return null;
      });
    return progress ? `${done}\n${progress}` : done;
  }

  /**
   * Nota de voz: la pasa a texto y sigue el mismo camino que un mensaje escrito. La respuesta empieza con
   * lo que entendió, para que se note un monto mal oído. Ni el audio ni lo dicho se guardan (B07-3 §6.6).
   * @param {string} userId
   * @param {IncomingMessage} message
   * @param {boolean} isLast
   * @returns {Promise<string>} Respuesta para el usuario.
   * @throws {Error} Con `reply`, lo que se le responde, si Meta no entrega el audio o Groq falla.
   */
  async function registerVoice(userId, message, isLast) {
    const { id: mediaId, mimeType } = message.audio;
    if (!Object.hasOwn(AUDIO_TYPES, mimeType)) return REPLIES.voiceUnclear;
    const text = await download(mediaId, MAX_AUDIO_BYTES)
      .then((audio) => audio && transcribe(audio, mimeType))
      .catch((err) => {
        throw Object.assign(err, { reply: REPLIES.voiceFailed });
      });
    if (text === null) return REPLIES.voiceTooLong;
    if (!text) return REPLIES.voiceUnclear;
    const reply = await register(userId, { ...message, text: text.slice(0, SPOKEN_MAX) }, isLast);
    const quote = text.length > QUOTE_MAX ? `${text.slice(0, QUOTE_MAX)}…` : text;
    return `${t('Entendí: "{quote}"', { quote })}\n${reply}`;
  }

  /**
   * Foto de un recibo o de un comprobante: propone el movimiento con botones y no guarda nada hasta el «sí».
   * La foto no se guarda en la base, ni en disco, ni en los logs (B07-2).
   * @param {string} userId
   * @param {IncomingMessage} message
   * @param {boolean} isLast Ya no le quedan mensajes: tocar un botón no serviría.
   * @returns {Promise<string|{ text: string, buttons: Array<{ id: string, title: string }> }>}
   * @throws {Error} Con `reply`, lo que se le responde, si la foto no se pudo leer.
   */
  async function registerPhoto(userId, message, isLast) {
    const { id: mediaId, mimeType, caption, forwarded } = message.photo;
    const unread = (reply) => Object.assign(new Error('foto sin leer'), { reply });
    if (!PHOTO_TYPES.includes(mimeType)) throw unread(REPLIES.photoUnclear);
    const today = todayIso(now());
    const receipt = await download(mediaId, MAX_PHOTO_BYTES)
      .then((photo) => photo && readPhoto(photo, mimeType, today))
      .catch((err) => {
        throw Object.assign(err, { reply: REPLIES.photoFailed });
      });
    if (!receipt) throw unread(REPLIES.photoUnclear);
    if (receipt.kind === 'otro') throw unread(REPLIES.photoNotReceipt);
    if (receipt.amount === null) throw unread(REPLIES.photoUnclear);
    if (receipt.foreign) return REPLIES.photoForeign;

    const { amount, merchant, from, to, bank } = receipt;
    const date = receipt.date ?? today;
    const type = receiptDirection(receipt, { forwarded, userName: (await findUser(userId))?.name });
    // La misma foto, o la misma referencia en otra foto, da la misma huella: no se anota dos veces.
    let key = photoKey(receipt.reference ? `ref:${receipt.reference}|${amount}|${date}` : `msg:${message.id}`);
    const saved = await savedAs(userId, photoLocalId(key));
    if (saved && !saved.deletedAt) return alreadySaved(saved, today);
    // Lo borró y lo manda otra vez: lo quiere de vuelta.
    if (saved) key = photoKey(`msg:${message.id}`);

    const shown = { amount: money(amount), where: placeText({ type, merchant, from, to, bank }), when: whenText(date, today) };
    if (isLast) {
      return t('Leí {amount}{where}{when}. Ya no te quedan registros por hoy: anótalo en la app.', shown);
    }
    const notes = [
      receipt.date === null && t('No vi la fecha, así que va con la de hoy.'),
      amount >= BIG_AMOUNT && t('Es un monto muy alto: revisa que no sobre un cero.'),
      await duplicateNote(userId, amount, date, today),
    ].filter(Boolean);
    const note = parse(caption, today).description?.slice(0, 80);
    const button = (title, as) => ({
      title,
      id: `foto|${as}|${amount}|${date}|${key}|${note || merchant || (as === 'gasto' ? t('Transferencia') : t('Pago recibido'))}`,
    });
    const fix = { title: t('Corregir'), id: REWRITE_ID };
    const ask = (question, ...buttons) => ({ text: [question, ...notes].join('\n'), buttons: [...buttons, fix] });
    if (type === 'gasto') {
      return ask(t('Leí un gasto de {amount}{where}{when}. ¿Lo guardo?', shown), button(t('Sí'), 'gasto'), button(t('Es ingreso'), 'ingreso'));
    }
    if (type === 'ingreso') {
      return ask(t('Leí un ingreso de {amount}{where}{when}. ¿Lo guardo?', shown), button(t('Sí'), 'ingreso'), button(t('Es gasto'), 'gasto'));
    }
    return ask(t('Leí {amount}{where}{when}. ¿Fue un gasto o un ingreso?', shown), button(t('Gasto'), 'gasto'), button(t('Ingreso'), 'ingreso'));
  }

  const photoKey = (text) => hashCode(text).slice(0, 24);
  const photoLocalId = (key) => `wa-foto-${key}`;

  /**
   * @param {object} movement
   * @param {string} today AAAA-MM-DD.
   * @returns {string}
   */
  const alreadySaved = (movement, today) =>
    t('Ese ya lo tenías anotado: {what}.', { what: describe(movement, today) });

  /**
   * @param {{ type: string|null, merchant: string|null, from: string|null, to: string|null, bank: string|null }} receipt
   * @returns {string} « en Éxito», « a Ana», « de Ana» o « por Nequi»; vacío si no se vio nada.
   */
  function placeText({ type, merchant, from, to, bank }) {
    if (merchant) return t(' en {merchant}', { merchant });
    if (type === 'gasto' && to) return t(' a {name}', { name: to });
    if (type === 'ingreso' && from) return t(' de {name}', { name: from });
    return bank ? t(' por {bank}', { bank }) : '';
  }

  /**
   * ¿Ya hay algo con ese monto, anotado o esperando en Por confirmar? Solo avisa: dos compras iguales existen.
   * @param {string} userId
   * @param {number} amount
   * @param {string} date AAAA-MM-DD.
   * @param {string} today AAAA-MM-DD.
   * @returns {Promise<string|null>}
   */
  async function duplicateNote(userId, amount, date, today) {
    const [similar, pending] = await Promise.all([similarTo(userId, amount, date), pendingOf(userId)]);
    if (similar) return t('Ojo: ya tienes anotado {what}. Guárdalo solo si es otro.', { what: describe(similar, today) });
    const near = (p) => p.amount === amount && p.date >= addDays(date, -1) && p.date <= addDays(date, 1);
    return pending.some(near) ? t('Ojo: hay uno igual en Por confirmar. Guárdalo solo si es otro.') : null;
  }

  /**
   * Toque en un botón de una foto: guarda la propuesta que trae, o pide escribirla.
   * @param {string} userId
   * @param {IncomingMessage} message
   * @returns {Promise<string>} Respuesta para el usuario.
   */
  async function confirmPhoto(userId, { button }) {
    const today = todayIso(now());
    const [, type, amount, date, key, description] = PROPOSAL_RE.exec(button) ?? [];
    if (!type) return REPLIES.rewrite;
    const localId = photoLocalId(key);
    const before = await savedAs(userId, localId);
    if (before) return before.deletedAt ? REPLIES.photoDeleted : alreadySaved(before, today);
    const done = await saveMovement(userId, { amount: Number(amount), description, type, date, localId }, today);
    if (description !== t('Transferencia')) return done;
    return `${done}\n${t('¿Para qué fue? Escríbelo así y lo cambio: "corregir almuerzo {amount}".', { amount: money(Number(amount)) })}`;
  }

  /** @returns {string} Lo que el bot sabe leer, según lo que esté encendido. */
  function unsupportedReply() {
    if (photosEnabled) return voiceEnabled ? REPLIES.textVoiceAndPhotos : REPLIES.textAndPhotos;
    return voiceEnabled ? REPLIES.textAndVoice : REPLIES.textOnly;
  }

  /**
   * Cómo se atiende cada mensaje.
   * @param {IncomingMessage} message
   * @returns {{ type: 'texto'|'voz'|'foto'|'otro', attend: ((userId: string, message: IncomingMessage, isLast: boolean) => Promise<string|object>)|null }}
   */
  function kindOf(message) {
    if (message.button !== undefined) return { type: 'texto', attend: confirmPhoto };
    if (message.text !== null) return { type: 'texto', attend: register };
    if (voiceEnabled && message.audio) return { type: 'voz', attend: registerVoice };
    if (photosEnabled && message.photo) return { type: 'foto', attend: registerPhoto };
    return { type: 'otro', attend: null };
  }

  /**
   * Procesa un mensaje y responde. Quien no está vinculado solo puede enviar su código.
   * @param {IncomingMessage} message
   * @returns {Promise<void>}
   */
  async function handleMessage(message) {
    const { from, bsuid = null, text, sentAt } = message;
    if (sentAt && now() - sentAt > MESSAGE_MAX_AGE_MS) return;
    // Se responde al número si Meta lo mandó; si no, al BSUID.
    const address = from ?? bsuid;
    const candidate = text?.toUpperCase() ?? '';
    const isCode = CODE_RE.test(candidate);
    const userId = isCode ? null : await store.findUserIdBySender({ phone: from, bsuid });
    if (!userId) {
      // Cualquiera puede escribirle al número: a quien no está conectado se le responde poco.
      if ((await store.countStrangerSends(hashCode(address))) >= STRANGER_DAILY_MAX) return;
      if (!isCode) {
        await deliver(address, REPLIES.unlinked);
        return;
      }
      const result = await store.confirmLink({ codeHash: hashCode(candidate), phone: from, bsuid });
      const replies = {
        linked: REPLIES.linked,
        invalid: REPLIES.invalidCode,
        taken: REPLIES.taken,
      };
      await deliver(address, replies[result]);
      return;
    }
    // El bot no pasa por la app: habla en el idioma y la moneda guardados de la persona.
    const user = await findUser(userId);
    await withRegion(user ?? {}, () => handleLinked(message, userId, address));
  }

  /**
   * Sigue con el mensaje de un número conectado, ya en la región de la persona.
   * @param {IncomingMessage} message
   * @param {string} userId
   * @param {string} address A dónde se responde.
   * @returns {Promise<void>}
   */
  async function handleLinked(message, userId, address) {
    const { id: messageId } = message;
    const { type, attend } = kindOf(message);
    // A quien se le quitó el acceso no se le responde: cada respuesta se cobra.
    if ((await accessOf(userId)).access !== 'approved') return;
    const used = await store.countRecentMessages(userId);
    // Cada respuesta se cobra: el aviso va solo al primer mensaje de más (que queda contado) y los
    // siguientes se ignoran hasta que la ventana de 24 h libere cupo.
    if (used > dailyMax) return;
    const noPhotosLeft = type === 'foto' && (await store.countRecentPhotos(userId)) >= photoDailyMax;
    if (!(await store.claimMessage({ messageId, userId, type }))) return;
    // La respuesta se aparta antes de procesar: nadie queda con un movimiento sin confirmar.
    const sending = await reserve(address, userId);
    if (!sending) {
      await store.setMessageStatus(messageId, 'ignorado');
      return;
    }

    let status = 'atendido';
    let reply;
    if (used === dailyMax) {
      status = 'aviso_tope';
      reply = REPLIES.dailyLimit;
    } else if (noPhotosLeft) {
      status = 'aviso_tope';
      reply = REPLIES.photoLimit;
    } else if (!attend) {
      reply = unsupportedReply();
    } else {
      reply = await attend(userId, message, used + 1 >= dailyMax).catch((err) => {
        console.error(`No se pudo atender un mensaje de WhatsApp (${err.message})`);
        status = 'falla';
        return err.reply ?? REPLIES.failed;
      });
    }
    // Lo hecho ya quedó: si no se puede anotar el estado, igual se responde.
    await store.setMessageStatus(messageId, status).catch((err) => {
      console.error(`No se pudo anotar el estado de un mensaje de WhatsApp (${err.message})`);
    });
    await dispatch(sending, address, reply);
  }

  /**
   * Procesa un aviso de Meta. Un mensaje que falle no detiene los demás.
   * @param {object} payload
   * @returns {Promise<void>}
   */
  async function handleWebhook(payload) {
    for (const message of extractMessages(payload)) {
      await handleMessage(message).catch((err) => {
        console.error(`No se pudo procesar un mensaje de WhatsApp (${err.message})`);
      });
    }
  }

  return {
    status,
    requestAccess,
    adminOverview,
    setAccess,
    createLinkCode,
    unlink,
    handleMessage,
    handleWebhook,
    notify,
  };
}

export const {
  status,
  requestAccess,
  adminOverview,
  setAccess,
  createLinkCode,
  unlink,
  handleWebhook,
  notify,
} = createWhatsappService();
