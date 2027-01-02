-- Rinde — parche 052: los avisos de los bancos también traen plata que llega (B26-3, contrato B26-1 §5).
-- Para bases ya creadas (Supabase y volúmenes locales existentes); las nuevas lo toman de db/init.
-- Es idempotente: se puede ejecutar más de una vez sin error.
-- El backend lo aplica solo al arrancar (backend/src/config/migrations.js); no hace falta correrlo a mano.

ALTER TABLE pagos_por_confirmar
  ADD COLUMN IF NOT EXISTS tipo VARCHAR(7) NOT NULL DEFAULT 'gasto' CHECK (tipo IN ('gasto', 'ingreso')),
  -- Lo que el aviso no dice y hay que preguntar: «propia» parece un paso entre sus cuentas, «quiza_propia»
  -- no dice de quién o a quién, «en_que» no dice en qué fue el gasto (contrato B26-1 §5 y §6).
  ADD COLUMN IF NOT EXISTS duda VARCHAR(12) NULL CHECK (duda IN ('propia', 'quiza_propia', 'en_que'));
