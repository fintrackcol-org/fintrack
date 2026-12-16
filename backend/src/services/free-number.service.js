import { withTransaction } from '../config/db.js';
import * as cardsRepo from '../repositories/cards.repository.js';
import { listDebts } from '../repositories/debts.repository.js';
import * as repo from '../repositories/free-number.repository.js';
import { listMembers, listVacasForUser } from '../repositories/vacas.repository.js';
import { shiftMonth } from './analytics.service.js';
import { cardState } from './cards.logic.js';
import { remaining, progress } from './debt-schedule.js';
import { FreeNumberError, freeNumber } from './free-number.logic.js';
import { todayIso } from './insights.service.js';
import { dateInMonth } from './money-plan.service.js';
import { buildDetail } from './vacas.service.js';

/**
 * Fecha de pago habitual del ciclo que sigue a `due` (D11). Se busca a más de 15 días para no tomar
 * como «siguiente» la fecha habitual de un extracto que el banco corrió unos días por un festivo.
 * @param {string} due AAAA-MM-DD
 * @param {number} paymentDay 1-31
 * @returns {string}
 */
function followingDue(due, paymentDay) {
  const month = due.slice(0, 7);
  return [month, shiftMonth(month, 1), shiftMonth(month, 2)]
    .map((m) => dateInMonth(m, paymentDay))
    .filter((d) => Date.parse(d) - Date.parse(due) > 15 * 86_400_000)
    .sort()[0];
}

/**
 * Tarjetas con la reserva única de B12-1 R13 (`cardState`, con el mismo «hoy» de toda la petición).
 * @param {import('pg').PoolClient} client
 * @param {string} userId
 * @param {string} today
 * @returns {Promise<object[]>}
 */
async function readCards(client, userId, today) {
  const out = [];
  for (const card of await cardsRepo.listCards(userId, client)) {
    // Un cliente de transacción no admite dos consultas a la vez: una tras otra.
    const purchases = await cardsRepo.purchasesSince(card.id, userId, client);
    const payments = await cardsRepo.listPayments(card.id, userId, client);
    const s = cardState({ card, purchases, payments, today });
    out.push({
      id: card.id,
      hasStatement: s.reserveBasis !== 'estimated_used',
      remaining: s.reserveAmount,
      used: s.used,
      due: s.nextPaymentDate,
      followingDue: followingDue(s.nextPaymentDate, card.paymentDay),
    });
  }
  return out;
}

/**
 * Lo que falta de cada cuota de las cuentas por pagar sin saldar (con las atrasadas). Una cuenta sin
 * cuotas ni fecha aparta todo lo que falta, sin fecha (D10).
 * @param {import('pg').PoolClient} client
 * @param {string} userId
 * @returns {Promise<Array<{ id: string, amount: number, date: string|null }>>}
 */
async function readDebts(client, userId) {
  const out = [];
  for (const d of await listDebts(userId, client)) {
    if (d.kind !== 'payable' || d.settledAt) continue;
    if (!d.installments && !d.dueDate) {
      const { pending } = progress(d, d.paid);
      if (pending > 0) out.push({ id: d.id, amount: pending, date: null });
      continue;
    }
    for (const c of remaining(d, d.paid))
      out.push({ id: `${d.id}#${c.number}`, amount: c.amount, date: c.date });
  }
  return out;
}

/**
 * Lo que la persona aún debe aportar a cada vaca en grupo (las metas personales no se apartan, D9).
 * @param {import('pg').PoolClient} client
 * @param {string} userId
 * @param {string} today
 * @returns {Promise<object[]>}
 */
async function readVacas(client, userId, today) {
  const out = [];
  for (const vaca of await listVacasForUser(userId, false, client)) {
    const members = await listMembers(vaca.id, client);
    const d = buildDetail({ vaca, members, contributions: [], userId, today });
    out.push({
      id: d.id,
      remaining: d.myRemaining,
      deadline: d.deadline,
      currency: d.currency,
      personal: d.personal,
    });
  }
  return out;
}

/**
 * @param {object} [deps] Dependencias reemplazables en las pruebas.
 * @param {() => Date} [deps.now]
 * @returns {{ getFree: (userId: string) => Promise<object> }}
 */
export function createFreeNumberService(deps = {}) {
  const now = deps.now ?? (() => new Date());

  /**
   * El número libre de la persona (`GET /api/v1/liquidity/free`). Lee todo en una sola foto de solo
   * lectura (R4) con un solo «hoy» en su zona horaria (R3). Si algo falla no hay cifra: lanza
   * `FreeNumberError` (500) sin montos ni nombres (R19, R20).
   * @param {string} userId
   * @returns {Promise<object>}
   */
  async function getFree(userId) {
    let input;
    try {
      input = await withTransaction(
        async (client) => {
          const user = await repo.readUser(client, userId);
          if (!user) throw new FreeNumberError('SOURCE_FAILED');
          let today;
          try {
            today = todayIso(now(), user.timezone ?? 'America/Bogota');
          } catch {
            throw new FreeNumberError('INVALID_DATA'); // zona horaria guardada que no se reconoce (R5)
          }
          const { incomeType, payDays, money } = await repo.readMoney(client, userId, today);
          const windowStart = `${shiftMonth(today.slice(0, 7), -1)}-01`;
          return {
            today,
            currency: user.currency,
            incomeType,
            payDays,
            money,
            commitments: await repo.readCommitments(client, userId),
            expenses: await repo.readExpenses(client, userId, windowStart, today),
            cards: await readCards(client, userId, today),
            debts: await readDebts(client, userId),
            vacas: await readVacas(client, userId, today),
          };
        },
        { snapshot: true },
      );
    } catch (err) {
      // El error original puede traer valores de la base en su mensaje: no se propaga (R19).
      throw err instanceof FreeNumberError ? err : new FreeNumberError('SOURCE_FAILED');
    }
    return freeNumber(input);
  }

  return { getFree };
}

export const { getFree } = createFreeNumberService();
