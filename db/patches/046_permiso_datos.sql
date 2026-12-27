-- Rinde — parche 046: permiso de datos «Ayúdanos a mejorar Rinde» (E0-16, contrato E0-15 V1.1).
-- Para bases ya creadas (Supabase y volúmenes locales existentes); las nuevas lo toman de db/init.
-- Es idempotente: se puede ejecutar más de una vez sin error.
-- El backend lo aplica solo al arrancar (backend/src/config/migrations.js); no hace falta correrlo a mano.
-- No es destructivo: solo agrega dos tablas vacías. RLS lo activa 999_rls.sql.

-- Catálogo de textos aprobados. Nace vacío: sin un texto aprobado nadie puede dar el permiso (503).
-- `sha256` es la huella del texto exacto archivado; `revocada_at` lo anula incluso para quien ya lo aceptó.
CREATE TABLE IF NOT EXISTS textos_autorizacion (
  tipo         VARCHAR(20) NOT NULL CHECK (tipo IN ('mejorar')),
  version      VARCHAR(10) NOT NULL,
  idioma       VARCHAR(5)  NOT NULL CHECK (idioma IN ('es', 'en', 'pt', 'zh')),
  finalidades  TEXT[]      NOT NULL CHECK (finalidades <@ ARRAY['analitica', 'historia', 'entrenamiento']::TEXT[]
                                           AND cardinality(finalidades) > 0),
  sha256       CHAR(64)    NOT NULL,
  vigente      BOOLEAN     NOT NULL DEFAULT false,
  revocada_at  TIMESTAMPTZ NULL,
  publicado_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tipo, version, idioma)
);
CREATE UNIQUE INDEX IF NOT EXISTS textos_autorizacion_un_vigente
  ON textos_autorizacion (tipo, idioma) WHERE vigente;

-- Una fila por cambio; manda la de `id` más alto (`created_at` es informativo). Al retirar no hay versión.
CREATE TABLE IF NOT EXISTS autorizaciones_datos (
  id         BIGSERIAL PRIMARY KEY,
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo       VARCHAR(20) NOT NULL CHECK (tipo IN ('mejorar')),
  otorgada   BOOLEAN NOT NULL,
  version    VARCHAR(10) NULL,
  idioma     VARCHAR(5)  NULL,
  canal      VARCHAR(20) NOT NULL CHECK (canal IN ('bienvenida', 'registro', 'cuenta')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK ((otorgada AND version IS NOT NULL AND idioma IS NOT NULL)
         OR (NOT otorgada AND version IS NULL AND idioma IS NULL)),
  FOREIGN KEY (tipo, version, idioma) REFERENCES textos_autorizacion (tipo, version, idioma)
);
CREATE INDEX IF NOT EXISTS autorizaciones_datos_vigente
  ON autorizaciones_datos (usuario_id, tipo, id DESC);

-- Las filas no se editan. Solo se borran con la cuenta (ON DELETE CASCADE).
CREATE OR REPLACE FUNCTION autorizaciones_datos_sin_update() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'autorizaciones_datos no se edita: agrega una fila nueva';
END $$ LANGUAGE plpgsql;
CREATE OR REPLACE TRIGGER autorizaciones_datos_sin_update
  BEFORE UPDATE ON autorizaciones_datos FOR EACH ROW EXECUTE FUNCTION autorizaciones_datos_sin_update();
