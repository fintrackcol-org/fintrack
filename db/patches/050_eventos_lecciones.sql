-- Rinde — parche 050: eventos de las lecciones de Rin (E0-13a, contrato E0-12 §2).
-- Para bases ya creadas (Supabase y volúmenes locales existentes); las nuevas lo toman de db/init.
-- Es idempotente: se puede ejecutar más de una vez sin error.
-- El backend lo aplica solo al arrancar (backend/src/config/migrations.js); no hace falta correrlo a mano.
-- No es destructivo: solo agrega una tabla vacía. RLS lo activa 999_rls.sql.

-- Qué hizo una persona con una lección. Sin texto libre, montos ni emociones. No se edita ni se borra: solo
-- desaparece con la cuenta. `local_id` evita guardar dos veces lo que el celular reenvía.
CREATE TABLE IF NOT EXISTS eventos_lecciones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  leccion_id VARCHAR(3) NOT NULL CHECK (leccion_id ~ '^L(0[1-9]|[12][0-9]|3[0-5])$'),
  leccion_version INTEGER NOT NULL CHECK (leccion_version BETWEEN 1 AND 9999),
  tipo VARCHAR(20) NOT NULL CHECK (tipo IN (
    'ofrecida', 'abierta', 'iniciada', 'respuesta', 'terminada', 'despues', 'no_me_interesa',
    'no_es_asi', 'accion_elegida', 'accion_hecha', 'utilidad', 'seguimiento')),
  correcta BOOLEAN NULL,
  util BOOLEAN NULL,
  local_id VARCHAR(34) NOT NULL CHECK (local_id ~ '^l-[0-9a-f]{32}$'),
  ocurrido_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT eventos_lecciones_correcta_check
    CHECK ((correcta IS NOT NULL) = (tipo IN ('respuesta', 'seguimiento'))),
  CONSTRAINT eventos_lecciones_util_check
    CHECK ((util IS NOT NULL) = (tipo = 'utilidad'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_eventos_lecciones_usuario_local
  ON eventos_lecciones(usuario_id, local_id);
CREATE INDEX IF NOT EXISTS idx_eventos_lecciones_usuario_fecha
  ON eventos_lecciones(usuario_id, ocurrido_at DESC);
