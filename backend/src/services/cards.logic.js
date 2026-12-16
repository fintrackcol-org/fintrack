import { shiftMonth } from './analytics.service.js';
import { dateInMonth } from './money-plan.service.js';

export const NETWORKS = ['visa', 'mastercard', 'amex', 'otra'];

/** Niveles válidos de cada franquicia. */
export const TIERS = {
  visa: ['clasica', 'gold', 'platinum', 'black'],
  mastercard: ['clasica', 'gold', 'platinum', 'black'],
  amex: ['green', 'blue', 'gold', 'platinum'],
  otra: ['clasica'],
};

export const MAX_INSTALLMENTS = 48;

const cents = (n) => Math.round(n * 100) / 100;

/**
 * Fechas de pago que rodean a hoy. Si hoy es día de pago, ese es el próximo.
 * @param {number} paymentDay 1-31
 * @param {string} today AAAA-MM-DD
 * @returns {{ previous: string, next: string }}
 */
export function dueDates(paymentDay, today) {
  const month = today.slice(0, 7);
  const thisMonth = dateInMonth(month, paymentDay);
  const nextMonth = thisMonth >= today ? month : shiftMonth(month, 1);
  return {
    previous: dateInMonth(shiftMonth(nextMonth, -1), paymentDay),
    next: dateInMonth(nextMonth, paymentDay),
  };
}

/**
 * El vencimiento del mes siguiente a `due` (respeta el día 31 = último día).
 * @param {string} due AAAA-MM-DD
 * @param {number} paymentDay
 * @returns {string}
 */
const nextDue = (due, paymentDay) => dateInMonth(shiftMonth(due.slice(0, 7), 1), paymentDay);

/**
 * Lo de antes de B12-2, que sigue valiendo para dos cosas:
 * - Montos: lo usado solo cuenta los pagos posteriores a la base (`afterBase`).
 * - El primer vencimiento habitual sin ningún pago: cada pago paga el primer vencimiento desde la
 *   creación cuya ventana (vencimiento anterior, vencimiento] ya abrió y que siga sin pagar o que lo
 *   cubra a tiempo. Ya no decide «al día» (B12-1 R9); solo da la fecha cuando no hay extracto (R10).
 * @param {{ card: { limit: number, debtBase: number, paymentDay: number, createdOn: string },
 *   purchases: number, payments: Array<{ date: string, amount: number, afterBase: boolean }>, today: string }} input
 * @returns {{ used: number, available: number, firstUnpaidDue: string }}
 */
function usedAndFirstUnpaid({ card, purchases, payments, today }) {
  const paidSinceBase = cents(
    payments.filter((p) => p.afterBase).reduce((acc, p) => acc + p.amount, 0),
  );
  const used = Math.max(0, cents(card.debtBase + purchases - paidSinceBase));

  const { next } = dueDates(card.paymentDay, today);
  const cycles = [];
  const first = dueDates(card.paymentDay, card.createdOn).next;
  for (let due = first; due <= next; due = nextDue(due, card.paymentDay)) {
    cycles.push({
      opens: dateInMonth(shiftMonth(due.slice(0, 7), -1), card.paymentDay),
      due,
      paid: [],
    });
  }
  for (const p of [...payments].sort((a, b) => a.date.localeCompare(b.date))) {
    const c = cycles.find((x) => p.date > x.opens && (p.date <= x.due || x.paid.length === 0));
    c?.paid.push(p);
  }
  const firstUnpaidDue =
    cycles.find((c) => c.paid.length === 0)?.due ?? nextDue(next, card.paymentDay);
  return { used, available: cents(card.limit - used), firstUnpaidDue };
}

/**
 * Un monto a centavos enteros, una sola vez (B12-1 R3).
 * @param {number} n
 * @returns {number}
 */
const toCents = (n) => Math.round(n * 100);

/**
 * Días de calendario de `from` a `to`.
 * @param {string} to AAAA-MM-DD
 * @param {string} from AAAA-MM-DD
 * @returns {number}
 */
const daysBetween = (to, from) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/**
 * El vencimiento habitual más cercano a la fecha límite real; si hay empate, el anterior (B12-1 R6).
 * @param {string} dueDate AAAA-MM-DD
 * @param {number} paymentDay
 * @returns {string}
 */
function anchorOf(dueDate, paymentDay) {
  const month = dueDate.slice(0, 7);
  let best = null;
  for (const k of [-1, 0, 1]) {
    const x = dateInMonth(shiftMonth(month, k), paymentDay);
    if (best === null || Math.abs(daysBetween(dueDate, x)) < Math.abs(daysBetween(dueDate, best)))
      best = x;
  }
  return best;
}

/**
 * Vencimiento del ciclo que sigue al de `dueDate`, con el mismo ancla de B12-1 R6 (lo usa B03-2, D11).
 * @param {string} dueDate AAAA-MM-DD
 * @param {number} paymentDay
 * @returns {string}
 */
export const followingDue = (dueDate, paymentDay) =>
  nextDue(anchorOf(dueDate, paymentDay), paymentDay);

/**
 * El extracto, si es fiable (B12-1 R5), con lo abonado en su ventana (R7 y R8). Todo en centavos.
 * @param {{ card: object, payments: Array<{ date: string, amount: number }>, today: string }} input
 * @returns {{ total: number, dueDate: string, paid: number, anchor: string, covered: boolean, stale: boolean }|null}
 */
function statementOf(input) {
  const { card, payments, today } = input;
  const total = typeof card.statementTotal === 'number' ? toCents(card.statementTotal) : null;
  const dueDate = card.statementDueDate ?? null;
  if (total === null || total < 0 || dueDate === null || dueDate < card.createdOn) return null;
  const month = dueDate.slice(0, 7);
  const day = Number(dueDate.slice(8));
  // R7: la ventana (abre, cierra]. Abre en el corte anterior a la fecha límite o, sin día de corte, un mes antes.
  // Un mes antes de un fin de mes es fin de mes (30-sep → 31-ago): si no, el pago del 31-ago contaría dos veces.
  let opens = dateInMonth(shiftMonth(month, -1), dueDate === dateInMonth(month, 31) ? 31 : day);
  if (card.cutoffDay) {
    const cutoff = dateInMonth(month, card.cutoffDay);
    opens = cutoff < dueDate ? cutoff : dateInMonth(shiftMonth(month, -1), card.cutoffDay);
  }
  const lateLimit = dateInMonth(shiftMonth(month, 1), day);
  const until = today < lateLimit ? today : lateLimit;
  // R8: la suma de los pagos de la ventana, sin importar el orden ni la base.
  const paid = payments
    .filter((p) => p.date > opens && p.date >= card.createdOn && p.date <= until)
    .reduce((acc, p) => acc + toCents(p.amount), 0);
  // R3: una suma que ya no es un entero seguro no se redondea a escondidas: sin extracto.
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(paid)) return null;
  return {
    total,
    dueDate,
    paid,
    anchor: anchorOf(dueDate, card.paymentDay),
    covered: paid >= total,
    stale: today > lateLimit,
  };
}

/**
 * Estado de la tarjeta según el contrato B12-1 V1.1 (§5). Solo el servidor lo calcula (R1).
 * - `used` y `available`, como siempre (R2).
 * - El ciclo: «al día» solo si lo abonado en la ventana del extracto cubre su total (R9 y R11); sin
 *   extracto fiable es `unknown` y nunca «al día».
 * - La reserva: lo que liquidez, calendario, número libre y recordatorio apartan de esta tarjeta (R13).
 * @param {{ card: { limit: number, debtBase: number, paymentDay: number, cutoffDay?: number|null,
 *   createdOn: string, statementTotal?: number|null, statementDueDate?: string|null }, purchases: number,
 *   payments: Array<{ date: string, amount: number, afterBase: boolean }>, today: string }} input
 * @returns {{ used: number, available: number, nextPaymentDate: string, daysToPayment: number,
 *   paidThisCycle: boolean, paidDueDate: string|null, paidAmount: number,
 *   statementTotal: number|null, statementDueDate: string|null,
 *   cycleStatus: 'paid'|'partial'|'pending'|'overdue'|'unknown', statementCounts: boolean,
 *   cycleTotal: number|null, cyclePaid: number|null, cycleRemaining: number|null,
 *   reserveAmount: number, reserveBasis: 'statement'|'estimated_used'|'unresolved'|'none' }}
 */
export function cardState({ card, purchases, payments, today }) {
  const { used, available, firstUnpaidDue } = usedAndFirstUnpaid({
    card,
    purchases,
    payments,
    today,
  });
  const usedCents = toCents(used);
  const st = statementOf({ card, payments, today });
  const byUsed = () => (usedCents > 0 ? [usedCents, 'estimated_used'] : [0, 'none']);

  // R9: se muestra el extracto si falta pagarlo y no pasó su límite tardío, o si ya se cubrió y no llegó su fecha.
  const shown = st !== null && ((!st.covered && !st.stale) || (st.covered && today <= st.dueDate));
  let status, nextPaymentDate, reserve, basis;
  let total = null,
    applied = null,
    remaining = null;
  if (shown) {
    total = st.total;
    applied = Math.min(st.paid, st.total);
    remaining = st.total - applied;
    status =
      remaining === 0
        ? 'paid'
        : st.paid > 0
          ? 'partial'
          : today > st.dueDate
            ? 'overdue'
            : 'pending';
    nextPaymentDate = status === 'paid' ? nextDue(st.anchor, card.paymentDay) : st.dueDate;
    [reserve, basis] = remaining > 0 ? [remaining, 'statement'] : byUsed();
  } else {
    status = 'unknown';
    if (st && !st.covered && st.stale) {
      // R13: pasó el límite tardío sin cubrirlo: se aparta lo mayor entre lo usado y lo que faltaba.
      [nextPaymentDate, reserve, basis] = [
        st.dueDate,
        Math.max(usedCents, st.total - st.paid),
        'unresolved',
      ];
    } else {
      // R10: un vencimiento sin ningún pago no desaparece, pero un pago tampoco salta al mes siguiente.
      const running = dueDates(card.paymentDay, today).next;
      nextPaymentDate = firstUnpaidDue < running ? firstUnpaidDue : running;
      if (st?.covered && nextPaymentDate <= st.anchor)
        nextPaymentDate = nextDue(st.anchor, card.paymentDay);
      [reserve, basis] = byUsed();
    }
  }
  // R12: el extracto «de hoy» solo sale sin abonos, para que las apps viejas no precarguen el total.
  const legacyStatement = status === 'pending' || status === 'overdue';
  const units = (x) => (x === null ? null : x / 100);
  return {
    used,
    available,
    nextPaymentDate,
    daysToPayment: daysBetween(nextPaymentDate, today),
    paidThisCycle: status === 'paid',
    paidDueDate: st?.covered ? st.dueDate : null,
    paidAmount: st?.covered ? st.paid / 100 : 0,
    statementTotal: legacyStatement ? card.statementTotal : null,
    statementDueDate: legacyStatement ? st.dueDate : null,
    cycleStatus: status,
    statementCounts: shown,
    cycleTotal: units(total),
    cyclePaid: units(applied),
    cycleRemaining: units(remaining),
    reserveAmount: reserve / 100,
    reserveBasis: basis,
  };
}

/**
 * Ajuste con lo que dice el banco. La diferencia lleva signo: positiva si el banco cobra más.
 * @param {{ used: number, limit: number, available: number }} input
 * @returns {{ difference: number, newDebtBase: number }}
 */
export function bankAdjustment({ used, limit, available }) {
  const difference = cents(limit - available - used);
  return { difference, newDebtBase: cents(used + difference) };
}
