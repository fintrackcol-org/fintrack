import { AppError } from '../errors/app-error.js';
import { buildClaim, keyReused } from '../repositories/idempotency.repository.js';
import { listSources } from '../repositories/income-sources.repository.js';
import * as repo from '../repositories/money-profile.repository.js';
import * as reminders from '../repositories/reminder-configs.repository.js';
import * as saveFirstRepo from '../repositories/save-first.repository.js';
import { findUserById } from '../repositories/users.repository.js';
import { findVacaForMember } from '../repositories/vacas.repository.js';
import { getFree } from './free-number.service.js';
import { currentMoney, monthlyAmount } from './money-plan.service.js';
import { evaluarPerfil, primerPasoDe, VERSION_REGLAS } from './perfil-inicial.service.js';
import { saveFirstView, windowStart } from './save-first.logic.js';
import { checkWelcomeDates, MAX_COMMITMENTS } from '../validators/money-profile.validator.js';
import { todayFor } from './vacas.service.js';
import { t } from '../i18n/index.js';

/** Código de PostgreSQL: la fila enlazada ya no existe. */
const FOREIGN_KEY_VIOLATION = '23503';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** @returns {AppError} 404 sin revelar si el compromiso existe pero es de otro (RN-01). */
function notFound() {
  return new AppError(404, 'NOT_FOUND', t('Compromiso no encontrado'));
}

/** @returns {AppError} 409: otro dispositivo cambió el perfil después de que este lo leyó. */
export function profileChanged() {
  return new AppError(409, 'PROFILE_CHANGED', t('Tu plata cambió en otro dispositivo. Revisa y vuelve a guardar.'));
}

/** @returns {AppError} 409: el nombre identifica el pago en los movimientos del mes. */
function duplicated() {
  return new AppError(409, 'COMMITMENT_EXISTS', t('Ya tienes un compromiso con ese nombre'));
}

/** @returns {AppError} 404: la meta no existe, se borró o es de otro; no se dice cuál (B17-1 §7). */
function goalNotFound() {
  return new AppError(404, 'NOT_FOUND', t('Meta no encontrada'));
}

/**
 * «Apartar primero» como está guardado, con el progreso de su ventana (B17-1 §6.1).
 * @param {string} userId
 * @returns {Promise<object|null>}
 */
async function getSaveFirst(userId) {
  const today = await todayFor(userId);
  return saveFirstView(await saveFirstRepo.readSaveFirst(userId, windowStart(today), today), today);
}

/**
 * Perfil del usuario con sus compromisos. Quien no ha respondido recibe un perfil vacío.
 * @param {string} userId
 * @returns {Promise<object>} Ver `GET /api/v1/money-profile` en `docs/api/openapi.yaml`.
 */
export async function get(userId) {
  const [profile, commitments, totals, changes, saveFirst] = await Promise.all([
    repo.findProfile(userId),
    repo.listCommitments(userId),
    repo.movementTotals(userId),
    repo.changesSinceBalance(userId),
    getSaveFirst(userId),
  ]);
  // "Avisarme" de cada compromiso (FT-0067): `null` si no avisa.
  const configs = await reminders.findReminderConfigs('compromiso', commitments.map((c) => c.id), null);
  return {
    incomeType: profile?.incomeType ?? null,
    payDays: profile?.payDays ?? [],
    balance: profile?.balance ?? null,
    balanceAt: profile?.balanceAt ?? null,
    money: currentMoney({ profile, changes, totals }),
    totals,
    // Para `expectedVersion` en las escrituras: 0 si todavía no hay perfil.
    version: profile?.version ?? 0,
    welcomeDone: Boolean(profile?.welcomeAt),
    tutorialDone: Boolean(profile?.tutorialAt),
    // Respuestas nuevas de la bienvenida (B04-1 §5.1). La app mira que exista la clave `debts`.
    // `perfil_inicial` no sale nunca (B04-1 §5.4): por eso esta lista campo por campo.
    debts: profile?.debts ?? null,
    improveFirst: profile?.improveFirst ?? null,
    usuallyEnough: profile?.usuallyEnough ?? null,
    saveFirst,
    commitments: commitments.map((c) => ({ ...c, reminder: configs.get(c.id) ?? null })),
    subscriptions: subscriptionsSummary(commitments),
  };
}

/**
 * Cuánto se va en suscripciones al mes (FT-0067), según la frecuencia (`monthlyAmount`): las
 * anuales cuentan su doceava parte; las semanales, 52 ÷ 12.
 * @param {Array<{ kind: string, frequency: string, amount: number }>} commitments
 * @returns {{ count: number, monthly: number }}
 */
export function subscriptionsSummary(commitments) {
  const subs = commitments.filter((c) => c.kind === 'subscription');
  const monthly = subs.reduce((acc, c) => acc + monthlyAmount(c), 0);
  return { count: subs.length, monthly: Math.round(monthly) };
}

/**
 * Cambia cómo le entra la plata al usuario y cuánta tiene.
 * @param {string} userId
 * @param {import('../validators/money-profile.validator.js').ProfileData} data
 * @param {number|null} [expectedVersion] Solo guarda si el perfil sigue en esa versión.
 * @returns {Promise<object>} El perfil actualizado.
 * @throws {AppError} 409 `PROFILE_CHANGED` si la versión no coincide (no se guarda nada).
 */
export async function update(userId, data, expectedVersion = null) {
  // Corregir el saldo deja rastro en el historial si de verdad cambió (FT-0062).
  const correcting = data.resetBalance && typeof data.balance === 'number';
  const before = correcting ? (await get(userId)).money : null;
  const changed = typeof before === 'number' && Math.round(before) !== Math.round(data.balance);
  const saved = await repo.saveProfile(userId, data, changed ? { before, after: data.balance } : null, expectedVersion);
  if (!saved) throw profileChanged();
  return get(userId);
}

/**
 * Activa, cambia o apaga «apartar primero» (contrato B17-1 §6.2 y §7).
 * @param {string} userId
 * @param {ReturnType<typeof import('../validators/money-profile.validator.js').parseSaveFirst>} data
 * @param {number|null} [expectedVersion]
 * @returns {Promise<object>} El perfil. Pedir lo que ya está guardado responde igual, sin subir `version`.
 * @throws {AppError} 404 si la meta no es suya, 422 si es compartida, 409 `CURRENCY_MISMATCH` o
 * `PROFILE_CHANGED`. En ninguno se guarda nada.
 */
export async function setSaveFirst(userId, data, expectedVersion = null) {
  let saved;
  if (data.active) {
    const [goal, user] = await Promise.all([findVacaForMember(data.metaId, userId), findUserById(userId)]);
    if (!goal) throw goalNotFound();
    if (!goal.personal) {
      // Una vaca compartida ya se aparta en su grupo del número libre: aquí se restaría dos veces.
      throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [{ field: 'metaId', problem: t('Debe ser una meta personal') }]);
    }
    if (!goal.currency || goal.currency !== user.currency) {
      throw new AppError(409, 'CURRENCY_MISMATCH', t('Esa meta no está en tu moneda principal: elige otra'));
    }
    try {
      saved = await saveFirstRepo.activate(userId, data, await todayFor(userId), expectedVersion);
    } catch (err) {
      if (err.code === FOREIGN_KEY_VIOLATION) throw goalNotFound(); // la borraron entre la revisión y el guardado
      throw err;
    }
  } else {
    saved = await saveFirstRepo.deactivate(userId, expectedVersion);
  }
  const profile = await get(userId);
  if (!saved) {
    // No se escribió: o ya estaba así (un reintento), o la versión es vieja.
    const now = profile.saveFirst;
    const same = data.active
      ? now?.active && now.mode === data.mode && now.value === data.value && now.metaId === data.metaId
      : !now?.active;
    if (!same) throw profileChanged();
  }
  return profile;
}

/**
 * Correcciones de saldo, para mostrarlas en el historial. No son ingresos ni gastos.
 * @param {string} userId
 * @param {{ from?: string, to?: string }} range
 * @returns {Promise<Array<{ id: string, before: number, after: number, date: string, createdAt: Date }>>}
 */
export function listAdjustments(userId, range) {
  return repo.listAdjustments(userId, range);
}

/**
 * Guarda lo respondido en la bienvenida, o solo que se omitió.
 * @param {string} userId
 * @param {import('../validators/money-profile.validator.js').ProfileData & { commitments: import('../validators/money-profile.validator.js').NewCommitment[] }} data
 * @param {string|null} [idempotencyKey] Cabecera `Idempotency-Key`; sin ella, como siempre.
 * @param {number|null} [expectedVersion] Se revisa después de la llave (una repetición responde 200).
 * @param {unknown} [balancePendingMs] Hace cuánto dijo el saldo, sin validar (contrato B04-1 §2.5); `null`: ahora.
 * @returns {Promise<{ profile: object, replayed: boolean }>} El perfil actual; `replayed` si la llave ya se había aplicado.
 * @throws {AppError} 409 `IDEMPOTENCY_KEY_REUSED` si la llave ya se usó con otros datos, o
 * `PROFILE_CHANGED` si la versión no coincide; 422 si una fecha está fuera de rango (en los dos la llave queda libre).
 */
export async function finishWelcome(userId, data, idempotencyKey = null, expectedVersion = null, balancePendingMs = null) {
  const current = await repo.findProfile(userId);
  // Omitir no borra lo que ya estaba: quien ya respondió pudo cambiarlo en Cuenta.
  const answered = data.incomeType !== null || data.balance !== null;
  // Sin respuestas nuevas, la huella queda igual que antes de B02-8: una llave vieja sigue siendo repetición.
  const { answers, ...withoutAnswers } = data;
  const claim = buildClaim('money-profile.welcome', idempotencyKey, Object.keys(answers).length > 0 ? data : withoutAnswers);
  const today = await todayFor(userId);
  const outcome = await repo.saveWelcome(
    userId,
    answered || !current ? data : { ...current, commitments: data.commitments, answers: data.answers },
    claim,
    expectedVersion,
    {
      // Sin saldo en el cuerpo no hay hora que cambiar.
      balancePendingMs: data.balance === null ? null : balancePendingMs,
      check: () => checkWelcomeDates({ commitments: data.commitments, balancePendingMs }, today),
    },
  );
  if (outcome === 'reused') throw keyReused();
  if (outcome === 'conflict') throw profileChanged();
  return { profile: await get(userId), replayed: outcome === 'replayed' };
}

/**
 * El primer paso, al cerrar la bienvenida (contrato B04-1 §5.3). Se calcula una vez con lo guardado;
 * después siempre responde lo mismo. El perfil interno y su versión no salen (§5.4).
 * @param {string} userId
 * @returns {Promise<{ firstStep: string }>}
 * @throws {AppError} 409 `WELCOME_PENDING` si la bienvenida no está hecha.
 * @throws {import('./free-number.logic.js').FreeNumberError} Si falla la cifra: no se guarda nada y se puede reintentar.
 */
export async function firstStep(userId) {
  const profile = await repo.findProfile(userId);
  if (!profile?.welcomeAt) throw new AppError(409, 'WELCOME_PENDING', t('Primero termina la bienvenida.'));
  let stored = await repo.findInitialProfile(userId);
  if (!stored) {
    const [pagosAnotados, sources, { shortfall }] = await Promise.all([
      repo.countCommitments(userId),
      listSources(userId),
      getFree(userId),
    ]);
    const { usuallyEnough, debts, improveFirst } = profile;
    const { perfil } = evaluarPerfil({
      usuallyEnough,
      debts,
      improveFirst,
      pagosAnotados,
      fuentes: sources.map((s) => s.kind),
      faltante: shortfall,
    });
    stored = await repo.saveInitialProfile(userId, perfil, VERSION_REGLAS);
  }
  return { firstStep: primerPasoDe(stored) };
}

/**
 * El usuario terminó u omitió el tutorial de primera vez (FT-0071): no vuelve a salir solo.
 * @param {string} userId
 * @returns {Promise<object>} El perfil, con `tutorialDone: true`.
 */
export async function finishTutorial(userId) {
  await repo.markTutorialSeen(userId);
  return get(userId);
}

/**
 * Crea un compromiso.
 * @param {string} userId
 * @param {import('../validators/money-profile.validator.js').NewCommitment} data
 * @returns {Promise<import('../repositories/money-profile.repository.js').CommitmentRecord>}
 * @throws {AppError} 409 `COMMITMENT_LIMIT` o `COMMITMENT_EXISTS`.
 */
export async function createCommitment(userId, data) {
  if ((await repo.countCommitments(userId)) >= MAX_COMMITMENTS) {
    throw new AppError(409, 'COMMITMENT_LIMIT', t('Puedes tener hasta {MAX_COMMITMENTS} compromisos', { MAX_COMMITMENTS }));
  }
  const commitment = await repo.insertCommitment(userId, data);
  if (!commitment) throw duplicated();
  return withReminder(userId, commitment, data.reminder);
}

/** Origen de los avisos de los compromisos en el motor de recordatorios (FT-0063). */
const REMINDER_TYPE = 'compromiso';

/**
 * Guarda o quita el "Avisarme" de un compromiso (FT-0067) y lo devuelve junto al compromiso.
 * `undefined`: no se tocó; `null` o sin días: no avisar.
 * @param {string} userId
 * @param {object} commitment
 * @param {import('../validators/reminders.validator.js').ReminderConfig|null|undefined} reminder
 * @returns {Promise<object>}
 */
async function withReminder(userId, commitment, reminder) {
  if (reminder === null || (reminder && reminder.daysBefore.length === 0)) {
    await reminders.deleteReminderConfig(REMINDER_TYPE, commitment.id);
    return { ...commitment, reminder: null };
  }
  if (reminder) {
    await reminders.saveReminderConfig(userId, REMINDER_TYPE, commitment.id, reminder);
    return { ...commitment, reminder };
  }
  const configs = await reminders.findReminderConfigs(REMINDER_TYPE, [commitment.id], null);
  return { ...commitment, reminder: configs.get(commitment.id) };
}

/** Frecuencias que la app vieja y la web no conocen (FT-0067). */
const NEW_FREQUENCIES = ['twice_monthly', 'weekly', 'biweekly', 'once'];

/**
 * La app vieja (lee todo lo que no es anual como mensual) y la web editan sin `startDate` ni
 * `secondDay`; los clientes nuevos siempre mandan las dos claves, aunque sea en `null`. Si así llega
 * un cambio a un pago con frecuencia nueva y dice `monthly` o la misma, se conservan la frecuencia,
 * la fecha y el segundo día guardados: solo cambian nombre, monto, día y aviso.
 * @param {string} userId
 * @param {string} id
 * @param {unknown} body Cuerpo de `PUT /money-profile/commitments/:id`, sin validar.
 * @returns {Promise<unknown>} El cuerpo, completado si era de un cliente viejo.
 */
export async function keepStoredFrequency(userId, id, body) {
  if (typeof body !== 'object' || body === null || 'startDate' in body || 'secondDay' in body || !UUID_RE.test(id)) return body;
  const stored = (await repo.listCommitments(userId)).find((c) => c.id === id);
  const frequency = body.frequency ?? 'monthly';
  if (!stored || !NEW_FREQUENCIES.includes(stored.frequency) || (frequency !== 'monthly' && frequency !== stored.frequency)) return body;
  return { ...body, frequency: stored.frequency, month: null, startDate: stored.startDate, secondDay: stored.secondDay };
}

/**
 * Cambia un compromiso propio.
 * @param {string} userId
 * @param {string} id
 * @param {import('../validators/money-profile.validator.js').NewCommitment} data
 * @returns {Promise<import('../repositories/money-profile.repository.js').CommitmentRecord>}
 * @throws {AppError} 404 `NOT_FOUND` o 409 `COMMITMENT_EXISTS`.
 */
export async function updateCommitment(userId, id, data) {
  if (!UUID_RE.test(id)) throw notFound();
  const commitment = await repo.updateCommitment(id, userId, data);
  if (commitment === 'duplicate') throw duplicated();
  if (!commitment) throw notFound();
  return withReminder(userId, commitment, data.reminder);
}

/**
 * Elimina un compromiso propio.
 * @param {string} userId
 * @param {string} id
 * @returns {Promise<void>}
 * @throws {AppError} 404 `NOT_FOUND`.
 */
export async function removeCommitment(userId, id) {
  if (!UUID_RE.test(id) || !(await repo.deleteCommitment(id, userId))) throw notFound();
  await reminders.deleteReminderConfig(REMINDER_TYPE, id);
}
