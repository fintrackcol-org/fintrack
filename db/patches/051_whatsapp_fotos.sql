-- Rinde — parche 051: el bot de WhatsApp distingue las fotos, para contar cuántas lee al día (B07-2).
-- Para bases ya creadas (Supabase y volúmenes locales existentes); las nuevas lo toman de db/init.
-- Es idempotente: se puede ejecutar más de una vez sin error.
-- El backend lo aplica solo al arrancar (backend/src/config/migrations.js); no hace falta correrlo a mano.

ALTER TABLE whatsapp_mensajes
  DROP CONSTRAINT IF EXISTS whatsapp_mensajes_tipo_check,
  ADD CONSTRAINT whatsapp_mensajes_tipo_check CHECK (tipo IN ('texto', 'voz', 'foto', 'otro'));
