/**
 * El número «libre hasta tu próximo ingreso» (contrato B03-1 V1.2 con su adenda del 13-dic, reglas `libre-1.3`). Función pura:
 * recibe los datos ya leídos de la base y devuelve la respuesta de `GET /api/v1/liquidity/free`.
 * Todas las cuentas van en centavos enteros (`BigInt`, R12). No lee la base ni calcula su propio «hoy».
 */
import { shiftMonth, normalizeDescription } from './analytics.service.js';
import { commitmentOccurrences, dateInMonth, nextPayDate } from './money-plan.service.js';

export const RULES_VERSION = 'libre-1.3';
const FIELD = 999_999_999_999n; // NUMERIC(12,2): un registro de la base
export const WIRE = 9_007_199_254_740_991n; // 2^53 − 1 centavos: lo que un número JSON lleva sin perder centavos
const FREQUENCIES = new Set(['monthly', 'yearly', 'twice_monthly', 'weekly', 'biweekly', 'once']);
const WARNING_ORDER = [
  'card_without_statement',
  'debt_without_due_date',
  'overdue',
  'commitments_history_incomplete',
  'save_first_reduced',
  'save_first_paused',
];
const DECIMAL = /^-?\d{1,16}(\.\d{1,2})?$/;

/**
 * Falla del cálculo. R19: el mensaje y las propiedades son solo el código; nunca montos ni nombres,
 * porque el manejador de errores registra el error completo.
 */
export class FreeNumberError extends Error {
  /** @param {'INVALID_DATA'|'SOURCE_FAILED'} code */
  constructor(code) {
    super(code);
    this.name = 'FreeNumberError';
    this.code = code;
  }
}
const invalid = () => new FreeNumberError('INVALID_DATA');

/**
 * Monto a centavos sin pasar por coma flotante cuando llega como texto de la base (`NUMERIC::text`).
 * Un número (casos de prueba, cálculos que ya trabajan en centavos) debe tener a lo sumo 2 decimales.
 * @param {string|number} x
 * @param {bigint} [limit]
 * @returns {bigint}
 */
export function toCents(x, limit = FIELD) {
  let c;
  if (typeof x === 'string' && DECIMAL.test(x)) {
    const [int, frac = ''] = x.replace('-', '').split('.');
    c = BigInt(int) * 100n + BigInt(frac.padEnd(2, '0'));
    if (x.startsWith('-')) c = -c;
  } else if (typeof x === 'number' && Number.isFinite(x)) {
    const r = Math.round(x * 100);
    if (Math.abs(x * 100 - r) > 1e-6 || !Number.isSafeInteger(r)) throw invalid();
    c = BigInt(r);
  } else throw invalid();
  if (c > limit || c < -limit) throw invalid();
  return c;
}

export const units = (c) => Number(c) / 100;

/**
 * La plata de hoy de un invitado (contrato B04-1 V1.4 §5.6), con la misma regla de `readMoney` para una
 * cuenta recién creada en la bienvenida. Con saldo: el saldo más lo anotado después de decirlo y con
 * fecha desde ese día. Sin saldo: todo lo anotado, solo si da más de 0. Nada con fecha futura cuenta.
 * @param {{ balance: number|null, balancePendingMs: number, balanceOn: string, today: string,
 *   entries: { type: string, amount: number, date: string, pendingMs?: number }[] }} data
 *   `balanceOn`: día (AAAA-MM-DD) en que dijo el saldo. `pendingMs`: hace cuánto se anotó cada cosa.
 * @returns {string|null} Monto como el texto exacto que daría la base, o `null` si no hay de dónde partir.
 */
export function guestMoney({ balance, balancePendingMs, balanceOn, today, entries }) {
  const said = balance !== null;
  let total = said ? toCents(balance.toFixed(2)) : 0n;
  for (const e of entries) {
    if (e.date > today) continue;
    if (said && ((e.pendingMs ?? 0) >= balancePendingMs || e.date < balanceOn)) continue;
    const amount = toCents(e.amount.toFixed(2));
    total += e.type === 'ingreso' ? amount : -amount;
  }
  return said || total > 0n ? units(total).toFixed(2) : null;
}

const daysBetween = (from, to) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * R5: una fecha que no existe es un dato roto (500), no un dato que falta.
 * @param {unknown} s
 * @returns {string} La misma fecha AAAA-MM-DD.
 */
function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw invalid();
  const t = Date.parse(`${s}T00:00:00Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s) throw invalid();
  return s;
}

/**
 * R6: horizonte. `fecha_fija`: el próximo día de pago después de hoy. `sin_fecha` (D1): fin de mes, o el
 * del mes siguiente si quedan menos de 14 días contando hoy y ese día.
 * @param {string} incomeType
 * @param {unknown} payDays
 * @param {string} today
 * @returns {{ kind: string, end: string, next: string|null, days: number }|null} `null` si los días de pago no sirven.
 */
function horizonOf(incomeType, payDays, today) {
  if (incomeType === 'fecha_fija') {
    const ok =
      Array.isArray(payDays) &&
      payDays.length >= 1 &&
      payDays.length <= 4 &&
      payDays.every((d) => Number.isInteger(d) && d >= 1 && d <= 31);
    if (!ok) return null;
    const end = nextPayDate(payDays, today);
    return { kind: 'next_income', end, next: end, days: daysBetween(today, end) };
  }
  const month = today.slice(0, 7);
  let end = dateInMonth(month, 31);
  if (daysBetween(today, end) + 1 < 14) end = dateInMonth(shiftMonth(month, 1), 31);
  return { kind: 'month_end', end, next: null, days: daysBetween(today, end) + 1 };
}

/**
 * R9, lo pagado de cada pago fijo: la suma de los gastos que lo pagan en un mes (el de una sola vez, desde ese
 * mes en adelante). Paga un gasto ya ocurrido
 * (fecha ≤ hoy), sin enlace a deuda ni vaca, con el mismo nombre normalizado; si dos pagos fijos comparten
 * nombre, ningún gasto los paga (no se adivina cuál era). Es la única definición: la usan este número y el
 * plan de Mi plata.
 * @param {object[]} commitments Todos los pagos fijos de la persona (se necesitan para ver nombres repetidos).
 * @param {object[]} expenses Gastos no borrados: `{ description, amount, date, linked }`.
 * @param {string} today
 * @returns {(commitment: { name: string }, month: string) => bigint} Centavos pagados en `month` (AAAA-MM).
 */
export function paymentPools(commitments, expenses, today) {
  const names = new Map();
  for (const c of commitments) {
    const n = normalizeDescription(c.name);
    names.set(n, (names.get(n) ?? 0) + 1);
  }
  const paid = []; // gastos que pueden pagar un pago fijo
  for (const e of expenses) {
    validDate(e.date);
    const amount = toCents(e.amount);
    if (!e.linked && e.date <= today)
      paid.push({ name: normalizeDescription(e.description), month: e.date.slice(0, 7), amount });
  }
  return (c, month) => {
    const name = normalizeDescription(c.name);
    let pool = 0n;
    if (names.get(name) === 1)
      for (const e of paid) {
        // El de una sola vez también se paga después: no hay otro cobro con el que confundirlo (B04-8).
        const covers = e.month === month || (c.frequency === 'once' && e.month > month);
        if (covers && e.name === name) pool += e.amount;
      }
    return pool;
  };
}

/**
 * R8 y R9, pagos fijos: cada cobro desde el día 1 del mes anterior (o desde su creación, salvo los de una
 * sola vez) hasta el corte, menos lo pagado ese mes (`paymentPools`).
 * @param {object[]} commitments
 * @param {object[]} expenses
 * @param {string} today
 * @param {string} end
 * @param {Set<string>} warnings Recibe `commitments_history_incomplete`.
 * @returns {{ kind: string, id: string, date: string, amount: bigint }[]}
 */
function commitmentObligations(commitments, expenses, today, end, warnings) {
  const windowStart = `${shiftMonth(today.slice(0, 7), -1)}-01`;
  const monthStart = `${today.slice(0, 7)}-01`;
  const poolOf = paymentPools(commitments, expenses, today);
  const out = [];
  for (const c of commitments) {
    const amount = toCents(c.amount);
    if (amount <= 0n || !FREQUENCIES.has(c.frequency ?? 'monthly')) throw invalid();
    validDate(c.createdOn);
    if (c.startDate) validDate(c.startDate);
    // Un pago único anotado cuando ya había vencido se debe igual: cuenta desde su fecha, no desde su alta (B04-8).
    const from = c.frequency !== 'once' && c.createdOn > windowStart ? c.createdOn : windowStart;
    const byMonth = new Map();
    for (const d of commitmentOccurrences(c, from, end)) {
      const m = d.slice(0, 7);
      byMonth.set(m, [...(byMonth.get(m) ?? []), d]);
    }
    for (const [month, dates] of byMonth) {
      let pool = poolOf(c, month);
      for (const date of dates) {
        const applied = pool < amount ? pool : amount;
        pool -= applied;
        if (amount === applied) continue;
        out.push({ kind: 'commitments', id: c.id, date, amount: amount - applied });
        if (c.createdOn < windowStart && date < monthStart)
          warnings.add('commitments_history_incomplete');
      }
    }
  }
  return out;
}

/**
 * Tarjetas: la reserva única de B12-1 R13 (`remaining` con extracto, `used` sin él) en su fecha. D11
 * (David, 15-dic): si la fecha de pago siguiente (`followingDue`) también cae en el horizonte, se aparta
 * además lo usado que no cubre esa reserva.
 * @param {object[]} cards
 * @param {string} end
 * @returns {{ kind: string, id: string, date: string, amount: bigint, warn?: string|null }[]}
 */
function cardObligations(cards, end) {
  const out = [];
  for (const c of cards) {
    const reserve = toCents(c.hasStatement ? c.remaining : c.used, WIRE);
    if (reserve < 0n) throw invalid();
    if (reserve > 0n && validDate(c.due) <= end) {
      out.push({
        kind: 'cards',
        id: c.id,
        date: c.due,
        amount: reserve,
        warn: c.hasStatement ? null : 'card_without_statement',
      });
    }
    if (
      c.followingDue === null ||
      c.followingDue === undefined ||
      c.used === null ||
      c.used === undefined
    )
      continue;
    const rest = toCents(c.used, WIRE) - reserve;
    if (rest > 0n && validDate(c.followingDue) <= end)
      out.push({ kind: 'cards', id: c.id, date: c.followingDue, amount: rest });
  }
  return out;
}

/**
 * Calcula el número libre. Lanza `FreeNumberError` (500 sin cifra) si falla una fuente o hay un dato roto.
 * @param {{
 *   today: string, currency?: string, incomeType?: string|null, payDays?: number[],
 *   money?: string|number|null, movements?: { type: string, amount: string|number, date: string }[],
 *   commitments?: object[], expenses?: object[], cards?: object[], vacas?: object[], debts?: object[],
 *   saveFirst?: { paused: boolean, progress: { pending: bigint }|null },
 *   failSource?: boolean,
 * }} input `saveFirst`: lo que devuelve `saveFirstProgress` (B17-1).
 * @returns {object} La respuesta de la ruta (§5 del contrato).
 */
export function freeNumber(input) {
  if (input.failSource) throw new FreeNumberError('SOURCE_FAILED');
  const today = validDate(input.today);
  const currency = input.currency ?? 'COP';
  if (![undefined, null, 'fecha_fija', 'sin_fecha'].includes(input.incomeType)) throw invalid();

  let money;
  if (Array.isArray(input.movements)) {
    money = 0n;
    for (const mv of input.movements) {
      const a = toCents(mv.amount);
      if (validDate(mv.date) <= today) money += mv.type === 'ingreso' ? a : -a; // R11: lo futuro no entra
    }
    if (money > WIRE || money < -WIRE) throw invalid();
  } else
    money = input.money === null || input.money === undefined ? null : toCents(input.money, WIRE);

  const missing = [];
  if (!input.incomeType) missing.push('income_type');
  if (money === null) missing.push('balance');
  const horizon = input.incomeType ? horizonOf(input.incomeType, input.payDays, today) : null;
  if (input.incomeType && !horizon) missing.push('next_income_date');

  const warnings = new Set();
  const obligations = [];
  if (horizon) {
    const { end } = horizon;
    obligations.push(
      ...commitmentObligations(input.commitments ?? [], input.expenses ?? [], today, end, warnings),
    );
    obligations.push(...cardObligations(input.cards ?? [], end));
    for (const v of input.vacas ?? []) {
      const amount = toCents(v.remaining);
      if (amount < 0n) throw invalid();
      if (v.personal || amount === 0n || !v.deadline || validDate(v.deadline) > end) continue; // D9
      if ((v.currency ?? null) !== currency) {
        if (!missing.includes('currency_unsupported')) missing.push('currency_unsupported');
        continue;
      }
      obligations.push({ kind: 'vacas', id: v.id, date: v.deadline, amount });
    }
    for (const d of input.debts ?? []) {
      const amount = toCents(d.amount);
      if (amount < 0n) throw invalid();
      if (amount === 0n) continue;
      if (d.date === null || d.date === undefined)
        obligations.push({
          kind: 'debts',
          id: d.id,
          date: null,
          amount,
          warn: 'debt_without_due_date',
        }); // D10
      else if (validDate(d.date) <= end)
        obligations.push({ kind: 'debts', id: d.id, date: d.date, amount });
    }
  }

  if (missing.length) {
    return {
      status: 'missing_data',
      today,
      currency,
      money: money === null ? null : units(money),
      free: null,
      shortfall: null,
      perDay: null,
      days: null,
      horizonKind: null,
      horizonEnd: null,
      nextIncomeDate: null,
      deducted: null,
      missing,
      warnings: [],
      rulesVersion: RULES_VERSION,
    };
  }

  // R10: misma identidad (grupo, id, fecha) con los mismos datos cuenta una vez; con datos distintos, 500.
  const seen = new Map();
  const g = { commitments: 0n, cards: 0n, debts: 0n, vacas: 0n, setAside: 0n };
  for (const o of obligations) {
    const key = `${o.kind}|${o.id}|${o.date}`;
    const sig = `${o.amount}|${o.warn ?? ''}`;
    if (seen.has(key)) {
      if (seen.get(key) !== sig) throw invalid();
      continue;
    }
    seen.set(key, sig);
    g[o.kind] += o.amount;
    if (o.date !== null && o.date < today) warnings.add('overdue');
    if (o.warn) warnings.add(o.warn);
  }
  // B17-1 R9: se aparta hasta donde alcance lo libre; nunca lo vuelve negativo ni toca una obligación.
  const room = money - (g.commitments + g.cards + g.debts + g.vacas);
  const pending = input.saveFirst?.progress?.pending ?? 0n;
  if (room > 0n) g.setAside = pending < room ? pending : room;
  if (g.setAside < pending) warnings.add('save_first_reduced');
  if (input.saveFirst?.paused) warnings.add('save_first_paused');
  const total = g.commitments + g.cards + g.debts + g.vacas + g.setAside; // R13
  const free = money - total;
  if (total > WIRE || free > WIRE || free < -WIRE) throw invalid();
  const { kind, end, next, days } = horizon;
  return {
    status: free < 0n ? 'negative' : 'ok', // R14
    today,
    currency,
    money: units(money),
    free: units(free),
    shortfall: units(free < 0n ? -free : 0n),
    perDay: free > 0n ? Number(free / (100n * BigInt(days))) : 0, // R15: piso, sin sumar lo gastado hoy
    days,
    horizonKind: kind,
    horizonEnd: end,
    nextIncomeDate: next,
    deducted: {
      commitments: units(g.commitments),
      cards: units(g.cards),
      debts: units(g.debts),
      vacas: units(g.vacas),
      setAside: units(g.setAside),
      total: units(total),
    },
    missing: [],
    warnings: WARNING_ORDER.filter((w) => warnings.has(w)),
    rulesVersion: RULES_VERSION,
  };
}
