"""Pruebas de la noche de B15-2a: columnas nuevas de ml.comportamiento y ml/sql/13_senales.sql.
Todo va en una transacción que se deshace. El déficit que escribe el servidor se prueba en backend/src/ml-deficit.test.js."""

from datetime import datetime

import psycopg
import pytest

from test_comportamiento import RAIZ, SQL, generar, insertar
from test_esquema import con_base, conn, gasto, persona  # noqa: F401  (conn es la fixture)

pytestmark = con_base
SENALES = (RAIZ / "sql" / "13_senales.sql").read_text(encoding="utf-8")


def noche(conn):
    """Corre la noche. 13_senales.sql va con el rol nocturno: solo puede usar las vistas y lo suyo."""
    conn.execute(SQL)
    conn.execute("GRANT SELECT ON ml.comportamiento TO ml_noche")  # en producción la tabla es suya
    conn.execute("SET LOCAL ROLE ml_noche")
    conn.execute(SENALES)
    conn.execute("RESET ROLE")


def fila(conn, tabla, uid, columnas):
    return conn.execute(f"SELECT {columnas} FROM ml.{tabla} WHERE usuario_id = %s", [uid]).fetchone()


def meta(conn, uid, codigo="T1502A", **extra):
    v = insertar(conn, "vacas", nombre="Meta", meta=9000, reparto="igual", codigo=codigo, creador_id=uid, **{"personal": True} | extra)
    insertar(conn, "vaca_miembros", vaca_id=v, usuario_id=uid)
    return v


def aporte(conn, uid, vaca, atras, **extra):
    dia = conn.execute("SELECT (now() AT TIME ZONE timezone)::date - %s FROM usuarios WHERE id = %s", [atras, uid]).fetchone()[0]
    insertar(conn, "vaca_aportes", vaca_id=vaca, usuario_id=uid, monto=1000, fecha=dia, **extra)


def test_simulados_dan_lo_esperado_y_repetir_no_cambia_nada(conn):
    personas = generar.generar(1502, datetime.now(generar.ZONA))
    for p in personas:
        p.filas["usuarios"][0]["email"] = p.email.replace(generar.DOMINIO, "-t1502" + generar.DOMINIO)
    generar.insertar(conn, personas)
    noche(conn)

    for p in personas:
        e = generar.esperado_de(p)
        parcial, deudas, variable, debe = fila(conn, "senales", p.id, "pago_parcial, n_deudas_activas, ingreso_variable, debe_a_persona")
        assert (parcial, deudas) == (e["pago_parcial"], e["deudas_activas"]), p.codigo
        assert variable == (None if "datos_incompletos" in e["casos"] else "variable" in e["casos"]), p.codigo
        assert debe == any(c in e["casos"] for c in ("una_deuda", "varias_deudas")), p.codigo

    foto = lambda: [conn.execute(f"SELECT * FROM ml.{t} ORDER BY usuario_id").fetchall() for t in ("comportamiento", "senales")]
    antes = foto()
    assert len(antes[1]) == conn.execute("SELECT count(*) FROM usuarios").fetchone()[0]
    noche(conn)
    assert foto() == antes


def test_historial_y_etapa_salen_de_la_vista(conn):
    uid = persona(conn)
    for _ in range(12):
        gasto(conn, uid, registrado_at="2026-01-01T12:00Z", created_at="2026-01-01T12:00Z")
    noche(conn)
    assert fila(conn, "comportamiento", uid, "n_gastos, etapa") == (12, 1)
    assert fila(conn, "comportamiento", uid, "dias_historial") == conn.execute(
        "SELECT dias_historial FROM ml.v_etapas WHERE usuario_id = %s", [uid]).fetchone()


def test_kakeibo_pide_8_gastos_propios_en_30_dias(conn):
    uid = persona(conn, timezone="Pacific/Kiritimati")
    for atras in (0, 0, 29):
        gasto(conn, uid, atras, kakeibo="deseo", emocion="valio_la_pena")
    for _ in range(4):
        gasto(conn, uid, 1)
    gasto(conn, uid, 30, kakeibo="deseo")  # fuera de la ventana
    columnas = "n_kakeibo_30d, dias_kakeibo_30d, cobertura_kakeibo_30d"
    noche(conn)
    assert fila(conn, "comportamiento", uid, columnas) == (None, None, None)

    ultimo = gasto(conn, uid, 1)
    noche(conn)
    n, dias, cobertura = fila(conn, "comportamiento", uid, columnas)
    assert (n, dias, float(cobertura)) == (3, 2, 0.375)
    # Hay emociones anotadas, pero todavía no existe su permiso.
    assert fila(conn, "comportamiento", uid, "n_emocion_30d, dias_emocion_30d, cobertura_emocion_30d") == (None, None, None)

    conn.execute("UPDATE transacciones SET deleted_at = now() WHERE id = %s", [ultimo])
    noche(conn)
    assert fila(conn, "comportamiento", uid, columnas) == (None, None, None)  # vuelve a vacío


def test_pago_parcial_suma_la_tarjeta(conn):
    uid = persona(conn)
    noche(conn)
    assert fila(conn, "senales", uid, "pago_parcial") == (False,)
    hoy = conn.execute("SELECT (now() AT TIME ZONE 'America/Bogota')::date").fetchone()[0]
    k = insertar(conn, "tarjetas", usuario_id=uid, nombre="P", franquicia="visa", nivel="gold", ultimos4="0001", cupo_total=1000,
                 dia_pago=5, total_extracto=100, fecha_limite_extracto=hoy, created_at="2026-01-01T12:00Z")
    insertar(conn, "pagos_tarjeta", usuario_id=uid, tarjeta_id=k, monto=40, fecha=hoy)
    noche(conn)
    assert fila(conn, "senales", uid, "pago_parcial") == (True,)


def test_metas_sin_aportes(conn):
    uid = persona(conn)
    senal = lambda: (noche(conn), fila(conn, "senales", uid, "metas_sin_aportes_30d")[0])[1]
    meta(conn, uid, "T1502G", personal=False)
    assert senal() is None  # una vaca en grupo no es una meta
    primera = meta(conn, uid, "T1502A")
    aporte(conn, uid, primera, 30)
    aporte(conn, uid, primera, 1, deleted_at="2026-12-01T00:00Z")
    assert senal() is True
    aporte(conn, uid, meta(conn, uid, "T1502B"), 29)
    assert senal() is False


def test_bienvenida_y_cuenta_borrada(conn):
    uid = persona(conn)
    insertar(conn, "perfiles_financieros", usuario_id=uid, bienvenida_at="2026-12-01T12:00Z")
    noche(conn)
    assert fila(conn, "senales", uid, "bienvenida_at")[0] == datetime.fromisoformat("2026-12-01T12:00+00:00")
    conn.execute("DELETE FROM usuarios WHERE id = %s", [uid])
    noche(conn)
    assert fila(conn, "senales", uid, "1") is None


def test_la_noche_respeta_el_deficit_de_hoy_y_vacia_el_de_ayer(conn):
    casos = {n: persona(conn, n) for n in ("hoy", "ayer")}
    for nombre, atras in (("hoy", "11 hours"), ("ayer", "13 hours")):
        conn.execute("INSERT INTO ml.senales (usuario_id, deficit, deficit_at) VALUES (%s, true, now() - %s::interval)",
                     [casos[nombre], atras])
    # Lo que escribe 12_detectores.sql tampoco se toca.
    conn.execute("UPDATE ml.senales SET recurrentes_n = 2 WHERE usuario_id = %s", [casos["hoy"]])
    noche(conn)
    assert fila(conn, "senales", casos["hoy"], "deficit, deficit_at IS NOT NULL, recurrentes_n") == (True, True, 2)
    assert fila(conn, "senales", casos["ayer"], "deficit, deficit_at") == (None, None)


@pytest.mark.parametrize("rol, orden", [
    ("ml_lector", "SELECT 1 FROM ml.senales"),
    ("ml_noche", "ALTER TABLE ml.senales ADD COLUMN x int"),
    ("ml_noche", "DROP TABLE ml.senales"),
    ("ml_noche", "CREATE TRIGGER t BEFORE INSERT ON ml.senales FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger()"),
])
def test_nadie_mas_cambia_la_tabla_que_escribe_el_servidor(conn, rol, orden):
    conn.execute(f"SET LOCAL ROLE {rol}")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        conn.execute(orden)
