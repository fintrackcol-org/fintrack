-- Rinde — cobertura de etiquetas Kakeibo y emoción en los gastos (B18-1).
--
-- SOLO LECTURA y SOLO AGREGADOS: no devuelve usuario_id, correo, nombre, monto ni descripción.
-- Pensado para el SQL Editor de Supabase o psql. Si el editor no muestra filas por el ROLLBACK
-- del final, selecciona una consulta y corre solo esa: las dos son SELECT y no cambian nada.
--
-- Decisiones:
-- · Solo gastos creados desde el 13-nov-2026 (hora de Bogotá): las etiquetas salieron ese día
--   (parche 031, PR #191). Antes de esa fecha ningún gasto podía tenerlas.
-- · «Gasto del sistema» = su id está en transaccion_id de abonos_cuenta, cuentas_personales,
--   vaca_aportes o ajustes_tarjeta (índices del parche 043). Nadie los etiqueta a mano.
-- · Las franjas con menos de 5 personas salen como «menos de 5» para no identificar a nadie.
-- · No excluye la categoría ahorro_inversion (decisión pendiente con Felipe, B18-2).

BEGIN READ ONLY;

-- Consulta 1 · por mes: % de gastos con Kakeibo y con emoción, con y sin gastos del sistema.
WITH g AS (
  SELECT date_trunc('month', t.created_at AT TIME ZONE 'America/Bogota')::date AS mes,
         t.kakeibo, t.emocion,
         (EXISTS (SELECT 1 FROM abonos_cuenta x      WHERE x.transaccion_id = t.id)
       OR EXISTS (SELECT 1 FROM cuentas_personales x WHERE x.transaccion_id = t.id)
       OR EXISTS (SELECT 1 FROM vaca_aportes x       WHERE x.transaccion_id = t.id)
       OR EXISTS (SELECT 1 FROM ajustes_tarjeta x    WHERE x.transaccion_id = t.id)) AS del_sistema
  FROM transacciones t
  WHERE t.tipo = 'gasto'
    AND t.deleted_at IS NULL
    AND t.created_at AT TIME ZONE 'America/Bogota' >= '2026-11-13'
)
SELECT mes,
       count(*)                                                       AS gastos,
       round(100.0 * count(kakeibo) / count(*), 1)                    AS pct_kakeibo,
       round(100.0 * count(emocion) / count(*), 1)                    AS pct_emocion,
       count(*) FILTER (WHERE NOT del_sistema)                        AS gastos_sin_sistema,
       round(100.0 * count(kakeibo) FILTER (WHERE NOT del_sistema)
             / NULLIF(count(*) FILTER (WHERE NOT del_sistema), 0), 1) AS pct_kakeibo_sin_sistema,
       round(100.0 * count(emocion) FILTER (WHERE NOT del_sistema)
             / NULLIF(count(*) FILTER (WHERE NOT del_sistema), 0), 1) AS pct_emocion_sin_sistema
FROM g
GROUP BY mes
ORDER BY mes;

-- Consulta 2 · personas por franja de cobertura en los últimos 30 días (solo quienes anotaron
-- al menos un gasto propio). Devuelve solo la etiqueta, la franja y cuántas personas caen ahí.
-- Si se corre antes del 13-dic-2026 la ventana es más corta: nunca cuenta gastos de antes del
-- 13-nov, que no podían tener etiquetas y bajarían el % sin ser real.
WITH g AS (
  SELECT t.usuario_id, t.kakeibo, t.emocion
  FROM transacciones t
  WHERE t.tipo = 'gasto'
    AND t.deleted_at IS NULL
    AND t.created_at >= now() - interval '30 days'
    AND t.created_at AT TIME ZONE 'America/Bogota' >= '2026-11-13'
    AND NOT EXISTS (SELECT 1 FROM abonos_cuenta x      WHERE x.transaccion_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM cuentas_personales x WHERE x.transaccion_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM vaca_aportes x       WHERE x.transaccion_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM ajustes_tarjeta x    WHERE x.transaccion_id = t.id)
),
p AS (
  SELECT 100.0 * count(kakeibo) / count(*) AS pk,
         100.0 * count(emocion) / count(*) AS pe
  FROM g
  GROUP BY usuario_id
),
f AS (
  SELECT 'kakeibo' AS etiqueta, pk AS pct FROM p
  UNION ALL
  SELECT 'emocion', pe FROM p
)
SELECT etiqueta,
       CASE WHEN pct = 0 THEN '0 %' WHEN pct < 30 THEN '1-29 %' ELSE '30 % o más' END AS franja,
       CASE WHEN count(*) < 5 THEN 'menos de 5' ELSE count(*)::text END             AS personas
FROM f
GROUP BY 1, 2
ORDER BY 1, 2;

ROLLBACK;
