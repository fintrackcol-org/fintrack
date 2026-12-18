"""Simulador de usuarios de Rinde (B15-3).

Crea en la base local personas falsas pero realistas (perfiles A a E del estudio) con sus
movimientos, deudas, tarjetas, metas y compras del atajo, para probar la tubería nocturna sin
tocar datos de nadie. La misma semilla crea siempre las mismas personas, con los mismos ids.

Escribe también esperado.json: lo que cada persona debe dar (B15-4, B15-5 y B15-9 lo usan).

Uso: python ml/simulador/generar.py [--semilla 42] [--esperado ruta]
Se borra todo con: python ml/simulador/limpiar.py
"""

import argparse
import hashlib
import json
import os
import sys
import uuid
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path

import numpy as np
import psycopg

# Dominio reservado para pruebas (RFC 2606): nunca es el correo de una persona real.
DOMINIO = "@simulador.rinde.test"
SEMILLA = 42
DIAS = 90  # historia de cada persona
COMPRA_PEQUENA = 20_000  # COP: hasta aquí es una «compra pequeña» en esperado.json
ESPERADO = Path(__file__).with_name("esperado.json")
ZONA = timezone(timedelta(hours=-5))  # Bogotá, sin horario de verano
ALFABETO_CODIGO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # el de vacas.service.js

# Perfiles del estudio. ingreso: COP al mes; gastos_dia: compras promedio por día;
# gasto_vs_ingreso: cuánto gasta frente a lo que le entra; kakeibo/emocion: probabilidad de etiquetar.
PERFILES = {
    "A": dict(nombre="universitario con ingresos variables", ingreso=1_200_000, gastos_dia=2.2,
              gasto_vs_ingreso=0.95, kakeibo=0.15, emocion=0.10),
    "B": dict(nombre="primer salario", ingreso=2_600_000, gastos_dia=1.6,
              gasto_vs_ingreso=0.80, kakeibo=0.25, emocion=0.10),
    "C": dict(nombre="con deudas", ingreso=2_200_000, gastos_dia=1.8,
              gasto_vs_ingreso=0.90, kakeibo=0.10, emocion=0.15),
    "D": dict(nombre="quiere ahorrar", ingreso=3_000_000, gastos_dia=1.2,
              gasto_vs_ingreso=0.65, kakeibo=0.35, emocion=0.20),
    "E": dict(nombre="desorganizado", ingreso=1_800_000, gastos_dia=3.0,
              gasto_vs_ingreso=0.92, kakeibo=0.05, emocion=0.05),
}

# Dos personas por perfil; entre todas cubren los casos de la noche (CONTRATOS_Y_CATALOGOS §9):
# fijo, variable, una y varias deudas, déficit, ahorra y no ahorra, datos incompletos, sin permiso
# y rechaza Kakeibo. Los casos de B20-13 (apaga Rin, Gratis, prueba, Premium, vencido) quedan fuera.
PERSONAS = [
    ("a1", "A", {"variable", "deficit", "rechaza_kakeibo"}),
    ("a2", "A", {"variable", "datos_incompletos"}),
    ("b1", "B", {"fijo", "ahorra"}),
    ("b2", "B", {"fijo", "sin_permiso", "una_deuda"}),
    ("c1", "C", {"fijo", "una_deuda", "pago_parcial"}),
    ("c2", "C", {"variable", "varias_deudas", "pago_parcial", "deficit"}),
    ("d1", "D", {"fijo", "ahorra"}),
    ("d2", "D", {"variable", "no_ahorra"}),
    ("e1", "E", {"variable", "no_ahorra", "datos_incompletos", "deficit"}),
    ("e2", "E", {"fijo", "sin_permiso", "no_ahorra", "varias_deudas"}),
]

# Compras del día a día: categoría, monto típico (COP), si es pequeña, y el Kakeibo más probable.
COMPRAS = [
    ("alimentacion", "Almuerzo", 14_000, "necesidad"),
    ("alimentacion", "Mercado", 85_000, "necesidad"),
    ("alimentacion", "Tinto y pan", 4_500, "deseo"),
    ("transporte", "Bus", 3_200, "necesidad"),
    ("transporte", "Taxi", 15_000, "imprevisto"),
    ("entretenimiento", "Cine", 18_000, "cultura"),
    ("entretenimiento", "Salida con amigos", 45_000, "deseo"),
    ("ropa_accesorios", "Ropa", 90_000, "deseo"),
    ("salud", "Droguería", 22_000, "imprevisto"),
    ("tecnologia", "Recarga del celular", 10_000, "necesidad"),
    ("otros", "Tienda", 7_000, "deseo"),
]
KAKEIBO = ["necesidad", "deseo", "cultura", "imprevisto"]
EMOCIONES = ["valio_la_pena", "normal", "no_lo_necesitaba", "me_arrepiento"]
COMERCIOS_ATAJO = ["Supermercado", "Tienda en línea", "Plataforma de música", "Restaurante"]


class Persona:
    """Lo que se va a insertar de una persona y lo que se espera de ella."""

    def __init__(self, rng, hoy, codigo, perfil, casos):
        self.rng, self.hoy, self.codigo, self.perfil, self.casos = rng, hoy, codigo, perfil, casos
        self.id = nuevo_id(rng)
        self.email = f"sim-{codigo}{DOMINIO}"
        self.filas = {}  # tabla -> lista de dicts
        self.whatsapp = []  # ids de gastos «de WhatsApp» (aún no hay columna canal: B18-6)
        self.pago_parcial = False

    def fila(self, tabla, **valores):
        self.filas.setdefault(tabla, []).append(valores)
        return valores

    def dia(self, atras):
        return self.hoy - timedelta(days=int(atras))

    def movimiento(self, tipo, monto, descripcion, fecha, categoria, **extra):
        return self.fila(
            "transacciones", id=nuevo_id(self.rng), usuario_id=self.id, categoria=categoria,
            monto=pesos(monto), descripcion=descripcion, tipo=tipo, fecha=fecha, origen="manual",
            created_at=marca(fecha), **extra,
        )


def nuevo_id(rng):
    return uuid.UUID(bytes=rng.bytes(16), version=4)


def pesos(valor):
    """A pesos enteros, nunca menos de 100 (la base pide monto > 0)."""
    return max(100, int(round(float(valor), -2)))


def marca(fecha):
    return datetime.combine(fecha, time(12), ZONA)


def armar(rng, hoy, codigo, perfil, casos):
    p = Persona(rng, hoy, codigo, perfil, casos)
    datos = PERFILES[perfil]
    incompletos = "datos_incompletos" in casos
    creada = marca(p.dia(DIAS + 5))

    p.fila("usuarios", id=p.id, email=p.email, nombre=f"Simulado {codigo.upper()}",
           # No es un hash válido: nadie puede entrar con estas cuentas.
           password_hash="!simulado-sin-acceso", email_verificado_at=creada, created_at=creada)

    # Bienvenida: las cuentas con datos incompletos no tienen las respuestas nuevas (parche 044).
    deudas = (["prestamo_informal", "tarjeta", "cuotas"] if "varias_deudas" in casos
              else ["cuotas"] if "una_deuda" in casos else ["ninguna"])
    p.fila("perfiles_financieros", usuario_id=p.id,
           tipo_ingreso=None if incompletos else ("fecha_fija" if "fijo" in casos else "sin_fecha"),
           saldo_inicial=None if incompletos else pesos(datos["ingreso"] * rng.uniform(0.05, 0.4)),
           saldo_at=None if incompletos else creada,
           bienvenida_at=None if incompletos else creada,
           deudas_declaradas=None if incompletos else deudas,
           que_mejorar=None if incompletos else ("ahorro" if perfil == "D" else "deudas" if perfil == "C" else "gastos"),
           te_alcanza=None if incompletos else ("casi_nunca" if "deficit" in casos else "a_veces" if perfil in "AE" else "si"))

    total_ingresos = sum(m["monto"] for m in ingresos_de(p, datos, rng))
    deudas_de(p, rng)
    metas_de(p, rng)
    atajo_de(p, rng)
    compras_de(p, datos, rng, total_ingresos)  # al final: completa el gasto que le toca al perfil
    return p


def ingresos_de(p, datos, rng):
    if "datos_incompletos" in p.casos:  # anota gastos, pero nunca dijo de dónde le entra la plata
        return [p.movimiento("ingreso", datos["ingreso"] * rng.uniform(0.3, 0.6), "Me pagaron",
                             p.dia(rng.integers(10, 60)), "otros_ingresos")]
    if "fijo" in p.casos:
        quincenal = rng.random() < 0.5
        fuente = p.fila("fuentes_ingreso", id=nuevo_id(rng), usuario_id=p.id, nombre="Sueldo", tipo="sueldo",
                        frecuencia="quincenal" if quincenal else "mensual",
                        dias_pago=[15, 30] if quincenal else [30], monto_dicho=pesos(datos["ingreso"]),
                        monto_bajo=None, monto_alto=None, es_fijo=True)
        paso = 15 if quincenal else 30
        monto = datos["ingreso"] / (2 if quincenal else 1)
        return [p.movimiento("ingreso", monto, "Sueldo", p.dia(atras), "salario", fuente_id=fuente["id"])
                for atras in range(paso - 1, DIAS, paso)]
    # Variable: pagos sueltos de proyectos o del día a día, con montos que cambian mucho.
    tipo = "proyectos" if p.perfil in "AC" else "diario"
    fuente = p.fila("fuentes_ingreso", id=nuevo_id(rng), usuario_id=p.id, nombre="Trabajos", tipo=tipo,
                    frecuencia="irregular", dias_pago=[], monto_dicho=None,
                    monto_bajo=pesos(datos["ingreso"] * 0.5), monto_alto=pesos(datos["ingreso"] * 1.5),
                    es_fijo=False)
    pagos = int(rng.integers(5, 12))
    montos = rng.dirichlet(np.ones(pagos)) * datos["ingreso"] * DIAS / 30 * rng.uniform(0.7, 1.2)
    return [p.movimiento("ingreso", m, "Pago de un trabajo", p.dia(rng.integers(0, DIAS)),
                         "freelance", fuente_id=fuente["id"]) for m in montos]


def compras_de(p, datos, rng, total_ingresos):
    deficit = "deficit" in p.casos
    meta = total_ingresos * (1.25 if deficit else datos["gasto_vs_ingreso"])
    sin_kakeibo = "rechaza_kakeibo" in p.casos
    gastado = sum(t["monto"] for t in p.filas.get("transacciones", []) if t["tipo"] == "gasto")
    for atras in range(DIAS):
        for _ in range(rng.poisson(datos["gastos_dia"])):
            if gastado + 150_000 >= meta:  # margen para no pasarse con una compra grande
                break
            categoria, descripcion, tipico, kakeibo_tipico = COMPRAS[rng.integers(len(COMPRAS))]
            monto = pesos(tipico * rng.lognormal(0, 0.35))
            whatsapp = rng.random() < 0.15
            etiqueta = not whatsapp and not sin_kakeibo and rng.random() < datos["kakeibo"]
            kakeibo = (kakeibo_tipico if rng.random() < 0.7 else KAKEIBO[rng.integers(4)]) if etiqueta else None
            emocion = EMOCIONES[rng.integers(4)] if not whatsapp and rng.random() < datos["emocion"] else None
            borrado = rng.random() < 0.03
            fecha = p.dia(atras)
            m = p.movimiento("gasto", monto, descripcion, fecha, categoria, kakeibo=kakeibo, emocion=emocion,
                             deleted_at=marca(fecha) + timedelta(hours=2) if borrado else None)
            if whatsapp:
                p.whatsapp.append(m["id"])
            if not borrado:
                gastado += monto
    if deficit and gastado <= total_ingresos:  # el déficit tiene que verse aunque las compras no alcancen
        p.movimiento("gasto", total_ingresos * 1.25 - gastado, "Arreglo imprevisto", p.dia(5), "otros",
                     kakeibo=None, emocion=None, deleted_at=None)


def deudas_de(p, rng):
    """Cuentas por pagar con sus abonos (gasto «Abono a…» ligado) y, con varias deudas, una tarjeta."""
    cuantas = 2 if "varias_deudas" in p.casos else 1 if "una_deuda" in p.casos else 0
    personas = ["Préstamo de la tía", "Crédito del celular", "Cuotas de la moto"]
    for i in range(cuantas):
        monto = pesos(rng.uniform(300_000, 2_000_000))
        cuotas = int(rng.integers(3, 13))
        primera = p.dia(rng.integers(40, 80))
        cuenta = p.fila("cuentas_personales", id=nuevo_id(rng), usuario_id=p.id, tipo="por_pagar",
                        persona=personas[i], monto=monto, fecha_limite=primera + timedelta(days=30 * cuotas),
                        fecha_prestamo=primera - timedelta(days=30), cuotas=cuotas, frecuencia="mensual",
                        primera_cuota=primera, saldada_at=None)
        # Con pago parcial, la primera deuda lleva un abono que no alcanza la cuota.
        cuota = monto / cuotas
        parcial = "pago_parcial" in p.casos and i == 0
        p.pago_parcial |= parcial
        abonos = [cuota * 0.5] if parcial else [cuota] * int(rng.integers(0, 3))
        for n, valor in enumerate(abonos):
            fecha = primera + timedelta(days=30 * n)
            gasto = p.movimiento("gasto", valor, f"Abono a {cuenta['persona']}", fecha, "otros")
            p.fila("abonos_cuenta", id=nuevo_id(rng), cuenta_id=cuenta["id"], usuario_id=p.id,
                   monto=gasto["monto"], fecha=fecha, transaccion_id=gasto["id"])

    if "varias_deudas" in p.casos:
        nombre = "Tarjeta de prueba"
        tarjeta = p.fila("tarjetas", id=nuevo_id(rng), usuario_id=p.id, nombre=nombre, franquicia="visa",
                         nivel="clasica", ultimos4=f"{int(rng.integers(0, 10_000)):04d}",
                         cupo_total=3_000_000, deuda_base=pesos(rng.uniform(500_000, 1_500_000)),
                         base_at=marca(p.dia(DIAS)), dia_pago=int(rng.integers(1, 29)), dia_corte=None)
        for atras in (60, 30):
            p.fila("pagos_tarjeta", id=nuevo_id(rng), usuario_id=p.id, tarjeta_id=tarjeta["id"],
                   monto=pesos(rng.uniform(100_000, 300_000)), fecha=p.dia(atras))
        # El banco cobró de más: «Cargos del banco» como en cards.service.js, ligado al ajuste.
        cargo = p.movimiento("gasto", rng.uniform(15_000, 60_000), f"Cargos del banco · {nombre}",
                             p.dia(10), "otros", tarjeta_id=tarjeta["id"], cuotas=1)
        p.fila("ajustes_tarjeta", id=nuevo_id(rng), usuario_id=p.id, tarjeta_id=tarjeta["id"],
               diferencia=cargo["monto"], transaccion_id=cargo["id"], created_at=cargo["created_at"])


def metas_de(p, rng):
    """Metas personales (vacas con personal = true). Quien ahorra aporta; quien no, la deja quieta."""
    metas = []
    if "ahorra" in p.casos:
        metas.append(("Fondo de emergencia", True))
        if p.perfil == "D":
            metas.append(("Viaje de fin de año", False))
    elif "no_ahorra" in p.casos:
        metas.append(("Ahorrar algo", False))
    for nombre, con_aportes in metas:
        vaca = p.fila("vacas", id=nuevo_id(rng), nombre=nombre, meta=pesos(rng.uniform(1_000_000, 5_000_000)),
                      reparto="igual", codigo="".join(rng.choice(list(ALFABETO_CODIGO), 6)),
                      creador_id=p.id, personal=True, moneda="COP")
        p.fila("vaca_miembros", vaca_id=vaca["id"], usuario_id=p.id, rol="admin")
        for atras in (range(75, 0, -15) if con_aportes else []):
            fecha = p.dia(atras)
            local = str(nuevo_id(rng))
            # Como vacas.service.js: gasto «Aporte a la meta…» en ahorro_inversion, ligado al aporte.
            gasto = p.movimiento("gasto", rng.uniform(50_000, 200_000), f'Aporte a la meta "{nombre}"',
                                 fecha, "ahorro_inversion", local_id=f"vaca-{local}")
            p.fila("vaca_aportes", id=nuevo_id(rng), vaca_id=vaca["id"], usuario_id=p.id, monto=gasto["monto"],
                   fecha=fecha, transaccion_id=gasto["id"], local_id=local)


def atajo_de(p, rng):
    """Compras que llegaron por el atajo del celular y la persona confirmó."""
    for _ in range(int(rng.integers(0, 4))):
        comercio = COMERCIOS_ATAJO[rng.integers(len(COMERCIOS_ATAJO))]
        fecha = p.dia(rng.integers(0, DIAS))
        gasto = p.movimiento("gasto", rng.uniform(12_000, 120_000), comercio, fecha, "otros")
        # Misma llave que pending-payments.service.js (comercio|monto|fecha); el id la hace única.
        llave = hashlib.sha256(f"{comercio.lower()}|{gasto['monto']:.2f}|{fecha}|{gasto['id']}".encode()).hexdigest()
        p.fila("pagos_por_confirmar", id=nuevo_id(rng), usuario_id=p.id, comercio=comercio, monto=gasto["monto"],
               fecha=fecha, tarjeta=None, llave=llave, estado="confirmado", transaccion_id=gasto["id"])


def esperado_de(p):
    """Lo que la tubería debe sacar de esta persona, calculado de lo que se generó."""
    vivos = [t for t in p.filas.get("transacciones", []) if t["tipo"] == "gasto" and not t.get("deleted_at")]
    del_sistema = {f["transaccion_id"] for tabla in ("abonos_cuenta", "vaca_aportes", "ajustes_tarjeta")
                   for f in p.filas.get(tabla, [])}
    ingresos = sum(t["monto"] for t in p.filas["transacciones"] if t["tipo"] == "ingreso")
    cuentas = p.filas.get("cuentas_personales", [])
    con_aportes = {a["vaca_id"] for a in p.filas.get("vaca_aportes", [])}
    return {
        "id": str(p.id),
        "perfil": p.perfil,
        "casos": sorted(p.casos),
        "sin_permiso": "sin_permiso" in p.casos,
        "compras_pequenas_sin_necesidad": sum(
            1 for t in vivos if t["id"] not in del_sistema and t["monto"] <= COMPRA_PEQUENA and t.get("kakeibo") != "necesidad"),
        "deficit": sum(t["monto"] for t in vivos) > ingresos,
        "pago_parcial": p.pago_parcial,
        "deudas_activas": sum(1 for c in cuentas if c["saldada_at"] is None)
        + sum(1 for t in p.filas.get("tarjetas", []) if t["deuda_base"] > 0),
        "metas_sin_aportes": sum(1 for v in p.filas.get("vacas", []) if v["id"] not in con_aportes),
        "gastos_whatsapp": sorted(str(i) for i in p.whatsapp),
        "conteos": {tabla: len(filas) for tabla, filas in sorted(p.filas.items())},
    }


# Orden de inserción: cada tabla después de las que referencia.
TABLAS = ["usuarios", "perfiles_financieros", "fuentes_ingreso", "tarjetas", "transacciones", "cuentas_personales",
          "abonos_cuenta", "pagos_tarjeta", "ajustes_tarjeta", "vacas", "vaca_miembros", "vaca_aportes",
          "pagos_por_confirmar"]


def insertar(conn, personas):
    categorias = dict(conn.execute("SELECT key, id FROM categorias WHERE usuario_id IS NULL").fetchall())
    with conn.cursor() as cur:
        for tabla in TABLAS:
            grupos = {}  # filas con las mismas columnas: lo que no trae una fila queda con el valor por defecto
            for p in personas:
                for f in p.filas.get(tabla, []):
                    if tabla == "transacciones":
                        f = {**{k: v for k, v in f.items() if k != "categoria"}, "categoria_id": categorias[f["categoria"]]}
                    grupos.setdefault(tuple(sorted(f)), []).append(f)
            for columnas, filas in grupos.items():
                cur.executemany(
                    f"INSERT INTO {tabla} ({', '.join(columnas)}) VALUES ({', '.join(['%s'] * len(columnas))})",
                    [[f[c] for c in columnas] for f in filas],
                )


def generar(semilla, hoy):
    rng = np.random.default_rng(semilla)
    return [armar(rng, hoy, codigo, perfil, casos) for codigo, perfil, casos in PERSONAS]


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Crea usuarios simulados en la base local.")
    parser.add_argument("--semilla", type=int, default=SEMILLA)
    parser.add_argument("--esperado", type=Path, default=ESPERADO, help="dónde escribir esperado.json")
    args = parser.parse_args()

    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("Falta DATABASE_URL (ver ml/README.md).")
    personas = generar(args.semilla, date.today())
    try:
        with psycopg.connect(url) as conn:  # una sola transacción: o quedan todos o ninguno
            if conn.execute("SELECT 1 FROM usuarios WHERE email LIKE %s LIMIT 1", ["%" + DOMINIO]).fetchone():
                sys.exit("Ya hay usuarios simulados. Corre primero: python ml/simulador/limpiar.py")
            insertar(conn, personas)
    except psycopg.Error as error:
        # Sin el texto del error: puede traer valores o pedazos de DATABASE_URL.
        sys.exit(f"No se pudo generar ({type(error).__name__}, SQLSTATE {getattr(error, 'sqlstate', None)}).")

    esperado = {"semilla": args.semilla, "dias": DIAS, "compra_pequena_cop": COMPRA_PEQUENA,
                "personas": {p.email: esperado_de(p) for p in personas}}
    args.esperado.write_text(json.dumps(esperado, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    filas = sum(len(f) for p in personas for f in p.filas.values())
    print(f"Listo: {len(personas)} personas y {filas} filas (semilla {args.semilla}). Esperado en {args.esperado}.")


if __name__ == "__main__":
    main()
