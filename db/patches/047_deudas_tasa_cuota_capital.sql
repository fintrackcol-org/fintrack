-- Rinde — parche 047: tasa, cuota y saldo de capital de una deuda (B20-17, contrato motor-deuda §12).
-- Para bases ya creadas (Supabase y volúmenes locales existentes); las nuevas lo toman de db/init.
-- Es idempotente: se puede ejecutar más de una vez sin error.
-- El backend lo aplica solo al arrancar (backend/src/config/migrations.js); no hace falta correrlo a mano.
-- No es destructivo: solo agrega columnas que aceptan vacío. Las deudas de hoy quedan igual.

-- Van en pareja o no van. `tasa_tipo` vacío es «No lo sé», distinto de una tasa de 0.
-- `saldo_capital` es lo que se debe hoy sin los intereses que faltan; `monto` es lo que se acordó pagar.
ALTER TABLE cuentas_personales
  ADD COLUMN IF NOT EXISTS tasa_tipo VARCHAR(8) NULL,
  ADD COLUMN IF NOT EXISTS tasa_valor NUMERIC(9,6) NULL,
  ADD COLUMN IF NOT EXISTS cuota_minima NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS cuota_minima_frecuencia VARCHAR(10) NULL,
  ADD COLUMN IF NOT EXISTS saldo_capital NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS saldo_capital_actualizado TIMESTAMPTZ NULL;

ALTER TABLE cuentas_personales
  DROP CONSTRAINT IF EXISTS cuentas_personales_tasa_check,
  ADD CONSTRAINT cuentas_personales_tasa_check CHECK (
    (tasa_tipo IS NULL) = (tasa_valor IS NULL) AND tasa_tipo IN ('ea', 'mensual')
    AND tasa_valor BETWEEN 0 AND CASE tasa_tipo WHEN 'ea' THEN 100 ELSE 1 END),
  DROP CONSTRAINT IF EXISTS cuentas_personales_cuota_minima_check,
  ADD CONSTRAINT cuentas_personales_cuota_minima_check CHECK (
    (cuota_minima IS NULL) = (cuota_minima_frecuencia IS NULL) AND cuota_minima > 0
    AND cuota_minima_frecuencia IN ('semanal', 'quincenal', 'mensual')),
  DROP CONSTRAINT IF EXISTS cuentas_personales_saldo_capital_check,
  ADD CONSTRAINT cuentas_personales_saldo_capital_check CHECK (
    (saldo_capital IS NULL) = (saldo_capital_actualizado IS NULL) AND saldo_capital > 0);
