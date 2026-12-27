import { randomInt, randomUUID } from 'node:crypto';
import { withTransaction } from '../config/db.js';
import { env } from '../config/env.js';
import { AppError } from '../errors/app-error.js';
import { findUserById } from '../repositories/users.repository.js';
import { asUser, assertSameCurrency } from './users.service.js';
import { buildClaim, claimKey, findResult, keyReused, rememberResult } from '../repositories/idempotency.repository.js';
import * as repo from '../repositories/vacas.repository.js';
import { completeText } from './ai-client.service.js';
import { todayIso } from './insights.service.js';
import { sendVacaInvitationEmail } from './mail.service.js';
import { pushService } from './push.service.js';
import * as transactions from './transactions.service.js';
import { aiRegionRule, currencyDigits, dateLocale, formatMoney, t } from '../i18n/index.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Sin 0/O ni 1/I/L, para que el código se pueda dictar o copiar a mano sin confundirse. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const MAX_MEMBERS = 50;
const MAX_INVITATIONS = 30;
/** No se reenvía el correo de una invitación antes de este tiempo. */
const RESEND_MINUTES = 2;
/** Un recordatorio a los atrasados cada 12 horas como máximo. */
const REMINDER_HOURS = 12;
/** El consejo de la IA se reutiliza mientras no cambie el total y no pase este tiempo. */
const ADVICE_TTL_HOURS = 6;
const CONTRIBUTIONS_LIMIT = 50;
/** Categoría del gasto que deja cada aporte si el miembro no elige otra. */
const DEFAULT_CATEGORY = 'ahorro_inversion';
const DEFAULT_TIMEZONE = 'America/Bogota';
const DAY_MS = 24 * 60 * 60 * 1000;

const money = { format: (n) => formatMoney(n, { digits: currencyDigits() }) };

/**
 * @typedef {'cumplido'|'al_dia'|'atrasado'|'pendiente'} MemberStatus
 *   `cumplido`: ya puso su cuota. `al_dia`: va al ritmo que pide la fecha límite. `atrasado`: va
 *   por debajo. `pendiente`: le falta, pero la vaca no tiene fecha límite para medir el ritmo.
 */

/**
 * @typedef {object} Projection
 * @property {number} remaining Lo que falta para la meta.
 * @property {number} averagePerDay Ritmo de aportes desde el primero (o desde que se creó).
 * @property {string|null} estimatedDate Cuándo se completa a ese ritmo (`null` si no hay aportes o ya se completó).
 * @property {number|null} daysLeft Días hasta la fecha límite (negativo si ya pasó).
 * @property {number|null} neededPerDay Lo que hay que juntar cada día para llegar a tiempo.
 * @property {number|null} neededPerWeek Lo mismo, por semana.
 * @property {boolean|null} onTrack Si a este ritmo llega a tiempo (`null` sin fecha límite).
 */

/**
 * La vaca y quien entra o aporta llevan la misma moneda (ver `assertSameCurrency`).
 * @param {object} vaca
 * @param {object|null} user
 * @returns {void}
 */
const assertVacaCurrency = (vaca, user) =>
  assertSameCurrency(vaca, user, (currency) =>
    t('Esta vaca es en {currency} y tu moneda principal es otra: por ahora no se pueden mezclar', { currency }),
  );

/** @returns {AppError} 404: no existe o el usuario no es miembro (no se revela cuál). */
function notFound() {
  return new AppError(404, 'NOT_FOUND', t('Vaca no encontrada'));
}

/** @returns {AppError} 403 para acciones de administrador. Solo se usa con miembros. */
/** @returns {AppError} 409: las metas personales no tienen invitaciones, miembros ni recordatorios. */
function personalOnly() {
  return new AppError(
    409,
    'PERSONAL_VACA',
    t('Es una meta personal: no se puede compartir ni tiene otros miembros'),
  );
}

function adminOnly() {
  return new AppError(403, 'FORBIDDEN', t('Solo un administrador de la vaca puede hacer esto'));
}

/**
 * @param {number} value
 * @returns {number} Redondeado a centavos.
 */
function roundMoney(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Días entre dos fechas AAAA-MM-DD (`to - from`).
 * @param {string} from
 * @param {string} to
 * @returns {number}
 */
export function daysBetween(from, to) {
  const toUtc = (date) => {
    const [y, m, d] = date.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
}

/**
 * @param {string} date AAAA-MM-DD
 * @param {number} days
 * @returns {string} AAAA-MM-DD
 */
function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Fecha para leer en un mensaje, p. ej. "7 de noviembre de 2026".
 * @param {string} date AAAA-MM-DD
 * @returns {string}
 */
function longDate(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat(dateLocale(), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * Nombre que ven los demás miembros: el del perfil o, si no tiene, la parte del correo antes de
 * la @. Nunca el correo completo.
 * @param {string|null} name
 * @param {string|null} email
 * @returns {string}
 */
export function displayName(name, email) {
  return name?.trim() || email?.split('@')[0] || t('Ex miembro');
}

/**
 * Código de invitación aleatorio.
 * @param {(max: number) => number} [random] Para las pruebas.
 * @returns {string}
 */
export function generateCode(random = randomInt) {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET[random(CODE_ALPHABET.length)];
  return code;
}

/**
 * Decimales de la moneda de la vaca (0 en pesos colombianos). Sin moneda guardada, la del usuario.
 * @param {string|null|undefined} currency
 * @returns {number}
 */
function currencyDigitsOf(currency) {
  if (!currency) return currencyDigits();
  if (currency === 'COP') return 0;
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
}

/**
 * Reparte `total` (entero) entre `count` partes: el residuo va de a una unidad mínima por orden de alta.
 * @param {number} total
 * @param {number} count
 * @returns {number[]} $100.000 entre 3 → [33.334, 33.333, 33.333].
 */
function splitInteger(total, count) {
  const base = Math.floor(total / count);
  const extra = total - base * count;
  return Array.from({ length: count }, (_, i) => base + (i < extra ? 1 : 0));
}

/**
 * Llena de menor a mayor aporte hasta igualar el nivel: reparte `missing` entre quienes están por
 * debajo del nivel, sin dejar a nadie con pendiente negativo. El residuo va de a 1 por orden de alta.
 * @param {number[]} paid Lo aportado por cada uno, en centavos.
 * @param {number} missing Lo que falta, en centavos.
 * @returns {number[]} Pendiente de cada uno en centavos; suma exactamente `missing`.
 */
function fillLevel(paid, missing) {
  const pending = paid.map(() => 0);
  if (paid.length === 0 || missing <= 0) return pending;
  const order = paid.map((_, i) => i).sort((a, b) => paid[a] - paid[b] || a - b);
  let chosen = order;
  let total = 0;
  for (let k = order.length; k >= 1; k -= 1) {
    chosen = order.slice(0, k);
    total = missing + chosen.reduce((acc, i) => acc + paid[i], 0);
    if (Math.floor(total / k) >= paid[chosen[k - 1]]) break;
  }
  const levels = splitInteger(total, chosen.length);
  [...chosen].sort((a, b) => a - b).forEach((i, pos) => {
    pending[i] = levels[pos] - paid[i];
  });
  return pending;
}

/**
 * Cuota y pendiente de cada miembro, y el desfase entre lo que piden las cuotas y lo que falta.
 * Se calcula en centavos exactos y solo al final se pasa a la unidad mínima de la moneda (pesos
 * enteros en COP), redondeando HACIA ARRIBA lo que falta: el total de pendientes es
 * `ceil(faltante)`, así que sobra menos de 1 unidad en todo el grupo y «poner lo que me falta»
 * siempre completa la vaca. No se rechazan aportes con decimales en COP (pueden venir en cola de
 * versiones viejas de la app).
 *
 * Reparto igual (todos «automáticos»): lo ya reunido, también por quienes salieron, se descuenta de
 * la meta y lo que falta se reparte entre los activos descontando lo que cada uno aportó; quien ya
 * pasó su parte queda en 0 y el faltante se redistribuye entre los demás.
 * Cuotas a medida: la cuota fija se respeta y cubre `max(cuota, aportado)` de la meta; los
 * automáticos se reparten lo que quede, igual que en reparto igual. El servidor no reacomoda las
 * fijas: el desfase sale en `allocation` (`unassigned` = falta y nadie lo cubre, `overAssigned` =
 * los pendientes superan lo que falta), con S − overAssigned + unassigned = faltante.
 * @param {number} goal
 * @param {Array<{ userId: string, quota: number|null, contributed?: number }>} members En orden de alta.
 * @param {'igual'|'personalizado'} split
 * @param {{ digits?: number, exContributed?: number }} [options] `exContributed`: lo aportado por quienes ya salieron.
 * @returns {{ shares: Map<string, { quota: number, remaining: number }>, allocation: { unassigned: number, overAssigned: number } }}
 */
export function computeShares(goal, members, split, { digits = 0, exContributed = 0 } = {}) {
  const shares = new Map();
  const allocation = { unassigned: 0, overAssigned: 0 };
  if (members.length === 0) return { shares, allocation };
  const toCents = (value) => Math.round(value * 100);
  // shortcut: monedas con más de 2 decimales se tratan con centavos, cuando haya una se revisa.
  const unitC = 10 ** Math.max(2 - digits, 0);
  const paid = members.map((m) => toCents(m.contributed ?? 0));
  const fixed = members.map((m) =>
    split === 'personalizado' && m.quota !== null && m.quota !== undefined ? toCents(m.quota) : null,
  );
  const open = members.map((_, i) => i).filter((i) => fixed[i] === null);
  const goalC = toCents(goal);
  const exC = toCents(exContributed);

  const covered = members.reduce((acc, _, i) => acc + (fixed[i] === null ? 0 : Math.max(fixed[i], paid[i])), 0);
  const toShare = Math.max(goalC - exC - covered, 0);
  const missing = Math.max(toShare - open.reduce((acc, i) => acc + paid[i], 0), 0);
  // Con la meta ya reunida nadie debe nada, ni siquiera quien tenga una cuota fija sin cubrir.
  const done = goalC - exC - paid.reduce((a, b) => a + b, 0) <= 0;
  const pendingC = members.map((_, i) => (fixed[i] === null || done ? 0 : Math.max(fixed[i] - paid[i], 0)));
  fillLevel(open.map((i) => paid[i]), missing).forEach((p, j) => {
    pendingC[open[j]] = p;
  });

  // A la unidad de la moneda: el piso de cada uno y las unidades que sobran, a quien más le quedó.
  const units = pendingC.map((p) => Math.floor(p / unitC));
  const extra = Math.ceil(pendingC.reduce((a, b) => a + b, 0) / unitC) - units.reduce((a, b) => a + b, 0);
  members
    .map((_, i) => i)
    .sort((a, b) => (pendingC[b] % unitC) - (pendingC[a] % unitC) || a - b)
    .slice(0, extra)
    .forEach((i) => {
      units[i] += 1;
    });

  const quotaC = members.map((_, i) => (fixed[i] === null ? paid[i] + units[i] * unitC : fixed[i]));
  members.forEach((m, i) =>
    shares.set(m.userId, { quota: quotaC[i] / 100, remaining: (units[i] * unitC) / 100 }),
  );

  const faltante = Math.ceil(Math.max(goalC - exC - paid.reduce((a, b) => a + b, 0), 0) / unitC);
  const pending = units.reduce((a, b) => a + b, 0);
  allocation.overAssigned = (Math.max(pending - faltante, 0) * unitC) / 100;
  allocation.unassigned = (Math.max(faltante - pending, 0) * unitC) / 100;
  return { shares, allocation };
}

/**
 * Cuota de cada miembro (ver `computeShares`).
 * @param {number} goal
 * @param {Array<{ userId: string, quota: number|null }>} members
 * @param {'igual'|'personalizado'} split
 * @param {number} [digits] Decimales de la moneda.
 * @returns {Map<string, number>}
 */
export function computeQuotas(goal, members, split, digits = 0) {
  const { shares } = computeShares(goal, members, split, { digits });
  return new Map([...shares].map(([userId, share]) => [userId, share.quota]));
}

/**
 * Parte del plazo que ya pasó (0 a 1), o `null` si la vaca no tiene fecha límite.
 * @param {string} createdDate
 * @param {string|null} deadline
 * @param {string} today
 * @returns {number|null}
 */
export function elapsedFraction(createdDate, deadline, today) {
  if (!deadline) return null;
  const total = daysBetween(createdDate, deadline);
  if (total <= 0) return 1;
  return Math.min(Math.max(daysBetween(createdDate, today) / total, 0), 1);
}

/**
 * Estado de un miembro según su cuota, lo que lleva y el plazo transcurrido. Se le da un 10 % de
 * margen para no marcar atrasado a quien aportó hace poco y va casi al día.
 * @param {{ quota: number, contributed: number, fraction: number|null, remaining?: number }} data
 * @returns {MemberStatus}
 */
export function memberStatus({ quota, contributed, fraction, remaining }) {
  // Sin nada por poner (aunque la cuota tenga centavos que la unidad de la moneda no cobra) está cumplido.
  if (remaining === 0 || contributed >= quota) return 'cumplido';
  if (fraction === null) return 'pendiente';
  return contributed + 0.005 >= quota * fraction * 0.9 ? 'al_dia' : 'atrasado';
}

/**
 * Proyección del grupo: ritmo actual, fecha estimada y lo que hace falta para llegar a tiempo.
 * @param {{ goal: number, total: number, createdDate: string, firstContributionDate: string|null, deadline: string|null, today: string }} data
 * @returns {Projection}
 */
export function buildProjection({
  goal,
  total,
  createdDate,
  firstContributionDate,
  deadline,
  today,
}) {
  const remaining = roundMoney(Math.max(goal - total, 0));
  const start =
    firstContributionDate && firstContributionDate < createdDate
      ? firstContributionDate
      : createdDate;
  const days = Math.max(daysBetween(start, today) + 1, 1);
  // En pesos enteros: son cifras para leer, no para cuadrar centavos.
  const averagePerDay = Math.round(total / days);

  let estimatedDate = null;
  if (remaining > 0 && total > 0) {
    estimatedDate = addDays(today, Math.ceil((remaining * days) / total));
  }

  const daysLeft = deadline ? daysBetween(today, deadline) : null;
  const neededPerDay =
    deadline && remaining > 0 && daysLeft > 0 ? Math.ceil(remaining / daysLeft) : null;

  let onTrack = null;
  if (deadline) {
    onTrack = remaining === 0 || (estimatedDate !== null && estimatedDate <= deadline);
  }

  return {
    remaining,
    averagePerDay,
    estimatedDate,
    daysLeft,
    neededPerDay,
    neededPerWeek: neededPerDay === null ? null : Math.ceil((remaining * 7) / daysLeft),
    onTrack,
  };
}

/**
 * @param {number} total
 * @param {number} goal
 * @param {string|null} deadline
 * @param {string} today
 * @returns {'completada'|'vencida'|'activa'}
 */
export function vacaStatus(total, goal, deadline, today) {
  if (total >= goal) return 'completada';
  if (deadline && today > deadline) return 'vencida';
  return 'activa';
}

/**
 * Datos agregados del grupo para el consejo: sin nombres, correos ni aportes individuales.
 * @typedef {object} AdviceStats
 * @property {number} goal Meta del grupo.
 * @property {number} total Lo reunido.
 * @property {number} percentage Avance, de 0 a 100 o más.
 * @property {number} membersCount Cantidad de miembros.
 * @property {number} behindCount Miembros atrasados.
 * @property {number} doneCount Miembros que ya pusieron su cuota.
 * @property {Projection} projection Ritmo y fechas.
 * @property {'completada'|'vencida'|'activa'} status Estado de la vaca.
 * @property {boolean} [personal] Meta personal: se le habla a una persona y no se sugiere invitar.
 */

/**
 * Consejo armado con reglas, para cuando la IA no está disponible. Mismos datos que el de la IA.
 * @param {AdviceStats} stats
 * @returns {string}
 */
export function ruleAdvice({ total, status, behindCount, membersCount, projection, personal }) {
  const solo = membersCount === 1;
  if (personal && status === 'completada') {
    return t('¡Meta cumplida! Ya tienes la plata. Si quieres seguir ahorrando, sube la meta o crea una nueva.');
  }
  if (personal && status === 'vencida') {
    return t('Pasó la fecha límite y te faltan {remaining}. Ponle una fecha nueva que puedas cumplir.', { remaining: money.format(projection.remaining) });
  }
  if (personal && total === 0) {
    return t('Todavía no has apartado nada. Si guardas algo esta semana, arrancas con buen ritmo.');
  }
  if (status === 'completada') {
    return t('¡Meta cumplida! Ya pueden usar la plata de la vaca. Si quieren seguir ahorrando, suban la meta o creen una nueva.');
  }
  if (status === 'vencida') {
    return t('Pasó la fecha límite y faltan {remaining}. Acuerden una fecha nueva y cuánto pondrá cada uno.', { remaining: money.format(projection.remaining) });
  }
  if (total === 0 && membersCount === 1) {
    return t('Todavía no hay aportes. Si pones tu parte esta semana, arrancas con buen ritmo; invita a más personas para repartir la meta.');
  }
  if (total === 0) {
    return t('Nadie ha aportado todavía. Si cada uno de los {membersCount} pone su parte esta semana, arrancan con buen ritmo.', { membersCount });
  }
  if (projection.onTrack === false && projection.neededPerWeek !== null) {
    const needed = money.format(projection.neededPerWeek);
    return solo
      ? t('A este ritmo no llegas a tiempo. Necesitas guardar unos {needed} por semana para cumplir.', { needed })
      : t('A este ritmo no llegan a tiempo. Necesitan juntar unos {needed} por semana entre todos para cumplir.', { needed });
  }
  if (behindCount > 0 && solo) {
    return t('Vas bien, pero tu cuota va por detrás del plan. Ponerte al día esta semana te ahorra el afán del final.');
  }
  if (behindCount > 0) {
    return t('Van bien, pero {v1}. Un recordatorio amable ayuda a no quedarse cortos al final.', { v1: behindCount === 1 ? 'hay 1 miembro atrasado' : `hay ${behindCount} miembros atrasados` });
  }
  if (projection.estimatedDate) {
    const date = longDate(projection.estimatedDate);
    return solo
      ? t('Vas al día: a este ritmo completas la meta hacia el {date}. Sigue así.', { date })
      : t('Van al día: a este ritmo completan la meta hacia el {date}. Sigan así.', { date });
  }
  return solo
    ? t('Vas bien. Registra cada aporte apenas lo hagas para ver el avance.')
    : t('Van bien. Registren cada aporte apenas lo hagan para que todos vean el avance.');
}

/**
 * Prompt del consejo para la IA. Solo lleva cifras agregadas del grupo. Con un solo miembro le
 * pide hablarle a esa persona, no al grupo.
 * @param {AdviceStats} stats
 * @returns {string}
 */
export function advicePrompt({
  goal,
  total,
  percentage,
  membersCount,
  behindCount,
  doneCount,
  projection,
  status,
  personal,
}) {
  return [
    t('Meta: {goal}. Reunido: {total} ({percentage} %). Estado: {status}.', { goal: money.format(goal), total: money.format(total), percentage, status }),
    t('Miembros: {membersCount}. Ya cumplieron su cuota: {doneCount}. Atrasados: {behindCount}.', { membersCount, doneCount, behindCount }),
    t('Ritmo: {averagePerDay} por día.', { averagePerDay: money.format(projection.averagePerDay) }),
    projection.daysLeft === null
      ? t('Sin fecha límite.')
      : t('Días para la fecha límite: {daysLeft}. Hace falta {v2}.', { daysLeft: projection.daysLeft, v2: projection.neededPerWeek === null ? 'nada más' : `${money.format(projection.neededPerWeek)} por semana` }),
    projection.estimatedDate
      ? t('Fecha estimada a este ritmo: {estimatedDate}.', { estimatedDate: longDate(projection.estimatedDate) })
      : '',
    personal
      ? t('Es una meta de ahorro personal, no una vaca en grupo: háblale en singular (tú) y no sugieras invitar a nadie.')
      : membersCount === 1
        ? t('Solo hay un miembro: háblale a esa persona en singular (tú), no al grupo, y sugiérele invitar a más gente.')
        : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const ADVICE_SYSTEM =
  'Eres el asistente de ahorro de Rinde, una app colombiana. Un grupo de personas (familia o amigos) ' +
  'junta plata para una meta común ("hacer una vaca"). Con los datos del grupo, da UN consejo práctico y ' +
  'amable en español de Colombia, de máximo 2 frases y 280 caracteres, sin saludos, sin emojis y sin ' +
  'inventar datos. Usa pesos colombianos con el formato de los datos.';

/**
 * Arma el detalle de una vaca para un miembro: cuotas, estado de cada uno, proyección y aportes.
 * Función pura: la usan el servicio y las pruebas.
 * @param {object} data
 * @param {import('../repositories/vacas.repository.js').VacaRecord & { role: string }} data.vaca
 * @param {import('../repositories/vacas.repository.js').MemberRecord[]} data.members
 * @param {import('../repositories/vacas.repository.js').ContributionRecord[]} data.contributions
 * @param {string} data.userId Quien consulta.
 * @param {string} data.today
 * @returns {object}
 */
export function buildDetail({ vaca, members, contributions, userId, today }) {
  const sum = members.reduce((acc, m) => acc + m.contributed, 0);
  const { shares, allocation } = computeShares(vaca.goal, members, vaca.split, {
    digits: currencyDigitsOf(vaca.currency),
    exContributed: Math.max(vaca.total - sum, 0),
  });
  const fraction = elapsedFraction(vaca.createdDate, vaca.deadline, today);
  // Un avance que redondea a 100 con algo por faltar no se muestra como completo.
  const percent = (part, whole) => {
    const value = Math.round((part / whole) * 1000) / 10;
    return part < whole ? Math.min(value, 99.9) : value;
  };
  const memberViews = members.map((m) => {
    const { quota, remaining } = shares.get(m.userId);
    return {
      userId: m.userId,
      name: displayName(m.name, m.email),
      isMe: m.userId === userId,
      role: m.role,
      quota,
      customQuota: m.quota,
      contributed: m.contributed,
      remaining,
      percentage: quota > 0 ? percent(m.contributed, quota) : 100,
      status: memberStatus({ quota, contributed: m.contributed, fraction, remaining }),
      joinedAt: m.joinedAt,
    };
  });
  const me = memberViews.find((m) => m.isMe);
  const projection = buildProjection({ ...vaca, today });
  const status = vacaStatus(vaca.total, vaca.goal, vaca.deadline, today);

  return {
    id: vaca.id,
    name: vaca.name,
    description: vaca.description,
    currency: vaca.currency ?? null,
    goal: vaca.goal,
    deadline: vaca.deadline,
    split: vaca.split,
    // Una meta personal no expone el código: no hay a quién invitar.
    code: vaca.personal ? null : vaca.code,
    personal: Boolean(vaca.personal),
    role: vaca.role,
    total: vaca.total,
    percentage: percent(vaca.total, vaca.goal),
    allocation,
    status,
    membersCount: members.length,
    myQuota: me?.quota ?? 0,
    myContributed: me?.contributed ?? 0,
    myRemaining: me?.remaining ?? 0,
    myStatus: me?.status ?? 'pendiente',
    projection,
    members: memberViews,
    contributions: contributions.map((c) => ({
      id: c.id,
      userId: c.userId,
      name: displayName(c.name, c.email),
      isMe: c.userId === userId,
      amount: c.amount,
      note: c.note,
      date: c.date,
      createdAt: c.createdAt,
    })),
    createdAt: vaca.createdAt,
    updatedAt: vaca.updatedAt,
  };
}

/**
 * Resumen de una vaca para la lista (sin miembros ni aportes).
 * @param {object} detail Lo que devuelve `buildDetail`.
 * @returns {object}
 */
function toSummary(detail) {
  const summary = { ...detail };
  delete summary.members;
  delete summary.contributions;
  return summary;
}

/**
 * @param {string} userId
 * @returns {Promise<string>} Hoy en la zona horaria del usuario.
 */
export async function todayFor(userId) {
  const user = await findUserById(userId);
  try {
    return todayIso(new Date(), user?.timezone ?? DEFAULT_TIMEZONE);
  } catch {
    return todayIso(new Date(), DEFAULT_TIMEZONE);
  }
}

/**
 * Vaca de la que el usuario es miembro, o 404.
 * @param {string} userId
 * @param {string} id
 * @returns {Promise<import('../repositories/vacas.repository.js').VacaRecord & { role: string }>}
 */
async function requireMember(userId, id) {
  if (!UUID_RE.test(id)) throw notFound();
  const vaca = await repo.findVacaForMember(id, userId);
  if (!vaca) throw notFound();
  return vaca;
}

/**
 * Como `requireMember`, pero además exige ser administrador.
 * @param {string} userId
 * @param {string} id
 * @returns {Promise<import('../repositories/vacas.repository.js').VacaRecord & { role: string }>}
 */
async function requireAdmin(userId, id) {
  const vaca = await requireMember(userId, id);
  if (vaca.role !== 'admin') throw adminOnly();
  return vaca;
}

/**
 * Detalle completo de una vaca ya cargada.
 * @param {string} userId
 * @param {import('../repositories/vacas.repository.js').VacaRecord & { role: string }} vaca
 * @param {string} [today]
 * @returns {Promise<object>}
 */
async function loadDetail(userId, vaca, today) {
  const [members, contributions, day] = await Promise.all([
    repo.listMembers(vaca.id),
    repo.listContributions(vaca.id, CONTRIBUTIONS_LIMIT),
    today ?? todayFor(userId),
  ]);
  const detail = buildDetail({ vaca, members, contributions, userId, today: day });
  if (vaca.role === 'admin') detail.invitations = await repo.listInvitations(vaca.id);
  return detail;
}

/**
 * Envía un push a varios miembros sin esperar ni fallar: las notificaciones son un extra.
 * @param {string[]} userIds
 * @param {() => { title: string, body: string, url: string }} payloadOf Arma el aviso en el idioma de cada miembro.
 * @returns {void}
 */
function notify(userIds, payloadOf) {
  for (const id of userIds) {
    asUser(id, () => pushService.sendToUser(id, payloadOf()))
      .catch((err) => console.error('No se pudo enviar el push de la vaca', err));
  }
}

/**
 * Vacas del usuario, con su avance y lo que le toca a él.
 * @param {string} userId
 * @param {boolean} [personal] `true`: solo metas personales; `false`: solo en grupo; sin dato: todas.
 * @returns {Promise<object[]>}
 */
export async function list(userId, personal) {
  const [vacas, today] = await Promise.all([
    repo.listVacasForUser(userId, personal),
    todayFor(userId),
  ]);
  return Promise.all(
    vacas.map(async (vaca) => {
      const members = await repo.listMembers(vaca.id);
      return toSummary(buildDetail({ vaca, members, contributions: [], userId, today }));
    }),
  );
}

/**
 * Crea una vaca con el usuario como administrador. Con `personal` es una meta solo suya.
 *
 * Con `Idempotency-Key`, repetirla (doble toque, respuesta perdida) no crea otra: responde la que
 * creó la primera, con `replayed: true`.
 * @param {string} userId
 * @param {{ name: string, description: string|null, goal: number, deadline: string|null, split: 'igual'|'personalizado', personal?: boolean }} data
 * @param {string|null} [idempotencyKey]
 * @returns {Promise<object>} El detalle de la vaca.
 * @throws {AppError} 409 `IDEMPOTENCY_KEY_REUSED` si la llave ya se usó con otros datos; 404 si la
 *   vaca que creó esa llave ya se borró.
 */
export async function create(userId, data, idempotencyKey = null) {
  const today = await todayFor(userId);
  const claim = buildClaim('vacas.create', idempotencyKey, data);
  const apply = async (client) => {
    const outcome = claim ? await claimKey(client, userId, claim) : 'applied';
    if (outcome === 'reused') throw keyReused();
    if (outcome === 'replayed') return { id: await findResult(client, userId, claim), replayed: true };
    // Después de la llave: el reintento de una vaca ya creada no falla porque su fecha pasó (B04-9).
    if (data.deadline && data.deadline < today) {
      throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [
        { field: 'deadline', problem: t('No puede ser una fecha pasada') },
      ]);
    }
    const id = await repo.insertVaca({ ...data, code: generateCode(), creatorId: userId }, client);
    if (claim) await rememberResult(client, userId, claim, id);
    return { id, replayed: false };
  };
  // El código es único: si choca con otro (muy raro), se intenta con uno nuevo.
  for (let attempt = 0; ; attempt += 1) {
    try {
      const { id, replayed } = await withTransaction(apply);
      const vaca = await repo.findVacaForMember(id, userId);
      if (!vaca) throw notFound(); // la primera ya se borró: no se revive
      return { ...(await loadDetail(userId, vaca, today)), replayed };
    } catch (err) {
      if (err.code !== '23505' || attempt >= 4) throw err;
    }
  }
}

/**
 * Detalle de una vaca para uno de sus miembros.
 * @param {string} userId
 * @param {string} id
 * @returns {Promise<object>}
 */
export async function get(userId, id) {
  return loadDetail(userId, await requireMember(userId, id));
}

/**
 * Cambia los datos de una vaca (solo administradores).
 * @param {string} userId
 * @param {string} id
 * @param {object} changes Ya validados.
 * @returns {Promise<object>}
 */
export async function update(userId, id, changes) {
  const vaca = await requireAdmin(userId, id);
  // Una meta personal no reparte entre miembros: el reparto no se cambia.
  if (vaca.personal)
    changes = Object.fromEntries(Object.entries(changes).filter(([k]) => k !== 'split'));
  const today = await todayFor(userId);
  if (changes.deadline && changes.deadline < today && changes.deadline !== vaca.deadline) {
    throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [
      { field: 'deadline', problem: t('No puede ser una fecha pasada') },
    ]);
  }
  await repo.updateVaca(id, changes);
  return loadDetail(userId, await repo.findVacaForMember(id, userId), today);
}

/**
 * Elimina una vaca (solo administradores). Los gastos de los aportes siguen en los movimientos
 * de cada miembro. Si otros ya aportaron, no se borra: se perdería el registro de lo que puso cada
 * uno (decisión del 8-dic-2026); el administrador puede salirse o pedirles que borren sus aportes.
 * @param {string} userId
 * @param {string} id
 * @returns {Promise<void>}
 * @throws {AppError} 409 `HAS_CONTRIBUTIONS`.
 */
export async function remove(userId, id) {
  await requireAdmin(userId, id);
  // Con la vaca bloqueada, un aporte que entra a la vez espera (su llave foránea pide la fila) y
  // falla al ver la vaca borrada, o termina antes y este borrado lo ve.
  await withTransaction(async (client) => {
    await client.query('SELECT 1 FROM vacas WHERE id = $1 FOR UPDATE', [id]);
    if (await repo.hasContributionsFromOthers(id, userId, client)) {
      throw new AppError(409, 'HAS_CONTRIBUTIONS', t('Otros miembros ya aportaron: la vaca no se puede borrar sin perder su historial'));
    }
    await repo.deleteVaca(id, client);
  });
}

/**
 * Lo que ve quien abre un enlace de invitación, antes de unirse.
 * @param {string} userId
 * @param {string} code Ya validado.
 * @returns {Promise<object>}
 */
export async function preview(userId, code) {
  const vaca = await repo.findVacaByCode(code);
  if (!vaca || vaca.personal) {
    throw new AppError(404, 'NOT_FOUND', t('El código de invitación no existe o ya cambió'));
  }
  const member = await repo.findVacaForMember(vaca.id, userId);
  return {
    id: vaca.id,
    name: vaca.name,
    description: vaca.description,
    currency: vaca.currency ?? null,
    goal: vaca.goal,
    total: vaca.total,
    deadline: vaca.deadline,
    membersCount: vaca.membersCount,
    createdBy: vaca.creatorId ? displayName(vaca.creatorName, vaca.creatorEmail) : null,
    isMember: Boolean(member),
  };
}

/**
 * Une al usuario a la vaca del código. Si ya era miembro, solo devuelve el detalle.
 * @param {string} userId
 * @param {string} code Ya validado.
 * @returns {Promise<{ joined: boolean, vaca: object }>}
 */
export async function join(userId, code) {
  const vaca = await repo.findVacaByCode(code);
  if (!vaca || vaca.personal) {
    throw new AppError(404, 'NOT_FOUND', t('El código de invitación no existe o ya cambió'));
  }
  let joined = false;
  if (!(await repo.findVacaForMember(vaca.id, userId))) {
    assertVacaCurrency(vaca, await findUserById(userId));
    if (vaca.membersCount >= MAX_MEMBERS) {
      throw new AppError(409, 'VACA_FULL', t('La vaca ya tiene {MAX_MEMBERS} miembros', { MAX_MEMBERS }));
    }
    joined = await repo.addMember(vaca.id, userId);
    const user = await findUserById(userId);
    if (user) await repo.deleteInvitation(vaca.id, user.email);
    if (joined) {
      const others = (await repo.listMembers(vaca.id)).filter((m) => m.userId !== userId);
      notify(
        others.map((m) => m.userId),
        () => ({
          title: vaca.name,
          body: t('{displayName} se unió a la vaca.', { displayName: displayName(user?.name, user?.email) }),
          url: `/app/vacas/${vaca.id}`,
        }),
      );
    }
  }
  return { joined, vaca: await loadDetail(userId, await repo.findVacaForMember(vaca.id, userId)) };
}

/**
 * Cambia el código de invitación (solo administradores): el enlace anterior deja de servir.
 * @param {string} userId
 * @param {string} id
 * @returns {Promise<{ code: string }>}
 */
export async function regenerateCode(userId, id) {
  if ((await requireAdmin(userId, id)).personal) throw personalOnly();
  for (let attempt = 0; ; attempt += 1) {
    const code = generateCode();
    try {
      await repo.updateCode(id, code);
      return { code };
    } catch (err) {
      if (err.code !== '23505' || attempt >= 4) throw err;
    }
  }
}

/**
 * Invita por correo a una vaca (cualquier miembro). El correo trae el enlace con el código.
 * Si se invitó a ese correo hace menos de 2 minutos, no se vuelve a enviar.
 * @param {string} userId
 * @param {string} id
 * @param {string} email Ya validado, en minúsculas.
 * @param {typeof sendVacaInvitationEmail} [mailer] Las pruebas pasan uno falso.
 * @returns {Promise<{ email: string, sentAt: Date, sent: boolean }>}
 */
export async function invite(userId, id, email, mailer = sendVacaInvitationEmail) {
  const vaca = await requireMember(userId, id);
  if (vaca.personal) throw personalOnly();
  const members = await repo.listMembers(id);
  if (members.some((m) => m.email.toLowerCase() === email)) {
    throw new AppError(409, 'ALREADY_MEMBER', t('Esa persona ya está en la vaca'));
  }
  if ((await repo.countInvitations(id)) >= MAX_INVITATIONS) {
    throw new AppError(
      409,
      'TOO_MANY_INVITATIONS',
      t('Hay demasiadas invitaciones pendientes. Cancela alguna primero.'),
    );
  }
  const invitation = await repo.upsertInvitation({ vacaId: id, email, invitedBy: userId });
  const recent =
    invitation.previousSentAt &&
    Date.now() - invitation.previousSentAt.getTime() < RESEND_MINUTES * 60_000;
  if (!recent) {
    const inviter = members.find((m) => m.userId === userId);
    await mailer({
      to: email,
      inviter: displayName(inviter?.name, inviter?.email),
      vacaName: vaca.name,
      goal: money.format(vaca.goal),
      link: `${env.appUrl}/app/vacas/unirse/${vaca.code}`,
    }).catch((err) => {
      console.error('No se pudo enviar la invitación a la vaca', err);
      throw new AppError(
        503,
        'EMAIL_UNAVAILABLE',
        t('No pudimos enviar el correo. Comparte el enlace mientras tanto.'),
      );
    });
  }
  return { email: invitation.email, sentAt: invitation.sentAt, sent: !recent };
}

/**
 * Cancela una invitación por correo (solo administradores).
 * @param {string} userId
 * @param {string} id
 * @param {string} email
 * @returns {Promise<void>}
 */
export async function cancelInvitation(userId, id, email) {
  await requireAdmin(userId, id);
  if (!(await repo.deleteInvitation(id, email))) {
    throw new AppError(404, 'NOT_FOUND', t('Invitación no encontrada'));
  }
}

/**
 * Cambia el rol o la cuota de un miembro (solo administradores). La vaca nunca se queda sin
 * administrador, y la cuota solo aplica con reparto personalizado.
 * @param {string} userId
 * @param {string} id
 * @param {string} memberId
 * @param {{ role?: 'admin'|'miembro', quota?: number|null }} changes
 * @returns {Promise<object>} El detalle actualizado.
 */
export async function updateMember(userId, id, memberId, changes) {
  const vaca = await requireAdmin(userId, id);
  if (vaca.personal) throw personalOnly();
  if (!UUID_RE.test(memberId)) throw new AppError(404, 'NOT_FOUND', t('Miembro no encontrado'));
  const members = await repo.listMembers(id);
  const target = members.find((m) => m.userId === memberId);
  if (!target) throw new AppError(404, 'NOT_FOUND', t('Miembro no encontrado'));

  if (changes.role === 'miembro' && target.role === 'admin') {
    if (members.filter((m) => m.role === 'admin').length === 1) {
      throw new AppError(409, 'LAST_ADMIN', t('La vaca necesita al menos un administrador'));
    }
  }
  if ('quota' in changes && changes.quota !== null && vaca.split !== 'personalizado') {
    throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [
      { field: 'quota', problem: t('Cambia el reparto a personalizado para poner cuotas') },
    ]);
  }
  await repo.updateMember(id, memberId, changes);
  return loadDetail(userId, await repo.findVacaForMember(id, userId));
}

/**
 * Saca a un miembro (un administrador) o deja la vaca (el propio miembro). Si no queda nadie, la
 * vaca se elimina; si se fue el único administrador, pasa a serlo el miembro más antiguo.
 * @param {string} userId
 * @param {string} id
 * @param {string} memberId
 * @returns {Promise<void>}
 */
export async function removeMember(userId, id, memberId) {
  await requireMember(userId, id);
  // Con la vaca bloqueada (mismo orden que `remove` y `contribute`), un aporte que entra a la vez
  // espera o termina antes de que se decida si la vaca queda vacía y se borra.
  await withTransaction(async (client) => {
    await client.query('SELECT 1 FROM vacas WHERE id = $1 FOR UPDATE', [id]);
    const vaca = await requireMember(userId, id); // ya con el candado: lo que cambió mientras esperaba
    // Salir de una meta personal la dejaría sin dueño: para eso se elimina.
    if (vaca.personal) throw personalOnly();
    if (memberId !== userId && vaca.role !== 'admin') throw adminOnly();
    if (!UUID_RE.test(memberId) || !(await repo.removeMember(id, memberId, client))) {
      throw new AppError(404, 'NOT_FOUND', t('Miembro no encontrado'));
    }
    if ((await repo.listMembers(id, client)).length === 0) {
      // Borrar la vaca se llevaría en cascada los aportes de quienes ya salieron (F-05, igual que `remove`).
      if (await repo.hasContributionsFromOthers(id, memberId, client)) {
        throw new AppError(409, 'HAS_CONTRIBUTIONS', t('Otros miembros ya aportaron: la vaca no se puede borrar sin perder su historial'));
      }
      await repo.deleteVaca(id, client);
      return;
    }
    await repo.ensureAdmin(id, client);
  });
}

/**
 * Registra un aporte del usuario. También queda como un gasto en sus movimientos (categoría
 * Ahorro/Inversión si no elige otra). Reenviar el mismo `localId` (aporte hecho sin conexión cuya
 * respuesta se perdió) no duplica ni el aporte ni el gasto; con otro monto, fecha o nota es un
 * conflicto.
 * @param {string} userId
 * @param {string} id
 * @param {{ amount: number, date: string, note: string|null, category: string|null, localId: string|null }} input
 * @returns {Promise<{ contribution: object, transaction: object|null, vaca: object }>}
 * @throws {AppError} 409 `IDEMPOTENCY_KEY_REUSED` si el `localId` ya es de un aporte con otros datos.
 */
export async function contribute(userId, id, input) {
  const vaca = await requireMember(userId, id);
  assertVacaCurrency(vaca, await findUserById(userId));
  const today = await todayFor(userId);
  if (input.date > today) {
    throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [
      { field: 'date', problem: t('No puede ser una fecha futura') },
    ]);
  }
  const localId = input.localId ?? randomUUID();

  const existing = await repo.findContributionByLocalId(userId, localId);
  if (existing) {
    // Misma identidad con otro contenido no es un reintento: no se devuelve el aporte viejo como si fuera este (V07).
    if (existing.amount !== input.amount || existing.date !== input.date || (existing.note ?? null) !== (input.note ?? null)) {
      throw keyReused();
    }
    const transaction = existing.transactionId
      ? await transactions.get(userId, existing.transactionId).catch(() => null)
      : null;
    return { contribution: existing, transaction, vaca: await loadDetail(userId, vaca, today) };
  }

  // El gasto (idempotente por localId) y el aporte que lo enlaza, en una sola transacción SQL: o
  // quedan los dos o ninguno (RIN-008). Si falla, el reintento con el mismo localId los crea.
  // Validar y decidir la categoría va antes de abrir la transacción: no se espera con ella abierta.
  const expense = await transactions.prepare(userId, {
    amount: input.amount,
    description: (vaca.personal ? `Aporte a la meta "${vaca.name}"` : `Aporte a la vaca "${vaca.name}"`).slice(0, 200),
    type: 'gasto',
    date: input.date,
    category: input.category ?? DEFAULT_CATEGORY,
    localId: `vaca-${localId}`,
  });
  const transactionId = await withTransaction(async (client) => {
    const created = await transactions.insertPrepared(expense, client);
    await repo.insertContribution(
      { vacaId: id, userId, amount: input.amount, note: input.note, date: input.date, transactionId: created.id, localId },
      client,
    );
    return created.id;
  });
  // Ya con el aporte guardado: así el movimiento sale con su vínculo (`link`).
  const transaction = await transactions.get(userId, transactionId).catch(() => null);

  const contribution = await repo.findContributionByLocalId(userId, localId);
  const updated = await repo.findVacaForMember(id, userId);
  const detail = await loadDetail(userId, updated, today);

  const others = detail.members.filter((m) => !m.isMe).map((m) => m.userId);
  const me = detail.members.find((m) => m.isMe);
  // Una meta personal se abre en Metas (la app y la web tienen /app/metas/:id).
  const url = vaca.personal ? `/app/metas/${id}` : `/app/vacas/${id}`;
  // Sin montos (política PUB-13 §9): lo aportado y lo que llevan se ve en la vaca.
  if (vaca.total < vaca.goal && updated.total >= vaca.goal) {
    notify(
      detail.members.map((m) => m.userId),
      () => ({ title: vaca.name, body: t('¡Meta cumplida! Juntaron todo lo de la meta.'), url }),
    );
  } else {
    notify(others, () => ({
      title: vaca.name,
      body: t('{name} hizo un aporte.', { name: me?.name ?? t('Alguien') }),
      url,
    }));
  }

  return {
    contribution: { ...contribution, name: me?.name ?? null, isMe: true },
    transaction,
    vaca: detail,
  };
}

/**
 * Borra un aporte propio y el gasto que dejó en los movimientos. Nadie puede borrar el aporte
 * de otro: tocaría sus finanzas personales.
 * @param {string} userId
 * @param {string} id
 * @param {string} contributionId
 * @returns {Promise<{ transactionId: string|null }>}
 */
export async function removeContribution(userId, id, contributionId) {
  await requireMember(userId, id);
  const contribution = UUID_RE.test(contributionId)
    ? await repo.findContribution(contributionId, id)
    : null;
  if (!contribution) throw new AppError(404, 'NOT_FOUND', t('Aporte no encontrado'));
  if (contribution.userId !== userId) {
    throw new AppError(403, 'FORBIDDEN', t('Solo quien hizo el aporte puede borrarlo'));
  }
  // El aporte y su gasto se borran juntos (RIN-008).
  await withTransaction(async (client) => {
    await repo.softDeleteContribution(contributionId, client);
    if (!contribution.transactionId) return;
    // Un gasto que ya no está (aportes viejos, antes de RIN-009) no impide borrar el aporte.
    await transactions
      .remove(userId, contribution.transactionId, { client, fromOrigin: true })
      .catch((err) => {
        if (err.statusCode !== 404) throw err;
      });
  });
  if (contribution.transactionId) await transactions.removeAttachments(userId, contribution.transactionId);
  return { transactionId: contribution.transactionId };
}

/**
 * Consejo para el grupo. Lo genera la IA con datos agregados (sin nombres ni correos) y se guarda
 * mientras no cambie el total; si la IA no está disponible, se arma con reglas.
 * @param {string} userId
 * @param {string} id
 * @param {typeof completeText} [generate] Las pruebas pasan uno falso.
 * @returns {Promise<{ advice: string, source: 'ia'|'reglas', generatedAt: Date }>}
 */
export async function getAdvice(userId, id, generate = completeText) {
  const vaca = await requireMember(userId, id);
  const fresh =
    vaca.advice &&
    vaca.adviceTotal === vaca.total &&
    Date.now() - vaca.adviceAt.getTime() < ADVICE_TTL_HOURS * 3_600_000;
  if (fresh) return { advice: vaca.advice, source: 'ia', generatedAt: vaca.adviceAt };

  const detail = await loadDetail(userId, vaca);
  const stats = {
    goal: detail.goal,
    total: detail.total,
    percentage: detail.percentage,
    membersCount: detail.membersCount,
    behindCount: detail.members.filter((m) => m.status === 'atrasado').length,
    doneCount: detail.members.filter((m) => m.status === 'cumplido').length,
    projection: detail.projection,
    status: detail.status,
    personal: detail.personal,
  };

  try {
    const text = String(
      await generate({ system: ADVICE_SYSTEM + aiRegionRule(), prompt: advicePrompt(stats), maxTokens: 400 }),
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 400);
    if (!text) throw new Error(t('Respuesta vacía'));
    await repo.saveAdvice(id, text, vaca.total);
    return { advice: text, source: 'ia', generatedAt: new Date() };
  } catch {
    return { advice: ruleAdvice(stats), source: 'reglas', generatedAt: new Date() };
  }
}

/**
 * Envía un recordatorio push a los miembros atrasados (o, sin fecha límite, a los que les falta
 * parte de su cuota), con lo que les falta. Solo administradores; uno cada 12 horas.
 * @param {string} userId
 * @param {string} id
 * @returns {Promise<{ reminded: number, delivered: number }>} `reminded`: miembros avisados;
 *   `delivered`: notificaciones que llegaron a algún dispositivo.
 */
export async function remind(userId, id) {
  const vaca = await requireAdmin(userId, id);
  if (vaca.personal) throw personalOnly();
  const detail = await loadDetail(userId, vaca);
  const targets = detail.members.filter(
    (m) => !m.isMe && (m.status === 'atrasado' || m.status === 'pendiente') && m.remaining > 0,
  );
  if (targets.length === 0) return { reminded: 0, delivered: 0 };
  if (!(await repo.claimReminder(id, REMINDER_HOURS))) {
    throw new AppError(
      429,
      'REMINDER_RECENT',
      t('Ya se envió un recordatorio hace poco. Espera {REMINDER_HOURS} horas para enviar otro.', { REMINDER_HOURS }),
    );
  }

  let delivered = 0;
  for (const member of targets) {
    const result = await asUser(member.userId, () =>
      pushService.sendToUser(member.userId, {
        title: t('Tu aporte a "{name}"', { name: vaca.name }),
        // Sin monto (política PUB-13 §9): lo que falta se ve en la vaca.
        body: t('Todavía te falta completar tu parte. ¡Pon tu granito!'),
        url: `/app/vacas/${id}`,
      }),
    ).catch(() => ({ sent: 0 }));
    delivered += result.sent;
  }
  return { reminded: targets.length, delivered };
}

/**
 * Pasa a Metas una vaca que en realidad es solo del usuario (FT-0066): solo el administrador, solo si
 * no hay más miembros y nadie más ha aportado. Las invitaciones pendientes se cancelan y el código
 * deja de mostrarse.
 * @param {string} userId
 * @param {string} id
 * @returns {Promise<object>} El detalle, ya como meta personal.
 */
export async function makePersonal(userId, id) {
  const vaca = await requireAdmin(userId, id);
  if (vaca.personal) throw new AppError(409, 'ALREADY_PERSONAL', t('Ya es una meta personal'));
  // Bloqueada la vaca, nadie puede aportar ni salirse mientras se revisa y se convierte.
  await withTransaction(async (client) => {
    await client.query('SELECT 1 FROM vacas WHERE id = $1 FOR UPDATE', [vaca.id]);
    if ((await repo.listMembers(vaca.id, client)).length > 1) {
      throw new AppError(409, 'HAS_MEMBERS', t('Esta vaca tiene más integrantes: no se puede pasar a Metas'));
    }
    if (await repo.hasContributionsFromOthers(vaca.id, userId, client)) {
      throw new AppError(409, 'HAS_MEMBERS', t('Otras personas ya aportaron a esta vaca: no se puede pasar a Metas'));
    }
    await repo.makePersonal(vaca.id, client);
  });
  return loadDetail(userId, await repo.findVacaForMember(vaca.id, userId));
}
