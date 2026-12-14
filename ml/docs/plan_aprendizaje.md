# Plan de aprendizaje de 4 semanas (S2 a S5)

Tarjeta **E0-18** · Sprint S1 · Dueño: Felipe · Revisan: Nicolás (Flutter) y David (servidor y SQL)

Felipe, Julián y César escriben su primer código de Rinde entre el S2 y el S5. Este plan dice qué
aprender cada semana, qué leer del repositorio y qué ejercicio hacer. Todo está atado a una tarjeta
real del backlog v3.3 de esa persona, así nadie aprende cosas que no va a usar.

> **Fuentes.** Tarjetas de ClickUp de Felipe, Julián y César en S2-S5 (plan v3.3, aprobado por David
> el 6-dic-2026), `BACKLOG_CLICKUP_V3.3.csv`, `ml_explicado_facil.md` §4 y §5 y `plan_sprints_v2.md`
> Sprint 2 (carpeta `16_documento_equipo` de los documentos del equipo), `rinde/README.md` y
> `docs/entorno-local.md`.

---

## 1. Cómo se usa

1. **Una fila por semana.** Cada fila trae el tema, la tarjeta que lo pide, qué leer y un ejercicio.
2. **El ejercicio es la primera tajada de la tarjeta.** No es tarea aparte: es el primer PR pequeño
   de esa tarjeta, para que la primera revisión llegue temprano y no al final.
3. **Cada ejercicio termina en un PR pequeño revisado.** Nicolás revisa lo de Flutter (`rinde/lib` y
   `rinde/test`). David revisa servidor y SQL. Si la tarjeta nombra otro revisor (por ejemplo Felipe
   en los SQL de la noche), revisa también esa persona.
4. **Tiempo:** 4 horas por semana de aprendizaje (medio día, como dice el plan v2). *Por confirmar
   con David* (sección 7).
5. **Todo PR pasa la verificación de la sección 6.** El código lo escribe la IA; lo que se aprende
   aquí es lo que hace falta para revisarlo bien.
6. **Si una tarjeta se corre de sprint, su fila se corre con ella.** El plan sigue a las tarjetas,
   no al revés.

Calendario: **S2** 14-18 dic · **S3** 21-24 dic · **S4** 28-31 dic · **S5** 4-8 ene.

En este documento `rinde/` es el repositorio **rinde-mobile** (la app Flutter) y lo demás es
**fintrack** (servidor, base de datos y `ml/`).

---

## 2. Reglas para todos

1. **Nunca se sube a GitHub nada hecho con datos reales** (`ml_explicado_facil.md` §5). Los dos
   repositorios son públicos. Se trabaja con la base local (`docker compose up -d db`, puerto 5434)
   y con los usuarios simulados de B15-3. Nada de `.csv`, capturas con datos de personas, claves ni
   `.env`.
2. **Nunca contra producción.** La app se prueba contra QA (`config/qa.json`) o en modo demostración.
3. **Rama por cambio y commits en español:** `feat/…`, `fix/…`, `docs/…`, con Conventional Commits
   (por ejemplo `feat(ml): …`). En **fintrack** las PR van a `develop`; en **rinde-mobile** van a
   `main` (ahí no hay `develop`).
4. **Antes de pedir revisión:** `flutter analyze` y `flutter test` en `rinde/`; `npm run lint`,
   `npm run format:check` y `npm test` en `backend/` (el CI falla si el lint falla, ver
   `CONTRIBUTING.md`); `pytest ml/pruebas` en `ml/`.
5. **Si algo no se entiende en 30 minutos, se pregunta.** Mejor una pregunta en el grupo que un día
   atascado.

---

## 3. Felipe

Lo que más usa: Dart, Riverpod y pruebas (app), contratos, SQL de PostgreSQL y la capa ruta,
controlador, servicio y repositorio de Express (servidor).

| Semana | Tema | Tarjetas | Lectura del repositorio | Ejercicio (PR pequeño) |
|---|---|---|---|---|
| **S2** | Dart básico, Riverpod (`Provider` y overrides) y pruebas de unidad | E0-9 | `rinde/README.md`; `rinde/lib/main.dart` (Crashlytics revisa `Firebase.apps` y los overrides de `ProviderScope`); `rinde/lib/core/config/app_config.dart` (`demoMode`); `rinde/test/app/router_redirect_test.dart` (ejemplo de prueba); `ml/docs/catalogo_eventos.md` §3 y §4 | La interfaz `Analytics` con una versión falsa y una prueba: «apagada no manda nada». No necesita el SDK de Firebase. Revisa Nicolás. |
| **S3** | go_router (rutas y redirección por sesión) y cómo se escribe un contrato | E0-10, E0-12, B11-1, B18-2 | `rinde/lib/app/routes.dart` y `router.dart`; `rinde/test/app/router_redirect_test.dart`; `docs/contratos/motor-deuda.md` (ejemplo de contrato); `db/patches/040_push_devices.sql` (tabla con `usuario_id` y `ON DELETE CASCADE`) | `Routes.lesson(id)` y un caso en `router_redirect_test.dart`: sin sesión va a `/login`. Revisa Nicolás. |
| **S4** | SQL de PostgreSQL: vistas, roles, `INSERT … ON CONFLICT`, `CASE` y archivos que se pueden correr dos veces | B15-2a, B15-6 | `db/init/01_schema.sql` (transacciones, tarjetas, abonos_cuenta); `db/patches/043_integridad_financiera.sql`; `docker-compose.yml`; `docs/entorno-local.md` | `ml/esquema/00_rol_y_vistas.sql` solo con `CREATE SCHEMA IF NOT EXISTS ml` y `ml.v_gastos` con 3 columnas, que corra dos veces sin error. Revisa David. |
| **S5** | Express: ruta, controlador, servicio, repositorio y pruebas con `node --test` | E0-13b, B06-2 | `backend/src/routes/push.routes.js` y `backend/src/push-devices.test.js` (patrón de ruta y prueba); `backend/src/repositories/transactions.repository.js` (`ON CONFLICT` con `local_id`); `backend/src/services/categorization.service.js` | `lessons.validator.js` con su prueba: un tipo desconocido responde 400. Revisa David. |

**Plan B para el S2.** La E0-9 depende de la E0-7 (Nicolás agrega `firebase_analytics`). Si la E0-7
no está fusionada el lunes 14, el ejercicio sirve igual porque la interfaz y su versión falsa no
usan Firebase. El cambio a la implementación real se hace cuando llegue la E0-7. Para subir a
`rinde-mobile` Felipe necesita permiso de escritura en ese repositorio: pedírselo a David.

---

## 4. Julián

Lo que más usa: SQL (la tabla nocturna y sus cálculos), contratos en texto y Flutter básico.

| Semana | Tema | Tarjetas | Lectura del repositorio | Ejercicio (PR pequeño) |
|---|---|---|---|---|
| **S2** | Git y PR (rama, commit, revisión), leer un contrato y pasar casos de una hoja a JSON | B20-3, B21-1 | `CONTRIBUTING.md`; `docs/contratos/motor-deuda.md`; `backend/src/debt-schedule.unit.test.js` (cómo se prueba el motor) | `backend/test/fixtures/debt-reference.json` (ruta de la tarjeta; hoy las pruebas viven en `backend/src/`, así que David confirma la carpeta) con **un** caso (una deuda, sin abono extra), revisado por David antes de escribir los otros cinco. |
| **S3** | SQL básico: `SELECT`, `JOIN`, `GROUP BY`, fechas, vacío (`null`) no es cero, `INSERT … ON CONFLICT` | B15-4, B06-2a | `ml/README.md` y `ml/run.py` (B15-1); `db/init/01_schema.sql` (transacciones, tarjetas, pagos_tarjeta, fuentes_ingreso); `backend/src/services/cards.logic.js` (`statementGone`); `backend/src/services/money-plan.service.js` (`nextPayDate`); `backend/src/services/categorization.service.js` (`KEYWORDS`, `guessByKeyword`) | `ml/sql/10_comportamiento.sql` solo con `dias_sin_anotar`, corrido dos veces con `run.py` sin duplicar filas. Revisan Felipe y David. |
| **S4** | Flutter básico: widgets, `Switch`, Riverpod `Notifier` y guardar en el teléfono | B10-5a, B15-4b | `rinde/README.md`; `rinde/lib/features/home/application/tour_controller.dart` (`SecureTourSeenStore` y `MemoryTourSeenStore`); `rinde/lib/features/account/presentation/widgets/reminders_sheet.dart` (`Switch`); `rinde/lib/features/account/presentation/account_screen.dart` | `RinPrefs` con su versión en memoria y una prueba (apagar y volver a leer), todavía sin pantalla. Revisa Nicolás. |
| **S5** | SQL con agregados y fechas: mes calendario, cohortes por semana, tablas sin `usuario_id` | B15-7, B15-15 | `backend/src/services/analytics.service.js` (constantes `SMALL_EXPENSE_MAX` y `SMALL_EXPENSE_MIN_COUNT` en las líneas 28-31; `smallExpenses` desde la línea 151); `db/patches/043_integridad_financiera.sql` (`registrado_at`) | `ml/sql/40_hormiga.sql` solo con `n_hormiga_mes` y un caso conocido de los simulados. Revisa Felipe. |

---

## 5. César

Lo que más usa: Python (simulador), Maestro (pruebas en el teléfono), widgets de Flutter y SQL de
señales.

| Semana | Tema | Tarjetas | Lectura del repositorio | Ejercicio (PR pequeño) |
|---|---|---|---|---|
| **S2** | Python con `numpy` y un conector de PostgreSQL; Maestro (recorridos en YAML) | B15-3, B16-2, B01-2 | `ml/README.md` y `ml/run.py` (B15-1); `db/init/01_schema.sql` (usuarios, transacciones); `backend/src/account.test.js` (`TEST_DOMAIN`); `rinde/lib/features/welcome/presentation/welcome_screen.dart` | `ml/simulador/generar.py` con **una** persona y semilla fija, más `limpiar.py`: dos corridas dan los mismos conteos. Revisa Felipe. |
| **S3** | Widgets de Flutter y funciones puras con una prueba por caso | B10-4a, B10-3, B01-3 | `rinde/lib/features/home/` (orden application, data, domain, presentation); `rinde/lib/features/home/domain/home_view.dart` (`buildHomeView`); `rinde/test/features/home/home_view_test.dart` (ayudante `_view`); `rinde/lib/features/rin/rin_motion.dart` | La B10-4a completa (carpetas `lessons` y `rin_home` con piezas vacías y su prueba): es pequeña y sirve de primer PR en Flutter. Revisan Nicolás y David. |
| **S4** | Repositorio con versión de demostración, `fromJson` y «reducir movimiento» | B11-8a, E0-17 | `rinde/lib/features/home/data/home_repository.dart` (interfaz e `isDemo`); `rinde/lib/features/home/data/demo_home_repository.dart`; `rinde/lib/design/widgets/rinde_motion.dart`; `rinde/lib/features/auth/presentation/register_screen.dart` | `Lesson.fromJson` con su prueba usando el ejemplo de L01 del contrato. Revisa Nicolás. |
| **S5** | SQL de señales (vacío no es cero, mediana con `percentile_cont`) y lector de pantalla | B18-3, B11-8b | `rinde/test/app/accesibilidad_test.dart`; `rinde/lib/app/app.dart` (letra hasta 1,3); `db/patches/043_integridad_financiera.sql` | `ml/sql/11_senales_etiquetas.sql` solo con `cobertura_kakeibo_30d` y dos casos (sin gastos queda `null`; con gastos del sistema no cuentan). Revisa Felipe. |

---

## 6. Verificación del código hecho con IA

En Rinde el código lo escribe la IA. Lo que no puede hacer la IA por nosotros es **verificar y
validar** que lo que escribió está bien: que hace lo que pide la tarjeta, que no rompe nada, que no
filtra datos y que las cifras son correctas. Es el paso más importante del trabajo, y para eso
sirve lo que se aprende en las secciones 3 a 5: no para escribir cada línea, sino para poder
revisarla con criterio.

### 6.1 Los 8 pasos antes de pedir revisión

Van en cada PR, de cualquier persona.

1. **Leer el diff completo, archivo por archivo.** Saber para qué está cada archivo nuevo o cambiado.
   Si la IA tocó algo que la tarjeta no pide, se quita.
2. **Comparar contra el «listo cuando» de la tarjeta, punto por punto.** Escribir en el PR cómo se
   comprobó cada punto: qué comando, qué prueba o qué pantalla.
3. **Correr las pruebas y leerlas.** Que pasen no basta: hay que saber qué comprueba cada prueba.
4. **Probar la prueba.** Dañar a propósito una línea del código (por ejemplo cambiar un `<=` por
   `<`) y ver que alguna prueba falle. Si nada falla, la prueba no está cuidando nada.
5. **Calcular a mano un caso conocido.** En cifras y SQL, sacar el resultado de un caso pequeño con
   lápiz o en una hoja y compararlo con lo que da el código.
6. **Buscar lo que no puede pasar.** Datos reales, claves, `.env`, montos o textos en la analítica,
   el valor de la emoción, `0` donde debería ir `null`, cifras calculadas en la app (las fórmulas
   viven en el servidor).
7. **No creerle a la IA sin fuente.** Si dice que una función, una columna o una regla existe,
   buscarla en el repositorio o en la documentación oficial. La IA inventa nombres con seguridad.
8. **Explicar el cambio con palabras propias** en la descripción del PR, junto con las respuestas a
   las preguntas de la semana.

### 6.2 Preguntas de verificación por semana

Cada persona responde las preguntas de su semana en la descripción del PR, con palabras propias.
Si no las puede responder, el PR no está listo, aunque las pruebas pasen.

**Felipe**

- **S2:** ¿Qué pasa si se llama `track()` antes de que la persona dé el permiso? ¿Qué prueba lo demuestra y qué línea del código, si se borra, la hace fallar?
- **S3:** Sin sesión, ¿qué línea del router manda a `/login`? ¿Qué responde el endpoint del contrato si llega el mismo evento dos veces?
- **S4:** ¿Qué columna de `ml.v_gastos` impide ver el valor de la emoción? ¿Por qué el archivo no falla la segunda vez que se corre?
- **S5:** ¿En qué capa se rechaza un tipo de evento desconocido y por qué ahí y no en el controlador?

**Julián**

- **S2:** Para el caso que escribió, ¿cuánto se paga en total y en cuántos meses? ¿Lo calculó a mano o en una hoja aparte, sin usar el motor?
- **S3:** Para una persona simulada, ¿cuánto debe dar `dias_sin_anotar` y por qué? ¿Qué sale si la persona no tiene gastos: `0` o `null`?
- **S4:** ¿Dónde queda guardado el interruptor y con qué clave? ¿Qué prueba demuestra que no se pierde al reiniciar?
- **S5:** ¿Da `n_hormiga_mes` lo mismo que `smallExpenses().count` para la misma persona? Si no, ¿por qué?

**César**

- **S2:** ¿Qué pasa si se corre `generar.py` dos veces sin `limpiar.py` en medio? ¿Cómo se sabe que ningún correo es de una persona real?
- **S3:** ¿Qué hace la tarjeta vacía si alguien la pone en el Inicio? ¿Qué prueba lo demuestra?
- **S4:** ¿Qué pasa si al JSON de la lección le falta un campo? ¿Lo cubre alguna prueba?
- **S5:** Para una persona con 10 gastos, 3 de ellos del sistema y 2 con Kakeibo, ¿cuánto debe dar `cobertura_kakeibo_30d`? ¿Lo calculó a mano?

### 6.3 Qué lleva la descripción del PR

1. Qué hace el cambio, en dos o tres frases propias.
2. El «listo cuando» de la tarjeta, punto por punto, con cómo se comprobó cada uno.
3. Las respuestas a las preguntas de la semana (sección 6.2).
4. Qué se dañó a propósito para probar las pruebas (paso 4) y el caso calculado a mano (paso 5),
   cuando aplique.

---

## 7. Por confirmar

1. **Horas por semana.** El plan v2 habla de medio día de aprendizaje y las horas extra del v3.3
   se revisan el 18-dic. Aquí se toman 4 horas por semana. Lo confirma David.
2. **Felipe en el S2.** El plan v2 dice que trabajar la E0-9 en pareja con Nicolás reemplaza el
   medio día de aprendizaje de Felipe. Si es así, la fila S2 de Felipe se hace dentro de la E0-9.
   Lo confirman David y Nicolás.
3. **Permiso en rinde-mobile.** Felipe, Julián y César necesitan poder subir ramas a `rinde-mobile`
   para sus PR de Flutter. Lo da David.
4. **B15-1 antes del lunes 14.** César arranca el S2 leyendo `ml/README.md` y `ml/run.py`, que
   crea la B15-1 (Felipe, S1). Si no está fusionada el lunes, César empieza por `generar.py`
   conectándose directo a la base local y adopta `run.py` cuando llegue.
5. **Carpeta de los casos de la B20-3.** La tarjeta dice `backend/test/fixtures/`, pero hoy no
   existe `backend/test/`: las pruebas viven junto al código en `backend/src/`. Lo decide David.

---

## 8. Cuándo se revisa este plan

En la Review de cada viernes se miran dos cosas: si el ejercicio de la semana se fusionó y si su PR
trae las respuestas de la sección 6.2. Si no, se anota qué lo frenó y la fila se ajusta para la
semana siguiente.
