import { AppError } from '../errors/app-error.js';
import { MAX_DAYS, getLiquidity as project } from '../services/liquidity.service.js';
import { t } from '../i18n/index.js';
import { getFree } from '../services/free-number.service.js';
import { guestFree } from '../services/guest-free.service.js';

/**
 * Ninguna respuesta del número libre se guarda en una caché (B03-1 R18), tampoco las de error.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 * @returns {void}
 */
export function noStore(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  next();
}

/**
 * `GET /api/v1/liquidity/free`: el número libre hasta el próximo ingreso (contrato B03-1 V1.2). Sin
 * parámetros: solo usa la persona del token.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function getFreeNumber(req, res) {
  res.json(await getFree(req.userId));
}

/**
 * `POST /api/v1/liquidity/free/guest`: el número libre sin cuenta (contrato B04-1 V1.4 §5.6). No mira
 * `Authorization`, no toca la base y no guarda nada.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {void}
 */
export function postGuestFree(req, res) {
  res.json(guestFree(req.body));
}

/**
 * `GET /api/v1/liquidity?days=45`: plata día por día, cuándo y cuánto faltaría y cuánto puede
 * gastar al día para llegar (FT-0059). `days` entre 1 y 90.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
export async function getLiquidity(req, res) {
  let days;
  if (req.query.days !== undefined) {
    days = Number(req.query.days);
    if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
      throw new AppError(422, 'VALIDATION_ERROR', t('Datos inválidos'), [
        { field: 'days', problem: t('Debe ser un entero entre 1 y {MAX_DAYS}', { MAX_DAYS }) },
      ]);
    }
  }
  res.json(await project(req.userId, days));
}
