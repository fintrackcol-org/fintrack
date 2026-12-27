-- Rinde — parche 048: qué era cada mensaje de WhatsApp y qué pasó con él (B07-8, contrato B07-3 §7).
-- Para bases ya creadas (Supabase y volúmenes locales existentes); las nuevas lo toman de db/init.
-- Es idempotente: se puede ejecutar más de una vez sin error.
-- El backend lo aplica solo al arrancar (backend/src/config/migrations.js); no hace falta correrlo a mano.

-- Sin valor por defecto: de las filas de antes no se sabe qué pasó, así que quedan en NULL y no cuentan.
ALTER TABLE whatsapp_mensajes
  ADD COLUMN IF NOT EXISTS tipo VARCHAR(5) NULL CHECK (tipo IN ('texto', 'voz', 'otro')),
  ADD COLUMN IF NOT EXISTS estado VARCHAR(10) NULL
    CHECK (estado IN ('pendiente', 'atendido', 'falla', 'aviso_tope', 'ignorado'));
