"""Pruebas del simulador (B15-3). Las de base usan la base local (docker compose up -d db)."""

import json
import os
import subprocess
import sys
import uuid
from datetime import datetime
from pathlib import Path

import psycopg
import pytest

CARPETA = Path(__file__).resolve().parents[1] / "simulador"
sys.path.insert(0, str(CARPETA))
import generar  # noqa: E402

URL = os.environ.get("DATABASE_URL")
con_base = pytest.mark.skipif(not URL, reason="Falta DATABASE_URL: levanta la base local (ver ml/README.md)")
PATRON = "%" + generar.DOMINIO
# Tablas con usuario_id; vacas se cuenta por creador_id.
POR_USUARIO = [t for t in generar.TABLAS if t not in ("usuarios", "vacas")]


def correr(script, *args):
    r = subprocess.run([sys.executable, str(CARPETA / script), *args],
                       capture_output=True, text=True, encoding="utf-8", timeout=120)
    return r.returncode, r.stdout + r.stderr


def esperado_sin_base(semilla=generar.SEMILLA, ahora=datetime(2026, 12, 18, 9, tzinfo=generar.ZONA)):
    personas = generar.generar(semilla, ahora)
    return {p.email: generar.esperado_de(p) for p in personas}


def test_misma_semilla_mismas_personas_y_cualquier_fecha():
    # Fin de mes, febrero y año bisiesto: las fechas cambian, los ids y conteos no.
    for ahora in ["2027-03-05T06:00", "2028-02-29T23:59", "2027-01-31T12:00", "2027-12-31T00:01"]:
        assert esperado_sin_base() == esperado_sin_base(ahora=datetime.fromisoformat(ahora).replace(tzinfo=generar.ZONA))


def test_nada_en_el_futuro_ni_incoherente():
    ahora = datetime(2027, 1, 31, 6, 30, tzinfo=generar.ZONA)  # temprano: el mediodía de hoy aún no llega
    for p in generar.generar(generar.SEMILLA, ahora):
        for tabla, filas in p.filas.items():
            for f in filas:
                for campo, valor in f.items():
                    if isinstance(valor, datetime):
                        assert valor <= ahora, (p.codigo, tabla, campo)
                    elif campo in ("fecha", "fecha_prestamo", "primera_cuota") and valor:
                        assert valor <= ahora.date() or campo == "primera_cuota", (p.codigo, tabla, campo)
        perfil = p.filas["perfiles_financieros"][0]
        assert (perfil["tipo_ingreso"] == "fecha_fija") == bool(perfil.get("dias_pago")), p.codigo
        for c in p.filas.get("cuentas_personales", []):
            assert c["monto"] % c["cuotas"] == 0 and c["fecha_limite"] >= c["primera_cuota"], p.codigo


def test_los_scripts_no_corren_contra_otra_base(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "postgresql://x:y@base-de-produccion.example.com/fintrack")
    monkeypatch.delenv("SIMULADOR_PERMITIDO", raising=False)
    for script in ("generar.py", "limpiar.py"):
        r = subprocess.run([sys.executable, str(CARPETA / script)], capture_output=True, text=True,
                           encoding="utf-8", timeout=60)
        assert r.returncode != 0 and "no es la base local" in r.stderr and "y@" not in r.stderr, script


def test_otra_semilla_otras_personas():
    assert esperado_sin_base() != esperado_sin_base(semilla=7)


def test_esperado_json_al_dia_con_el_codigo():
    guardado = json.loads((CARPETA / "esperado.json").read_text(encoding="utf-8"))
    assert guardado["semilla"] == generar.SEMILLA
    assert guardado["personas"] == esperado_sin_base()


@pytest.mark.parametrize("url, entorno", [
    ("postgresql://u:p@qa.render.com/fintrack", {}),
    ("host=db.supabase.co dbname=fintrack", {}),
    ("postgresql://u:p@localhost/db?host=prod.example.com", {}),
    ("postgresql://u:p@/db?host=prod.example.com", {}),
    ("postgresql://u:p@localhost/db?hostaddr=10.9.9.9", {}),
    ("host=localhost hostaddr=10.9.9.9 dbname=f", {}),
    ("host=/tmp,prod.example.com dbname=f", {}),
    ("dbname=f", {"PGHOST": "prod.example.com"}),
    ("dbname=f", {"PGHOSTADDR": "10.9.9.9"}),
    ("dbname=f", {"PGSERVICE": "prod"}),
    ("service=prod", {}),
    ("POSTGRES://u:p@[2001:db8::1]/f", {}),
    ("esto no es una url", {}),
])
def test_frena_con_una_base_que_no_es_local(monkeypatch, url, entorno):
    for var in ("PGHOST", "PGHOSTADDR", "PGSERVICE", "SIMULADOR_PERMITIDO"):
        monkeypatch.delenv(var, raising=False)
    for var, valor in entorno.items():
        monkeypatch.setenv(var, valor)
    monkeypatch.setenv("DATABASE_URL", url)
    with pytest.raises(SystemExit, match="no es la base local"):
        generar.url_permitida()


def test_conectar_revisa_el_servidor_real(monkeypatch):
    class Falsa:
        info = type("Info", (), {"host": "prod.example.com"})()
        cerrada = False

        def close(self):
            Falsa.cerrada = True

    monkeypatch.delenv("SIMULADOR_PERMITIDO", raising=False)
    monkeypatch.setattr(generar.psycopg, "connect", lambda url: Falsa())
    with pytest.raises(SystemExit, match="no quedó en la base local"):
        generar.conectar("dbname=f")
    assert Falsa.cerrada


def test_deja_pasar_la_base_local(monkeypatch):
    for var in ("PGHOST", "PGHOSTADDR", "PGSERVICE"):
        monkeypatch.delenv(var, raising=False)
    for url in ["postgresql://u:p@127.0.0.1:5434/fintrack", "postgresql://u:p@localhost/f", "dbname=fintrack"]:
        monkeypatch.setenv("DATABASE_URL", url)
        assert generar.url_permitida() == url


def test_muchas_semillas_respetan_las_reglas_de_la_base():
    ahora = datetime(2027, 2, 28, 23, 59, tzinfo=generar.ZONA)
    for semilla in range(400):
        for p in generar.generar(semilla, ahora):
            for t in p.filas.get("tarjetas", []):
                assert t["deuda_base"] >= 0, semilla
            for tabla, filas in p.filas.items():
                assert all(f.get("monto", 1) > 0 for f in filas), (semilla, tabla)


def test_todo_cae_dentro_de_la_ventana_cualquier_dia_del_anio():
    inicio = datetime(2027, 6, 1, 9, tzinfo=generar.ZONA)
    for d in range(366):  # un año entero, con el 29 de febrero de 2028
        for p in generar.generar(generar.SEMILLA, inicio + generar.timedelta(days=d)):
            desde = p.hoy - generar.timedelta(days=generar.DIAS - 1)
            fuera = [t["fecha"] for t in p.filas["transacciones"] if not desde <= t["fecha"] <= p.hoy]
            assert not fuera, (p.hoy, p.codigo, fuera)


def persona_a_mano():
    p = generar.Persona(generar.np.random.default_rng(0), datetime(2026, 12, 18, 9, tzinfo=generar.ZONA), "x", "A", set())
    p.movimiento("ingreso", 100_000, "Pago", p.dia(5), "freelance")
    return p


def test_esperado_cuenta_bien_los_bordes():
    p = persona_a_mano()
    p.movimiento("gasto", 20_000, "Justo en el borde", p.dia(1), "otros")  # cuenta: hasta 20.000
    p.movimiento("gasto", 20_100, "Pasado del borde", p.dia(1), "otros")
    p.movimiento("gasto", 5_000, "Almuerzo", p.dia(1), "alimentacion", kakeibo="necesidad")
    p.movimiento("gasto", 5_000, "Tinto", p.dia(1), "alimentacion", kakeibo="deseo")
    p.movimiento("gasto", 60_000, "Borrado", p.dia(1), "otros", deleted_at=p.marca(p.dia(1)))
    cargo = p.movimiento("gasto", 10_000, "Cargos del banco · X", p.dia(1), "otros")
    p.fila("ajustes_tarjeta", transaccion_id=cargo["id"])
    e = generar.esperado_de(p)
    assert e["compras_pequenas_sin_necesidad"] == 2  # el borde y el tinto; no el cargo ni el borrado
    assert e["deficit"] is False  # 60.100 vivos frente a 100.000; el borrado de 60.000 no cuenta
    p.movimiento("gasto", 40_000, "Mercado", p.dia(1), "alimentacion")
    assert generar.esperado_de(p)["deficit"] is True


def test_casos_cubiertos_y_coherentes():
    personas = esperado_sin_base()
    assert {p["perfil"] for p in personas.values()} == set("ABCDE")
    casos = set().union(*(p["casos"] for p in personas.values()))
    assert {"fijo", "variable", "una_deuda", "varias_deudas", "deficit", "ahorra", "no_ahorra",
            "datos_incompletos", "sin_permiso", "rechaza_kakeibo"} <= casos
    for email, p in personas.items():
        assert email.endswith(generar.DOMINIO)
        assert p["deficit"] == ("deficit" in p["casos"]), email
        assert p["pago_parcial"] == ("pago_parcial" in p["casos"]), email
        assert (p["deudas_activas"] > 0) == bool({"una_deuda", "varias_deudas"} & set(p["casos"])), email
        assert (p["metas_sin_aportes"] > 0) == ("no_ahorra" in p["casos"] or p["perfil"] == "D"), email
        assert p["deudas_atrasadas"] >= p["pago_parcial"], email


def contar(conn, ids):
    conteos = {}
    for tabla in POR_USUARIO:
        filas = conn.execute(f"SELECT usuario_id::text, count(*) FROM {tabla} WHERE usuario_id = ANY(%s) GROUP BY 1",
                             [ids]).fetchall()
        for uid, n in filas:
            conteos.setdefault(uid, {})[tabla] = n
    for uid, n in conn.execute("SELECT creador_id::text, count(*) FROM vacas WHERE creador_id = ANY(%s) GROUP BY 1",
                               [ids]).fetchall():
        conteos.setdefault(uid, {})["vacas"] = n
    for uid in conn.execute("SELECT id::text FROM usuarios WHERE id = ANY(%s)", [ids]).fetchall():
        conteos.setdefault(uid[0], {})["usuarios"] = 1
    return conteos


@con_base
def test_generar_limpiar_y_repetir(tmp_path):
    codigo, texto = correr("limpiar.py")
    assert codigo == 0, texto
    try:
        revisar_en_la_base(tmp_path)
    finally:
        correr("limpiar.py")


def revisar_en_la_base(tmp_path):
    salida = tmp_path / "esperado.json"
    codigo, texto = correr("generar.py", "--esperado", str(salida))
    assert codigo == 0, texto
    esperado = json.loads(salida.read_text(encoding="utf-8"))["personas"]
    assert esperado == json.loads((CARPETA / "esperado.json").read_text(encoding="utf-8"))["personas"]
    ids = [p["id"] for p in esperado.values()]

    with psycopg.connect(URL, autocommit=True) as conn:
        q = lambda sql, *a: conn.execute(sql, a).fetchone()[0]  # noqa: E731
        primera = contar(conn, ids)
        assert primera == {p["id"]: p["conteos"] for p in esperado.values()}
        assert q("SELECT count(*) FROM transacciones WHERE usuario_id = ANY(%s) AND (fecha > (now() AT TIME ZONE 'America/Bogota')::date OR created_at > now() OR deleted_at > now())", ids) == 0

        # esperado.json contado otra vez, por otro camino: en SQL sobre lo que quedó en la base.
        for email, p in esperado.items():
            uid = p["id"]
            sistema = """SELECT transaccion_id FROM abonos_cuenta WHERE usuario_id = %(u)s UNION ALL
                         SELECT transaccion_id FROM vaca_aportes WHERE usuario_id = %(u)s UNION ALL
                         SELECT transaccion_id FROM ajustes_tarjeta WHERE usuario_id = %(u)s"""
            uno = lambda sql: conn.execute(sql.replace("{sistema}", sistema), {"u": uid}).fetchone()[0]  # noqa: E731
            assert uno(f"""SELECT count(*) FROM transacciones WHERE usuario_id = %(u)s AND tipo = 'gasto'
                           AND deleted_at IS NULL AND monto <= {generar.COMPRA_PEQUENA} AND kakeibo IS DISTINCT FROM 'necesidad'
                           AND id NOT IN ({{sistema}})""") == p["compras_pequenas_sin_necesidad"], email
            assert uno("""SELECT coalesce(sum(monto) FILTER (WHERE tipo = 'gasto'), 0) > coalesce(sum(monto) FILTER (WHERE tipo = 'ingreso'), 0)
                          FROM transacciones WHERE usuario_id = %(u)s AND deleted_at IS NULL""") == p["deficit"], email
            assert uno("""SELECT EXISTS (SELECT 1 FROM abonos_cuenta a JOIN cuentas_personales c ON c.id = a.cuenta_id
                          WHERE a.usuario_id = %(u)s AND a.monto < c.monto / c.cuotas)""") == p["pago_parcial"], email
            assert uno("""SELECT (SELECT count(*) FROM cuentas_personales WHERE usuario_id = %(u)s AND tipo = 'por_pagar' AND saldada_at IS NULL)
                          + (SELECT count(*) FROM tarjetas WHERE usuario_id = %(u)s AND deleted_at IS NULL AND deuda_base > 0)""") == p["deudas_activas"], email
            assert uno("""SELECT count(*) FROM vacas v WHERE v.creador_id = %(u)s AND v.personal
                          AND NOT EXISTS (SELECT 1 FROM vaca_aportes a WHERE a.vaca_id = v.id AND a.deleted_at IS NULL)""") == p["metas_sin_aportes"], email
            assert uno("""SELECT count(*) FROM cuentas_personales c
                          WHERE c.usuario_id = %(u)s AND c.saldada_at IS NULL
                            AND coalesce((SELECT sum(a.monto) FROM abonos_cuenta a WHERE a.cuenta_id = c.id), 0)
                                < c.monto / c.cuotas * (SELECT count(*) FROM generate_series(0, c.cuotas - 1) j
                                  WHERE (c.primera_cuota + make_interval(months => j))::date
                                        <= (now() AT TIME ZONE 'America/Bogota')::date)""") == p["deudas_atrasadas"], email
            etiquetados = uno("""SELECT count(*) FILTER (WHERE kakeibo IS NOT NULL)::float / greatest(count(*), 1)
                                 FROM transacciones WHERE usuario_id = %(u)s AND tipo = 'gasto'""")
            assert etiquetados < 0.4, email

        # Kakeibo y emoción con poca cobertura; los gastos de WhatsApp sin ninguno de los dos.
        gastos = q("SELECT count(*) FROM transacciones WHERE tipo = 'gasto' AND usuario_id = ANY(%s)", ids)
        con_kakeibo = q("SELECT count(*) FROM transacciones WHERE kakeibo IS NOT NULL AND usuario_id = ANY(%s)", ids)
        con_emocion = q("SELECT count(*) FROM transacciones WHERE emocion IS NOT NULL AND usuario_id = ANY(%s)", ids)
        assert 0 < con_kakeibo < gastos * 0.4 and 0 < con_emocion < gastos * 0.4
        whatsapp = [i for p in esperado.values() for i in p["gastos_whatsapp"]]
        assert whatsapp and q("""SELECT count(*) FROM transacciones WHERE id = ANY(%s::uuid[])
                                 AND tipo = 'gasto' AND kakeibo IS NULL AND emocion IS NULL""", whatsapp) == len(whatsapp)
        rechaza = esperado[f"sim-a1{generar.DOMINIO}"]["id"]
        assert q("SELECT count(*) FROM transacciones WHERE usuario_id = %s AND kakeibo IS NOT NULL", rechaza) == 0

        # Gastos del sistema ligados, compras del atajo, borrados y cuentas sin bienvenida.
        for tabla, descripcion in [("abonos_cuenta", "Abono a %"), ("vaca_aportes", "Aporte a la meta %"),
                                   ("ajustes_tarjeta", "Cargos del banco · %")]:
            n = q(f"""SELECT count(*) FROM {tabla} x JOIN transacciones t ON t.id = x.transaccion_id
                      WHERE x.usuario_id = ANY(%s) AND t.tipo = 'gasto' AND t.monto = abs(x.{'diferencia' if tabla == 'ajustes_tarjeta' else 'monto'})
                      AND t.descripcion LIKE %s""", ids, descripcion)
            assert n > 0 and n == q(f"SELECT count(*) FROM {tabla} WHERE usuario_id = ANY(%s)", ids), tabla
        assert q("""SELECT count(*) FROM pagos_por_confirmar p JOIN transacciones t ON t.id = p.transaccion_id
                    WHERE p.usuario_id = ANY(%s) AND p.estado = 'confirmado'""", ids) > 0
        assert q("SELECT count(*) FROM transacciones WHERE deleted_at IS NOT NULL AND usuario_id = ANY(%s)", ids) > 0
        assert q("SELECT count(*) FROM perfiles_financieros WHERE deudas_declaradas IS NULL AND usuario_id = ANY(%s)", ids) > 0
        assert q("SELECT bool_and(personal) FROM vacas WHERE creador_id = ANY(%s)", ids)
        vacas = [v for (v,) in conn.execute("SELECT id FROM vacas WHERE creador_id = ANY(%s)", [ids]).fetchall()]

        codigo, texto = correr("generar.py", "--esperado", str(salida))
        assert codigo != 0 and "limpiar.py" in texto  # no se duplica encima de lo que ya hay

        codigo, texto = correr("limpiar.py")
        assert codigo == 0, texto
        assert contar(conn, ids) == {}
        assert q("SELECT count(*) FROM vacas WHERE id = ANY(%s)", vacas) == 0
        assert q("SELECT count(*) FROM usuarios WHERE email LIKE %s", PATRON) == 0

        codigo, texto = correr("generar.py", "--esperado", str(salida))
        assert codigo == 0, texto
        assert contar(conn, ids) == primera  # mismas personas, mismos ids, mismos conteos


@con_base
def test_limpiar_no_toca_metas_con_personas_reales(tmp_path):
    """Una vaca compartida entre un simulado y alguien de fuera sobrevive a limpiar.py."""
    assert correr("limpiar.py")[0] == 0
    codigo, texto = correr("generar.py", "--esperado", str(tmp_path / "e.json"))
    assert codigo == 0, texto
    with psycopg.connect(URL, autocommit=True) as conn:
        otro = conn.execute("INSERT INTO usuarios (email, password_hash) VALUES (%s, 'x') RETURNING id",
                            [f"otro-{uuid.uuid4().hex}@cuenta-test.fintrack.test"]).fetchone()[0]
        vaca = None
        try:
            vaca = conn.execute("""SELECT v.id FROM vacas v JOIN usuarios u ON u.id = v.creador_id
                                   WHERE u.email LIKE %s LIMIT 1""", [PATRON]).fetchone()[0]
            conn.execute("INSERT INTO vaca_miembros (vaca_id, usuario_id) VALUES (%s, %s)", [vaca, otro])
            codigo, texto = correr("limpiar.py")
            assert codigo == 0, texto
            assert conn.execute("SELECT count(*) FROM vacas WHERE id = %s", [vaca]).fetchone()[0] == 1
        finally:
            conn.execute("DELETE FROM usuarios WHERE id = %s", [otro])
            conn.execute("DELETE FROM vacas WHERE id = %s", [vaca])
            correr("limpiar.py")
