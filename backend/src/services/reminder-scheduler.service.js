import { dueExpiryNotice, expiryReminderPayload } from './card-expiry.js';
import { progress } from './debt-schedule.js';
import {
  hasMovementSince,
  listCardReminderUsers,
  listLiquidityReminderUsers,
  listReminderCandidates,
  saveLiquidityAlert,
} from '../repositories/reminders.repository.js';
import { updateCard } from '../repositories/cards.repository.js';
import { listDebtsDueTomorrow } from '../repositories/debts.repository.js';
import { listCommitmentsWithReminder } from '../repositories/money-profile.repository.js';
import { markReminderSent } from '../repositories/reminder-configs.repository.js';
import * as businessReminders from '../repositories/negocio-reminders.repository.js';
import { accountAlertPayload, taxDatePayload } from './negocio-accounts.logic.js';
import { notifications } from './notifications.service.js';
import { pushService } from './push.service.js';
import * as cardsService from './cards.service.js';
import { addDays, liquidityAlertDue, liquidityAlertPayload } from './liquidity.logic.js';
import { commitmentOccurrences } from './money-plan.service.js';
import { getLiquidity } from './liquidity.service.js';
import { money, notify as notifyWhatsapp } from './whatsapp.service.js';
import { todayIso } from './insights.service.js';
import { findUserById } from '../repositories/users.repository.js';
import { dateLocale, t, withRegion } from '../i18n/index.js';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** Al tocar el recordatorio diario se abre Anotar gasto (en la app y en la web), no la bandeja. */
const REMINDER_URL = '/app/anotar?tipo=gasto';

// Mensajes del recordatorio de la tarde (de 12:00 a 16:59), uno por día en rotación. Funciones con el
// texto literal en t(): se traducen al usarlas y `npm run i18n` las ve en uso.
/** @type {Array<() => [string, string]>} */
const AFTERNOON_REMINDERS = [
  () => [t('¿Ya almorzaste? 🍽️'), t('Anota el almuerzo antes de que se te olvide. Son 15 segundos.')],
  () => [t('Mitad del día 👀'), t('¿Qué has gastado hasta ahora? Anótalo y sigue tranquilo.')],
  () => [
    t('Los gastos pequeños también cuentan'),
    t('El café, el bus, la fotocopia. Anótalos ya y no adivinas en la noche.'),
  ],
];

// Mensajes del recordatorio de la noche (desde las 17:00).
/** @type {Array<() => [string, string]>} */
const NIGHT_REMINDERS = [
  () => [t('¿En qué se fue la plata hoy? 💸'), t('Anótalo en 15 segundos y mañana sabes cuánto te queda.')],
  () => [
    t('Cierra el día con las cuentas claras'),
    t('Un minuto ahora te ahorra el «¿en qué me lo gasté?» de fin de mes.'),
  ],
  () => [t('Hoy también cuenta 💜'), t('Anota lo de hoy y llega más tranquilo al próximo ingreso.')],
];

/**
 * Minutos del día de una hora: «20:45» → 1245.
 * @param {string} time «HH:MM».
 * @returns {number}
 */
const toMinutes = (time) => {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

/**
 * Mensaje del recordatorio diario (REQ-030) según su hora y el día: tarde, noche, o el de siempre en la
 * mañana. Cambia cada día para que no se vuelva paisaje; el mismo día y hora dan el mismo mensaje.
 * @param {string} time «HH:MM» del recordatorio, en la hora local del usuario.
 * @param {string} day AAAA-MM-DD local del recordatorio.
 * @returns {{ title: string, body: string, url: string }}
 */
export function dailyReminderPayload(time, day) {
  const minutes = toMinutes(time);
  if (minutes < 12 * 60) return { title: 'Rinde', body: t('¿Ya registraste tus gastos de hoy?'), url: REMINDER_URL };
  const options = minutes < 17 * 60 ? AFTERNOON_REMINDERS : NIGHT_REMINDERS;
  const [title, body] = options[Math.floor(Date.parse(`${day}T00:00:00Z`) / DAY_MS) % options.length]();
  return { title, body, url: REMINDER_URL };
}

/** Los avisos de los negocios salen desde esta hora de Colombia (FT-0058). */
const BUSINESS_TIMEZONE = 'America/Bogota';
const BUSINESS_HOUR = 8;

/** Desde cuántos días antes del pago se avisa (una vez por fecha de pago). */
const CARD_REMINDER_DAYS = 3;

/**
 * Mensaje del aviso de pago de una tarjeta.
 * @param {{ id: string, name: string, used: number, statementTotal: number|null, nextPaymentDate: string }} card
 * @returns {{ title: string, body: string, url: string }}
 */
export function cardReminderPayload(card) {
  const month = new Intl.DateTimeFormat(dateLocale(), { month: 'short', timeZone: 'UTC' })
    .format(new Date(`${card.nextPaymentDate}T00:00:00Z`))
    .replace('.', '');
  const date = `${Number(card.nextPaymentDate.slice(8))} ${month}`;
  return {
    title: t('Pago de tarjeta'),
    body: t('Tu {name} se paga el {date}. Debes {money}.', { name: card.name, date, money: money(card.statementTotal ?? card.used) }),
    url: `/app/tarjetas/${card.id}`,
  };
}

/**
 * Cuándo vence algo, dicho desde el día del aviso: "Hoy", "Mañana" o "En 3 días".
 * @param {number} daysBefore
 * @returns {string}
 */
export function whenText(daysBefore) {
  if (daysBefore === 0) return t('Hoy');
  return daysBefore === 1 ? t('Mañana') : t('En {daysBefore} días', { daysBefore });
}

/**
 * Aviso de una cuenta personal por vencer (FT-0046), con la anticipación que eligió el usuario (FT-0063).
 * Dice lo que falta de la cuota que vence, o lo pendiente a fecha fija; no el total (FT-0064).
 * @param {{ kind: 'receivable'|'payable', person: string, amount: number, dueDate?: string, daysBefore?: number, paid?: number, installments?: number|null }} debt
 * @returns {{ title: string, body: string, url: string }}
 */
export function debtReminderPayload(debt) {
  const { kind, person, daysBefore = 1 } = debt;
  const amount = progress(debt, debt.paid ?? 0).next?.amount ?? debt.amount;
  const when = whenText(daysBefore);
  return {
    title: kind === 'receivable' ? t('Te deben') : t('Tienes que pagar'),
    body:
      kind === 'receivable'
        ? t('{when} {person} te debe pagar {amount}.', { when, person, amount: money(amount) })
        : t('{when} vence lo que le debes a {person}: {amount}.', { when, person, amount: money(amount) }),
    url: '/app/cuentas',
  };
}

/**
 * Aviso de un pago fijo o una suscripción de Mi plata (FT-0067). «Pago del mes» solo si es mensual;
 * uno semanal o de una sola vez no es del mes.
 * @param {{ name: string, amount: number, kind: 'fixed'|'subscription', frequency?: string, daysBefore?: number }} commitment
 * @returns {{ title: string, body: string, url: string }}
 */
export function commitmentReminderPayload({ name, amount, kind, frequency = 'monthly', daysBefore = 1 }) {
  const vars = { when: whenText(daysBefore), name, amount: money(amount) };
  if (kind === 'subscription') {
    return { title: t('Suscripción'), body: t('{when} se cobra {name}: {amount}.', vars), url: '/app/mi-plata/pagos' };
  }
  const title = frequency === 'monthly' ? t('Pago del mes') : t('Pago fijo');
  return { title, body: t('{when} vence {name}: {amount}.', vars), url: '/app/mi-plata/pagos' };
}

/**
 * Compromisos que hoy tocan avisar (FT-0067): para cada anticipación elegida, si la fecha de hoy más
 * esos días es un cobro del compromiso (`commitmentOccurrences`), sale un aviso con esa fecha.
 * @param {Array<{ dayOfMonth: number, frequency: string, month: number|null, startDate?: string|null, secondDay?: number|null, timezone: string, daysBefore: number[] }>} commitments
 * @param {Date} now
 * @returns {Array<object>} Cada uno con `dueDate` y `daysBefore` (un número).
 */
export function dueCommitments(commitments, now) {
  const items = [];
  for (const c of commitments) {
    const today = localClock(now, c.timezone).localDate;
    for (const days of c.daysBefore) {
      const date = addDays(today, days);
      if (commitmentOccurrences(c, date, date).length > 0) {
        items.push({ ...c, dueDate: date, daysBefore: days });
      }
    }
  }
  return items;
}

/**
 * Obtiene la fecha (YYYY-MM-DD) y los minutos transcurridos del día en una zona horaria.
 * @param {Date} date
 * @param {string} timezone Zona horaria IANA.
 * @returns {{ localDate: string, minutes: number }}
 */
function localClock(date, timezone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return {
    localDate: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

/**
 * Indica si el recordatorio de un usuario debe enviarse ahora.
 * Se envía durante `windowMinutes` minutos desde la hora configurada (en la hora local del usuario),
 * para no perder el aviso si el servidor tardó en despertar o saltó un ciclo.
 *
 * @param {{ time: string, timezone: string, now: Date, windowMinutes?: number }} input
 * @returns {{ due: boolean, key: string }} `key` identifica el recordatorio del día (evita duplicados).
 */
export function checkReminderDue({ time, timezone, now, windowMinutes = 5 }) {
  const [hours, minutes] = time.split(':').map(Number);
  const target = hours * 60 + minutes;
  const local = localClock(now, timezone);
  const elapsed = (local.minutes - target + 1440) % 1440;
  // Si ya pasó la medianoche local, el recordatorio pertenece al día anterior.
  const wrapped = local.minutes < target;
  const day = wrapped
    ? localClock(new Date(now.getTime() - DAY_MS), timezone).localDate
    : local.localDate;
  return { due: elapsed < windowMinutes, key: `${day}|${time}` };
}

/**
 * Desde cuándo se mira si ya anotó algo: la hora del recordatorio anterior de ese día, o la medianoche
 * local si es el primero. Quien anotó el almuerzo no recibe el de la tarde, pero sí el de la noche.
 * @param {{ time: string, times: string[], timezone: string, now: Date }} input
 * @returns {Date}
 */
export function reminderSince({ time, times, timezone, now }) {
  const target = toMinutes(time);
  const previous = Math.max(0, ...times.map(toMinutes).filter((m) => m < target));
  const elapsed = (localClock(now, timezone).minutes - target + 1440) % 1440;
  // Las zonas horarias van en minutos enteros: el inicio del minuto local es el del minuto UTC.
  const guess = now.getTime() - (now.getTime() % MINUTE_MS) - (elapsed + target - previous) * MINUTE_MS;
  // El día del cambio de horario no dura 1440 minutos: se corrige con la hora local que de verdad da.
  const drift = ((localClock(new Date(guess), timezone).minutes - previous + 2160) % 1440) - 720;
  return new Date(guess - drift * MINUTE_MS);
}

/**
 * Algo con fecha que avisa por el motor de recordatorios (FT-0063).
 * @typedef {object} ReminderSource
 * @property {string} type Nombre en `avisos.origen_tipo` ('cuenta', 'tarjeta'…).
 * @property {() => Promise<Array<{ id: string, userId: string, timezone: string, time: string, dueDate: string, daysBefore: number, channel?: 'push'|'whatsapp'|'both' }>>} list
 *   Lo que toca avisar hoy y aún no salió; la hora la revisa el motor.
 * @property {(item: object) => { title: string, body: string, url: string }} payload Texto del aviso.
 */

/**
 * Crea el programador del recordatorio diario. Cada `intervalMs` revisa qué usuarios tienen
 * un recordatorio a la hora actual (pueden tener varios al día) y les envía la notificación,
 * una sola vez por cada hora y día.
 * Los usuarios sin dispositivo suscrito se omiten y se deja constancia en el log (REQ-029).
 *
 * @param {object} [deps]
 * @param {typeof listReminderCandidates} [deps.listCandidates]
 * @param {(userId: string, payload: object, options?: { inbox?: boolean }) => Promise<unknown>} [deps.sendToUser]
 * @param {() => Date} [deps.now]
 * @param {{ info: (message: string) => void, error: (message: string) => void }} [deps.log]
 * @param {typeof listCardReminderUsers} [deps.listCardUsers]
 * @param {typeof cardsService.list} [deps.listUserCards]
 * @param {(cardId: string, userId: string, date: string) => Promise<unknown>} [deps.markCardReminded]
 * @param {(cardId: string, userId: string, notified: number[]) => Promise<unknown>} [deps.markExpiryNotified] Avisos de vencimiento ya enviados (FT-0065).
 * @param {typeof listDebtsDueTomorrow} [deps.listDueDebts]
 * @param {ReminderSource[]} [deps.reminderSources] Qué cosas con fecha avisan por el motor (FT-0063).
 * @param {typeof markReminderSent} [deps.markReminderSent]
 * @param {typeof listLiquidityReminderUsers} [deps.listLiquidityUsers]
 * @param {typeof getLiquidity} [deps.getLiquidity]
 * @param {typeof saveLiquidityAlert} [deps.saveLiquidityAlert]
 * @param {(userId: string, text: string) => Promise<boolean>} [deps.notifyWhatsapp]
 * @param {Pick<typeof businessReminders, 'listAccountAlerts'|'listTaxDateAlerts'|'listRecorders'|'markAccountAlert'|'markTaxDateAlert'>} [deps.businessReminders]
 *   Avisos de los negocios (FT-0058).
 * @param {typeof findUserById} [deps.findUser] Para el idioma y la moneda de cada aviso.
 * @param {{ record: (userId: string, payload: object) => Promise<void> }} [deps.inbox] Bandeja (FT-0045).
 * @param {number} [deps.intervalMs] Cada cuánto revisa (por defecto 1 minuto).
 * @param {number} [deps.windowMinutes] Minutos de tolerancia tras la hora configurada.
 * @returns {{ tick: () => Promise<{ sent: number, skipped: number }>, start: () => void, stop: () => void }}
 */
export function createReminderScheduler(deps = {}) {
  const listCandidates = deps.listCandidates ?? listReminderCandidates;
  const loggedSince = deps.hasMovementSince ?? hasMovementSince;
  const sendToUser = deps.sendToUser ?? pushService.sendToUser;
  const listCardUsers = deps.listCardUsers ?? listCardReminderUsers;
  const listUserCards = deps.listUserCards ?? cardsService.list;
  const markCardReminded =
    deps.markCardReminded ??
    ((id, userId, date) => updateCard(id, userId, { reminderSentFor: date }));
  const markExpiryNotified =
    deps.markExpiryNotified ?? ((id, userId, notified) => updateCard(id, userId, { expiryNotified: notified }));
  // Para sumar tarjetas, suscripciones o el calendario al motor basta agregar su fuente aquí.
  const sources = deps.reminderSources ?? [
    { type: 'cuenta', list: deps.listDueDebts ?? listDebtsDueTomorrow, payload: debtReminderPayload },
    // Pagos fijos y suscripciones de Mi plata (FT-0067).
    {
      type: 'compromiso',
      list: async () => dueCommitments(await (deps.listCommitments ?? listCommitmentsWithReminder)(), now()),
      payload: commitmentReminderPayload,
    },
  ];
  const markSent = deps.markReminderSent ?? markReminderSent;
  const listLiquidityUsers = deps.listLiquidityUsers ?? listLiquidityReminderUsers;
  const liquidityOf = deps.getLiquidity ?? getLiquidity;
  const saveAlert = deps.saveLiquidityAlert ?? saveLiquidityAlert;
  const whatsapp = deps.notifyWhatsapp ?? notifyWhatsapp;
  const business = deps.businessReminders ?? businessReminders;
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? console;
  const intervalMs = deps.intervalMs ?? MINUTE_MS;
  const windowMinutes = deps.windowMinutes ?? 5;
  const findUser = deps.findUser ?? findUserById;
  const inbox = deps.inbox ?? notifications;

  /**
   * Corre `fn` en el idioma y la moneda guardados del usuario: los avisos no pasan por la app.
   * Si no se puede leer el usuario, va en español con pesos.
   * @template T
   * @param {string} userId
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async function asUser(userId, fn) {
    const user = await findUser(userId).catch(() => null);
    return withRegion(user ?? {}, fn);
  }

  /** @type {Map<string, number>} Recordatorios ya atendidos: "usuario|fecha|hora" → momento. */
  const handled = new Map();
  /** @type {ReturnType<typeof setInterval>|undefined} */
  let timer;
  let running = false;

  /**
   * Avisos de las tarjetas de un usuario que ya está en su hora: el plástico por vencer y el pago.
   * @param {string} userId
   * @param {string} today AAAA-MM-DD en su zona horaria.
   * @returns {Promise<number>} Avisos enviados.
   */
  async function cardNotices(userId, today) {
    let sent = 0;
    for (const card of await listUserCards(userId)) {
      // FT-0065: el plástico que vence en 60 o 30 días, una vez cada aviso.
      const notice = dueExpiryNotice(card, today);
      if (notice) {
        await sendToUser(userId, expiryReminderPayload(card, today));
        await markExpiryNotified(card.id, userId, [...new Set([...(card.expiryNotified ?? []), notice, ...(notice === 30 ? [60] : [])])]);
        sent += 1;
      }
      if (
        // Entre 1 y 3 días: si el servidor no estuvo a la hora del día 3, sale al siguiente.
        !(card.daysToPayment > 0 && card.daysToPayment <= CARD_REMINDER_DAYS) ||
        card.paidThisCycle ||
        !(card.statementTotal ?? card.used) ||
        card.reminderSentFor === card.nextPaymentDate
      ) {
        continue;
      }
      await sendToUser(userId, cardReminderPayload(card));
      await markCardReminded(card.id, userId, card.nextPaymentDate);
      sent += 1;
    }
    return sent;
  }

  /**
   * Avisa del pago de las tarjetas que vencen en 3 días o menos, una vez por fecha de pago.
   * @param {Date} moment
   * @returns {Promise<number>} Avisos enviados.
   */
  async function cardTick(moment) {
    let sent = 0;
    for (const user of await listCardUsers()) {
      try {
        const { due } = checkReminderDue({
          time: user.time,
          timezone: user.timezone,
          now: moment,
          windowMinutes,
        });
        if (!due) continue;
        const today = todayIso(moment, user.timezone);
        sent += await asUser(user.id, () => cardNotices(user.id, today));
      } catch (err) {
        log.error(`Error avisando el pago de tarjetas al usuario ${user.id}: ${err.message}`);
      }
    }
    return sent;
  }

  /**
   * Entrega un aviso por donde lo pidió el usuario. Si eligió solo WhatsApp y no se pudo (no tiene
   * el bot conectado, o falló), llega por notificación: un recordatorio de pago no se pierde. Siempre
   * queda en la bandeja: sendToUser ya lo guarda; si salió solo por WhatsApp, se guarda aquí.
   * @param {string} userId
   * @param {'push'|'whatsapp'|'both'} channel
   * @param {{ title: string, body: string, url: string }} payload
   * @returns {Promise<void>}
   */
  async function deliver(userId, channel, payload) {
    let byWhatsapp = false;
    if (channel !== 'push') {
      byWhatsapp = await whatsapp(userId, `${payload.title}: ${payload.body}`).catch((err) => {
        log.error(`No se pudo avisar por WhatsApp al usuario ${userId}: ${err.message}`);
        return false;
      });
    }
    if (channel !== 'whatsapp' || !byWhatsapp) {
      await sendToUser(userId, payload);
    } else {
      await inbox.record(userId, payload).catch((err) => {
        log.error(`No se guardó en la bandeja el aviso del usuario ${userId}: ${err.message}`);
      });
    }
  }

  /**
   * Motor de recordatorios (FT-0063): recorre cada fuente (hoy, las cuentas personales) y envía los
   * avisos que tocan a la hora elegida, una sola vez por vencimiento y anticipación.
   * @param {Date} moment
   * @returns {Promise<number>} Avisos enviados.
   */
  async function sourcesTick(moment) {
    let sent = 0;
    for (const source of sources) {
      for (const item of await source.list()) {
        try {
          const { due } = checkReminderDue({
            time: item.time,
            timezone: item.timezone,
            now: moment,
            windowMinutes,
          });
          if (!due || !(await markSent({ type: source.type, ...item }))) continue;
          await asUser(item.userId, () => deliver(item.userId, item.channel ?? 'push', source.payload(item)));
          sent += 1;
        } catch (err) {
          log.error(`Error avisando ${source.type} ${item.id} al usuario ${item.userId}: ${err.message}`);
        }
      }
    }
    return sent;
  }

  /**
   * Aviso de liquidez de un usuario que ya está en su hora, si le va a faltar plata.
   * @param {{ id: string, last: object|null }} user
   * @returns {Promise<boolean>} Si se avisó.
   */
  async function liquidityNotice(user) {
    const liquidity = await liquidityOf(user.id);
    if (!liquidity.ready) return false;
    const shortfall = liquidity.firstShortfall;
    const daysBefore = liquidityAlertDue({ today: liquidity.today, shortfall, last: user.last });
    if (daysBefore === null) return false;

    const payload = liquidityAlertPayload(liquidity);
    await saveAlert(user.id, { date: shortfall.date, daysBefore, missing: shortfall.missing });
    await sendToUser(user.id, payload);
    await whatsapp(user.id, t('{body}\nMira el detalle en Rinde.', { body: payload.body })).catch((err) => {
      log.error(`No se pudo avisar la liquidez por WhatsApp al usuario ${user.id}: ${err.message}`);
    });
    return true;
  }

  /**
   * Motor de liquidez (FT-0059): a la hora del primer recordatorio del usuario, si le va a faltar
   * plata en 7, 3 o 1 días, le avisa por la bandeja, push y WhatsApp (si tiene el bot). No repite
   * el aviso salvo que lo que falta cambie más del 10 %.
   * @param {Date} moment
   * @returns {Promise<number>} Avisos enviados.
   */
  async function liquidityTick(moment) {
    let sent = 0;
    for (const user of await listLiquidityUsers()) {
      try {
        const { due, key } = checkReminderDue({
          time: user.time,
          timezone: user.timezone,
          now: moment,
          windowMinutes,
        });
        const id = `liquidez|${user.id}|${key}`;
        if (!due || handled.has(id)) continue;
        handled.set(id, moment.getTime());
        if (await asUser(user.id, () => liquidityNotice(user))) sent += 1;
      } catch (err) {
        log.error(`Error revisando la liquidez del usuario ${user.id}: ${err.message}`);
      }
    }
    return sent;
  }

  /**
   * Avisos de los negocios (FT-0058) a sus dueños y editores, desde las 8 a. m. de Colombia:
   * cuentas que vencen mañana o que ya vencieron, y fechas de impuestos de los próximos 3 días.
   * Cada aviso queda marcado en su fila, así no se repite aunque el servidor se reinicie.
   * @param {Date} moment
   * @returns {Promise<number>} Avisos enviados.
   */
  async function businessTick(moment) {
    const clock = localClock(moment, BUSINESS_TIMEZONE);
    if (clock.minutes < BUSINESS_HOUR * 60) return 0;
    const today = clock.localDate;
    let sent = 0;
    const notify = async (businessId, payloadOf) => {
      for (const userId of await business.listRecorders(businessId)) {
        await asUser(userId, () => sendToUser(userId, payloadOf()));
        sent += 1;
      }
    };
    for (const alert of await business.listAccountAlerts(today)) {
      try {
        // Primero se marca: si el envío falla a medias, no se repite a quienes ya les llegó.
        await business.markAccountAlert(alert.id, alert.stage);
        await notify(alert.businessId, () => accountAlertPayload(alert));
      } catch (err) {
        log.error(`Error avisando la cuenta ${alert.id} del negocio ${alert.businessId}: ${err.message}`);
      }
    }
    for (const alert of await business.listTaxDateAlerts(today)) {
      try {
        await business.markTaxDateAlert(alert.id);
        await notify(alert.businessId, () => taxDatePayload(alert, today));
      } catch (err) {
        log.error(`Error avisando la fecha ${alert.id} del negocio ${alert.businessId}: ${err.message}`);
      }
    }
    return sent;
  }

  /**
   * Revisa los recordatorios pendientes ahora mismo.
   * @returns {Promise<{ sent: number, skipped: number }>}
   */
  async function tick() {
    const moment = now();
    let sent = 0;
    let skipped = 0;

    for (const [key, at] of handled) {
      if (moment.getTime() - at > 2 * DAY_MS) handled.delete(key);
    }

    for (const user of await listCandidates()) {
      // Cada hora del usuario es un recordatorio independiente: una falla no frena a las demás.
      for (const time of user.times) {
        try {
          const { due, key } = checkReminderDue({
            time,
            timezone: user.timezone,
            now: moment,
            windowMinutes,
          });
          const id = `${user.id}|${key}`;
          if (!due || handled.has(id)) continue;
          handled.set(id, moment.getTime());

          if (!user.hasSubscription) {
            skipped += 1;
            log.info(
              `Recordatorio omitido: el usuario ${user.id} no tiene notificaciones activadas`,
            );
            continue;
          }
          const since = reminderSince({ time, times: user.times, timezone: user.timezone, now: moment });
          // Si no se puede saber (la base falló), mejor avisar de más que perder el aviso del día.
          const logged = await loggedSince(user.id, since).catch((err) => {
            log.error(`No se pudo ver si el usuario ${user.id} ya anotó: ${err.message}`);
            return false;
          });
          if (logged) {
            skipped += 1;
            log.info(`Recordatorio omitido: el usuario ${user.id} ya anotó desde el anterior`);
            continue;
          }
          const day = key.split('|')[0];
          // No va a la bandeja: un "¿ya registraste?" diario la llenaría sin decir nada nuevo.
          await asUser(user.id, () => sendToUser(user.id, dailyReminderPayload(time, day), { inbox: false }));
          sent += 1;
        } catch (err) {
          log.error(`Error enviando el recordatorio al usuario ${user.id}: ${err.message}`);
        }
      }
    }
    sent += await cardTick(moment);
    sent += await sourcesTick(moment);
    sent += await liquidityTick(moment);
    sent += await businessTick(moment);
    return { sent, skipped };
  }

  return {
    tick,
    start() {
      if (timer) return;
      timer = setInterval(async () => {
        if (running) return;
        running = true;
        try {
          await tick();
        } catch (err) {
          log.error(`Error revisando los recordatorios: ${err.message}`);
        } finally {
          running = false;
        }
      }, intervalMs);
      // No impide que el proceso termine (apagado limpio y pruebas).
      timer.unref();
    },
    stop() {
      clearInterval(timer);
      timer = undefined;
    },
  };
}
