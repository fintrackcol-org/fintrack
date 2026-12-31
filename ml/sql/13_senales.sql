-- Señales de la beta (B15-2a): una fila por persona en ml.senales, recalculada cada noche.
-- La tabla la crea ml/esquema/00_rol_y_vistas.sql. S01 y S02 las escribe 12_detectores.sql.

-- Sin FK, las filas de cuentas borradas se quitan aquí.
DELETE FROM ml.senales s WHERE NOT EXISTS (SELECT 1 FROM ml.v_usuarios u WHERE u.usuario_id = s.usuario_id);

-- El déficit lo escribe el servidor antes de la noche. Si hoy no corrió, el de ayer no vale: queda vacío.
UPDATE ml.senales SET deficit = NULL, deficit_at = NULL WHERE deficit_at < now() - interval '12 hours';

INSERT INTO ml.senales (usuario_id, pago_parcial, n_deudas_activas, ingreso_variable, metas_sin_aportes_30d,
                        debe_a_persona, bienvenida_at)
SELECT u.usuario_id,
       r.pago_parcial OR COALESCE(c.pago_parcial_tarjeta, false),
       r.n_deudas_activas,
       r.ingreso_variable,
       -- NULL si no tiene metas; un aporte a cualquiera de ellas en 30 días locales ya es «no».
       CASE WHEN EXISTS (SELECT 1 FROM ml.v_metas m WHERE m.usuario_id = u.usuario_id)
            THEN NOT EXISTS (SELECT 1 FROM ml.v_aportes a
                             WHERE a.usuario_id = u.usuario_id AND a.fecha BETWEEN h.hoy - 29 AND h.hoy) END,
       r.debe_a_persona,
       p.bienvenida_at
FROM ml.v_usuarios u
CROSS JOIN LATERAL (SELECT (now() AT TIME ZONE u.timezone)::date AS hoy) h
JOIN ml.v_reglas r ON r.usuario_id = u.usuario_id
LEFT JOIN ml.comportamiento c ON c.usuario_id = u.usuario_id
LEFT JOIN ml.v_perfiles p ON p.usuario_id = u.usuario_id
ON CONFLICT (usuario_id) DO UPDATE SET
  pago_parcial = EXCLUDED.pago_parcial,
  n_deudas_activas = EXCLUDED.n_deudas_activas,
  ingreso_variable = EXCLUDED.ingreso_variable,
  metas_sin_aportes_30d = EXCLUDED.metas_sin_aportes_30d,
  debe_a_persona = EXCLUDED.debe_a_persona,
  bienvenida_at = EXCLUDED.bienvenida_at;
