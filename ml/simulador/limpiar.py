"""Borra todo lo que creó el simulador (B15-3): solo cuentas del dominio de prueba.

Primero borra las metas y vacas donde solo hay simulados (como deleteAccount en
backend/src/repositories/account.repository.js): vacas.creador_id es ON DELETE SET NULL y
sin este paso quedarían huérfanas. Lo demás cae solo por ON DELETE CASCADE al borrar usuarios.

Uso: python ml/simulador/limpiar.py
"""

import os
import sys

import psycopg

from generar import DOMINIO

PATRON = "%" + DOMINIO  # el dominio no trae _ ni %, que en LIKE son comodines


def limpiar(url):
    with psycopg.connect(url) as conn:  # una sola transacción
        vacas = conn.execute(
            """DELETE FROM vacas v
               WHERE (v.creador_id IN (SELECT id FROM usuarios WHERE email LIKE %(p)s)
                      OR EXISTS (SELECT 1 FROM vaca_miembros m JOIN usuarios u ON u.id = m.usuario_id
                                 WHERE m.vaca_id = v.id AND u.email LIKE %(p)s))
                 AND NOT EXISTS (SELECT 1 FROM vaca_miembros m JOIN usuarios u ON u.id = m.usuario_id
                                 WHERE m.vaca_id = v.id AND u.email NOT LIKE %(p)s)""",
            {"p": PATRON},
        ).rowcount
        usuarios = conn.execute("DELETE FROM usuarios WHERE email LIKE %s", [PATRON]).rowcount
    return usuarios, vacas


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("Falta DATABASE_URL (ver ml/README.md).")
    try:
        usuarios, vacas = limpiar(url)
    except psycopg.Error as error:
        sys.exit(f"No se pudo limpiar ({type(error).__name__}, SQLSTATE {getattr(error, 'sqlstate', None)}).")
    print(f"Listo: {usuarios} usuarios simulados y {vacas} metas borrados.")


if __name__ == "__main__":
    main()
