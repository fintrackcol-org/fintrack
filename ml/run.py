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


def filas_afectadas(cur: psycopg.Cursor) -> int:
    """Suma las filas de todas las sentencias del archivo (rowcount es -1 si no aplica)."""
    total = max(cur.rowcount, 0)
    while cur.nextset():
        total += max(cur.rowcount, 0)
    return total


def main() -> None:
    # En Windows, la salida redirigida no aguanta letras fuera de cp1252 («FALLÓ», tildes en nombres).
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")

    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("Falta DATABASE_URL (ver ml/README.md).")

    carpeta = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / "sql"
    if not carpeta.is_dir():
        sys.exit(f"No existe la carpeta {carpeta}.")
    # Solo el primer nivel; .sql sin importar mayúsculas; sin ocultos ni temporales de editores.
    # Se ordena por el texto del nombre para que el orden sea igual en Windows, Mac y Linux.
    archivos = sorted(
        (p for p in carpeta.iterdir()
         if p.is_file() and p.suffix.lower() == ".sql" and not p.name.startswith((".", "~"))),
        key=lambda p: p.name,
    )
    if not archivos:
        print(f"No hay archivos .sql en {carpeta}.")
        return

    try:
        conn = psycopg.connect(url, autocommit=True)
    except (psycopg.Error, ValueError) as error:
        # Sin el texto del error: puede traer pedazos de DATABASE_URL, contraseña incluida.
        sys.exit(f"No se pudo conectar a la base ({type(error).__name__}). Revisa DATABASE_URL y que la base esté arriba.")

    with conn:
        for archivo in archivos:
            inicio = time.monotonic()
            try:
                # utf-8-sig: acepta archivos con BOM, como los que guarda PowerShell o el Bloc de notas.
                sql = archivo.read_text(encoding="utf-8-sig")
                # Si el archivo falla, se deshace solo su transacción y el ejecutor se detiene.
                with conn.transaction(), conn.cursor() as cur:
                    cur.execute(sql)
                    filas = filas_afectadas(cur)
            except UnicodeDecodeError:
                sys.exit(f"{archivo.name}\tFALLÓ: no está guardado en UTF-8.")
            except OSError as error:
                sys.exit(f"{archivo.name}\tFALLÓ: no se pudo leer ({type(error).__name__}).")
            except psycopg.Error as error:
                # Solo el tipo y el código: el mensaje de Postgres puede traer valores de filas.
                # Sin código (sqlstate) el error es de psycopg y su texto no trae datos.
                motivo = f"SQLSTATE {error.sqlstate}" if error.sqlstate else str(error)
                sys.exit(f"{archivo.name}\tFALLÓ: {type(error).__name__} ({motivo})")
            print(f"{archivo.name}\t{filas} filas\t{time.monotonic() - inicio:.2f} s")


if __name__ == "__main__":
    main()
