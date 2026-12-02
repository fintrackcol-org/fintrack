-- Rinde — parche 040: tokens de Firebase Cloud Messaging de la app móvil (POST/DELETE /push/devices).
-- Para bases ya creadas (Supabase y volúmenes locales existentes); las nuevas lo toman de db/init.
-- Es idempotente: se puede ejecutar más de una vez sin error.
-- El backend lo aplica solo al arrancar (backend/src/config/migrations.js); no hace falta correrlo a mano.
-- Es aditivo: el Web Push (push_subscriptions) sigue igual. Para revertir basta DROP TABLE push_devices.

-- Un token por celular. Es único: si el celular cambia de cuenta, el token pasa a la cuenta nueva.
-- Los tokens que FCM marca como inválidos se borran al enviar.
CREATE TABLE IF NOT EXISTS push_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  token TEXT UNIQUE NOT NULL,
  plataforma VARCHAR(10) NOT NULL CHECK (plataforma IN ('android', 'ios')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_push_devices_usuario ON push_devices(usuario_id);
