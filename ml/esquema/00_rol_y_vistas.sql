-- Esquema ml: la única puerta por la que el trabajo nocturno lee los datos (B15-2a).
-- Vistas con lo justo: sin nombres, correos, descripciones ni notas, y sin el valor de Kakeibo o de la emoción.
-- Lo corre el dueño de las tablas (el backend, desde B15-2), no la noche. Se puede repetir sin error.
-- Contratos: ml/docs/senales.md (B18-2) y E0-15 §6.1 (permiso de datos). Nada se crea en public.
-- Las vistas leen con el permiso de su dueño: sin security_invoker, a propósito. security_barrier evita que una
-- función de quien consulta vea las filas que la vista esconde.
-- Columna nueva en una vista: siempre al final, o CREATE OR REPLACE falla.

-- Dos servidores que arrancan a la vez no chocan, si el archivo corre en una transacción. Espera máximo 10 s.
DO $$ BEGIN PERFORM set_config('lock_timeout', '10s', true); PERFORM pg_advisory_xact_lock(hashtext('ml/esquema')); END $$;

CREATE SCHEMA IF NOT EXISTS ml;
REVOKE ALL ON SCHEMA ml FROM PUBLIC;

-- Nacen sin poder entrar: David les pone LOGIN y contraseña por fuera del repositorio (B15-2).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ml_noche') THEN CREATE ROLE ml_noche NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ml_lector') THEN CREATE ROLE ml_lector NOLOGIN; END IF;
END $$;

-- Contrato B18-2: estas tres son copia exacta de ml/docs/senales.md (lo comprueba test_esquema.py).

CREATE OR REPLACE VIEW ml.v_gastos WITH (security_barrier) AS
SELECT t.id, t.usuario_id, t.monto, t.fecha, t.categoria_id, t.tarjeta_id,
       t.kakeibo IS NOT NULL AS tiene_kakeibo,
       t.emocion IS NOT NULL AS tiene_emocion,
       EXISTS (SELECT 1 FROM public.abonos_cuenta a WHERE a.transaccion_id = t.id)
         OR EXISTS (SELECT 1 FROM public.cuentas_personales c WHERE c.transaccion_id = t.id)
         OR EXISTS (SELECT 1 FROM public.vaca_aportes v WHERE v.transaccion_id = t.id)
         OR EXISTS (SELECT 1 FROM public.ajustes_tarjeta j WHERE j.transaccion_id = t.id) AS gasto_del_sistema,
       EXISTS (SELECT 1 FROM public.pagos_por_confirmar p WHERE p.transaccion_id = t.id) AS via_atajo,
       t.created_at, LEAST(COALESCE(t.registrado_at, t.created_at), t.created_at) AS registrado_at
FROM public.transacciones t
WHERE t.tipo = 'gasto' AND t.deleted_at IS NULL;

CREATE OR REPLACE VIEW ml.v_etapas WITH (security_barrier) AS
WITH base AS (
  SELECT u.id AS usuario_id,
         (now() AT TIME ZONE u.timezone)::date AS hoy,
         min((g.registrado_at AT TIME ZONE u.timezone)::date) AS primer_dia,
         count(g.id) AS n_gastos
  FROM public.usuarios u
  LEFT JOIN ml.v_gastos g ON g.usuario_id = u.id AND NOT g.gasto_del_sistema
  GROUP BY u.id, u.timezone
)
SELECT usuario_id,
       COALESCE(hoy - primer_dia + 1, 0) AS dias_historial,
       n_gastos,
       CASE
         WHEN COALESCE(hoy - primer_dia + 1, 0) >= 30 AND n_gastos >= 20 THEN 2
         WHEN COALESCE(hoy - primer_dia + 1, 0) >= 14 AND n_gastos >= 10 THEN 1
         ELSE 0
       END AS etapa
FROM base;

CREATE OR REPLACE VIEW ml.v_reglas WITH (security_barrier) AS
SELECT u.id AS usuario_id,
       -- S12: cuentas «Debo» sin saldar + tarjetas vivas que deben algo (misma cuenta que el servidor).
       (SELECT count(*) FROM public.cuentas_personales c
         WHERE c.usuario_id = u.id AND c.tipo = 'por_pagar' AND c.saldada_at IS NULL)
       + (SELECT count(*) FROM public.tarjetas k
           WHERE k.usuario_id = u.id AND k.deleted_at IS NULL
             AND k.deuda_base
                 + (SELECT COALESCE(sum(t.monto), 0) FROM public.transacciones t
                     WHERE t.tarjeta_id = k.id AND t.usuario_id = k.usuario_id AND t.tipo = 'gasto'
                       AND t.deleted_at IS NULL AND COALESCE(t.registrado_at, t.created_at) > k.base_at
                       AND t.fecha >= (k.base_at AT TIME ZONE u.timezone)::date)
                 - (SELECT COALESCE(sum(p.monto), 0) FROM public.pagos_tarjeta p
                     WHERE p.tarjeta_id = k.id AND p.usuario_id = k.usuario_id AND p.deleted_at IS NULL
                       AND p.created_at > k.base_at AND p.fecha >= (k.base_at AT TIME ZONE u.timezone)::date)
                 >= 0.01)
         AS n_deudas_activas,
       -- L05: le debe plata a una persona y lo anotó (nunca por frecuencia).
       EXISTS (SELECT 1 FROM public.cuentas_personales c
               WHERE c.usuario_id = u.id AND c.tipo = 'por_pagar' AND c.saldada_at IS NULL) AS debe_a_persona,
       -- S15: ingreso variable por lo que dijo (fuentes activas o tipo de ingreso).
       CASE
         WHEN EXISTS (SELECT 1 FROM public.fuentes_ingreso f WHERE f.usuario_id = u.id AND f.activo
                        AND (f.tipo IN ('comisiones', 'proyectos', 'diario') OR f.frecuencia = 'irregular'))
              OR p.tipo_ingreso = 'sin_fecha' THEN true
         WHEN EXISTS (SELECT 1 FROM public.fuentes_ingreso f WHERE f.usuario_id = u.id AND f.activo)
              OR p.tipo_ingreso IS NOT NULL THEN false
       END AS ingreso_variable,
       -- S10, cuentas a cuotas: va atrasada y la cuota que toca quedó pagada solo en parte.
       EXISTS (
         SELECT 1 FROM public.cuentas_personales c
         CROSS JOIN LATERAL (SELECT COALESCE(sum(a.monto), 0) AS pagado
                             FROM public.abonos_cuenta a WHERE a.cuenta_id = c.id) ab
         -- Cuota como schedule() del servidor: pesos enteros en COP y monedas sin centavos.
         CROSS JOIN LATERAL (
           SELECT CASE WHEN u.moneda IN ('COP', 'CLP', 'PYG', 'JPY', 'KRW', 'VND', 'XAF') AND c.monto >= c.cuotas
                       THEN floor(round(c.monto) / c.cuotas)
                       ELSE floor(c.monto * 100 / c.cuotas) / 100 END AS cuota) q
         -- Cuotas cuyo día ya terminó; la mensual suma meses a la primera (31-ene → 28-feb → 31-mar).
         CROSS JOIN LATERAL (
           SELECT count(*) AS vencidas
           FROM generate_series(0, c.cuotas - 1) k
           WHERE CASE c.frecuencia WHEN 'mensual' THEN (c.primera_cuota + k * interval '1 month')::date
                                   WHEN 'semanal' THEN c.primera_cuota + k * 7
                                   ELSE c.primera_cuota + k * 15 END
                 < (now() AT TIME ZONE u.timezone)::date) v
         WHERE c.usuario_id = u.id AND c.tipo = 'por_pagar' AND c.saldada_at IS NULL AND c.cuotas IS NOT NULL
           AND v.vencidas > 0
           AND ab.pagado < CASE WHEN v.vencidas = c.cuotas THEN c.monto ELSE v.vencidas * q.cuota END
           AND q.cuota > 0 AND mod(ab.pagado, q.cuota) > 0) AS pago_parcial
FROM public.usuarios u
LEFT JOIN public.perfiles_financieros p ON p.usuario_id = u.id;

-- S01, total por persona: no marca qué gasto es «Necesidad». Límite: quien lee también v_gastos a veces lo puede
-- deducir restando, por eso solo la lee la noche.
-- 30 días locales con hoy; con menos de 10 gastos propios o en otra moneda queda NULL, nunca 0.
-- shortcut: umbral fijo de $20.000 (SMALL_EXPENSE_MAX del servidor); el personal lo decide B15-7.
CREATE OR REPLACE VIEW ml.v_hormiga WITH (security_barrier) AS
SELECT u.id AS usuario_id,
       CASE WHEN g.propios >= 10 THEN g.n END AS hormiga_n_30d,
       CASE WHEN g.propios >= 10 THEN g.acumulado END AS hormiga_acumulado_30d
FROM public.usuarios u
CROSS JOIN LATERAL (
  SELECT count(*) AS propios,
         count(*) FILTER (WHERE v.monto <= 20000 AND t.kakeibo IS DISTINCT FROM 'necesidad') AS n,
         COALESCE(sum(v.monto) FILTER (WHERE v.monto <= 20000 AND t.kakeibo IS DISTINCT FROM 'necesidad'), 0) AS acumulado
  FROM ml.v_gastos v
  JOIN public.transacciones t ON t.id = v.id
  WHERE v.usuario_id = u.id AND NOT v.gasto_del_sistema AND u.moneda = 'COP'
    AND v.fecha BETWEEN (now() AT TIME ZONE u.timezone)::date - 29 AND (now() AT TIME ZONE u.timezone)::date
) g;

-- S02, mismo comercio sin sacar el texto: `grupo` solo sirve dentro de una persona y puede cambiar de una noche a otra.
-- Normaliza como normalizeDescription (analytics.service.js); `es_compromiso` es isPaymentOf (money-plan.service.js).
CREATE OR REPLACE VIEW ml.v_comercios WITH (security_barrier) AS
WITH textos AS (
  SELECT t.id, t.usuario_id,
         trim(regexp_replace(lower(regexp_replace(normalize(t.descripcion, NFD), '[\u0300-\u036f]', '', 'g')), '[\s\u00a0\u2007\u202f\ufeff]+', ' ', 'g')) AS texto
  FROM public.transacciones t
  WHERE t.tipo = 'gasto' AND t.deleted_at IS NULL
), pagos AS (
  SELECT DISTINCT c.usuario_id,
         trim(regexp_replace(lower(regexp_replace(normalize(c.nombre, NFD), '[\u0300-\u036f]', '', 'g')), '[\s\u00a0\u2007\u202f\ufeff]+', ' ', 'g')) AS texto
  FROM public.compromisos c
)
SELECT x.id, x.usuario_id,
       -- Se ordena por el primer id del grupo, que es al azar: el número no da pistas del texto.
       dense_rank() OVER (PARTITION BY x.usuario_id ORDER BY x.primero) AS grupo,
       p.texto IS NOT NULL AS es_compromiso
FROM (SELECT y.*, min(y.id::text) OVER (PARTITION BY y.usuario_id, y.texto) AS primero FROM textos y) x
LEFT JOIN pagos p ON p.usuario_id = x.usuario_id AND p.texto = x.texto;

-- Lo que la noche necesita de cada tabla, y nada más.

CREATE OR REPLACE VIEW ml.v_usuarios WITH (security_barrier) AS
SELECT u.id AS usuario_id, u.timezone, u.moneda FROM public.usuarios u;

CREATE OR REPLACE VIEW ml.v_perfiles WITH (security_barrier) AS
SELECT p.usuario_id, p.tipo_ingreso, p.dias_pago, p.bienvenida_at, p.que_mejorar, p.perfil_inicial
FROM public.perfiles_financieros p;

CREATE OR REPLACE VIEW ml.v_fuentes_ingreso WITH (security_barrier) AS
SELECT f.id, f.usuario_id, f.tipo, f.frecuencia, f.dias_pago, f.activo FROM public.fuentes_ingreso f;

CREATE OR REPLACE VIEW ml.v_compromisos WITH (security_barrier) AS
SELECT c.id, c.usuario_id, c.tipo, c.monto, c.frecuencia, c.dia_mes, c.dia_mes_2, c.mes, c.fecha_inicio
FROM public.compromisos c;

CREATE OR REPLACE VIEW ml.v_cuentas WITH (security_barrier) AS
SELECT c.id, c.usuario_id, c.tipo, c.monto, c.fecha_prestamo, c.fecha_limite, c.saldada_at, c.cuotas, c.frecuencia,
       c.primera_cuota
FROM public.cuentas_personales c;

CREATE OR REPLACE VIEW ml.v_abonos WITH (security_barrier) AS
SELECT a.id, a.cuenta_id, a.usuario_id, a.monto, a.fecha FROM public.abonos_cuenta a;

CREATE OR REPLACE VIEW ml.v_tarjetas WITH (security_barrier) AS
SELECT k.id, k.usuario_id, k.dia_corte, k.dia_pago, k.total_extracto, k.fecha_limite_extracto, k.created_at
FROM public.tarjetas k WHERE k.deleted_at IS NULL;

CREATE OR REPLACE VIEW ml.v_pagos_tarjeta WITH (security_barrier) AS
SELECT p.id, p.tarjeta_id, p.usuario_id, p.monto, p.fecha FROM public.pagos_tarjeta p WHERE p.deleted_at IS NULL;

CREATE OR REPLACE VIEW ml.v_metas WITH (security_barrier) AS
SELECT v.id, m.usuario_id, v.meta, v.fecha_limite, v.created_at
FROM public.vacas v JOIN public.vaca_miembros m ON m.vaca_id = v.id
WHERE v.personal;

CREATE OR REPLACE VIEW ml.v_aportes WITH (security_barrier) AS
SELECT a.id, a.vaca_id AS meta_id, a.usuario_id, a.monto, a.fecha
FROM public.vaca_aportes a JOIN public.vacas v ON v.id = a.vaca_id
WHERE v.personal AND a.usuario_id IS NOT NULL AND a.deleted_at IS NULL;

-- Permiso «Ayúdanos a mejorar Rinde» (E0-15 §6.1). Primero la última fila y después el filtro: un permiso viejo
-- no puede revivir después de un retiro. Cada trabajo filtra por su finalidad: 'historia' = ANY(finalidades).
CREATE OR REPLACE VIEW ml.v_permiso_mejorar WITH (security_barrier) AS
SELECT v.usuario_id, v.id AS revision, t.finalidades
FROM (
  SELECT DISTINCT ON (a.usuario_id) a.usuario_id, a.id, a.otorgada, a.version, a.idioma
  FROM public.autorizaciones_datos a
  WHERE a.tipo = 'mejorar'
  ORDER BY a.usuario_id, a.id DESC
) v
JOIN public.textos_autorizacion t ON t.tipo = 'mejorar' AND t.version = v.version AND t.idioma = v.idioma
WHERE v.otorgada AND t.revocada_at IS NULL
  AND EXISTS (SELECT 1 FROM public.usuarios u WHERE u.id = v.usuario_id);

CREATE OR REPLACE VIEW ml.v_retiros_permiso WITH (security_barrier) AS
SELECT a.usuario_id, max(a.created_at) AS ultimo_retiro_at
FROM public.autorizaciones_datos a
WHERE a.tipo = 'mejorar' AND NOT a.otorgada
GROUP BY a.usuario_id;

-- Lo único que ve el equipo: totales, y solo de grupos de 5 personas o más. El conteo va en una función porque
-- EXPLAIN ANALYZE sobre una vista muestra cuántas filas escondió.
CREATE OR REPLACE FUNCTION ml.resumen_etapas() RETURNS TABLE (etapa integer, personas bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT e.etapa, count(*) FROM ml.v_etapas e GROUP BY e.etapa HAVING count(*) >= 5 $$;
REVOKE ALL ON FUNCTION ml.resumen_etapas() FROM PUBLIC;

CREATE OR REPLACE VIEW ml.v_resumen_etapas WITH (security_barrier) AS
SELECT r.etapa, r.personas FROM ml.resumen_etapas() r;

-- Señales que disparan lecciones, una fila por persona. La crea el dueño y no la noche porque el servidor escribe
-- `deficit` aquí: sobre una tabla de la noche, un disparador suyo correría con los permisos del servidor.
-- Señal nueva: ALTER TABLE … ADD COLUMN IF NOT EXISTS aquí abajo; la noche no puede cambiar la tabla.
CREATE TABLE IF NOT EXISTS ml.senales (
  usuario_id UUID PRIMARY KEY, -- sin FK: el borrado de cuenta no debe depender de ml
  hormiga_n_30d INTEGER NULL, -- S01, la escribe B15-7
  hormiga_acumulado_30d NUMERIC(14, 2) NULL,
  recurrentes_n INTEGER NULL, -- S02, la escribe B15-8
  pago_parcial BOOLEAN NULL, -- S10
  n_deudas_activas INTEGER NULL, -- S12
  deficit BOOLEAN NULL, -- S14, lo escribe el servidor (backend/scripts/ml-deficit.js)
  deficit_at TIMESTAMPTZ NULL, -- cuándo lo calculó
  ingreso_variable BOOLEAN NULL, -- S15
  metas_sin_aportes_30d BOOLEAN NULL, -- S18
  debe_a_persona BOOLEAN NULL, -- L05
  bienvenida_at TIMESTAMPTZ NULL
);
-- Después de crearla, no antes: así nadie la puede colar entre la revisión y el CREATE.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid = 'ml.senales'::regclass AND relowner <> current_user::regrole) THEN
    RAISE EXCEPTION 'ml.senales ya existe y es de otro rol: revisarla y borrarla antes de seguir';
  END IF;
END $$;

-- La noche crea sus tablas en ml (CREATE) y solo lee estas vistas. Vista nueva: agregarla aquí a mano.
GRANT USAGE, CREATE ON SCHEMA ml TO ml_noche;
GRANT SELECT ON ml.v_gastos, ml.v_etapas, ml.v_reglas, ml.v_hormiga, ml.v_comercios, ml.v_usuarios, ml.v_perfiles,
  ml.v_fuentes_ingreso, ml.v_compromisos, ml.v_cuentas, ml.v_abonos, ml.v_tarjetas, ml.v_pagos_tarjeta, ml.v_metas,
  ml.v_aportes, ml.v_permiso_mejorar, ml.v_retiros_permiso TO ml_noche;
GRANT SELECT, INSERT, UPDATE, DELETE ON ml.senales TO ml_noche;

GRANT USAGE ON SCHEMA ml TO ml_lector;
GRANT SELECT ON ml.v_resumen_etapas TO ml_lector;
GRANT EXECUTE ON FUNCTION ml.resumen_etapas() TO ml_lector;
