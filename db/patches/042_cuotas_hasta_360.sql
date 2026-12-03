-- Rinde — parche 042: hasta 360 cuotas en las cuentas con personas (antes 60).
-- Para bases ya creadas (Supabase y volúmenes locales existentes); las nuevas lo toman de db/init.
-- Es idempotente: se puede ejecutar más de una vez sin error.
-- El backend lo aplica solo al arrancar (backend/src/config/migrations.js); no hace falta correrlo a mano.
-- No es destructivo: solo agranda el tope del CHECK. 360 cuotas mensuales son un crédito de vivienda a
-- 30 años, el plazo más largo en Colombia.
ALTER TABLE cuentas_personales DROP CONSTRAINT IF EXISTS cuentas_personales_cuotas_check;
ALTER TABLE cuentas_personales ADD CONSTRAINT cuentas_personales_cuotas_check CHECK (
  (cuotas IS NULL AND frecuencia IS NULL AND primera_cuota IS NULL)
  OR (cuotas BETWEEN 2 AND 360 AND frecuencia IN ('semanal', 'quincenal', 'mensual') AND primera_cuota IS NOT NULL));
