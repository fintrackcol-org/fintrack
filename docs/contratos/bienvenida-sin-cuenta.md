# Contrato · Bienvenida sin cuenta (B04-1) — V1.1

| | |
|---|---|
| **Tarjeta** | B04-1 · Contrato de la bienvenida sin cuenta |
| **Dueño** | David (servidor). **Aprobado por David el 12-dic-2026** (Nicolás y Felipe ya no aprueban contratos: decisión de David del 12-dic) |
| **Versión** | **V1.1**, borrador del 11-dic-2026. Reemplaza la V1 de la PR 259 después de la auditoría de ChatGPT (16 hallazgos, NO GO para la V1) |
| **Estado** | Versión final para aprobación humana. Pasó una ronda de auditoría de ChatGPT, la única: David decidió el 11-dic una sola ronda por documento. David tomó DB1 a DB6 el 11-dic (§11). **Aprobado por David el 12-dic-2026.** Ajuste del 12-dic: línea de PE2 en el §9 |
| **Tareas que dependen** | B01-1, B02-2, B02-3, B04-2 y B04-3 (Nicolás) · B02-8, B02-7 y E0-16 (David) · B02-6 (Felipe) · B04-5 (Julián) |

Cómo leer este documento:
- **Verificado** = lo leí en el código y cito archivo y línea. Servidor: rama `develop`, commit faadf64. App: `rinde`, rama `main`, commit 2fbd52c.
- **Regla** = lo que este contrato fija para B04-3 y B02-8.
- Nada de esto está programado. Ninguna regla se probó contra el software: las pruebas del §10 son criterios de aceptación para las tarjetas que lo construyen.

Este documento fija, antes de programar:
- qué guarda el celular mientras la persona responde sin cuenta;
- cómo pasa eso a una cuenta, y solo a la correcta;
- qué se sube, en qué orden y cómo se retoma si algo se corta;
- qué devuelve el servidor;
- qué pasa en los casos raros.

Lo legal (Ley 1581) es de E0-15.

## Qué cambió frente a la V1

| # | Cambio | Hallazgo |
|---|---|---|
| 1 | El borrador solo pasa a una cuenta con un **intento de guardado** iniciado en «Guarda tu plan», y después de que la persona **confirma la cuenta de destino** | F01 |
| 2 | Paso del borrador en cuatro pasos que se pueden retomar, con escrituras que informan si fallaron | F02 |
| 3 | «La cuenta ya tenía bienvenida» solo aplica si el envío no es de este intento. Si es propio, se retoma, como ya hace la app | F03, F14 |
| 4 | La bienvenida y las fuentes viajan con `expectedVersion`. Dos teléfonos ya no se pisan | F04 |
| 5 | Estado por etapa guardado en el borrador. Lo enviado ya no se edita | F05 |
| 6 | **El primer paso se pide al final**, con todos los datos guardados, y queda fijo: llamada nueva de cierre | F06, F07 |
| 7 | Reglas exactas de `debts`, `improveFirst` y `usuallyEnough`. Campo ausente ≠ `null` | F08, F13 |
| 8 | El permiso usa la ruta de E0-15 y nunca se infiere | F09 |
| 9 | El borrador sin reclamar vence a los 30 días. Se borra al reinstalar y no viaja en las copias de seguridad | F10 |
| 10 | La moneda queda fija en el borrador. Si la cuenta usa otra, no se manda ningún monto | F11 |
| 11 | El perfil interno solo sale por listas permitidas; los errores no llevan datos | F12 |
| 12 | Versiones: la app lee borradores v1 y v2 y no pisa uno más nuevo; el flujo se habilita solo con un servidor compatible | F13 |
| 13 | Tabla de errores completa y qué hacer con cada uno | F15 |
| 14 | Ya no se reservan números de parche: se toma el siguiente libre al fusionar | F16 |
| 15 | Se corrige la V1: la app **no reintenta sola** (hoy no lo hace, `onboarding_controller.dart:524-527`); retoma al reabrir o con el botón | — |

---

## 1. El recorrido

1. La persona instala la app y responde la bienvenida **sin cuenta** (B01-1).
2. Las respuestas quedan en el celular, cifradas, como borrador anónimo.
3. Llega a **«Guarda tu plan»** (B04-2): ve un resumen de lo que contó, sin cifra «libre», y la casilla «Ayúdanos a mejorar Rinde» sin marcar.
4. Toca crear la cuenta con Google o con correo. La app anota un **intento de guardado** antes de abrir el inicio de sesión (§3).
5. Con la sesión abierta, la app muestra **a qué cuenta va a guardar** y la persona lo confirma (§3).
6. La app pasa el borrador a esa cuenta y sube las cuatro etapas en orden (§4).
7. Al final pide el **primer paso** (§5). Recién ahí aparece una cifra, ya con cuenta.

**Decisión que se conserva (10-dic-2026, David):** no se muestra ninguna cifra calculada antes de crear la cuenta y no hay rutas de cálculo sin sesión. Patrón observado en Kuma: la cuenta se pide para «guardar el plan» (KUMA-ONB-015) y antes solo hay una vista previa rotulada «Ejemplo» (KUMA-ONB-013).

## 2. Qué guarda el celular sin cuenta

### 2.1 Hoy (verificado)

- `SecureDraftStore` guarda un borrador por persona, con clave `rinde.bienvenida.<id>` (`draft_store.dart:22`). Sin sesión, el controlador usa `anon` (`onboarding_controller.dart:148-149`).
- Si el llavero no responde, `read` devuelve `draftUnreadable` y no se borra nada (`draft_store.dart:27-31`). Si el contenido está dañado, lo borra (`:33-39`).
- **`write` y `clear` se tragan los errores** (`draft_store.dart:43-56`): quien llama no sabe si se guardó o se borró.
- Un borrador de otra versión se descarta entero (`onboarding_draft.dart:41`). La versión actual es 1 (`:80`).
- `FlutterSecureStorage` se usa con las opciones por defecto en todos los almacenes de la app (por ejemplo, `draft_store.dart:19`).
- El `AndroidManifest.xml` principal no dice nada de copias de seguridad (`android/app/src/main/AndroidManifest.xml:8-11`). En Android eso significa `allowBackup = true`.
- En iOS, el llavero **no se borra al desinstalar** la app (comportamiento del sistema; hay que comprobarlo en B04-3 con un iPhone).

### 2.2 Reglas del almacenamiento (B04-3)

**A1. Escrituras que avisan.** `write` y `clear` devuelven si funcionaron. El paso del borrador (§3) y las marcas de envío (§4) **no siguen** si su escritura falló: sin la marca guardada no se manda nada.

**A2. Dañado y bloqueado.**
- Ilegible porque el llavero está bloqueado: no se escribe encima ni se borra (como hoy). Se ofrece «Intentar de nuevo».
- Dañado (no es JSON): se borra, como hoy, sin registrar su contenido.

**A3. Vencimiento del borrador anónimo (DB2).** Si nadie lo reclamó, el borrador `anon` se borra 30 días después de su última edición (`updatedAt`). Lo revisa la app cada vez que abre. El borrador de una persona con sesión no vence.

**A4. Reinstalación.**
- La primera vez que la app abre después de instalarse (no hay una marca en `SharedPreferences`, que el sistema sí borra al desinstalar), borra `rinde.bienvenida.anon` y `rinde.permiso.pendiente`.
- Así, en iOS, un borrador viejo no reaparece después de reinstalar.

**A5. Copias de seguridad (DB5).** `android:allowBackup="false"` en el manifiesto de la app. Lo cifrado no debe restaurarse en otro teléfono: allá queda ilegible y la bienvenida se quedaría en «Intentar de nuevo» para siempre.

**A6. Nunca en registros.** Ni el borrador, ni el correo pendiente, ni la llave van a logs, analítica ni Crashlytics (como hoy).

### 2.3 Versión del borrador

- Pasa de `v: 1` a `v: 2`.
- `fromJson` lee **v1 y v2**. A un v1 le pone los campos nuevos vacíos y **conserva sus marcas de envío** (`sentWelcome`, `welcomeKey`, `sourcesSent`, `confirmedBalance`).
- Un borrador con versión **mayor que 2** se trata como ilegible: no se pisa. Así una app vieja no borra lo que escribió una más nueva.

### 2.4 Campos que ya existen (sin cambios)

| Campo | Tipo | Nota |
|---|---|---|
| `position` | int | Paso actual |
| `country` / `language` / `languagePicked` | string / string / bool | Se suben en la etapa 1 |
| `sources` | lista | Se suben en la etapa 3 |
| `balance` | string (monto crudo) | `''` = no lo dijo; se envía `null`, no `0` |
| `items` | lista de pagos | Viajan como `commitments` |
| `sentWelcome`, `welcomeConfirmed`, `welcomeKey`, `sourcesSent`, `confirmedBalance` | — | Marcas de la etapa 2 y de la 3. Se usan igual que hoy (`onboarding_draft.dart:96-115`) |

### 2.5 Campos nuevos del borrador

| Campo | Tipo | Valores | Si no lo respondió | Lo crea |
|---|---|---|---|---|
| `updatedAt` | fecha y hora | Última edición | — | B04-3 |
| `currency` | ISO 4217 | Moneda del país elegido al escribir montos (`regionForCountry(country).currency`) | — | B04-3 |
| `debts` | lista de strings | `tarjeta`, `cuotas`, `prestamo_banco`, `prestamo_informal`, o solo `ninguna` | `null` | B02-2 |
| `improveFirst` | string | `gastos`, `ahorro`, `deudas`, `aprender` | `null` | B02-3 |
| `usuallyEnough` | string | `si`, `a_veces`, `casi_nunca` | `null` | B02-3 |
| `dataConsent` | `null` / `true` / `false` | `null` = no lo ha visto; `false` = lo dejó sin marcar al guardar; `true` = lo marcó | `null` | B04-2 |
| `claim` | objeto | Intento de guardado (§3) | ausente | B04-3 |
| `stages` | objeto | Estado de cada etapa (§4) | ausente | B04-3 |

- **Nombres.** La API usa camelCase y la base snake_case: `deudas_declaradas`, `que_mejorar`, `te_alcanza` (B02-8).
- **`prestamo_informal`** existe porque la lección L05 se activa solo con crédito informal **declarado** en la bienvenida (CONTRATOS §5.1). Las opciones y sus textos los aprueban Felipe y Julián.
- **«Prefiero omitir»** guarda `null`. Nunca un valor inventado, nunca `0`, nunca `ninguna`.
- El correo pendiente ya no es un campo suelto: va dentro de `claim` (§3).

## 3. Pasar el borrador a una cuenta (el punto más delicado)

**El dueño del borrador es la cuenta con sesión que la persona confirmó en pantalla.** No es el correo que escribió, ni la cuenta que Google eligió por defecto.

### 3.1 El intento de guardado

Al tocar «Crear cuenta con Google» o «Crear cuenta con correo» en «Guarda tu plan», **antes** de abrir el inicio de sesión, la app escribe en el borrador `anon`:

```json
"claim": { "attemptId": "c-<128 bits al azar>", "method": "google", "email": null, "startedAt": "2026-12-14T15:02:11Z", "userId": null, "confirmedAt": null }
```

- Con correo, `email` es el correo escrito, en minúsculas.
- Si esa escritura falla (A1), no se abre el inicio de sesión y se muestra el error.
- Tocar otra vez «Crear cuenta» reemplaza el intento (nuevo `attemptId`).
- **Vence a las 24 h:** lo que dura el enlace del correo (`VERIFY_TOKEN_HOURS`, `auth.service.js:42`). Si vence, el borrador sigue `anon` y hay que volver a tocar «Guarda tu plan».

### 3.2 Quién puede reclamar

Al abrirse una sesión con usuario `U`, el borrador `anon` pasa a `U` **solo si** se cumplen las tres condiciones:

1. Tiene un `claim` vigente (no vencido, sin `userId` de otra persona).
2. Si el método es correo: el correo de la sesión (lo confirmó el servidor al verificar) es igual a `claim.email`. Si es Google, no hace falta, porque la condición 3 lo cubre.
3. **La persona confirma en pantalla** (DB1): «Vamos a guardar tus respuestas en **ana@correo.com**». Botones: «Guardar aquí» y «No es mi cuenta».
   - «No es mi cuenta» cierra la sesión y deja el borrador `anon` como estaba.
   - La pantalla **no muestra montos** hasta que la persona confirma.

Con un inicio de sesión cualquiera, o si se cancela, falla o abre otra identidad, **no se reclama nada**.

### 3.3 Cómo se pasa (se puede retomar en cualquier punto)

Hay dos claves separadas en el llavero, así que no hay una transacción que cubra las dos. Se hace en este orden, y cada paso solo sigue si el anterior quedó escrito (A1):

| Paso | Qué hace | Si la app se cierra justo después |
|---|---|---|
| 1 | Escribe `claim.userId = U` y `claim.confirmedAt` en el borrador `anon` | Al abrir, ve que el `anon` ya tiene dueño `U`: sigue en el paso 2. El destino **ya no cambia** |
| 2 | Escribe en `rinde.bienvenida.U` el mismo borrador (con `claim`) | Al abrir, sigue en el paso 3 |
| 3 | Lee `rinde.bienvenida.U` y comprueba que tiene el mismo `attemptId` y las mismas respuestas | Si no coincide, repite el paso 2 |
| 4 | Borra `rinde.bienvenida.anon` | Si el borrado falla, al abrir se ve un `anon` con dueño cuyo `attemptId` ya está en `U`: se vuelve a intentar borrar |

- Los pasos 2 a 4 no necesitan sesión: el destino ya quedó fijo en el paso 1. Se terminan en el siguiente arranque, haya o no sesión.
- Un `anon` con `claim.userId` **no se muestra** en la bienvenida sin cuenta y **no lo puede reclamar nadie más**.
- Si `rinde.bienvenida.U` ya tenía un borrador sin enviar: no se mezclan. Se conserva el de `U` y el `anon` se borra después de avisar: «Ya tenías respuestas guardadas en esta cuenta; seguimos con esas».
- Mientras pasa el borrador, las respuestas son de solo lectura. Lo que quiera cambiar después lo cambia en Mi plata.

### 3.4 Cambio de cuenta a mitad de camino

- Antes de cada llamada de §4, la app comprueba que la sesión sigue siendo de `claim.userId`. Si no, no llama.
- Una respuesta que llega después de un cambio de cuenta **no escribe** en ningún borrador. Hoy el controlador ya escribe en la clave con que se construyó (`onboarding_controller.dart:149`, `:685-686`).
- Al cerrar sesión se cancela lo que esté esperando y el borrador de `U` queda guardado para cuando `U` vuelva.

## 4. Qué se sube y en qué orden

### 4.1 Las cuatro etapas y el cierre

Con el borrador ya en `U`:

| # | Llamada | Lleva | Para qué y en qué orden |
|---|---|---|---|
| 1 | `PATCH /api/v1/users/me` | `country`, `language`, `currency` (como hoy `saveRegion`, `onboarding_repository.dart:130-142`) | Fija la moneda antes de guardar montos (R-M1 del §4.4) |
| 2 | `POST /api/v1/money-profile/welcome` + `Idempotency-Key` | `balance`, `commitments`, `incomeType: null`, `payDays: []`, `debts`, `improveFirst`, `usuallyEnough`, **`expectedVersion`** | Guarda el perfil. Se envía la `version` leída en `GET /money-profile` justo antes |
| 3 | `PUT /api/v1/money-profile/sources` | `sources`, **`expectedVersion`** (la `version` que devolvió la etapa 2) | Va **después** de la 2: la 2 manda `incomeType: null` y borraría el tipo de ingreso |
| 4 | `PUT /api/v1/users/me/data-consent` (E0-15 §4.2) | `{ granted: true, version, source: "bienvenida" }` | **Solo si `dataConsent` es `true`.** Con `null` o `false` se salta: el servidor ya tiene `false` |
| Cierre | `POST /api/v1/money-profile/first-step` (§5, nueva) | sin cuerpo | Pide el primer paso con todo ya guardado |

- **Una etapa por vez.** No se salta a la siguiente sin la confirmación de la anterior.
- **El borrador se borra solo cuando el cierre respondió 200.** Antes se escribe `{v: 0}` y después se borra, como hace hoy `_done` (`onboarding_controller.dart:716-722`).
- **No hay reintento automático en bucle** (como hoy, `:524-527`). Si una etapa falla, el borrador queda, la pantalla muestra el error con «Intentar de nuevo», y al reabrir la app se retoma desde la etapa pendiente.

### 4.2 Estado por etapa (`stages`)

Cada etapa tiene uno de estos estados: `pending`, `sent`, `done` o `skipped`.

| Regla | Detalle |
|---|---|
| Marca antes de enviar | Se escribe `sent` **antes** de la llamada. Si no se pudo escribir (A1), no se llama |
| Confirmación | `done` solo con una respuesta 2xx válida, o después de comprobar con `GET /money-profile` que el servidor ya lo tiene (como `_landed` hoy, `onboarding_controller.dart:765-785`) |
| Respuesta dudosa | Espera vencida o 5xx: la etapa queda `sent` y se reconcilia al retomar, **antes** de volver a enviar. Nunca se da por guardada sin comprobarlo |
| Lo enviado no se edita | Desde que una etapa está `sent`, su contenido queda fijo y se reenvía igual. Etapa 2: la misma llave mientras el cuerpo sea el mismo (`:602-605`) |
| Llave vieja | Una etapa 2 en `sent` con más de 30 días no se reenvía con la misma llave (el servidor la olvida a los 30 días, `idempotency.repository.js:36`): primero se reconcilia |

### 4.3 La cuenta ya tenía bienvenida

Antes de la etapa 2, la app lee `GET /money-profile`:

| Lo que ve | Qué hace |
|---|---|
| `welcomeDone = false` | Sigue normal |
| `welcomeDone = true` **y** el borrador tiene una marca `sentWelcome` propia | Es su propio envío, que se cortó: reconcilia y sigue (la app ya lo hace, `onboarding_controller.dart:231-255`) |
| `welcomeDone = true` **sin** marca propia | La bienvenida la hizo otro intento (otro teléfono, otra vez). **No se envía la etapa 2** porque pisaría el saldo. Muestra: «Ya tenías un plan guardado en esta cuenta; seguimos con ese. Tus respuestas de ahora no se guardaron». Con «Entendido», hace la etapa 4 si `dataConsent` es `true` (E0-15 caso 7) y después borra el borrador. No hay cierre |

### 4.4 Moneda (F11)

- **R-M1.** El borrador guarda en `currency` la moneda del país elegido **antes** de escribir montos. La bienvenida sin cuenta pide el país primero, así que siempre se conoce.
- **R-M2.** Si la persona cambia de país después de escribir montos y la moneda cambia, la app avisa y vuelve al saldo y a los pagos para que los revise. **No convierte nada.**
- **R-M3.** La etapa 1 debe devolver `currency` igual a la del borrador. Hoy, si la cuenta ya tiene montos en otra moneda, el servidor responde `409 CURRENCY_LOCKED` (`users.service.js:91-98`) y la app guarda solo país e idioma (`onboarding_repository.dart:137-141`). En ese caso **no se manda ningún monto**. La app explica: «Tu cuenta ya usa USD y tus respuestas están en COP. Revisa los montos en USD». Después vuelve al saldo.

### 4.5 Concurrencia entre teléfonos (F04)

Verificado:
- El servidor ya acepta `expectedVersion` en la bienvenida y en las fuentes (`money-profile.controller.js:83-89`, `:159-161`). La comprueba **dentro** de la misma transacción que reclama la llave y guarda el perfil (`money-profile.repository.js:240-270`).
- `GET /money-profile` devuelve `version: 0` si todavía no hay perfil (`money-profile.service.js:47-48`). Un perfil nuevo nace con versión 1 (`01_schema.sql:338`).
- Con versión 0, el primer teléfono inserta el perfil. El segundo choca con `ON CONFLICT ... WHERE p.version = 0` y recibe `409 PROFILE_CHANGED` sin cambiar nada (`money-profile.repository.js:71-85`).
- **Hoy la app no envía `expectedVersion` en la bienvenida.** Solo lo usa `money_writer.dart:97`.

Reglas:
- Las etapas 2 y 3 del flujo nuevo **siempre** llevan `expectedVersion`.
- Con `409 PROFILE_CHANGED`: no se reintenta con otra llave. Se vuelve a leer el perfil y se aplica el §4.3.
- Una llave nueva nunca sirve para saltarse el control de versión.

## 5. Qué responde el servidor

### 5.1 Bienvenida (etapa 2)

`POST /money-profile/welcome` responde `200` con el perfil, como hoy. B02-8 agrega al perfil (también en `GET /money-profile`):

| Campo | Tipo | Nota |
|---|---|---|
| `debts` | lista o `null` | Lo guardado |
| `improveFirst` | string o `null` | Lo guardado |
| `usuallyEnough` | string o `null` | Lo guardado |

**No** trae `firstStep`. Una repetición con la misma llave responde el perfil **actual**, como hoy (`docs/idempotencia-bienvenida.md`). Por eso no puede prometer un resultado guardado.

### 5.2 Validación de los campos nuevos (B02-8)

| Campo | Reglas | Error |
|---|---|---|
| `debts` | `null`, o `["ninguna"]`, o de 1 a 4 valores distintos de `tarjeta`, `cuotas`, `prestamo_banco`, `prestamo_informal` | `[]`, repetidos, desconocidos o `ninguna` junto a otro: 422 con `field: debts` |
| `improveFirst` | `null` o uno de los cuatro valores exactos | 422 |
| `usuallyEnough` | `null` o uno de los tres valores exactos | 422 |
| `balance`, `commitments` | Sin cambios: los límites actuales de `parseWelcome` y `readCommitment` (`money-profile.validator.js:211-224`, máximo `9.999.999.999,99`, `:8`) | 422 como hoy |
| `expectedVersion` | Sin cambios (`:233-240`) | 422 |

**Campo ausente ≠ `null`:**
- Si el campo **no viene** en el cuerpo, la columna no cambia. Una app vieja no borra lo que respondió en la nueva.
- Si viene `null`, la persona prefirió omitir y se guarda `null`.
- Un cuerpo `{}` sigue significando «Ahora no». No borra un perfil que ya existe (`money-profile.service.js:110-113`).

### 5.3 Primer paso (cierre) — llamada nueva (DB4)

`POST /api/v1/money-profile/first-step` · `requireAuth` · sin cuerpo · `Cache-Control: private, no-store` · la construye **B02-7**, sobre las columnas de B02-8

> Hoy los criterios de B02-7 en ClickUp piden que «la respuesta de la bienvenida trae el primer paso» y que la repetición con la misma llave dé el mismo. Con el código actual eso no se puede cumplir (F07), así que esos criterios hay que cambiarlos a esta llamada.

- Si el perfil todavía no tiene diagnóstico, el servidor lo calcula **con lo ya guardado** (bienvenida y fuentes). Guarda `perfil_inicial` y `perfil_reglas_version` (columnas de B02-8) una sola vez: `UPDATE ... WHERE perfil_inicial IS NULL`.
- Si ya lo tenía, devuelve el guardado. **Repetir la llamada siempre da lo mismo**, aunque después cambie el perfil.
- Las reglas son de B02-6 (Felipe) y B02-7 (David). Si la persona omitió todo, se aplica la regla de respaldo de B02-7, que debe existir. Nunca se inventa saldo, tasa ni recomendación.
- El permiso de datos **no** condiciona este cálculo: es parte del servicio.

Respuesta `200`:

```json
{ "firstStep": "pagos", "rulesVersion": "perfil-1" }
```

| Campo | Valores | Nota |
|---|---|---|
| `firstStep` | `repartir`, `anotar`, `pagos` | Nombres finales: los acuerdan Nicolás y David antes de B04-2 |
| `rulesVersion` | texto | Versión de las reglas que lo calcularon |

Si la bienvenida no está hecha: `409 WELCOME_PENDING` (nombre propuesto) y no se calcula nada.

### 5.4 El perfil interno nunca sale (F12)

- `perfil_inicial` y `perfil_reglas_version` **no** salen por ninguna respuesta: ni `GET /money-profile`, ni la bienvenida, ni el cierre, ni errores.
- Hoy `GET /money-profile` arma su respuesta campo por campo (`money-profile.service.js:31-56`). B02-8 mantiene esa **lista permitida** y no devuelve la fila completa.
- No van a la analítica ni a los registros. Como `error.middleware.js:46` registra el error completo, los errores de estas rutas no llevan respuestas ni montos.
- La prueba T31 revisa todas esas salidas.

### 5.5 Errores y qué hace la app (F15)

| Respuesta | Etapa | Qué hace la app |
|---|---|---|
| `400 VALIDATION_ERROR` | 2 | Llave mal formada: error de la app. No reintenta; se reporta sin datos |
| `401 TOKEN_EXPIRED` | Todas | Renueva la sesión. Si la sesión renovada es de otra persona (no debería), no sigue |
| `409 IDEMPOTENCY_KEY_REUSED` | 2 | La llave ya se usó con otro cuerpo: se trata como **en duda** y se reconcilia, como hoy (`onboarding_controller.dart:636-639`) |
| `409 PROFILE_CHANGED` | 2, 3 | Otro teléfono cambió el perfil: se aplica el §4.3. No se usa una llave nueva para forzar |
| `409 CURRENCY_LOCKED` | 1 | R-M3 |
| `409 CONSENT_OUTDATED` | 4 | La etapa queda `done` sin permiso; el interruptor de Cuenta queda apagado (E0-15 §5) |
| `409 WELCOME_PENDING` | Cierre | Vuelve a la etapa 2 |
| `422 VALIDATION_ERROR` | 2, 3, 4 | No se reintenta igual. Se muestra el campo (`details[].field`) y se lleva a corregirlo |
| `429 RATE_LIMITED` | Todas | Espera; respeta `Retry-After` si viene |
| `500` o espera vencida | Todas | En duda: se reconcilia con `GET` antes de reenviar. Nunca se supone que se deshizo |
| Sin conexión | Todas | La etapa no salió: queda `pending`, «Intentar de nuevo» |

## 6. Casos raros

| # | Caso | Qué pasa |
|---|---|---|
| 1 | **Registro con correo.** No hay sesión hasta confirmar el correo | El intento queda en el `anon` con `method: email` y el correo (§3.1). Se reclama solo en un inicio de sesión **con ese correo**, antes de 24 h y con la confirmación del §3.2. Con otro correo no se reclama |
| 2 | **La cuenta ya tenía bienvenida** | §4.3: si el envío es propio, se retoma; si no, se avisa, se respeta el plan guardado y no se pisa nada |
| 3 | **Inicio de sesión normal con respuestas sin guardar en el celular** (por ejemplo, «Ya tengo cuenta») | No se reclama solo (DB3). Después del inicio de sesión, si el `anon` tiene respuestas, la app pregunta sin mostrarlas: «Hay respuestas sin guardar en este celular. ¿Son tuyas?». «Sí, guardarlas aquí» anota un intento para esta cuenta (§3.1) y pide la confirmación del §3.2 (condición 3). «No, borrarlas» las borra. Si no responde, se quedan hasta que venzan (A3) |
| 4 | **¿Cuándo se borra el borrador?** | Después del cierre (§4.1), tras «Entendido» en el §4.3, con «No, borrarlas» en el caso 3, o cuando vence (A3). Ilegible: nunca (A2) |
| 5 | **Otra persona inicia sesión en el mismo celular** | No recibe el borrador: no tiene intento vigente ni lo confirma (§3.2). Un `anon` con dueño no se muestra a nadie (§3.3) |
| 6 | **La app se cierra en cualquier punto** | §3.3 para el paso del borrador y §4.2 para las etapas: se retoma desde la marca guardada, sin duplicar |
| 7 | **Dos teléfonos con la misma cuenta** | §4.5: el segundo recibe 409 y aplica el §4.3 |
| 8 | **App vieja o servidor viejo** | §7 |

## 7. Compatibilidad entre versiones (F13)

- **App nueva con servidor viejo.**
  - La app habilita «Guarda tu plan» solo si `GET /money-profile` trae la clave `debts`, aunque sea `null`. Eso prueba que B02-8 está desplegado.
  - Si no la trae, la persona puede crear la cuenta, pero el borrador no se sube y la app muestra «Estamos actualizando Rinde; tus respuestas quedan guardadas».
  - **Puerta de salida:** B02-8 y la llamada del cierre (B02-7) deben estar en producción antes de publicar en las tiendas la versión de la app con B04-3.
- **App vieja con servidor nuevo.** Los campos nuevos son opcionales: la app vieja no los manda y el servidor no toca esas columnas (§5.2).
- **Borrador v1 en una app nueva:** §2.3.

## 8. Servidor: parches y columnas (F16)

- En `develop` el último parche es el **043** (`043_integridad_financiera.sql`).
- **Ya no se reservan números.** La V1 reservaba 044 y 045, pero 044 también lo nombra B23-1 (`044_agent_actions`) y 045 lo reclaman B04-1 y B13-5 (E0-15 §10). Cada tarjeta toma el **siguiente número libre al fusionar**, y los contratos nombran el parche por su contenido.
- **B02-8** agrega a `perfiles_financieros`: `deudas_declaradas`, `que_mejorar`, `te_alcanza`, `perfil_inicial` y `perfil_reglas_version`. Las dos últimas no salen nunca (§5.4). **B02-7** agrega la llamada del cierre (§5.3).
- **E0-16:** la tabla del permiso, según E0-15.
- La revisión del PR comprueba en `develop` que el número no está tomado (T36).

## 9. El permiso de datos (F09)

Lo define E0-15. B04-1 solo fija cómo llega desde la bienvenida:

- La casilla empieza **sin marcar**. No marcarla no es lo mismo que no haberla visto: `dataConsent` empieza en `null` y pasa a `false` o `true` al tocar «Crear cuenta».
- Viaja en la etapa 4, **solo si es `true`**, con `source: "bienvenida"`.
- Un `true` del borrador nunca pisa una decisión posterior: el servidor lo ignora si la persona ya tiene filas (E0-15 R12).
- La analítica no se enciende por guardar el borrador, por iniciar sesión ni por el `true` del borrador. Se enciende solo con el 200 de la etapa 4 (E0-15 §5).
- Antes de la cuenta no se envía ningún evento (E0-15 PD5 = A).
- La casilla **se vuelve a mostrar** en la confirmación del §3.2, con el valor que traía el borrador (E0-15 PE2). El borrador guarda la versión y el idioma del texto que vio la persona, y la app maneja 200, 409 y 503 como dice E0-15 §5.3. (Agregado el 12-dic.)

## 10. Casos de prueba

Los 36 casos de la auditoría (T01-T36), con su resultado esperado, la tarjeta que los corre y el tipo de prueba, están en `B04-1 — Casos de prueba — V1.1.md`. **Ninguno se ha corrido:** el software no existe todavía.

## 11. Decisiones nuevas (tomadas por David el 11-dic-2026)

| # | Decisión | Lo decidido |
|---|---|---|
| DB1 | ¿Confirmar en pantalla la cuenta de destino? | Sí (§3.2) |
| DB2 | ¿Cuánto vive un borrador sin reclamar? | 30 días desde la última edición (A3) |
| DB3 | Inicio de sesión normal con respuestas en el celular | Preguntar «¿Son tuyas?» sin mostrarlas (§6, caso 3) |
| DB4 | ¿Cuándo se calcula el primer paso? | En una llamada de cierre, con todo guardado, y queda fijo (§5.3) |
| DB5 | Copias de seguridad en Android | `allowBackup="false"` en toda la app (A5) |
| DB6 | Números de parche | Siguiente libre al fusionar, sin reservas (§8) |

Sigue pendiente de la V1: los nombres de `firstStep` (Nicolás y David).

## 12. Criterios de aceptación de ClickUp

| Criterio | Estado |
|---|---|
| `docs/contratos/bienvenida-sin-cuenta.md` en un PR de fintrack, con cada campo nuevo (nombre, tipo, si es opcional) y el orden de las llamadas | Contenido listo (§2.5, §4, §5). Entra al PR 259 reemplazando la V1 |
| Dice que la etiqueta del perfil nunca viaja a la app y que el servidor devuelve solo el primer paso | Cumple (§5.3, §5.4) |
| Los 5 casos raros tienen respuesta escrita | Cumple, ahora 8 (§6) |
| Los parches de B02-8 y E0-16 no chocan con 041, 042 ni 043 | Cumple con la regla del §8 |
| Contrato aprobado | **Cumple**: David lo aprobó el 12-dic (Nicolás y Felipe ya no aprueban contratos) |

## 13. Pendiente de aprobar

- [x] David: DB1 a DB6 (11-dic).
- [x] David aprobó el contrato completo el 12-dic. Nicolás y Felipe ya no aprueban contratos.
- [ ] Nombres de `firstStep`: los fijan Nicolás y David al empezar B04-2. No frena el contrato.

## Anexo. Fuentes verificadas

- **App** (`rinde`, `main` 2fbd52c):
  - `lib/features/onboarding/data/draft_store.dart`: 19, 22, 25-56.
  - `lib/features/onboarding/domain/onboarding_draft.dart`: 39-41, 80, 96-115.
  - `lib/features/onboarding/application/onboarding_controller.dart`: 148-149, 231-268, 524-527, 602-615, 636-639, 685-686, 716-722, 765-785.
  - `lib/features/onboarding/data/onboarding_repository.dart`: 130-142, 146.
  - `lib/features/money/application/money_writer.dart`: 97.
  - `android/app/src/main/AndroidManifest.xml`: 8-11.
- **Servidor** (`develop` faadf64):
  - `backend/src/services/money-profile.service.js`: 31-56, 106-124.
  - `backend/src/repositories/money-profile.repository.js`: 71-85, 240-270.
  - `backend/src/controllers/money-profile.controller.js`: 83-89, 159-161.
  - `backend/src/validators/money-profile.validator.js`: 8, 211-224, 233-240.
  - `backend/src/services/users.service.js`: 91-98.
  - `backend/src/repositories/idempotency.repository.js`: 36.
  - `docs/idempotencia-bienvenida.md`: 39-40.
  - `backend/src/middlewares/error.middleware.js`: 46.
  - `db/init/01_schema.sql`: 338.
  - `db/patches/` (último: 043).
- **Contratos:** E0-15 V1 (§4.2, §5, §7, R12); B23-1 V1 §7.3.
- **Auditoría:** «B04-1 — Auditoría y propuesta de correcciones — ChatGPT.docx» (16 hallazgos, T01-T36).

## Historial

| Versión | Fecha | Cambio |
|---|---|---|
| V1 | 10-dic-2026 | PR 259 |
| V1.1 borrador | 11-dic-2026 | Aplica la auditoría de ChatGPT. Ver «Qué cambió» y la matriz. David toma DB1-DB6 (las recomendadas). Queda como versión final: no hay segunda ronda de ChatGPT |
| V1.1 aprobada | 12-dic-2026 | David la aprueba; Nicolás y Felipe ya no aprueban contratos. §9: la casilla se vuelve a mostrar en la confirmación (E0-15 PE2) |
