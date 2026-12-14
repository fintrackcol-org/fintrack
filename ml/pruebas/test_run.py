"""Prueba de ml/run.py contra la base local (docker compose up -d db)."""

import os
import subprocess
import sys
import uuid
from pathlib import Path

import psycopg
import pytest

RUN = Path(__file__).resolve().parents[1] / "run.py"
URL = os.environ.get("DATABASE_URL")


@pytest.mark.skipif(not URL, reason="Falta DATABASE_URL: levanta la base local (ver ml/README.md)")
def test_corre_primer_nivel_en_orden_y_no_entra_a_subcarpetas(tmp_path):
    tabla = f"prueba_run_{uuid.uuid4().hex[:8]}"
    (tmp_path / "02_b.sql").write_text(f"INSERT INTO {tabla} (archivo) VALUES ('02');")
    # Con BOM, como lo guardan algunos editores de Windows.
    (tmp_path / "01_a.sql").write_text(f"INSERT INTO {tabla} (archivo) VALUES ('01');", encoding="utf-8-sig")
    (tmp_path / "sub").mkdir()
    (tmp_path / "sub" / "00_c.sql").write_text(f"INSERT INTO {tabla} (archivo) VALUES ('sub');")

    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute(f"CREATE TABLE {tabla} (orden serial, archivo text)")
        try:
            salida = subprocess.run(
                [sys.executable, str(RUN), str(tmp_path)],
                capture_output=True, text=True, check=True,
            ).stdout
            filas = [f for (f,) in conn.execute(f"SELECT archivo FROM {tabla} ORDER BY orden")]
        finally:
            conn.execute(f"DROP TABLE {tabla}")

    assert filas == ["01", "02"]
    assert [linea.split("\t")[0] for linea in salida.splitlines()] == ["01_a.sql", "02_b.sql"]
