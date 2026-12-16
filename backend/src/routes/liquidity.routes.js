import { Router } from 'express';
import { getFreeNumber, getLiquidity, noStore } from '../controllers/liquidity.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';

/**
 * Motor de liquidez (FT-0059), montado en `/api/v1/liquidity`. Exige access token y solo usa los
 * datos del usuario autenticado.
 * - `GET /?days=45` → proyección de la plata, primer día en que faltaría y cuánto gastar al día.
 * - `GET /free` → el número libre hasta el próximo ingreso (B03-2). `no-store` va antes de
 *   `requireAuth` para que también salga en el 401 y el 500 (B03-1 R18).
 */
const router = Router();

router.get('/', requireAuth, getLiquidity);
router.get('/free', noStore, requireAuth, getFreeNumber);

export default router;
