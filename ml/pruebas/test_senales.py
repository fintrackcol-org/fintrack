"""Pruebas del contrato de señales (B18-2): los bloques SQL de ml/docs/senales.md corren contra la base local
con personas simuladas y dan lo que espera el simulador. Todo va en una transacción que se deshace."""

import os
import re
import sys
from datetime import datetime, timedelta
from pathlib import Path

import psycopg
import pytest

RAIZ = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RAIZ / "simulador"))
import generar  # noqa: E402

DOC = RAIZ / "docs" / "senales.md"
URL = os.environ.get("DATABASE_URL")
con_base = pytest.mark.skipif(not URL, reason="Falta DATABASE_URL: levanta la base local (ver ml/README.md)")
SEMILLA = 1802
SUFIJO = "-t1802"  # en el correo: no choca con los simulados del repo (semilla 42) si ya están en la base


def bloques():
    """{nombre: sql} de los bloques marcados con <!-- prueba: nombre --> en el documento."""
    texto = DOC.read_text(encoding="utf-8")
    return dict(re.findall(r"<!-- prueba: (\w+) -->\s*```sql\n(.*?)```", texto, re.S))


def test_el_documento_trae_los_tres_bloques():
    assert set(bloques()) == {"v_gastos", "etapas", "reglas"}


def gastos_propios(p):
    """Gastos vivos de la persona que no creó la app (abonos, aportes, ajustes), contados desde el simulador."""
    del_sistema = {f["transaccion_id"] for tabla in ("abonos_cuenta", "cuentas_personales", "vaca_aportes",
                                                     "ajustes_tarjeta") for f in p.filas.get(tabla, []) if f.get("transaccion_id")}
    return sum(1 for t in p.filas.get("transacciones", [])
               if t["tipo"] == "gasto" and not t.get("deleted_at") and t["id"] not in del_sistema)


# Zonas a +14 y −11 horas: a cualquier hora, al menos una tiene otra fecha que UTC (la de la base).
ZONAS = ["Pacific/Kiritimati", "Pacific/Pago_Pago"]


def persona(conn, zona="America/Bogota"):
    """Persona vacía para un caso puntual (se deshace con el resto)."""
    return conn.execute("INSERT INTO usuarios (email, password_hash, timezone) VALUES (%s, 'x', %s) RETURNING id",
                        [f"caso-{zona.replace('/', '-')}{SUFIJO}{generar.DOMINIO}", zona]).fetchone()[0]


def gasto(conn, uid, **extra):
    """Un gasto de 1.000 de hoy; `extra` cambia o agrega columnas. Devuelve su id."""
    fila = {"usuario_id": uid, "monto": 1000, "descripcion": "prueba", "tipo": "gasto", "origen": "manual"} | extra
    sql = (f"INSERT INTO transacciones ({', '.join(fila)}, fecha) VALUES ({', '.join(['%s'] * len(fila))},"
           " current_date) RETURNING id")
    return conn.execute(sql, list(fila.values())).fetchone()[0]


def cuenta_a_cuotas(conn, uid, monto, cuotas, frecuencia, dias_atras, abonos, tipo="por_pagar", saldada=False):
    """Cuenta «Debo» (o «Me deben») a cuotas con primera cuota hace `dias_atras` días locales, y sus abonos."""
    cuenta = conn.execute(
        "INSERT INTO cuentas_personales (usuario_id, tipo, persona, monto, cuotas, frecuencia, primera_cuota, saldada_at)"
        " SELECT %s, %s, 'Prueba', %s, %s, %s, (now() AT TIME ZONE u.timezone)::date - %s, CASE WHEN %s THEN now() END"
        " FROM usuarios u WHERE u.id = %s RETURNING id",
        [uid, tipo, monto, cuotas, frecuencia, dias_atras, saldada, uid]).fetchone()[0]
    for valor in abonos:
        conn.execute("INSERT INTO abonos_cuenta (cuenta_id, usuario_id, monto, fecha) VALUES (%s, %s, %s, current_date)",
                     [cuenta, uid, valor])
    return cuenta


def regla(conn, uid, columna):
    return conn.execute(f"SELECT {columna} FROM ml.v_reglas WHERE usuario_id = %s", [uid]).fetchone()[0]


@pytest.fixture
def base():
    """Conexión con el esquema ml, los bloques del documento y personas simuladas; al final, ROLLBACK."""
    generar.url_permitida()  # mismo freno que el simulador: solo la base local
    with psycopg.connect(URL) as conn:
        conn.execute("CREATE SCHEMA IF NOT EXISTS ml")
        for sql in bloques().values():
            conn.execute(sql)
        personas = generar.generar(SEMILLA, datetime.now(generar.ZONA))
        for p in personas:
            p.email = p.email.replace(generar.DOMINIO, SUFIJO + generar.DOMINIO)
            p.filas["usuarios"][0]["email"] = p.email
        generar.insertar(conn, personas)
        esperado = {str(p.id): generar.esperado_de(p) | {"n_gastos": gastos_propios(p)} for p in personas}
        yield conn, esperado
        conn.rollback()


@con_base
def test_reglas_dan_lo_que_espera_el_simulador(base):
    conn, esperado = base
    filas = conn.execute(
        "SELECT usuario_id::text, n_deudas_activas, debe_a_persona, ingreso_variable, pago_parcial"
        " FROM ml.v_reglas WHERE usuario_id::text = ANY(%s)", [list(esperado)]).fetchall()
    assert len(filas) == len(esperado)
    for uid, deudas, debe, variable, parcial in filas:
        e = esperado[uid]
        assert deudas == e["deudas_activas"], e["casos"]
        assert debe == any(c in e["casos"] for c in ("una_deuda", "varias_deudas")), e["casos"]
        # Con datos incompletos no dijo cómo le pagan: la señal queda vacía, no en «no».
        assert variable == (None if "datos_incompletos" in e["casos"] else "variable" in e["casos"]), e["casos"]
        assert parcial == e["pago_parcial"], e["casos"]


@con_base
def test_cada_persona_queda_en_una_sola_etapa(base):
    conn, esperado = base
    filas = conn.execute("SELECT usuario_id::text, count(*), min(n_gastos), min(dias_historial), min(etapa)"
                         " FROM ml.v_etapas WHERE usuario_id::text = ANY(%s) GROUP BY 1", [list(esperado)]).fetchall()
    assert len(filas) == len(esperado)
    for uid, n, gastos, dias, etapa in filas:
        assert n == 1 and gastos == esperado[uid]["n_gastos"] and 0 < dias <= generar.DIAS + 1
        assert etapa == (2 if dias >= 30 and gastos >= 20 else 1 if dias >= 14 and gastos >= 10 else 0)
    # Hay al menos una persona en mixta (e1, con datos incompletos) y el resto en comportamiento.
    assert {f[-1] for f in filas} >= {1, 2}


@con_base
@pytest.mark.parametrize("dias, gastos, etapa", [
    (0, 0, 0), (13, 50, 0), (14, 9, 0), (14, 10, 1), (29, 19, 1), (30, 19, 1), (29, 20, 1), (30, 20, 2), (365, 5, 0),
])
@pytest.mark.parametrize("zona", ZONAS)
def test_bordes_de_las_etapas(base, dias, gastos, etapa, zona):
    # Persona nueva con `gastos` gastos propios; el primero anotado hace `dias - 1` días (cuentan los dos extremos).
    conn, _ = base
    uid = persona(conn, zona)
    for i in range(gastos):
        atras = (dias - 1) if i == 0 else 0
        conn.execute("INSERT INTO transacciones (usuario_id, monto, descripcion, tipo, fecha, origen, registrado_at)"
                     " VALUES (%s, 1000, 'prueba', 'gasto', current_date, 'manual', now() - %s * interval '1 day')",
                     [uid, atras])
    fila = conn.execute("SELECT dias_historial, n_gastos, etapa FROM ml.v_etapas WHERE usuario_id = %s",
                        [uid]).fetchone()
    assert fila == (dias, gastos, etapa)


@con_base
def test_gastos_del_sistema_y_borrados_no_cuentan(base):
    conn, esperado = base
    # El simulador marca como «del sistema» abonos, aportes y ajustes; la vista debe ver los mismos.
    sistema = conn.execute("SELECT count(*) FROM ml.v_gastos WHERE gasto_del_sistema AND usuario_id::text = ANY(%s)",
                           [list(esperado)]).fetchone()[0]
    ligados = conn.execute(
        "SELECT count(DISTINCT transaccion_id) FROM ("
        " SELECT transaccion_id, usuario_id FROM abonos_cuenta UNION ALL"
        " SELECT transaccion_id, usuario_id FROM cuentas_personales UNION ALL"
        " SELECT transaccion_id, usuario_id FROM vaca_aportes UNION ALL"
        " SELECT transaccion_id, usuario_id FROM ajustes_tarjeta) x"
        " WHERE transaccion_id IS NOT NULL AND usuario_id::text = ANY(%s)", [list(esperado)]).fetchone()[0]
    assert sistema == ligados > 0
    borrados = conn.execute("SELECT count(*) FROM ml.v_gastos g JOIN transacciones t ON t.id = g.id"
                            " WHERE t.deleted_at IS NOT NULL").fetchone()[0]
    assert borrados == 0


@con_base
def test_la_vista_no_expone_texto_ni_el_valor_de_la_emocion(base):
    conn, _ = base
    columnas = {c.name for c in conn.execute("SELECT * FROM ml.v_gastos LIMIT 0").description}
    assert not columnas & {"descripcion", "emocion", "kakeibo", "local_id", "moneda_original", "monto_original", "tasa"}
    assert {"tiene_emocion", "tiene_kakeibo"} <= columnas


@con_base
@pytest.mark.parametrize("fuentes, tipo_ingreso, variable", [
    ([], None, None),                                   # no dijo nada: vacía
    ([("sueldo", "mensual", True)], None, False),
    ([("sueldo", "irregular", True)], None, True),      # sueldo que llega cuando quiere
    ([("comisiones", "mensual", True)], None, True),
    ([("proyectos", "mensual", True)], None, True),
    ([("proyectos", "irregular", False)], None, None),  # fuente inactiva: como si no estuviera
    ([], "sin_fecha", True),
    ([], "fecha_fija", False),
])
def test_ingreso_variable_por_lo_declarado(base, fuentes, tipo_ingreso, variable):
    conn, _ = base
    uid = persona(conn)
    if tipo_ingreso:
        conn.execute("INSERT INTO perfiles_financieros (usuario_id, tipo_ingreso) VALUES (%s, %s)", [uid, tipo_ingreso])
    for tipo, frecuencia, activo in fuentes:
        conn.execute("INSERT INTO fuentes_ingreso (usuario_id, nombre, tipo, frecuencia, activo)"
                     " VALUES (%s, 'Prueba', %s, %s, %s)", [uid, tipo, frecuencia, activo])
    assert conn.execute("SELECT ingreso_variable FROM ml.v_reglas WHERE usuario_id = %s", [uid]).fetchone()[0] is variable


@con_base
@pytest.mark.parametrize("monto, cuotas, frecuencia, dias_atras, abonos, saldada, parcial", [
    (100000, 3, "semanal", 1, [33333], False, False),          # COP: la cuota es 33.333 exacta, como schedule()
    (100000, 3, "semanal", 1, [33333.33], False, False),       # abonó con centavos de más: no es parcial
    (100000, 3, "semanal", 1, [20000], False, True),
    (100000, 3, "semanal", 1, [], False, False),               # no abonar nada es atraso, no pago parcial
    (100000, 3, "semanal", 0, [20000], False, False),          # la cuota de hoy aún no vence
    (100000, 3, "quincenal", 16, [33333, 10000], False, True),  # 2 vencidas (hace 16 días y ayer)
    (100000, 3, "quincenal", 16, [33333, 33333], False, False),
    (100000, 3, "quincenal", 8, [40000], False, False),        # 1 vencida: si fuera semanal serían 2
    (100000, 3, "semanal", 30, [66666, 20000], False, True),   # todas vencidas: la última absorbe la diferencia
    (100000, 3, "semanal", 30, [66666, 33334], False, False),
    (100000, 3, "semanal", 30, [66666], False, False),         # la última sin abonar: atraso, no parcial
    (100000, 3, "semanal", 1, [20000], True, False),           # saldada no cuenta
    (300000, 12, "mensual", 400, [110000], False, True),       # mensual con todas vencidas
    (100000, 3, "quincenal", 15, [40000], False, False),       # la 2.ª vence hoy: 1 vencida
    (100000, 3, "semanal", 7, [40000], False, False),          # la 2.ª vence hoy: 1 vencida
    (100000, 3, "semanal", 8, [40000], False, True),           # 2 vencidas
    (100001, 3, "semanal", 30, [66666, 33334], False, True),   # la última es de 33.335
    (1000.60, 7, "semanal", 8, [285], False, True),            # COP: cuota de 143 (redondea antes), como schedule()
    (1, 360, "semanal", 8, [0.5], False, False),               # cuota de 0 (cuenta vieja): sin error, se ignora
    (100000, 6, "semanal", 8, [16666], False, False),          # COP: cuota de 16.666 (a la baja), no 16.667
    (5, 10, "semanal", 8, [0.7], False, True),                 # menos de 1 peso por cuota: va con centavos (0,50)
])
@pytest.mark.parametrize("zona", ZONAS)
def test_pago_parcial_de_cuentas_a_cuotas(base, monto, cuotas, frecuencia, dias_atras, abonos, saldada, parcial, zona):
    conn, _ = base
    uid = persona(conn, zona)
    cuenta = cuenta_a_cuotas(conn, uid, monto, cuotas, frecuencia, dias_atras, abonos, saldada=saldada)
    assert cuenta and regla(conn, uid, "pago_parcial") is parcial
    assert regla(conn, uid, "n_deudas_activas") == (0 if saldada else 1)
    assert regla(conn, uid, "debe_a_persona") is not saldada


@con_base
def test_le_deben_a_la_persona_no_es_deuda(base):
    conn, _ = base
    uid = persona(conn)
    conn.execute("INSERT INTO cuentas_personales (usuario_id, tipo, persona, monto) VALUES (%s, 'por_cobrar', 'Prueba', 5000)",
                 [uid])
    assert (regla(conn, uid, "n_deudas_activas"), regla(conn, uid, "debe_a_persona")) == (0, False)
    # «Me deben» a cuotas con un abono a medias no es pago parcial de la persona.
    cuenta_a_cuotas(conn, uid, 100000, 3, "semanal", 1, [20000], tipo="por_cobrar")
    assert regla(conn, uid, "pago_parcial") is False


@con_base
def test_cada_cuenta_suma_solo_sus_abonos(base):
    conn, _ = base
    uid = persona(conn)
    cuenta_a_cuotas(conn, uid, 100000, 3, "semanal", 1, [20000])
    cuenta_a_cuotas(conn, uid, 100000, 3, "semanal", 1, [13333])  # juntas darían 33.333, una cuota exacta
    assert regla(conn, uid, "pago_parcial") is True


@con_base
@pytest.mark.parametrize("deuda_base, compra, pago, borrada, deudas", [
    (500000, None, (500000, "borrado"), False, 1),
    (500000, None, (500000, "antes"), False, 1),   # pago con fecha anterior a la base: ya estaba en la base
    (500000, None, (500000, "anotado_antes"), False, 1),  # pago de hoy, pero anotado antes de la base
    (0, "anotada_antes", None, False, 0),          # compra de hoy, pero anotada antes de la base
    (0.5, None, None, False, 1),                    # medio peso ya es deuda, como en el servidor
    (0, None, None, False, 0),
    (500000, None, None, False, 1),
    (500000, None, (500000, "ok"), False, 0),     # la pagó completa
    (500000, None, (200000, "ok"), False, 1),
    (0, "despues", None, False, 1),       # sin deuda base, pero compró después de la base
    (0, "antes", None, False, 0),         # compra con fecha anterior a la base: ya estaba incluida
    (0, "borrada", None, False, 0),       # compra borrada
    (0, "despues", (1000, "ok"), False, 0),       # compró y pagó lo mismo
    (500000, None, None, True, 0),        # tarjeta borrada
])
def test_tarjetas_cuentan_como_deuda_si_deben_algo(base, deuda_base, compra, pago, borrada, deudas):
    conn, _ = base
    uid = persona(conn)
    tarjeta = conn.execute(
        "INSERT INTO tarjetas (usuario_id, nombre, franquicia, nivel, ultimos4, cupo_total, deuda_base, base_at, dia_pago,"
        " deleted_at) VALUES (%s, 'Prueba', 'visa', 'clasica', '1234', 2000000, %s, now() - interval '2 days', 15,"
        " CASE WHEN %s THEN now() END) RETURNING id", [uid, deuda_base, borrada]).fetchone()[0]
    if compra:
        ahora = datetime.now(generar.ZONA)
        gasto(conn, uid, tarjeta_id=tarjeta, registrado_at=ahora - timedelta(days=3) if compra == "anotada_antes" else ahora,
              deleted_at=ahora if compra == "borrada" else None)
        if compra == "antes":
            conn.execute("UPDATE transacciones SET fecha = current_date - 5 WHERE tarjeta_id = %s", [tarjeta])
    if pago:
        valor, clase = pago
        conn.execute("INSERT INTO pagos_tarjeta (usuario_id, tarjeta_id, monto, fecha, deleted_at, created_at)"
                     " VALUES (%s, %s, %s, current_date - %s, CASE WHEN %s THEN now() END,"
                     " now() - CASE WHEN %s THEN interval '3 days' ELSE interval '0' END)",
                     [uid, tarjeta, valor, 5 if clase == "antes" else 0, clase == "borrado", clase == "anotado_antes"])
    assert regla(conn, uid, "n_deudas_activas") == deudas


@con_base
def test_atajo_y_cuentas_en_la_vista_de_gastos(base):
    conn, _ = base
    uid = persona(conn)
    atajo, abono_debo, futuro = gasto(conn, uid), gasto(conn, uid), gasto(conn, uid, kakeibo="deseo")
    solo_emocion = gasto(conn, uid, emocion="normal")
    conn.execute("INSERT INTO pagos_por_confirmar (usuario_id, comercio, monto, fecha, llave, estado, transaccion_id)"
                 " VALUES (%s, 'Tienda', 1000, current_date, repeat('a', 64), 'confirmado', %s)", [uid, atajo])
    conn.execute("INSERT INTO cuentas_personales (usuario_id, tipo, persona, monto, transaccion_id)"
                 " VALUES (%s, 'por_cobrar', 'Prueba', 1000, %s)", [uid, abono_debo])
    # Celular con el reloj adelantado: lo anotado «mañana» cuenta como anotado al llegar al servidor.
    conn.execute("UPDATE transacciones SET registrado_at = now() + interval '3 days' WHERE id = ANY(%s)",
                 [[atajo, futuro]])
    filas = {i: (s, a, k, e) for i, s, a, k, e in conn.execute(
        "SELECT id, gasto_del_sistema, via_atajo, tiene_kakeibo, tiene_emocion FROM ml.v_gastos WHERE usuario_id = %s",
        [uid]).fetchall()}
    assert filas == {atajo: (False, True, False, False), abono_debo: (True, False, False, False),
                     futuro: (False, False, True, False), solo_emocion: (False, False, False, True)}
    assert conn.execute("SELECT dias_historial, n_gastos FROM ml.v_etapas WHERE usuario_id = %s", [uid]).fetchone() == (1, 3)
    # Si su único gasto viene «del futuro», el historial es 1 día y no negativo.
    otra = persona(conn, "Pacific/Kiritimati")
    conn.execute("UPDATE transacciones SET registrado_at = now() + interval '3 days' WHERE id = %s", [gasto(conn, otra)])
    assert conn.execute("SELECT dias_historial FROM ml.v_etapas WHERE usuario_id = %s", [otra]).fetchone() == (1,)


@con_base
def test_dias_sin_anotar_sale_igual_con_la_vista_de_gastos(base):
    # 11_comportamiento.sql repite la regla de ml.v_gastos hasta que B15-4b lea la vista: tienen que dar lo mismo.
    conn, esperado = base
    conn.execute((RAIZ / "esquema" / "00_rol_y_vistas.sql").read_text(encoding="utf-8"))  # también lee ml.v_usuarios
    conn.execute((RAIZ / "sql" / "11_comportamiento.sql").read_text(encoding="utf-8"))
    filas = conn.execute(
        "SELECT c.dias_sin_anotar, (now() AT TIME ZONE u.timezone)::date - max((g.registrado_at AT TIME ZONE u.timezone)::date)"
        " FROM ml.comportamiento c JOIN usuarios u ON u.id = c.usuario_id"
        " LEFT JOIN ml.v_gastos g ON g.usuario_id = u.id AND NOT g.gasto_del_sistema"
        " WHERE u.id::text = ANY(%s) GROUP BY c.usuario_id, c.dias_sin_anotar, u.timezone", [list(esperado)]).fetchall()
    assert len(filas) == len(esperado) and all(tabla == vista for tabla, vista in filas)


@con_base
def test_fuente_diaria_es_ingreso_variable(base):
    conn, _ = base
    uid = persona(conn)
    conn.execute("INSERT INTO fuentes_ingreso (usuario_id, nombre, tipo, frecuencia, activo)"
                 " VALUES (%s, 'Prueba', 'diario', 'mensual', true)", [uid])
    assert regla(conn, uid, "ingreso_variable") is True


@con_base
@pytest.mark.parametrize("sobra, parcial", [(-2.5, True), (2.5, False)])
def test_calendario_mensual_suma_meses_y_no_dias(base, sobra, parcial):
    # Primera cuota un 31 de hace 25 años: con 30 o 31 días por cuota el conteo se corre 5 o más cuotas.
    conn, _ = base
    uid = persona(conn)
    hoy = datetime.now(generar.ZONA).date()
    primera = hoy.replace(year=hoy.year - 25, month=1, day=31)
    meses = (hoy.year - primera.year) * 12 + hoy.month - 1  # vencidas aproximadas (±1)
    cuenta_a_cuotas(conn, uid, 360 * 1000, 360, "mensual", (hoy - primera).days, [(meses + sobra) * 1000])
    assert regla(conn, uid, "pago_parcial") is parcial
