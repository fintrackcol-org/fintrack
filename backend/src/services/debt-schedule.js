// Calendario de cuotas y avance de una cuenta con abonos (FT-0064). Lógica pura: sin base de datos,
// para probarla sola. Los montos van en pesos con centavos (numeric(12,2)).

/** `frequency` de la API → `frecuencia` en la base, y al revés. */
export const FREQUENCY_TO_DB = { weekly: 'semanal', biweekly: 'quincenal', monthly: 'mensual' };
export const FREQUENCY_FROM_DB = { semanal: 'weekly', quincenal: 'biweekly', mensual: 'monthly' };

const cents = (n) => Math.round(n * 100) / 100;

/** Monedas que se pagan sin centavos: las de 0 decimales en ISO 4217 y el peso colombiano. */
const WHOLE_UNITS = new Set(['COP', 'CLP', 'PYG', 'JPY', 'KRW', 'VND', 'XAF']);

/**
 * Suma `k` periodos a una fecha. Quincenal son 15 días, como se paga en Colombia; mensual es el
 * mismo día del mes siguiente, o el último día si ese mes es más corto (31 de enero → 28 de febrero).
 * @param {string} date AAAA-MM-DD
 * @param {'weekly'|'biweekly'|'monthly'} frequency
 * @param {number} k
 * @returns {string} AAAA-MM-DD
 */
export function addPeriods(date, frequency, k) {
  const [y, m, d] = date.split('-').map(Number);
  if (frequency === 'monthly') {
    const target = new Date(Date.UTC(y, m - 1 + k, 1));
    const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(d, last));
    return target.toISOString().slice(0, 10);
  }
  const days = frequency === 'weekly' ? 7 : 15;
  return new Date(Date.UTC(y, m - 1, d + days * k)).toISOString().slice(0, 10);
}

/**
 * @param {number} amount
 * @param {number} installments
 * @returns {boolean} Si alcanza para al menos un centavo por cuota: con menos salen cuotas de 0 (B20-2b).
 */
export const hasCentPerInstallment = (amount, installments) => Math.round(amount * 100) >= installments;

/**
 * Las cuotas de una cuenta: el monto se reparte en partes iguales y la última absorbe la diferencia.
 * En monedas sin centavos (COP) las cuotas van en unidades enteras: 20.000.000 en 3 son 6.666.666,
 * 6.666.666 y 6.666.668, y no 6.666.666,66.
 * @param {{ amount: number, installments: number, frequency: string, firstDueDate: string, currency?: string }} plan
 * @returns {{ number: number, date: string, amount: number }[]}
 */
export function schedule({ amount, installments, frequency, firstDueDate, currency }) {
  // Si el monto no alcanza para una unidad por cuota (300 pesos en 360), se reparte con centavos.
  const per = WHOLE_UNITS.has(currency) && amount >= installments ? 1 : 100;
  // En unidades enteras: (414 / 360) * 100 da 114,999… y truncarlo dejaba 1,14 en vez de 1,15 (B20-2b).
  const each = Math.floor(Math.round(amount * per) / installments) / per;
  return Array.from({ length: installments }, (_, i) => ({
    number: i + 1,
    date: addPeriods(firstDueDate, frequency, i),
    amount: i === installments - 1 ? cents(amount - each * (installments - 1)) : each,
  }));
}

/**
 * Cuánto se ha pagado, cuánto falta y cuál es la próxima cuota. Los abonos se aplican en orden:
 * primero cubren la cuota 1, luego la 2… Un abono parcial deja la cuota "en curso" con lo que falta.
 * @param {{ amount: number, installments?: number|null, frequency?: string|null, firstDueDate?: string|null, dueDate?: string|null }} debt
 * @param {number} paid Suma de los abonos.
 * @returns {{ paid: number, pending: number, paidInstallments: number, next: { number: number, date: string, amount: number }|null }}
 */
export function progress(debt, paid) {
  const total = cents(paid);
  const pending = Math.max(0, cents(debt.amount - total));
  if (!debt.installments) {
    return {
      paid: total,
      pending,
      paidInstallments: 0,
      next: pending > 0 && debt.dueDate ? { number: 1, date: debt.dueDate, amount: pending } : null,
    };
  }
  let left = total;
  let paidInstallments = 0;
  let next = null;
  for (const cuota of schedule({ ...debt, installments: debt.installments })) {
    if (left >= cuota.amount - 0.004) {
      left = cents(left - cuota.amount);
      paidInstallments += 1;
      continue;
    }
    next = { ...cuota, amount: cents(cuota.amount - left) };
    break;
  }
  return { paid: total, pending, paidInstallments, next };
}

/**
 * Lo que falta pagar, cuota por cuota: la próxima con lo que le falta y las siguientes completas.
 * A fecha fija es una sola, lo pendiente en la fecha límite; sin fecha, nada. Para el calendario,
 * la liquidez y los avisos, que antes usaban el monto total (FT-0064).
 * @param {{ amount: number, installments?: number|null, frequency?: string|null, firstDueDate?: string|null, dueDate?: string|null }} debt
 * @param {number} paid Suma de los abonos.
 * @returns {{ number: number, date: string, amount: number }[]}
 */
export function remaining(debt, paid) {
  const { next } = progress(debt, paid);
  if (!next) return [];
  return debt.installments ? [next, ...schedule(debt).slice(next.number)] : [next];
}
