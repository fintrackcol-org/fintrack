import { AppError } from '../errors/app-error.js';
import { findCard } from '../repositories/cards.repository.js';
import { listCategories } from '../repositories/categories.repository.js';
import {
  SAVINGS_CATEGORY,
  findTransaction,
  insertTransaction,
  listTransactions,
  softDeleteTransaction,
  summarizeTransactions,
  updateTransaction,
} from '../repositories/transactions.repository.js';
import { findByLocalId } from '../repositories/sync.repository.js';
import { findUserById } from '../repositories/users.repository.js';
import { attachments } from './attachments.service.js';
import { resolveCategory } from './categorization.service.js';
import { todayIso } from './insights.service.js';
import { t } from '../i18n/index.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lo que ve el usuario al anotar con fecha futura (FT-0061). */
export const futureDateProblem = () => t('No puedes anotar un movimiento en el futuro');

/**
 * Hoy (AAAA-MM-DD) en la zona horaria del usuario.
 * @param {string} userId
 * @returns {Promise<string>}
 */
export async function userToday(userId) {
  return todayIso(new Date(), (await findUserById(userId))?.timezone ?? undefined);
}

/**
 * @param {Date} date Fecha en UTC (solo importa el día).
 * @returns {string} La fecha como AAAA-MM-DD.
 */
function toIsoDate(date) {
  return date.toISOString().slice(0, 10);
}

/**
 * Calcula el rango de fechas del periodo que contiene `date` (REQ-013).
 * - `week`: de lunes a domingo.
 * - `month`: del día 1 al último día del mes.
 * - `year`: del 1 de enero al 31 de diciembre.
 * @param {'week'|'month'|'year'} period
 * @param {string} date Cualquier día del periodo, AAAA-MM-DD.
 * @returns {{ from: string, to: string }}
 */
export function periodRange(period, date) {
  const [year, month, day] = date.split('-').map(Number);
  if (period === 'year') return { from: `${year}-01-01`, to: `${year}-12-31` };
  if (period === 'month') {
    // El día 0 del mes siguiente es el último día de este mes.
    const last = new Date(Date.UTC(year, month, 0));
    return { from: toIsoDate(new Date(Date.UTC(year, month - 1, 1))), to: toIsoDate(last) };
  }
  const current = new Date(Date.UTC(year, month - 1, day));
  // getUTCDay(): domingo = 0 ... sábado = 6. Se convierte para que lunes sea 0.
  const daysSinceMonday = (current.getUTCDay() + 6) % 7;
  const monday = new Date(current);
  monday.setUTCDate(current.getUTCDate() - daysSinceMonday);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  return { from: toIsoDate(monday), to: toIsoDate(sunday) };
}

/**
 * Porcentaje de `part` sobre `whole`, con un decimal (0 si `whole` es 0).
 * @param {number} part
 * @param {number} whole
 * @returns {number}
 */
function percentOf(part, whole) {
  return whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10;
}

/**
 * Suma de dinero redondeada a centavos (evita errores como 0.1 + 0.2 = 0.30000000000000004).
 * @param {number[]} values
 * @returns {number}
 */
function sumMoney(values) {
  return Math.round(values.reduce((acc, v) => acc + v, 0) * 100) / 100;
}

/** @returns {AppError} 404: no existe o pertenece a otro usuario (RN-01). */
function notFound() {
  return new AppError(404, 'NOT_FOUND', t('Transacción no encontrada'));
}

/**
 * Quita `deletedAt` (siempre nulo para el cliente) del registro devuelto por la API.
 * @param {import('../repositories/transactions.repository.js').TransactionRecord} record
 * @returns {Omit<import('../repositories/transactions.repository.js').TransactionRecord, 'deletedAt'> & { deletedAt: null }}
 */
function present(record) {
  return { ...record, deletedAt: null };
}

/**
 * Emoción y grupo Kakeibo son solo de gastos (FT-0070): en un ingreso no se aceptan.
 * @param {{ emotion?: string|null, kakeibo?: string|null }} values
 * @returns {void}
 * @throws {AppError} 422 en el campo que sobra.
 */
function assertReflectionOnExpense(values) {
  const details = ['emotion', 'kakeibo']
    .filter((field) => values[field])
    .map((field) => ({ field, problem: t('Solo aplica a gastos') }));
  if (details.length) throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), details);
}

/**
 * Campos que mueven plata. En un movimiento creado por otra función (aporte, abono, saldo de una
 * cuenta, retiro, ajuste de tarjeta) solo se cambian desde allá: si no, los dos libros se descuadran
 * (RIN-009). Descripción, categoría, emoción y Kakeibo sí se pueden editar aquí.
 */
const MONEY_FIELDS = ['amount', 'type', 'date', 'card', 'installments', 'original'];

/** Dónde se corrige cada tipo de movimiento vinculado. */
const LINK_MESSAGES = {
  vaca_contribution: () => t('Este movimiento es un aporte a una meta: cambia el monto o bórralo desde la meta'),
  debt_payment: () => t('Este movimiento es un abono a una cuenta: corrígelo desde la cuenta'),
  debt_settlement: () => t('Este movimiento salió de saldar una cuenta: corrígelo desde la cuenta'),
  business_withdrawal: () => t('Este movimiento es un retiro de un negocio: corrígelo desde el negocio'),
  card_adjustment: () => t('Este movimiento es un ajuste de tu tarjeta: corrígelo desde la tarjeta'),
};

/**
 * @param {{ kind: string }} link
 * @returns {AppError} 409 `LINKED_MOVEMENT`: se corrige desde la función que lo creó.
 */
export function linkedMovement(link) {
  return new AppError(409, 'LINKED_MOVEMENT', (LINK_MESSAGES[link.kind] ?? LINK_MESSAGES.vaca_contribution)());
}

/**
 * Si `changes` cambia algún campo de plata respecto a `current`. Un formulario que reenvía el mismo
 * valor no cuenta como cambio.
 * @param {object} current
 * @param {object} changes
 * @returns {boolean}
 */
export function changesMoney(current, changes) {
  const now = { ...current, card: current.card?.id ?? null };
  return MONEY_FIELDS.some(
    (field) => field in changes && JSON.stringify(changes[field] ?? null) !== JSON.stringify(now[field] ?? null),
  );
}

/**
 * Crea el servicio de transacciones. Las dependencias se inyectan para probarlo sin BD ni IA.
 *
 * @param {object} [deps]
 * @param {typeof listCategories} [deps.listCategories]
 * @param {typeof resolveCategory} [deps.resolveCategory]
 * @param {typeof findCard} [deps.findCard]
 * @param {(userId: string, id: string) => Promise<void>} [deps.removeAttachments] Borra los soportes del movimiento (FT-0044).
 * @param {{ insertTransaction: typeof insertTransaction, findTransaction: typeof findTransaction, listTransactions: typeof listTransactions, updateTransaction: typeof updateTransaction, softDeleteTransaction: typeof softDeleteTransaction, summarizeTransactions: typeof summarizeTransactions, findByLocalId?: typeof findByLocalId }} [deps.repository]
 * @returns {{
 *   create: (userId: string, input: object, client?: import('pg').PoolClient) => Promise<object>,
 *   list: (userId: string, filters: object) => Promise<{ data: object[], page: number, pageSize: number, total: number }>,
 *   get: (userId: string, id: string) => Promise<object>,
 *   update: (userId: string, id: string, changes: object) => Promise<object>,
 *   remove: (userId: string, id: string, options?: { client?: import('pg').PoolClient, fromOrigin?: boolean }) => Promise<void>,
 *   removeAttachments: (userId: string, id: string) => Promise<void>,
 *   summary: (userId: string, query: { period: 'week'|'month'|'year', date: string }) => Promise<object>
 * }}
 */
export function createTransactionService(deps = {}) {
  const getCategories = deps.listCategories ?? listCategories;
  const resolve = deps.resolveCategory ?? resolveCategory;
  const getCard = deps.findCard ?? findCard;
  const removeAttachments = deps.removeAttachments ?? attachments.removeAllOf;
  const today = deps.today ?? userToday;
  const repo = deps.repository ?? {
    insertTransaction,
    findTransaction,
    listTransactions,
    updateTransaction,
    softDeleteTransaction,
    summarizeTransactions,
    findByLocalId,
  };

  /**
   * Comprueba que la categoría elegida por el usuario exista y sea del tipo de la transacción (RN-02).
   * @param {string} key
   * @param {'ingreso'|'gasto'} type
   * @param {string} userId Solo valen las categorías de todos y las suyas.
   * @returns {Promise<void>}
   */
  async function assertCategory(key, type, userId) {
    const match = (await getCategories(userId)).find((c) => c.key === key);
    if (!match || match.type !== type) {
      throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [
        { field: 'category', problem: t('No es una categoría de {type} del catálogo', { type }) },
      ]);
    }
  }

  /**
   * Comprueba que la tarjeta sea del usuario, no esté borrada y que la transacción sea un gasto.
   * @param {string} cardId
   * @param {'ingreso'|'gasto'} type
   * @param {string} userId
   * @returns {Promise<void>}
   * @throws {AppError} 422 en el campo `card`.
   */
  async function assertCard(cardId, type, userId) {
    const problem =
      type !== 'gasto'
        ? t('Solo un gasto puede llevar tarjeta')
        : !(await getCard(cardId, userId)) && t('No es una de tus tarjetas');
    if (problem) {
      throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [{ field: 'card', problem }]);
    }
  }

  /**
   * Un movimiento es algo que ya pasó: lo que viene va en el calendario de pagos (FT-0061).
   * @param {string} date AAAA-MM-DD
   * @param {string} userId
   * @returns {Promise<void>}
   * @throws {AppError} 422 en el campo `date`.
   */
  async function assertNotFuture(date, userId) {
    if (date > (await today(userId))) {
      throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [
        { field: 'date', problem: futureDateProblem() },
      ]);
    }
  }

  /**
   * Decide la categoría final: la del usuario (`manual`) o la sugerida por la IA (REQ-010/011).
   * @param {{ category?: string|null, description: string, type: 'ingreso'|'gasto', userId: string }} input
   * @returns {Promise<{ category: string|null, source: 'manual'|'ia'|'sin_clasificar' }>}
   */
  async function decideCategory({ category, description, type, userId }) {
    if (category) await assertCategory(category, type, userId);
    return resolve({ category, description, type, userId });
  }

  /**
   * Valida una transacción nueva y decide su categoría, sin guardarla. Va FUERA de cualquier
   * transacción SQL: consulta con el pool y puede esperar a la IA, y con una transacción abierta
   * eso la dejaría colgada (o agotaría el pool).
   * @param {string} userId
   * @param {{ amount: number, description: string, type: 'ingreso'|'gasto', date: string, category: string|null }} input
   * @returns {Promise<object>} Lo que recibe `insertPrepared`.
   */
  async function prepare(userId, input) {
    await assertNotFuture(input.date, userId);
    if (input.card) await assertCard(input.card, input.type, userId);
    if (input.type === 'ingreso') assertReflectionOnExpense(input);
    const { category, source } = await decideCategory({ ...input, userId });
    return { ...input, userId, category, source };
  }

  /**
   * Guarda lo que devolvió `prepare`. Idempotente por `localId`: un reintento devuelve la que ya
   * existe; si ya se había borrado, tal cual (con `deletedAt`) en vez de revivirla (FT-0009).
   * @param {object} data
   * @param {import('pg').PoolClient} [client] Para guardarla dentro de la transacción SQL de quien llama.
   * @returns {Promise<object>}
   */
  async function insertPrepared(data, client = undefined) {
    const existing = data.localId && (await repo.findByLocalId(data.userId, data.localId, client));
    if (existing) return existing.deletedAt ? existing : present(existing);
    const record = await repo.insertTransaction(data, client);
    return present(record ?? (await repo.findByLocalId(data.userId, data.localId, client)));
  }

  /**
   * Registra una transacción del usuario. Si no trae categoría, se pide a la IA;
   * si la IA falla queda `sin_clasificar` y la transacción se guarda igual.
   * @param {string} userId
   * @param {{ amount: number, description: string, type: 'ingreso'|'gasto', date: string, category: string|null }} input
   * @returns {Promise<object>}
   */
  async function create(userId, input) {
    // Reintento de un POST cuya respuesta se perdió: se devuelve la que ya existe sin validar otra vez.
    const existing = input.localId && (await repo.findByLocalId(userId, input.localId));
    if (existing) return existing.deletedAt ? existing : present(existing);
    return insertPrepared(await prepare(userId, input));
  }

  /**
   * Lista paginada de las transacciones del usuario, con filtros opcionales.
   * @param {string} userId
   * @param {{ type?: string, category?: string, q?: string, from?: string, to?: string, page: number, pageSize: number }} filters
   * @returns {Promise<{ data: object[], page: number, pageSize: number, total: number }>}
   */
  async function list(userId, { page, pageSize, ...filters }) {
    const { rows, total } = await repo.listTransactions({
      ...filters,
      userId,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });
    return { data: rows.map(present), page, pageSize, total };
  }

  /**
   * Obtiene una transacción puntual del usuario.
   * @param {string} userId
   * @param {string} id
   * @param {import('pg').PoolClient} [client] Lee dentro de una transacción SQL (y bloquea la fila).
   * @returns {Promise<object>}
   * @throws {AppError} 404 si no existe, está eliminada o es de otro usuario.
   */
  async function get(userId, id, client = undefined) {
    if (!UUID_RE.test(id)) throw notFound();
    const record = await repo.findTransaction(id, userId, client);
    if (!record) throw notFound();
    return present(record);
  }

  /**
   * Modifica una transacción. Si el usuario envía `category` se respeta; si cambia el tipo
   * sin enviar categoría, la anterior ya no aplica y se vuelve a categorizar.
   * @param {string} userId
   * @param {string} id
   * @param {{ amount?: number, description?: string, type?: 'ingreso'|'gasto', date?: string, category?: string|null }} changes
   * @returns {Promise<object>}
   * @throws {AppError} 404 si no existe o es de otro usuario; 409 `LINKED_MOVEMENT` si cambia la plata
   *   de un movimiento vinculado.
   */
  async function update(userId, id, changes) {
    if (!UUID_RE.test(id)) throw notFound();
    const current = await repo.findTransaction(id, userId);
    if (!current) throw notFound();
    if (current.link && changesMoney(current, changes)) throw linkedMovement(current.link);
    // Solo si la cambian: un movimiento viejo con fecha futura se puede seguir corrigiendo.
    if (changes.date && changes.date !== current.date) await assertNotFuture(changes.date, userId);

    const patch = { ...changes };
    const type = changes.type ?? current.type;
    const typeChanged = type !== current.type;
    if ('category' in changes || typeChanged) {
      const decided = await decideCategory({
        category: 'category' in changes ? changes.category : null,
        description: changes.description ?? current.description,
        type,
        userId,
      });
      patch.category = decided.category;
      patch.source = decided.source;
    }

    // Tarjeta y cuotas: un ingreso no lleva tarjeta; sin tarjeta no hay cuotas (se ignoran).
    if ('card' in changes || 'installments' in changes || typeChanged) {
      const cardId = 'card' in changes ? changes.card : (current.card?.id ?? null);
      if (type === 'ingreso' && changes.card) await assertCard(changes.card, type, userId);
      if (!cardId || type === 'ingreso') {
        patch.card = null;
        patch.installments = null;
      } else {
        // Una tarjeta ya guardada (aunque se haya borrado después) se conserva sin revalidar.
        if (cardId !== current.card?.id) await assertCard(cardId, type, userId);
        patch.card = cardId;
        patch.installments =
          changes.installments ?? (cardId === current.card?.id ? current.installments : 1);
      }
    }

    // Emoción y Kakeibo solo en gastos: no se ponen en un ingreso y se quitan si pasa a ser ingreso.
    if (type === 'ingreso') {
      assertReflectionOnExpense(changes);
      if (current.emotion) patch.emotion = null;
      if (current.kakeibo) patch.kakeibo = null;
    }

    const updated = await repo.updateTransaction(id, userId, patch);
    if (!updated) throw notFound();
    return present(updated);
  }

  /**
   * Borrado lógico de una transacción del usuario. Sus soportes de pago sí se borran del todo
   * (FT-0044). La sincronización offline también borra por aquí. Un movimiento vinculado solo lo
   * borra la función que lo creó (`fromOrigin`), dentro de su transacción SQL (`client`).
   * @param {string} userId
   * @param {string} id
   * @param {{ client?: import('pg').PoolClient, fromOrigin?: boolean }} [options]
   * @returns {Promise<void>}
   * @throws {AppError} 404 si no existe o es de otro usuario; 409 `LINKED_MOVEMENT` si es vinculado.
   */
  async function remove(userId, id, { client = undefined, fromOrigin = false } = {}) {
    if (!UUID_RE.test(id)) throw notFound();
    if (!fromOrigin) {
      const current = await repo.findTransaction(id, userId);
      if (!current) throw notFound();
      if (current.link) throw linkedMovement(current.link);
    }
    if (!(await repo.softDeleteTransaction(id, userId, client))) throw notFound();
    // Dentro de una transacción SQL los soportes los borra quien la abrió, después del COMMIT.
    if (!client) await removeAttachments(userId, id);
  }

  /**
   * Resumen del periodo para el dashboard (F4, REQ-013/014/015), con la forma de `Summary`
   * del contrato: total y desglose por categoría de ingresos y de gastos, lo apartado en ahorro
   * (`SAVINGS_CATEGORY`, que no cuenta como gasto ni entra en la serie) y una serie por día
   * (semana, mes) o por mes (año). Sin transacciones, totales en 0 y listas vacías.
   * @param {string} userId
   * @param {{ period: 'week'|'month'|'year', date: string }} query
   * @returns {Promise<object>}
   */
  async function summary(userId, { period, date }) {
    const { from, to } = periodRange(period, date);
    const groupBy = period === 'year' ? 'month' : 'day';
    const rows = await repo.summarizeTransactions({ userId, from, to, groupBy });

    const isSaving = (r) => r.type === 'gasto' && r.category === SAVINGS_CATEGORY;

    // Arma { total, byCategory } de un tipo; el porcentaje es sobre el total de ese tipo.
    const block = (type) => {
      const mine = rows.byCategory.filter((r) => r.type === type && !isSaving(r));
      const total = sumMoney(mine.map((r) => r.total));
      return {
        total,
        byCategory: mine.map((r) => ({
          category: r.category,
          total: r.total,
          percentage: percentOf(r.total, total),
        })),
      };
    };

    // Junta ingreso y gasto del mismo día (o mes) en un solo punto de la serie.
    // El ahorro llega en su propia fila (`saving`) y se deja fuera de la serie.
    const points = new Map();
    for (const r of rows.series) {
      if (r.saving) continue;
      const point = points.get(r.date) ?? { date: r.date, income: 0, expense: 0 };
      if (r.type === 'ingreso') point.income = r.total;
      else point.expense = r.total;
      points.set(r.date, point);
    }

    return {
      period,
      from,
      to,
      income: block('ingreso'),
      expense: block('gasto'),
      savings: { total: sumMoney(rows.byCategory.filter(isSaving).map((r) => r.total)) },
      timeSeries: [...points.values()],
    };
  }

  return { create, prepare, insertPrepared, list, get, update, remove, summary, removeAttachments };
}

const service = createTransactionService();

/** Servicio con las dependencias reales (BD e IA). */
export const { create, prepare, insertPrepared, list, get, update, remove, summary, removeAttachments } = service;
