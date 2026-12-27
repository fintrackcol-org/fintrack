import { Router } from 'express';
import {
  deleteMe,
  getMe,
  getReminderSettings,
  patchMe,
  postTerms,
  putDataConsent,
  putReminderSettings,
} from '../controllers/users.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';

/**
 * Rutas de usuario (se montan en `/api/v1/users`). Todas exigen access token.
 * - `GET /me` → perfil del usuario autenticado.
 * - `PATCH /me` → cambia el nombre visible (`{ name }`; `null` lo borra).
 * - `DELETE /me` → elimina la cuenta y sus datos (`{ password }` o `{ googleCredential }`).
 * - `PUT /me/data-consent` → da o retira el permiso «Ayúdanos a mejorar Rinde».
 * - `GET /me/reminder-settings` → hora y zona horaria del recordatorio diario.
 * - `PUT /me/reminder-settings` → actualiza el recordatorio diario (`time: null` lo desactiva).
 */
const router = Router();

// El perfil trae el permiso de datos: ninguna copia intermedia puede mostrar uno viejo (E0-15 R11).
router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/me', requireAuth, getMe);
router.patch('/me', requireAuth, patchMe);
router.delete('/me', requireAuth, deleteMe);
router.post('/me/terms', requireAuth, postTerms);
router.put('/me/data-consent', requireAuth, putDataConsent);
router.get('/me/reminder-settings', requireAuth, getReminderSettings);
router.put('/me/reminder-settings', requireAuth, putReminderSettings);

export default router;
