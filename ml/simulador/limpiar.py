"""Borra todo lo que creó el simulador (B15-3): solo cuentas del dominio de prueba.

Solo corre contra la base local (o QA con SIMULADOR_PERMITIDO=1). Primero borra las metas y vacas
creadas por simulados donde no hay nadie más (como deleteAccount en
backend/src/repositories/account.repository.js): vacas.creador_id es ON DELETE SET NULL y
sin este paso quedarían huérfanas. Lo demás cae solo por ON DELETE CASCADE al borrar usuarios.

Uso: python ml/simulador/limpiar.py
"""

import sys

import psycopg

from generar import DOMINIO, conectar, url_permitida

PATRON = "%" + DOMINIO  # el dominio no trae _ ni %, que en LIKE son comodines


def limpiar(url):
    with conectar(url) as conn:  # una sola transacción: nunca queda un borrado a medias
        vacas = conn.execute(
            """DELETE FROM vacas v
               WHERE (v.creador_id IN (SELECT id FROM usuarios WHERE email LIKE %(p)s)
                      -- Nadie de fuera: ni miembro ni con aportes (aunque ya se haya salido).
                      AND NOT EXISTS (SELECT 1 FROM vaca_miembros m JOIN usuarios u ON u.id = m.usuario_id
                                      WHERE m.vaca_id = v.id AND u.email NOT LIKE %(p)s)
                      AND NOT EXISTS (SELECT 1 FROM vaca_aportes a
                                      WHERE a.vaca_id = v.id AND (a.usuario_id IS NULL OR a.usuario_id NOT IN
                                            (SELECT id FROM usuarios WHERE email LIKE %(p)s))))""",
            {"p": PATRON},
        ).rowcount
        usuarios = conn.execute("DELETE FROM usuarios WHERE email LIKE %s", [PATRON]).rowcount
    return usuarios, vacas


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        usuarios, vacas = limpiar(url_permitida())
    except psycopg.Error as error:
        sys.exit(f"No se pudo limpiar ({type(error).__name__}, SQLSTATE {getattr(error, 'sqlstate', None)}).")
    print(f"Listo: {usuarios} usuarios simulados y {vacas} metas borrados.")


if __name__ == "__main__":
    main()
