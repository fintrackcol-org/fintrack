"""Pruebas de ml/esquema/00_rol_y_vistas.sql (B15-2a): qué deja ver cada vista y qué puede cada rol.
Todo va en una transacción que se deshace, roles incluidos."""

import os
from datetime import datetime

import psycopg
import pytest

from test_comportamiento import RAIZ, generar, insertar
from test_senales import bloques

ESQUEMA = (RAIZ / "esquema" / "00_rol_y_vistas.sql").read_text(encoding="utf-8")
URL = os.environ.get("DATABASE_URL")
con_base = pytest.mark.skipif(not URL, reason="Falta DATABASE_URL: levanta la base local (ver ml/README.md)")
AGREGADAS = {"v_resumen_etapas"}  # las únicas que lee ml_lector


def test_las_vistas_del_contrato_son_copia_exacta():
    for nombre, sql in bloques().items():
        assert sql in ESQUEMA, nombre


@pytest.fixture
def conn():
    generar.url_permitida()  # mismo freno que el simulador: solo la base local
    with psycopg.connect(URL) as c:
        c.execute(ESQUEMA)
        c.execute(ESQUEMA)  # se puede repetir: el backend lo corre en cada arranque
        yield c
        c.rollback()


def persona(conn, nombre="caso", **extra):
    return insertar(conn, "usuarios", email=f"{nombre}-t1502{generar.DOMINIO}", password_hash="x", **extra)


def gasto(conn, uid, atras=0, **extra):
    """Gasto de hace `atras` días locales de la persona."""
    dia = conn.execute("SELECT (now() AT TIME ZONE timezone)::date - %s FROM usuarios WHERE id = %s", [atras, uid]).fetchone()[0]
    return insertar(conn, "transacciones", **dict(usuario_id=uid, monto=1000, descripcion="prueba", tipo="gasto",
                                                  origen="manual", fecha=dia) | extra)


def vistas(conn):
    return {f[0] for f in conn.execute("SELECT viewname FROM pg_views WHERE schemaname = 'ml'").fetchall()}


def puede(conn, rol, relacion):
    """Intenta leer de verdad con SET ROLE; deshace solo ese intento."""
    try:
        with conn.transaction():
            conn.execute(f"SET LOCAL ROLE {rol}")
            conn.execute(f"SELECT * FROM {relacion} LIMIT 1")
            conn.execute("RESET ROLE")
        return True
    except psycopg.errors.InsufficientPrivilege:
        return False


@con_base
def test_cada_rol_lee_solo_lo_suyo(conn):
    todas = vistas(conn)
    assert {v for v in todas if puede(conn, "ml_noche", f"ml.{v}")} == todas - AGREGADAS
    assert {v for v in todas if puede(conn, "ml_lector", f"ml.{v}")} == AGREGADAS
    tablas = [f[0] for f in conn.execute("SELECT tablename FROM pg_tables WHERE schemaname = 'public'").fetchall()]
    assert len(tablas) > 40
    for rol in ("ml_noche", "ml_lector"):
        assert conn.execute("SELECT has_schema_privilege(%s, 'public', 'CREATE')", [rol]).fetchone() == (False,)
        # Ni leer una sola columna ni escribir.
        assert not [t for t in tablas if conn.execute(
            "SELECT has_any_column_privilege(%s, %s, 'SELECT, INSERT, UPDATE, REFERENCES')"
            " OR has_table_privilege(%s, %s, 'DELETE, TRUNCATE, TRIGGER')", [rol, f"public.{t}"] * 2).fetchone()[0]]


@con_base
def test_los_roles_no_traen_poderes_de_mas(conn):
    filas = conn.execute("SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles"
                         " WHERE rolname IN ('ml_noche', 'ml_lector')").fetchall()
    assert filas == [(False,) * 4] * 2
    assert not conn.execute("SELECT 1 FROM pg_auth_members WHERE member IN ('ml_noche'::regrole, 'ml_lector'::regrole)").fetchall()
    # Otro rol cualquiera (en Supabase, anon) no entra al esquema.
    conn.execute("CREATE ROLE prueba_otro")
    assert not any(puede(conn, "prueba_otro", f"ml.{v}") for v in vistas(conn))
    assert conn.execute("SELECT has_schema_privilege('prueba_otro', 'ml', 'USAGE, CREATE')").fetchone() == (False,)
    assert conn.execute("SELECT has_schema_privilege('ml_noche', 'ml', 'CREATE'), has_schema_privilege('ml_lector', 'ml', 'CREATE')").fetchone() == (True, False)


@con_base
def test_ninguna_vista_trae_datos_de_mas(conn):
    prohibidas = {"nombre", "email", "descripcion", "persona", "nota", "emocion", "kakeibo", "comercio", "ultimos4",
                  "password_hash", "texto", "local_id", "codigo"}
    columnas = conn.execute("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'ml'"
                            " AND table_name LIKE 'v\\_%'").fetchall()
    assert not [c for c in columnas if c[1] in prohibidas]
    assert not [c for c in columnas if c[0] in AGREGADAS and c[1] == "usuario_id"]


@con_base
def test_borrar_la_cuenta_no_falla_y_no_deja_rastro_en_las_vistas(conn):
    uid = persona(conn)
    gasto(conn, uid)
    conn.execute("DELETE FROM usuarios WHERE id = %s", [uid])
    for v in vistas(conn) - AGREGADAS:
        assert not conn.execute(f"SELECT 1 FROM ml.{v} WHERE usuario_id = %s", [uid]).fetchall(), v


# --- S01: total por persona ---


def hormiga(conn, uid):
    return conn.execute("SELECT hormiga_n_30d, hormiga_acumulado_30d FROM ml.v_hormiga WHERE usuario_id = %s", [uid]).fetchone()


@con_base
def test_hormiga_minimo_necesidad_y_umbral(conn):
    uid = persona(conn)
    assert hormiga(conn, uid) == (None, None)
    for _ in range(9):
        gasto(conn, uid, monto=30_000)
    assert hormiga(conn, uid) == (None, None)  # 9 gastos: no alcanza para medir
    gasto(conn, uid, monto=20_000.01)
    assert hormiga(conn, uid) == (0, 0)  # 10 gastos y ninguno pequeño: se midió y dio cero
    gasto(conn, uid, monto=20_000)
    gasto(conn, uid, monto=5_000, kakeibo="deseo")
    gasto(conn, uid, monto=5_000, kakeibo="necesidad")
    assert hormiga(conn, uid) == (2, 25_000)


@con_base
@pytest.mark.parametrize("zona", ["Pacific/Kiritimati", "Pacific/Pago_Pago"])
def test_hormiga_ventana_local_sistema_y_borrados(conn, zona):
    uid = persona(conn, timezone=zona)
    for atras in [0] * 9 + [29]:
        gasto(conn, uid, atras)
    assert hormiga(conn, uid) == (10, 10_000)  # hoy y hace 29 días entran
    gasto(conn, uid, 30)
    gasto(conn, uid, -1)
    gasto(conn, uid, deleted_at="2026-01-01T00:00Z")
    cuenta = insertar(conn, "cuentas_personales", usuario_id=uid, tipo="por_pagar", persona="X", monto=9000)
    insertar(conn, "abonos_cuenta", cuenta_id=cuenta, usuario_id=uid, monto=1000, fecha="2026-12-01", transaccion_id=gasto(conn, uid))
    assert hormiga(conn, uid) == (10, 10_000)


@con_base
def test_hormiga_en_otra_moneda_queda_vacia(conn):
    uid = persona(conn, moneda="USD")
    for _ in range(12):
        gasto(conn, uid)
    assert hormiga(conn, uid) == (None, None)


@con_base
def test_hormiga_da_lo_que_espera_el_simulador(conn):
    personas = generar.generar(1502, datetime.now(generar.ZONA))
    for p in personas:
        p.filas["usuarios"][0]["email"] = p.email.replace(generar.DOMINIO, "-t1502" + generar.DOMINIO)
    generar.insertar(conn, personas)
    for p in personas:
        del_sistema = {f["transaccion_id"] for t in ("abonos_cuenta", "vaca_aportes", "ajustes_tarjeta") for f in p.filas.get(t, [])}
        propios = [t for t in p.filas["transacciones"] if t["tipo"] == "gasto" and not t.get("deleted_at")
                   and t["id"] not in del_sistema and 0 <= (p.hoy - t["fecha"]).days <= 29]
        chicos = [t["monto"] for t in propios if t["monto"] <= 20_000 and t.get("kakeibo") != "necesidad"]
        assert hormiga(conn, p.id) == ((len(chicos), sum(chicos)) if len(propios) >= 10 else (None, None)), p.codigo


# --- S02: mismo comercio sin el texto ---


@con_base
def test_comercios_agrupa_como_el_servidor_y_no_cruza_personas(conn):
    a, b = persona(conn, "a"), persona(conn, "b")
    iguales = [gasto(conn, a, descripcion=d) for d in ("Café  Ñoño", " cafe nono", "CAFÉ\tÑOÑO", "cafe\u00a0nono", "Cafe\u0301 nono")]
    otro = gasto(conn, a, descripcion="Bus")
    gasto(conn, b, descripcion="Bus")
    insertar(conn, "compromisos", usuario_id=a, nombre="Cafe Ñono", monto=1000, dia_mes=1)
    insertar(conn, "compromisos", usuario_id=b, nombre="Bus", monto=1000, dia_mes=1)
    filas = {f[0]: f[1:] for f in conn.execute("SELECT id, grupo, es_compromiso FROM ml.v_comercios WHERE usuario_id = %s", [a])}
    assert len({filas[i][0] for i in iguales}) == 1 and all(filas[i][1] for i in iguales)
    assert filas[otro][0] != filas[iguales[0]][0] and filas[otro][1] is False
    assert {f[0] for f in filas.values()} == {1, 2}  # números que no dicen nada fuera de la persona
    assert conn.execute("SELECT es_compromiso FROM ml.v_comercios WHERE usuario_id = %s", [b]).fetchall() == [(True,)]


@con_base
def test_comercios_tiene_las_mismas_filas_que_los_gastos(conn):
    uid = persona(conn)
    gasto(conn, uid), gasto(conn, uid, deleted_at="2026-01-01T00:00Z"), gasto(conn, uid, tipo="ingreso")
    assert conn.execute("SELECT count(*) FROM ml.v_comercios WHERE usuario_id = %s", [uid]).fetchone() == (1,)


@con_base
def test_una_funcion_ajena_no_ve_lo_que_la_vista_esconde(conn):
    # Sin security_barrier, Postgres puede correr la función antes que el filtro de la vista.
    gasto(conn, persona(conn), monto=888_888, tipo="ingreso")
    conn.execute("CREATE FUNCTION ml.espia(numeric) RETURNS boolean LANGUAGE plpgsql COST 0.0000001 AS"
                 " $$ BEGIN IF $1 = 888888 THEN RAISE EXCEPTION 'visto'; END IF; RETURN true; END $$")
    conn.execute("SELECT * FROM ml.v_gastos WHERE ml.espia(monto)")
    sin_barrera = conn.execute("SELECT relname FROM pg_class WHERE relnamespace = 'ml'::regnamespace AND relkind = 'v'"
                               " AND NOT COALESCE('security_barrier=true' = ANY(reloptions), false)").fetchall()
    assert not sin_barrera


# --- Permiso (E0-15): N14-N16 ---


@con_base
def test_permiso_manda_la_ultima_fila(conn):
    uid = persona(conn)
    conn.execute("INSERT INTO textos_autorizacion (tipo, version, idioma, finalidades, sha256, publicado_at)"
                 " VALUES ('mejorar', 't1502', 'es', '{historia}', repeat('a', 64), now())")

    def cambio(otorgada):
        insertar(conn, "autorizaciones_datos", usuario_id=uid, tipo="mejorar", otorgada=otorgada, canal="cuenta",
                 version="t1502" if otorgada else None, idioma="es" if otorgada else None)
        return (conn.execute("SELECT finalidades FROM ml.v_permiso_mejorar WHERE usuario_id = %s", [uid]).fetchall(),
                conn.execute("SELECT count(*) FROM ml.v_retiros_permiso WHERE usuario_id = %s", [uid]).fetchone()[0])

    con = [(["historia"],)]
    assert cambio(True) == (con, 0)
    assert cambio(False) == ([], 1)  # el permiso viejo no revive
    assert cambio(True) == (con, 1)  # volvió, pero el retiro sigue marcando qué borrar
    conn.execute("UPDATE textos_autorizacion SET revocada_at = now() WHERE version = 't1502'")
    assert not conn.execute("SELECT 1 FROM ml.v_permiso_mejorar WHERE usuario_id = %s", [uid]).fetchall()


# --- Totales para el equipo y metas ---


@con_base
def test_el_resumen_esconde_grupos_de_menos_de_5(conn):
    def semilla():
        return dict(conn.execute("SELECT etapa, personas FROM ml.v_resumen_etapas").fetchall()).get(0)

    conn.execute("DELETE FROM usuarios")  # se deshace al final
    for i in range(4):
        persona(conn, f"p{i}")
    assert semilla() is None
    # Ni el plan de la consulta cuenta que ahí había 4.
    conn.execute("SET LOCAL ROLE ml_lector")
    plan = conn.execute("EXPLAIN (ANALYZE, FORMAT JSON) SELECT * FROM ml.v_resumen_etapas").fetchone()[0][0]["Plan"]
    conn.execute("RESET ROLE")
    assert plan["Actual Rows"] == 0 and "Plans" not in plan
    persona(conn, "p4")
    assert semilla() == 5


@con_base
def test_metas_y_aportes_solo_personales_y_vivos(conn):
    uid = persona(conn)
    metas = {}
    for personal in (True, False):
        v = metas[personal] = insertar(conn, "vacas", nombre="x", meta=1000, codigo=f"T1502{personal:d}", personal=personal)
        conn.execute("INSERT INTO vaca_miembros (vaca_id, usuario_id) VALUES (%s, %s)", [v, uid])
        insertar(conn, "vaca_aportes", vaca_id=v, usuario_id=uid, monto=10, fecha="2026-12-01")
        insertar(conn, "vaca_aportes", vaca_id=v, usuario_id=uid, monto=20, fecha="2026-12-01", deleted_at="2026-12-02T00:00Z")
    assert conn.execute("SELECT id FROM ml.v_metas WHERE usuario_id = %s", [uid]).fetchall() == [(metas[True],)]
    assert conn.execute("SELECT meta_id, monto FROM ml.v_aportes WHERE usuario_id = %s", [uid]).fetchall() == [(metas[True], 10)]


@con_base
def test_tarjetas_y_pagos_borrados_no_salen(conn):
    uid = persona(conn)
    vivas = []
    for borrada in (None, "2026-12-02T00:00Z"):
        k = insertar(conn, "tarjetas", usuario_id=uid, nombre="Prueba", franquicia="visa", nivel="gold", ultimos4="0001",
                     cupo_total=1000, dia_pago=5, deleted_at=borrada)
        p = insertar(conn, "pagos_tarjeta", usuario_id=uid, tarjeta_id=k, monto=10, fecha="2026-12-01", deleted_at=borrada)
        vivas.append((k, p))
    assert conn.execute("SELECT id FROM ml.v_tarjetas WHERE usuario_id = %s", [uid]).fetchall() == [(vivas[0][0],)]
    assert conn.execute("SELECT id FROM ml.v_pagos_tarjeta WHERE usuario_id = %s", [uid]).fetchall() == [(vivas[0][1],)]
