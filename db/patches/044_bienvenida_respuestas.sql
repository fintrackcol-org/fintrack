-- Rinde — parche 044: respuestas nuevas de la bienvenida y perfil interno (B02-8, contrato B04-1 §5 y §8).
-- Para bases ya creadas (Supabase y volúmenes locales existentes); las nuevas lo toman de db/init.
-- Es idempotente: se puede ejecutar más de una vez sin error.
-- El backend lo aplica solo al arrancar (backend/src/config/migrations.js); no hace falta correrlo a mano.
-- No es destructivo: solo agrega columnas que aceptan NULL. Las cuentas viejas quedan igual.

-- debts: NULL = prefirió omitir o no la ha visto; ['ninguna'] o de 1 a 4 tipos de deuda.
-- Los repetidos los frena el validador (un CHECK no admite subconsultas).
ALTER TABLE perfiles_financieros ADD COLUMN IF NOT EXISTS deudas_declaradas TEXT[] NULL
  CHECK (deudas_declaradas <@ ARRAY['ninguna', 'tarjeta', 'cuotas', 'prestamo_banco', 'prestamo_informal']
    AND cardinality(deudas_declaradas) BETWEEN 1 AND 4
    AND (cardinality(deudas_declaradas) = 1 OR NOT 'ninguna' = ANY(deudas_declaradas)));
ALTER TABLE perfiles_financieros ADD COLUMN IF NOT EXISTS que_mejorar VARCHAR(10) NULL
  CHECK (que_mejorar IN ('gastos', 'ahorro', 'deudas', 'aprender'));
ALTER TABLE perfiles_financieros ADD COLUMN IF NOT EXISTS te_alcanza VARCHAR(10) NULL
  CHECK (te_alcanza IN ('si', 'a_veces', 'casi_nunca'));
-- Lo calcula el servidor (B02-7) y nunca sale por la API (B04-1 §5.4).
ALTER TABLE perfiles_financieros ADD COLUMN IF NOT EXISTS perfil_inicial VARCHAR(13) NULL
  CHECK (perfil_inicial IN ('estable', 'por_organizar', 'prioritario'));
ALTER TABLE perfiles_financieros ADD COLUMN IF NOT EXISTS perfil_reglas_version VARCHAR(20) NULL;
