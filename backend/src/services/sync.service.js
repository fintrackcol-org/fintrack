import { env } from '../config/env.js';
import { AppError } from '../errors/app-error.js';
import { findCard } from '../repositories/cards.repository.js';
import { listCategories } from '../repositories/categories.repository.js';
import * as repo from '../repositories/sync.repository.js';
import { insertTransaction } from '../repositories/transactions.repository.js';
import { resolveCategory } from './categorization.service.js';
import * as transactions from './transactions.service.js';
import { t } from '../i18n/index.js';

/**
 * @typedef {import('../repositories/transactions.repository.js').TransactionRecord} TransactionRecord
 * @typedef {import('../validators/sync.validator.js').SyncOperation} SyncOperation
 */

/**
 * @typedef {object} SyncResult
 * @property {Array<{ localId: string, serverId: string, transaction?: TransactionRecord }>} synced
 *   Operaciones aplicadas sin conflicto. Los `create` y `update` traen la transacción guardada,
 *   porque no vuelven en `serverChanges` y el dispositivo necesita la categoría que le quedó.
 * @property {Array<{ localId: string, serverId: string, resolution: 'server_wins'|'client_wins', serverVersion: TransactionRecord|null }>} conflicts Operaciones que chocaron con un cambio del servidor.
 * @property {Array<{ localId: string, code: 'cardDropped'|'dateClamped'|'linkedMovement' }>} notices Cosas que el servidor ajustó para no perder lo digitado offline (p. ej. una tarjeta que ya no vale).
 * @property {TransactionRecord[]} serverChanges Lo que cambió en el servidor desde `lastSyncedAt`.
 * @property {Date} syncedAt Hora del servidor para la próxima sincronización.
 */

/**
 * Fase 1: comprueba que cada categoría elegida exista y sea del tipo de su transacción (RN-02),
 * antes de aplicar nada. En `update` sin `type`, el tipo es el que ya tiene en el servidor.
 * @param {string} userId Solo valen las categorías de todos y las suyas.
 * @param {SyncOperation[]} operations
 * @param {Map<string, TransactionRecord|null>} current Versión del servidor de cada `serverId`.
 * @returns {Promise<void>}
 * @throws {AppError} 422 con el detalle de cada categoría inválida.
 */
async function assertCategories(userId, operations, current) {
  const typeByKey = new Map((await listCategories(userId)).map((c) => [c.key, c.type]));
  const details = [];
  operations.forEach((operation, index) => {
    const category = operation.transaction?.category;
    if (!category) return;
    const type = operation.transaction.type ?? current.get(operation.serverId)?.type;
    if (typeByKey.get(category) !== type) {
      details.push({
        field: `operations[${index}].transaction.category`,
        problem: t('No es una categoría de {v1} del catálogo', { v1: type ?? 'ese tipo' }),
      });
    }
  });
  if (details.length > 0) {
    throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), details);
  }
}

/**
 * Si la transacción trae una tarjeta que no sirve (ajena, borrada, inexistente o no es un gasto),
 * la quita junto con las cuotas y avisa, en vez de rechazar lo que el usuario digitó offline.
 * @param {string} userId
 * @param {string} localId
 * @param {object} transaction
 * @param {'ingreso'|'gasto'|undefined} type Tipo con el que quedará la transacción.
 * @param {Array<{ localId: string, code: string }>} notices Se le agrega el aviso si hubo descarte.
 * @returns {Promise<object>} La misma transacción, o una copia sin `card` ni `installments` (en un update la tarjeta actual queda como estaba).
 */
async function dropInvalidCard(userId, localId, transaction, type, notices) {
  if (!transaction.card) return transaction;
  if (type === 'gasto' && (await findCard(transaction.card, userId))) return transaction;
  notices.push({ localId, code: 'cardDropped' });
  const rest = { ...transaction };
  delete rest.card;
  delete rest.installments;
  return rest;
}

/**
 * Emoción y Kakeibo son solo de gastos (FT-0070): en un ingreso se quitan sin avisar, en vez de
 * rechazar el lote y dejar la cola del dispositivo atascada.
 * @param {object} transaction
 * @param {'ingreso'|'gasto'|undefined} type Tipo con el que quedará la transacción.
 * @returns {object} La misma transacción, o una copia sin `emotion` ni `kakeibo`.
 */
function dropReflectionOnIncome(transaction, type) {
  if (type !== 'ingreso' || (!transaction.emotion && !transaction.kakeibo)) return transaction;
  const rest = { ...transaction };
  delete rest.emotion;
  delete rest.kakeibo;
  return rest;
}

/**
 * Lo anotado sin conexión con fecha futura queda con fecha de hoy (FT-0061). No se rechaza:
 * un 422 dejaría la cola del dispositivo atascada y el gasto sin guardar.
 * @param {string} localId
 * @param {object} transaction
 * @param {string} today Hoy del usuario, AAAA-MM-DD.
 * @param {Array<{ localId: string, code: string }>} notices Se le agrega el aviso si se corrigió.
 * @returns {object} La misma transacción, o una copia con la fecha de hoy.
 */
function clampFutureDate(localId, transaction, today, notices) {
  if (!transaction.date || transaction.date <= today) return transaction;
  notices.push({ localId, code: 'dateClamped' });
  return { ...transaction, date: today };
}

/**
 * Aplica un `create` sin duplicar: si ese `localId` ya existe, devuelve la que ya estaba.
 * La IA solo se usa mientras quede cupo (`aiQuota.left`); sin cupo queda `sin_clasificar`.
 * @param {string} userId
 * @param {SyncOperation} operation
 * @param {{ left: number }} aiQuota Se descuenta cada vez que se consulta a la IA.
 * @param {Array<{ localId: string, code: string }>} notices
 * @param {string} today Hoy del usuario, AAAA-MM-DD.
 * @returns {Promise<TransactionRecord>}
 */
async function applyCreate(userId, { localId, transaction: raw }, aiQuota, notices, today) {
  const existing = await repo.findByLocalId(userId, localId);
  if (existing) return existing;
  const input = clampFutureDate(localId, raw, today, notices);
  const transaction = dropReflectionOnIncome(
    await dropInvalidCard(userId, localId, input, input.type, notices),
    input.type,
  );

  let decided = { category: null, source: 'sin_clasificar' };
  if (transaction.category) {
    decided = { category: transaction.category, source: 'manual' };
  } else if (aiQuota.left > 0) {
    aiQuota.left -= 1;
    decided = await resolveCategory({ ...transaction, userId });
  }

  // La misma inserción que POST /transactions: guarda también la moneda original y la tasa.
  const inserted = await insertTransaction({ ...transaction, ...decided, userId, localId });
  // `undefined` solo si otra petición insertó ese localId al mismo tiempo: se devuelve esa.
  return inserted ?? repo.findByLocalId(userId, localId);
}

/** Margen para relojes de dispositivo un poco adelantados: más que esto, su hora no decide un conflicto. */
const CLOCK_TOLERANCE_MS = 2 * 60 * 1000;

/**
 * Aplica un `update` o `delete` hecho sin conexión (RN-07). Hay conflicto si la transacción cambió en
 * el servidor después de `lastSyncedAt` (la versión que vio el dispositivo); entonces gana el
 * `updatedAt` más reciente, pero la hora del dispositivo solo cuenta si no está en el futuro según el
 * reloj del servidor: un celular con la hora adelantada no pisa un cambio más nuevo. No se exige más:
 * la web manda un solo `lastSyncedAt` por lote que no avanza con lo que guarda con conexión, y con
 * «siempre gana el servidor» perdería sus propios borrados y ediciones sin conexión. Un borrado en el
 * servidor no se revierte.
 * @param {string} userId
 * @param {SyncOperation} operation
 * @param {TransactionRecord|null} current Versión actual en el servidor.
 * @param {Date|null} lastSyncedAt
 * @param {Set<string>} touched Ids ya modificados por este mismo lote: no cuentan como cambio del servidor.
 * @param {Array<{ localId: string, code: string }>} notices
 * @param {string} today Hoy del usuario, AAAA-MM-DD.
 * @param {Date} serverNow Hora del servidor al recibir el lote.
 * @returns {Promise<{ synced?: { localId: string, serverId: string, transaction?: TransactionRecord }, conflict?: object, touched?: string }>}
 */
async function applyChange(userId, operation, current, lastSyncedAt, touched, notices, today, serverNow) {
  const { localId, serverId } = operation;

  // No existe o es de otro usuario (RN-01): se le pide al dispositivo descartar el cambio.
  if (!current) {
    return { conflict: { localId, serverId, resolution: 'server_wins', serverVersion: null } };
  }

  if (current.deletedAt) {
    // Ya estaba borrada: si el dispositivo también quería borrarla, están de acuerdo.
    if (operation.op === 'delete') return { synced: { localId, serverId }, touched: serverId };
    return {
      conflict: { localId, serverId, resolution: 'server_wins', serverVersion: current },
      touched: serverId,
    };
  }

  const changedOnServer =
    !touched.has(serverId) && (lastSyncedAt === null || current.updatedAt > lastSyncedAt);
  const deviceTimeCredible = operation.updatedAt <= new Date(serverNow.getTime() + CLOCK_TOLERANCE_MS);
  if (changedOnServer && (!deviceTimeCredible || current.updatedAt >= operation.updatedAt)) {
    return {
      conflict: { localId, serverId, resolution: 'server_wins', serverVersion: current },
      touched: serverId,
    };
  }

  // Un vinculado (RIN-009) no cambia su plata ni se borra desde aquí: es un choque de esta operación,
  // no un error de todo el lote (la cola de la web lo reintentaría sin fin).
  if (current.link && (operation.op === 'delete' || transactions.changesMoney(current, operation.transaction))) {
    notices.push({ localId, code: 'linkedMovement' });
    return {
      conflict: { localId, serverId, resolution: 'server_wins', serverVersion: current },
      touched: serverId,
    };
  }

  // En `update` se devuelve la versión final: el servidor pudo recalcular la categoría con IA.
  let transaction;
  if (operation.op === 'update') {
    const type = operation.transaction.type ?? current.type;
    const changes = dropReflectionOnIncome(
      await dropInvalidCard(
        userId,
        localId,
        clampFutureDate(localId, operation.transaction, today, notices),
        type,
        notices,
      ),
      type,
    );
    transaction = await transactions.update(userId, serverId, changes);
  } else {
    await transactions.remove(userId, serverId);
  }

  if (!changedOnServer) return { synced: { localId, serverId, transaction }, touched: serverId };
  return {
    conflict: {
      localId,
      serverId,
      resolution: 'client_wins',
      serverVersion: await repo.findForSync(serverId, userId),
    },
    touched: serverId,
  };
}

/**
 * Sincroniza un lote de operaciones hechas offline (F8, F9 — REQ-022 a REQ-025).
 * Fase 1 valida todo (categorías incluidas); fase 2 aplica en orden; al final arma
 * `serverChanges` sin repetir lo de este lote.
 * @param {string} userId
 * @param {{ lastSyncedAt: Date|null, operations: SyncOperation[] }} batch Ya validado.
 * @returns {Promise<SyncResult>}
 */
export async function syncBatch(userId, { lastSyncedAt, operations }) {
  // Fase 1: versión del servidor de cada transacción a editar o borrar, y categorías.
  const current = new Map();
  for (const operation of operations) {
    if (operation.op !== 'create' && !current.has(operation.serverId)) {
      current.set(operation.serverId, await repo.findForSync(operation.serverId, userId));
    }
  }
  await assertCategories(userId, operations, current);

  // Fase 2: aplicar en orden.
  const synced = [];
  const conflicts = [];
  const notices = [];
  const touched = new Set();
  const aiQuota = { left: env.syncAiMax };
  const today = await transactions.userToday(userId);
  const serverNow = await repo.getServerTime();

  for (const operation of operations) {
    if (operation.op === 'create') {
      const record = await applyCreate(userId, operation, aiQuota, notices, today);
      synced.push({ localId: operation.localId, serverId: record.id, transaction: record });
      touched.add(record.id);
    } else {
      // Se vuelve a leer: una operación anterior del lote pudo cambiarla.
      const latest = await repo.findForSync(operation.serverId, userId);
      const result = await applyChange(
        userId,
        operation,
        latest,
        lastSyncedAt,
        touched,
        notices,
        today,
        serverNow,
      );
      if (result.synced) synced.push(result.synced);
      if (result.conflict) conflicts.push(result.conflict);
      if (result.touched) touched.add(result.touched);
    }
  }

  // Fase 3: lo que cambió en el servidor (otros dispositivos), sin lo de este lote.
  const syncedAt = await repo.getServerTime();
  const serverChanges = await repo.listChangedSince(userId, lastSyncedAt, [...touched]);
  return { synced, conflicts, serverChanges, syncedAt, notices };
}
