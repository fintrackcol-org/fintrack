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
import psycopg.conninfo

# Dominio reservado para pruebas (RFC 2606): nunca es el correo de una persona real.
DOMINIO = "@simulador.rinde.test"
SEMILLA = 42
DIAS = 90  # historia de cada persona
COMPRA_PEQUENA = 20_000  # COP: hasta aquí es una «compra pequeña» en esperado.json
ESPERADO = Path(__file__).with_name("esperado.json")
SALIDAS = Path(__file__).parents[1] / "salidas"  # en .gitignore
HOSTS_LOCALES = {"localhost", "127.0.0.1", "::1", "db"}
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
METAS = ["Fondo de emergencia", "Viaje de fin de año", "Ahorrar algo"]
COMERCIOS_ATAJO = ["Supermercado", "Tienda en línea", "Plataforma de música", "Restaurante"]


class Persona:
    """Lo que se va a insertar de una persona y lo que se espera de ella."""

    def __init__(self, rng, ahora, codigo, perfil, casos):
        ahora = ahora.astimezone(ZONA)  # «hoy» es el de Bogotá, aunque ahora venga en otra zona
        self.rng, self.ahora, self.hoy = rng, ahora, ahora.date()
        self.codigo, self.perfil, self.casos = codigo, perfil, casos
        self.id = nuevo_id(rng)
        self.email = f"sim-{codigo}{DOMINIO}"
        self.filas = {}  # tabla -> lista de dicts
        self.whatsapp = []  # ids de gastos «de WhatsApp» (aún no hay columna canal: B18-6)
        self.pago_parcial = False
        self.deudas_atrasadas = 0

    def fila(self, tabla, **valores):
        self.filas.setdefault(tabla, []).append(valores)
        return valores

    def dia(self, atras):
        return self.hoy - timedelta(days=int(atras))

    def movimiento(self, tipo, monto, descripcion, fecha, categoria, **extra):
        return self.fila(
            "transacciones", id=nuevo_id(self.rng), usuario_id=self.id, categoria=categoria,
            monto=pesos(monto), descripcion=descripcion, tipo=tipo, fecha=fecha, origen="manual",
            created_at=self.marca(fecha), **extra,
        )

    def marca(self, fecha, horas=0):
        """Mediodía de ese día (más unas horas), nunca después de ahora: nada queda en el futuro."""
        return min(datetime.combine(fecha, time(12), ZONA) + timedelta(hours=horas), self.ahora)


def nuevo_id(rng):
    return uuid.UUID(bytes=rng.bytes(16), version=4)


def pesos(valor):
    """A pesos enteros, nunca menos de 100 (la base pide monto > 0)."""
    return max(100, int(round(float(valor), -2)))


def sumar_meses(fecha, k):
    """Mismo día k meses después, o el último del mes si es más corto (como addPeriods en debt-schedule.js)."""
    mes = fecha.month - 1 + k
    anio, mes = fecha.year + mes // 12, mes % 12 + 1
    siguiente = date(anio + mes // 12, mes % 12 + 1, 1)
    return date(anio, mes, min(fecha.day, (siguiente - timedelta(days=1)).day))


def armar(rng, ahora, codigo, perfil, casos):
    p = Persona(rng, ahora, codigo, perfil, casos)
    datos = PERFILES[perfil]
    incompletos = "datos_incompletos" in casos
    creada = p.marca(p.dia(DIAS + 5))

    p.fila("usuarios", id=p.id, email=p.email, nombre=f"Simulado {codigo.upper()}",
           # No es un hash válido: nadie puede entrar con estas cuentas.
           password_hash="!simulado-sin-acceso", email_verificado_at=creada, created_at=creada)

    # Bienvenida: las cuentas con datos incompletos no tienen las respuestas nuevas (parche 044).
    deudas = (["prestamo_informal", "tarjeta", "cuotas"] if "varias_deudas" in casos
              else ["cuotas"] if "una_deuda" in casos else ["ninguna"])
    perfil_fila = p.fila("perfiles_financieros", usuario_id=p.id,
           tipo_ingreso=None if incompletos else ("fecha_fija" if "fijo" in casos else "sin_fecha"),
           saldo_inicial=None if incompletos else pesos(datos["ingreso"] * rng.uniform(0.05, 0.4)),
           saldo_at=None if incompletos else creada,
           bienvenida_at=None if incompletos else creada,
           deudas_declaradas=None if incompletos else deudas,
           que_mejorar=None if incompletos else ("ahorro" if perfil == "D" else "deudas" if perfil == "C" else "gastos"),
           te_alcanza=None if incompletos else ("casi_nunca" if "deficit" in casos else "a_veces" if perfil in "AE" else "si"))

    total_ingresos = sum(m["monto"] for m in ingresos_de(p, datos, rng))
    if "fijo" in casos:  # con fecha fija el perfil lleva los mismos días de pago que el sueldo
        perfil_fila["dias_pago"] = p.filas["fuentes_ingreso"][0]["dias_pago"]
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
                        monto_bajo=None, monto_alto=None, es_fijo=True, created_at=p.marca(p.dia(DIAS + 5)))
        # Los últimos 3 meses de pagos (6 quincenas o 3 meses) hasta hoy, en sus días reales: el 30 de
        # febrero cae el último día. Siempre la misma cantidad, para que los conteos no dependan de la fecha.
        fechas = []
        for k in range(0, 5):
            mes = sumar_meses(p.hoy.replace(day=1), -k)
            ultimo = (sumar_meses(mes, 1) - timedelta(days=1)).day
            fechas += [f for d in reversed(fuente["dias_pago"]) if (f := mes.replace(day=min(d, ultimo))) <= p.hoy]
        # El más viejo puede caer a 91 o 92 días: se corre al primer día de la ventana de DIAS.
        fechas = [max(f, p.dia(DIAS - 1)) for f in fechas[: 3 * len(fuente["dias_pago"])]]
        monto = datos["ingreso"] / len(fuente["dias_pago"])
        return [p.movimiento("ingreso", monto, "Sueldo", f, "salario", fuente_id=fuente["id"]) for f in fechas]
    # Variable: pagos sueltos de proyectos o del día a día, con montos que cambian mucho.
    tipo = "proyectos" if p.perfil in "AC" else "diario"
    fuente = p.fila("fuentes_ingreso", id=nuevo_id(rng), usuario_id=p.id, nombre="Trabajos", tipo=tipo,
                    frecuencia="irregular", dias_pago=[], monto_dicho=None,
                    monto_bajo=pesos(datos["ingreso"] * 0.5), monto_alto=pesos(datos["ingreso"] * 1.5),
                    es_fijo=False, created_at=p.marca(p.dia(DIAS + 5)))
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
                             deleted_at=p.marca(fecha, horas=2) if borrado else None)
            if whatsapp:
                p.whatsapp.append(m["id"])
            if not borrado:
                gastado += monto
    if deficit and gastado <= total_ingresos:  # el déficit tiene que verse aunque las compras no alcancen
        p.movimiento("gasto", total_ingresos * 1.25 - gastado, "Arreglo imprevisto", p.dia(5), "otros",
                     kakeibo=None, emocion=None, deleted_at=None)


def deudas_de(p, rng):
    """Cuentas por pagar a cuotas mensuales con sus abonos (gasto «Abono a…» ligado, como debts.service.js)
    y, con varias deudas, una tarjeta con un ajuste del banco."""
    cuantas = 2 if "varias_deudas" in p.casos else 1 if "una_deuda" in p.casos else 0
    personas = ["Préstamo de la tía", "Crédito del celular", "Cuotas de la moto"]
    for i in range(cuantas):
        cuotas = int(rng.integers(4, 13))
        cuota = pesos(rng.uniform(80_000, 300_000))  # monto = cuotas × cuota: cada cuota es exacta
        vencidas = int(rng.integers(1, 4))  # cuotas cuya fecha ya pasó
        # 5 días después del mismo día de hace `vencidas` meses: vencen justo `vencidas` cuotas, hoy sea cual sea.
        primera = sumar_meses(p.hoy, -vencidas) + timedelta(days=5)
        parcial = "pago_parcial" in p.casos and i == 0
        completas = vencidas - 1 if parcial else int(rng.integers(0, vencidas + 1))
        abonos = [cuota] * completas + ([cuota // 2] if parcial else [])
        p.pago_parcial |= parcial
        if completas < vencidas:  # quedó debiendo alguna cuota vencida (la parcial no la completa)
            p.deudas_atrasadas += 1
        prestamo = primera - timedelta(days=30)
        cuenta = p.fila("cuentas_personales", id=nuevo_id(rng), usuario_id=p.id, tipo="por_pagar",
                        persona=personas[i], monto=cuota * cuotas,
                        # Como syncNextDueDate: la fecha límite es la próxima cuota sin pagar completa.
                        fecha_limite=sumar_meses(primera, completas), fecha_prestamo=prestamo, cuotas=cuotas,
                        frecuencia="mensual", primera_cuota=primera, saldada_at=None,
                        created_at=p.marca(max(prestamo, p.dia(DIAS))))
        for n, valor in enumerate(abonos):
            fecha = min(sumar_meses(primera, n), p.hoy)
            gasto = p.movimiento("gasto", valor, f"Abono a {cuenta['persona']}", fecha, "otros")
            p.fila("abonos_cuenta", id=nuevo_id(rng), cuenta_id=cuenta["id"], usuario_id=p.id,
                   monto=gasto["monto"], fecha=fecha, transaccion_id=gasto["id"], created_at=gasto["created_at"])

    if "varias_deudas" in p.casos:
        nombre = "Tarjeta de prueba"
        deuda = pesos(rng.uniform(500_000, 1_500_000))
        tarjeta = p.fila("tarjetas", id=nuevo_id(rng), usuario_id=p.id, nombre=nombre, franquicia="visa",
                         nivel="clasica", ultimos4=f"{int(rng.integers(0, 10_000)):04d}", cupo_total=3_000_000,
                         dia_pago=int(rng.integers(1, 29)), dia_corte=None, created_at=p.marca(p.dia(DIAS)))
        for atras in (60, 30):
            pago = min(pesos(rng.uniform(100_000, 300_000)), deuda // 3)  # la deuda nunca baja de cero
            deuda -= pago
            p.fila("pagos_tarjeta", id=nuevo_id(rng), usuario_id=p.id, tarjeta_id=tarjeta["id"], monto=pago,
                   fecha=p.dia(atras), created_at=p.marca(p.dia(atras)))
        # El banco cobró de más: «Cargos del banco» ligado al ajuste. Como syncWithBank, la deuda que dijo
        # el banco pasa a ser la base nueva desde ese momento (el cargo ya va adentro).
        cargo = p.movimiento("gasto", rng.uniform(15_000, 60_000), f"Cargos del banco · {nombre}",
                             p.dia(10), "otros", tarjeta_id=tarjeta["id"], cuotas=1)
        p.fila("ajustes_tarjeta", id=nuevo_id(rng), usuario_id=p.id, tarjeta_id=tarjeta["id"],
               diferencia=cargo["monto"], transaccion_id=cargo["id"], created_at=cargo["created_at"])
        tarjeta.update(deuda_base=deuda + cargo["monto"], base_at=cargo["created_at"])


def metas_de(p, rng):
    """Metas personales (vacas con personal = true). Quien ahorra aporta; quien no, la deja quieta."""
    metas = []
    if "ahorra" in p.casos:
        metas.append((METAS[0], True))
        if p.perfil == "D":
            metas.append((METAS[1], False))
    elif "no_ahorra" in p.casos:
        metas.append((METAS[2], False))
    for nombre, con_aportes in metas:
        vaca = p.fila("vacas", id=nuevo_id(rng), nombre=nombre, meta=pesos(rng.uniform(1_000_000, 5_000_000)),
                      reparto="igual", codigo="".join(rng.choice(list(ALFABETO_CODIGO), 6)),
                      creador_id=p.id, personal=True, moneda="COP", created_at=p.marca(p.dia(DIAS)))
        p.fila("vaca_miembros", vaca_id=vaca["id"], usuario_id=p.id, rol="admin", created_at=vaca["created_at"])
        for atras in (range(75, 0, -15) if con_aportes else []):
            fecha = p.dia(atras)
            local = str(nuevo_id(rng))
            # Como vacas.service.js: gasto «Aporte a la meta…» en ahorro_inversion, ligado al aporte.
            gasto = p.movimiento("gasto", rng.uniform(50_000, 200_000), f'Aporte a la meta "{nombre}"',
                                 fecha, "ahorro_inversion", local_id=f"vaca-{local}")
            p.fila("vaca_aportes", id=nuevo_id(rng), vaca_id=vaca["id"], usuario_id=p.id, monto=gasto["monto"],
                   fecha=fecha, transaccion_id=gasto["id"], local_id=local, created_at=gasto["created_at"])


def atajo_de(p, rng):
    """Compras que llegaron por el atajo del celular y la persona confirmó."""
    llaves = set()
    for _ in range(int(rng.integers(0, 4))):
        comercio = COMERCIOS_ATAJO[rng.integers(len(COMERCIOS_ATAJO))]
        fecha = p.dia(rng.integers(0, DIAS))
        monto = pesos(rng.uniform(12_000, 120_000))
        # Misma llave que pending-payments.service.js sin minuto: comercio|monto|fecha.
        llave = hashlib.sha256(f"{comercio.lower()}|{monto:.2f}|{fecha}".encode()).hexdigest()
        if llave in llaves:  # el servidor no deja repetirla
            continue
        llaves.add(llave)
        gasto = p.movimiento("gasto", monto, comercio, fecha, "otros")
        p.fila("pagos_por_confirmar", id=nuevo_id(rng), usuario_id=p.id, comercio=comercio, monto=monto,
               fecha=fecha, tarjeta=None, llave=llave, estado="confirmado", transaccion_id=gasto["id"],
               created_at=gasto["created_at"], updated_at=gasto["created_at"])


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
        "deudas_atrasadas": p.deudas_atrasadas,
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


def generar(semilla, ahora):
    """Las personas de esa semilla. `ahora` (con zona) solo corre las fechas: no cambia ids ni conteos."""
    rng = np.random.default_rng(semilla)
    return [armar(rng, ahora, codigo, perfil, casos) for codigo, perfil, casos in PERSONAS]


def destino_local(url):
    """Si todos los servidores a los que iría libpq son de este computador (URL, conninfo o variables PG*)."""
    try:
        d = psycopg.conninfo.conninfo_to_dict(url)
    except psycopg.Error:
        return False
    if d.get("service") or os.environ.get("PGSERVICE"):
        return False
    hosts = d.get("host") or os.environ.get("PGHOST") or ""
    direcciones = d.get("hostaddr") or os.environ.get("PGHOSTADDR") or ""
    return (all(h.lower() in HOSTS_LOCALES or h.startswith("/") for h in hosts.split(",") if h)
            and all(a in ("127.0.0.1", "::1") for a in direcciones.split(",") if a))


def url_permitida():
    """DATABASE_URL, solo si es la base local. En QA, David lo corre con SIMULADOR_PERMITIDO=1."""
    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("Falta DATABASE_URL (ver ml/README.md).")
    if os.environ.get("SIMULADOR_PERMITIDO") != "1" and not destino_local(url):
        sys.exit("DATABASE_URL no es la base local. Si de verdad es QA, pon SIMULADOR_PERMITIDO=1. Nunca en producción.")
    return url


def conectar(url):
    """Conecta y, antes de cualquier consulta, revisa otra vez a qué servidor quedó conectado."""
    conn = psycopg.connect(url)
    host = conn.info.host or ""
    if os.environ.get("SIMULADOR_PERMITIDO") != "1" and not (host in HOSTS_LOCALES or host.startswith("/")):
        conn.close()
        sys.exit("La conexión no quedó en la base local. Nada se cambió.")
    return conn


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Crea usuarios simulados en la base local.")
    parser.add_argument("--semilla", type=int, default=SEMILLA)
    parser.add_argument("--esperado", type=Path, help="dónde escribir esperado.json")
    args = parser.parse_args()
    # Con otra semilla no se pisa el esperado.json del repositorio: va a ml/salidas/ (fuera de git).
    if args.esperado is None:
        args.esperado = ESPERADO if args.semilla == SEMILLA else SALIDAS / f"esperado-{args.semilla}.json"
        args.esperado.parent.mkdir(exist_ok=True)

    url = url_permitida()
    personas = generar(args.semilla, datetime.now(ZONA))
    try:
        with conectar(url) as conn:  # una sola transacción: o quedan todos o ninguno
            if conn.execute("SELECT 1 FROM usuarios WHERE email LIKE %s LIMIT 1", ["%" + DOMINIO]).fetchone():
                sys.exit("Ya hay usuarios simulados. Corre primero: python ml/simulador/limpiar.py")
            insertar(conn, personas)
    except psycopg.Error as error:
        # Sin el texto del error: puede traer valores o pedazos de DATABASE_URL.
        pista = (" Puede que otra corrida esté usando la base, o que queden metas del simulador sin dueño"
                 " (alguien borró los usuarios a mano): revísalo en psql."
                 if isinstance(error, psycopg.errors.UniqueViolation) else "")
        sys.exit(f"No se pudo generar ({type(error).__name__}, SQLSTATE {getattr(error, 'sqlstate', None)}).{pista}")

    esperado = {"semilla": args.semilla, "dias": DIAS, "compra_pequena_cop": COMPRA_PEQUENA,
                "personas": {p.email: esperado_de(p) for p in personas}}
    args.esperado.write_text(json.dumps(esperado, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    filas = sum(len(f) for p in personas for f in p.filas.values())
    print(f"Listo: {len(personas)} personas y {filas} filas (semilla {args.semilla}). Esperado en {args.esperado}.")


if __name__ == "__main__":
    main()
