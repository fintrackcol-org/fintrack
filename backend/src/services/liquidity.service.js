import { listMovements } from '../repositories/analytics.repository.js';
import * as repo from '../repositories/money-profile.repository.js';
import { daysInMonth } from './analytics.service.js';
import { list as listCards } from './cards.service.js';
import { list as listDebts } from './debts.service.js';
import { remaining } from './debt-schedule.js';
import { todayIso } from './insights.service.js';
import { addDays, projectLiquidity } from './liquidity.logic.js';
import { getPlan, pendingCommitments } from './money-plan.service.js';
import { listSources } from '../repositories/income-sources.repository.js';
import { expectedIncome } from './income.service.js';
import { list as listVacas } from './vacas.service.js';
import { currencyDigits, formatMoney, t } from '../i18n/index.js';

/** Días que se proyectan si no se piden otros. */
export const DEFAULT_DAYS = 45;
export const MAX_DAYS = 90;

const money = { format: (n) => formatMoney(n, { digits: currencyDigits() }) };

/**
 * @param {string} from AAAA-MM-DD
 * @param {string} to AAAA-MM-DD
 * @returns {number} Días entre las dos fechas.
 */
function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * @param {object} [deps] Dependencias reemplazables en las pruebas.
 * @param {() => Date} [deps.now]
 * @param {typeof listSources} [deps.listSources] Fuentes de ingreso (FT-0060).
 * @param {typeof expectedIncome} [deps.expectedIncome] Plata esperada entre dos fechas (FT-0060).
 * @returns {{ getLiquidity: (userId: string, days?: number) => Promise<object> }}
 */
export function createLiquidityService(deps = {}) {
  const now = deps.now ?? (() => new Date());
  const listIncomeSources = deps.listSources ?? listSources;
  const expectedIncomeOf = deps.expectedIncome ?? expectedIncome;

  /**
   * Proyección de la plata del usuario (FT-0059). Toma la plata de hoy y el gasto normal de Mi
   * plata y resta compromisos, tarjetas, vacas y cuentas por pagar con fecha. Es conservadora: lo
   * que le deben no cuenta, y lo que espera recibir (fuentes de FT-0060) entra solo con el valor de
   * un mes flaco. Sin fuentes de ingreso, con fecha fija de pago proyecta hasta la víspera del
   * próximo pago (después entra plata que no sabemos cuánto es).
   * @param {string} userId
   * @param {number} [requestedDays]
   * @returns {Promise<object>} `{ ready: false }` si Mi plata no está configurada.
   */
  async function getLiquidity(userId, requestedDays = DEFAULT_DAYS) {
    const today = todayIso(now());
    const month = today.slice(0, 7);
    const [plan, profile, commitments, monthMovements, vacas, cardList, debts] = await Promise.all([
      getPlan(userId),
      repo.findProfile(userId),
      repo.listCommitments(userId),
      listMovements(userId, {
        from: `${month}-01`,
        to: `${month}-${String(daysInMonth(month)).padStart(2, '0')}`,
      }),
      listVacas(userId),
      listCards(userId),
      listDebts(userId),
    ]);
    if (!plan.ready) return { ready: false, today };

    const assumptions = [];
    let horizonDays = Math.min(requestedDays, MAX_DAYS);

    // Ingreso esperado de FT-0060: solo con el valor de un mes flaco y marcado como "esperado".
    // Si no hay fuentes de ingreso (o no se pudieron leer), el motor sigue en modo conservador.
    const sources = await listIncomeSources(userId).catch(() => []);
    let inflows = [];
    if (sources.length > 0) {
      const names = new Map(sources.map((s) => [s.id, s.name]));
      const expected = await expectedIncomeOf(userId, addDays(today, 1), addDays(today, horizonDays)).catch(
        () => null,
      );
      if (expected) {
        inflows = expected
          .filter((e) => e.date !== null && e.amount > 0)
          .map((e) => ({
            date: e.date,
            amount: e.amount,
            kind: 'esperado',
            name: names.get(e.sourceId) ?? t('Ingreso esperado'),
            id: e.sourceId,
            sure: e.sure,
          }));
        if (expected.some((e) => e.date === null)) {
          assumptions.push(t('Lo que te entra sin fecha fija (proyectos, ventas sueltas) no lo contamos.'));
        }
      }
    }

    if (inflows.length > 0) {
      assumptions.push(
        t('Contamos lo que esperas recibir con el valor de un mes flaco: si te entra más, mejor.'),
      );
    } else if (profile?.incomeType === 'fecha_fija' && plan.nextPay) {
      horizonDays = Math.min(horizonDays, Math.max(1, daysBetween(today, plan.nextPay) - 1));
      assumptions.push(
        t('Proyectamos hasta la víspera de tu próximo pago ({nextPay}): no sumamos lo que te van a pagar.', { nextPay: plan.nextPay }),
      );
    } else {
      assumptions.push(t('No contamos ingresos futuros: solo la plata que ya tienes.'));
    }
    if (plan.pace === null) {
      assumptions.push(
        t('Aún no hay 14 días de movimientos: solo restamos tus pagos, no tu gasto de cada día.'),
      );
    }

    const until = addDays(today, horizonDays + 1);
    const expenses = monthMovements.filter((m) => m.type === 'gasto');
    const outflows = [
      // Lo que falta de cada cobro, con la misma regla R9 que el plan y el calendario.
      ...pendingCommitments({ commitments, expenses, today, until }).map((p) => ({
        date: p.date,
        amount: p.amount,
        kind: 'compromiso',
        name: p.name,
        id: p.id,
      })),
      ...cardList
        // B12-2: lo que se aparta es la reserva (lo que falta del extracto, o lo usado sin extracto).
        .filter((c) => c.reserveAmount > 0 && c.nextPaymentDate < until)
        .map((c) => ({
          date: c.nextPaymentDate,
          amount: c.reserveAmount,
          kind: 'card',
          name: c.name,
          id: c.id,
        })),
      ...vacas
        .filter((v) => v.deadline && v.myRemaining > 0 && v.deadline < until)
        .map((v) => ({
          date: v.deadline,
          amount: v.myRemaining,
          kind: 'vaca',
          name: v.name,
          id: v.id,
        })),
      // Cada cuota que falta en su fecha, no el total de la cuenta (FT-0064).
      ...debts.items
        .filter((d) => d.kind === 'payable' && !d.settledAt)
        .flatMap((d) =>
          remaining(d, d.paid ?? 0).map((c) => ({ date: c.date, amount: c.amount, kind: 'deuda', name: d.person, id: d.id })),
        )
        .filter((p) => p.date < until),
    ];

    const receivable = debts.totals.receivable;
    if (receivable > 0) {
      assumptions.push(
        t('No contamos lo que te deben ({receivable}): si te pagan, te alcanza más.', { receivable: money.format(receivable) }),
      );
    }

    const projection = projectLiquidity({
      today,
      money: plan.money,
      pace: plan.pace,
      outflows,
      inflows,
      horizonDays,
    });
    return {
      ready: true,
      today,
      money: plan.money,
      pace: plan.pace,
      until: addDays(today, horizonDays),
      ...projection,
      receivable,
      assumptions,
    };
  }

  return { getLiquidity };
}

export const { getLiquidity } = createLiquidityService();
