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

pytestmark = pytest.mark.skipif(not URL, reason="Falta DATABASE_URL: levanta la base local (ver ml/README.md)")


def correr(carpeta):
    return subprocess.run([sys.executable, str(RUN), str(carpeta)], capture_output=True, text=True)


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


def test_corre_primer_nivel_en_orden_y_no_entra_a_subcarpetas(tmp_path, tabla):
    nombre, filas = tabla
    (tmp_path / "02_b.sql").write_text(f"INSERT INTO {nombre} (archivo) VALUES ('02');")
    # Con BOM, como lo guardan algunos editores de Windows.
    (tmp_path / "01_a.sql").write_text(f"INSERT INTO {nombre} (archivo) VALUES ('01');", encoding="utf-8-sig")
    (tmp_path / "03_c.SQL").write_text(f"INSERT INTO {nombre} (archivo) VALUES ('03');")
    (tmp_path / "sub").mkdir()
    (tmp_path / "sub" / "00_c.sql").write_text(f"INSERT INTO {nombre} (archivo) VALUES ('sub');")

    salida = correr(tmp_path)

    assert salida.returncode == 0, salida.stderr
    assert filas() == ["01", "02", "03"]
    assert [linea.split("\t")[0] for linea in salida.stdout.splitlines()] == ["01_a.sql", "02_b.sql", "03_c.SQL"]


def test_cuenta_filas_de_todas_las_sentencias(tmp_path, tabla):
    nombre, _ = tabla
    (tmp_path / "01.sql").write_text(
        f"INSERT INTO {nombre} (archivo) VALUES ('a'), ('b');\nINSERT INTO {nombre} (archivo) VALUES ('c');"
    )

    salida = correr(tmp_path)

    assert salida.stdout.split("\t")[1] == "3 filas"


def test_si_un_archivo_falla_deshace_ese_archivo_y_se_detiene_sin_mostrar_datos(tmp_path, tabla):
    nombre, filas = tabla
    (tmp_path / "01.sql").write_text(f"INSERT INTO {nombre} (archivo) VALUES ('dato-privado');")
    # La segunda sentencia choca con la única: el detalle de Postgres traería el valor.
    (tmp_path / "02.sql").write_text(
        f"INSERT INTO {nombre} (archivo) VALUES ('parcial');\nINSERT INTO {nombre} (archivo) VALUES ('dato-privado');"
    )
    (tmp_path / "03.sql").write_text(f"INSERT INTO {nombre} (archivo) VALUES ('03');")

    salida = correr(tmp_path)

    assert salida.returncode != 0
    assert filas() == ["dato-privado"]  # 01 quedó, 02 se deshizo entero, 03 no corrió
    assert "02.sql" in salida.stderr
    assert "dato-privado" not in salida.stdout + salida.stderr


def test_carpeta_inexistente_falla(tmp_path):
    salida = correr(tmp_path / "no_existe")

    assert salida.returncode != 0
    assert "No existe la carpeta" in salida.stderr
