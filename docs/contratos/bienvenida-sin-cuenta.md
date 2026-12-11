# Contrato · Bienvenida sin cuenta (B04-1)

**Estado:** propuesta para aprobar · **Dueño:** David (servidor) · **Aprueban:** Nicolás (app) y Felipe (perfil interno)
**Tareas que dependen de este contrato:** B01-1, B02-2, B02-3, B04-2 y B04-3 (Nicolás) · B02-8, B02-7 y E0-16 (David) · B02-6 (Felipe) · B04-5 (Julián)

Este documento fija, antes de programar, qué guarda el celular mientras la persona responde sin cuenta, qué se sube al servidor cuando la crea, en qué orden, qué devuelve el servidor y qué pasa en los casos raros. Lo legal (Ley 1581) queda para E0-15.

## 1. El recorrido

1. Instala la app y responde la bienvenida **sin cuenta** (B01-1).
2. Las respuestas quedan en el celular, cifradas, como borrador anónimo.
3. Llega a **«Guarda tu plan»** (B04-2): resumen de lo que contó, sin cifra «libre», y la casilla «Ayúdanos a mejorar Rinde» sin marcar.
4. Crea la cuenta con Google o con correo.
5. La app **reclama** el borrador anónimo para esa cuenta (§3) y lo sube en orden (§4).
6. El servidor guarda, calcula el perfil interno y devuelve **solo el primer paso** (§5). La cifra aparece en ese momento, ya con cuenta.

**Decisión (10-dic-2026, David):** no se muestra ninguna cifra calculada antes de crear la cuenta y no habrá endpoints de cálculo sin sesión. Así la cifra es la recompensa de crear la cuenta y el servidor no expone cálculos a cualquiera. Patrón observado en Kuma: la cuenta se pide para «guardar el plan» (KUMA-ONB-015) y antes solo hay una vista previa rotulada «Ejemplo» (KUMA-ONB-013).

## 2. Qué guarda el celular sin cuenta

**Dónde:** `SecureDraftStore`, clave `rinde.bienvenida.anon` (hoy `OnboardingController.build` ya usa `'anon'` sin sesión). Cifrado y nunca en logs, igual que el borrador con cuenta.

**Versión:** el borrador pasa de `v: 1` a `v: 2`. `fromJson` **debe leer también la versión 1** y completar los campos nuevos como vacíos. Hoy descarta todo borrador de otra versión, y B02-2 exige que no se pierda lo ya respondido.

### 2.1 Campos que ya existen (sin cambios)

| Campo | Tipo | Opcional | Nota |
|---|---|---|---|
| `position` | int | no | Paso actual |
| `country` / `language` / `languagePicked` | string / string / bool | no | Se suben en §4 paso 1 |
| `sources` | lista de fuentes de ingreso | sí | Se suben en §4 paso 3 |
| `balance` | string (monto crudo) | sí | `''` = no lo dijo; se envía `null`, no `0` |
| `items` | lista de pagos | sí | Viajan como `commitments` |
| `sentWelcome`, `welcomeConfirmed`, `welcomeKey`, `sourcesSent`, `confirmedBalance` | — | — | Marcas de envío y reintento. Se siguen usando igual (§4) |

### 2.2 Campos nuevos

| Campo en el borrador y en la API | Tipo | Valores | Omitido | Lo crea |
|---|---|---|---|---|
| `debts` | lista de strings | `tarjeta`, `cuotas`, `prestamo_banco`, `prestamo_informal`, `ninguna` (esta última va sola) | `null` | B02-2 |
| `improveFirst` | string | `gastos`, `ahorro`, `deudas`, `aprender` | `null` | B02-3 |
| `usuallyEnough` | string | `si`, `a_veces`, `casi_nunca` | `null` | B02-3 |
| `dataConsent` | bool | `true` / `false` | `false` (casilla sin marcar) | B04-2 |
| `pendingEmail` | string | correo con el que se registró desde «Guarda tu plan» | ausente | B04-3, solo para el caso 1 de §6 |

- **Nombres.** La API usa camelCase, como el cuerpo actual (`incomeType`, `payDays`, `balance`, `commitments`). La base usa snake_case: `deudas_declaradas`, `que_mejorar`, `te_alcanza` (B02-8).
- **`prestamo_informal`** existe porque la lección L05 se activa solo con crédito informal **declarado** en la bienvenida (CONTRATOS §5.1). Las opciones exactas y sus textos los aprueban Felipe y Julián en este PR.
- **«Prefiero omitir»** guarda `null`, nunca un valor inventado.

## 3. Reclamar el borrador anónimo (el punto más delicado)

Hoy, al iniciar sesión, el controlador pasa a leer `rinde.bienvenida.<id>` y el borrador anónimo queda huérfano en `rinde.bienvenida.anon`. La regla es esta:

- El borrador anónimo **solo se pasa a la cuenta que se crea o se abre desde «Guarda tu plan»**. Nunca a un inicio de sesión cualquiera.
- Al reclamarlo, la app lo copia a `rinde.bienvenida.<id>` y borra `rinde.bienvenida.anon` en el mismo paso.
- **Motivo (privacidad, Ley 1581):** si otra persona inicia sesión después en el mismo celular, no puede heredar las respuestas de plata de quien respondió.

## 4. Qué se sube y en qué orden

Con sesión y borrador reclamado, la app sube en este orden. Cada paso se reintenta solo, sin saltarse al siguiente:

| # | Llamada | Lleva | Por qué en este orden |
|---|---|---|---|
| 1 | `PATCH /api/v1/users/me` | `country`, `language` | Fija moneda y formato antes de guardar montos. Hoy `saveRegion` lo manda en el paso País con sesión; sin cuenta se difiere hasta aquí |
| 2 | `POST /api/v1/money-profile/welcome` + cabecera `Idempotency-Key` | `balance`, `commitments`, `incomeType: null`, `payDays: []`, `debts`, `improveFirst`, `usuallyEnough` | Guarda el perfil y calcula el primer paso. La **misma llave** en todos los reintentos del mismo envío (`docs/idempotencia-bienvenida.md`) |
| 3 | `PUT /api/v1/money-profile/sources` | `sources` | Va **después** de la bienvenida: la bienvenida manda `incomeType: null` y, si fuera después, borraría el tipo de ingreso |
| 4 | Permiso de datos (E0-16) | `dataConsent` | El campo y la llamada los define E0-15. Solo se envía si es `true`; el valor por defecto del servidor es `false` |

- **Si algo falla a mitad**, se mantiene lo que la app ya hace: anotar el envío **antes** de mandarlo (`sentWelcome` + `welcomeKey`), y al reabrir se retoma desde el paso pendiente.
- **El borrador se borra solo cuando el servidor confirmó los 4 pasos**, como hoy hace `_done`.
- Un cuerpo vacío `{}` en el paso 2 sigue significando «Ahora no» y responde 200.

## 5. Qué responde el servidor

`POST /money-profile/welcome` responde `200` con el perfil, como hoy, **más** `firstStep`:

| Campo | Valores | Nota |
|---|---|---|
| `firstStep` | `repartir`, `anotar`, `pagos` | Los nombres finales se acuerdan con Nicolás antes de B04-2 (B02-7) |

- **Nunca** se devuelve `perfil_inicial` (estable, por organizar o prioritario), ni aquí ni en `GET /money-profile`. El diagnóstico es interno: decide el primer paso y nada más.
- Una repetición con la misma `Idempotency-Key` devuelve el mismo `firstStep` guardado, sin recalcular.

**Errores** (formato actual de la API):

| Código | Cuándo |
|---|---|
| `422 VALIDATION_ERROR` | Un valor fuera de las listas de §2.2. `details[].field` dice cuál |
| `400 VALIDATION_ERROR` | `Idempotency-Key` mal formada |
| `409 IDEMPOTENCY_KEY_REUSED` | Misma llave con otros datos |
| `401 TOKEN_EXPIRED` | Sesión vencida: se renueva y se reintenta el mismo paso |

## 6. Casos raros

| # | Caso | Qué pasa |
|---|---|---|
| 1 | **Registro con correo.** No hay sesión hasta confirmar el correo (`register_screen.dart`) | El borrador sigue como `anon` y guarda `pendingEmail`. En el primer inicio de sesión **con ese mismo correo** se reclama y se sube. Con otro correo no se reclama |
| 2 | **La cuenta ya tenía bienvenida** (`welcomeDone = true`), por ejemplo, entra con Google a una cuenta vieja | **No se envía la bienvenida:** pisaría el saldo (ver «Límite conocido» en `docs/idempotencia-bienvenida.md`). Se descarta el borrador y se muestra un aviso breve: «Ya tenías un plan guardado; seguimos con ese». No se pregunta nada. Si la cuenta existe pero con `welcomeDone = false`, se reclama y se sube normal |
| 3 | **«Ya tengo cuenta»** desde el inicio de la bienvenida | Se salta todo y no se reclama nada. Si había un borrador `anon`, se borra al iniciar sesión con éxito |
| 4 | **¿Cuándo se borra el borrador?** | Solo cuando el servidor confirmó los 4 pasos de §4. Si el llavero no se puede leer (`draftUnreadable`), no se borra ni se pisa |
| 5 | **Otra persona inicia sesión en el mismo celular** | No recibe el borrador anónimo (§3). Solo lo recibe la cuenta creada o abierta desde «Guarda tu plan», o la del correo pendiente del caso 1 |

## 7. Servidor: parches y columnas

- En `develop` ya existen los parches **041** (`compromisos_frecuencias`), **042** (`cuotas_hasta_360`) y **043** (`integridad_financiera`). El plan v2 reservaba 041 y 042, y eso ya no vale.
- **Reserva:** B02-8 usa el **044** y E0-16 el **045**. Si al fusionar ya existe otro parche nuevo (por ejemplo, del esquema `ml`), se toma el siguiente número libre.
- **B02-8 (parche 044)** agrega a `perfiles_financieros`: `deudas_declaradas`, `que_mejorar`, `te_alcanza`, `perfil_inicial` y `perfil_reglas_version`. `GET /money-profile` no devuelve las dos últimas.
- **E0-16 (parche 045):** el permiso de datos, según E0-15.

## 8. Lo que queda para E0-15 (Ley 1581)

- El texto legal de la autorización y su versión. Lo redacta Ricardo (E0-14).
- El nombre del campo del permiso en `/users/me`, cómo se retira y qué se guarda (versión y fecha).
- Este contrato solo fija lo técnico: la casilla empieza **sin marcar**, el valor viaja en el borrador como `dataConsent` y se envía en el paso 4 de §4.

## 9. Pendiente de aprobar en este PR

- [ ] Nicolás: nombres y tipos de §2.2, la regla de reclamo de §3 y los casos de §6.
- [ ] Felipe: valores de `debts`, `improveFirst` y `usuallyEnough`, y que el perfil nunca viaje a la app.
- [ ] Nicolás y David: nombres de `firstStep`.
