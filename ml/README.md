# Machine learning de Rinde

Aquí vive el trabajo nocturno de ML: consultas SQL, simulador y reglas. Cada tarjeta crea la subcarpeta que usa.

> **Aquí nunca entran datos reales.** El repositorio es público: solo datos simulados de la base local. Las salidas (`ml/salidas/`, `.csv`, `.parquet`) están en `.gitignore`.

| Carpeta | Qué va |
|---|---|
| `esquema/` | El esquema `ml`: vistas y roles. Lo corre el dueño de la base, no `run.py` |
| `sql/` | Consultas que corre `run.py`, en orden de nombre (`01_…sql`, `02_…sql`) |
| `simulador/` | Usuarios simulados para probar la tubería (B15-3) |
| `pruebas/` | Pruebas con `pytest` |
| `docs/` | Catálogo de eventos y plan de aprendizaje |

## 1. Levantar la base local

Necesitas Docker Desktop. Desde la raíz del repositorio:

```bash
docker compose up -d db
```

Queda en `127.0.0.1:5434` (usuario `fintrack`, contraseña `fintrack_dev`, base `fintrack`; solo para desarrollo). Más detalle en [docs/entorno-local.md](../docs/entorno-local.md).

## 2. Preparar Python

Necesitas Python 3.12 o más nuevo.

```bash
python3 -m venv ml/.venv            # En Windows: py -3 -m venv ml\.venv
source ml/.venv/bin/activate        # En Windows: ml\.venv\Scripts\activate
pip install -r ml/requirements.txt
```

Si PowerShell no deja activar el entorno, corre una sola vez `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. Con el entorno activo, `python` y `pytest` ya funcionan en todos los sistemas.

## 3. Correr el ejecutor

```bash
export DATABASE_URL=postgresql://fintrack:fintrack_dev@127.0.0.1:5434/fintrack
# En Windows (PowerShell): $env:DATABASE_URL="postgresql://fintrack:fintrack_dev@127.0.0.1:5434/fintrack"
python ml/run.py              # corre ml/sql
python ml/run.py otra/carpeta # o la carpeta que le digas
```

Las tablas del resultado van en el esquema `ml`. Créalo antes de la primera corrida, y otra vez si cambia (se puede repetir sin error):

```bash
docker compose cp ml/esquema/00_rol_y_vistas.sql db:/tmp/vistas.sql
docker compose exec db psql -U fintrack -d fintrack -v ON_ERROR_STOP=1 -1 -f /tmp/vistas.sql
```

| Archivo | Qué deja |
|---|---|
| `10_reglas.sql` (B15-6) | `ml.reglas_etapas` (cortes de cada etapa) y `ml.reglas_lecciones` (una fila por lección: señales, umbrales, etapa mínima y prioridad). Los umbrales son hipótesis: se cambian aquí, por PR |
| `11_comportamiento.sql` (B15-4) | `ml.comportamiento`: una fila por persona con `dias_sin_anotar`, `dias_hasta_ingreso` y `pago_parcial_tarjeta`; más historial, etapa y Kakeibo (B15-2a). `NULL` es «no hay datos», nunca cero |
| `13_senales.sql` (B15-2a) | `ml.senales`: una fila por persona con las señales que disparan lecciones |
| `14_perfil.sql` (B15-6) | `ml.perfil`: una fila por persona con su etapa y su perfil interno. Nunca se muestra |

El déficit no sale de aquí: lo escribe el servidor en `ml.senales`, antes de `run.py`, con el mismo cálculo de la app (desde `backend/`, con `npm ci` hecho y la misma `DATABASE_URL`):

```bash
node scripts/ml-deficit.js
```

Usa `127.0.0.1` y no `localhost`: en Windows, `localhost` tarda unos 20 segundos en cada conexión.

Corre solo los `.sql` del primer nivel (no entra a subcarpetas), en orden de nombre y cada uno en su propia transacción. Si uno falla, se deshace ese archivo completo, dice cuál falló y se detiene. Imprime el archivo, las filas afectadas y los segundos; nunca muestra filas. En los errores solo sale el tipo y el código de Postgres (por ejemplo `InvalidTextRepresentation (SQLSTATE 22P02)`), porque el mensaje completo puede traer valores; para ver el detalle, corre ese archivo a mano en `psql` contra la base local.

Reglas para los archivos:

- Nombres con dos dígitos al inicio (`01_`, `02_`, … `10_`): el orden es alfabético, así que `10_` va antes de `2_`. Se saltan los que empiezan con `.` o `~` (ocultos y temporales de editores).
- Guardados en UTF-8 (con o sin BOM).
- Sin `BEGIN`, `COMMIT` ni `ROLLBACK` adentro: el ejecutor ya abre y cierra la transacción, y un `COMMIT` en el archivo la cerraría antes de tiempo.
- Que escriban en tablas (`CREATE TABLE … AS`, `INSERT`) y no terminen en un `SELECT` que devuelva muchas filas: esas filas se cargan en memoria aunque no se muestren. `COPY … TO STDOUT` no funciona aquí.
- Cada archivo debe valer solo: comparten conexión, así que un `SET` sin `LOCAL` o una tabla `TEMP` siguen vivos en el siguiente.
- Solo contra la base local: el ejecutor escribe en la base que diga `DATABASE_URL`, sea cual sea.

## 4. Usuarios simulados

Crea 10 personas falsas (dos por cada perfil del estudio: A universitario con ingresos variables, B primer salario, C con deudas, D quiere ahorrar, E desorganizado) con 90 días de movimientos, deudas, tarjeta, metas y compras del atajo:

```bash
python ml/simulador/generar.py   # semilla 42
python ml/simulador/limpiar.py   # borra todo lo simulado
```

- Solo corre contra la base local (`localhost`, `127.0.0.1` o `db`). Para QA, David lo corre con `SIMULADOR_PERMITIDO=1`. Nunca en producción.
- Con otra semilla (`--semilla 7`) el esperado va a `ml/salidas/esperado-7.json` y no pisa el del repositorio.

- Los correos terminan en `@simulador.rinde.test` y nadie puede entrar con esas cuentas. `limpiar.py` solo borra ese dominio y las metas donde no hay nadie más.
- La misma semilla crea siempre las mismas personas, con los mismos ids. Si ya hay simulados, `generar.py` no corre: primero `limpiar.py`.
- `simulador/esperado.json` dice qué debe sacar la tubería de cada persona (compras de hasta $20.000 sin «necesidad», o sea sin Kakeibo o con otro; déficit; pago parcial; deudas activas y atrasadas; metas sin aportes; gastos «de WhatsApp» y cuántas filas tiene en cada tabla). Si cambias el simulador, corre `generar.py` y sube el `esperado.json` nuevo: la prueba lo compara.
- Los gastos «de WhatsApp» solo se marcan en `esperado.json` hasta que llegue la columna `canal` (B18-6). Lo mismo «sin permiso»: aún no hay columna del permiso de datos (E0-16).
- Sirven para probar la tubería, no para enseñarle al modelo.

## 5. Correr las pruebas

Con la base arriba y `DATABASE_URL` puesta:

```bash
pytest ml/pruebas
```

Si falta `DATABASE_URL`, la prueba sale como «skipped» (no corrió): eso no cuenta como verde.
