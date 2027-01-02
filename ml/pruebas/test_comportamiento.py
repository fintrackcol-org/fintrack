"""Pruebas de ml/sql/11_comportamiento.sql (B15-4 y B15-5) contra la base local (docker compose up -d db).
Casi todas van en una transacción que se deshace, con un reloj fijo para probar fin de mes y zonas horarias.
Las del final (B15-5) corren ml/run.py de verdad, en una base temporal que se borra."""

import os
import subprocess
import sys
import uuid
from datetime import datetime, timedelta
from pathlib import Path

import psycopg
import psycopg.conninfo
import pytest

RAIZ = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RAIZ / "simulador"))
import generar  # noqa: E402

SQL = (RAIZ / "sql" / "11_comportamiento.sql").read_text(encoding="utf-8")
VISTAS = (RAIZ / "esquema" / "00_rol_y_vistas.sql").read_text(encoding="utf-8")
URL = os.environ.get("DATABASE_URL")
pytestmark = pytest.mark.skipif(not URL, reason="Falta DATABASE_URL: levanta la base local (ver ml/README.md)")
SEMILLA = 1504
SUFIJO = "-t1504"  # en el correo: no choca con los simulados del repo (semilla 42) si ya están en la base
AHORA = "2026-12-18T09:00-05:00"


@pytest.fixture
def conn():
    generar.url_permitida()  # mismo freno que el simulador: solo la base local
    with psycopg.connect(URL) as c:
        c.execute(VISTAS)  # crea ml y ml.v_gastos, que 11_comportamiento.sql lee desde B15-4b
        c.execute("CREATE SCHEMA prueba_b154")
        yield c
        c.rollback()


def correr(conn, ahora=AHORA):
    """Corre el archivo como si fuera `ahora` y devuelve {usuario: (sin anotar, hasta ingreso, parcial)}."""
    conn.execute("CREATE OR REPLACE FUNCTION prueba_b154.now() RETURNS timestamptz LANGUAGE sql STABLE"
                 f" AS $$ SELECT '{ahora}'::timestamptz $$")
    conn.execute("SET LOCAL search_path = prueba_b154, pg_catalog, public")
    conn.execute(SQL)
    conn.execute("SET LOCAL search_path = public")
    return {f[0]: f[1:] for f in conn.execute("SELECT usuario_id, dias_sin_anotar, dias_hasta_ingreso,"
                                              " pago_parcial_tarjeta FROM ml.comportamiento").fetchall()}


def insertar(conn, tabla, **fila):
    marcas = ", ".join(["%s"] * len(fila))
    return conn.execute(f"INSERT INTO {tabla} ({', '.join(fila)}) VALUES ({marcas}) RETURNING *",
                        list(fila.values())).fetchone()[0]


def persona(conn, zona="America/Bogota", nombre="caso"):
    return insertar(conn, "usuarios", email=f"{nombre}-{zona.replace('/', '-')}{SUFIJO}{generar.DOMINIO}",
                    password_hash="x", timezone=zona)


def gasto(conn, uid, dia, **extra):
    fila = dict(monto=1000, descripcion="prueba", tipo="gasto", origen="manual", fecha=dia,
                created_at=f"{dia}T12:00-05:00") | extra
    return insertar(conn, "transacciones", usuario_id=uid, **fila)


def tarjeta(conn, uid, limite, total=100_000, corte=None, creada="2026-01-01", pagos=(), ultimos4="0001", **extra):
    k = insertar(conn, "tarjetas", usuario_id=uid, nombre="Prueba", franquicia="visa", nivel="gold", ultimos4=ultimos4,
                 cupo_total=1_000_000, dia_pago=5, dia_corte=corte, total_extracto=total, fecha_limite_extracto=limite,
                 created_at=f"{creada}T12:00-05:00", **extra)
    for fecha, monto in pagos:
        insertar(conn, "pagos_tarjeta", usuario_id=uid, tarjeta_id=k, monto=monto, fecha=fecha)
    return k


def test_simulados_una_fila_por_persona_y_repetir_no_duplica(conn):
    ahora = datetime.fromisoformat(AHORA)
    personas = generar.generar(SEMILLA, ahora)
    for p in personas:
        p.filas["usuarios"][0]["email"] = p.email.replace(generar.DOMINIO, SUFIJO + generar.DOMINIO)
    generar.insertar(conn, personas)

    ficha = correr(conn)

    assert len(ficha) == conn.execute("SELECT count(*) FROM usuarios").fetchone()[0]
    assert correr(conn) == ficha
    for p in personas:
        sistema = {f["transaccion_id"] for t in ("abonos_cuenta", "vaca_aportes", "ajustes_tarjeta") for f in p.filas.get(t, [])}
        ultimo = max(t["fecha"] for t in p.filas["transacciones"]
                     if t["tipo"] == "gasto" and not t.get("deleted_at") and t["id"] not in sistema)
        dias = p.filas["perfiles_financieros"][0].get("dias_pago")  # 15 y 30, o solo 30
        ingreso = (12 if dias else None)  # del 18 al 30 de diciembre
        # Los simulados no tienen extracto de tarjeta: esa columna queda vacía, no en «no».
        assert ficha[p.id] == ((p.hoy - ultimo).days, ingreso, None), p.codigo


def test_sin_datos_todo_queda_vacio(conn):
    uid = persona(conn)
    insertar(conn, "perfiles_financieros", usuario_id=uid, tipo_ingreso="sin_fecha")
    insertar(conn, "transacciones", usuario_id=uid, monto=1000, descripcion="x", tipo="ingreso", origen="manual", fecha="2026-12-18")

    assert correr(conn)[uid] == (None, None, None)


def test_dias_sin_anotar_solo_mira_gastos_propios_vivos(conn):
    uid = persona(conn)
    gasto(conn, uid, "2026-12-08")
    gasto(conn, uid, "2026-12-17", deleted_at="2026-12-17T13:00-05:00")
    # Los cuatro gastos que crea la app no son una anotación de la persona.
    cuenta = insertar(conn, "cuentas_personales", usuario_id=uid, tipo="por_pagar", persona="X", monto=9000,
                      transaccion_id=gasto(conn, uid, "2026-12-16"))
    insertar(conn, "abonos_cuenta", cuenta_id=cuenta, usuario_id=uid, monto=1000, fecha="2026-12-16",
             transaccion_id=gasto(conn, uid, "2026-12-16"))
    vaca = insertar(conn, "vacas", nombre="Meta", meta=9000, reparto="igual", codigo="T1504X", creador_id=uid)
    insertar(conn, "vaca_aportes", vaca_id=vaca, usuario_id=uid, monto=1000, fecha="2026-12-16",
             transaccion_id=gasto(conn, uid, "2026-12-16"))
    insertar(conn, "ajustes_tarjeta", usuario_id=uid, tarjeta_id=tarjeta(conn, uid, None, None), diferencia=1000,
             transaccion_id=gasto(conn, uid, "2026-12-16"))
    assert correr(conn)[uid][0] == 10

    # Cuenta cuándo lo anotó, no la fecha del gasto; y si el celular va adelantado, la hora del servidor.
    gasto(conn, uid, "2026-10-01", created_at="2026-12-15T12:00-05:00", registrado_at="2026-12-14T12:00-05:00")
    assert correr(conn)[uid][0] == 4
    gasto(conn, uid, "2026-12-15", registrado_at="2027-05-01T12:00-05:00")
    assert correr(conn)[uid][0] == 3
    gasto(conn, uid, "2026-12-18", created_at="2026-12-18T08:00-05:00")
    assert correr(conn)[uid][0] == 0


@pytest.mark.parametrize("hoy, dias, esperado", [
    ("2026-12-14", [15, 30], 1),
    ("2026-12-15", [15, 30], 15),  # hoy es día de pago: cuenta el siguiente
    ("2026-12-30", [15, 30], 16),
    ("2027-02-10", [31], 18),  # el 31 cae el 28 de febrero
    ("2027-02-28", [31], 31),  # y si es hoy, el 31 de marzo
    ("2028-02-28", [30], 1),  # bisiesto
    ("2027-01-31", [30, 31], 28),
])
def test_dias_hasta_ingreso(conn, hoy, dias, esperado):
    uid = persona(conn)
    insertar(conn, "perfiles_financieros", usuario_id=uid, tipo_ingreso="fecha_fija", dias_pago=dias)

    assert correr(conn, f"{hoy}T09:00-05:00")[uid][1] == esperado


@pytest.mark.parametrize("hoy, limite, corte, pagos, esperado", [
    ("2026-12-18", "2026-12-20", None, [], False),  # vigente sin abonos: se midió y no es parcial
    ("2026-12-18", "2026-12-20", None, [("2026-12-10", 40_000)], True),
    ("2026-12-18", "2026-12-20", None, [("2026-12-10", 40_000), ("2026-12-11", 60_000)], False),  # lo completó
    ("2026-12-18", "2026-12-20", None, [("2026-11-20", 40_000)], False),  # abono del ciclo anterior
    ("2026-12-18", "2026-12-20", 10, [("2026-12-10", 40_000)], False),  # el día del corte aún no cuenta
    ("2026-12-18", "2026-12-20", 10, [("2026-12-11", 40_000)], True),
    ("2026-12-18", "2026-12-20", 25, [("2026-11-25", 40_000)], False),  # el corte fue el mes anterior
    ("2026-12-18", "2026-12-20", None, [("2026-12-19", 40_000)], False),  # un pago con fecha de mañana aún no cuenta
    ("2027-01-20", "2026-12-20", None, [("2026-12-10", 40_000)], True),  # atrasado, último día vigente
    ("2027-01-21", "2026-12-20", None, [("2026-12-10", 40_000)], None),  # ya pasó un mes: sin extracto vigente
    ("2026-12-21", "2026-12-20", None, [("2026-12-10", 100_000)], None),  # pagado y ya llegó su fecha
    ("2026-09-15", "2026-09-30", None, [("2026-08-31", 40_000)], False),  # de fin de mes a fin de mes
    ("2026-12-18", None, None, [("2026-12-10", 40_000)], None),
])
def test_pago_parcial_de_tarjeta(conn, hoy, limite, corte, pagos, esperado):
    uid = persona(conn)
    tarjeta(conn, uid, limite, corte=corte, pagos=pagos)

    assert correr(conn, f"{hoy}T09:00-05:00")[uid][2] is esperado


def test_pago_parcial_ignora_lo_borrado_y_basta_una_tarjeta(conn):
    uid = persona(conn)
    parcial = dict(limite="2026-12-20", pagos=[("2026-12-10", 40_000)])
    tarjeta(conn, uid, **parcial, deleted_at=AHORA)
    tarjeta(conn, uid, **parcial, creada="2026-12-21", ultimos4="0002")  # extracto de antes de crearla: no es fiable
    assert correr(conn)[uid][2] is None

    k = tarjeta(conn, uid, "2026-12-20", ultimos4="0003")
    insertar(conn, "pagos_tarjeta", usuario_id=uid, tarjeta_id=k, monto=40_000, fecha="2026-12-10", deleted_at=AHORA)
    assert correr(conn)[uid][2] is False
    tarjeta(conn, uid, **parcial, ultimos4="0004")
    assert correr(conn)[uid][2] is True


def test_usa_el_dia_local_de_cada_persona(conn):
    # A las 06:00 UTC del 18 en Kiritimati (+14) sigue siendo 18 y en Pago Pago (−11) todavía es 17.
    ficha = {}
    for zona in ("Pacific/Kiritimati", "Pacific/Pago_Pago"):
        uid = persona(conn, zona)
        insertar(conn, "perfiles_financieros", usuario_id=uid, tipo_ingreso="fecha_fija", dias_pago=[20])
        gasto(conn, uid, "2026-12-15", created_at="2026-12-15T10:30Z")  # allá: el 16 y el 14
        ficha[zona] = uid
    filas = correr(conn, "2026-12-18T06:00Z")

    assert filas[ficha["Pacific/Kiritimati"]][:2] == (2, 2)
    assert filas[ficha["Pacific/Pago_Pago"]][:2] == (3, 3)


def test_se_actualiza_y_olvida_las_cuentas_borradas(conn):
    uid = persona(conn)
    g = gasto(conn, uid, "2026-12-10")
    assert correr(conn)[uid][0] == 8

    conn.execute("UPDATE transacciones SET deleted_at = created_at WHERE id = %s", [g])
    assert correr(conn)[uid][0] is None  # vuelve a vacío, no se queda con el valor viejo

    conn.execute("DELETE FROM usuarios WHERE id = %s", [uid])  # sin FK, el borrado de cuenta no falla
    assert uid not in correr(conn)


# --- La noche completa con ml/run.py (B15-5) ---


@pytest.fixture
def base_nocturna():
    """Base temporal con el esquema del repo: run.py guarda de verdad y no debe tocar la base local."""
    url = generar.url_permitida()
    nombre = f"prueba_b155_{uuid.uuid4().hex[:8]}"
    temporal = psycopg.conninfo.make_conninfo(url, dbname=nombre)
    with psycopg.connect(url, autocommit=True) as admin:
        admin.execute(f"CREATE DATABASE {nombre}")
        try:
            with psycopg.connect(temporal, autocommit=True) as c:
                for archivo in sorted((RAIZ.parent / "db" / "init").glob("*.sql")):
                    c.execute(archivo.read_text(encoding="utf-8"))
                c.execute(VISTAS)
                yield c, temporal
        finally:
            admin.execute(f"DROP DATABASE {nombre} WITH (FORCE)")


def noche(conn, url):
    """Corre ml/run.py con todo ml/sql y devuelve lo mismo que correr(). Pasar de un minuto es fallar.
    Va con el rol ml_noche, que no puede leer public: si un archivo nombra una tabla de allá, falla."""
    url = psycopg.conninfo.make_conninfo(url, options="-c role=ml_noche")
    r = subprocess.run([sys.executable, str(RAIZ / "run.py")], env=os.environ | {"DATABASE_URL": url},
                       capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert r.returncode == 0, r.stderr
    dueno = conn.execute("SELECT relowner::regrole::text FROM pg_class WHERE oid = 'ml.comportamiento'::regclass").fetchone()[0]
    assert dueno == "ml_noche"  # de verdad corrió con ese rol
    filas = conn.execute("SELECT usuario_id, dias_sin_anotar, dias_hasta_ingreso, pago_parcial_tarjeta"
                         " FROM ml.comportamiento").fetchall()
    ficha = {f[0]: f[1:] for f in filas}
    assert len(ficha) == len(filas)  # nadie sale dos veces
    return ficha


def test_noche_con_casos_conocidos(base_nocturna):
    conn, url = base_nocturna
    # Con el reloj real: las fechas se cuentan hacia atrás desde el «hoy» de Bogotá.
    hoy = conn.execute("SELECT (now() AT TIME ZONE 'America/Bogota')::date").fetchone()[0]
    dia = lambda atras: hoy - timedelta(days=atras)

    casos = {n: persona(conn, nombre=n) for n in ("vacia", "borrado", "abono", "atajo", "parcial", "completa")}
    for nombre in ("borrado", "abono", "atajo", "parcial", "completa"):
        gasto(conn, casos[nombre], dia(10))  # el gasto propio que pide el mínimo de B18-2

    gasto(conn, casos["borrado"], dia(2), deleted_at=f"{dia(2)}T13:00-05:00")

    cuenta = insertar(conn, "cuentas_personales", usuario_id=casos["abono"], tipo="por_pagar", persona="X", monto=9000)
    insertar(conn, "abonos_cuenta", cuenta_id=cuenta, usuario_id=casos["abono"], monto=1000, fecha=dia(2),
             transaccion_id=gasto(conn, casos["abono"], dia(2)))

    insertar(conn, "pagos_por_confirmar", usuario_id=casos["atajo"], comercio="Tienda", monto=1000, fecha=dia(2),
             llave="a" * 64, estado="confirmado", transaccion_id=gasto(conn, casos["atajo"], dia(2)))

    limite = dia(-5)
    tarjeta(conn, casos["parcial"], limite, creada=dia(90), pagos=[(dia(1), 40_000)])
    tarjeta(conn, casos["completa"], limite, creada=dia(90), pagos=[(dia(1), 100_000)])

    ficha = noche(conn, url)

    assert {n: ficha[uid] for n, uid in casos.items()} == {
        "vacia": (None, None, None),
        "borrado": (10, None, None),  # el borrado de hace 2 días no cuenta
        "abono": (10, None, None),  # el abono lo creó la app
        "atajo": (2, None, None),  # la compra del atajo sí es de la persona
        "parcial": (10, None, True),
        "completa": (10, None, False),
    }


def test_noche_con_los_simulados_no_duplica_y_tarda_menos_de_un_minuto(base_nocturna):
    conn, url = base_nocturna
    personas = generar.generar(generar.SEMILLA, datetime.now(generar.ZONA))  # los de esperado.json
    generar.insertar(conn, personas)

    ficha = noche(conn, url)  # noche() corta al minuto

    assert set(ficha) == {p.id for p in personas}
    assert noche(conn, url) == ficha
