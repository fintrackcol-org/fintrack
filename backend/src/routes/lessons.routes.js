import { Router } from 'express';
import { noStore } from '../controllers/liquidity.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';

/**
 * Lecciones de Rin, montadas en `/api/v1/lessons` (contratos E0-12 y B11-1). Todas exigen access token.
 * Está vacía a propósito: con sesión responde 404 hasta que se programen
 * - `POST /:id/events` → guarda lo que la persona hizo con una lección (E0-13b).
 * - `GET /next` → la lección que toca (B11-5).
 */
const router = Router();

// `no-store` va antes de `requireAuth` para que también salga en el 401.
router.use(noStore, requireAuth);

export default router;
