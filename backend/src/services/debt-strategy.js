/**
 * Motor de deuda, parte 1 (contrato docs/contratos/motor-deuda.md V2.2, reglas `motor-1`): simula mes a
 * mes cómo salir de las deudas con avalancha y bola de nieve. Función pura: sin base, sin reloj y sin
 * red. Toda la plata va en centavos enteros y las tasas en billonésimas (`BigInt`, §3.1).
 * Falta la parte 2 (B20-4b): el escenario `current`, `identical` y `assumptions`.
 */
import { shiftMonth } from './analytics.service.js';
import { isValidDate } from '../validators/transactions.validator.js';

export const RULES_VERSION = 'motor-1';
const MAX_DEBTS = 50;
const HORIZON = 360;
const E6 = 10n ** 6n;
const E12 = 10n ** 12n;
const MAX_AMOUNT = 9_999_999_999.99;
const MAX_BALANCE = 999_999_999_999n; // el mismo tope, en centavos
const MAX_PAID = 2n ** 52n - 1n; // más centavos ya no caben exactos en un número de JSON
const HIGH_RATE = E12 / 10n; // 10 % mensual
const NO_DATE = '~'; // ordena después de cualquier fecha: sin fecha va de último

/** Entrada que no cumple el §2 del contrato. Nombra el campo, nunca su valor. */
export class DebtStrategyError extends Error {
  /**
   * @param {string} field
   * @param {string} problem
   */
  constructor(field, problem) {
    super(`${field}: ${problem}`);
    this.name = 'DebtStrategyError';
    this.field = field;
    this.problem = problem;
  }
}

const check = (ok, field, problem) => {
  if (!ok) throw new DebtStrategyError(field, problem);
};

// Número a entero con `decimals` decimales. Rechaza lo que trae más, no lo redondea.
const scaled = (x, decimals, max, field) => {
  check(typeof x === 'number' && Number.isFinite(x), field, 'debe ser un número');
  check(x >= 0 && x <= max, field, 'está fuera de rango');
  const text = x.toFixed(decimals);
  check(Number(text) === x, field, `admite ${decimals} decimales como máximo`);
  return BigInt(text.replace('.', ''));
};

const positiveCents = (x, field) => {
  const cents = scaled(x, 2, MAX_AMOUNT, field);
  check(cents > 0n, field, 'debe ser mayor que 0');
  return cents;
};

const units = (cents) => Number(cents) / 100;
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// §3.2: E.A. en millonésimas a tasa mensual en billonésimas. Busca la raíz con enteros porque
// `Math.pow` no da el mismo último dígito en todas las máquinas.
const annualToMonthly = (ea) => {
  const target = (E6 + ea) * E12 ** 12n;
  let low = 0n;
  let high = E12;
  while (low < high) {
    const mid = (low + high + 1n) / 2n;
    if ((E12 + mid) ** 12n * E6 <= target) low = mid;
    else high = mid - 1n;
  }
  const roundsUp = (2n * E12 + 2n * low + 1n) ** 12n * E6 <= target * 2n ** 12n;
  return roundsUp ? low + 1n : low;
};

// Tasa mensual en billonésimas, o `null` si no se conoce.
const monthlyRate = (rate, field) => {
  check(['ea', 'monthly', 'unknown'].includes(rate?.type), `${field}.type`, 'no existe');
  if (rate.type === 'unknown') {
    check(rate.value === null, `${field}.value`, 'debe ser null si no se conoce la tasa');
    return null;
  }
  if (rate.type === 'monthly') return scaled(rate.value, 6, 1, `${field}.value`) * E6;
  return annualToMonthly(scaled(rate.value, 6, 100, `${field}.value`));
};

const PER_MONTH = new Map([
  ['weekly', (cents) => (cents * 52n + 6n) / 12n], // promedio, medio centavo hacia arriba
  ['biweekly', (cents) => cents * 2n],
  ['monthly', (cents) => cents],
]);

const monthlyCents = (amount, frequency, field) => {
  const cents = positiveCents(amount, `${field}minimumPayment`);
  check(PER_MONTH.has(frequency), `${field}frequency`, 'no existe');
  return PER_MONTH.get(frequency)(cents);
};

/**
 * §3.3: lo que suma una cuota en un mes. La usa también el diagnóstico (B20-15).
 * @param {number} amount
 * @param {'weekly'|'biweekly'|'monthly'} frequency
 * @returns {number}
 */
export const monthlyPayment = (amount, frequency) => units(monthlyCents(amount, frequency, ''));

/**
 * §3.9: qué se paga primero. Por fecha: así las vencidas quedan antes, con la más atrasada de primera.
 * Las que no tienen fecha van al final. La usa también el diagnóstico (B20-15), sin tope de deudas.
 * @param {{ id: string, dueDate?: string|null }[]} debts
 * @returns {string[]}
 */
export const obligationOrder = (debts) =>
  [...debts]
    .sort((a, b) => compare(a.dueDate ?? NO_DATE, b.dueDate ?? NO_DATE) || compare(a.id, b.id))
    .map((d) => d.id);

// §2: valida una deuda y la pasa a enteros. `payment` es `null` si no tiene cuota.
const readDebt = (debt, i) => {
  const at = `debts[${i}]`;
  check(typeof debt?.id === 'string' && debt.id !== '', `${at}.id`, 'debe ser un texto');
  for (const key of ['dueDate', 'createdAt']) {
    const date = debt[key] ?? null;
    check(date === null || isValidDate(date), `${at}.${key}`, 'no es una fecha');
  }
  const noPayment = debt.minimumPayment === null;
  // Sin cuota, la frecuencia puede faltar; si viene, tiene que existir (C38).
  const { frequency } = debt;
  const frequencyOk = PER_MONTH.has(frequency) || (noPayment && frequency === null);
  check(frequencyOk, `${at}.frequency`, 'no existe');
  return {
    id: debt.id,
    dueDate: debt.dueDate,
    createdAt: debt.createdAt ?? NO_DATE,
    frequency,
    balance: positiveCents(debt.balance, `${at}.balance`),
    rate: monthlyRate(debt.rate, `${at}.rate`),
    payment: noPayment ? null : monthlyCents(debt.minimumPayment, frequency, `${at}.`),
  };
};

const interestOf = (balance, rate) => ((rate ?? 0n) * balance + E12 / 2n) / E12;

// §3.5: menor saldo, la más antigua, `id`. Es la bola de nieve y el desempate de la avalancha.
const smallest = (a, b) =>
  compare(a.balance, b.balance) || compare(a.createdAt, b.createdAt) || compare(a.id, b.id);

// Con intereses primero, después las de tasa desconocida y al final las de tasa 0.
const rateGroup = ({ rate }) => (rate === null ? 1 : rate === 0n ? 2 : 0);
const costliest = (a, b) =>
  rateGroup(a) - rateGroup(b) || compare(b.rate ?? 0n, a.rate ?? 0n) || smallest(a, b);

// §3.2 y §3.6: avisos de cada deuda simulada, en el orden del §4.1.
const noticesOf = ({ id, rate, balance, payment }) => {
  if (rate === null) return [{ code: 'rate_unknown', debtId: id }];
  const interest = interestOf(balance, rate);
  const codes = [];
  if (rate > HIGH_RATE) codes.push('rate_high');
  if (rate > 0n && payment === interest) codes.push('interest_only');
  if (rate > 0n && payment < interest) codes.push('negative_amortization');
  return codes.map((code) => ({ code, debtId: id }));
};

// §3.4: un escenario, mes a mes. `order` dice qué deudas reciben la bolsa (el excedente más las cuotas
// de las que ya se liquidaron). Con `order` vacío nadie la recibe: así sale `current` (B20-4b).
const runScenario = (method, order, debts, { extra, start, maxPaid }) => {
  const states = new Map(
    debts.map((d) => [d.id, { ...d, interest: 0n, paid: 0n, months: null, payoffMonth: null }]),
  );
  const perPeriod = [];
  let pool = extra;
  let interest = 0n;
  let total = 0n;
  let limit = 'horizon_exceeded';

  for (let n = 1; n <= HORIZON; n += 1) {
    const month = shiftMonth(start, n - 1);
    const alive = [...states.values()].filter((d) => d.balance > 0n);
    let monthInterest = 0n;
    let monthPaid = 0n;
    let freed = 0n;
    const pay = (debt, available) => {
      const amount = available < debt.balance ? available : debt.balance;
      debt.balance -= amount;
      debt.paid += amount;
      monthPaid += amount;
      if (debt.balance === 0n) {
        Object.assign(debt, { months: n, payoffMonth: month });
        freed += debt.payment; // entra a la bolsa desde el mes siguiente
      }
      return amount;
    };

    for (const debt of alive) {
      const charged = interestOf(debt.balance, debt.rate);
      debt.balance += charged;
      debt.interest += charged;
      monthInterest += charged;
    }
    for (const debt of alive) pay(debt, debt.payment);
    let left = pool;
    for (const { id } of order) {
      const debt = states.get(id);
      if (debt.balance > 0n) left -= pay(debt, left);
    }
    pool += freed;
    interest += monthInterest;
    total += monthPaid;

    const balances = alive.map((d) => d.balance);
    if (balances.some((b) => b > MAX_BALANCE)) {
      limit = 'balance_limit_exceeded';
      break;
    }
    if (total > maxPaid) {
      limit = 'amount_limit_exceeded';
      break;
    }
    const balance = balances.reduce((sum, b) => sum + b, 0n);
    perPeriod.push({
      month,
      paid: units(monthPaid),
      interest: units(monthInterest),
      balance: units(balance),
    });
    if (balance === 0n) {
      limit = null;
      break;
    }
  }

  const done = limit === null;
  return {
    method,
    order: order.map((d) => d.id),
    months: done ? perPeriod.length : null,
    payoffMonth: done ? perPeriod.at(-1).month : null,
    interest: done ? units(interest) : null,
    interestComplete: debts.every((d) => d.rate !== null),
    total: done ? units(total) : null,
    debts: [...states.values()].map((d) => ({
      id: d.id,
      payoffMonth: d.payoffMonth,
      months: d.months,
      interest: d.months === null || d.rate === null ? null : units(d.interest),
      totalPaid: d.months === null ? null : units(d.paid),
    })),
    perPeriod: done ? perPeriod : [],
    limits: done ? [] : [limit],
  };
};

/**
 * Simula avalancha y bola de nieve con las deudas de una persona (contrato §2 a §4).
 * @param {{ today: string, start?: string, currency: string, extra?: number, debts: object[] }} input
 * @param {{ maxPaid?: bigint }} [limits] Solo para la prueba C42: con el tope real no se llega ahí.
 * @returns {object} La salida del §4, sin lo que agrega la parte 2.
 * @throws {DebtStrategyError} Si un campo no cumple el §2.
 */
export function simulateStrategies(input, { maxPaid = MAX_PAID } = {}) {
  check(isValidDate(input?.today), 'today', 'no es una fecha');
  const { today, start = today.slice(0, 7), currency, extra = 0, debts } = input;
  check(typeof start === 'string' && isValidDate(`${start}-01`), 'start', 'no es un mes');
  check(start >= '2000-01' && start <= '9970-01', 'start', 'está fuera de rango');
  check(
    typeof currency === 'string' && /^[A-Z]{3}$/.test(currency),
    'currency',
    'no es una moneda',
  );
  const extraCents = scaled(extra, 2, MAX_AMOUNT, 'extra');
  check(Array.isArray(debts), 'debts', 'debe ser una lista');
  check(debts.length <= MAX_DEBTS, 'debts', `admite ${MAX_DEBTS} como máximo`);
  const all = debts.map(readDebt);
  check(new Set(all.map((d) => d.id)).size === all.length, 'debts', 'hay un id repetido');

  const simulated = all.filter((d) => d.payment !== null);
  const byId = [...all].sort((a, b) => compare(a.id, b.id));
  const plan = { extra: extraCents, start, maxPaid };
  return {
    rulesVersion: RULES_VERSION,
    currency,
    start,
    extra: units(extraCents),
    scenarios: simulated.length
      ? [
          runScenario('avalanche', [...simulated].sort(costliest), simulated, plan),
          runScenario('snowball', [...simulated].sort(smallest), simulated, plan),
        ]
      : [],
    simulated: simulated.map((d) => ({
      id: d.id,
      balance: units(d.balance),
      frequency: d.frequency,
      monthlyPayment: units(d.payment),
      monthlyRate: d.rate === null ? null : Number(d.rate) / 1e12,
    })),
    obligations: obligationOrder(all),
    excluded: byId
      .filter((d) => d.payment === null)
      .map(({ id }) => ({ id, reason: 'no_payment' })),
    notices: byId.filter((d) => d.payment !== null).flatMap(noticesOf),
    recommendation: null,
  };
}
