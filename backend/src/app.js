import express from 'express';
import { regionMiddleware } from './i18n/index.js';
import cors from 'cors';
import { env } from './config/env.js';
import healthRoutes from './routes/health.routes.js';
import authRoutes from './routes/auth.routes.js';
import usersRoutes from './routes/users.routes.js';
import categoriesRoutes from './routes/categories.routes.js';
import exchangeRatesRoutes from './routes/exchange-rates.routes.js';
import transactionsRoutes from './routes/transactions.routes.js';
import budgetsRoutes from './routes/budgets.routes.js';
import cardsRoutes from './routes/cards.routes.js';
import syncRoutes from './routes/sync.routes.js';
import pushRoutes from './routes/push.routes.js';
import analyticsRoutes from './routes/analytics.routes.js';
import insightsRoutes from './routes/insights.routes.js';
import reportsRoutes from './routes/reports.routes.js';
import voiceRoutes from './routes/voice.routes.js';
import assistantRoutes from './routes/assistant.routes.js';
import vacasRoutes from './routes/vacas.routes.js';
import negociosRoutes from './routes/negocios.routes.js';
import ideasRoutes from './routes/ideas.routes.js';
import moneyProfileRoutes from './routes/money-profile.routes.js';
import liquidityRoutes from './routes/liquidity.routes.js';
import lessonsRoutes from './routes/lessons.routes.js';
import notificationsRoutes from './routes/notifications.routes.js';
import debtsRoutes from './routes/debts.routes.js';
import pendingPaymentsRoutes, { shortcutsRouter } from './routes/pending-payments.routes.js';
import {
  adminRouter as whatsappAdminRouter,
  linkRouter,
  webhookRouter,
} from './routes/whatsapp.routes.js';
import { noStore } from './controllers/liquidity.controller.js';
import { createAiRateLimit, createAuthRateLimit, createGuestRateLimit } from './middlewares/rate-limit.middleware.js';
import { notFound } from './middlewares/not-found.middleware.js';
import { securityHeaders } from './middlewares/security-headers.middleware.js';
import { metricsMiddleware, metricsRouter } from './middlewares/metrics.middleware.js';
import { errorHandler } from './middlewares/error.middleware.js';

/**
 * Crea y configura la aplicación Express de Rinde (sin iniciar el servidor).
 *
 * Registra, en orden: cabeceras de seguridad, CORS, parser JSON, límite de intentos de login/registro,
 * rutas de la API, el manejador 404 y el manejador central de errores.
 * Se separa de `server.js` para poder probarla sin abrir un puerto fijo.
 *
 * @returns {import('express').Express} Aplicación Express lista para `listen()`.
 */
export function createApp() {
  const app = express();

  // Detrás de un proxy (Render) la IP real del cliente llega en X-Forwarded-For.
  app.set('trust proxy', env.trustProxy);
  // No anunciar que el servidor es Express (FT-0042).
  app.disable('x-powered-by');
  app.use(securityHeaders);
  // Tiempos y códigos de cada petición para Grafana; GET /metrics con METRICS_TOKEN (FT-0074).
  app.use(metricsMiddleware);
  app.use(metricsRouter);

  // Sin CORS_ORIGIN (desarrollo local) se permite cualquier origen.
  app.use(
    cors({
      origin: env.corsOrigins.length ? env.corsOrigins : true,
      // El frontend lee el nombre del archivo de las descargas (GET /reports/export).
      exposedHeaders: ['Content-Disposition', 'Idempotent-Replayed'],
    }),
  );
  // Idioma, moneda y país de la persona para todo lo que responda esta petición (errores incluidos).
  app.use(regionMiddleware);
  // Va antes de `express.json()`: la firma de Meta se valida sobre el cuerpo original (FT-0029).
  app.use('/api/v1/whatsapp/webhook', webhookRouter);
  // Invitado sin cuenta (B04-7): apagada responde 404. Va antes de `express.json()` para que `no-store`
  // salga también en un 400 o 413 y para frenar el exceso sin leer el cuerpo.
  app.post(
    '/api/v1/liquidity/free/guest',
    noStore,
    (req, res, next) => (env.guestFreeEnabled ? next() : notFound(req, res)),
    createGuestRateLimit(),
  );
  app.use(express.json());
  app.use(healthRoutes);
  // Un solo contador por IP para todo lo que prueba contraseñas, borrar la cuenta incluido (FT-0017).
  const authRateLimit = createAuthRateLimit();
  app.delete('/api/v1/users/me', authRateLimit);
  app.use(
    [
      '/api/v1/auth/login',
      '/api/v1/auth/register',
      '/api/v1/auth/google',
      '/api/v1/auth/forgot-password',
      '/api/v1/auth/reset-password',
      '/api/v1/auth/verify-email',
      '/api/v1/auth/resend-verification',
    ],
    authRateLimit,
  );
  // Crear y editar pueden pedir la categoría a la IA: llevan límite de peticiones (contrato §1).
  const aiRateLimit = createAiRateLimit();
  app.post('/api/v1/transactions', aiRateLimit);
  app.put('/api/v1/transactions/:id', aiRateLimit);
  // Cada soporte gasta almacenamiento: también lleva límite de peticiones (FT-0044).
  app.post('/api/v1/transactions/:id/attachments', aiRateLimit);
  // Un lote vacío solo trae los cambios del servidor (copia local del cliente): no usa la IA.
  app.post('/api/v1/sync/batch', (req, res, next) =>
    req.body?.operations?.length ? aiRateLimit(req, res, next) : next(),
  );
  app.get('/api/v1/insights', aiRateLimit);
  // Cada frase dictada consume la cuota de Groq (registro por voz, FT-0013).
  app.post('/api/v1/voice/transcribe', aiRateLimit);
  // Cada pregunta al asistente es una llamada a la IA (además de su límite diario por usuario).
  app.post('/api/v1/assistant/chat', aiRateLimit);
  // Invitar manda un correo y el consejo de la vaca puede llamar a la IA (FT-0014).
  app.post('/api/v1/vacas/:id/invitations', aiRateLimit);
  app.get('/api/v1/vacas/:id/advice', aiRateLimit);
  // Invitar a un negocio también manda un correo (FT-0016).
  app.post('/api/v1/businesses/:id/invitations', aiRateLimit);
  // El consejo del mes del negocio puede llamar a la IA (FT-0058).
  app.get('/api/v1/businesses/:id/advice', aiRateLimit);
  // Limita cuántos códigos para conectar WhatsApp se pueden pedir.
  app.post('/api/v1/whatsapp/link', aiRateLimit);
  // Pedir acceso al bot le manda un correo al equipo.
  app.post('/api/v1/whatsapp/link/request', aiRateLimit);
  // El Atajo del iPhone entra con su propio token: también lleva límite (FT-0047).
  app.post('/api/v1/shortcuts/payments', aiRateLimit);
  app.post('/api/v1/pending-payments/:id/confirm', aiRateLimit);
  app.use('/api/v1/sync', syncRoutes);
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/users', usersRoutes);
  app.use('/api/v1/categories', categoriesRoutes);
  app.use('/api/v1/exchange-rates', exchangeRatesRoutes);
  app.use('/api/v1/transactions', transactionsRoutes);
  app.use('/api/v1/budgets', budgetsRoutes);
  app.use('/api/v1/cards', cardsRoutes);
  app.use('/api/v1/push', pushRoutes);
  app.use('/api/v1/insights', insightsRoutes);
  app.use('/api/v1/analytics', analyticsRoutes);
  app.use('/api/v1/reports', reportsRoutes);
  app.use('/api/v1/voice', voiceRoutes);
  app.use('/api/v1/assistant', assistantRoutes);
  app.use('/api/v1/vacas', vacasRoutes);
  app.use('/api/v1/businesses', negociosRoutes);
  app.use('/api/v1/ideas', ideasRoutes);
  app.use('/api/v1/money-profile', moneyProfileRoutes);
  app.use('/api/v1/liquidity', liquidityRoutes);
  app.use('/api/v1/lessons', lessonsRoutes);
  app.use('/api/v1/notifications', notificationsRoutes);
  app.use('/api/v1/debts', debtsRoutes);
  app.use('/api/v1/pending-payments', pendingPaymentsRoutes);
  app.use('/api/v1/shortcuts', shortcutsRouter);
  app.use('/api/v1/whatsapp/link', linkRouter);
  app.use('/api/v1/whatsapp/admin', whatsappAdminRouter);
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
