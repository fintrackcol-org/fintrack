import { AppError } from '../errors/app-error.js';
import { parseGuestFree } from '../validators/money-profile.validator.js';
import { shiftMonth } from './analytics.service.js';
import { FreeNumberError, freeNumber, guestMoney } from './free-number.logic.js';
import { legacyIncomeType } from './income.logic.js';
import { todayIso } from './insights.service.js';
import { evaluarPerfil } from './perfil-inicial.service.js';

const TIME_ZONE = 'America/Bogota';

/**
 * El número libre de un invitado (`POST /api/v1/liquidity/free/guest`, contrato B04-1 V1.4 §5.6): el
 * mismo cálculo de una cuenta con lo que manda el celular. No lee ni escribe la base y no guarda nada.
 * @param {unknown} body
 * @param {Date} [now] Reemplazable en las pruebas; nunca viene del cliente.
 * @returns {object} La misma respuesta de `GET /api/v1/liquidity/free`, más `firstStep` (B02-7).
 * @throws {AppError} 400 o 422 `VALIDATION_ERROR`.
 */
export function guestFree(body, now = new Date()) {
  try {
    const today = todayIso(now, TIME_ZONE);
    const { balance, balancePendingMs, commitments, sources, expenses, answers } = parseGuestFree(
      body,
      today,
    );
    // La cuenta guarda un solo pago por nombre, sin distinguir mayúsculas: gana el primero.
    const byName = new Map();
    for (const c of commitments) {
      const key = c.name.toLowerCase();
      if (!byName.has(key)) byName.set(key, c);
    }
    const windowStart = `${shiftMonth(today.slice(0, 7), -1)}-01`;
    const result = freeNumber({
      today,
      currency: 'COP',
      ...legacyIncomeType(sources),
      money: guestMoney({
        balance,
        balancePendingMs,
        balanceOn: todayIso(new Date(now.getTime() - balancePendingMs), TIME_ZONE),
        today,
        entries: expenses,
      }),
      commitments: [...byName.values()].map((c, i) => ({
        ...c,
        id: String(i),
        amount: c.amount.toFixed(2),
      })),
      expenses: expenses
        .filter((e) => e.type === 'gasto' && e.date >= windowStart && e.date <= today)
        .map((e) => ({ amount: e.amount.toFixed(2), description: e.description, date: e.date })),
    });
    const { usuallyEnough = null, debts = null, improveFirst = null } = answers;
    const { primerPaso } = evaluarPerfil({
      usuallyEnough,
      debts,
      improveFirst,
      pagosAnotados: byName.size,
      fuentes: sources.map((s) => s.kind),
      faltante: result.shortfall,
    });
    return { ...result, firstStep: primerPaso };
  } catch (err) {
    // Un error inesperado podría traer datos de la persona en su mensaje: no se propaga (§5.6, registros).
    throw err instanceof AppError || err instanceof FreeNumberError
      ? err
      : new FreeNumberError('SOURCE_FAILED');
  }
}
