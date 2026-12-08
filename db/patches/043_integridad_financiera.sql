-- Rinde — parche 043: integridad financiera (auditoría del 7-dic-2026, RIN-009, RIN-011 y RIN-012).
-- Para bases ya creadas (Supabase y volúmenes locales existentes); las nuevas lo toman de db/init.
-- Es idempotente: se puede ejecutar más de una vez sin error. El backend lo aplica solo al arrancar
-- (backend/src/config/migrations.js). No borra ni cambia montos: agrega dos columnas nulas, llena
-- la moneda de vacas y negocios que no la tengan y crea índices.
-- Reversa: DROP de las cuatro columnas y de los índices idx_*_transaccion (ninguna otra tabla depende de ellos).

-- RIN-011: cuándo anotó la persona el movimiento en su dispositivo (la cola sin conexión lo sube
-- después). NULL en lo viejo y en las apps que no lo mandan: ahí vale `created_at`, como antes.
ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS registrado_at TIMESTAMPTZ NULL;

-- RIN-012: una vaca y un negocio llevan los montos en UNA moneda (la de quien los creó). Solo se llenan
-- las que no tienen; si el creador ya no existe, la del primer administrador o dueño.
ALTER TABLE vacas ADD COLUMN IF NOT EXISTS moneda CHAR(3) NULL;
UPDATE vacas v SET moneda = u.moneda
FROM usuarios u
WHERE v.moneda IS NULL
  AND u.id = COALESCE(v.creador_id, (SELECT m.usuario_id FROM vaca_miembros m WHERE m.vaca_id = v.id
                                     ORDER BY (m.rol = 'admin') DESC, m.created_at LIMIT 1));
ALTER TABLE negocios ADD COLUMN IF NOT EXISTS moneda CHAR(3) NULL;
UPDATE negocios n SET moneda = u.moneda
FROM usuarios u
WHERE n.moneda IS NULL
  AND u.id = COALESCE(n.creador_id, (SELECT s.usuario_id FROM negocio_socios s WHERE s.negocio_id = n.id
                                     ORDER BY (s.rol = 'dueno') DESC, s.created_at LIMIT 1));

-- POST /debts con Idempotency-Key: el id de lo que creó la primera petición, para responder lo mismo
-- al reintento.
ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS resultado_id UUID NULL;

-- RIN-009: cada movimiento muestra de qué aporte, abono, cuenta, retiro o ajuste salió; también
-- aceleran el borrado en cascada de una cuenta (antes recorría estas tablas enteras).
CREATE INDEX IF NOT EXISTS idx_vaca_aportes_transaccion ON vaca_aportes(transaccion_id) WHERE transaccion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_abonos_cuenta_transaccion ON abonos_cuenta(transaccion_id) WHERE transaccion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cuentas_personales_transaccion ON cuentas_personales(transaccion_id) WHERE transaccion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_negocio_movimientos_transaccion ON negocio_movimientos(transaccion_id) WHERE transaccion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ajustes_tarjeta_transaccion ON ajustes_tarjeta(transaccion_id) WHERE transaccion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pagos_por_confirmar_transaccion ON pagos_por_confirmar(transaccion_id) WHERE transaccion_id IS NOT NULL;
