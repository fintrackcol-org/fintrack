-- Rinde — parche 045: el objetivo «llegar» en la bienvenida (B02-7, contrato B04-1 §2.5 y §5.2).
-- Para bases ya creadas (Supabase y volúmenes locales existentes); las nuevas lo toman de db/init.
-- Es idempotente: se puede ejecutar más de una vez sin error.
-- El backend lo aplica solo al arrancar (backend/src/config/migrations.js); no hace falta correrlo a mano.
-- No es destructivo: solo agrega un valor permitido. Quita y repone el CHECK en una sola sentencia para
-- que la columna nunca quede sin él.
ALTER TABLE perfiles_financieros
  DROP CONSTRAINT IF EXISTS perfiles_financieros_que_mejorar_check,
  ADD CONSTRAINT perfiles_financieros_que_mejorar_check
    CHECK (que_mejorar IN ('gastos', 'ahorro', 'deudas', 'aprender', 'llegar'));
