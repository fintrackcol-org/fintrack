import { AppError } from '../errors/app-error.js';
import { parseReminder } from './reminders.validator.js';
import { t } from '../i18n/index.js';
import { hasCentPerInstallment } from '../services/debt-schedule.js';

/** Lo máximo que cabe en `numeric(12,2)`. */
const MAX_AMOUNT = 9_999_999_999.99;
const KINDS = ['receivable', 'payable'];
/** Cada cuánto es una cuota (FT-0064). */
const FREQUENCIES = ['weekly', 'biweekly', 'monthly'];
/** Tope de captura de cada tipo de tasa, como fracción (contrato motor-deuda §2): 1 = 100 %. */
const MAX_RATE = { ea: 100, monthly: 1 };
const cents = (n) => Math.round(n * 100) / 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** @typedef {{ field: string, problem: string }} FieldProblem */

/**
 * @param {unknown} body
 * @returns {void} Lanza 400 si no es un objeto JSON.
 */
function requireObject(body) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppError(400, 'VALIDATION_ERROR', t('El cuerpo de la petición no es válido'));
  }
}

/**
 * @param {FieldProblem[]} details
 * @returns {void} Lanza 422 si hay problemas.
 */
function throwIfInvalid(details) {
  if (details.length > 0) throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), details);
}

/**
 * @param {unknown} v
 * @returns {boolean} Si es una fecha AAAA-MM-DD que existe, entre 1900 y 2200: fuera de ahí el calendario
 * de cuotas se daña (0050 se vuelve 1950 y 9999 más un mes ya no es AAAA-MM-DD) (B20-2b).
 */
const isDate = (v) =>
  typeof v === 'string' &&
  /^(19|2[01])\d{2}-\d{2}-\d{2}$|^2200-\d{2}-\d{2}$/.test(v) &&
  new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

/**
 * Tasa, cuota y saldo de capital de una deuda (B20-17, contrato motor-deuda §12). `null` borra el dato:
 * en la tasa es «No lo sé», que nunca se guarda como 0.
 * @param {object} body
 * @param {FieldProblem[]} details
 * @param {object} out Se le agregan los que vengan.
 */
function readInterest(body, details, out) {
  const money = (value, field) => {
    if (typeof value === 'number' && cents(value) > 0 && value <= MAX_AMOUNT) return cents(value);
    details.push({ field, problem: t('Debe ser un número mayor que 0') });
    return null;
  };
  if (body.rate === null) out.rate = null;
  else if (body.rate !== undefined) {
    const { type, value } = Object(body.rate);
    if (!Object.keys(MAX_RATE).includes(type)) {
      details.push({ field: 'rate.type', problem: t('Debe ser: {join}', { join: Object.keys(MAX_RATE).join(', ') }) });
    } else if (typeof value !== 'number' || !(value >= 0 && value <= MAX_RATE[type]) || Number(value.toFixed(6)) !== value) {
      details.push({ field: 'rate.value', problem: t('Debe ser una fracción entre 0 y {max}, con 6 decimales como máximo', { max: MAX_RATE[type] }) });
    } else out.rate = { type, value };
  }
  if (body.minimumPayment === null) out.minimumPayment = null;
  else if (body.minimumPayment !== undefined) {
    const { amount, frequency } = Object(body.minimumPayment);
    out.minimumPayment = { amount: money(amount, 'minimumPayment.amount'), frequency };
    if (!FREQUENCIES.includes(frequency)) {
      details.push({ field: 'minimumPayment.frequency', problem: t('Debe ser: {join}', { join: FREQUENCIES.join(', ') }) });
    }
  }
  if (body.principal !== undefined) out.principal = body.principal === null ? null : money(body.principal, 'principal');
}

/**
 * Con intereses hace falta el saldo de capital: `amount` puede traerlos ya sumados y se cobrarían dos
 * veces (contrato motor-deuda §2.1). Mira la cuenta completa: lo leído al crear, la fila al editar.
 * @param {{ rate?: { value: number }|null, principal?: number|null }} debt
 * @param {FieldProblem[]} details
 */
export function checkPrincipal({ rate, principal }, details) {
  if (rate?.value > 0 && !principal) details.push({ field: 'principal', problem: t('Es obligatorio si te cobran intereses') });
}

/**
 * Lee los campos editables que vengan (los ausentes se omiten).
 * @param {object} body
 * @param {FieldProblem[]} details
 * @returns {{ person?: string, amount?: number, dueDate?: string|null, note?: string|null, reminder?: import('./reminders.validator.js').ReminderConfig, rate?: object|null, minimumPayment?: object|null, principal?: number|null }}
 */
function readFields(body, details) {
  const out = {};
  if (body.person !== undefined) {
    const person = typeof body.person === 'string' ? body.person.trim() : '';
    if (person.length >= 1 && person.length <= 60) out.person = person;
    else details.push({ field: 'person', problem: t('Debe tener entre 1 y 60 caracteres') });
  }
  if (body.amount !== undefined) {
    const ok = typeof body.amount === 'number' && Number.isFinite(body.amount);
    if (ok && cents(body.amount) > 0 && body.amount <= MAX_AMOUNT) out.amount = cents(body.amount);
    else details.push({ field: 'amount', problem: t('Debe ser un número mayor que 0') });
  }
  if (body.dueDate !== undefined) {
    if (body.dueDate === null || body.dueDate === '') out.dueDate = null;
    else if (isDate(body.dueDate)) out.dueDate = body.dueDate;
    else details.push({ field: 'dueDate', problem: t('Debe ser una fecha AAAA-MM-DD') });
  }
  if (body.note !== undefined) {
    const note = typeof body.note === 'string' ? body.note.trim() : body.note;
    if (note === null || note === '') out.note = null;
    else if (typeof note === 'string' && note.length <= 200) out.note = note;
    else details.push({ field: 'note', problem: t('Máximo 200 caracteres') });
  }
  // FT-0064: cuándo se prestó y, si es a cuotas, cuántas y cada cuánto.
  if (body.loanDate !== undefined) {
    if (body.loanDate === null || body.loanDate === '') out.loanDate = null;
    else if (isDate(body.loanDate)) out.loanDate = body.loanDate;
    else details.push({ field: 'loanDate', problem: t('Debe ser una fecha AAAA-MM-DD') });
  }
  if (body.installments !== undefined) {
    if (body.installments === null) out.installments = null;
    else if (Number.isInteger(body.installments) && body.installments >= 2 && body.installments <= 360) out.installments = body.installments;
    else details.push({ field: 'installments', problem: t('Debe ser un entero entre 2 y 360, o null para fecha fija') });
  }
  if (body.frequency !== undefined) {
    if (body.frequency === null) out.frequency = null;
    else if (FREQUENCIES.includes(body.frequency)) out.frequency = body.frequency;
    else details.push({ field: 'frequency', problem: t('Debe ser: {join}', { join: FREQUENCIES.join(', ') }) });
  }
  readInterest(body, details, out);
  // Bloque "Avisarme" (FT-0063): cuándo, a qué hora y por dónde.
  if (body.reminder !== undefined) {
    const reminder = parseReminder(body.reminder, details);
    if (reminder) out.reminder = reminder;
  }
  return out;
}

/**
 * A cuotas hace falta cuántas, cada cuánto y la fecha de la primera (`dueDate`); y el préstamo no
 * puede ser después de la primera cuota.
 * @param {object} data Lo leído por `readFields`.
 * @param {FieldProblem[]} details
 */
function checkInstallments(data, details) {
  if (data.installments) {
    if (!data.frequency) details.push({ field: 'frequency', problem: t('Es obligatoria con cuotas') });
    if (!data.dueDate) details.push({ field: 'dueDate', problem: t('Con cuotas es la fecha de la primera cuota') });
  }
  // Cada cuota tiene que ser de al menos un centavo: con menos salen cuotas de 0 que se cuentan pagadas (B20-2b).
  if (data.installments && data.amount !== undefined && !hasCentPerInstallment(data.amount, data.installments)) {
    details.push({ field: 'amount', problem: t('Muy poco para tantas cuotas: cada cuota debe ser de al menos 0,01') });
  }
  if (data.loanDate && data.dueDate && data.loanDate > data.dueDate) {
    details.push({ field: 'loanDate', problem: t('No puede ser después de la fecha de pago') });
  }
}

/**
 * Valida `POST /debts`.
 * @param {unknown} body
 * @returns {{ kind: 'receivable'|'payable', person: string, amount: number, dueDate?: string|null, note?: string|null }}
 */
export function parseNewDebt(body) {
  requireObject(body);
  const details = [];
  if (!KINDS.includes(body.kind)) {
    details.push({ field: 'kind', problem: t('Debe ser: {join}', { join: KINDS.join(', ') }) });
  }
  const data = readFields(body, details);
  for (const f of ['person', 'amount']) {
    if (body[f] === undefined) details.push({ field: f, problem: t('Es obligatorio') });
  }
  checkInstallments(data, details);
  if (!details.some((d) => d.field === 'principal')) checkPrincipal(data, details);
  // La cuota que el usuario tenía como pago fijo: se borra al crear la deuda (no se resta dos veces).
  let replacesCommitmentId = null;
  if (body.replacesCommitmentId !== undefined && body.replacesCommitmentId !== null) {
    if (typeof body.replacesCommitmentId !== 'string' || !UUID_RE.test(body.replacesCommitmentId)) {
      details.push({ field: 'replacesCommitmentId', problem: t('Debe ser un UUID') });
    } else if (body.kind !== 'payable' || !data.installments) {
      details.push({ field: 'replacesCommitmentId', problem: t('Solo va con una cuenta por pagar a cuotas') });
    } else {
      replacesCommitmentId = body.replacesCommitmentId;
    }
  }
  throwIfInvalid(details);
  return { kind: body.kind, ...data, replacesCommitmentId };
}

/**
 * Valida `PUT /debts/:id` (todo opcional; el tipo no se cambia).
 * @param {unknown} body
 * @returns {{ person?: string, amount?: number, dueDate?: string|null, note?: string|null }}
 */
export function parseDebtChanges(body) {
  requireObject(body);
  const details = [];
  if (body.kind !== undefined) {
    details.push({ field: 'kind', problem: t('No se cambia: borra la cuenta y créala de nuevo') });
  }
  const data = readFields(body, details);
  if (Object.keys(data).length === 0 && details.length === 0) {
    details.push({ field: 'body', problem: t('No hay nada que cambiar') });
  }
  // Pasar a cuotas se pide completo: cuántas, cada cuánto y la primera fecha.
  if (data.installments) checkInstallments(data, details);
  throwIfInvalid(details);
  return data;
}

/**
 * Valida `POST /debts/:id/settle`.
 * @param {unknown} body Puede venir vacío.
 * @returns {{ createTransaction: boolean, date?: string }}
 */
export function parseSettle(body) {
  const input = body ?? {};
  requireObject(input);
  const details = [];
  const out = { createTransaction: true };
  if (input.createTransaction !== undefined) {
    if (typeof input.createTransaction === 'boolean')
      out.createTransaction = input.createTransaction;
    else details.push({ field: 'createTransaction', problem: t('Debe ser true o false') });
  }
  if (input.date !== undefined) {
    if (isDate(input.date)) out.date = input.date;
    else details.push({ field: 'date', problem: t('Debe ser una fecha AAAA-MM-DD') });
  }
  throwIfInvalid(details);
  return out;
}

/**
 * Valida `POST /debts/:id/payments` (FT-0064): un abono.
 * @param {unknown} body
 * @returns {{ amount: number, date?: string, createTransaction: boolean }}
 */
export function parsePayment(body) {
  requireObject(body);
  const details = [];
  const out = { createTransaction: true };
  const ok = typeof body.amount === 'number' && Number.isFinite(body.amount);
  if (ok && cents(body.amount) > 0 && body.amount <= MAX_AMOUNT) out.amount = cents(body.amount);
  else details.push({ field: 'amount', problem: t('Debe ser un número mayor que 0') });
  if (body.date !== undefined) {
    if (isDate(body.date)) out.date = body.date;
    else details.push({ field: 'date', problem: t('Debe ser una fecha AAAA-MM-DD') });
  }
  if (body.createTransaction !== undefined) {
    if (typeof body.createTransaction === 'boolean') out.createTransaction = body.createTransaction;
    else details.push({ field: 'createTransaction', problem: t('Debe ser true o false') });
  }
  throwIfInvalid(details);
  return out;
}
