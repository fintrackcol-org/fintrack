import { listMovements } from '../repositories/analytics.repository.js';
import * as repo from '../repositories/money-profile.repository.js';
import {
  FIXED_CATEGORIES,
  SAVINGS_CATEGORY,
  daysInMonth,
  largeExpenseLimit,
  normalizeDescription,
  shiftMonth,
} from './analytics.service.js';
import { addDays, todayIso } from './insights.service.js';
import { addPeriods, remaining } from './debt-schedule.js';
import { listDebts } from '../repositories/debts.repository.js';
import { paymentPools } from './free-number.logic.js';

/**
 * Mi plata (FT-0037): cuánto puede gastar quien cobra con fecha fija y cuánto necesita ganar quien
 * no. Todo se calcula aquí con fórmulas fijas; la plata que aún no entra nunca se cuenta.
 */

/** Días de movimientos recientes que se usan para medir el ritmo. */
export const PACE_WINDOW_DAYS = 30;

/** Con menos días de historial no se habla de ritmo: un par de gastos no dicen nada. */
export const MIN_PACE_DAYS = 14;

/** Desde este porcentaje del límite del día se avisa que ya casi llega. */
export const DAY_NEAR_LIMIT = 0.8;

/** Margen sobre el gasto normal antes de decir que sobra plata. */
const SAVE_CUSHION = 1.2;

/** Parte de lo que sobra que se sugiere apartar. */
const SAVE_SHARE = 0.5;

/** Lo mínimo que debe sobrar para dar el consejo. */
const SAVE_MIN_SURPLUS = 100000;

/** Sin historial no se sabe cuánto gasta: solo se aconseja desde esta plata libre. */
const SAVE_MIN_FREE = 500000;

/** Parte de la plata libre que se considera sobrante sin historial. */
const SAVE_SHARE_NO_PACE = 0.4;

/** El consejo se redondea hacia abajo a este múltiplo. */
const SAVE_ROUNDING = 10000;

/** Días que se miran hacia adelante cuando no hay fecha de pago. */
const SAVE_DEFAULT_DAYS = 30;

/** La meta diaria se redondea hacia arriba a este múltiplo, para que no se quede corta. */
const GOAL_ROUNDING = 100;

const sum = (movements) => movements.reduce((acc, m) => acc + m.amount, 0);

/** @returns {number} Días de `from` a `to` (AAAA-MM-DD). */
function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * Fecha de un día del mes. Un 31 cae el último día en los meses más cortos.
 * @param {string} month AAAA-MM
 * @param {number} day
 * @returns {string} AAAA-MM-DD
 */
export function dateInMonth(month, day) {
  return `${month}-${String(Math.min(day, daysInMonth(month))).padStart(2, '0')}`;
}

/**
 * Próximo pago después de hoy. Si hoy es día de pago, cuenta el siguiente: lo de hoy ya se suma
 * cuando el usuario lo registra.
 * @param {number[]} payDays
 * @param {string} today AAAA-MM-DD
 * @returns {string} AAAA-MM-DD
 */
export function nextPayDate(payDays, today) {
  const month = today.slice(0, 7);
  return [month, shiftMonth(month, 1), shiftMonth(month, 2)]
    .flatMap((m) => payDays.map((day) => dateInMonth(m, day)))
    .filter((date) => date > today)
    .sort()[0];
}

/**
 * @param {{ name: string }} commitment
 * @param {{ description: string }} expense
 * @returns {boolean} `true` si el gasto se llama igual que el compromiso (R9: «Compra para el arriendo» no es «Arriendo»).
 */
export function isPaymentOf(commitment, expense) {
  return normalizeDescription(expense.description) === normalizeDescription(commitment.name);
}

/** Frecuencias que van ancladas a una fecha (`startDate`) y no a un día del mes. */
export const ANCHORED_FREQUENCIES = ['weekly', 'biweekly', 'once'];

/**
 * Fechas en que se cobra un compromiso entre `from` y `to` (ambas incluidas), en orden. Una sola
 * función para Mi plata, el calendario, la liquidez y los avisos:
 * - `monthly`: el `dayOfMonth` de cada mes (un 31 cae el último día de los meses cortos).
 * - `yearly`: igual, pero solo en su `month`.
 * - `twice_monthly`: `dayOfMonth` y `secondDay` de cada mes; si ese mes caen el mismo día, uno solo.
 * - `weekly` / `biweekly`: `startDate` + 7·k o 15·k días (como las cuotas de las deudas); nada antes.
 * - `once`: solo `startDate`.
 * @param {{ frequency?: string, dayOfMonth: number, month?: number|null, secondDay?: number|null, startDate?: string|null }} c
 * @param {string} from AAAA-MM-DD
 * @param {string} to AAAA-MM-DD
 * @returns {string[]} AAAA-MM-DD
 */
export function commitmentOccurrences(c, from, to) {
  if (from > to) return [];
  const frequency = c.frequency ?? 'monthly';
  const dates = new Set();
  if (frequency === 'once') {
    if (c.startDate) dates.add(c.startDate);
  } else if (frequency === 'weekly' || frequency === 'biweekly') {
    if (c.startDate) {
      const step = frequency === 'weekly' ? 7 : 15;
      // Salta directo al primer periodo cerca de `from`: un pago viejo no recorre años día por día.
      let k = Math.max(0, Math.floor(daysBetween(c.startDate, from) / step));
      for (let date = addPeriods(c.startDate, frequency, k); date <= to; date = addPeriods(c.startDate, frequency, ++k)) {
        dates.add(date);
      }
    }
  } else {
    const days = frequency === 'twice_monthly' ? [c.dayOfMonth, c.secondDay] : [c.dayOfMonth];
    for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = shiftMonth(m, 1)) {
      if (frequency === 'yearly' && Number(m.slice(5, 7)) !== c.month) continue;
      for (const day of days) if (day) dates.add(dateInMonth(m, day));
    }
  }
  return [...dates].filter((d) => d >= from && d <= to).sort();
}

/** Veces al mes que se paga, en promedio, según la frecuencia. */
const PER_MONTH = { weekly: 52 / 12, biweekly: 365 / 15 / 12, twice_monthly: 2, monthly: 1, yearly: 1 / 12, once: 0 };

/**
 * Lo que un compromiso pesa en un mes normal: uno semanal, 52 pagos ÷ 12; uno anual, la doceava
 * parte; uno de una sola vez, nada (no se repite).
 * @param {{ amount: number, frequency?: string }} c
 * @returns {number}
 */
export function monthlyAmount(c) {
  return c.amount * (PER_MONTH[c.frequency ?? 'monthly'] ?? 1);
}

/**
 * Lo que falta de cada cobro de los compromisos en un mes, con la regla R9 del contrato B03-1 V1.2 (la
 * misma de `GET /liquidity/free`, `paymentPools`): lo pagado en el mes se suma por monto y cubre los
 * cobros en orden de fecha; nunca cubre más que el monto de cada cobro. Un pago parcial deja el resto.
 * @param {Array<{ name: string, amount: number }>} commitments Todos los de la persona.
 * @param {Array<{ description: string, amount: number, date?: string, linked?: boolean, debtPayment?: boolean }>} expenses
 *   Gastos del mes. Sin `date` se toma hoy; `linked`, `debtPayment` o `vacaContribution`: abono a deuda o aporte a vaca, no pagan.
 * @param {string} today AAAA-MM-DD
 * @returns {(commitment: object, month: string) => Array<{ date: string, left: number }>} `left` 0 = cobro pagado.
 */
export function coverageOf(commitments, expenses, today) {
  const poolOf = paymentPools(
    commitments,
    // Texto exacto de 2 decimales: los montos llegan como float y `toCents` rechaza el ruido de los grandes.
    expenses.map((e) => ({ ...e, amount: Number(e.amount).toFixed(2), date: e.date ?? today, linked: Boolean(e.linked || e.debtPayment || e.vacaContribution) })),
    today,
  );
  return (c, month) => {
    const cobro = Math.round(c.amount * 100);
    let pool = Number(poolOf(c, month));
    return commitmentOccurrences(c, `${month}-01`, lastDay(month)).map((date) => {
      const applied = Math.min(pool, cobro);
      pool -= applied;
      return { date, left: (cobro - applied) / 100 };
    });
  };
}

/**
 * Último día de un mes.
 * @param {string} month AAAA-MM
 * @returns {string} AAAA-MM-DD
 */
function lastDay(month) {
  return dateInMonth(month, 31);
}

/**
 * Cobros del mes de un compromiso que siguen sin pagar: con N gastos con su nombre en el mes, las N
 * primeras fechas quedan pagadas. Para uno mensual es lo de siempre: pagado o no.
 * @param {object} commitment
 * @param {string} month AAAA-MM
 * @param {number} paid Cobros del mes ya pagados.
 * @returns {string[]} AAAA-MM-DD
 */
export function unpaidInMonth(commitment, month, paid) {
  return commitmentOccurrences(commitment, `${month}-01`, lastDay(month)).slice(paid);
}

/**
 * Compromisos que faltan por pagar, un elemento por cada cobro. Sin `until`, los cobros de este mes
 * sin pagar. Con `until`, los que vencen antes de esa fecha, incluidos los atrasados del mes y los
 * de los meses siguientes; lo que vence ese mismo día se paga con esa plata.
 *
 * @param {{ commitments: import('../repositories/money-profile.repository.js').CommitmentRecord[], expenses: import('../repositories/analytics.repository.js').AnalyticsMovement[], today: string, until?: string }} data
 *   `expenses`: gastos del mes actual.
 * @returns {Array<{ id: string, name: string, amount: number, date: string }>} Por fecha.
 */
export function pendingCommitments({ commitments, expenses, today, until }) {
  const month = today.slice(0, 7);
  const pending = [];
  const coverage = coverageOf(commitments, expenses, today);
  for (const commitment of commitments) {
    const { id, name, amount } = commitment;
    // Lo que falta de cada cobro del mes (un pago parcial deja el resto) y los cobros enteros de después.
    const dates = coverage(commitment, month)
      .filter((o) => o.left > 0)
      .map((o) => ({ date: o.date, amount: o.left }));
    if (until) {
      for (const date of commitmentOccurrences(commitment, `${shiftMonth(month, 1)}-01`, addDays(until, -1))) {
        dates.push({ date, amount });
      }
    }
    for (const d of dates) if (!until || d.date < until) pending.push({ id, name, amount: d.amount, date: d.date });
  }
  return pending.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Cuotas de lo que el usuario debe (cuentas por pagar) que salen de su plata antes de `until`,
 * incluidas las atrasadas: el mismo criterio de la liquidez (FT-0064).
 * @param {Array<{ id: string, kind: string, person: string, amount: number, settledAt: Date|null, paid?: number }>} debts
 * @param {string} until AAAA-MM-DD, sin incluirla.
 * @returns {Array<{ debtId: string, name: string, amount: number, date: string }>} Por fecha.
 */
export function pendingDebts(debts, until) {
  return debts
    .filter((d) => d.kind === 'payable' && !d.settledAt)
    .flatMap((d) => remaining(d, d.paid ?? 0).map((c) => ({ debtId: d.id, name: d.person, amount: c.amount, date: c.date })))
    .filter((p) => p.date < until)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Cuánto gasta y gana el usuario en un día normal, según los últimos `PACE_WINDOW_DAYS`. El gasto
 * no cuenta compromisos, abonos a deudas (`debtPayment`), gastos fijos, ahorro ni compras grandes:
 * esos no se repiten a diario.
 *
 * @param {{ movements: import('../repositories/analytics.repository.js').AnalyticsMovement[], commitments: Array<{ name: string }>, today: string }} data
 * @returns {{ pace: number|null, usualIncome: number|null }} `null` sin `MIN_PACE_DAYS` de historial.
 */
export function dailyRhythm({ movements, commitments, today }) {
  if (movements.length === 0) return { pace: null, usualIncome: null };
  const first = movements.map((m) => m.date).sort()[0];
  const days = daysBetween(first, today) + 1;
  if (days < MIN_PACE_DAYS) return { pace: null, usualIncome: null };

  const variable = movements.filter(
    (m) =>
      m.type === 'gasto' &&
      !FIXED_CATEGORIES.includes(m.category) &&
      m.category !== SAVINGS_CATEGORY &&
      !m.debtPayment &&
      !commitments.some((c) => isPaymentOf(c, m)),
  );
  const limit = largeExpenseLimit(variable.map((m) => m.amount));
  return {
    pace: sum(variable.filter((m) => m.amount < limit)) / days,
    usualIncome: sum(movements.filter((m) => m.type === 'ingreso')) / days,
  };
}

/**
 * Plata actual: lo que dicen los movimientos, salvo que el usuario haya fijado su saldo o los
 * movimientos no digan nada útil (solo gastos, o ninguno).
 * @param {{ profile: { balance: number|null, balanceCorrected?: boolean }|null, changes: { income: number, expense: number }, totals: { income: number, expense: number } }} data
 * @returns {number|null} `null` si no hay de dónde sacarla.
 */
export function currentMoney({ profile, changes, totals }) {
  const ledger = totals.income - totals.expense;
  if (profile?.balanceCorrected || ledger <= 0) {
    return typeof profile?.balance === 'number' ? profile.balance + changes.income - changes.expense : null;
  }
  return ledger;
}

/**
 * Con fecha fija (R15 del contrato B03-1 V1.2). `perDay = piso(libre ÷ días)` si hay libre, si no 0: no suma
 * lo gastado hoy, así `perDay × días ≤ libre` y baja durante el día. Para no perder el aviso de «te pasaste
 * hoy», el presupuesto del día (`dayBudget`) sí devuelve el consumo de hoy a la cuenta y queda fijo todo el
 * día: `piso(max(0, libre + consumo) ÷ días)`. `spentToday` es solo consumo; lo demás compara con `dayBudget`.
 * @param {{ free: number, spentToday: number, nextPay: string, today: string }} data
 * @returns {object} `mode` `daily` con `perDay`, `dayBudget`, `spentToday`, `leftToday`, `overBy` y `dayStatus`.
 */
function dailyPlan({ free, spentToday, nextPay, today }) {
  const days = Math.max(1, daysBetween(today, nextPay));
  const perDay = free > 0 ? Math.floor(free / days) : 0;
  const dayBudget = Math.floor(Math.max(0, free + spentToday) / days);
  let dayStatus = 'ok';
  if (spentToday > dayBudget) dayStatus = 'over';
  else if (dayBudget > 0 && spentToday >= dayBudget * DAY_NEAR_LIMIT) dayStatus = 'near';
  return {
    mode: 'daily',
    nextPay,
    days,
    perDay,
    dayBudget,
    spentToday: Math.round(spentToday),
    leftToday: Math.round(Math.max(0, dayBudget - spentToday)),
    overBy: Math.round(Math.max(0, spentToday - dayBudget)),
    dayStatus,
  };
}

/**
 * Cuánto se le sugiere apartar a quien le sobra plata: la mitad de lo que le queda después de su
 * gasto normal con un margen. Sin historial, una parte de lo libre.
 * @param {{ free: number, pace: number|null, days: number }} data
 * @returns {number} 0 si no le sobra.
 */
export function saveAdvice({ free, pace, days }) {
  if (pace === null) {
    if (free < SAVE_MIN_FREE) return 0;
    return Math.floor((free * SAVE_SHARE_NO_PACE * SAVE_SHARE) / SAVE_ROUNDING) * SAVE_ROUNDING;
  }
  const surplus = free - pace * days * SAVE_CUSHION;
  if (surplus < SAVE_MIN_SURPLUS) return 0;
  return Math.floor((surplus * SAVE_SHARE) / SAVE_ROUNDING) * SAVE_ROUNDING;
}

/**
 * Sin fecha fija: `(compromisos + gasto normal × días − plata) ÷ días`, hasta el último compromiso
 * pendiente. Si da cero o menos ya cubre todo, y se dice cuántos días le dura lo que le queda.
 *
 * @param {{ money: number, free: number, pending: Array<{ name: string, amount: number, date: string }>, pace: number|null, usualIncome: number|null, todayIncome: number, today: string }} data
 * @returns {object} `mode` `goal` (`goal`, `days`, `until`, `todayIncome`, `usualIncome`) o `runway` (`runwayDays`).
 */
function variablePlan({ money, free, pending, pace, usualIncome, todayIncome, today }) {
  const last = pending.at(-1);
  if (last) {
    const days = Math.max(1, daysBetween(today, last.date));
    const goal = (sum(pending) + (pace ?? 0) * days - money) / days;
    if (goal > 0) {
      return {
        mode: 'goal',
        goal: Math.ceil(goal / GOAL_ROUNDING) * GOAL_ROUNDING,
        days,
        until: last.name,
        todayIncome: Math.round(todayIncome),
        usualIncome: usualIncome === null ? null : Math.round(usualIncome),
      };
    }
  }
  return { mode: 'runway', runwayDays: pace > 0 ? Math.floor(Math.max(0, free) / pace) : null };
}

/**
 * Plan del usuario. Sin saber cómo le entra la plata o cuánta tiene no se calcula nada.
 *
 * @param {object} data
 * @param {{ incomeType: string|null, payDays: number[], balance: number|null }|null} data.profile
 * @param {import('../repositories/money-profile.repository.js').CommitmentRecord[]} data.commitments
 * @param {{ income: number, expense: number }} data.changes Lo registrado desde que dijo su saldo.
 * @param {{ income: number, expense: number }} [data.totals] Todo lo registrado.
 * @param {Array<{ description: string, amount: number, createdAt?: Date, debtPayment?: boolean }>} [data.todayExpenses] Gastos de hoy.
 * @param {import('../repositories/analytics.repository.js').AnalyticsMovement[]} data.movements Desde hace `PACE_WINDOW_DAYS` y desde el día 1 del mes.
 *   Con `debtPayment: true` los gastos que salieron de abonar o saldar una deuda.
 * @param {import('../repositories/debts.repository.js').DebtRecord[]} [data.debts] Cuentas personales: las cuotas por pagar restan.
 * @param {string} data.today AAAA-MM-DD
 * @returns {object} Ver `GET /api/v1/money-profile/plan` en `docs/api/openapi.yaml`.
 */
export function buildMoneyPlan({
  profile,
  commitments,
  changes,
  totals = { income: 0, expense: 0 },
  todayExpenses = [],
  movements,
  today,
  debts = [],
}) {
  const money = currentMoney({ profile, changes, totals });
  if (!profile?.incomeType || money === null) return { ready: false };

  const month = today.slice(0, 7);
  const firstRecent = addDays(today, 1 - PACE_WINDOW_DAYS);
  const expenses = movements.filter((m) => m.type === 'gasto' && m.date.startsWith(month));
  const recent = movements.filter((m) => m.date >= firstRecent);
  const fixed = profile.incomeType === 'fecha_fija';
  const nextPay = fixed ? nextPayDate(profile.payDays, today) : undefined;

  const pending = pendingCommitments({ commitments, expenses, today, until: nextPay });
  // Sin fecha fija, las cuotas del mes (y las atrasadas); con fecha fija, las de antes del pago.
  const debtsDue = pendingDebts(debts, nextPay ?? `${shiftMonth(month, 1)}-01`);
  const pendingTotal = sum(pending) + sum(debtsDue);
  const free = money - pendingTotal;
  const { pace, usualIncome } = dailyRhythm({ movements: recent, commitments, today });
  const todayIncome = sum(movements.filter((m) => m.type === 'ingreso' && m.date === today));
  // Consumo de hoy: pagar un compromiso, abonar a una deuda, aportar a una vaca o ahorrar no es gasto
  // del día, y lo gastado antes de fijar el saldo ya estaba en él.
  const spentToday = sum(
    todayExpenses.filter(
      (e) =>
        !e.debtPayment &&
        !e.vacaContribution &&
        e.category !== SAVINGS_CATEGORY &&
        !commitments.some((c) => isPaymentOf(c, e)) &&
        !(profile.balanceCorrected && e.createdAt && e.createdAt <= profile.balanceAt),
    ),
  );
  const plan = fixed
    ? dailyPlan({ free, spentToday, nextPay, today })
    : variablePlan({
        money,
        free,
        pending: [...pending, ...debtsDue].sort((a, b) => a.date.localeCompare(b.date)),
        pace,
        usualIncome,
        todayIncome,
        today,
      });

  return {
    ready: true,
    money: Math.round(money),
    ledger: Math.round(totals.income - totals.expense),
    pendingTotal: Math.round(pendingTotal),
    free: Math.round(free),
    shortfall: Math.round(Math.max(0, -free)),
    pace: pace === null ? null : Math.round(pace),
    hasCommitments: commitments.length > 0,
    pending,
    // Aparte de `pending`: la web vieja ofrece «Ya lo pagué» sobre cada compromiso de esa lista.
    pendingDebts: debtsDue,
    // Decirle que le sobra a quien hoy va en el límite o ya se pasó sería contradictorio.
    saveAdvice:
      plan.mode === 'goal' || (plan.dayStatus ?? 'ok') !== 'ok'
        ? 0
        : saveAdvice({ free, pace, days: plan.days ?? SAVE_DEFAULT_DAYS }),
    ...plan,
  };
}

/**
 * @param {object} [deps] Dependencias reemplazables en las pruebas.
 * @param {() => Date} [deps.now]
 * @returns {{ getPlan: (userId: string) => Promise<object> }}
 */
export function createMoneyPlanService(deps = {}) {
  const now = deps.now ?? (() => new Date());

  /**
   * Plan de hoy del usuario.
   * @param {string} userId
   * @returns {Promise<object>} Ver `buildMoneyPlan`.
   */
  async function getPlan(userId) {
    const today = todayIso(now());
    const firstRecent = addDays(today, 1 - PACE_WINDOW_DAYS);
    const firstOfMonth = `${today.slice(0, 7)}-01`;
    const from = firstRecent < firstOfMonth ? firstRecent : firstOfMonth;
    const [profile, commitments, changes, totals, todayExpenses, movements, debts] = await Promise.all([
      repo.findProfile(userId),
      repo.listCommitments(userId),
      repo.changesSinceBalance(userId),
      repo.movementTotals(userId),
      repo.expensesOfDay(userId, today),
      listMovements(userId, { from, to: today }),
      listDebts(userId),
    ]);
    return buildMoneyPlan({ profile, commitments, changes, totals, todayExpenses, movements, today, debts });
  }

  return { getPlan };
}

export const { getPlan } = createMoneyPlanService();
