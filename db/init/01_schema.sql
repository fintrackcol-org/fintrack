-- FinTrack — esquema de la base de datos (Modelo Relacional v2.0, 28/09/2026).
-- Postgres ejecuta este archivo solo la PRIMERA vez que se crea el volumen.
-- Para reiniciar la base desde cero: docker compose down -v && docker compose up -d db

CREATE EXTENSION IF NOT EXISTS pgcrypto; -- gen_random_uuid()

CREATE TABLE usuarios (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) UNIQUE NOT NULL,
  nombre VARCHAR(60) NULL, -- nombre visible; opcional (las cuentas viejas no lo tienen)
  password_hash VARCHAR(255) NOT NULL,
  timezone VARCHAR(50) NOT NULL DEFAULT 'America/Bogota',
  reminder_time TIME NULL, -- en desuso: lo reemplaza reminder_times (parche 003)
  reminder_times TIME[] NOT NULL DEFAULT '{}', -- horas locales del recordatorio diario (hasta 5)
  email_verificado_at TIMESTAMPTZ NULL, -- NULL: no ha abierto el enlace del correo y no puede entrar
  terminos_version VARCHAR(10) NULL, -- versión de términos y privacidad aceptada (FT-0017)
  terminos_aceptados_at TIMESTAMPTZ NULL, -- cuándo la aceptó
  pais CHAR(2) NOT NULL DEFAULT 'CO', -- donde está ahora (ISO 3166); cambia si viaja (parche 036)
  moneda CHAR(3) NOT NULL DEFAULT 'COP', -- moneda principal (ISO 4217): la de todos los montos y totales
  idioma VARCHAR(5) NOT NULL DEFAULT 'es', -- es, en, pt o zh; se cambia aparte, no al viajar
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  token_hash VARCHAR(255) UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_refresh_tokens_usuario ON refresh_tokens(usuario_id);


CREATE TABLE password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  token_hash VARCHAR(64) UNIQUE NOT NULL, -- sha256 del token del enlace; el token nunca se guarda
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ NULL, -- se llena al usarlo: cada enlace sirve una sola vez
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_password_reset_tokens_usuario ON password_reset_tokens(usuario_id);

-- Enlaces para verificar el correo al registrarse (FT-0016); misma forma que los de recuperación.
CREATE TABLE email_verification_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  token_hash VARCHAR(64) UNIQUE NOT NULL, -- sha256 del token del enlace; el token nunca se guarda
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ NULL, -- se llena al usarlo: cada enlace sirve una sola vez
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_email_verification_tokens_usuario ON email_verification_tokens(usuario_id);

-- Las 15 de db/init/02 son de todos (usuario_id NULL, ids 1-15). Cada usuario puede crear las
-- suyas (usuario_id, icono y color); su id sale de la secuencia, desde 1000.
CREATE SEQUENCE categorias_id_seq START 1000;
CREATE TABLE categorias (
  id INTEGER PRIMARY KEY DEFAULT nextval('categorias_id_seq'),
  key VARCHAR(30) UNIQUE NOT NULL,
  nombre VARCHAR(50) NOT NULL,
  tipo VARCHAR(10) NOT NULL CHECK (tipo IN ('ingreso','gasto')),
  usuario_id UUID NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  icono VARCHAR(30) NULL,
  color VARCHAR(20) NULL
);
ALTER SEQUENCE categorias_id_seq OWNED BY categorias.id;
-- El nombre es único entre las globales y entre las de cada usuario.
CREATE UNIQUE INDEX ux_categorias_usuario_nombre
  ON categorias (COALESCE(usuario_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(nombre));
CREATE INDEX idx_categorias_usuario ON categorias(usuario_id) WHERE usuario_id IS NOT NULL;

CREATE TABLE transacciones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  categoria_id INTEGER REFERENCES categorias(id),
  monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  descripcion TEXT NOT NULL,
  tipo VARCHAR(10) NOT NULL CHECK (tipo IN ('ingreso','gasto')),
  fecha DATE NOT NULL,
  origen VARCHAR(15) NOT NULL CHECK (origen IN ('manual','ia','sin_clasificar')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ NULL,
  -- Id de IndexedDB de las creadas offline: evita duplicarlas si un lote de /sync/batch se reenvía.
  local_id VARCHAR(64) NULL,
  -- Anotado en otra moneda (al viajar, parche 037): `monto` sigue en la moneda principal y aquí
  -- queda lo pagado allá y la tasa (monto = monto_original × tasa). Los tres o ninguno.
  moneda_original CHAR(3) NULL,
  monto_original NUMERIC(14,2) NULL,
  tasa NUMERIC(20,10) NULL,
  CONSTRAINT transacciones_moneda_original_check CHECK (
    (moneda_original IS NULL AND monto_original IS NULL AND tasa IS NULL)
    OR (moneda_original IS NOT NULL AND monto_original > 0 AND tasa > 0))
);
CREATE UNIQUE INDEX ux_transacciones_usuario_local
  ON transacciones(usuario_id, local_id) WHERE local_id IS NOT NULL;
CREATE INDEX idx_transacciones_usuario_fecha
  ON transacciones(usuario_id, fecha DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_transacciones_usuario_cat_fecha
  ON transacciones(usuario_id, categoria_id, fecha) WHERE deleted_at IS NULL;
CREATE INDEX idx_transacciones_usuario_updated
  ON transacciones(usuario_id, updated_at);

-- Soportes de pago (FT-0044): foto o PDF de un movimiento. El archivo vive en el disco (desarrollo)
-- o en el espacio privado de Supabase (producción), en `ruta`; aquí solo de quién es y de qué movimiento.
CREATE TABLE transaccion_soportes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaccion_id UUID NOT NULL REFERENCES transacciones(id) ON DELETE CASCADE,
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nombre VARCHAR(120) NOT NULL,
  tipo VARCHAR(30) NOT NULL CHECK (tipo IN ('image/jpeg','image/png','image/webp','application/pdf')),
  tamano INTEGER NOT NULL CHECK (tamano > 0),
  ruta VARCHAR(200) UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_transaccion_soportes_transaccion ON transaccion_soportes(transaccion_id, created_at);

CREATE TABLE presupuestos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  categoria_id INTEGER NOT NULL REFERENCES categorias(id),
  mes CHAR(7) NOT NULL,
  monto_limite NUMERIC(12,2) NOT NULL CHECK (monto_limite > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (usuario_id, categoria_id, mes)
);

CREATE TABLE alertas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  presupuesto_id UUID NOT NULL REFERENCES presupuestos(id) ON DELETE CASCADE,
  nivel VARCHAR(20) NOT NULL CHECK (nivel IN ('warning_80','exceeded_100')),
  notificado_push BOOLEAN NOT NULL DEFAULT false,
  fecha TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Un presupuesto avisa una sola vez por nivel (FT-0045): la fila es la marca.
CREATE UNIQUE INDEX ux_alertas_presupuesto_nivel ON alertas(presupuesto_id, nivel);

-- Centro de notificaciones (FT-0045): queda todo lo que se envía por push, aunque no haya push activo.
CREATE TABLE notificaciones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  titulo VARCHAR(120) NOT NULL,
  cuerpo VARCHAR(300) NOT NULL,
  url VARCHAR(200) NULL,
  leida_at TIMESTAMPTZ NULL, -- NULL: aún no la ha visto
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_notificaciones_usuario ON notificaciones(usuario_id, created_at DESC);

CREATE TABLE insights (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  -- Periodo de los consejos: el mes (AAAA-MM) o el lunes de la semana (AAAA-MM-DD).
  mes VARCHAR(10) NOT NULL,
  contenido JSONB NOT NULL,
  generado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (usuario_id, mes)
);

CREATE TABLE push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  endpoint TEXT UNIQUE NOT NULL,
  keys JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- La Vaca Inteligente (FT-0014): grupos con una meta común, miembros, invitaciones y aportes.
CREATE TABLE vacas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre VARCHAR(60) NOT NULL,
  descripcion VARCHAR(200) NULL,
  meta NUMERIC(12,2) NOT NULL CHECK (meta > 0),
  fecha_limite DATE NULL,
  reparto VARCHAR(15) NOT NULL DEFAULT 'igual' CHECK (reparto IN ('igual','personalizado')),
  codigo VARCHAR(8) UNIQUE NOT NULL, -- código de invitación (enlace /app/vacas/unirse/<codigo>)
  creador_id UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
  consejo TEXT NULL, -- último consejo generado (IA o reglas), se reutiliza mientras no cambie el total
  consejo_total NUMERIC(12,2) NULL,
  consejo_at TIMESTAMPTZ NULL,
  recordatorio_at TIMESTAMPTZ NULL, -- último recordatorio push a los atrasados
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE vaca_miembros (
  vaca_id UUID NOT NULL REFERENCES vacas(id) ON DELETE CASCADE,
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  rol VARCHAR(10) NOT NULL DEFAULT 'miembro' CHECK (rol IN ('admin','miembro')),
  cuota NUMERIC(12,2) NULL CHECK (cuota IS NULL OR cuota >= 0), -- solo con reparto personalizado
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (vaca_id, usuario_id)
);
CREATE INDEX idx_vaca_miembros_usuario ON vaca_miembros(usuario_id);

CREATE TABLE vaca_invitaciones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vaca_id UUID NOT NULL REFERENCES vacas(id) ON DELETE CASCADE,
  email VARCHAR(255) NOT NULL,
  invitado_por UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
  enviada_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_vaca_invitaciones_email ON vaca_invitaciones(vaca_id, lower(email));

-- Cada aporte también queda como un gasto del miembro (transaccion_id). Si el miembro borra su
-- cuenta, el aporte se conserva para el total del grupo (usuario_id queda en NULL).
CREATE TABLE vaca_aportes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vaca_id UUID NOT NULL REFERENCES vacas(id) ON DELETE CASCADE,
  usuario_id UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
  monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  nota VARCHAR(120) NULL,
  fecha DATE NOT NULL,
  transaccion_id UUID NULL REFERENCES transacciones(id) ON DELETE SET NULL,
  local_id VARCHAR(64) NULL, -- id del dispositivo: reenviar un aporte hecho sin conexión no lo duplica
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ NULL
);
CREATE INDEX idx_vaca_aportes_vaca ON vaca_aportes(vaca_id, created_at DESC);
CREATE UNIQUE INDEX ux_vaca_aportes_usuario_local
  ON vaca_aportes(usuario_id, local_id) WHERE local_id IS NOT NULL;

-- Emprendimientos (FT-0016): negocios que comparten varias personas, sus socios e invitaciones.
CREATE TABLE negocios (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre VARCHAR(60) NOT NULL,
  descripcion VARCHAR(200) NULL,
  nit VARCHAR(20) NULL,
  codigo VARCHAR(8) UNIQUE NOT NULL, -- código de invitación (enlace /app/negocios/unirse/<codigo>)
  creador_id UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- dueño: administra el negocio y sus socios · editor: registra movimientos · lector: solo ve.
CREATE TABLE negocio_socios (
  negocio_id UUID NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  rol VARCHAR(10) NOT NULL DEFAULT 'editor' CHECK (rol IN ('dueno','editor','lector')),
  participacion NUMERIC(5,2) NULL CHECK (participacion IS NULL OR (participacion >= 0 AND participacion <= 100)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (negocio_id, usuario_id)
);
CREATE INDEX idx_negocio_socios_usuario ON negocio_socios(usuario_id);

-- El rol con el que entra quien acepta la invitación por correo.
CREATE TABLE negocio_invitaciones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  negocio_id UUID NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  email VARCHAR(255) NOT NULL,
  rol VARCHAR(10) NOT NULL DEFAULT 'editor' CHECK (rol IN ('dueno','editor','lector')),
  invitado_por UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
  enviada_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_negocio_invitaciones_email ON negocio_invitaciones(negocio_id, lower(email));

-- Lo que viene (FT-0026). revision: solo la ve el equipo · planeada y en_progreso: públicas, se
-- votan · lista: ya disponible · descartada: no se muestra. El equipo cambia el estado con SQL.
CREATE TABLE ideas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
  titulo VARCHAR(120) NOT NULL,
  estado VARCHAR(12) NOT NULL DEFAULT 'revision'
    CHECK (estado IN ('revision','planeada','en_progreso','lista','descartada')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_ideas_estado ON ideas(estado);
CREATE INDEX idx_ideas_usuario ON ideas(usuario_id, created_at DESC);

-- Un voto por persona: la llave primaria impide votar dos veces.
CREATE TABLE idea_votos (
  idea_id UUID NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (idea_id, usuario_id)
);

-- Registro por WhatsApp (FT-0029). Una fila por usuario: `telefono` es NULL hasta que envía su
-- código al bot; del código de un solo uso solo se guarda el hash.
CREATE TABLE whatsapp_vinculos (
  usuario_id UUID PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  telefono VARCHAR(20) UNIQUE NULL,
  -- BSUID de Meta: identifica a quien usa nombre de usuario y llega sin número.
  wa_usuario VARCHAR(100) UNIQUE NULL,
  codigo_hash VARCHAR(64) UNIQUE NULL,
  codigo_expira TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Meta puede reenviar un mensaje: la llave primaria impide procesarlo dos veces. No guarda el texto.
-- `tipo` y `estado` son NULL en las filas de antes del parche 048.
CREATE TABLE whatsapp_mensajes (
  mensaje_id VARCHAR(128) PRIMARY KEY,
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  tipo VARCHAR(5) NULL CHECK (tipo IN ('texto', 'voz', 'foto', 'otro')),
  estado VARCHAR(10) NULL
    CHECK (estado IN ('pendiente', 'atendido', 'falla', 'aviso_tope', 'ignorado'))
);
CREATE INDEX idx_whatsapp_mensajes_usuario ON whatsapp_mensajes(usuario_id, created_at DESC);

-- Acceso al bot aprobado por el equipo: una fila por usuario que lo pidió.
CREATE TABLE whatsapp_accesos (
  usuario_id UUID PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  estado VARCHAR(10) NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aprobado', 'rechazado')),
  solicitado_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resuelto_at TIMESTAMPTZ NULL
);

-- Una fila por respuesta enviada (las que Meta cobra). Del número solo se guarda el hash;
-- `usuario_id` es NULL cuando se le respondió a un número sin conectar.
CREATE TABLE whatsapp_envios (
  id BIGSERIAL PRIMARY KEY,
  usuario_id UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
  telefono_hash VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_whatsapp_envios_fecha ON whatsapp_envios(created_at);
CREATE INDEX idx_whatsapp_envios_telefono ON whatsapp_envios(telefono_hash, created_at);

-- Mi plata (FT-0036). Una fila por usuario, desde que responde u omite la bienvenida. `saldo_at` es
-- el momento en que dijo cuánta plata tenía: lo registrado después se suma o se resta de ese saldo.
CREATE TABLE perfiles_financieros (
  usuario_id UUID PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo_ingreso VARCHAR(10) NULL CHECK (tipo_ingreso IN ('fecha_fija','sin_fecha')),
  dias_pago SMALLINT[] NOT NULL DEFAULT '{}',
  saldo_inicial NUMERIC(12,2) NULL CHECK (saldo_inicial IS NULL OR saldo_inicial >= 0),
  saldo_at TIMESTAMPTZ NULL,
  saldo_corregido BOOLEAN NOT NULL DEFAULT false, -- false: la plata sale de los movimientos si dan más de 0
  bienvenida_at TIMESTAMPTZ NULL, -- cuándo respondió u omitió la bienvenida: no se vuelve a mostrar
  tutorial_at TIMESTAMPTZ NULL, -- cuándo terminó u omitió el tutorial de primera vez (FT-0071)
  -- Último aviso del motor de liquidez (FT-0059): de qué hueco, a cuántos días y cuánto faltaba.
  aviso_liquidez_fecha DATE NULL,
  aviso_liquidez_dias SMALLINT NULL,
  aviso_liquidez_monto NUMERIC(12,2) NULL,
  -- Respuestas nuevas de la bienvenida (parche 044, B04-1 §5.2). NULL = omitió o no la ha visto.
  deudas_declaradas TEXT[] NULL
    CHECK (deudas_declaradas <@ ARRAY['ninguna', 'tarjeta', 'cuotas', 'prestamo_banco', 'prestamo_informal']
      AND cardinality(deudas_declaradas) BETWEEN 1 AND 4
      AND (cardinality(deudas_declaradas) = 1 OR NOT 'ninguna' = ANY(deudas_declaradas))),
  que_mejorar VARCHAR(10) NULL CHECK (que_mejorar IN ('gastos', 'ahorro', 'deudas', 'aprender', 'llegar')),
  te_alcanza VARCHAR(10) NULL CHECK (te_alcanza IN ('si', 'a_veces', 'casi_nunca')),
  -- Perfil interno: lo calcula el servidor (B02-7) y nunca sale por la API (B04-1 §5.4).
  perfil_inicial VARCHAR(13) NULL CHECK (perfil_inicial IN ('estable', 'por_organizar', 'prioritario')),
  perfil_reglas_version VARCHAR(20) NULL,
  -- Sube con cada escritura del perfil; los clientes la mandan como expectedVersion (parche 039).
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Pagos que se repiten cada mes. `dia_mes` 31 cae el último día en los meses más cortos.
CREATE TABLE compromisos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nombre VARCHAR(60) NOT NULL,
  monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  dia_mes SMALLINT NOT NULL CHECK (dia_mes BETWEEN 1 AND 31),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- El nombre identifica el pago en los movimientos del mes: no se repite por usuario.
CREATE UNIQUE INDEX ux_compromisos_usuario_nombre ON compromisos(usuario_id, lower(nombre));

-- Tarjetas de crédito (parche 014).
CREATE TABLE IF NOT EXISTS tarjetas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nombre VARCHAR(40) NOT NULL,
  franquicia VARCHAR(10) NOT NULL CHECK (franquicia IN ('visa','mastercard','amex','otra')),
  nivel VARCHAR(10) NOT NULL,
  ultimos4 CHAR(4) NOT NULL CHECK (ultimos4 ~ '^[0-9]{4}$'),
  cupo_total NUMERIC(12,2) NOT NULL CHECK (cupo_total > 0),
  deuda_base NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (deuda_base >= 0), -- deuda al crearla o ajustarla
  base_at TIMESTAMPTZ NOT NULL DEFAULT now(), -- desde cuándo cuentan los cargos y pagos sobre deuda_base
  dia_pago SMALLINT NOT NULL CHECK (dia_pago BETWEEN 1 AND 31),
  dia_corte SMALLINT NULL CHECK (dia_corte BETWEEN 1 AND 31),
  total_extracto NUMERIC(12,2) NULL CHECK (total_extracto >= 0),
  fecha_limite_extracto DATE NULL,
  recordatorio_enviado_para DATE NULL, -- fecha de pago ya avisada: evita repetir el push
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ NULL,
  CONSTRAINT tarjetas_nivel_check CHECK (
    (franquicia IN ('visa','mastercard') AND nivel IN ('clasica','gold','platinum','black'))
    OR (franquicia = 'amex' AND nivel IN ('green','blue','gold','platinum'))
    OR (franquicia = 'otra' AND nivel = 'clasica'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_tarjetas_usuario_ultimos4
  ON tarjetas(usuario_id, ultimos4) WHERE deleted_at IS NULL;

ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS tarjeta_id UUID NULL REFERENCES tarjetas(id);
ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS cuotas SMALLINT NULL CHECK (cuotas BETWEEN 1 AND 48);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transacciones_tarjeta_solo_gasto') THEN
    ALTER TABLE transacciones ADD CONSTRAINT transacciones_tarjeta_solo_gasto
      CHECK (tarjeta_id IS NULL OR tipo = 'gasto');
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_transacciones_tarjeta
  ON transacciones(tarjeta_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS pagos_tarjeta (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tarjeta_id UUID NOT NULL REFERENCES tarjetas(id),
  monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  fecha DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ NULL
);
CREATE INDEX IF NOT EXISTS idx_pagos_tarjeta_tarjeta
  ON pagos_tarjeta(tarjeta_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS ajustes_tarjeta (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tarjeta_id UUID NOT NULL REFERENCES tarjetas(id),
  diferencia NUMERIC(12,2) NOT NULL CHECK (diferencia <> 0),
  transaccion_id UUID NULL REFERENCES transacciones(id), -- gasto creado cuando el banco cobró de más
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ajustes_tarjeta_tarjeta ON ajustes_tarjeta(tarjeta_id);

ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS recordar_tarjetas BOOLEAN NOT NULL DEFAULT true;

-- FT-0046: cuentas personales por cobrar ("me deben") y por pagar ("debo").
-- Son una lista para recordar: no suman ni restan de Mi plata. Al saldarla se puede crear el
-- ingreso o el gasto, que queda enlazado en transaccion_id.
CREATE TABLE IF NOT EXISTS cuentas_personales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo VARCHAR(10) NOT NULL CHECK (tipo IN ('por_cobrar', 'por_pagar')),
  persona VARCHAR(60) NOT NULL,
  monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  fecha_limite DATE NULL,
  nota VARCHAR(200) NULL,
  saldada_at TIMESTAMPTZ NULL,
  transaccion_id UUID NULL REFERENCES transacciones(id) ON DELETE SET NULL,
  recordatorio_enviado BOOLEAN NOT NULL DEFAULT false, -- ya se avisó un día antes de fecha_limite
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cuentas_personales_usuario
  ON cuentas_personales(usuario_id, saldada_at, fecha_limite);

-- FT-0047: pagos desde Atajos del iPhone que esperan confirmación (ver db/patches/018).
CREATE TABLE IF NOT EXISTS atajo_tokens (
  usuario_id UUID PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  usado_at TIMESTAMPTZ NULL
);
CREATE TABLE IF NOT EXISTS pagos_por_confirmar (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  comercio VARCHAR(80) NOT NULL,
  monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  fecha DATE NOT NULL,
  tarjeta VARCHAR(40) NULL,
  tipo VARCHAR(7) NOT NULL DEFAULT 'gasto' CHECK (tipo IN ('gasto', 'ingreso')),
  duda VARCHAR(12) NULL CHECK (duda IN ('propia', 'quiza_propia', 'en_que')), -- qué hay que preguntar
  llave CHAR(64) NOT NULL,
  estado VARCHAR(11) NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente', 'confirmado', 'descartado')),
  transaccion_id UUID NULL REFERENCES transacciones(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (usuario_id, llave)
);
CREATE INDEX IF NOT EXISTS idx_pagos_por_confirmar_usuario
  ON pagos_por_confirmar(usuario_id, estado, created_at DESC);

-- FT-0017: movimientos de los negocios (ver db/patches/019).
CREATE TABLE IF NOT EXISTS negocio_movimientos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  negocio_id UUID NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  usuario_id UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
  tipo VARCHAR(14) NOT NULL
    CHECK (tipo IN ('venta', 'costo_venta', 'gasto_fijo', 'gasto_variable', 'otro_ingreso')),
  categoria VARCHAR(20) NOT NULL,
  monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  descripcion VARCHAR(120) NOT NULL,
  fecha DATE NOT NULL,
  local_id UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_negocio_movimientos_fecha ON negocio_movimientos(negocio_id, fecha DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ux_negocio_movimientos_local
  ON negocio_movimientos(negocio_id, local_id) WHERE local_id IS NOT NULL;

-- FT-0018: retiros de los socios (ver db/patches/020).
ALTER TABLE negocio_movimientos DROP CONSTRAINT IF EXISTS negocio_movimientos_tipo_check;
ALTER TABLE negocio_movimientos ADD CONSTRAINT negocio_movimientos_tipo_check
  CHECK (tipo IN ('venta', 'costo_venta', 'gasto_fijo', 'gasto_variable', 'otro_ingreso', 'retiro'));
ALTER TABLE negocio_movimientos ADD COLUMN IF NOT EXISTS transaccion_id UUID NULL
  REFERENCES transacciones(id) ON DELETE SET NULL;

-- Metas personales: vacas de una sola persona (ver db/patches/021).
ALTER TABLE vacas ADD COLUMN IF NOT EXISTS personal BOOLEAN NOT NULL DEFAULT false;

-- Fuentes de ingreso (ver db/patches/023, FT-0060).
CREATE TABLE IF NOT EXISTS fuentes_ingreso (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nombre VARCHAR(60) NOT NULL,
  tipo VARCHAR(12) NOT NULL CHECK (tipo IN ('sueldo','comisiones','proyectos','diario','mesada')),
  frecuencia VARCHAR(10) NOT NULL CHECK (frecuencia IN ('mensual','quincenal','semanal','diario','irregular')),
  dias_pago SMALLINT[] NOT NULL DEFAULT '{}',
  monto_dicho NUMERIC(12,2) NULL CHECK (monto_dicho IS NULL OR monto_dicho >= 0),
  monto_bajo NUMERIC(12,2) NULL CHECK (monto_bajo IS NULL OR monto_bajo >= 0),
  monto_alto NUMERIC(12,2) NULL CHECK (monto_alto IS NULL OR monto_alto >= 0),
  montos_meses NUMERIC(12,2)[] NOT NULL DEFAULT '{}',
  dias_semana SMALLINT NULL CHECK (dias_semana IS NULL OR dias_semana BETWEEN 1 AND 7),
  es_fijo BOOLEAN NOT NULL DEFAULT false,
  activo BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_fuentes_ingreso_usuario ON fuentes_ingreso(usuario_id) WHERE activo;
ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS fuente_id UUID NULL
  REFERENCES fuentes_ingreso(id) ON DELETE SET NULL;

-- FT-0058: cuentas por cobrar y por pagar de los negocios, con abonos (ver db/patches/025).
CREATE TABLE IF NOT EXISTS negocio_cuentas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  negocio_id UUID NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  usuario_id UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
  tipo VARCHAR(6) NOT NULL CHECK (tipo IN ('cobrar', 'pagar')),
  tercero VARCHAR(80) NOT NULL,
  descripcion VARCHAR(120) NULL,
  monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  vence DATE NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_negocio_cuentas_negocio ON negocio_cuentas(negocio_id, vence);
CREATE TABLE IF NOT EXISTS negocio_abonos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cuenta_id UUID NOT NULL REFERENCES negocio_cuentas(id) ON DELETE CASCADE,
  usuario_id UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
  monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  fecha DATE NOT NULL,
  movimiento_id UUID NOT NULL REFERENCES negocio_movimientos(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_negocio_abonos_cuenta ON negocio_abonos(cuenta_id, fecha);

-- FT-0058: avisos del negocio y fechas de impuestos (ver db/patches/026).
ALTER TABLE negocio_cuentas ADD COLUMN IF NOT EXISTS aviso_previo_at TIMESTAMPTZ NULL;
ALTER TABLE negocio_cuentas ADD COLUMN IF NOT EXISTS aviso_vencida_at TIMESTAMPTZ NULL;
CREATE TABLE IF NOT EXISTS negocio_fechas_impuesto (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  negocio_id UUID NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  nombre VARCHAR(40) NOT NULL,
  fecha DATE NOT NULL,
  avisada_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_negocio_fechas_impuesto ON negocio_fechas_impuesto(negocio_id, fecha);

-- FT-0058: categorías propias de cada negocio (ver db/patches/027).
CREATE TABLE IF NOT EXISTS negocio_categorias (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  negocio_id UUID NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  clave VARCHAR(20) NOT NULL,
  nombre VARCHAR(30) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_negocio_categorias_clave ON negocio_categorias(negocio_id, clave);
CREATE UNIQUE INDEX IF NOT EXISTS ux_negocio_categorias_nombre ON negocio_categorias(negocio_id, lower(nombre));

-- FT-0062: rastro de cada corrección de saldo (ver db/patches/028). No es un movimiento:
-- ningún reporte lo cuenta como ingreso o gasto.
CREATE TABLE IF NOT EXISTS ajustes_saldo (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  saldo_antes NUMERIC(12,2) NOT NULL,
  saldo_despues NUMERIC(12,2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ajustes_saldo_usuario ON ajustes_saldo(usuario_id, created_at DESC);

-- FT-0063: motor de recordatorios configurables (ver db/patches/029).
-- Cómo quiere el usuario que le avisen de algo con fecha (una cuenta, una tarjeta, una suscripción…).
-- `origen_tipo` + `origen_id` dicen de qué es; sin fila se usa lo de siempre: un día antes, por notificación.
CREATE TABLE IF NOT EXISTS avisos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  origen_tipo VARCHAR(20) NOT NULL,
  origen_id UUID NOT NULL,
  dias_antes SMALLINT[] NOT NULL DEFAULT '{1}', -- 0 = el mismo día; vacío = no avisar
  hora TIME NULL, -- NULL = la primera hora de Notificaciones del usuario (o 09:00)
  canal VARCHAR(10) NOT NULL DEFAULT 'push' CHECK (canal IN ('push', 'whatsapp', 'both')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (origen_tipo, origen_id)
);

-- Un aviso sale una sola vez por fecha de vencimiento y por anticipación: la fila es la marca.
CREATE TABLE IF NOT EXISTS avisos_enviados (
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  origen_tipo VARCHAR(20) NOT NULL,
  origen_id UUID NOT NULL,
  fecha_vence DATE NOT NULL,
  dias_antes SMALLINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (origen_tipo, origen_id, fecha_vence, dias_antes)
);

-- FT-0067: suscripciones dentro de los compromisos (ver db/patches/030).
ALTER TABLE compromisos ADD COLUMN IF NOT EXISTS tipo VARCHAR(12) NOT NULL DEFAULT 'pago_fijo';
ALTER TABLE compromisos ADD COLUMN IF NOT EXISTS frecuencia VARCHAR(8) NOT NULL DEFAULT 'mensual';
ALTER TABLE compromisos ADD COLUMN IF NOT EXISTS mes SMALLINT NULL;
ALTER TABLE compromisos DROP CONSTRAINT IF EXISTS compromisos_tipo_check;
ALTER TABLE compromisos ADD CONSTRAINT compromisos_tipo_check CHECK (tipo IN ('pago_fijo', 'suscripcion'));
ALTER TABLE compromisos DROP CONSTRAINT IF EXISTS compromisos_frecuencia_check;
ALTER TABLE compromisos ADD CONSTRAINT compromisos_frecuencia_check
  CHECK ((frecuencia = 'mensual' AND mes IS NULL) OR (frecuencia = 'anual' AND mes BETWEEN 1 AND 12));

-- Parche 031: emociones y Kakeibo en los gastos (FT-0070).
ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS emocion VARCHAR(16) NULL;
ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS kakeibo VARCHAR(10) NULL;
ALTER TABLE transacciones DROP CONSTRAINT IF EXISTS transacciones_emocion_check;
ALTER TABLE transacciones ADD CONSTRAINT transacciones_emocion_check
  CHECK (emocion IN ('valio_la_pena', 'normal', 'no_lo_necesitaba', 'me_arrepiento'));
ALTER TABLE transacciones DROP CONSTRAINT IF EXISTS transacciones_kakeibo_check;
ALTER TABLE transacciones ADD CONSTRAINT transacciones_kakeibo_check
  CHECK (kakeibo IN ('necesidad', 'deseo', 'cultura', 'imprevisto'));
ALTER TABLE transacciones DROP CONSTRAINT IF EXISTS transacciones_reflexion_solo_gasto;
ALTER TABLE transacciones ADD CONSTRAINT transacciones_reflexion_solo_gasto
  CHECK (tipo = 'gasto' OR (emocion IS NULL AND kakeibo IS NULL));

-- Parche 033: abonos y cuotas en las cuentas (FT-0064) y vencimiento de las tarjetas (FT-0065).
-- FT-0064: cuándo se prestó y, si se paga a cuotas, cuántas y cada cuánto. Sin cuotas es "fecha
-- fija" (como antes): fecha_limite es el día del pago. Con cuotas, primera_cuota fija el calendario
-- y fecha_limite se mueve a la próxima cuota pendiente, así el motor de avisos (FT-0063) avisa cada una.
-- Las cuentas que ya existían quedan sin fecha del préstamo y se pueden editar.
ALTER TABLE cuentas_personales ADD COLUMN IF NOT EXISTS fecha_prestamo DATE NULL;
ALTER TABLE cuentas_personales ADD COLUMN IF NOT EXISTS cuotas SMALLINT NULL;
ALTER TABLE cuentas_personales ADD COLUMN IF NOT EXISTS frecuencia VARCHAR(10) NULL;
ALTER TABLE cuentas_personales ADD COLUMN IF NOT EXISTS primera_cuota DATE NULL;
ALTER TABLE cuentas_personales DROP CONSTRAINT IF EXISTS cuentas_personales_cuotas_check;
ALTER TABLE cuentas_personales ADD CONSTRAINT cuentas_personales_cuotas_check CHECK (
  (cuotas IS NULL AND frecuencia IS NULL AND primera_cuota IS NULL)
  OR (cuotas BETWEEN 2 AND 60 AND frecuencia IN ('semanal', 'quincenal', 'mensual') AND primera_cuota IS NOT NULL));

-- Cada abono: cuánto y cuándo, en las dos direcciones (lo que me pagan o lo que pago). Si al
-- registrarlo se creó el ingreso o el gasto, queda enlazado.
CREATE TABLE IF NOT EXISTS abonos_cuenta (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cuenta_id UUID NOT NULL REFERENCES cuentas_personales(id) ON DELETE CASCADE,
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
  fecha DATE NOT NULL,
  transaccion_id UUID NULL REFERENCES transacciones(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_abonos_cuenta_cuenta ON abonos_cuenta(cuenta_id, fecha);

-- FT-0065: mes y año en que vence el plástico (MM/AA). Cambia la decisión del parche 014: se
-- guarda solo el vencimiento, nunca el número completo ni el CVV. aviso_vencimiento_enviado (los días de anticipación ya avisados) evita
-- repetir el aviso de 60 y de 30 días.
ALTER TABLE tarjetas ADD COLUMN IF NOT EXISTS vence_mes SMALLINT NULL;
ALTER TABLE tarjetas ADD COLUMN IF NOT EXISTS vence_anio SMALLINT NULL;
ALTER TABLE tarjetas ADD COLUMN IF NOT EXISTS aviso_vencimiento_enviado SMALLINT[] NOT NULL DEFAULT '{}';
ALTER TABLE tarjetas DROP CONSTRAINT IF EXISTS tarjetas_vencimiento_check;
ALTER TABLE tarjetas ADD CONSTRAINT tarjetas_vencimiento_check CHECK (
  (vence_mes IS NULL AND vence_anio IS NULL)
  OR (vence_mes BETWEEN 1 AND 12 AND vence_anio BETWEEN 2000 AND 2099));

-- Tasas de Frankfurter (api.frankfurter.dev), una por día y par de monedas, compartidas por todos
-- (parche 037). 1 `base` = `tasa` `moneda` en esa `fecha`.
CREATE TABLE IF NOT EXISTS tasas_cambio (
  fecha DATE NOT NULL,
  base CHAR(3) NOT NULL,
  moneda CHAR(3) NOT NULL,
  tasa NUMERIC(20,10) NOT NULL CHECK (tasa > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (fecha, base, moneda)
);

-- Llaves de idempotencia (cabecera Idempotency-Key) de POST /money-profile/welcome (parche 038).
-- huella = sha256 (hex) del cuerpo validado; se borran a los 30 días.
CREATE TABLE IF NOT EXISTS idempotency_keys (
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  scope VARCHAR(64) NOT NULL,
  clave VARCHAR(128) NOT NULL,
  huella CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (usuario_id, scope, clave)
);

-- Tokens de Firebase Cloud Messaging de la app móvil (parche 040). Un token por celular: si cambia
-- de cuenta, pasa a la cuenta nueva. Los que FCM marca como inválidos se borran al enviar.
CREATE TABLE IF NOT EXISTS push_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  token TEXT UNIQUE NOT NULL,
  plataforma VARCHAR(10) NOT NULL CHECK (plataforma IN ('android', 'ios')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_push_devices_usuario ON push_devices(usuario_id);

-- Más frecuencias para los pagos fijos y suscripciones (parche 041): dos al mes (dia_mes y
-- dia_mes_2), cada 15 días y semanal desde fecha_inicio, y una sola vez (fecha_inicio).
ALTER TABLE compromisos ALTER COLUMN frecuencia TYPE VARCHAR(12);
ALTER TABLE compromisos ADD COLUMN IF NOT EXISTS fecha_inicio DATE NULL;
ALTER TABLE compromisos ADD COLUMN IF NOT EXISTS dia_mes_2 SMALLINT NULL CHECK (dia_mes_2 BETWEEN 1 AND 31);
ALTER TABLE compromisos DROP CONSTRAINT IF EXISTS compromisos_frecuencia_check;
ALTER TABLE compromisos ADD CONSTRAINT compromisos_frecuencia_check CHECK (
  (frecuencia = 'mensual' AND mes IS NULL)
  OR (frecuencia = 'anual' AND mes BETWEEN 1 AND 12)
  OR (frecuencia IN ('semanal', 'quincenal', 'unico') AND mes IS NULL AND fecha_inicio IS NOT NULL)
  OR (frecuencia = 'dos_al_mes' AND mes IS NULL AND dia_mes_2 IS NOT NULL AND dia_mes_2 <> dia_mes));

-- Hasta 360 cuotas en las cuentas con personas (parche 042): un crédito de vivienda a 30 años.
ALTER TABLE cuentas_personales DROP CONSTRAINT IF EXISTS cuentas_personales_cuotas_check;
ALTER TABLE cuentas_personales ADD CONSTRAINT cuentas_personales_cuotas_check CHECK (
  (cuotas IS NULL AND frecuencia IS NULL AND primera_cuota IS NULL)
  OR (cuotas BETWEEN 2 AND 360 AND frecuencia IN ('semanal', 'quincenal', 'mensual') AND primera_cuota IS NOT NULL));

-- Integridad financiera (parche 043): hora en que se anotó en el dispositivo, moneda de vacas y
-- negocios, e índices de los movimientos vinculados.
ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS registrado_at TIMESTAMPTZ NULL;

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
ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS resultado_id UUID NULL;

CREATE INDEX IF NOT EXISTS idx_vaca_aportes_transaccion ON vaca_aportes(transaccion_id) WHERE transaccion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_abonos_cuenta_transaccion ON abonos_cuenta(transaccion_id) WHERE transaccion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cuentas_personales_transaccion ON cuentas_personales(transaccion_id) WHERE transaccion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_negocio_movimientos_transaccion ON negocio_movimientos(transaccion_id) WHERE transaccion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ajustes_tarjeta_transaccion ON ajustes_tarjeta(transaccion_id) WHERE transaccion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pagos_por_confirmar_transaccion ON pagos_por_confirmar(transaccion_id) WHERE transaccion_id IS NOT NULL;

-- Permiso de datos «Ayúdanos a mejorar Rinde» (parche 046, contrato E0-15 V1.1).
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

-- Tasa, cuota y saldo de capital de una deuda (parche 047, contrato motor-deuda §12).
-- Van en pareja o no van. `tasa_tipo` vacío es «No lo sé», distinto de una tasa de 0.
-- `saldo_capital` es lo que se debe hoy sin los intereses que faltan; `monto` es lo que se acordó pagar.
ALTER TABLE cuentas_personales
  ADD COLUMN IF NOT EXISTS tasa_tipo VARCHAR(8) NULL,
  ADD COLUMN IF NOT EXISTS tasa_valor NUMERIC(9,6) NULL,
  ADD COLUMN IF NOT EXISTS cuota_minima NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS cuota_minima_frecuencia VARCHAR(10) NULL,
  ADD COLUMN IF NOT EXISTS saldo_capital NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS saldo_capital_actualizado TIMESTAMPTZ NULL;
ALTER TABLE cuentas_personales
  DROP CONSTRAINT IF EXISTS cuentas_personales_tasa_check,
  ADD CONSTRAINT cuentas_personales_tasa_check CHECK (
    (tasa_tipo IS NULL) = (tasa_valor IS NULL) AND tasa_tipo IN ('ea', 'mensual')
    AND tasa_valor BETWEEN 0 AND CASE tasa_tipo WHEN 'ea' THEN 100 ELSE 1 END),
  DROP CONSTRAINT IF EXISTS cuentas_personales_cuota_minima_check,
  ADD CONSTRAINT cuentas_personales_cuota_minima_check CHECK (
    (cuota_minima IS NULL) = (cuota_minima_frecuencia IS NULL) AND cuota_minima > 0
    AND cuota_minima_frecuencia IN ('semanal', 'quincenal', 'mensual')),
  DROP CONSTRAINT IF EXISTS cuentas_personales_saldo_capital_check,
  ADD CONSTRAINT cuentas_personales_saldo_capital_check CHECK (
    (saldo_capital IS NULL) = (saldo_capital_actualizado IS NULL) AND saldo_capital > 0);

-- «Apartar primero» (parche 049, contrato B17-1 §8): solo lo que la persona eligió; cuánto se aparta se
-- calcula al leer. Si se borra la meta queda NULL y no se aparta nada hasta que elija otra.
ALTER TABLE perfiles_financieros
  ADD COLUMN IF NOT EXISTS apartar_activo BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS apartar_modo VARCHAR(10) NULL,
  ADD COLUMN IF NOT EXISTS apartar_valor NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS apartar_meta_id UUID NULL REFERENCES vacas(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS apartar_desde DATE NULL;
ALTER TABLE perfiles_financieros
  DROP CONSTRAINT IF EXISTS perfiles_financieros_apartar_check,
  ADD CONSTRAINT perfiles_financieros_apartar_check CHECK (
    num_nulls(apartar_modo, apartar_valor, apartar_desde) IN (0, 3)
    AND (apartar_modo IS NOT NULL OR NOT apartar_activo)
    AND apartar_modo IN ('porcentaje', 'fijo') AND apartar_valor > 0
    AND (apartar_modo = 'fijo' OR (apartar_valor <= 100 AND apartar_valor = trunc(apartar_valor))));

-- Eventos de las lecciones de Rin (parche 050, contrato E0-12 §2): qué hizo cada persona con cada una. No se
-- edita ni se borra, solo desaparece con la cuenta. `local_id` evita duplicar lo que el celular reenvía.
CREATE TABLE IF NOT EXISTS eventos_lecciones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  leccion_id VARCHAR(3) NOT NULL CHECK (leccion_id ~ '^L(0[1-9]|[12][0-9]|3[0-5])$'),
  leccion_version INTEGER NOT NULL CHECK (leccion_version BETWEEN 1 AND 9999),
  tipo VARCHAR(20) NOT NULL CHECK (tipo IN (
    'ofrecida', 'abierta', 'iniciada', 'respuesta', 'terminada', 'despues', 'no_me_interesa',
    'no_es_asi', 'accion_elegida', 'accion_hecha', 'utilidad', 'seguimiento')),
  correcta BOOLEAN NULL,
  util BOOLEAN NULL,
  local_id VARCHAR(34) NOT NULL CHECK (local_id ~ '^l-[0-9a-f]{32}$'),
  ocurrido_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT eventos_lecciones_correcta_check
    CHECK ((correcta IS NOT NULL) = (tipo IN ('respuesta', 'seguimiento'))),
  CONSTRAINT eventos_lecciones_util_check
    CHECK ((util IS NOT NULL) = (tipo = 'utilidad'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_eventos_lecciones_usuario_local
  ON eventos_lecciones(usuario_id, local_id);
CREATE INDEX IF NOT EXISTS idx_eventos_lecciones_usuario_fecha
  ON eventos_lecciones(usuario_id, ocurrido_at DESC);
