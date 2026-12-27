import { getPlan as buildPlan } from '../services/money-plan.service.js';
import { getCalendar as buildCalendar } from '../services/payment-calendar.service.js';
import * as moneyProfile from '../services/money-profile.service.js';
import { parseMonthQuery } from '../validators/budgets.validator.js';
import * as income from '../services/income.service.js';
import { AppError } from '../errors/app-error.js';
import { isValidDate } from '../validators/transactions.validator.js';
import {
  parseCommitment,
  parseExpectedVersion,
  parseIdempotencyKey,
  parseProfile,
  parseSaveFirst,
  parseSources,
  parseSplitQuery,
  parseWelcome,
} from '../validators/money-profile.validator.js';
import { t } from '../i18n/index.js';

/**
 * `GET /api/v1/money-profile`: perfil del usuario con sus compromisos.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function getProfile(req, res) {
  res.json(await moneyProfile.get(req.userId));
}

/**
 * `GET /api/v1/money-profile/plan`: cuánto puede gastar o necesita ganar el usuario hoy.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function getPlan(req, res) {
  res.json(await buildPlan(req.userId));
}

/**
 * `GET /api/v1/money-profile/calendar?month=AAAA-MM`: pagos del mes y cuánto le queda al usuario
 * después de cada uno (FT-0025). Sin `month`, el actual.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function getCalendar(req, res) {
  res.json(await buildCalendar(req.userId, parseMonthQuery(req.query)));
}

/**
 * `PUT /api/v1/money-profile`: cambia cómo le entra la plata y cuánta tiene.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function putProfile(req, res) {
  res.json(await moneyProfile.update(req.userId, parseProfile(req.body), parseExpectedVersion(req.body)));
}

/**
 * `PUT /api/v1/money-profile/save-first`: activa, cambia o apaga «apartar primero» (B17-2).
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function putSaveFirst(req, res) {
  res.json(await moneyProfile.setSaveFirst(req.userId, parseSaveFirst(req.body), parseExpectedVersion(req.body)));
}

/**
 * `GET /api/v1/money-profile/adjustments?from=&to=`: correcciones de saldo, para el historial (FT-0062).
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function getAdjustments(req, res) {
  const { from, to } = req.query;
  const details = ['from', 'to']
    .filter((field) => req.query[field] !== undefined && !isValidDate(req.query[field]))
    .map((field) => ({ field, problem: t('Debe ser una fecha AAAA-MM-DD') }));
  if (details.length > 0) throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), details);
  res.json({ data: await moneyProfile.listAdjustments(req.userId, { from, to }) });
}

/**
 * `POST /api/v1/money-profile/welcome`: guarda la bienvenida; sin datos, la marca como omitida.
 * Con `Idempotency-Key`, repetirla no aplica nada otra vez y responde el perfil actual con
 * `Idempotent-Replayed: true` (ver docs/idempotencia-bienvenida.md).
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function postWelcome(req, res) {
  const key = parseIdempotencyKey(req.get('Idempotency-Key'));
  const data = parseWelcome(req.body);
  // Aparte de `data`: la app la recalcula en cada intento y no puede entrar en la huella de la llave (B04-1 §2.5).
  const balancePendingMs = req.body?.balancePendingMs ?? null;
  const { profile, replayed } = await moneyProfile.finishWelcome(
    req.userId,
    data,
    key,
    parseExpectedVersion(req.body),
    balancePendingMs,
  );
  if (replayed) res.set('Idempotent-Replayed', 'true');
  res.json(profile);
}

/**
 * `POST /api/v1/money-profile/first-step`: el primer paso al cerrar la bienvenida (B02-7).
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function postFirstStep(req, res) {
  res.json(await moneyProfile.firstStep(req.userId));
}

/**
 * `POST /api/v1/money-profile/tutorial`: marca el tutorial de primera vez como visto (FT-0071).
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function postTutorial(req, res) {
  res.json(await moneyProfile.finishTutorial(req.userId));
}

/**
 * `POST /api/v1/money-profile/commitments`: crea un compromiso y responde 201.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function postCommitment(req, res) {
  res.status(201).json(await moneyProfile.createCommitment(req.userId, parseCommitment(req.body)));
}

/**
 * `PUT /api/v1/money-profile/commitments/:id`: cambia un compromiso.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function putCommitment(req, res) {
  const body = await moneyProfile.keepStoredFrequency(req.userId, req.params.id, req.body);
  res.json(await moneyProfile.updateCommitment(req.userId, req.params.id, parseCommitment(body)));
}

/**
 * `DELETE /api/v1/money-profile/commitments/:id`: elimina un compromiso y responde 204.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function deleteCommitment(req, res) {
  await moneyProfile.removeCommitment(req.userId, req.params.id);
  res.status(204).end();
}

/**
 * `GET /api/v1/money-profile/income`: cómo y cuánto le entra la plata al usuario (FT-0060).
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function getIncome(req, res) {
  res.json(await income.getIncome(req.userId));
}

/**
 * `GET /api/v1/money-profile/income/split?amount=`: cómo repartir un ingreso (FT-0060).
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function getSplit(req, res) {
  res.json(await income.split(req.userId, parseSplitQuery(req.query)));
}

/**
 * `PUT /api/v1/money-profile/sources`: reemplaza las fuentes de ingreso (FT-0060).
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function putSources(req, res) {
  res.json(await income.saveSources(req.userId, parseSources(req.body), parseExpectedVersion(req.body)));
}
