-- Ficha de comportamiento (B15-4): una fila por persona, recalculada cada noche.
-- NULL es «no hay datos para saberlo»; cero y false son «se midió y dio eso».
-- El esquema ml debe existir antes: lo crea ml/esquema/00_rol_y_vistas.sql (ver ml/README.md).

CREATE TABLE IF NOT EXISTS ml.comportamiento (
  usuario_id UUID PRIMARY KEY, -- sin FK: el borrado de cuenta no debe depender de ml
  dias_sin_anotar INTEGER NULL, -- desde el último gasto propio que anotó
  dias_hasta_ingreso INTEGER NULL, -- hasta el próximo día de pago del perfil
  pago_parcial_tarjeta BOOLEAN NULL -- abonó a un extracto vigente sin completarlo
);

-- Sin FK, las filas de cuentas borradas se quitan aquí.
DELETE FROM ml.comportamiento c WHERE NOT EXISTS (SELECT 1 FROM usuarios u WHERE u.id = c.usuario_id);

WITH hoy AS (
  SELECT id AS usuario_id, timezone, (now() AT TIME ZONE timezone)::date AS hoy FROM usuarios
),
-- shortcut: misma regla de ml.v_gastos (B18-2) escrita aquí, B15-4b la cambia por la vista cuando exista.
gastos AS (
  SELECT t.usuario_id, max(LEAST(COALESCE(t.registrado_at, t.created_at), t.created_at)) AS ultimo
  FROM transacciones t
  WHERE t.tipo = 'gasto' AND t.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM abonos_cuenta a WHERE a.transaccion_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM cuentas_personales c WHERE c.transaccion_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM vaca_aportes v WHERE v.transaccion_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM ajustes_tarjeta j WHERE j.transaccion_id = t.id)
  GROUP BY t.usuario_id
),
-- Como nextPayDate (money-plan.service.js): siempre después de hoy, y el 31 cae el último día del mes.
ingresos AS (
  SELECT h.usuario_id, min(f.pago) - h.hoy AS dias
  FROM hoy h
  JOIN perfiles_financieros p ON p.usuario_id = h.usuario_id AND p.tipo_ingreso = 'fecha_fija'
  CROSS JOIN generate_series(0, 1) k -- este mes y el que sigue
  CROSS JOIN LATERAL (SELECT (date_trunc('month', h.hoy::timestamp) + k * interval '1 month')::date AS mes) m
  CROSS JOIN unnest(p.dias_pago) dia
  CROSS JOIN LATERAL (SELECT LEAST(m.mes + dia - 1, (m.mes + interval '1 month')::date - 1) AS pago) f
  WHERE f.pago > h.hoy
  GROUP BY h.usuario_id, h.hoy
),
-- Como statementOf y cardState (cards.logic.js, contrato B12-1): el extracto con lo abonado en su ventana.
extractos AS (
  SELECT h.usuario_id, h.hoy, k.total_extracto AS total, k.fecha_limite_extracto AS limite, v.tarde,
         (SELECT COALESCE(sum(p.monto), 0) FROM pagos_tarjeta p
           WHERE p.tarjeta_id = k.id AND p.usuario_id = k.usuario_id AND p.deleted_at IS NULL
             AND p.fecha > v.abre AND p.fecha >= v.creada AND p.fecha <= LEAST(h.hoy, v.tarde)) AS pagado
  FROM hoy h
  JOIN tarjetas k ON k.usuario_id = h.usuario_id AND k.deleted_at IS NULL
  CROSS JOIN LATERAL (SELECT date_trunc('month', k.fecha_limite_extracto::timestamp)::date AS mes) m
  CROSS JOIN LATERAL (
    SELECT (m.mes + interval '1 month')::date - 1 AS fin_mes,
           LEAST(m.mes + k.dia_corte - 1, (m.mes + interval '1 month')::date - 1) AS corte,
           LEAST((m.mes - interval '1 month')::date + k.dia_corte - 1, m.mes - 1) AS corte_anterior
  ) c
  CROSS JOIN LATERAL (
    SELECT (k.created_at AT TIME ZONE h.timezone)::date AS creada,
           (k.fecha_limite_extracto + interval '1 month')::date AS tarde, -- hasta aquí vale un pago tardío
           -- La ventana abre en el corte anterior a la fecha límite o, sin día de corte, un mes antes.
           CASE WHEN c.corte < k.fecha_limite_extracto THEN c.corte
                WHEN k.dia_corte IS NOT NULL THEN c.corte_anterior
                WHEN k.fecha_limite_extracto = c.fin_mes THEN m.mes - 1
                ELSE (k.fecha_limite_extracto - interval '1 month')::date END AS abre
  ) v
  WHERE k.total_extracto IS NOT NULL AND k.fecha_limite_extracto >= v.creada
),
-- Vigente: falta pagarlo y no pasó su límite tardío, o ya se cubrió y no llegó su fecha.
tarjetas_vigentes AS (
  SELECT usuario_id, bool_or(pagado > 0 AND pagado < total) AS parcial
  FROM extractos
  WHERE CASE WHEN pagado < total THEN hoy <= tarde ELSE hoy <= limite END
  GROUP BY usuario_id
)
INSERT INTO ml.comportamiento (usuario_id, dias_sin_anotar, dias_hasta_ingreso, pago_parcial_tarjeta)
SELECT h.usuario_id, h.hoy - (g.ultimo AT TIME ZONE h.timezone)::date, i.dias, t.parcial
FROM hoy h
LEFT JOIN gastos g ON g.usuario_id = h.usuario_id
LEFT JOIN ingresos i ON i.usuario_id = h.usuario_id
LEFT JOIN tarjetas_vigentes t ON t.usuario_id = h.usuario_id
ON CONFLICT (usuario_id) DO UPDATE SET
  dias_sin_anotar = EXCLUDED.dias_sin_anotar,
  dias_hasta_ingreso = EXCLUDED.dias_hasta_ingreso,
  pago_parcial_tarjeta = EXCLUDED.pago_parcial_tarjeta;

-- Historial, etapa y Kakeibo (B15-2a). La tabla ya existía: las columnas se suman, y las filas ya las dejó lo de arriba.
ALTER TABLE ml.comportamiento
  ADD COLUMN IF NOT EXISTS dias_historial INTEGER NULL,
  ADD COLUMN IF NOT EXISTS n_gastos INTEGER NULL,
  ADD COLUMN IF NOT EXISTS etapa INTEGER NULL, -- 0 semilla, 1 mixta, 2 comportamiento
  ADD COLUMN IF NOT EXISTS n_kakeibo_30d INTEGER NULL,
  ADD COLUMN IF NOT EXISTS dias_kakeibo_30d INTEGER NULL,
  ADD COLUMN IF NOT EXISTS cobertura_kakeibo_30d NUMERIC(5, 4) NULL, -- marcados ÷ gastos propios, de 0 a 1
  -- Emoción: vacías hasta que exista su permiso (nivel 3, después de la beta).
  ADD COLUMN IF NOT EXISTS n_emocion_30d INTEGER NULL,
  ADD COLUMN IF NOT EXISTS dias_emocion_30d INTEGER NULL,
  ADD COLUMN IF NOT EXISTS cobertura_emocion_30d NUMERIC(5, 4) NULL;

UPDATE ml.comportamiento c SET
  dias_historial = e.dias_historial,
  n_gastos = e.n_gastos,
  etapa = e.etapa,
  n_kakeibo_30d = k.marcados,
  dias_kakeibo_30d = k.dias,
  cobertura_kakeibo_30d = k.marcados::numeric / k.propios
FROM ml.v_etapas e
LEFT JOIN (
  SELECT g.usuario_id, count(*) AS propios, count(*) FILTER (WHERE g.tiene_kakeibo) AS marcados,
         count(DISTINCT g.fecha) FILTER (WHERE g.tiene_kakeibo) AS dias
  FROM ml.v_gastos g
  JOIN ml.v_usuarios u ON u.usuario_id = g.usuario_id
  WHERE NOT g.gasto_del_sistema
    AND g.fecha BETWEEN (now() AT TIME ZONE u.timezone)::date - 29 AND (now() AT TIME ZONE u.timezone)::date
  GROUP BY g.usuario_id
  HAVING count(*) >= 8 -- con menos no se mide: NULL
) k ON k.usuario_id = e.usuario_id
WHERE c.usuario_id = e.usuario_id;
