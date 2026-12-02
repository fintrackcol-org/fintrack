import { Router } from 'express';
import {
  getVapidPublicKey,
  registerDevice,
  subscribe,
  unregisterDevice,
  unsubscribe,
} from '../controllers/push.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';

/**
 * Rutas de notificaciones push (se montan en `/api/v1/push`). Todas exigen access token.
 * - `GET /vapid-public-key` → llave pública VAPID.
 * - `POST /subscribe` → registra la suscripción del navegador.
 * - `DELETE /subscribe` → elimina la suscripción.
 * - `POST /devices` → registra el token FCM del celular (app móvil).
 * - `DELETE /devices` → borra el token FCM del celular.
 */
const router = Router();

router.use(requireAuth);
router.get('/vapid-public-key', getVapidPublicKey);
router.post('/subscribe', subscribe);
router.delete('/subscribe', unsubscribe);
router.post('/devices', registerDevice);
router.delete('/devices', unregisterDevice);

export default router;
