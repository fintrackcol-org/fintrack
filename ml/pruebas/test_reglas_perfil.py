"""Pruebas de B15-6: ml/sql/10_reglas.sql (lecciones como filas) y ml/sql/14_perfil.sql (perfil único).
Todo va en una transacción que se deshace, y los dos archivos corren con el rol nocturno."""

import json
import re
from datetime import datetime

import psycopg
import pytest

from test_comportamiento import RAIZ, SQL, generar, insertar
from test_esquema import con_base, conn, gasto, hormiga, persona  # noqa: F401  (conn es la fixture)
from test_noche_senales import SENALES, fila

pytestmark = con_base
REGLAS, PERFIL = ((RAIZ / "sql" / n).read_text(encoding="utf-8") for n in ("10_reglas.sql", "14_perfil.sql"))
BACKEND = RAIZ.parent / "backend" / "src"

# Cómo se evalúa una regla con los datos de la tabla: la misma consulta le sirve a 15_seleccion.sql (B15-11).
CUMPLEN = """
SELECT r.leccion_id
FROM ml.reglas_lecciones r
JOIN ml.perfil p ON p.etapa >= r.etapa_minima
JOIN ml.senales s ON s.usuario_id = p.usuario_id
CROSS JOIN LATERAL (
  SELECT bool_or(c.ok) AS alguna, bool_and(c.ok) AS todas
  FROM unnest(r.senales_requeridas) q
  CROSS JOIN LATERAL (SELECT r.umbrales -> q AS u, to_jsonb(s) -> (r.umbrales -> q ->> 'columna') AS v) x
  CROSS JOIN LATERAL (SELECT CASE WHEN x.v = 'null' THEN false
                                  WHEN x.u ? 'desde' THEN x.v::numeric >= (x.u -> 'desde')::numeric
                                  WHEN x.u ? 'igual' THEN x.v = x.u -> 'igual'
                                  ELSE (x.u -> 'con_dato')::boolean END AS ok) c
) c
WHERE r.activa AND p.usuario_id = %s AND CASE r.regla WHEN 'todas' THEN c.todas ELSE c.alguna END
ORDER BY r.prioridad"""


def noche(conn):
    conn.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ml TO ml_noche")
    conn.execute("SET LOCAL ROLE ml_noche")
    conn.execute(REGLAS)
    conn.execute("RESET ROLE")
    conn.execute(SQL)  # hasta B15-4b, 11_comportamiento.sql lee public
    conn.execute("GRANT SELECT ON ml.comportamiento TO ml_noche")
    conn.execute("SET LOCAL ROLE ml_noche")
    conn.execute(SENALES)
    conn.execute(PERFIL)
    conn.execute("RESET ROLE")


def con_historial(conn, dias, gastos, nombre="caso", **extra):
    """Persona cuyo primer gasto anotado fue hace `dias` días (contando hoy), con `gastos` gastos."""
    uid = persona(conn, nombre, **extra)
    primero = conn.execute("SELECT now() - %s * interval '1 day'", [dias - 1]).fetchone()[0]
    for _ in range(gastos):
        gasto(conn, uid, created_at=primero)
    return uid


def deficit(conn, uid, valor, hace="1 hour"):
    conn.execute("INSERT INTO ml.senales (usuario_id, deficit, deficit_at) VALUES (%s, %s, now() - %s::interval)"
                 " ON CONFLICT (usuario_id) DO UPDATE SET deficit = EXCLUDED.deficit, deficit_at = EXCLUDED.deficit_at", [uid, valor, hace])


def perfil(conn, uid):
    return fila(conn, "perfil", uid, "perfil_actual")[0]


def lecciones(conn, uid):
    return [f[0] for f in conn.execute(CUMPLEN, [uid]).fetchall()]


# --- Reglas ---


def test_las_reglas_son_las_del_contrato_y_repetir_no_duplica(conn):
    conn.execute(REGLAS)
    foto = lambda: conn.execute("SELECT * FROM ml.reglas_lecciones ORDER BY 1").fetchall()
    antes = foto()
    conn.execute(REGLAS)
    assert foto() == antes
    tabla = {f[0]: f[1:] for f in conn.execute("SELECT leccion_id, prioridad, etapa_minima, activa FROM ml.reglas_lecciones")}
    assert tabla.pop("L20")[2] is False
    # Prioridad y etapa de senales.md §6; L23, L24 y L25 llegan con B19-4.
    doc = (RAIZ / "docs" / "senales.md").read_text(encoding="utf-8")
    contrato = {l: (int(p), int(e), True) for p, l, e in re.findall(r"^\| (\d+) \| (L\d\d) \| [^|]+ \| (\d) ", doc, re.M)}
    assert len(contrato) == 11
    assert tabla == {l: v for l, v in contrato.items() if l not in ("L23", "L24", "L25")}


def test_cada_senal_tiene_su_umbral_y_su_columna_existe(conn):
    conn.execute(REGLAS)
    columnas = {f[0] for f in conn.execute("SELECT column_name FROM information_schema.columns"
                                           " WHERE table_schema = 'ml' AND table_name = 'senales'")}
    for leccion, senales, umbrales in conn.execute("SELECT leccion_id, senales_requeridas, umbrales FROM ml.reglas_lecciones"):
        assert set(senales) == set(umbrales), leccion
        for u in umbrales.values():
            assert u["columna"] in columnas and len(u) == 2 and set(u) & {"desde", "igual", "con_dato"}, leccion


def test_coinciden_con_el_contenido_de_las_lecciones(conn):
    conn.execute(REGLAS)
    tabla = {f[0]: f[1:] for f in conn.execute("SELECT leccion_id, senales_requeridas, etapa_minima, regla FROM ml.reglas_lecciones")}
    archivos = [json.loads(a.read_text(encoding="utf-8")) for a in (BACKEND / "content" / "lessons").glob("L*.json")]
    assert archivos
    for a in archivos:
        if a["id"] in tabla:
            assert tabla[a["id"]] == (a["senales_requeridas"], a["etapa_minima"], a["condicion"]["regla"]), a["id"]


def test_los_parametros_de_hormiga_son_los_de_la_vista(conn):
    conn.execute(REGLAS)
    p = conn.execute("SELECT parametros FROM ml.reglas_lecciones WHERE leccion_id = 'L11'").fetchone()[0]
    uid = persona(conn)
    for _ in range(p["gastos_min"] - 1):
        gasto(conn, uid, monto=p["monto_max"])
    assert hormiga(conn, uid) == (None, None)
    gasto(conn, uid, monto=p["monto_max"] + 1)
    assert hormiga(conn, uid)[0] == p["gastos_min"] - 1


@pytest.mark.parametrize("datos, etapa, esperadas", [
    ({}, 2, []),  # todo vacío: nada sale
    (dict(pago_parcial=True), 0, ["L01"]),
    (dict(n_deudas_activas=1), 2, []),
    (dict(n_deudas_activas=2), 0, ["L02"]),
    (dict(deficit=True), 0, ["L02", "L08"]),
    (dict(debe_a_persona=True), 0, ["L05"]),
    (dict(ingreso_variable=False), 0, ["L08"]),  # dijo cómo le pagan: hay ingreso
    (dict(ingreso_variable=True), 0, ["L08", "L09"]),
    (dict(deficit=False, metas_sin_aportes_30d=True), 1, ["L19"]),
    (dict(deficit=False, metas_sin_aportes_30d=True), 0, []),
    (dict(metas_sin_aportes_30d=True), 2, []),  # no se sabe si le alcanza
    (dict(deficit=True, metas_sin_aportes_30d=True), 2, ["L02", "L08"]),
    (dict(hormiga_n_30d=5), 2, ["L11"]),
    (dict(hormiga_n_30d=4), 2, []),
    (dict(hormiga_n_30d=5, recurrentes_n=1), 1, []),
    (dict(recurrentes_n=1), 2, ["L22"]),
    (dict(recurrentes_n=0), 2, []),
])
def test_cada_regla_con_su_caso(conn, datos, etapa, esperadas):
    conn.execute(REGLAS), conn.execute(SQL), conn.execute(PERFIL)
    uid = insertar(conn, "ml.perfil", usuario_id=persona(conn), etapa=etapa, dias_historial=0)
    insertar(conn, "ml.senales", usuario_id=uid, **datos)
    assert lecciones(conn, uid) == esperadas


# --- Perfil ---


@pytest.mark.parametrize("dias, gastos, etapa", [
    (1, 1, 0), (13, 10, 0), (14, 9, 0), (14, 10, 1), (29, 20, 1), (30, 19, 1), (30, 20, 2), (90, 9, 0), (5, 50, 0),
])
def test_cortes_de_etapa(conn, dias, gastos, etapa):
    uid = con_historial(conn, dias, gastos)
    noche(conn)
    assert fila(conn, "perfil", uid, "etapa, dias_historial") == (etapa, dias)
    # Los umbrales de la tabla y los de la vista del contrato dicen lo mismo.
    assert conn.execute("SELECT etapa FROM ml.v_etapas WHERE usuario_id = %s", [uid]).fetchone() == (etapa,)


def test_la_etapa_sale_de_la_tabla_de_umbrales(conn):
    uid = con_historial(conn, 7, 5)
    noche(conn)
    assert fila(conn, "perfil", uid, "etapa") == (0,)
    conn.execute("UPDATE ml.reglas_etapas SET dias_min = 7, gastos_min = 5 WHERE etapa = 1")
    conn.execute(PERFIL)
    assert fila(conn, "perfil", uid, "etapa") == (1,)


def test_simulados_una_etapa_cada_uno_y_repetir_no_cambia_nada(conn):
    personas = generar.generar(1506, datetime.now(generar.ZONA))
    for p in personas:
        p.filas["usuarios"][0]["email"] = p.email.replace(generar.DOMINIO, "-t1506" + generar.DOMINIO)
    generar.insertar(conn, personas)
    nueva = persona(conn, "nueva")
    noche(conn)
    foto = lambda: conn.execute("SELECT * FROM ml.perfil ORDER BY usuario_id").fetchall()
    antes = foto()
    assert len(antes) == conn.execute("SELECT count(*) FROM usuarios").fetchone()[0]
    assert not conn.execute("SELECT 1 FROM ml.perfil p JOIN ml.v_etapas e USING (usuario_id)"
                            " WHERE (p.etapa, p.dias_historial) IS DISTINCT FROM (e.etapa, e.dias_historial)").fetchall()
    assert fila(conn, "perfil", nueva, "perfil_actual, etapa, dias_historial") == (None, 0, 0)
    for p in personas:
        if generar.esperado_de(p)["pago_parcial"]:
            assert perfil(conn, p.id) == "prioritario" and "L01" in lecciones(conn, p.id), p.codigo
    noche(conn)
    assert foto() == antes


@pytest.mark.parametrize("etapa, inicial, falta, pagos, esperado", [
    (0, "estable", True, 1, "estable"),  # semilla: vale lo que dijo
    (0, None, False, 1, None),  # omitió o cuenta vieja: no se sabe
    (1, "estable", True, 1, "prioritario"),  # lo registrado manda
    (1, "prioritario", False, 1, "estable"),
    (1, "estable", False, 0, "por_organizar"),
    (1, "estable", None, 1, "estable"),  # sin dato de hoy, vale lo que dijo
    (1, None, None, 1, "por_organizar"),
    (2, "estable", None, 1, "por_organizar"),  # lo que dijo ya no cuenta
    (2, "prioritario", False, 1, "estable"),
    (2, None, True, 0, "prioritario"),
])
def test_perfil_actual(conn, etapa, inicial, falta, pagos, esperado):
    uid = con_historial(conn, *((1, 1), (14, 10), (30, 20))[etapa])
    insertar(conn, "perfiles_financieros", usuario_id=uid, perfil_inicial=inicial)
    for _ in range(pagos):
        insertar(conn, "compromisos", usuario_id=uid, nombre="Arriendo", monto=1000, dia_mes=1)
    if falta is not None:
        deficit(conn, uid, falta)
    noche(conn)
    assert fila(conn, "perfil", uid, "perfil_actual, etapa") == (esperado, etapa)


def test_un_deficit_viejo_no_decide_el_perfil(conn):
    uid = con_historial(conn, 30, 20)
    noche(conn)
    deficit(conn, uid, True, "13 hours")  # como si 13_senales.sql no lo hubiera vaciado
    conn.execute(PERFIL)
    assert perfil(conn, uid) == "por_organizar"


def test_cuenta_borrada_sale_y_el_equipo_no_lee_nada_de_esto(conn):
    uid = persona(conn)
    noche(conn)
    conn.execute("DELETE FROM usuarios WHERE id = %s", [uid])
    noche(conn)
    assert fila(conn, "perfil", uid, "1") is None
    for tabla in ("perfil", "reglas_lecciones", "reglas_etapas"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege), conn.transaction():
            conn.execute("SET LOCAL ROLE ml_lector")
            conn.execute(f"SELECT 1 FROM ml.{tabla}")


def test_el_servidor_no_lee_el_perfil():
    assert not [a for a in BACKEND.rglob("*.js") if re.search(r"\bml\.perfil\b", a.read_text(encoding="utf-8"))]
