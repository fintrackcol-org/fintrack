# Machine learning de Rinde

Aquí vive el trabajo nocturno de ML: consultas SQL, simulador y reglas. Cada tarjeta crea la subcarpeta que usa.

> **Aquí nunca entran datos reales.** El repositorio es público: solo datos simulados de la base local. Las salidas (`ml/salidas/`, `.csv`, `.parquet`) están en `.gitignore`.

| Carpeta | Qué va |
|---|---|
| `sql/` | Consultas que corre `run.py`, en orden de nombre (`01_…sql`, `02_…sql`) |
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

Usa `127.0.0.1` y no `localhost`: en Windows, `localhost` tarda unos 20 segundos en cada conexión.

Corre solo los `.sql` del primer nivel (no entra a subcarpetas), en orden de nombre y cada uno en su propia transacción. Si uno falla, se deshace ese archivo completo, dice cuál falló y se detiene. Imprime el archivo, las filas afectadas y los segundos; nunca muestra filas. En los errores solo sale el tipo y el código de Postgres (por ejemplo `InvalidTextRepresentation (SQLSTATE 22P02)`), porque el mensaje completo puede traer valores; para ver el detalle, corre ese archivo a mano en `psql` contra la base local.

Reglas para los archivos:

- Nombres con dos dígitos al inicio (`01_`, `02_`, … `10_`): el orden es alfabético, así que `10_` va antes de `2_`. Se saltan los que empiezan con `.` o `~` (ocultos y temporales de editores).
- Guardados en UTF-8 (con o sin BOM).
- Sin `BEGIN`, `COMMIT` ni `ROLLBACK` adentro: el ejecutor ya abre y cierra la transacción, y un `COMMIT` en el archivo la cerraría antes de tiempo.
- Que escriban en tablas (`CREATE TABLE … AS`, `INSERT`) y no terminen en un `SELECT` que devuelva muchas filas: esas filas se cargan en memoria aunque no se muestren. `COPY … TO STDOUT` no funciona aquí.
- Cada archivo debe valer solo: comparten conexión, así que un `SET` sin `LOCAL` o una tabla `TEMP` siguen vivos en el siguiente.
- Solo contra la base local: el ejecutor escribe en la base que diga `DATABASE_URL`, sea cual sea.

## 4. Correr las pruebas

Con la base arriba y `DATABASE_URL` puesta:

```bash
pytest ml/pruebas
```

Si falta `DATABASE_URL`, la prueba sale como «skipped» (no corrió): eso no cuenta como verde.
