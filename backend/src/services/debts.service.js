import { pool, withTransaction } from '../config/db.js';
import { AppError } from '../errors/app-error.js';
import * as repo from '../repositories/debts.repository.js';
import { buildClaim, claimKey, findResult, keyReused, rememberResult } from '../repositories/idempotency.repository.js';
import * as reminders from '../repositories/reminder-configs.repository.js';
import { findTransaction, insertTransaction } from '../repositories/transactions.repository.js';
import { deleteCommitment } from '../repositories/money-profile.repository.js';
import { findUserById } from '../repositories/users.repository.js';
import { todayIso } from './insights.service.js';
import { hasCentPerInstallment, progress } from './debt-schedule.js';
import { t } from '../i18n/index.js';
import { checkPrincipal } from '../validators/debts.validator.js';

// Cuentas personales por cobrar y por pagar (FT-0046). Son una lista para recordar: no tocan
// Mi plata. Solo al saldarlas, si el usuario quiere, se crea el ingreso o el gasto.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new AppError(404, 'NOT_FOUND', t('Cuenta no encontrada'));
/** Así se llaman las cuentas personales en el motor de recordatorios (FT-0063). */
export const DEBT_REMINDER_TYPE = 'cuenta';
const alreadySettled = () => new AppError(409, 'ALREADY_SETTLED', t('Esta cuenta ya está saldada'));

/**
 * El movimiento que se crea al saldar: cobrar es un ingreso; pagar, un gasto. Van en "Otros"
 * porque no se sabe en qué era el préstamo; el usuario puede cambiar la categoría después.
 * @param {{ kind: 'receivable'|'payable', person: string }} debt
 * @returns {{ type: 'ingreso'|'gasto', category: string, description: string }}
 */
export function settlementMovement({ kind, person }) {
  return kind === 'receivable'
    ? { type: 'ingreso', category: 'otros_ingresos', description: t('{person} me pagó', { person }) }
    : { type: 'gasto', category: 'otros', description: t('Le pagué a {person}', { person }) };
}

/**
 * El movimiento de un abono (FT-0064): como el de saldar, pero dice que fue un abono.
 * @param {{ kind: 'receivable'|'payable', person: string }} debt
 * @returns {{ type: 'ingreso'|'gasto', category: string, description: string }}
 */
export function paymentMovement({ kind, person }) {
  return kind === 'receivable'
    ? { type: 'ingreso', category: 'otros_ingresos', description: t('Abono de {person}', { person }) }
    : { type: 'gasto', category: 'otros', description: t('Abono a {person}', { person }) };
}

/**
 * La cuenta como la devuelve la API: con lo pagado, lo pendiente, las cuotas pagadas, la próxima
 * cuota y sus abonos (FT-0064).
 * @param {import('../repositories/debts.repository.js').DebtRecord} debt
 * @param {import('../repositories/debts.repository.js').PaymentRecord[]} [payments]
 * @returns {object}
 */
export function present(debt, payments = []) {
  const p = progress(debt, debt.paid ?? 0);
  return {
    ...debt,
    paid: p.paid,
    pending: debt.settledAt ? 0 : p.pending,
    paidInstallments: p.paidInstallments,
    nextInstallment: debt.settledAt ? null : p.next,
    payments: payments.map(({ debtId: _debtId, ...payment }) => payment),
  };
}

/**
 * Suma lo pendiente de cada lado (lo saldado no cuenta).
 * @param {import('../repositories/debts.repository.js').DebtRecord[]} items
 * @returns {{ receivable: number, payable: number }}
 */
export function pendingTotals(items) {
  const totals = { receivable: 0, payable: 0 };
  // Lo pendiente es el monto menos los abonos (FT-0064).
  for (const d of items) if (!d.settledAt) totals[d.kind] += d.amount - (d.paid ?? 0);
  totals.receivable = Math.round(totals.receivable * 100) / 100;
  totals.payable = Math.round(totals.payable * 100) / 100;
  return totals;
}

/**
 * @param {string} userId
 * @returns {Promise<{ items: object[], totals: { receivable: number, payable: number } }>}
 */
export async function list(userId) {
  const debts = await repo.listDebts(userId);
  const ids = debts.map((d) => d.id);
  const configs = await reminders.findReminderConfigs(DEBT_REMINDER_TYPE, ids);
  const payments = await repo.listPayments(userId, ids);
  const items = debts.map((d) => ({ ...present(d, payments.get(d.id)), reminder: configs.get(d.id) }));
  return { items, totals: pendingTotals(debts) };
}

/**
 * Guarda el bloque "Avisarme" si vino y devuelve la cuenta con el que quedó.
 * @param {string} userId
 * @param {import('../repositories/debts.repository.js').DebtRecord} debt
 * @param {import('../validators/reminders.validator.js').ReminderConfig} [reminder]
 * @returns {Promise<object>}
 */
async function withReminder(userId, debt, reminder) {
  if (reminder) await reminders.saveReminderConfig(userId, DEBT_REMINDER_TYPE, debt.id, reminder);
  const configs = await reminders.findReminderConfigs(DEBT_REMINDER_TYPE, [debt.id]);
  const payments = await repo.listPayments(userId, [debt.id]);
  return { ...present(debt, payments.get(debt.id)), reminder: configs.get(debt.id) };
}

/**
 * Con cuotas, la fecha límite es la de la próxima cuota pendiente: así el motor de avisos (FT-0063)
 * avisa cada cuota con la anticipación elegida. Se recalcula al crear, editar o abonar.
 * @param {string} userId
 * @param {import('../repositories/debts.repository.js').DebtRecord} debt
 * @param {import('pg').Pool|import('pg').PoolClient} [client]
 * @returns {Promise<import('../repositories/debts.repository.js').DebtRecord>}
 */
async function syncNextDueDate(userId, debt, client = pool) {
  if (!debt.installments) return debt;
  const next = progress(debt, debt.paid ?? 0).next;
  if (!next || next.date === debt.dueDate) return debt;
  return (await repo.updateDebt(debt.id, userId, { dueDate: next.date }, client)) ?? debt;
}

/**
 * Con cuotas, la fecha que llega como `dueDate` es la de la primera cuota.
 * @param {object} input
 * @returns {object}
 */
function withFirstDueDate(input) {
  if (input.installments) return { ...input, firstDueDate: input.dueDate };
  if (input.installments === null) return { ...input, frequency: null, firstDueDate: null };
  return input;
}

/** Origen de los avisos de los compromisos de Mi plata (ver money-profile.service.js). */
const COMMITMENT_REMINDER_TYPE = 'compromiso';

/**
 * Crea la cuenta. Con `replacesCommitmentId` (una cuota que el usuario tenía como pago fijo), en la
 * misma transacción borra ese compromiso y su "Avisarme", solo si es suyo: así la cuota no se resta
 * dos veces en Mi plata. Si ya no existe (un reintento), se ignora.
 *
 * Con `Idempotency-Key`, repetirla (doble toque, respuesta perdida) no crea otra cuenta: responde la
 * que creó la primera, con `replayed: true`.
 * @param {string} userId
 * @param {ReturnType<import('../validators/debts.validator.js').parseNewDebt>} input
 * @param {string|null} [idempotencyKey]
 * @returns {Promise<object>} La cuenta, con `replacedCommitmentId` (el compromiso borrado o `null`).
 * @throws {AppError} 409 `IDEMPOTENCY_KEY_REUSED` si la llave ya se usó con otros datos.
 */
export async function create(userId, { reminder, replacesCommitmentId = null, ...input }, idempotencyKey = null) {
  const claim = buildClaim('debts.create', idempotencyKey, { reminder, replacesCommitmentId, ...input });
  const { debt, replacedCommitmentId, replayed } = await withTransaction(async (client) => {
    const outcome = claim ? await claimKey(client, userId, claim) : 'applied';
    if (outcome === 'reused') throw keyReused();
    if (outcome === 'replayed') {
      const first = await findResult(client, userId, claim);
      const found = first && (await repo.findDebt(first, userId, client));
      if (!found) throw notFound(); // la primera cuenta ya se borró
      return { debt: found, replacedCommitmentId: null, replayed: true };
    }
    const inserted = await repo.insertDebt({ userId, ...withFirstDueDate(input) }, client);
    if (claim) await rememberResult(client, userId, claim, inserted.id);
    let replaced = null;
    if (replacesCommitmentId && (await deleteCommitment(replacesCommitmentId, userId, client))) {
      await reminders.deleteReminderConfig(COMMITMENT_REMINDER_TYPE, replacesCommitmentId, client);
      replaced = replacesCommitmentId;
    }
    return { debt: inserted, replacedCommitmentId: replaced, replayed: false };
  });
  if (replayed) return { ...(await withReminder(userId, debt)), replacedCommitmentId, replayed };
  return { ...(await withReminder(userId, debt, reminder)), replacedCommitmentId, replayed };
}

/**
 * Edita una cuenta pendiente; una saldada ya no se edita (409).
 * @param {string} userId
 * @param {string} id
 * @param {object} changes
 * @param {object} [changes.reminder] Bloque Avisarme (FT-0063).
 * @returns {Promise<object>}
 */
export async function update(userId, id, { reminder, ...changes }) {
  if (!UUID_RE.test(id)) throw notFound();
  const updated = await withTransaction(async (client) => {
    // Con la cuenta bloqueada, como en `addPayment`: un abono que entra a la vez no puede dejar el
    // monto nuevo por debajo de lo abonado (RIN-010).
    await client.query('SELECT 1 FROM cuentas_personales WHERE id = $1 AND usuario_id = $2 FOR UPDATE', [id, userId]);
    // Un monto que no pasa de lo abonado deja la cuenta sin nada pendiente y sin poder saldarse.
    if (changes.amount !== undefined) {
      const paid = (await repo.findDebt(id, userId, client))?.paid ?? 0;
      if (paid > 0 && changes.amount <= paid) {
        throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [
          { field: 'amount', problem: t('Tiene que ser mayor que lo que ya se abonó ({paid})', { paid }) },
        ]);
      }
    }
    const row = await repo.updateDebt(id, userId, withFirstDueDate(changes), client);
    // Al editar puede llegar solo el monto o solo las cuotas: se revisa con la fila ya guardada (B20-2b).
    if (row?.installments && !hasCentPerInstallment(row.amount, row.installments)) {
      throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [
        { field: 'amount', problem: t('Muy poco para tantas cuotas: cada cuota debe ser de al menos 0,01') },
      ]);
    }
    // Igual con la tasa y el saldo de capital, que pueden llegar por separado (B20-17).
    const details = [];
    if (row) checkPrincipal(row, details);
    if (details.length > 0) throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), details);
    return row && syncNextDueDate(userId, row, client);
  });
  if (updated) return withReminder(userId, updated, reminder);
  throw (await repo.findDebt(id, userId)) ? alreadySettled() : notFound();
}

/**
 * @param {string} userId
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function remove(userId, id) {
  if (!UUID_RE.test(id) || !(await repo.deleteDebt(id, userId))) throw notFound();
  await reminders.deleteReminderConfig(DEBT_REMINDER_TYPE, id);
}

/**
 * Salda la cuenta. Si `createTransaction`, crea el ingreso o el gasto en la misma transacción SQL,
 * así nunca queda saldada sin su movimiento ni con dos movimientos si se toca dos veces.
 * @param {string} userId
 * @param {string} id
 * @param {{ createTransaction: boolean, date?: string }} input
 * @returns {Promise<{ debt: object, transaction: object|null }>}
 */
export async function settle(userId, id, input) {
  const debt = UUID_RE.test(id) && (await repo.findDebt(id, userId));
  if (!debt) throw notFound();
  if (debt.settledAt) throw alreadySettled();
  const user = await findUserById(userId);
  const today = todayIso(new Date(), user?.timezone);
  if (input.date && input.date > today) {
    throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [
      { field: 'date', problem: t('No puede ser una fecha futura') },
    ]);
  }

  return withTransaction(async (client) => {
    // Bloquea la cuenta y la vuelve a leer: lo abonado se mide con la cuenta quieta. Si entra un abono
    // a la vez, el movimiento al saldar es solo lo que de verdad faltaba (RIN-010).
    await client.query('SELECT 1 FROM cuentas_personales WHERE id = $1 FOR UPDATE', [id]);
    const locked = await repo.findDebt(id, userId, client);
    if (!locked) throw notFound();
    if (locked.settledAt) throw alreadySettled(); // otra petición la saldó mientras tanto
    const inserted = input.createTransaction
      ? await insertTransaction(
          {
            userId,
            // Lo que falta: los abonos ya quedaron registrados (FT-0064).
            amount: Math.round((locked.amount - (locked.paid ?? 0)) * 100) / 100,
            date: input.date ?? today,
            source: 'manual',
            ...settlementMovement(locked),
          },
          client,
        )
      : null;
    const settled = await repo.markSettled({ id, userId, transactionId: inserted?.id ?? null }, client);
    if (!settled) throw alreadySettled();
    // Se lee otra vez para que salga con su vínculo (`link`): ya no se edita desde Movimientos.
    const transaction = inserted ? await findTransaction(inserted.id, userId, client) : null;
    return { debt: present(settled), transaction };
  });
}

const futureDate = () =>
  new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [{ field: 'date', problem: t('No puede ser una fecha futura') }]);

/**
 * Registra un abono (FT-0064). No puede pasar de lo pendiente. Si con él se completa la cuenta,
 * queda saldada; si no, la fecha límite pasa a la próxima cuota. Todo en una transacción SQL, junto
 * con el ingreso o el gasto del abono si se pide.
 *
 * Con `Idempotency-Key` la llave se reclama primero, en la misma transacción: repetirla no abona ni
 * anota el movimiento otra vez (aunque la cuenta ya haya quedado saldada) y responde la cuenta como
 * está, con `payment` y `transaction` en `null` y `replayed: true`.
 * @param {string} userId
 * @param {string} id
 * @param {{ amount: number, date?: string, createTransaction: boolean }} input
 * @param {string|null} [idempotencyKey]
 * @returns {Promise<{ debt: object, payment: object|null, transaction: object|null, replayed: boolean }>}
 * @throws {AppError} 409 `IDEMPOTENCY_KEY_REUSED` si la llave ya se usó con otros datos.
 */
export async function addPayment(userId, id, input, idempotencyKey = null) {
  const found = UUID_RE.test(id) && (await repo.findDebt(id, userId));
  if (!found) throw notFound();
  const user = await findUserById(userId);
  const today = todayIso(new Date(), user?.timezone);
  const claim = buildClaim('debts.payment', idempotencyKey, { debt: id, ...input });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const outcome = claim ? await claimKey(client, userId, claim) : 'applied';
    if (outcome === 'reused') throw keyReused();
    if (outcome === 'replayed') {
      await client.query('ROLLBACK');
      const current = await repo.findDebt(id, userId);
      if (!current) throw notFound();
      return { debt: await withReminder(userId, current), payment: null, transaction: null, replayed: true };
    }
    // Bloquea la cuenta: dos abonos al tiempo no pueden pasarse de lo pendiente.
    await client.query('SELECT 1 FROM cuentas_personales WHERE id = $1 FOR UPDATE', [id]);
    const debt = await repo.findDebt(id, userId, client);
    if (!debt) throw notFound();
    if (debt.settledAt) throw alreadySettled();
    const pending = Math.round((debt.amount - debt.paid) * 100) / 100;
    if (input.amount > pending) {
      throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [
        { field: 'amount', problem: t('No puede pasar de lo pendiente ({pending})', { pending }) },
      ]);
    }
    if (input.date && input.date > today) throw futureDate();
    const date = input.date ?? today;
    let transaction = input.createTransaction
      ? await insertTransaction({ userId, amount: input.amount, date, source: 'manual', ...paymentMovement(debt) }, client)
      : null;
    const payment = await repo.insertPayment(
      { debtId: id, userId, amount: input.amount, date, transactionId: transaction?.id ?? null },
      client,
    );
    // Con su vínculo (`link`): el movimiento de un abono ya no se edita desde Movimientos (RIN-009).
    if (transaction) transaction = await findTransaction(transaction.id, userId, client);
    let current = await repo.findDebt(id, userId, client);
    if (current.paid > current.amount + 0.004) throw alreadySettled();
    current =
      current.amount - current.paid < 0.005
        ? await repo.markSettled({ id, userId, transactionId: null }, client)
        : await syncNextDueDate(userId, current, client);
    if (!current) throw alreadySettled();
    await client.query('COMMIT');
    return { debt: await withReminder(userId, current), payment, transaction, replayed: false };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Borra un abono de una cuenta pendiente (para corregir un error), junto con el movimiento que se
 * anotó con él, y vuelve a calcular la próxima cuota.
 * @param {string} userId
 * @param {string} id
 * @param {string} paymentId
 * @returns {Promise<object>} La cuenta como queda.
 */
export async function removePayment(userId, id, paymentId) {
  if (!UUID_RE.test(id) || !UUID_RE.test(paymentId)) throw notFound();
  if (!(await repo.deletePayment({ id: paymentId, debtId: id, userId }))) {
    throw new AppError(404, 'NOT_FOUND', t('Abono no encontrado'));
  }
  const debt = await repo.findDebt(id, userId);
  return withReminder(userId, await syncNextDueDate(userId, debt));
}
