"""Pruebas de ml/run.py contra la base local (docker compose up -d db)."""

import os
import subprocess
import sys
import uuid
from pathlib import Path

import psycopg
import pytest

RUN = Path(__file__).resolve().parents[1] / "run.py"
URL = os.environ.get("DATABASE_URL")
con_base = pytest.mark.skipif(not URL, reason="Falta DATABASE_URL: levanta la base local (ver ml/README.md)")


def correr(carpeta, env=None):
    return subprocess.run(
        [sys.executable, str(RUN), str(carpeta)],
        capture_output=True, text=True, encoding="utf-8", env=env, timeout=60,
    )


def escribir(ruta, texto, encoding="utf-8"):
    ruta.write_text(texto, encoding=encoding)


@pytest.fixture
def tabla():
    """Tabla temporal con una columna única para registrar qué archivos corrieron."""
    nombre = f"prueba_run_{uuid.uuid4().hex[:8]}"
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(f"CREATE TABLE {nombre} (orden serial, archivo text UNIQUE)")
        try:
            yield nombre, lambda: [f for (f,) in conn.execute(f"SELECT archivo FROM {nombre} ORDER BY orden")]
        finally:
            conn.execute(f"DROP TABLE {nombre}")


@con_base
def test_corre_primer_nivel_en_orden_y_no_entra_a_subcarpetas(tmp_path, tabla):
    nombre, filas = tabla
    insertar = lambda valor: f"INSERT INTO {nombre} (archivo) VALUES ('{valor}');"
    escribir(tmp_path / "02_b.sql", insertar("02_b"))
    escribir(tmp_path / "01_a.sql", insertar("01_a"), encoding="utf-8-sig")  # con BOM, como en Windows
    escribir(tmp_path / "01_B.sql", insertar("01_B"))  # mayúscula: mismo orden en todos los sistemas
    escribir(tmp_path / "03_c.SQL", insertar("03_c"))
    escribir(tmp_path / ".oculto.sql", insertar("oculto"))
    escribir(tmp_path / "~01.sql", insertar("temporal"))
    (tmp_path / "x.sql").mkdir()  # carpeta con nombre de .sql: se ignora
    (tmp_path / "sub").mkdir()
    escribir(tmp_path / "sub" / "00_c.sql", insertar("sub"))

    salida = correr(tmp_path)

    assert salida.returncode == 0, salida.stderr
    assert filas() == ["01_B", "01_a", "02_b", "03_c"]
    assert [linea.split("\t")[0] for linea in salida.stdout.splitlines()] == [
        "01_B.sql", "01_a.sql", "02_b.sql", "03_c.SQL"
    ]


@con_base
def test_cuenta_filas_de_todas_las_sentencias(tmp_path, tabla):
    nombre, _ = tabla
    escribir(
        tmp_path / "01.sql",
        f"CREATE TEMP TABLE t (a int);\n"
        f"INSERT INTO {nombre} (archivo) VALUES ('a'), ('b');\nINSERT INTO {nombre} (archivo) VALUES ('c');\n"
        f"CREATE TEMP TABLE u (a int);",
    )

    salida = correr(tmp_path)

    assert salida.returncode == 0, salida.stderr
    assert salida.stdout.split("\t")[1] == "3 filas"


@con_base
def test_si_un_archivo_falla_deshace_ese_archivo_y_se_detiene_sin_mostrar_datos(tmp_path, tabla):
    nombre, filas = tabla
    escribir(tmp_path / "01.sql", f"INSERT INTO {nombre} (archivo) VALUES ('dato-privado');")
    # Postgres pone el valor en el mensaje del error de conversión: no debe salir en pantalla.
    escribir(
        tmp_path / "02.sql",
        f"INSERT INTO {nombre} (archivo) VALUES ('parcial');\nSELECT archivo::int FROM {nombre};",
    )
    escribir(tmp_path / "03.sql", f"INSERT INTO {nombre} (archivo) VALUES ('03');")

    salida = correr(tmp_path)

    assert salida.returncode != 0
    assert filas() == ["dato-privado"]  # 01 quedó, 02 se deshizo entero, 03 no corrió
    assert "02.sql" in salida.stderr
    assert "SQLSTATE 22P02" in salida.stderr
    assert "dato-privado" not in salida.stdout + salida.stderr


@con_base
def test_archivo_que_no_esta_en_utf8_falla_claro(tmp_path):
    (tmp_path / "01.sql").write_bytes("SELECT 'año';".encode("cp1252"))

    salida = correr(tmp_path)

    assert salida.returncode != 0
    assert "no está guardado en UTF-8" in salida.stderr
    assert "Traceback" not in salida.stderr


@con_base
def test_carpeta_inexistente_falla(tmp_path):
    salida = correr(tmp_path / "no_existe")

    assert salida.returncode != 0
    assert "No existe la carpeta" in salida.stderr


@con_base
def test_carpeta_sin_sql_avisa(tmp_path):
    salida = correr(tmp_path)

    assert salida.returncode == 0
    assert "No hay archivos .sql" in salida.stdout


# Estas dos no necesitan la base, así que corren siempre.
def test_sin_database_url_falla(tmp_path):
    env = {k: v for k, v in os.environ.items() if k != "DATABASE_URL"}

    salida = correr(tmp_path, env=env)

    assert salida.returncode != 0
    assert "Falta DATABASE_URL" in salida.stderr


def test_url_mal_escrita_no_muestra_la_contrasena(tmp_path):
    escribir(tmp_path / "01.sql", "SELECT 1;")
    # Un % suelto en la contraseña: el error de psycopg repetiría ese pedazo de la URL.
    env = {**os.environ, "DATABASE_URL": "postgresql://fintrack:Clave%ZZSecreta@127.0.0.1/x"}

    salida = correr(tmp_path, env=env)

    assert salida.returncode != 0
    assert "No se pudo conectar" in salida.stderr
    assert "Secreta" not in salida.stdout + salida.stderr
