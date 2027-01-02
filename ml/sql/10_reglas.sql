-- Reglas de las lecciones y etapas del perfil (B15-6). Son datos, no código: para cambiar un umbral se edita este
-- archivo por PR, se sube `version_reglas` y la noche siguiente ya lo usa. Contrato: ml/docs/senales.md §3, §5 y §6.
-- Va de primero porque los detectores (12) y el perfil (14) leen de aquí.
-- TODOS LOS UMBRALES SON HIPÓTESIS: se calibran con los datos de la beta.

CREATE TABLE IF NOT EXISTS ml.reglas_etapas (
  etapa SMALLINT PRIMARY KEY CHECK (etapa BETWEEN 0 AND 2),
  nombre TEXT NOT NULL,
  dias_min INTEGER NOT NULL, -- días de historial
  gastos_min INTEGER NOT NULL, -- gastos propios anotados
  CHECK (etapa <> 0 OR (dias_min = 0 AND gastos_min = 0)) -- la semilla recibe a todos: nadie queda sin etapa
);

-- Si cambian, cambiar también ml.v_etapas (ml/esquema/00_rol_y_vistas.sql y senales.md §3): una prueba los compara.
INSERT INTO ml.reglas_etapas (etapa, nombre, dias_min, gastos_min) VALUES
  (0, 'semilla', 0, 0),
  (1, 'mixta', 14, 10),
  (2, 'comportamiento', 30, 20)
ON CONFLICT (etapa) DO UPDATE SET
  nombre = EXCLUDED.nombre, dias_min = EXCLUDED.dias_min, gastos_min = EXCLUDED.gastos_min;

CREATE TABLE IF NOT EXISTS ml.reglas_lecciones (
  leccion_id TEXT PRIMARY KEY CHECK (leccion_id ~ '^L[0-9]{2}$'),
  senales_requeridas TEXT[] NOT NULL, -- códigos de docs/contratos/lecciones.md §2.1, en su orden
  regla TEXT NOT NULL CHECK (regla IN ('alguna', 'todas')), -- cuántas de esas señales se tienen que cumplir
  -- Por señal: su columna de ml.senales y cuándo se cumple: `desde` (mayor o igual), `igual` o `con_dato` (no vacía).
  -- Una señal vacía nunca se cumple.
  umbrales JSONB NOT NULL,
  parametros JSONB NOT NULL DEFAULT '{}', -- lo que lee el detector para calcular la señal, con sus mínimos
  etapa_minima SMALLINT NOT NULL REFERENCES ml.reglas_etapas (etapa),
  prioridad SMALLINT NOT NULL UNIQUE DEFERRABLE INITIALLY DEFERRED, -- 1 va primero; diferida para poder intercambiar
  activa BOOLEAN NOT NULL,
  version_reglas TEXT NOT NULL,
  CHECK (NOT activa OR cardinality(senales_requeridas) > 0)
);

-- Para retirar una lección: `activa` en false, no borrar su línea. L23, L24 y L25 (prioridades 5, 4 y 8) las agrega B19-4.
INSERT INTO ml.reglas_lecciones
  (leccion_id, senales_requeridas, regla, umbrales, parametros, etapa_minima, prioridad, activa, version_reglas)
SELECT v.*, 'reglas-1'
FROM (VALUES
  ('L01', ARRAY['S10'], 'alguna', '{"S10": {"columna": "pago_parcial", "igual": true}}'::jsonb, '{}'::jsonb, 0, 1, true),
  ('L02', ARRAY['S12', 'S14'], 'alguna',
   '{"S12": {"columna": "n_deudas_activas", "desde": 2}, "S14": {"columna": "deficit", "igual": true}}', '{}', 0, 2, true),
  ('L05', ARRAY['debe_a_persona'], 'alguna', '{"debe_a_persona": {"columna": "debe_a_persona", "igual": true}}', '{}', 0, 3, true),
  -- Ingreso declarado = fuente activa o `tipo_ingreso`: justo cuando S15 no está vacía (senales.md §4 y §5).
  ('L08', ARRAY['S14', 'ingreso_declarado'], 'alguna',
   '{"S14": {"columna": "deficit", "igual": true}, "ingreso_declarado": {"columna": "ingreso_variable", "con_dato": true}}', '{}', 0, 6, true),
  ('L09', ARRAY['S15'], 'alguna', '{"S15": {"columna": "ingreso_variable", "igual": true}}', '{}', 0, 7, true),
  ('L19', ARRAY['S14', 'S18'], 'todas',
   '{"S14": {"columna": "deficit", "igual": false}, "S18": {"columna": "metas_sin_aportes_30d", "igual": true}}', '{}', 1, 9, true),
  -- Hoy ml.v_hormiga trae fijos monto_max y gastos_min; una prueba comprueba que son los mismos.
  ('L11', ARRAY['S01'], 'alguna', '{"S01": {"columna": "hormiga_n_30d", "desde": 5}}', '{"monto_max": 20000, "gastos_min": 10}', 2, 10, true),
  ('L22', ARRAY['S02'], 'alguna', '{"S02": {"columna": "recurrentes_n", "desde": 1}}', '{"variacion_max": 0.10, "ciclos_min": 2}', 2, 11, true),
  -- L20 (Kakeibo) nace apagada y sin regla: es para después de la beta.
  ('L20', ARRAY[]::text[], 'todas', '{}', '{}', 2, 12, false)
) v
ON CONFLICT (leccion_id) DO UPDATE SET
  senales_requeridas = EXCLUDED.senales_requeridas, regla = EXCLUDED.regla, umbrales = EXCLUDED.umbrales,
  parametros = EXCLUDED.parametros, etapa_minima = EXCLUDED.etapa_minima, prioridad = EXCLUDED.prioridad,
  activa = EXCLUDED.activa, version_reglas = EXCLUDED.version_reglas;
