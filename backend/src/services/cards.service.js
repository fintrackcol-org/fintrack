import { expiryStatus } from './card-expiry.js';
import { pool } from '../config/db.js';
import { AppError } from '../errors/app-error.js';
import * as repo from '../repositories/cards.repository.js';
import { buildClaim, claimKey, keyReused } from '../repositories/idempotency.repository.js';
import { insertTransaction } from '../repositories/transactions.repository.js';
import { findUserById } from '../repositories/users.repository.js';
import { checkTier } from '../validators/cards.validator.js';
import { getTransactionAlert } from './budgets.service.js';
import { bankAdjustment, cardState } from './cards.logic.js';
import { todayIso } from './insights.service.js';
import { t } from '../i18n/index.js';

const LABELS = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'Amex',
  get otra() { return t('Otra'); },
  get clasica() { return t('Clásica'); },
  gold: 'Gold',
  platinum: 'Platinum',
  black: 'Black',
  green: 'Green',
  blue: 'Blue',
};

// Nombre por defecto: "Amex Blue ••1234".
const defaultName = ({ network, tier, last4 }) => `${LABELS[network]} ${LABELS[tier]} ••${last4}`;

const notFound = () => new AppError(404, 'NOT_FOUND', t('Tarjeta no encontrada'));

/**
 * Hoy en la zona horaria del usuario.
 * @param {string} userId
 * @returns {Promise<string>}
 */
async function todayOf(userId) {
  const user = await findUserById(userId);
  return todayIso(new Date(), user?.timezone);
}

/**
 * Arma la tarjeta de la respuesta con lo usado, disponible y próximo pago.
 * @param {import('../repositories/cards.repository.js').CardRecord} card
 * @param {string} today AAAA-MM-DD
 * @param {import('pg').PoolClient} [client] Dentro de una transacción SQL, lee con ella.
 * @returns {Promise<object>}
 */
async function present(card, today, client = undefined) {
  // Un cliente de transacción no admite dos consultas a la vez: con él, una tras otra.
  const [purchases, payments] = client
    ? [await repo.purchasesSince(card.id, card.userId, client), await repo.listPayments(card.id, card.userId, client)]
    : await Promise.all([repo.purchasesSince(card.id, card.userId), repo.listPayments(card.id, card.userId)]);
  const state = cardState({ card, purchases, payments, today });
  return {
    id: card.id,
    name: card.name,
    network: card.network,
    tier: card.tier,
    last4: card.last4,
    limit: card.limit,
    used: state.used,
    available: state.available,
    paymentDay: card.paymentDay,
    cutoffDay: card.cutoffDay,
    statementTotal: state.statementTotal,
    statementDueDate: state.statementDueDate,
    nextPaymentDate: state.nextPaymentDate,
    daysToPayment: state.daysToPayment,
    paidThisCycle: state.paidThisCycle,
    paidDueDate: state.paidDueDate,
    paidAmount: state.paidAmount,
    // B12-2: el estado del ciclo y la reserva (contrato B12-1 V1.1). El servidor es el único que los calcula.
    cycleStatus: state.cycleStatus,
    statementCounts: state.statementCounts,
    cycleTotal: state.cycleTotal,
    cyclePaid: state.cyclePaid,
    cycleRemaining: state.cycleRemaining,
    reserveAmount: state.reserveAmount,
    reserveBasis: state.reserveBasis,
    reminderSentFor: card.reminderSentFor,
    // FT-0065: el vencimiento del plástico ("03/27"), si se sabe, y si ya venció o vence pronto.
    expiryMonth: card.expiryMonth ?? null,
    expiryYear: card.expiryYear ?? null,
    expiry: expiryOf(card, today),
    expiryNotified: card.expiryNotified ?? [],
  };
}

/**
 * @param {{ expiryMonth: number|null, expiryYear: number|null }} card
 * @param {string} today
 * @returns {{ label: string, expired: boolean, soon: boolean }|null} `soon`: vence en 60 días o menos.
 */
function expiryOf(card, today) {
  const status = expiryStatus(card, today);
  return status && { label: status.label, expired: status.expired, soon: !status.expired && status.daysLeft <= 60 };
}

/**
 * Busca la tarjeta del usuario o lanza 404.
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<import('../repositories/cards.repository.js').CardRecord>}
 */
async function owned(id, userId) {
  const card = await repo.findCard(id, userId);
  if (!card) throw notFound();
  return card;
}

/**
 * Ejecuta `fn` y traduce el choque del índice único de últimos 4 en 409 `CARD_EXISTS`.
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function guardDuplicate(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'ux_tarjetas_usuario_ultimos4') {
      throw new AppError(409, 'CARD_EXISTS', t('Ya tienes una tarjeta con esos últimos 4 dígitos'));
    }
    throw err;
  }
}

/**
 * @param {string} userId
 * @returns {Promise<object[]>}
 */
export async function list(userId) {
  const [cards, today] = await Promise.all([repo.listCards(userId), todayOf(userId)]);
  return Promise.all(cards.map((c) => present(c, today)));
}

/**
 * @param {string} userId
 * @param {string} id
 * @returns {Promise<object>}
 */
export async function get(userId, id) {
  return present(await owned(id, userId), await todayOf(userId));
}

/**
 * Crea la tarjeta; la deuda base es lo usado hoy (cupo − disponible).
 * @param {string} userId
 * @param {ReturnType<import('../validators/cards.validator.js').parseNewCard>} input
 * @returns {Promise<object>}
 */
export async function create(userId, input) {
  const { available, ...data } = input;
  const card = await guardDuplicate(() =>
    repo.insertCard({
      ...data,
      userId,
      name: data.name ?? defaultName(data),
      debtBase: Math.round((data.limit - available) * 100) / 100,
    }),
  );
  return present(card, await todayOf(userId));
}

/**
 * Edita la tarjeta. Cambiar el cupo conserva `debtBase`, pero no puede quedar bajo lo usado.
 * @param {string} userId
 * @param {string} id
 * @param {object} changes
 * @returns {Promise<object>}
 */
export async function update(userId, id, changes) {
  const card = await owned(id, userId);
  const today = await todayOf(userId);
  const details = [];
  if (changes.network || changes.tier) {
    checkTier(changes.network ?? card.network, changes.tier ?? card.tier, details);
  }
  if (changes.limit !== undefined) {
    const { used } = await present(card, today);
    if (changes.limit < used) {
      details.push({ field: 'limit', problem: t('No puede ser menor que lo que ya usas') });
    }
  }
  if (details.length > 0) throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), details);
  // Un nombre que sigue siendo el de por defecto se rehace con los datos nuevos.
  if (changes.name === undefined && card.name === defaultName(card)) {
    changes = { ...changes, name: defaultName({ ...card, ...changes }) };
  }
  // Con otra fecha de vencimiento se vuelve a poder avisar (FT-0065).
  if (changes.expiryMonth !== undefined && (changes.expiryMonth !== card.expiryMonth || changes.expiryYear !== card.expiryYear)) {
    changes = { ...changes, expiryNotified: [] };
  }
  const updated = await guardDuplicate(() => repo.updateCard(id, userId, changes));
  if (!updated) throw notFound();
  return present(updated, today);
}

/**
 * Borrado lógico; los gastos conservan su `tarjeta_id`.
 * @param {string} userId
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function remove(userId, id) {
  if (!(await repo.softDeleteCard(id, userId))) throw notFound();
}

/**
 * Registra un pago (hoy por defecto) y devuelve la tarjeta recalculada. Con `Idempotency-Key` la
 * llave se reclama en la misma transacción que el pago: repetirla no paga otra vez y responde la
 * tarjeta como está, con `payment: null` y `replayed: true`. La tarjeta se bloquea y la respuesta se
 * arma antes del COMMIT (B12-1 R15): un «Actualizar con el banco» a la vez espera y no mezcla estados.
 * @param {string} userId
 * @param {string} id
 * @param {{ amount: number, date?: string }} input
 * @param {string|null} [idempotencyKey]
 * @returns {Promise<{ payment: object|null, card: object, replayed: boolean }>}
 * @throws {AppError} 409 `IDEMPOTENCY_KEY_REUSED` si la llave ya se usó con otros datos.
 */
export async function pay(userId, id, input, idempotencyKey = null) {
  await owned(id, userId);
  const today = await todayOf(userId);
  if (input.date > today) {
    throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [
      { field: 'date', problem: t('No puede ser una fecha futura') },
    ]);
  }
  const claim = buildClaim('cards.payment', idempotencyKey, { card: id, ...input });
  const client = await pool.connect();
  let payment = null;
  let result;
  try {
    await client.query('BEGIN');
    const locked = await repo.findCard(id, userId, { client, lock: true });
    if (!locked) throw notFound();
    const outcome = claim ? await claimKey(client, userId, claim) : 'applied';
    if (outcome === 'reused') throw keyReused();
    if (outcome === 'applied') {
      payment = await repo.insertPayment(
        { userId, cardId: id, amount: input.amount, date: input.date ?? today },
        client,
      );
    }
    result = await present(locked, today, client);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  return { payment, card: result, replayed: payment === null };
}

/**
 * Borra un pago.
 * @param {string} userId
 * @param {string} id
 * @param {string} paymentId
 * @returns {Promise<void>}
 */
export async function removePayment(userId, id, paymentId) {
  await owned(id, userId);
  if (!(await repo.softDeletePayment(paymentId, id, userId))) {
    throw new AppError(404, 'NOT_FOUND', t('Pago no encontrado'));
  }
}

/**
 * Ajusta la tarjeta a lo que dice el banco. Si el banco cobra más, crea el gasto de cargos; el gasto,
 * el ajuste y la nueva base van en una sola transacción SQL, y la base es la hora de esa transacción
 * (`created_at` del gasto no es posterior; se pasa como texto para no perder los microsegundos), así que el gasto no se cuenta dos veces.
 * @param {string} userId
 * @param {string} id
 * @param {{ available: number, statementTotal?: number, statementDueDate?: string }} input
 * @returns {Promise<{ card: object, chargeTransaction: object|null }>}
 */
export async function syncWithBank(userId, id, input) {
  const card = await owned(id, userId);
  const today = await todayOf(userId);
  if (input.available > card.limit) {
    throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [
      { field: 'available', problem: t('No puede ser mayor que el cupo') },
    ]);
  }
  const client = await pool.connect();
  let rebased;
  let charge = null;
  try {
    await client.query('BEGIN');
    // Con la tarjeta bloqueada y lo usado leído después del bloqueo: dos ajustes a la vez (celular y
    // web) no crean dos «Cargos del banco»; el segundo ya ve la base nueva y su diferencia es 0.
    const locked = await repo.findCard(id, userId, { client, lock: true });
    if (!locked) throw notFound();
    const { used } = await present(locked, today, client);
    const { difference, newDebtBase } = bankAdjustment({
      used,
      limit: locked.limit,
      available: input.available,
    });
    if (difference > 0) {
      charge = await insertTransaction(
        {
          userId,
          amount: difference,
          description: t('Cargos del banco · {name}', { name: card.name }),
          type: 'gasto',
          date: today,
          category: 'otros',
          source: 'manual',
          card: id,
          installments: 1,
        },
        client,
      );
    }
    if (difference !== 0) {
      await repo.insertAdjustment(
        { userId, cardId: id, difference, transactionId: charge?.id },
        client,
      );
    }
    // now() es la hora en que empezó la transacción: si esta esperó el bloqueo, puede ser anterior a la
    // base que dejó el otro ajuste. La base nunca retrocede, o su «Cargos del banco» se contaría otra vez (FI-28).
    // Tampoco queda antes de un pago que ya se leyó en lo usado (B12-2): ese pago no se restaría dos veces.
    const { rows } = await client.query(
      `SELECT GREATEST(now(), base_at,
         (SELECT max(created_at) FROM pagos_tarjeta WHERE tarjeta_id = $1))::text AS now
       FROM tarjetas WHERE id = $1`,
      [id],
    );
    rebased = await repo.rebaseCard(
      id,
      userId,
      {
        debtBase: newDebtBase,
        baseAt: rows[0].now,
        statementTotal: input.statementTotal,
        statementDueDate: input.statementDueDate,
      },
      client,
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  // Los cargos del banco son un gasto más: avisa si el presupuesto llegó al 80 % o se pasó.
  if (charge) {
    await getTransactionAlert(userId, charge).catch((err) => {
      console.error(`No se pudo revisar el presupuesto al sincronizar la tarjeta (${err.message})`);
    });
  }
  return { card: await present(rebased, today), chargeTransaction: charge };
}

/**
 * @param {string} userId
 * @param {string} id
 * @returns {Promise<object[]>}
 */
export async function movements(userId, id) {
  await owned(id, userId);
  return repo.listMovements(id, userId);
}
