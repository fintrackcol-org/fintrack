"""Ejecutor de SQL de machine learning.

Corre los archivos .sql del primer nivel de una carpeta, en orden de nombre,
cada uno en su propia transacción, contra la base de DATABASE_URL.
Solo imprime el nombre del archivo, las filas afectadas y los segundos: nunca filas.

Uso: python ml/run.py [carpeta]   (por defecto ml/sql)
"""

import os
import sys
import time
from pathlib import Path

import psycopg


def main() -> None:
    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("Falta DATABASE_URL (ver ml/README.md).")

    carpeta = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / "sql"
    # glob("*.sql") no entra a subcarpetas.
    archivos = sorted(p for p in carpeta.glob("*.sql") if p.is_file())

    with psycopg.connect(url, autocommit=True) as conn:
        for archivo in archivos:
            inicio = time.monotonic()
            # Si el archivo falla, se deshace solo su transacción y el ejecutor se detiene.
            # utf-8-sig: acepta archivos con BOM, como los que guarda PowerShell o el Bloc de notas.
            with conn.transaction():
                filas = conn.execute(archivo.read_text(encoding="utf-8-sig")).rowcount
            print(f"{archivo.name}\t{filas} filas\t{time.monotonic() - inicio:.2f} s")


if __name__ == "__main__":
    main()
