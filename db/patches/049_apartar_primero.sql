-- Rinde — parche 049: «apartar primero» (B17-2, contrato B17-1 §8).
-- Para bases ya creadas (Supabase y volúmenes locales existentes); las nuevas lo toman de db/init.
-- Es idempotente: se puede ejecutar más de una vez sin error.
-- El backend lo aplica solo al arrancar (backend/src/config/migrations.js); no hace falta correrlo a mano.

-- Solo guarda lo que la persona eligió: cuánto se aparta se calcula al leer. Si se borra la meta queda NULL y
-- no se aparta nada hasta que elija otra.
ALTER TABLE perfiles_financieros
  ADD COLUMN IF NOT EXISTS apartar_activo BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS apartar_modo VARCHAR(10) NULL,
  ADD COLUMN IF NOT EXISTS apartar_valor NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS apartar_meta_id UUID NULL REFERENCES vacas(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS apartar_desde DATE NULL;
ALTER TABLE perfiles_financieros
  DROP CONSTRAINT IF EXISTS perfiles_financieros_apartar_check,
  ADD CONSTRAINT perfiles_financieros_apartar_check CHECK (
    num_nulls(apartar_modo, apartar_valor, apartar_desde) IN (0, 3)
    AND (apartar_modo IS NOT NULL OR NOT apartar_activo)
    AND apartar_modo IN ('porcentaje', 'fijo') AND apartar_valor > 0
    AND (apartar_modo = 'fijo' OR (apartar_valor <= 100 AND apartar_valor = trunc(apartar_valor))));
