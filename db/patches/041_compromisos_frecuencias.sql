-- Rinde — parche 041: más frecuencias para los pagos fijos y suscripciones de Mi plata.
-- Para bases ya creadas (Supabase y volúmenes locales existentes); las nuevas lo toman de db/init.
-- Es idempotente: se puede ejecutar más de una vez sin error.
-- El backend lo aplica solo al arrancar (backend/src/config/migrations.js); no hace falta correrlo a mano.
-- No es destructivo: solo agranda una columna y agrega dos que aceptan NULL. Los compromisos que ya
-- existen (mensuales y anuales) siguen valiendo sin tocarlos.

-- frecuencia: mensual | anual | dos_al_mes (dia_mes y dia_mes_2) | quincenal (cada 15 días desde
-- fecha_inicio, igual que en las deudas) | semanal (cada 7 días desde fecha_inicio) | unico (solo
-- fecha_inicio). En los anclados a fecha_inicio, dia_mes es el día de esa fecha (clientes viejos).
-- Solo si hace falta: Postgres no deja cambiar el tipo de una columna que usa una vista (ml.v_compromisos).
DO $$ BEGIN
  IF (SELECT character_maximum_length FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'compromisos' AND column_name = 'frecuencia') < 12 THEN
    ALTER TABLE compromisos ALTER COLUMN frecuencia TYPE VARCHAR(12);
  END IF;
END $$;
ALTER TABLE compromisos ADD COLUMN IF NOT EXISTS fecha_inicio DATE NULL;
ALTER TABLE compromisos ADD COLUMN IF NOT EXISTS dia_mes_2 SMALLINT NULL CHECK (dia_mes_2 BETWEEN 1 AND 31);
ALTER TABLE compromisos DROP CONSTRAINT IF EXISTS compromisos_frecuencia_check;
ALTER TABLE compromisos ADD CONSTRAINT compromisos_frecuencia_check CHECK (
  (frecuencia = 'mensual' AND mes IS NULL)
  OR (frecuencia = 'anual' AND mes BETWEEN 1 AND 12)
  OR (frecuencia IN ('semanal', 'quincenal', 'unico') AND mes IS NULL AND fecha_inicio IS NOT NULL)
  OR (frecuencia = 'dos_al_mes' AND mes IS NULL AND dia_mes_2 IS NOT NULL AND dia_mes_2 <> dia_mes));
