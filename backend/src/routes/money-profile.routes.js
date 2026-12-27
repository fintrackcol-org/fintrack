import { Router } from 'express';
import {
  deleteCommitment,
  getAdjustments,
  getCalendar,
  getIncome,
  getSplit,
  getPlan,
  getProfile,
  postCommitment,
  postFirstStep,
  postTutorial,
  postWelcome,
  putCommitment,
  putProfile,
  putSaveFirst,
  putSources,
} from '../controllers/money-profile.controller.js';
import { noStore } from '../controllers/liquidity.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';

/**
 * Rutas de Mi plata (se montan en `/api/v1/money-profile`). Todas exigen access token y solo
 * operan sobre los datos del usuario autenticado (RN-01).
 * - `GET /` → perfil y compromisos.
 * - `GET /plan` → cuánto puede gastar o necesita ganar hoy.
 * - `GET /calendar?month=AAAA-MM` → pagos del mes y cuánto queda después de cada uno.
 * - `PUT /` → cómo le entra la plata y cuánta tiene.
 * - `PUT /save-first` → activa, cambia o apaga «apartar primero» (B17-2).
 * - `GET /adjustments?from=&to=` → correcciones de saldo, para el historial (FT-0062).
 * - `GET /income` → mes normal y flaco, sueldo propio, colchón y seguridad social (FT-0060).
 * - `GET /income/split?amount=` → cómo repartir un ingreso.
 * - `PUT /sources` → fuentes de ingreso (reemplaza todas).
 * - `POST /welcome` → guarda la bienvenida o la marca como omitida.
 * - `POST /first-step` → el primer paso al cerrar la bienvenida (B02-7). `no-store` va antes de
 *   `requireAuth` para que también salga en el 401.
 * - `POST /tutorial` → marca el tutorial de primera vez como visto (FT-0071).
 * - `POST /commitments` → crear un compromiso.
 * - `PUT /commitments/:id` → cambiarlo.
 * - `DELETE /commitments/:id` → eliminarlo.
 */
const router = Router();

router.use('/first-step', noStore);
router.use(requireAuth);
router.get('/', getProfile);
router.get('/plan', getPlan);
router.get('/calendar', getCalendar);
router.put('/', putProfile);
router.put('/save-first', putSaveFirst);
router.get('/adjustments', getAdjustments);
router.get('/income', getIncome);
router.get('/income/split', getSplit);
router.put('/sources', putSources);
router.post('/welcome', postWelcome);
router.post('/first-step', postFirstStep);
router.post('/tutorial', postTutorial);
router.post('/commitments', postCommitment);
router.put('/commitments/:id', putCommitment);
router.delete('/commitments/:id', deleteCommitment);

export default router;
