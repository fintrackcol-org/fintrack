import { AppError } from '../errors/app-error.js';
import { parseReminder } from './reminders.validator.js';
import { MAX_PENDING_MS, parseCreateTransaction } from './transactions.validator.js';
import { t } from '../i18n/index.js';

const INCOME_TYPES = ['fecha_fija', 'sin_fecha'];

/** Lo máximo que cabe en `compromisos.monto` y `perfiles_financieros.saldo_inicial`. */
const MAX_AMOUNT = 9_999_999_999.99;

const MAX_NAME_LENGTH = 60;

/** Días de pago por mes: cubre pagos semanales con fecha fija. */
const MAX_PAY_DAYS = 4;

/** Lo mismo que limita el servicio: la bienvenida no llena más compromisos que una cuenta. */
export const MAX_COMMITMENTS = 30;

/** @typedef {{ field: string, problem: string }} FieldProblem */

/**
 * @typedef {object} NewCommitment
 * @property {string} name
 * @property {number} amount Lo que se paga cada vez.
 * @property {number} dayOfMonth En los anclados a una fecha (semanal, cada 15 días, una sola vez), el día de `startDate`.
 * @property {'fixed'|'subscription'} [kind] Pago fijo (arriendo) o suscripción (Netflix). FT-0067.
 * @property {'monthly'|'yearly'|'twice_monthly'|'biweekly'|'weekly'|'once'} [frequency]
 * @property {number|null} [month] Mes del cobro (1 a 12) si es anual.
 * @property {string|null} [startDate] AAAA-MM-DD del primer pago (o el único) si va anclado a una fecha.
 * @property {number|null} [secondDay] Segundo día del mes (1 a 31) si es dos veces al mes.
 * @property {import('./reminders.validator.js').ReminderConfig|null} [reminder] "Avisarme"; `null` = no avisar.
 * @property {string} [createdOn] AAAA-MM-DD en que la persona lo anotó sin cuenta. Solo en la bienvenida (B04-8).
 */

/** Tipos y frecuencias de un compromiso (FT-0067). */
export const COMMITMENT_KINDS = ['fixed', 'subscription'];
export const COMMITMENT_FREQUENCIES = ['monthly', 'yearly', 'twice_monthly', 'biweekly', 'weekly', 'once'];

/** Las que van ancladas a una fecha (`startDate`) y no a un día del mes. */
const ANCHORED = ['weekly', 'biweekly', 'once'];

/** @typedef {{ incomeType: 'fecha_fija'|'sin_fecha'|null, payDays: number[], balance: number|null, resetBalance?: boolean }} ProfileData */

/** @returns {AppError} 400: el cuerpo no es un objeto JSON. */
function invalidBody() {
  return new AppError(400, 'VALIDATION_ERROR', t('El cuerpo de la petición no es válido'));
}

/**
 * @param {FieldProblem[]} details
 * @returns {void}
 * @throws {AppError} 422 con el detalle por campo si hay problemas.
 */
function throwIfInvalid(details) {
  if (details.length > 0) {
    throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), details);
  }
}

/**
 * @param {unknown} body
 * @returns {boolean} `true` si es un objeto normal (no `null`, no una lista).
 */
function isObject(body) {
  return typeof body === 'object' && body !== null && !Array.isArray(body);
}

/**
 * @param {unknown} value
 * @returns {boolean} `true` si es un día del mes (1 a 31).
 */
function isDayOfMonth(value) {
  return Number.isInteger(value) && value >= 1 && value <= 31;
}

/**
 * @param {unknown} v
 * @returns {boolean} `true` si es una fecha AAAA-MM-DD que existe, entre los años 2000 y 2100.
 */
const isDate = (v) =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= '2000' && v < '2101' &&
  !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
  new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

/**
 * @param {unknown} v
 * @returns {boolean} `true` si el campo vino con un valor (ni ausente ni `null`).
 */
const given = (v) => v !== undefined && v !== null;

/**
 * Valida un compromiso. Con `prefix` el campo se nombra dentro de una lista.
 * @param {unknown} source
 * @param {FieldProblem[]} details Lista a la que se añaden los problemas.
 * @param {string} [prefix]
 * @returns {NewCommitment} Datos limpios; solo sirven si `details` sigue vacío.
 */
function readCommitment(source, details, prefix = '') {
  const { name, amount } = isObject(source) ? source : {};
  // FT-0067: tipo y frecuencia. Sin ellos, como siempre: pago fijo mensual.
  const { kind = 'fixed', frequency = 'monthly', month = null, startDate = null, secondDay = null } = isObject(source) ? source : {};
  const anchored = ANCHORED.includes(frequency);
  if (typeof name !== 'string' || name.trim() === '') {
    details.push({ field: `${prefix}name`, problem: t('Es obligatorio') });
  } else if (name.trim().length > MAX_NAME_LENGTH) {
    details.push({ field: `${prefix}name`, problem: t('Máximo {MAX_NAME_LENGTH} caracteres', { MAX_NAME_LENGTH }) });
  }
  const rounded = typeof amount === 'number' ? Math.round(amount * 100) / 100 : NaN;
  if (!Number.isFinite(rounded) || rounded <= 0) {
    details.push({ field: `${prefix}amount`, problem: t('Debe ser un número mayor que 0') });
  } else if (rounded > MAX_AMOUNT) {
    details.push({ field: `${prefix}amount`, problem: t('Es demasiado grande') });
  }
  // Anclado a una fecha, el día del mes sale de `startDate` (los clientes viejos leen `dayOfMonth`).
  let { dayOfMonth } = isObject(source) ? source : {};
  if (given(startDate) && !isDate(startDate)) {
    details.push({ field: `${prefix}startDate`, problem: t('Debe ser una fecha AAAA-MM-DD') });
  } else if (anchored && !given(startDate)) {
    details.push({ field: `${prefix}startDate`, problem: t('Es obligatoria: la fecha del primer pago') });
  } else if (anchored) {
    dayOfMonth = Number(startDate.slice(8, 10));
  }
  if (!anchored && !isDayOfMonth(dayOfMonth)) {
    details.push({ field: `${prefix}dayOfMonth`, problem: t('Debe ser un día entre 1 y 31') });
  } else if (anchored && given(dayOfMonth) && !isDayOfMonth(dayOfMonth)) {
    details.push({ field: `${prefix}dayOfMonth`, problem: t('Debe ser un día entre 1 y 31') });
  }
  if (!COMMITMENT_KINDS.includes(kind)) {
    details.push({ field: `${prefix}kind`, problem: t('Debe ser: {join}', { join: COMMITMENT_KINDS.join(', ') }) });
  }
  if (!COMMITMENT_FREQUENCIES.includes(frequency)) {
    details.push({ field: `${prefix}frequency`, problem: t('Debe ser: {join}', { join: COMMITMENT_FREQUENCIES.join(', ') }) });
  }
  const yearly = frequency === 'yearly';
  if (yearly && !(Number.isInteger(month) && month >= 1 && month <= 12)) {
    details.push({ field: `${prefix}month`, problem: t('Un pago anual necesita el mes del cobro (1 a 12)') });
  } else if (!yearly && given(month)) {
    details.push({ field: `${prefix}month`, problem: t('Solo va con un pago anual') });
  }
  const twice = frequency === 'twice_monthly';
  if (twice && !isDayOfMonth(secondDay)) {
    details.push({ field: `${prefix}secondDay`, problem: t('Un pago dos veces al mes necesita el segundo día (1 a 31)') });
  } else if (twice && secondDay === dayOfMonth) {
    details.push({ field: `${prefix}secondDay`, problem: t('Debe ser distinto del primer día') });
  } else if (!twice && given(secondDay)) {
    details.push({ field: `${prefix}secondDay`, problem: t('Solo va con un pago dos veces al mes') });
  }
  return {
    name: typeof name === 'string' ? name.trim() : undefined,
    amount: rounded,
    dayOfMonth,
    kind,
    frequency,
    month: yearly ? month : null,
    startDate: anchored ? startDate : null,
    secondDay: twice ? secondDay : null,
  };
}

/**
 * Valida cómo le entra la plata al usuario y cuánta tiene. Todo se puede dejar sin responder;
 * los días de pago solo se piden y se guardan con fecha fija.
 * @param {Record<string, unknown>} source
 * @param {FieldProblem[]} details Lista a la que se añaden los problemas.
 * @returns {ProfileData} Datos limpios; solo sirven si `details` sigue vacío.
 */
function readProfile(source, details) {
  const { incomeType = null, payDays = [], balance = null } = source;
  if (incomeType !== null && !INCOME_TYPES.includes(incomeType)) {
    details.push({ field: 'incomeType', problem: t('Debe ser "fecha_fija" o "sin_fecha"') });
  }
  const fixed = incomeType === 'fecha_fija';
  if (fixed) {
    const valid = Array.isArray(payDays) && payDays.length > 0 && payDays.length <= MAX_PAY_DAYS && payDays.every(isDayOfMonth);
    if (!valid) details.push({ field: 'payDays', problem: t('Elige de 1 a {MAX_PAY_DAYS} días entre 1 y 31', { MAX_PAY_DAYS }) });
  }
  const cleanBalance = typeof balance === 'number' ? Math.round(balance * 100) / 100 : balance;
  if (
    cleanBalance !== null &&
    (typeof cleanBalance !== 'number' || !Number.isFinite(cleanBalance) || cleanBalance < 0 || cleanBalance > MAX_AMOUNT)
  ) {
    details.push({ field: 'balance', problem: t('Debe ser un número desde 0') });
  }
  return {
    incomeType,
    payDays: fixed && Array.isArray(payDays) ? [...new Set(payDays)].sort((a, b) => a - b) : [],
    balance: cleanBalance,
  };
}

/**
 * Valida el cuerpo de `PUT /money-profile`: `{ incomeType, payDays, balance, resetBalance }`.
 * `resetBalance` dice que el usuario corrigió el saldo, aunque sea al mismo número de antes.
 * @param {unknown} body
 * @returns {ProfileData}
 * @throws {AppError} 400 o 422 `VALIDATION_ERROR`.
 */
export function parseProfile(body) {
  if (!isObject(body)) throw invalidBody();
  const details = [];
  const profile = readProfile(body, details);
  throwIfInvalid(details);
  return { ...profile, resetBalance: body.resetBalance === true };
}

/**
 * Valida el cuerpo de `POST /money-profile/welcome`. Un cuerpo vacío significa que el usuario
 * omitió la bienvenida. Los compromisos con el mismo nombre se toman como uno solo.
 * @param {unknown} body
 * @returns {ProfileData & { commitments: NewCommitment[] }}
 * @throws {AppError} 400 o 422 `VALIDATION_ERROR`.
 */
export function parseWelcome(body) {
  const source = body ?? {};
  if (!isObject(source)) throw invalidBody();
  const details = [];
  const profile = readProfile(source, details);
  const { commitments = [] } = source;
  if (!Array.isArray(commitments) || commitments.length > MAX_COMMITMENTS) {
    details.push({ field: 'commitments', problem: t('Debe ser una lista de hasta {MAX_COMMITMENTS}', { MAX_COMMITMENTS }) });
    throwIfInvalid(details);
  }
  // `createdOn` sale como vino: su rango se revisa después de la llave (`checkWelcomeDates`). Sin él, el
  // pago queda igual que antes de B04-8 y una llave vieja sigue siendo repetición.
  const clean = commitments.map((item, i) => {
    const commitment = readCommitment(item, details, `commitments[${i}].`);
    return isObject(item) && given(item.createdOn) ? { ...commitment, createdOn: item.createdOn } : commitment;
  });
  const answers = readWelcomeAnswers(source, details);
  throwIfInvalid(details);
  return { ...profile, commitments: clean, answers };
}

const DEBT_KINDS = ['tarjeta', 'cuotas', 'prestamo_banco', 'prestamo_informal'];
const IMPROVE_FIRST = ['gastos', 'ahorro', 'deudas', 'aprender', 'llegar'];
const USUALLY_ENOUGH = ['si', 'a_veces', 'casi_nunca'];

/**
 * Respuestas nuevas de la bienvenida (contrato B04-1 §5.2). Un campo que no viene no se devuelve,
 * para no borrar lo que ya estaba; `null` sí se devuelve: la persona prefirió omitir.
 * @param {Record<string, unknown>} source
 * @param {FieldProblem[]} details
 * @returns {{ debts?: string[]|null, improveFirst?: string|null, usuallyEnough?: string|null }}
 */
function readWelcomeAnswers(source, details) {
  const answers = {};
  if ('debts' in source) {
    const { debts } = source;
    const valid =
      debts === null ||
      (Array.isArray(debts) &&
        ((debts.length === 1 && debts[0] === 'ninguna') ||
          (debts.length > 0 && debts.every((d) => DEBT_KINDS.includes(d)) && new Set(debts).size === debts.length)));
    if (valid) answers.debts = debts;
    else details.push({ field: 'debts', problem: t('Debe ser ["ninguna"] o de 1 a 4 tipos de deuda distintos') });
  }
  for (const [field, values] of [['improveFirst', IMPROVE_FIRST], ['usuallyEnough', USUALLY_ENOUGH]]) {
    if (!(field in source)) continue;
    if (source[field] === null || values.includes(source[field])) answers[field] = source[field];
    else details.push({ field, problem: t('Valor no permitido') });
  }
  return answers;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Valida el cuerpo de `PUT /money-profile/save-first` (contrato B17-1 §7). Para apagar basta `active: false`:
 * lo demás se ignora.
 * @param {unknown} body
 * @returns {{ active: false }|{ active: true, mode: 'percent'|'fixed', value: number, metaId: string }}
 * @throws {AppError} 400 si no es un objeto; 422 con el detalle por campo.
 */
export function parseSaveFirst(body) {
  if (!isObject(body)) throw invalidBody();
  const { active, mode, metaId } = body;
  if (typeof active !== 'boolean') throwIfInvalid([{ field: 'active', problem: t('Debe ser true o false') }]);
  if (!active) return { active };
  const details = [];
  let { value } = body;
  if (mode === 'percent') {
    if (!Number.isInteger(value) || value < 1 || value > 100) {
      details.push({ field: 'value', problem: t('Debe ser un entero entre 1 y {max}', { max: 100 }) });
    }
  } else if (mode === 'fixed') {
    // Primero al centavo y después se revisa: 0,004 no puede llegar como 0 a la base.
    value = typeof value === 'number' ? Math.round(value * 100) / 100 : NaN;
    if (!Number.isFinite(value) || value <= 0) details.push({ field: 'value', problem: t('Debe ser un número mayor que 0') });
    else if (value > MAX_AMOUNT) details.push({ field: 'value', problem: t('Es demasiado grande') });
  } else {
    details.push({ field: 'mode', problem: t('Debe ser: {join}', { join: 'percent, fixed' }) });
  }
  if (typeof metaId !== 'string' || !UUID_RE.test(metaId)) details.push({ field: 'metaId', problem: t('Debe ser el id de una meta') });
  throwIfInvalid(details);
  return { active, mode, value, metaId: metaId.toLowerCase() };
}

/**
 * Lee `expectedVersion` (opcional) de un cuerpo de escritura del perfil: la `version` que el cliente
 * leyó en `GET /money-profile`. Sin el campo (o `null`), se guarda como siempre.
 * @param {unknown} body
 * @returns {number|null}
 * @throws {AppError} 422 `VALIDATION_ERROR` si no es un entero desde 0.
 */
export function parseExpectedVersion(body) {
  const value = isObject(body) ? body.expectedVersion : undefined;
  if (value === undefined || value === null) return null;
  if (Number.isInteger(value) && value >= 0 && value <= 2_147_483_647) return value;
  throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [
    { field: 'expectedVersion', problem: t('Debe ser un entero desde 0') },
  ]);
}

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;

/**
 * Valida la cabecera `Idempotency-Key` (opcional).
 * @param {string|undefined} value
 * @returns {string|null} `null` si no vino.
 * @throws {AppError} 400 `VALIDATION_ERROR` si vino mal formada.
 */
export function parseIdempotencyKey(value) {
  if (value === undefined) return null;
  if (IDEMPOTENCY_KEY_RE.test(value)) return value;
  throw new AppError(400, 'VALIDATION_ERROR', t('Datos inválidos'), [
    { field: 'Idempotency-Key', problem: t('Debe tener de 8 a 128 letras, números o . _ : -') },
  ]);
}

/**
 * Valida el cuerpo de `POST /money-profile/commitments` y de `PUT .../:id`.
 * @param {unknown} body
 * @returns {NewCommitment}
 * @throws {AppError} 400 o 422 `VALIDATION_ERROR`.
 */
export function parseCommitment(body) {
  if (!isObject(body)) throw invalidBody();
  const details = [];
  const commitment = readCommitment(body, details);
  // "Avisarme" (FT-0067): opcional; `null` quita el aviso; sin el campo no se toca.
  if ('reminder' in body) {
    commitment.reminder = body.reminder === null ? null : parseReminder(body.reminder, details);
  }
  throwIfInvalid(details);
  return commitment;
}

const SOURCE_KINDS = ['sueldo', 'comisiones', 'proyectos', 'diario', 'mesada'];
const FREQUENCIES = ['mensual', 'quincenal', 'semanal', 'diario', 'irregular'];
const MAX_SOURCES = 8;
const MAX_LAST_MONTHS = 6;

/** Nombre por defecto de cada fuente, si el usuario no escribió uno. */
const DEFAULT_NAMES = {
  get sueldo() { return t('Sueldo'); },
  get comisiones() { return t('Sueldo y comisiones'); },
  get proyectos() { return t('Proyectos'); },
  get diario() { return t('Trabajo por días'); },
  get mesada() { return t('Mesada'); },
};

/**
 * Lee un monto opcional (`null` si no lo dijo).
 * @param {unknown} value
 * @param {string} field Nombre del campo para el error.
 * @param {FieldProblem[]} details
 * @returns {number|null}
 */
function readOptionalAmount(value, field, details) {
  if (value === null || value === undefined || value === '') return null;
  const rounded = typeof value === 'number' ? Math.round(value * 100) / 100 : NaN;
  if (!Number.isFinite(rounded) || rounded < 0 || rounded > MAX_AMOUNT) {
    details.push({ field, problem: t('Debe ser un número desde 0') });
    return null;
  }
  return rounded;
}

/**
 * Valida una fuente de ingreso (FT-0060). Todo menos el tipo es opcional: el usuario responde
 * "más o menos" y nunca se le bloquea.
 * @param {unknown} source
 * @param {FieldProblem[]} details
 * @param {string} prefix
 * @returns {import('../services/income.logic.js').IncomeSource}
 */
function readSource(source, details, prefix) {
  const { kind, name, frequency = 'mensual', payDays = [], amount, low, high, lastMonths = [], workDays = null } = isObject(source) ? source : {};
  if (!SOURCE_KINDS.includes(kind)) details.push({ field: `${prefix}kind`, problem: t('Debe ser uno de: {join}', { join: SOURCE_KINDS.join(', ') }) });
  if (!FREQUENCIES.includes(frequency)) details.push({ field: `${prefix}frequency`, problem: t('Debe ser uno de: {join}', { join: FREQUENCIES.join(', ') }) });
  const cleanName = typeof name === 'string' && name.trim() ? name.trim() : (typeof kind === 'string' && DEFAULT_NAMES[kind]) || t('Ingreso');
  if (cleanName.length > MAX_NAME_LENGTH) details.push({ field: `${prefix}name`, problem: t('Máximo {MAX_NAME_LENGTH} caracteres', { MAX_NAME_LENGTH }) });
  if (!Array.isArray(payDays) || payDays.length > MAX_PAY_DAYS || !payDays.every(isDayOfMonth)) {
    details.push({ field: `${prefix}payDays`, problem: t('Hasta {MAX_PAY_DAYS} días entre 1 y 31', { MAX_PAY_DAYS }) });
  }
  if (!Array.isArray(lastMonths) || lastMonths.length > MAX_LAST_MONTHS) {
    details.push({ field: `${prefix}lastMonths`, problem: t('Una lista de hasta {MAX_LAST_MONTHS} montos', { MAX_LAST_MONTHS }) });
  }
  if (workDays !== null && !(Number.isInteger(workDays) && workDays >= 1 && workDays <= 7)) {
    details.push({ field: `${prefix}workDays`, problem: t('Debe ser de 1 a 7 días') });
  }
  return {
    kind,
    name: cleanName,
    frequency,
    payDays: Array.isArray(payDays) ? [...new Set(payDays)].sort((a, b) => a - b) : [],
    amount: readOptionalAmount(amount, `${prefix}amount`, details),
    low: readOptionalAmount(low, `${prefix}low`, details),
    high: readOptionalAmount(high, `${prefix}high`, details),
    lastMonths: Array.isArray(lastMonths)
      ? lastMonths.slice(0, MAX_LAST_MONTHS).map((m, i) => readOptionalAmount(m, `${prefix}lastMonths[${i}]`, details) ?? 0)
      : [],
    workDays,
  };
}

/**
 * Valida el cuerpo de `PUT /money-profile/sources`: `{ sources: [...] }`. Una lista vacía borra las fuentes.
 * @param {unknown} body
 * @returns {import('../services/income.logic.js').IncomeSource[]}
 * @throws {AppError} 400 o 422 `VALIDATION_ERROR`.
 */
export function parseSources(body) {
  if (!isObject(body)) throw invalidBody();
  const { sources } = body;
  if (!Array.isArray(sources) || sources.length > MAX_SOURCES) {
    throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [
      { field: 'sources', problem: t('Debe ser una lista de hasta {MAX_SOURCES}', { MAX_SOURCES }) },
    ]);
  }
  const details = [];
  const clean = sources.map((s, i) => readSource(s, details, `sources[${i}].`));
  throwIfInvalid(details);
  return clean;
}

/** Lo más viejo que puede ser el alta de un pago anotado sin cuenta (contrato B04-1 §2.5). */
const MAX_CREATED_DAYS = 31;

/**
 * Lee `createdOn`: el día en que la persona anotó un pago, de hoy a 31 días atrás (contrato B04-1 §2.5).
 * @param {unknown} source El pago.
 * @param {string} today AAAA-MM-DD de la persona.
 * @param {FieldProblem[]} details
 * @param {string} [prefix]
 * @returns {string} Solo sirve si `details` sigue vacío.
 */
export function readCreatedOn(source, today, details, prefix = '') {
  const value = isObject(source) ? source.createdOn : undefined;
  const oldest = new Date(Date.parse(`${today}T00:00:00Z`) - MAX_CREATED_DAYS * 86_400_000).toISOString().slice(0, 10);
  if (!isDate(value) || value > today || value < oldest) {
    details.push({ field: `${prefix}createdOn`, problem: t('Debe ser una fecha AAAA-MM-DD, de hoy a {MAX_CREATED_DAYS} días atrás', { MAX_CREATED_DAYS }) });
  }
  return value;
}

/**
 * @param {unknown} value Hace cuánto dijo el saldo, en milisegundos.
 * @param {FieldProblem[]} details
 * @returns {void}
 */
function checkBalancePendingMs(value, details) {
  if (!Number.isInteger(value) || value < 0 || value > MAX_PENDING_MS) {
    details.push({ field: 'balancePendingMs', problem: t('Debe ser un entero de 0 a 180 días en milisegundos') });
  }
}

/**
 * Revisa las dos fechas de la bienvenida que dependen de la hora actual (contrato B04-1 §2.5). Va aparte de
 * `parseWelcome` porque solo se revisan si la llave es nueva: repetir días después un envío ya aplicado
 * responde la repetición, no 422.
 * @param {{ commitments: Array<{ createdOn?: unknown }>, balancePendingMs: unknown }} data
 * @param {string} today AAAA-MM-DD de la persona.
 * @returns {void}
 * @throws {AppError} 422 `VALIDATION_ERROR`.
 */
export function checkWelcomeDates({ commitments, balancePendingMs }, today) {
  const details = [];
  if (balancePendingMs !== null) checkBalancePendingMs(balancePendingMs, details);
  commitments.forEach((c, i) => {
    if ('createdOn' in c) readCreatedOn(c, today, details, `commitments[${i}].`);
  });
  throwIfInvalid(details);
}

/** Lo mismo que un lote de `/sync/batch`. */
const MAX_GUEST_EXPENSES = 200;

/** Lo único que se lee de cada gasto del invitado: ni tarjeta, ni otra moneda, ni datos de cuenta. */
const GUEST_EXPENSE_FIELDS = ['amount', 'type', 'date', 'description', 'category', 'pendingMs'];

/**
 * @param {unknown} source
 * @param {FieldProblem[]} details
 * @param {string} prefix
 * @returns {ReturnType<typeof parseCreateTransaction>|undefined} `undefined` si algo no sirve.
 */
function readGuestExpense(source, details, prefix) {
  const fields = isObject(source) ? GUEST_EXPENSE_FIELDS.filter((f) => f in source).map((f) => [f, source[f]]) : [];
  try {
    return parseCreateTransaction(Object.fromEntries(fields));
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    details.push(...err.details.map((d) => ({ ...d, field: prefix + d.field })));
    return undefined;
  }
}

/**
 * Valida el cuerpo de `POST /liquidity/free/guest` (contrato B04-1 V1.4 §5.6). Lo que no está en la
 * lista (`today`, `userId`, las respuestas del primer paso) se ignora.
 * @param {unknown} body
 * @param {string} today AAAA-MM-DD en Bogotá.
 * @returns {{ balance: number|null, balancePendingMs: number, commitments: Array<NewCommitment & { createdOn: string }>, sources: import('../services/income.logic.js').IncomeSource[], expenses: object[] }}
 * @throws {AppError} 400 o 422 `VALIDATION_ERROR`.
 */
export function parseGuestFree(body, today) {
  if (!isObject(body)) throw invalidBody();
  const { balancePendingMs = 0, commitments = [], sources, expenses = [] } = body;
  const details = [];
  const { balance } = readProfile({ balance: body.balance }, details);
  checkBalancePendingMs(balancePendingMs, details);
  if (!Array.isArray(commitments) || commitments.length > MAX_COMMITMENTS) {
    details.push({ field: 'commitments', problem: t('Debe ser una lista de hasta {MAX_COMMITMENTS}', { MAX_COMMITMENTS }) });
  }
  if (!Array.isArray(sources) || sources.length === 0 || sources.length > MAX_SOURCES) {
    details.push({ field: 'sources', problem: t('Debe ser una lista de 1 a {MAX_SOURCES}', { MAX_SOURCES }) });
  }
  if (!Array.isArray(expenses) || expenses.length > MAX_GUEST_EXPENSES) {
    details.push({ field: 'expenses', problem: t('Debe ser una lista de hasta {MAX_GUEST_EXPENSES}', { MAX_GUEST_EXPENSES }) });
  }
  throwIfInvalid(details);
  const clean = {
    balance,
    balancePendingMs,
    commitments: commitments.map((c, i) => ({
      ...readCommitment(c, details, `commitments[${i}].`),
      createdOn: readCreatedOn(c, today, details, `commitments[${i}].`),
    })),
    sources: sources.map((s, i) => readSource(s, details, `sources[${i}].`)),
    expenses: expenses.map((e, i) => readGuestExpense(e, details, `expenses[${i}].`)),
    answers: readWelcomeAnswers(body, details),
  };
  throwIfInvalid(details);
  return clean;
}

/**
 * Valida `?amount=` de `GET /money-profile/income/split`.
 * @param {Record<string, unknown>} query
 * @returns {number}
 * @throws {AppError} 422 `VALIDATION_ERROR`.
 */
export function parseSplitQuery(query) {
  const amount = Number(query.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) {
    throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [{ field: 'amount', problem: t('Debe ser un número mayor que 0') }]);
  }
  return amount;
}
