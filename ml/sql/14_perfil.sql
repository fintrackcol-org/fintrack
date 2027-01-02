-- Perfil interno único (B15-6): una fila por persona, recalculada cada noche. Nunca se muestra ni sale por la API
-- (B04-1 §5.4): ni backend/src ni la app leen esta tabla. Contrato: ml/docs/senales.md §3.
-- No usa Kakeibo ni emoción.

CREATE TABLE IF NOT EXISTS ml.perfil (
  usuario_id UUID PRIMARY KEY, -- sin FK: el borrado de cuenta no debe depender de ml
  perfil_actual TEXT NULL CHECK (perfil_actual IN ('estable', 'por_organizar', 'prioritario')), -- NULL: no se sabe
  etapa SMALLINT NOT NULL, -- 0 semilla, 1 mixta, 2 comportamiento
  dias_historial INTEGER NOT NULL
);

-- Sin FK, las filas de cuentas borradas se quitan aquí.
DELETE FROM ml.perfil p WHERE NOT EXISTS (SELECT 1 FROM ml.v_usuarios u WHERE u.usuario_id = p.usuario_id);

INSERT INTO ml.perfil (usuario_id, perfil_actual, etapa, dias_historial)
SELECT u.usuario_id,
       CASE e.etapa
         WHEN 0 THEN p.perfil_inicial -- semilla: lo que dijo en la bienvenida; sin respuesta queda vacío
         WHEN 1 THEN COALESCE(s.perfil, p.perfil_inicial, 'por_organizar') -- mixta: lo registrado manda sobre lo dicho
         ELSE COALESCE(s.perfil, 'por_organizar') -- comportamiento: lo que dijo ya no cuenta
       END,
       e.etapa, h.dias
FROM ml.v_usuarios u
LEFT JOIN ml.comportamiento c ON c.usuario_id = u.usuario_id
LEFT JOIN ml.v_perfiles p ON p.usuario_id = u.usuario_id
CROSS JOIN LATERAL (SELECT COALESCE(c.dias_historial, 0) AS dias, COALESCE(c.n_gastos, 0) AS gastos) h
-- La etapa más alta que cumple: siempre una sola.
CROSS JOIN LATERAL (SELECT max(r.etapa) AS etapa FROM ml.reglas_etapas r
                    WHERE h.dias >= r.dias_min AND h.gastos >= r.gastos_min) e
-- Mismo criterio de la bienvenida (perfil_inicial.json, R0 y R3) con datos registrados; vacío si no alcanza para saber.
LEFT JOIN LATERAL (
  SELECT CASE
           WHEN d.deficit OR n.pago_parcial THEN 'prioritario'
           WHEN NOT d.deficit AND EXISTS (SELECT 1 FROM ml.v_compromisos k WHERE k.usuario_id = u.usuario_id) THEN 'estable'
           WHEN NOT d.deficit THEN 'por_organizar' -- le alcanza, pero no ha anotado sus pagos
         END AS perfil
  FROM ml.senales n
  -- Un déficit de hace más de 12 horas no es el de hoy.
  CROSS JOIN LATERAL (SELECT CASE WHEN n.deficit_at >= now() - interval '12 hours' THEN n.deficit END AS deficit) d
  WHERE n.usuario_id = u.usuario_id
) s ON true
ON CONFLICT (usuario_id) DO UPDATE SET
  perfil_actual = EXCLUDED.perfil_actual, etapa = EXCLUDED.etapa, dias_historial = EXCLUDED.dias_historial;
