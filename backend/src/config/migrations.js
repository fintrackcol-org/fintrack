import { pool } from './db.js';

/**
 * Parches de esquema para bases ya creadas (Supabase y volúmenes locales existentes).
 * Son el mismo SQL que `db/patches/`; las bases nuevas ya los traen en `db/init/`.
 * Todos son idempotentes, así que correrlos en cada arranque no cambia nada si ya están.
 * Para agregar uno: escribir `db/patches/NNN_*.sql` y copiar aquí sus sentencias.
 */
export const MIGRATIONS = [
  {
    id: '001_transacciones_local_id',
    statements: [
      'ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS local_id VARCHAR(64) NULL',
      `CREATE UNIQUE INDEX IF NOT EXISTS ux_transacciones_usuario_local
         ON transacciones(usuario_id, local_id) WHERE local_id IS NOT NULL`,
    ],
  },
  {
    id: '002_usuarios_nombre',
    statements: ['ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS nombre VARCHAR(60) NULL'],
  },
  {
    id: '003_usuarios_reminder_times',
    statements: [
      "ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS reminder_times TIME[] NOT NULL DEFAULT '{}'",
      `UPDATE usuarios
          SET reminder_times = ARRAY[reminder_time], reminder_time = NULL
        WHERE reminder_time IS NOT NULL`,
    ],
  },
  {
    id: '004_password_reset_tokens',
    statements: [
      `CREATE TABLE IF NOT EXISTS password_reset_tokens (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
         token_hash VARCHAR(64) UNIQUE NOT NULL,
         expires_at TIMESTAMPTZ NOT NULL,
         used_at TIMESTAMPTZ NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      `CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_usuario
         ON password_reset_tokens(usuario_id)`,
    ],
  },
  {
    id: '005_categorias_propias',
    statements: [
      `DO $$
       BEGIN
         IF (SELECT data_type FROM information_schema.columns
              WHERE table_name = 'categorias' AND column_name = 'id') = 'smallint' THEN
           ALTER TABLE transacciones ALTER COLUMN categoria_id TYPE INTEGER;
           ALTER TABLE presupuestos ALTER COLUMN categoria_id TYPE INTEGER;
           ALTER TABLE categorias ALTER COLUMN id TYPE INTEGER;
         END IF;
       END $$`,
      'CREATE SEQUENCE IF NOT EXISTS categorias_id_seq START 1000 OWNED BY categorias.id',
      "ALTER TABLE categorias ALTER COLUMN id SET DEFAULT nextval('categorias_id_seq')",
      'ALTER TABLE categorias ADD COLUMN IF NOT EXISTS usuario_id UUID NULL REFERENCES usuarios(id) ON DELETE CASCADE',
      'ALTER TABLE categorias ADD COLUMN IF NOT EXISTS icono VARCHAR(30) NULL',
      'ALTER TABLE categorias ADD COLUMN IF NOT EXISTS color VARCHAR(20) NULL',
      'ALTER TABLE categorias DROP CONSTRAINT IF EXISTS categorias_nombre_key',
      `CREATE UNIQUE INDEX IF NOT EXISTS ux_categorias_usuario_nombre
         ON categorias (COALESCE(usuario_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(nombre))`,
      `CREATE INDEX IF NOT EXISTS idx_categorias_usuario
         ON categorias(usuario_id) WHERE usuario_id IS NOT NULL`,
    ],
  },
  {
    id: '006_insights_por_semana',
    statements: [
      `DO $$
       BEGIN
         IF (SELECT data_type FROM information_schema.columns
              WHERE table_name = 'insights' AND column_name = 'mes') = 'character' THEN
           ALTER TABLE insights ALTER COLUMN mes TYPE VARCHAR(10);
         END IF;
       END $$`,
    ],
  },
  {
    id: '007_vacas',
    statements: [
      `CREATE TABLE IF NOT EXISTS vacas (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         nombre VARCHAR(60) NOT NULL,
         descripcion VARCHAR(200) NULL,
         meta NUMERIC(12,2) NOT NULL CHECK (meta > 0),
         fecha_limite DATE NULL,
         reparto VARCHAR(15) NOT NULL DEFAULT 'igual' CHECK (reparto IN ('igual','personalizado')),
         codigo VARCHAR(8) UNIQUE NOT NULL,
         creador_id UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
         consejo TEXT NULL,
         consejo_total NUMERIC(12,2) NULL,
         consejo_at TIMESTAMPTZ NULL,
         recordatorio_at TIMESTAMPTZ NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      `CREATE TABLE IF NOT EXISTS vaca_miembros (
         vaca_id UUID NOT NULL REFERENCES vacas(id) ON DELETE CASCADE,
         usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
         rol VARCHAR(10) NOT NULL DEFAULT 'miembro' CHECK (rol IN ('admin','miembro')),
         cuota NUMERIC(12,2) NULL CHECK (cuota IS NULL OR cuota >= 0),
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         PRIMARY KEY (vaca_id, usuario_id)
       )`,
      'CREATE INDEX IF NOT EXISTS idx_vaca_miembros_usuario ON vaca_miembros(usuario_id)',
      `CREATE TABLE IF NOT EXISTS vaca_invitaciones (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         vaca_id UUID NOT NULL REFERENCES vacas(id) ON DELETE CASCADE,
         email VARCHAR(255) NOT NULL,
         invitado_por UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
         enviada_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS ux_vaca_invitaciones_email
         ON vaca_invitaciones(vaca_id, lower(email))`,
      `CREATE TABLE IF NOT EXISTS vaca_aportes (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         vaca_id UUID NOT NULL REFERENCES vacas(id) ON DELETE CASCADE,
         usuario_id UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
         monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
         nota VARCHAR(120) NULL,
         fecha DATE NOT NULL,
         transaccion_id UUID NULL REFERENCES transacciones(id) ON DELETE SET NULL,
         local_id VARCHAR(64) NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         deleted_at TIMESTAMPTZ NULL
       )`,
      'CREATE INDEX IF NOT EXISTS idx_vaca_aportes_vaca ON vaca_aportes(vaca_id, created_at DESC)',
      `CREATE UNIQUE INDEX IF NOT EXISTS ux_vaca_aportes_usuario_local
         ON vaca_aportes(usuario_id, local_id) WHERE local_id IS NOT NULL`,
    ],
  },
  {
    id: '008_negocios',
    statements: [
      `CREATE TABLE IF NOT EXISTS negocios (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         nombre VARCHAR(60) NOT NULL,
         descripcion VARCHAR(200) NULL,
         nit VARCHAR(20) NULL,
         codigo VARCHAR(8) UNIQUE NOT NULL,
         creador_id UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      `CREATE TABLE IF NOT EXISTS negocio_socios (
         negocio_id UUID NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
         usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
         rol VARCHAR(10) NOT NULL DEFAULT 'editor' CHECK (rol IN ('dueno','editor','lector')),
         participacion NUMERIC(5,2) NULL
           CHECK (participacion IS NULL OR (participacion >= 0 AND participacion <= 100)),
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         PRIMARY KEY (negocio_id, usuario_id)
       )`,
      'CREATE INDEX IF NOT EXISTS idx_negocio_socios_usuario ON negocio_socios(usuario_id)',
      `CREATE TABLE IF NOT EXISTS negocio_invitaciones (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         negocio_id UUID NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
         email VARCHAR(255) NOT NULL,
         rol VARCHAR(10) NOT NULL DEFAULT 'editor' CHECK (rol IN ('dueno','editor','lector')),
         invitado_por UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
         enviada_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS ux_negocio_invitaciones_email
         ON negocio_invitaciones(negocio_id, lower(email))`,
    ],
  },
  {
    id: '009_ideas',
    statements: [
      `CREATE TABLE IF NOT EXISTS ideas (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         usuario_id UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
         titulo VARCHAR(120) NOT NULL,
         estado VARCHAR(12) NOT NULL DEFAULT 'revision'
           CHECK (estado IN ('revision','planeada','en_progreso','lista','descartada')),
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      'CREATE INDEX IF NOT EXISTS idx_ideas_estado ON ideas(estado)',
      'CREATE INDEX IF NOT EXISTS idx_ideas_usuario ON ideas(usuario_id, created_at DESC)',
      `CREATE TABLE IF NOT EXISTS idea_votos (
         idea_id UUID NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
         usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         PRIMARY KEY (idea_id, usuario_id)
       )`,
    ],
  },
  {
    id: '010_whatsapp',
    statements: [
      `CREATE TABLE IF NOT EXISTS whatsapp_vinculos (
         usuario_id UUID PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
         telefono VARCHAR(20) UNIQUE NULL,
         codigo_hash VARCHAR(64) UNIQUE NULL,
         codigo_expira TIMESTAMPTZ NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      `CREATE TABLE IF NOT EXISTS whatsapp_mensajes (
         mensaje_id VARCHAR(128) PRIMARY KEY,
         usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      `CREATE INDEX IF NOT EXISTS idx_whatsapp_mensajes_usuario
         ON whatsapp_mensajes(usuario_id, created_at DESC)`,
    ],
  },
  {
    id: '011_mi_plata',
    statements: [
      `CREATE TABLE IF NOT EXISTS perfiles_financieros (
         usuario_id UUID PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
         tipo_ingreso VARCHAR(10) NULL CHECK (tipo_ingreso IN ('fecha_fija','sin_fecha')),
         dias_pago SMALLINT[] NOT NULL DEFAULT '{}',
         saldo_inicial NUMERIC(12,2) NULL CHECK (saldo_inicial IS NULL OR saldo_inicial >= 0),
         saldo_at TIMESTAMPTZ NULL,
         bienvenida_at TIMESTAMPTZ NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      `CREATE TABLE IF NOT EXISTS compromisos (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
         nombre VARCHAR(60) NOT NULL,
         monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
         dia_mes SMALLINT NOT NULL CHECK (dia_mes BETWEEN 1 AND 31),
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS ux_compromisos_usuario_nombre
         ON compromisos(usuario_id, lower(nombre))`,
    ],
  },
  {
    id: '012_saldo_corregido',
    statements: [
      `DO $$
       BEGIN
         IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                         WHERE table_name = 'perfiles_financieros' AND column_name = 'saldo_corregido') THEN
           ALTER TABLE perfiles_financieros ADD COLUMN saldo_corregido BOOLEAN NOT NULL DEFAULT false;
           UPDATE perfiles_financieros p SET saldo_corregido = true
            WHERE p.saldo_inicial IS NOT NULL AND COALESCE((
              SELECT SUM(CASE WHEN t.tipo = 'ingreso' THEN t.monto ELSE -t.monto END)
                FROM transacciones t WHERE t.usuario_id = p.usuario_id AND t.deleted_at IS NULL), 0) <= 0;
         END IF;
       END $$`,
    ],
  },
  {
    id: '013_verificar_correo',
    statements: [
      `DO $$
       BEGIN
         IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                         WHERE table_name = 'usuarios' AND column_name = 'email_verificado_at') THEN
           ALTER TABLE usuarios ADD COLUMN email_verificado_at TIMESTAMPTZ NULL;
           UPDATE usuarios SET email_verificado_at = now();
         END IF;
       END $$`,
      `CREATE TABLE IF NOT EXISTS email_verification_tokens (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
         token_hash VARCHAR(64) UNIQUE NOT NULL,
         expires_at TIMESTAMPTZ NOT NULL,
         used_at TIMESTAMPTZ NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      `CREATE INDEX IF NOT EXISTS idx_email_verification_tokens_usuario
         ON email_verification_tokens(usuario_id)`,
    ],
  },
  {
    id: '014_tarjetas',
    statements: [
      `CREATE TABLE IF NOT EXISTS tarjetas (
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
       )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS ux_tarjetas_usuario_ultimos4
         ON tarjetas(usuario_id, ultimos4) WHERE deleted_at IS NULL`,
      `ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS tarjeta_id UUID NULL REFERENCES tarjetas(id)`,
      `ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS cuotas SMALLINT NULL CHECK (cuotas BETWEEN 1 AND 48)`,
      `DO $$
       BEGIN
         IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transacciones_tarjeta_solo_gasto') THEN
           ALTER TABLE transacciones ADD CONSTRAINT transacciones_tarjeta_solo_gasto
             CHECK (tarjeta_id IS NULL OR tipo = 'gasto');
         END IF;
       END $$`,
      `CREATE INDEX IF NOT EXISTS idx_transacciones_tarjeta
         ON transacciones(tarjeta_id) WHERE deleted_at IS NULL`,
      `CREATE TABLE IF NOT EXISTS pagos_tarjeta (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
         tarjeta_id UUID NOT NULL REFERENCES tarjetas(id),
         monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
         fecha DATE NOT NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         deleted_at TIMESTAMPTZ NULL
       )`,
      `CREATE INDEX IF NOT EXISTS idx_pagos_tarjeta_tarjeta
         ON pagos_tarjeta(tarjeta_id) WHERE deleted_at IS NULL`,
      `CREATE TABLE IF NOT EXISTS ajustes_tarjeta (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
         tarjeta_id UUID NOT NULL REFERENCES tarjetas(id),
         diferencia NUMERIC(12,2) NOT NULL CHECK (diferencia <> 0),
         transaccion_id UUID NULL REFERENCES transacciones(id), -- gasto creado cuando el banco cobró de más
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      `CREATE INDEX IF NOT EXISTS idx_ajustes_tarjeta_tarjeta ON ajustes_tarjeta(tarjeta_id)`,
      `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS recordar_tarjetas BOOLEAN NOT NULL DEFAULT true`,
    ],
  },
  {
    id: '015_soportes',
    statements: [
      `CREATE TABLE IF NOT EXISTS transaccion_soportes (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         transaccion_id UUID NOT NULL REFERENCES transacciones(id) ON DELETE CASCADE,
         usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
         nombre VARCHAR(120) NOT NULL,
         tipo VARCHAR(30) NOT NULL CHECK (tipo IN ('image/jpeg','image/png','image/webp','application/pdf')),
         tamano INTEGER NOT NULL CHECK (tamano > 0),
         ruta VARCHAR(200) UNIQUE NOT NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      `CREATE INDEX IF NOT EXISTS idx_transaccion_soportes_transaccion
         ON transaccion_soportes(transaccion_id, created_at)`,
    ],
  },
  {
    id: '016_notificaciones',
    statements: [
      `CREATE TABLE IF NOT EXISTS notificaciones (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
         titulo VARCHAR(120) NOT NULL,
         cuerpo VARCHAR(300) NOT NULL,
         url VARCHAR(200) NULL,
         leida_at TIMESTAMPTZ NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      `CREATE INDEX IF NOT EXISTS idx_notificaciones_usuario ON notificaciones(usuario_id, created_at DESC)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS ux_alertas_presupuesto_nivel ON alertas(presupuesto_id, nivel)`,
    ],
  },
  {
    id: '017_cuentas_personales',
    statements: [
      `CREATE TABLE IF NOT EXISTS cuentas_personales (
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
       )`,
      `CREATE INDEX IF NOT EXISTS idx_cuentas_personales_usuario
         ON cuentas_personales(usuario_id, saldada_at, fecha_limite)`,
    ],
  },
  {
    id: '018_pagos_por_confirmar',
    statements: [
      `CREATE TABLE IF NOT EXISTS atajo_tokens (
         usuario_id UUID PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
         token_hash CHAR(64) NOT NULL UNIQUE,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         usado_at TIMESTAMPTZ NULL
       )`,
      `CREATE TABLE IF NOT EXISTS pagos_por_confirmar (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
         comercio VARCHAR(80) NOT NULL,
         monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
         fecha DATE NOT NULL,
         tarjeta VARCHAR(40) NULL,
         llave CHAR(64) NOT NULL,
         estado VARCHAR(11) NOT NULL DEFAULT 'pendiente'
           CHECK (estado IN ('pendiente', 'confirmado', 'descartado')),
         transaccion_id UUID NULL REFERENCES transacciones(id) ON DELETE SET NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         UNIQUE (usuario_id, llave)
       )`,
      `CREATE INDEX IF NOT EXISTS idx_pagos_por_confirmar_usuario
         ON pagos_por_confirmar(usuario_id, estado, created_at DESC)`,
    ],
  },
  {
    id: '019_negocio_movimientos',
    statements: [
      `CREATE TABLE IF NOT EXISTS negocio_movimientos (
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
       )`,
      `CREATE INDEX IF NOT EXISTS idx_negocio_movimientos_fecha ON negocio_movimientos(negocio_id, fecha DESC)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS ux_negocio_movimientos_local
         ON negocio_movimientos(negocio_id, local_id) WHERE local_id IS NOT NULL`,
    ],
  },
  {
    id: '020_retiros_socios',
    statements: [
      `ALTER TABLE negocio_movimientos DROP CONSTRAINT IF EXISTS negocio_movimientos_tipo_check`,
      `ALTER TABLE negocio_movimientos ADD CONSTRAINT negocio_movimientos_tipo_check
         CHECK (tipo IN ('venta', 'costo_venta', 'gasto_fijo', 'gasto_variable', 'otro_ingreso', 'retiro'))`,
      `ALTER TABLE negocio_movimientos ADD COLUMN IF NOT EXISTS transaccion_id UUID NULL
         REFERENCES transacciones(id) ON DELETE SET NULL`,
    ],
  },
  {
    id: '021_vacas_personales',
    statements: [
      `ALTER TABLE vacas ADD COLUMN IF NOT EXISTS personal BOOLEAN NOT NULL DEFAULT false`,
    ],
  },
  {
    id: '022_terminos',
    statements: [
      'ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS terminos_version VARCHAR(10) NULL',
      'ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS terminos_aceptados_at TIMESTAMPTZ NULL',
    ],
  },
  {
    id: '023_fuentes_ingreso',
    statements: [
      `CREATE TABLE IF NOT EXISTS fuentes_ingreso (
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
       )`,
      `CREATE INDEX IF NOT EXISTS idx_fuentes_ingreso_usuario ON fuentes_ingreso(usuario_id) WHERE activo`,
      `ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS fuente_id UUID NULL
         REFERENCES fuentes_ingreso(id) ON DELETE SET NULL`,
    ],
  },
  {
    id: '024_aviso_liquidez',
    statements: [
      'ALTER TABLE perfiles_financieros ADD COLUMN IF NOT EXISTS aviso_liquidez_fecha DATE NULL',
      'ALTER TABLE perfiles_financieros ADD COLUMN IF NOT EXISTS aviso_liquidez_dias SMALLINT NULL',
      'ALTER TABLE perfiles_financieros ADD COLUMN IF NOT EXISTS aviso_liquidez_monto NUMERIC(12,2) NULL',
    ],
  },
  {
    id: '025_negocio_cuentas',
    statements: [
      `CREATE TABLE IF NOT EXISTS negocio_cuentas (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         negocio_id UUID NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
         usuario_id UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
         tipo VARCHAR(6) NOT NULL CHECK (tipo IN ('cobrar', 'pagar')),
         tercero VARCHAR(80) NOT NULL,
         descripcion VARCHAR(120) NULL,
         monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
         vence DATE NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      'CREATE INDEX IF NOT EXISTS idx_negocio_cuentas_negocio ON negocio_cuentas(negocio_id, vence)',
      `CREATE TABLE IF NOT EXISTS negocio_abonos (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         cuenta_id UUID NOT NULL REFERENCES negocio_cuentas(id) ON DELETE CASCADE,
         usuario_id UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
         monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
         fecha DATE NOT NULL,
         movimiento_id UUID NOT NULL REFERENCES negocio_movimientos(id) ON DELETE CASCADE,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      'CREATE INDEX IF NOT EXISTS idx_negocio_abonos_cuenta ON negocio_abonos(cuenta_id, fecha)',
    ],
  },
  {
    id: '026_avisos_negocio',
    statements: [
      'ALTER TABLE negocio_cuentas ADD COLUMN IF NOT EXISTS aviso_previo_at TIMESTAMPTZ NULL',
      'ALTER TABLE negocio_cuentas ADD COLUMN IF NOT EXISTS aviso_vencida_at TIMESTAMPTZ NULL',
      `CREATE TABLE IF NOT EXISTS negocio_fechas_impuesto (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         negocio_id UUID NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
         nombre VARCHAR(40) NOT NULL,
         fecha DATE NOT NULL,
         avisada_at TIMESTAMPTZ NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      'CREATE INDEX IF NOT EXISTS idx_negocio_fechas_impuesto ON negocio_fechas_impuesto(negocio_id, fecha)',
    ],
  },
  {
    id: '027_negocio_categorias',
    statements: [
      `CREATE TABLE IF NOT EXISTS negocio_categorias (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         negocio_id UUID NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
         clave VARCHAR(20) NOT NULL,
         nombre VARCHAR(30) NOT NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      'CREATE UNIQUE INDEX IF NOT EXISTS ux_negocio_categorias_clave ON negocio_categorias(negocio_id, clave)',
      'CREATE UNIQUE INDEX IF NOT EXISTS ux_negocio_categorias_nombre ON negocio_categorias(negocio_id, lower(nombre))',
    ],
  },
  {
    id: '028_ajustes_saldo',
    statements: [
      `CREATE TABLE IF NOT EXISTS ajustes_saldo (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        saldo_antes NUMERIC(12,2) NOT NULL,
        saldo_despues NUMERIC(12,2) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      'CREATE INDEX IF NOT EXISTS idx_ajustes_saldo_usuario ON ajustes_saldo(usuario_id, created_at DESC)',
    ],
  },
  {
    id: '029_avisos',
    statements: [
      `CREATE TABLE IF NOT EXISTS avisos (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        origen_tipo VARCHAR(20) NOT NULL,
        origen_id UUID NOT NULL,
        dias_antes SMALLINT[] NOT NULL DEFAULT '{1}',
        hora TIME NULL,
        canal VARCHAR(10) NOT NULL DEFAULT 'push' CHECK (canal IN ('push', 'whatsapp', 'both')),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (origen_tipo, origen_id)
      )`,
      `CREATE TABLE IF NOT EXISTS avisos_enviados (
        usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        origen_tipo VARCHAR(20) NOT NULL,
        origen_id UUID NOT NULL,
        fecha_vence DATE NOT NULL,
        dias_antes SMALLINT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (origen_tipo, origen_id, fecha_vence, dias_antes)
      )`,
    ],
  },
  {
    id: '030_compromisos_suscripciones',
    statements: [
      "ALTER TABLE compromisos ADD COLUMN IF NOT EXISTS tipo VARCHAR(12) NOT NULL DEFAULT 'pago_fijo'",
      "ALTER TABLE compromisos ADD COLUMN IF NOT EXISTS frecuencia VARCHAR(8) NOT NULL DEFAULT 'mensual'",
      'ALTER TABLE compromisos ADD COLUMN IF NOT EXISTS mes SMALLINT NULL',
      'ALTER TABLE compromisos DROP CONSTRAINT IF EXISTS compromisos_tipo_check',
      "ALTER TABLE compromisos ADD CONSTRAINT compromisos_tipo_check CHECK (tipo IN ('pago_fijo', 'suscripcion'))",
      // El CHECK de frecuencia de este parche lo rehace el 041: volver a ponerlo aquí en cada arranque
      // fallaría con los compromisos semanales, quincenales, de dos al mes o de una sola vez.
    ],
  },
  {
    id: '031_emociones_kakeibo',
    statements: [
      'ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS emocion VARCHAR(16) NULL',
      'ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS kakeibo VARCHAR(10) NULL',
      'ALTER TABLE transacciones DROP CONSTRAINT IF EXISTS transacciones_emocion_check',
      `ALTER TABLE transacciones ADD CONSTRAINT transacciones_emocion_check
         CHECK (emocion IN ('valio_la_pena', 'normal', 'no_lo_necesitaba', 'me_arrepiento'))`,
      'ALTER TABLE transacciones DROP CONSTRAINT IF EXISTS transacciones_kakeibo_check',
      `ALTER TABLE transacciones ADD CONSTRAINT transacciones_kakeibo_check
         CHECK (kakeibo IN ('necesidad', 'deseo', 'cultura', 'imprevisto'))`,
      'ALTER TABLE transacciones DROP CONSTRAINT IF EXISTS transacciones_reflexion_solo_gasto',
      `ALTER TABLE transacciones ADD CONSTRAINT transacciones_reflexion_solo_gasto
         CHECK (tipo = 'gasto' OR (emocion IS NULL AND kakeibo IS NULL))`,
    ],
  },
  {
    id: '032_whatsapp_control',
    statements: [
      `CREATE TABLE IF NOT EXISTS whatsapp_accesos (
         usuario_id UUID PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
         estado VARCHAR(10) NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aprobado', 'rechazado')),
         solicitado_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         resuelto_at TIMESTAMPTZ NULL
       )`,
      `INSERT INTO whatsapp_accesos (usuario_id, estado, resuelto_at)
       SELECT usuario_id, 'aprobado', now() FROM whatsapp_vinculos WHERE telefono IS NOT NULL
       ON CONFLICT (usuario_id) DO NOTHING`,
      `CREATE TABLE IF NOT EXISTS whatsapp_envios (
         id BIGSERIAL PRIMARY KEY,
         usuario_id UUID NULL REFERENCES usuarios(id) ON DELETE SET NULL,
         telefono_hash VARCHAR(64) NOT NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      'CREATE INDEX IF NOT EXISTS idx_whatsapp_envios_fecha ON whatsapp_envios(created_at)',
      `CREATE INDEX IF NOT EXISTS idx_whatsapp_envios_telefono
         ON whatsapp_envios(telefono_hash, created_at)`,
    ],
  },
  {
    id: '033_whatsapp_bsuid',
    statements: [
      'ALTER TABLE whatsapp_vinculos ADD COLUMN IF NOT EXISTS wa_usuario VARCHAR(100) NULL',
      `CREATE UNIQUE INDEX IF NOT EXISTS ux_whatsapp_vinculos_wa_usuario
         ON whatsapp_vinculos(wa_usuario)`,
    ],
  },
  {
    id: '034_abonos_y_vencimiento',
    statements: [
      'ALTER TABLE cuentas_personales ADD COLUMN IF NOT EXISTS fecha_prestamo DATE NULL',
      'ALTER TABLE cuentas_personales ADD COLUMN IF NOT EXISTS cuotas SMALLINT NULL',
      'ALTER TABLE cuentas_personales ADD COLUMN IF NOT EXISTS frecuencia VARCHAR(10) NULL',
      'ALTER TABLE cuentas_personales ADD COLUMN IF NOT EXISTS primera_cuota DATE NULL',
      // El CHECK de cuotas de este parche lo rehace el 042 (de 2 a 360): volver a ponerlo aquí en cada
      // arranque fallaría con las cuentas de más de 60 cuotas.
      `CREATE TABLE IF NOT EXISTS abonos_cuenta (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         cuenta_id UUID NOT NULL REFERENCES cuentas_personales(id) ON DELETE CASCADE,
         usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
         monto NUMERIC(12,2) NOT NULL CHECK (monto > 0),
         fecha DATE NOT NULL,
         transaccion_id UUID NULL REFERENCES transacciones(id) ON DELETE SET NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      'CREATE INDEX IF NOT EXISTS idx_abonos_cuenta_cuenta ON abonos_cuenta(cuenta_id, fecha)',
      'ALTER TABLE tarjetas ADD COLUMN IF NOT EXISTS vence_mes SMALLINT NULL',
      'ALTER TABLE tarjetas ADD COLUMN IF NOT EXISTS vence_anio SMALLINT NULL',
      `ALTER TABLE tarjetas ADD COLUMN IF NOT EXISTS aviso_vencimiento_enviado SMALLINT[] NOT NULL DEFAULT '{}'`,
      'ALTER TABLE tarjetas DROP CONSTRAINT IF EXISTS tarjetas_vencimiento_check',
      `ALTER TABLE tarjetas ADD CONSTRAINT tarjetas_vencimiento_check CHECK (
         (vence_mes IS NULL AND vence_anio IS NULL)
         OR (vence_mes BETWEEN 1 AND 12 AND vence_anio BETWEEN 2000 AND 2099))`,
    ],
  },
  {
    id: '035_tutorial_visto',
    statements: ['ALTER TABLE perfiles_financieros ADD COLUMN IF NOT EXISTS tutorial_at TIMESTAMPTZ NULL'],
  },
  {
    id: '036_pais_moneda_idioma',
    statements: [
      `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS pais CHAR(2) NOT NULL DEFAULT 'CO'`,
      `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS moneda CHAR(3) NOT NULL DEFAULT 'COP'`,
      `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS idioma VARCHAR(5) NOT NULL DEFAULT 'es'`,
    ],
  },
  {
    id: '037_movimientos_otra_moneda',
    statements: [
      'ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS moneda_original CHAR(3) NULL',
      'ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS monto_original NUMERIC(14,2) NULL',
      'ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS tasa NUMERIC(20,10) NULL',
      'ALTER TABLE transacciones DROP CONSTRAINT IF EXISTS transacciones_moneda_original_check',
      `ALTER TABLE transacciones ADD CONSTRAINT transacciones_moneda_original_check CHECK (
         (moneda_original IS NULL AND monto_original IS NULL AND tasa IS NULL)
         OR (moneda_original IS NOT NULL AND monto_original > 0 AND tasa > 0))`,
      `CREATE TABLE IF NOT EXISTS tasas_cambio (
         fecha DATE NOT NULL,
         base CHAR(3) NOT NULL,
         moneda CHAR(3) NOT NULL,
         tasa NUMERIC(20,10) NOT NULL CHECK (tasa > 0),
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         PRIMARY KEY (fecha, base, moneda)
       )`,
    ],
  },
  {
    id: '038_idempotencia',
    statements: [
      `CREATE TABLE IF NOT EXISTS idempotency_keys (
         usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
         scope VARCHAR(64) NOT NULL,
         clave VARCHAR(128) NOT NULL,
         huella CHAR(64) NOT NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         PRIMARY KEY (usuario_id, scope, clave)
       )`,
    ],
  },
  {
    id: '039_perfil_version',
    statements: ['ALTER TABLE perfiles_financieros ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1'],
  },
  {
    id: '040_push_devices',
    statements: [
      `CREATE TABLE IF NOT EXISTS push_devices (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
         token TEXT UNIQUE NOT NULL,
         plataforma VARCHAR(10) NOT NULL CHECK (plataforma IN ('android', 'ios')),
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
      'CREATE INDEX IF NOT EXISTS idx_push_devices_usuario ON push_devices(usuario_id)',
    ],
  },
  {
    id: '041_compromisos_frecuencias',
    statements: [
      // Solo si hace falta: Postgres no deja cambiar el tipo de una columna que usa una vista (ml.v_compromisos).
      `DO $$ BEGIN
         IF (SELECT character_maximum_length FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'compromisos' AND column_name = 'frecuencia') < 12 THEN
           ALTER TABLE compromisos ALTER COLUMN frecuencia TYPE VARCHAR(12);
         END IF;
       END $$`,
      'ALTER TABLE compromisos ADD COLUMN IF NOT EXISTS fecha_inicio DATE NULL',
      'ALTER TABLE compromisos ADD COLUMN IF NOT EXISTS dia_mes_2 SMALLINT NULL CHECK (dia_mes_2 BETWEEN 1 AND 31)',
      'ALTER TABLE compromisos DROP CONSTRAINT IF EXISTS compromisos_frecuencia_check',
      `ALTER TABLE compromisos ADD CONSTRAINT compromisos_frecuencia_check CHECK (
         (frecuencia = 'mensual' AND mes IS NULL)
         OR (frecuencia = 'anual' AND mes BETWEEN 1 AND 12)
         OR (frecuencia IN ('semanal', 'quincenal', 'unico') AND mes IS NULL AND fecha_inicio IS NOT NULL)
         OR (frecuencia = 'dos_al_mes' AND mes IS NULL AND dia_mes_2 IS NOT NULL AND dia_mes_2 <> dia_mes))`,
    ],
  },
  {
    id: '042_cuotas_hasta_360',
    statements: [
      'ALTER TABLE cuentas_personales DROP CONSTRAINT IF EXISTS cuentas_personales_cuotas_check',
      `ALTER TABLE cuentas_personales ADD CONSTRAINT cuentas_personales_cuotas_check CHECK (
         (cuotas IS NULL AND frecuencia IS NULL AND primera_cuota IS NULL)
         OR (cuotas BETWEEN 2 AND 360 AND frecuencia IN ('semanal', 'quincenal', 'mensual') AND primera_cuota IS NOT NULL))`,
    ],
  },
  {
    id: '043_integridad_financiera',
    statements: [
      'ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS registrado_at TIMESTAMPTZ NULL',
      'ALTER TABLE vacas ADD COLUMN IF NOT EXISTS moneda CHAR(3) NULL',
      `UPDATE vacas v SET moneda = u.moneda
       FROM usuarios u
       WHERE v.moneda IS NULL
         AND u.id = COALESCE(v.creador_id, (SELECT m.usuario_id FROM vaca_miembros m WHERE m.vaca_id = v.id
                                            ORDER BY (m.rol = 'admin') DESC, m.created_at LIMIT 1))`,
      'ALTER TABLE negocios ADD COLUMN IF NOT EXISTS moneda CHAR(3) NULL',
      `UPDATE negocios n SET moneda = u.moneda
       FROM usuarios u
       WHERE n.moneda IS NULL
         AND u.id = COALESCE(n.creador_id, (SELECT s.usuario_id FROM negocio_socios s WHERE s.negocio_id = n.id
                                            ORDER BY (s.rol = 'dueno') DESC, s.created_at LIMIT 1))`,
      'ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS resultado_id UUID NULL',
      'CREATE INDEX IF NOT EXISTS idx_vaca_aportes_transaccion ON vaca_aportes(transaccion_id) WHERE transaccion_id IS NOT NULL',
      'CREATE INDEX IF NOT EXISTS idx_abonos_cuenta_transaccion ON abonos_cuenta(transaccion_id) WHERE transaccion_id IS NOT NULL',
      'CREATE INDEX IF NOT EXISTS idx_cuentas_personales_transaccion ON cuentas_personales(transaccion_id) WHERE transaccion_id IS NOT NULL',
      'CREATE INDEX IF NOT EXISTS idx_negocio_movimientos_transaccion ON negocio_movimientos(transaccion_id) WHERE transaccion_id IS NOT NULL',
      'CREATE INDEX IF NOT EXISTS idx_ajustes_tarjeta_transaccion ON ajustes_tarjeta(transaccion_id) WHERE transaccion_id IS NOT NULL',
      'CREATE INDEX IF NOT EXISTS idx_pagos_por_confirmar_transaccion ON pagos_por_confirmar(transaccion_id) WHERE transaccion_id IS NOT NULL',
    ],
  },
  {
    id: '044_bienvenida_respuestas',
    statements: [
      `ALTER TABLE perfiles_financieros ADD COLUMN IF NOT EXISTS deudas_declaradas TEXT[] NULL
         CHECK (deudas_declaradas <@ ARRAY['ninguna', 'tarjeta', 'cuotas', 'prestamo_banco', 'prestamo_informal']
           AND cardinality(deudas_declaradas) BETWEEN 1 AND 4
           AND (cardinality(deudas_declaradas) = 1 OR NOT 'ninguna' = ANY(deudas_declaradas)))`,
      `ALTER TABLE perfiles_financieros ADD COLUMN IF NOT EXISTS que_mejorar VARCHAR(10) NULL
         CHECK (que_mejorar IN ('gastos', 'ahorro', 'deudas', 'aprender'))`,
      `ALTER TABLE perfiles_financieros ADD COLUMN IF NOT EXISTS te_alcanza VARCHAR(10) NULL
         CHECK (te_alcanza IN ('si', 'a_veces', 'casi_nunca'))`,
      `ALTER TABLE perfiles_financieros ADD COLUMN IF NOT EXISTS perfil_inicial VARCHAR(13) NULL
         CHECK (perfil_inicial IN ('estable', 'por_organizar', 'prioritario'))`,
      'ALTER TABLE perfiles_financieros ADD COLUMN IF NOT EXISTS perfil_reglas_version VARCHAR(20) NULL',
    ],
  },
  {
    id: '045_objetivo_llegar',
    statements: [
      `ALTER TABLE perfiles_financieros
         DROP CONSTRAINT IF EXISTS perfiles_financieros_que_mejorar_check,
         ADD CONSTRAINT perfiles_financieros_que_mejorar_check
           CHECK (que_mejorar IN ('gastos', 'ahorro', 'deudas', 'aprender', 'llegar'))`,
    ],
  },
  {
    id: '046_permiso_datos',
    statements: [
      `CREATE TABLE IF NOT EXISTS textos_autorizacion (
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
       )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS textos_autorizacion_un_vigente
         ON textos_autorizacion (tipo, idioma) WHERE vigente`,
      `CREATE TABLE IF NOT EXISTS autorizaciones_datos (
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
       )`,
      `CREATE INDEX IF NOT EXISTS autorizaciones_datos_vigente
         ON autorizaciones_datos (usuario_id, tipo, id DESC)`,
      `CREATE OR REPLACE FUNCTION autorizaciones_datos_sin_update() RETURNS trigger AS $$
       BEGIN
         RAISE EXCEPTION 'autorizaciones_datos no se edita: agrega una fila nueva';
       END $$ LANGUAGE plpgsql`,
      `CREATE OR REPLACE TRIGGER autorizaciones_datos_sin_update
         BEFORE UPDATE ON autorizaciones_datos FOR EACH ROW EXECUTE FUNCTION autorizaciones_datos_sin_update()`,
    ],
  },
  {
    id: '047_deudas_tasa_cuota_capital',
    statements: [
      `ALTER TABLE cuentas_personales
         ADD COLUMN IF NOT EXISTS tasa_tipo VARCHAR(8) NULL,
         ADD COLUMN IF NOT EXISTS tasa_valor NUMERIC(9,6) NULL,
         ADD COLUMN IF NOT EXISTS cuota_minima NUMERIC(12,2) NULL,
         ADD COLUMN IF NOT EXISTS cuota_minima_frecuencia VARCHAR(10) NULL,
         ADD COLUMN IF NOT EXISTS saldo_capital NUMERIC(12,2) NULL,
         ADD COLUMN IF NOT EXISTS saldo_capital_actualizado TIMESTAMPTZ NULL`,
      `ALTER TABLE cuentas_personales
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
           (saldo_capital IS NULL) = (saldo_capital_actualizado IS NULL) AND saldo_capital > 0)`,
    ],
  },
  {
    id: '048_whatsapp_tipo_estado',
    statements: [
      `ALTER TABLE whatsapp_mensajes
         ADD COLUMN IF NOT EXISTS tipo VARCHAR(5) NULL CHECK (tipo IN ('texto', 'voz', 'otro')),
         ADD COLUMN IF NOT EXISTS estado VARCHAR(10) NULL
           CHECK (estado IN ('pendiente', 'atendido', 'falla', 'aviso_tope', 'ignorado'))`,
    ],
  },
  {
    id: '049_apartar_primero',
    statements: [
      `ALTER TABLE perfiles_financieros
         ADD COLUMN IF NOT EXISTS apartar_activo BOOLEAN NOT NULL DEFAULT false,
         ADD COLUMN IF NOT EXISTS apartar_modo VARCHAR(10) NULL,
         ADD COLUMN IF NOT EXISTS apartar_valor NUMERIC(12,2) NULL,
         ADD COLUMN IF NOT EXISTS apartar_meta_id UUID NULL REFERENCES vacas(id) ON DELETE SET NULL,
         ADD COLUMN IF NOT EXISTS apartar_desde DATE NULL`,
      `ALTER TABLE perfiles_financieros
         DROP CONSTRAINT IF EXISTS perfiles_financieros_apartar_check,
         ADD CONSTRAINT perfiles_financieros_apartar_check CHECK (
           num_nulls(apartar_modo, apartar_valor, apartar_desde) IN (0, 3)
           AND (apartar_modo IS NOT NULL OR NOT apartar_activo)
           AND apartar_modo IN ('porcentaje', 'fijo') AND apartar_valor > 0
           AND (apartar_modo = 'fijo' OR (apartar_valor <= 100 AND apartar_valor = trunc(apartar_valor))))`,
    ],
  },
  {
    id: '050_eventos_lecciones',
    statements: [
      `CREATE TABLE IF NOT EXISTS eventos_lecciones (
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
       )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS ux_eventos_lecciones_usuario_local
         ON eventos_lecciones(usuario_id, local_id)`,
      `CREATE INDEX IF NOT EXISTS idx_eventos_lecciones_usuario_fecha
         ON eventos_lecciones(usuario_id, ocurrido_at DESC)`,
    ],
  },
  {
    id: '051_whatsapp_fotos',
    statements: [
      `ALTER TABLE whatsapp_mensajes
         DROP CONSTRAINT IF EXISTS whatsapp_mensajes_tipo_check,
         ADD CONSTRAINT whatsapp_mensajes_tipo_check CHECK (tipo IN ('texto', 'voz', 'foto', 'otro'))`,
    ],
  },
  {
    id: '052_pagos_por_confirmar_tipo',
    statements: [
      `ALTER TABLE pagos_por_confirmar
         ADD COLUMN IF NOT EXISTS tipo VARCHAR(7) NOT NULL DEFAULT 'gasto'
           CHECK (tipo IN ('gasto', 'ingreso')),
         ADD COLUMN IF NOT EXISTS duda VARCHAR(12) NULL
           CHECK (duda IN ('propia', 'quiza_propia', 'en_que'))`,
    ],
  },
];

/**
 * Row Level Security en todas las tablas de `public` (ver db/patches/999_rls.sql): la API REST de
 * Supabase no expone nada y el backend, dueño de las tablas, no se ve afectado. No va en
 * MIGRATIONS sino que `runMigrations` lo corre siempre al final: así cubre también las tablas de
 * cualquier parche que se agregue después, sin depender del orden de la lista.
 */
export const RLS_STATEMENT = `DO $$
DECLARE
  t record;
  superusuario boolean;
BEGIN
  SELECT rolsuper INTO superusuario FROM pg_roles WHERE rolname = current_user;
  FOR t IN
    SELECT c.relname, pg_get_userbyid(c.relowner) AS dueno
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
  LOOP
    IF superusuario OR t.dueno = current_user THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
    ELSE
      RAISE WARNING 'RLS: no se activó en % (su dueño es %, no %)', t.relname, t.dueno, current_user;
    END IF;
  END LOOP;
END $$;`;

/**
 * Aplica los parches pendientes antes de atender peticiones y, al final, RLS en todas las tablas.
 * Si la base todavía no tiene el esquema (p. ej. una base vacía en CI) no hace nada: eso lo crea
 * `db/init/`.
 * @param {import('pg').Pool} [db]
 * @returns {Promise<string[]>} Ids de los parches revisados, o `[]` si no hay esquema.
 */
export async function runMigrations(db = pool) {
  const { rows } = await db.query("SELECT to_regclass('public.usuarios') AS tabla");
  if (!rows[0].tabla) return [];
  for (const { statements } of MIGRATIONS) {
    for (const sql of statements) await db.query(sql);
  }
  await db.query(RLS_STATEMENT);
  return MIGRATIONS.map((m) => m.id);
}
