"""Pruebas del simulador (B15-3). Las de base usan la base local (docker compose up -d db)."""

import json
import os
import subprocess
import sys
from datetime import date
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


def esperado_sin_base(semilla=generar.SEMILLA, hoy=date(2026, 12, 18)):
    personas = generar.generar(semilla, hoy)
    return {p.email: generar.esperado_de(p) for p in personas}


def test_misma_semilla_mismas_personas_y_cualquier_fecha():
    assert esperado_sin_base() == esperado_sin_base(hoy=date(2027, 3, 5))


def test_otra_semilla_otras_personas():
    assert esperado_sin_base() != esperado_sin_base(semilla=7)


def test_esperado_json_al_dia_con_el_codigo():
    guardado = json.loads((CARPETA / "esperado.json").read_text(encoding="utf-8"))
    assert guardado["semilla"] == generar.SEMILLA
    assert guardado["personas"] == esperado_sin_base()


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
    correr("limpiar.py")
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
    correr("limpiar.py")


@con_base
def test_limpiar_no_toca_metas_con_personas_reales(tmp_path):
    """Una vaca compartida entre un simulado y alguien de fuera sobrevive a limpiar.py."""
    correr("limpiar.py")
    codigo, texto = correr("generar.py", "--esperado", str(tmp_path / "e.json"))
    assert codigo == 0, texto
    with psycopg.connect(URL, autocommit=True) as conn:
        otro = conn.execute("""INSERT INTO usuarios (email, password_hash) VALUES ('otro@cuenta-test.fintrack.test', 'x')
                               RETURNING id""").fetchone()[0]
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
