# Contrato · Bienvenida sin cuenta (B04-1) — V1.2

| | |
|---|---|
| **Tarjeta** | B04-1 · Contrato de la bienvenida sin cuenta. La V1.2 la hace **B04-6** |
| **Dueño** | David (servidor). V1.1 aprobada por David el 12-dic-2026. Solo David aprueba contratos (decisión del 12-dic) |
| **Versión** | **V1.2**, 16-dic-2026. Cambia la V1.1 para el diseño aprobado de la bienvenida como invitado (vistas P01A a P12B): la persona ve su cifra antes de crear cuenta |
| **Estado** | Para aprobación de David en el PR. Las decisiones de la V1.2 las tomó David el 16-dic (§11, DB7 a DB22) |
| **Tareas que dependen** | B01-1, B01-2, B02-1, B02-2, B02-3, B02-12, B04-2, B04-3, B04-10 y B04-14 (Nicolás) · B02-8, B02-7, B04-7, B04-8, B04-9 y E0-16 (David) · B02-6 y B02-6b (Felipe) · B04-5 y B04-12 (Julián y César) |

Cómo leer este documento:
- **Verificado** = lo leí en el código y cito archivo y línea. Citas de la V1.1: servidor `develop` faadf64 y app `main` 2fbd52c. Citas nuevas de la V1.2: servidor `develop` 18bee09 y app `main` 8e6c98d.
- **Regla** = lo que este contrato fija para B04-3 y B02-8.
- Nada de esto está programado. Ninguna regla se probó contra el software: las pruebas del §10 son criterios de aceptación para las tarjetas que lo construyen.

Este documento fija, antes de programar:
- qué guarda el celular mientras la persona responde sin cuenta;
- cómo pasa eso a una cuenta, y solo a la correcta;
- qué se sube, en qué orden y cómo se retoma si algo se corta;
- qué devuelve el servidor;
- qué pasa en los casos raros.

Lo legal (Ley 1581) es de E0-15.

## Qué cambió en la V1.2 (16-dic-2026)

| # | Cambio | Dónde |
|---|---|---|
| 16 | **Se revoca la decisión del 10-dic.** La persona ve su cifra libre y su primer paso sin cuenta. El servidor los calcula en una ruta sin sesión que no guarda nada. La cuenta se pide solo en «Guardar en mi cuenta» | §1, §5.6 |
| 17 | Tabla opción → valor de todas las preguntas del diseño. Valor nuevo `llegar` en `improveFirst` | §2.5 |
| 18 | Campos nuevos del borrador: hora del saldo, fecha de cada pago, opción exacta de «¿te alcanza?», marca de pagos, meta del invitado y última cifra vista. Límites de 31 y 180 días | §2.5 |
| 19 | Orden de las preguntas según el objetivo | §2.5 |
| 20 | La fecha del próximo ingreso vale para todas las fuentes elegidas, hasta un mes adelante | §2.5 |
| 21 | Moneda fija en `COP` sin preguntar el país. Cambia R-M1 | §4.4 |
| 22 | Ruta de invitado: entrada campo por campo, topes, el «hoy» lo pone el servidor | §5.6 |
| 23 | `balancePendingMs` y `createdOn`: tipo, rango y reintentos | §2.5, §5.2 |
| 24 | Un solo dueño (`claim.userId`) para respuestas, pagos, gastos y meta | §3 |
| 25 | Orden del respaldo con gastos y meta, y comparación de la cifra antes de borrar | §4.1 |
| 26 | Cuenta que ya tenía plan: no se pisa ni se combina; gastos y meta suben solo con un sí; el borrador no se borra sin preguntar | §3.3, §4.3 |
| 27 | El borrador con gastos o meta no vence a los 30 días | A3 |
| 28 | El primer paso del cierre manda sobre el que se vio como invitado. Nombres de `firstStep` definitivos | §5.3 |
| 29 | Sin cuenta no sale analítica; la ruta de invitado no va a producción sin el aviso de PUB-13 | §9 |
| 30 | Casos Q01 a Q09 del diseño | §10 |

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

1. La persona abre la app y entra **sin cuenta** (B01-2). Responde la bienvenida (P01A a P03B): qué quiere resolver, si le suele alcanzar, sus pagos, cómo le entra la plata y cuánto tiene hoy. Nada pide correo ni nombre.
2. Las respuestas quedan en el celular, cifradas, como borrador anónimo (§2).
3. Con «Ver mi plan», la app manda las respuestas a la **ruta de invitado** (§5.6). El servidor calcula la cifra libre y el primer paso, responde y **no guarda nada**.
4. La persona ve su cifra y su primer paso (P04A a P08B) y entra al Inicio como invitada (P04B, P11A). Puede anotar gastos y crear una meta: se quedan en el celular (§2.5).
5. Cuando toca **«Guardar en mi cuenta»** (P10A, P10B; la pantalla de B04-2), ve la casilla «Ayúdanos a mejorar Rinde» sin marcar y elige Google o correo. La app anota un **intento de guardado** antes de abrir el inicio de sesión (§3).
6. Con la sesión abierta, la app muestra **a qué cuenta va a guardar** y la persona lo confirma (§3).
7. La app pasa el borrador a esa cuenta, sube todo en orden (§4) y al final pide el **primer paso** con todo guardado (§5.3).

**Decisión nueva (16-dic-2026, David, DB7). Revoca la del 10-dic.** La V1.1 decía: «no se muestra ninguna cifra calculada antes de crear la cuenta y no hay rutas de cálculo sin sesión». Queda revocada desde el 16-dic-2026. Ahora la persona ve su cifra libre y su primer paso sin cuenta. Los calcula el servidor con la misma función que usa una cuenta (`freeNumber`), en una ruta sin sesión que no guarda nada (§5.6); la app nunca calcula plata. La cuenta se pide solo para guardar. Motivo: el diseño aprobado de la bienvenida como invitado (P01A a P12B) muestra la cifra antes de la cuenta.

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

**A3. Vencimiento del borrador anónimo (DB2, cambiado por DB14).** Si nadie lo reclamó, el borrador `anon` se borra 30 días después de su última edición (`updatedAt`). Lo revisa la app cada vez que abre. El borrador de una persona con sesión no vence.
- **Excepción (16-dic):** si hay gastos en la cola `rinde.pendientes.anon` o una meta en el borrador, **no vence**. Se queda hasta que se guarde en una cuenta o la persona lo borre. Sin gastos ni meta sigue la regla de 30 días.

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
| `currency` | ISO 4217 | En la 1.0 siempre `COP`: sin cuenta no se pregunta el país (§4.4) | — | B04-3 |
| `debts` | lista de strings | `tarjeta`, `cuotas`, `prestamo_banco`, `prestamo_informal`, o solo `ninguna`. Lo que sale de cada opción está en la tabla de abajo | `null` | B02-2 |
| `improveFirst` | string | `llegar`, `gastos`, `ahorro`, `deudas`, `aprender` | `null` | B02-3 |
| `usuallyEnough` | string | `si`, `a_veces`, `casi_nunca` | `null` | B02-3 |
| `usuallyEnoughChoice` | string | Opción exacta de P01B: `sobra`, `justo`, `falta`, `no_se`, `prefiero_no`. **Solo en el celular, nunca viaja**: P02A, P03B y P07B la repiten | `null` | B02-3 |
| `paymentsReviewed` | `null` / `true` / `false` | `true` = «No tengo pagos pendientes»; `false` = «Lo reviso después»; `null` = no ha llegado a esa pregunta. **Solo en el celular** | `null` | B02-2 |
| `balanceSaidAt` | fecha y hora | Cuándo dijo el saldo. Cambia cada vez que lo edita. Viaja como `balancePendingMs` | `null` | B02-2 |
| `items[].createdOn` | AAAA-MM-DD | Día en que anotó cada pago (hora de Bogotá). No cambia al editar el monto | — | B02-2 |
| `goal` | objeto | La meta del invitado: `{ localId, name, goal, deadline }` (B04-14). Una sola | ausente | B04-14 |
| `guestPlan` | objeto | Última respuesta de la ruta de invitado y su fecha. Sirve para mostrarla sin red, marcada como pendiente de actualizar (P12), y para comparar al guardar (§4.1) | ausente | B04-10 |
| `dataConsent` | `null` / `true` / `false` | `null` = no lo ha visto; `false` = lo dejó sin marcar al guardar; `true` = lo marcó | `null` | B04-2 |
| `claim` | objeto | Intento de guardado (§3) | ausente | B04-3 |
| `stages` | objeto | Estado de cada etapa (§4) | ausente | B04-3 |

- **Los gastos del invitado no van en el borrador.** Viven en la cola `rinde.pendientes.anon`, cada uno con su `localId` y la hora en que se anotó (B04-10). Se suben en la etapa 4 del §4.1.
- **Ninguna respuesta pendiente se guarda como `0`.** Saldo sin decir = `''` en el celular y `null` al servidor.
- Los campos nuevos entran en el borrador `v: 2` (§2.3), que todavía no está programado: no hace falta otra versión.

**Valores de cada opción (DB8, DB9).**

| Pregunta | Opción en pantalla | Lo que viaja | Además en el celular |
|---|---|---|---|
| P01A ¿Qué quieres resolver con tu plata hoy? | Llegar al próximo pago | `improveFirst: "llegar"` (valor nuevo: el parche de base y el validador los hace B02-7) | — |
| | Organizar mis cuotas | `improveFirst: "deudas"` | — |
| | Empezar a ahorrar | `improveFirst: "ahorro"` | — |
| | Entender mis gastos | `improveFirst: "gastos"` | — |
| | Sin responder («Ir a Inicio como invitado») | `improveFirst: null` | — |
| P01B ¿Te suele alcanzar hasta tu próximo ingreso? | Me suele sobrar | `usuallyEnough: "si"` | `usuallyEnoughChoice: "sobra"` |
| | Llego con lo justo | `usuallyEnough: "a_veces"` | `usuallyEnoughChoice: "justo"` |
| | A veces me falta | `usuallyEnough: "a_veces"` | `usuallyEnoughChoice: "falta"` |
| | No estoy seguro | `usuallyEnough: null` | `usuallyEnoughChoice: "no_se"` |
| | Prefiero no responder | `usuallyEnough: null` | `usuallyEnoughChoice: "prefiero_no"` |
| P02A / P06A ¿Qué pagos tienes por delante? (tipo de cada pago) | Cuotas | El pago en `commitments` y `"cuotas"` en `debts` | — |
| | Tarjeta de crédito | El pago en `commitments` y `"tarjeta"` en `debts` | — |
| | Pagos fijos | Solo el pago en `commitments`: no agrega nada a `debts` | — |
| | No tengo pagos pendientes | `commitments: []`, `debts: null` | `paymentsReviewed: true` |
| | Lo reviso después | `commitments: []`, `debts: null` | `paymentsReviewed: false` |
| P02B / P06B ¿Cómo te entra la plata? | Sueldo | Fuente `kind: "sueldo"` | — |
| | Mesada o ayuda | Fuente `kind: "mesada"` | — |
| | Trabajo por mi cuenta | Fuente `kind: "proyectos"` | — |
| | Otra fuente | Fuente `kind: "proyectos"`, `name: "Otra fuente"` | — |
| | Fecha del próximo ingreso | `payDays: [día]` en esa fuente | — |
| | No tengo una fecha fija | `payDays: []` | — |
| P03A ¿Cuánta plata tienes hoy? | Un monto | `balance` con ese monto | `balanceSaidAt` = ahora |
| | $0 | `balance: 0` | `balanceSaidAt` = ahora |
| | Completar después | `balance: null` | `balance: ''`, `balanceSaidAt: null` |

- `debts` lleva los tipos sin repetir. Si todos los pagos son fijos, `debts: null`. **Nunca `ninguna` desde esta pantalla:** no tener pagos pendientes no es no tener deudas.
- `aprender` (objetivo) y `casi_nunca` (te alcanza) siguen siendo válidos en el servidor, pero ninguna opción del diseño los produce.
- `comisiones` y `diario` siguen siendo válidos como fuente; el diseño no los ofrece.

**Fecha del próximo ingreso (DB10).** Vale para **todas** las fuentes elegidas, también «Mesada o ayuda», «Trabajo por mi cuenta» y «Otra fuente». Solo se puede elegir hasta un mes adelante. La app manda el día del mes en `payDays` de esa fuente. Hoy la app manda días solo de sueldo y comisiones (`income_sources.dart:152` y `:161`) y el servidor toma días solo de sueldo, mesada y comisiones (`income.logic.js:302-309`): B02-2 cambia `toApi()` y B04-7 cambia `legacyIncomeType`, que sirve con y sin cuenta.

**Orden de las preguntas (DB11).** P01A y P01B siempre van primero.

| Objetivo | Después de P01B |
|---|---|
| Organizar mis cuotas o Llegar al próximo pago | Pagos → ingresos → saldo |
| Empezar a ahorrar o Entender mis gastos | Ingresos → saldo → pagos |

Cambiar el objetivo desde P03B cambia el orden y conserva lo ya respondido.

**Hora del saldo y fecha de los pagos (DB12, DB13).**

| Campo | Viaja en | Tipo y rango | Reintentos |
|---|---|---|---|
| `balancePendingMs` | Ruta de invitado (§5.6) y bienvenida (etapa 2) | Entero en ms, de 0 a 180 días (15.552.000.000). = ahora − `balanceSaidAt`. Sin saldo, no se manda | Se recalcula en cada intento. El servidor lo lee **aparte**, como `expectedVersion`, y no entra en la huella de la llave (`money-profile.service.js:116-117`): si entrara, cada reintento daría 409 |
| `createdOn` (en cada pago) | Ruta de invitado y bienvenida (etapa 2) | AAAA-MM-DD, de hoy a 31 días atrás | Es una fecha fija: no cambia entre reintentos |

- **Más viejo que el rango:** si al guardar el saldo tiene más de 180 días, la app manda 180 días; si un pago tiene más de 31, manda hoy − 31. El guardado no falla y la cuota sigue restando como vencida.
- **Reintento de otro día con `createdOn` en el límite:** si el servidor responde 422 en `commitments[i].createdOn`, la app primero reconcilia (§4.2). Si la bienvenida no quedó, recalcula el límite y la manda **con una llave nueva**. `expectedVersion` sigue impidiendo que se pise un perfil.
- **La app manda el saldo que la persona escribió** (por ejemplo $300.000), **nunca el saldo menos los gastos**. Los gastos viajan aparte con su `pendingMs`; el servidor resta solo los anotados después de decir el saldo. Así el gasto no se resta dos veces.

- **Nombres.** La API usa camelCase y la base snake_case: `deudas_declaradas`, `que_mejorar`, `te_alcanza` (B02-8).
- **`prestamo_informal`** existe porque la lección L05 se activa solo con crédito informal **declarado** en la bienvenida (CONTRATOS §5.1). Las opciones y sus textos los aprueban Felipe y Julián.
- **«Prefiero omitir»** guarda `null`. Nunca un valor inventado, nunca `0`, nunca `ninguna`.
- El correo pendiente ya no es un campo suelto: va dentro de `claim` (§3).

## 3. Pasar el borrador a una cuenta (el punto más delicado)

**El dueño del borrador es la cuenta con sesión que la persona confirmó en pantalla.** No es el correo que escribió, ni la cuenta que Google eligió por defecto.

**Un solo dueño para todo (DB15).** `claim.userId` se fija en el paso 1 del §3.3, **antes** de subir lo primero, y cubre todo lo del invitado: respuestas, pagos, gastos de la cola `rinde.pendientes.anon` y meta. La cola y la meta pasan a `U` junto con el borrador, con los mismos pasos del §3.3 (B04-12 y B04-14). La app comprueba la sesión antes de cada llamada (§3.4).

*Caso:* el respaldo a la cuenta A se corta a mitad de camino y después inicia sesión la cuenta B en el mismo celular. B no recibe nada: ni respuestas, ni gastos, ni meta. Todo sigue con dueño A y se retoma cuando A vuelve a entrar.

### 3.1 El intento de guardado

Al tocar «Crear cuenta con Google» o «Crear cuenta con correo» en «Guardar en mi cuenta» (P10A, P10B), **antes** de abrir el inicio de sesión, la app escribe en el borrador `anon`:

```json
"claim": { "attemptId": "c-<128 bits al azar>", "method": "google", "email": null, "startedAt": "2026-12-14T15:02:11Z", "userId": null, "confirmedAt": null }
```

- Con correo, `email` es el correo escrito, en minúsculas.
- Si esa escritura falla (A1), no se abre el inicio de sesión y se muestra el error.
- Tocar otra vez «Crear cuenta» reemplaza el intento (nuevo `attemptId`).
- **Vence a las 24 h:** lo que dura el enlace del correo (`VERIFY_TOKEN_HOURS`, `auth.service.js:42`). Si vence, el borrador sigue `anon` y hay que volver a tocar «Guardar en mi cuenta».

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
- Si `rinde.bienvenida.U` ya tenía un borrador sin enviar: no se mezclan. Se conserva el de `U`. El `anon` **no se borra sin preguntar** (DB16): «Ya tenías respuestas guardadas en esta cuenta; seguimos con esas. ¿Borramos las de este celular?», con «Sí, borrar» y «Ahora no». Con «Ahora no» se quedan con su dueño `U` y no se muestran a nadie más.
- Mientras pasa el borrador, las respuestas son de solo lectura. Lo que quiera cambiar después lo cambia en Mi plata.

### 3.4 Cambio de cuenta a mitad de camino

- Antes de cada llamada de §4, la app comprueba que la sesión sigue siendo de `claim.userId`. Si no, no llama.
- Una respuesta que llega después de un cambio de cuenta **no escribe** en ningún borrador. Hoy el controlador ya escribe en la clave con que se construyó (`onboarding_controller.dart:149`, `:685-686`).
- Al cerrar sesión se cancela lo que esté esperando y el borrador de `U` queda guardado para cuando `U` vuelva.

## 4. Qué se sube y en qué orden

### 4.1 Las etapas y el cierre (orden de la V1.2)

Con el borrador ya en `U`:

| # | Llamada | Lleva | Para qué y en qué orden |
|---|---|---|---|
| 1 | `PATCH /api/v1/users/me` | `country: "CO"`, `language`, `currency: "COP"` (como hoy `saveRegion`, `onboarding_repository.dart:130-142`) | Fija la moneda antes de guardar montos (R-M1 del §4.4) |
| 2 | `POST /api/v1/money-profile/welcome` + `Idempotency-Key` | `balance` (el que escribió la persona), `balancePendingMs` (fuera de la huella), `commitments` con `createdOn`, `incomeType: null`, `payDays: []`, `debts`, `improveFirst`, `usuallyEnough`, **`expectedVersion`** | Guarda el perfil. Se envía la `version` leída en `GET /money-profile` justo antes |
| 3 | `PUT /api/v1/money-profile/sources` | `sources`, **`expectedVersion`** (la `version` que devolvió la etapa 2) | Va **después** de la 2: la 2 manda `incomeType: null` y borraría el tipo de ingreso |
| 4 | `POST /api/v1/sync/batch` | Los gastos de la cola, en lotes de hasta 200 (`sync.validator.js:6`), cada uno con su `localId`, su `pendingMs` y **siempre con categoría** | Van **después** de las fuentes: si suben antes, la cuenta queda con movimientos y sin bienvenida (B04-12). Un gasto sin categoría manda su descripción a la IA; por eso siempre lleva una |
| — | Comparación | `GET /api/v1/liquidity/free` | La cifra de la cuenta debe ser la última que vio el invitado (`guestPlan`). Si no cuadra, la app conserva el borrador y la cola, y avisa (B04-12). Va **antes** de la meta, porque una meta con fecha cambia la cifra |
| 5 | `POST /api/v1/vacas` + `Idempotency-Key` (B04-9) | La meta del borrador con `personal: true` | Si la fecha ya pasó, el servidor responde 422: la app pide otra fecha sin frenar el resto (B04-14) |
| 6 | `PUT /api/v1/users/me/data-consent` (E0-15 §4.2) | `{ granted: true, version, source: "bienvenida" }` | **Solo si `dataConsent` es `true`.** Con `null` o `false` se salta: el servidor ya tiene `false` |
| Cierre | `POST /api/v1/money-profile/first-step` (§5.3) | sin cuerpo | Pide el primer paso con todo ya guardado, gastos incluidos |

- **Una etapa por vez.** No se salta a la siguiente sin la confirmación de la anterior.
- Sin gastos o sin meta, esa etapa queda `skipped`.
- **El borrador se borra solo cuando el cierre respondió 200.** Antes se escribe `{v: 0}` y después se borra, como hace hoy `_done` (`onboarding_controller.dart:716-722`). Los gastos salen de la cola cuando su lote quedó `done`.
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
| `welcomeDone = true` **sin** marca propia | La bienvenida la hizo otro intento (otro teléfono, otra vez). El plan de la cuenta **no se sobrescribe ni se combina**: no se envían las etapas 2 y 3. Muestra: «Ya tenías un plan guardado en esta cuenta; seguimos con ese. Tus respuestas de ahora no se guardaron». Después sigue como dice la lista de abajo. No hay cierre |

**Cuenta que ya tenía plan (DB16, caso Q07):**
1. **Gastos y meta suben solo con un sí.** La app pregunta: «Anotaste N gastos y una meta en este celular. ¿Los pasamos a tu cuenta? Van a bajar tu saldo». Con «Sí, pasarlos» hace las etapas 4 y 5 (sin la comparación, porque la cifra de la cuenta es otra). Con «No» se quedan en el celular, con su dueño `U`.
2. Hace la etapa 6 si `dataConsent` es `true` (E0-15 caso 7).
3. **El borrador no se borra sin preguntar:** «¿Borramos de este celular lo que anotaste como invitado?», con «Sí, borrar» y «Ahora no». Con «Ahora no» se queda con dueño `U`, sin vencer si tiene gastos o meta (A3).

Cancelar, cerrar sesión o cambiar de usuario en medio de estas preguntas no sube nada (§3.4).

### 4.4 Moneda (F11)

- **R-M1 (cambiada el 16-dic).** En la 1.0 la bienvenida sin cuenta **no pregunta el país**. El borrador nace con `currency: "COP"` y la etapa 1 manda `country: "CO"`. Antes decía que la bienvenida pedía el país primero.
- **R-M2.** Si la persona cambia de país después de escribir montos y la moneda cambia, la app avisa y vuelve al saldo y a los pagos para que los revise. **No convierte nada.** En la 1.0 no pasa antes de la cuenta, porque no hay pregunta de país.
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
| `improveFirst` | `null` o uno de los cinco valores exactos: `llegar`, `gastos`, `ahorro`, `deudas`, `aprender`. Hoy el validador y el CHECK de la base aceptan cuatro (`money-profile.validator.js:228`, `db/patches/044_bienvenida_respuestas.sql:14`): **B02-7** agrega `llegar` con un parche nuevo | 422 |
| `usuallyEnough` | `null` o uno de los tres valores exactos | 422 |
| `balance`, `commitments` | Sin cambios: los límites actuales de `parseWelcome` y `readCommitment` (`money-profile.validator.js:211-224`, máximo `9.999.999.999,99`, `:8`), hasta 30 pagos (`MAX_COMMITMENTS`, `:16`) | 422 como hoy |
| `commitments[i].createdOn` | Opcional. AAAA-MM-DD, de hoy a 31 días atrás, con el «hoy» de la persona (`usuarios.timezone`). Sin él, el pago queda **igual que hoy**, sin la clave, para que una llave vieja siga siendo repetición. Solo en la bienvenida (**B04-8**) | 422 con `field: commitments[i].createdOn` |
| `balancePendingMs` | Opcional. Entero de 0 a 180 días en ms. Se lee **aparte**, como `expectedVersion`: no entra en la huella. Sin él, la hora del saldo es la del guardado, como hoy (**B04-8**) | 422 |
| `expectedVersion` | Sin cambios (`:233-240`) | 422 |

**Campo ausente ≠ `null`:**
- Si el campo **no viene** en el cuerpo, la columna no cambia. Una app vieja no borra lo que respondió en la nueva.
- Si viene `null`, la persona prefirió omitir y se guarda `null`.
- Un cuerpo `{}` sigue significando «Ahora no». No borra un perfil que ya existe (`money-profile.service.js:110-113`).

### 5.3 Primer paso (cierre) — llamada nueva (DB4)

`POST /api/v1/money-profile/first-step` · `requireAuth` · sin cuerpo · `Cache-Control: private, no-store` · la construye **B02-7**, sobre las columnas de B02-8

> Hoy los criterios de B02-7 en ClickUp piden que «la respuesta de la bienvenida trae el primer paso» y que la repetición con la misma llave dé el mismo. Con el código actual eso no se puede cumplir (F07), así que esos criterios hay que cambiarlos a esta llamada.

- Se pide al final del respaldo (§4.1), con todo ya subido: bienvenida, fuentes, gastos y meta.
- **Si sale distinto del que la persona vio como invitada, vale este (DB17).** Ya incluye los gastos subidos. B04-5 muestra el antes y el después; la app no conserva el del invitado.
- Si el perfil todavía no tiene diagnóstico, el servidor lo calcula **con lo ya guardado**. Guarda `perfil_inicial` y `perfil_reglas_version` (columnas de B02-8) una sola vez: `UPDATE ... WHERE perfil_inicial IS NULL`.
- Si ya lo tenía, devuelve el guardado. **Repetir la llamada siempre da lo mismo**, aunque después cambie el perfil.
- Las reglas son de B02-6 (Felipe) y B02-7 (David). Si la persona omitió todo, se aplica la regla de respaldo de B02-7, que debe existir. Nunca se inventa saldo, tasa ni recomendación.
- El permiso de datos **no** condiciona este cálculo: es parte del servicio.

Respuesta `200`:

```json
{ "firstStep": "pagos", "rulesVersion": "perfil-1" }
```

| Campo | Valores | Nota |
|---|---|---|
| `firstStep` | `repartir`, `anotar`, `pagos` | **Nombres definitivos** (David, 16-dic, DB18). Nicolás los usa así en B04-2 |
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
| `400 VALIDATION_ERROR` | 2, 5 | Llave mal formada: error de la app. No reintenta; se reporta sin datos |
| `401 TOKEN_EXPIRED` | Todas | Renueva la sesión. Si la sesión renovada es de otra persona (no debería), no sigue |
| `409 IDEMPOTENCY_KEY_REUSED` | 2, 5 | La llave ya se usó con otro cuerpo: se trata como **en duda** y se reconcilia, como hoy (`onboarding_controller.dart:636-639`) |
| `409 PROFILE_CHANGED` | 2, 3 | Otro teléfono cambió el perfil: se aplica el §4.3. No se usa una llave nueva para forzar |
| `409 CURRENCY_LOCKED` | 1 | R-M3 |
| `409 CONSENT_OUTDATED` | 6 | La etapa queda `done` sin permiso; el interruptor de Cuenta queda apagado (E0-15 §5) |
| `409 WELCOME_PENDING` | Cierre | Vuelve a la etapa 2 |
| `422 VALIDATION_ERROR` | 2 a 6 | No se reintenta igual. Se muestra el campo (`details[].field`) y se lleva a corregirlo. Excepción: `createdOn` en un reintento (§2.5). Meta con fecha pasada: B04-14 |
| `429 RATE_LIMITED` | Todas | Espera; respeta `Retry-After` si viene |
| `500` o espera vencida | Todas | En duda: se reconcilia con `GET` antes de reenviar. Nunca se supone que se deshizo |
| Sin conexión | Todas | La etapa no salió: queda `pending`, «Intentar de nuevo» |

### 5.6 Ruta de invitado — llamada nueva (DB7)

`POST /api/v1/liquidity/free/guest` · **sin** `requireAuth` · `Cache-Control: no-store` (el `noStore` de `liquidity.routes.js:15`) · la construye **B04-7**

Calcula la cifra libre y el primer paso con lo que manda el celular, con la misma función que usa una cuenta (`freeNumber`, B03-2). **No guarda nada.**

**Reglas:**
- No mira la cabecera `Authorization`: con o sin token, y con el token de otra persona, responde lo mismo. No lee ni escribe la base.
- **El «hoy» lo pone el servidor**, en hora de Bogotá (`America/Bogota`). El cuerpo no trae «hoy». Si trae `today`, `userId` o cualquier campo de cuenta, se ignora.
- Moneda `COP`. Tarjetas, deudas y metas van vacías en el cálculo: la meta del invitado no viaja.
- Límite propio por IP (propuesto: 60 por minuto), `429 RATE_LIMITED` con `Retry-After`. No comparte contador con crear movimientos ni con el inicio de sesión. Para que cuente por persona y no por el proxy de Render, `TRUST_PROXY` tiene que estar bien puesto en Render antes de encender la ruta (hoy vale 0 por defecto, `config/env.js:152`).
- Apagada por defecto con una variable de entorno (nombre propuesto: `GUEST_FREE_ENABLED`). Apagada responde 404. Se enciende en Render «Rinde QA»; en producción, solo con la puerta legal del §9.
- Los errores no llevan montos, nombres ni respuestas: `error.middleware.js:46` registra el error completo.

**Entrada (cuerpo JSON):**

| Campo | Tipo | Opcional | Regla y tope |
|---|---|---|---|
| `balance` | número o `null` | Sí | El saldo que escribió la persona. `null` = no lo dijo. Mismos límites que la bienvenida (§5.2) |
| `balancePendingMs` | entero | Sí | 0 a 180 días en ms (§2.5). Sin él, 0 |
| `commitments` | lista | Sí | Hasta **30** (`MAX_COMMITMENTS`). Mismos campos que la bienvenida, cada uno **con** `createdOn` obligatorio (sin él `freeNumber` falla, `free-number.logic.js:128`) |
| `sources` | lista | No | De **1 a 8** (`MAX_SOURCES`, `money-profile.validator.js:310`). Mismas reglas que `PUT /money-profile/sources`. Tipo de ingreso y días de pago salen de `legacyIncomeType`, igual que con cuenta. Sin fuentes la app no llama a la ruta |
| `debts`, `improveFirst`, `usuallyEnough` | como §5.2 | Sí | Solo para el primer paso; no cambian la cifra |
| `expenses` | lista | Sí | Hasta **200** (como `/sync/batch`, `sync.validator.js:6`). Cada uno: `amount`, `type` (`gasto` o `ingreso`), `date` (AAAA-MM-DD), `description`, `category` y `pendingMs` (0 a 180 días). Mismas reglas que `parseCreateTransaction` (`transactions.validator.js`) |

```json
{
  "balance": 300000,
  "balancePendingMs": 5400000,
  "commitments": [{ "name": "Cuota del celular", "amount": 180000, "frequency": "monthly", "dayOfMonth": 30, "createdOn": "2026-12-16" }],
  "sources": [{ "kind": "sueldo", "name": "Sueldo", "payDays": [30], "amount": 1300000 }],
  "improveFirst": "llegar", "usuallyEnough": "a_veces", "debts": ["cuotas"],
  "expenses": [{ "amount": 8000, "type": "gasto", "date": "2026-12-16", "description": "Almuerzo", "category": "Comida", "pendingMs": 600000 }]
}
```

**Salida:** `200` con el mismo formato de `GET /api/v1/liquidity/free` (contrato B03-1 V1.2 §5), más `firstStep` (nombres del §5.3), calculado con las reglas de B02-7 sobre estos datos. Con el ejemplo: $300.000 − $180.000 − $8.000 = $112.000 libres. Si el gasto se hubiera anotado antes de decir el saldo, no se resta: $120.000 (Q01).

- Este primer paso es **provisional**: no se guarda. El que queda es el del cierre (§5.3).
- La app guarda la respuesta en `guestPlan` (§2.5).

**Errores:**

| Respuesta | Qué hace la app |
|---|---|
| `422 VALIDATION_ERROR` | Lleva al campo de `details[].field` |
| `429 RATE_LIMITED` | Espera; respeta `Retry-After` |
| `404` (ruta apagada), `5xx`, espera vencida o sin red | Deja entrar al Inicio y conserva lo anotado. Ofrece reintento. Si hay un `guestPlan` anterior, lo muestra marcado como pendiente de actualizar (P12). Nunca dice que está respaldado |

**Lo que muestra la app con esta respuesta:**
- **«Revisar mi cuota» en P04A (DB19):** aparece si `improveFirst` es `deudas` y hay pagos, aunque el primer paso sea otro (por ejemplo `anotar`, con «Llego con lo justo»). No cambia las reglas.
- **Valor por día (DB20):** sale de la tarjeta del Inicio, como el diseño aprobado. Se muestra dentro de «¿cómo sale?» con el `perDay` que manda el servidor (B03-4; nota en B03-1 V1.2 §6).
- **Método de presupuesto (DB21):** en la 1.0 solo llega con cuenta. La ruta de invitado no lo devuelve; el método aparece después de «Guardar en mi cuenta» (B21-3).

## 6. Casos raros

| # | Caso | Qué pasa |
|---|---|---|
| 1 | **Registro con correo.** No hay sesión hasta confirmar el correo | El intento queda en el `anon` con `method: email` y el correo (§3.1). Se reclama solo en un inicio de sesión **con ese correo**, antes de 24 h y con la confirmación del §3.2. Con otro correo no se reclama |
| 2 | **La cuenta ya tenía bienvenida** | §4.3: si el envío es propio, se retoma; si no, se avisa, se respeta el plan guardado y no se pisa nada |
| 3 | **Inicio de sesión normal con respuestas sin guardar en el celular** (por ejemplo, «Ya tengo cuenta») | No se reclama solo (DB3). Después del inicio de sesión, si el `anon` tiene respuestas, la app pregunta sin mostrarlas: «Hay respuestas sin guardar en este celular. ¿Son tuyas?». «Sí, guardarlas aquí» anota un intento para esta cuenta (§3.1) y pide la confirmación del §3.2 (condición 3). «No, borrarlas» las borra. Si no responde, se quedan hasta que venzan (A3) |
| 4 | **¿Cuándo se borra el borrador?** | Después del cierre (§4.1), con «Sí, borrar» en el §3.3 o en el §4.3, con «No, borrarlas» en el caso 3, o cuando vence (A3; con gastos o meta no vence). Ilegible: nunca (A2) |
| 5 | **Otra persona inicia sesión en el mismo celular** | No recibe el borrador: no tiene intento vigente ni lo confirma (§3.2). Un `anon` con dueño no se muestra a nadie (§3.3) |
| 6 | **La app se cierra en cualquier punto** | §3.3 para el paso del borrador y §4.2 para las etapas: se retoma desde la marca guardada, sin duplicar |
| 7 | **Dos teléfonos con la misma cuenta** | §4.5: el segundo recibe 409 y aplica el §4.3 |
| 8 | **App vieja o servidor viejo** | §7 |
| 9 | **Respaldo cortado en la cuenta A y entra la cuenta B** | B no recibe nada. Todo sigue con dueño A y se retoma cuando A vuelve (§3, un solo dueño) |
| 10 | **Cuenta con plan y gastos o meta de invitado** | No se pisa ni se combina. Gastos y meta suben solo con un sí, avisando que bajan el saldo. El borrador no se borra sin preguntar (§4.3, Q07) |
| 11 | **Invitado sin red o con el servidor caído** | Entra al Inicio, conserva lo anotado y ve la última cifra marcada como pendiente de actualizar (§5.6, P12) |
| 12 | **Pago anotado hace más de 31 días o saldo de hace más de 180** | Se manda el límite. El guardado no falla y la cuota sigue como vencida (§2.5) |

## 7. Compatibilidad entre versiones (F13)

- **App nueva con servidor viejo.**
  - La app habilita «Guardar en mi cuenta» solo si `GET /money-profile` trae la clave `debts`, aunque sea `null`. Eso prueba que B02-8 está desplegado.
  - Si no la trae, la persona puede crear la cuenta, pero el borrador no se sube y la app muestra «Estamos actualizando Rinde; tus respuestas quedan guardadas».
  - Si la ruta de invitado responde 404 (apagada o servidor viejo), la app sigue sin cifra, como el caso 11 del §6.
  - **Puerta de salida:** B02-8, B02-7 (cierre y `llegar`), B04-7, B04-8 y B04-9 deben estar en producción antes de publicar en las tiendas la versión de la app con B04-3 y B04-10. La ruta de invitado, además, encendida con la puerta legal del §9.
- **App vieja con servidor nuevo.** Los campos nuevos son opcionales: la app vieja no los manda y el servidor no toca esas columnas (§5.2). Sin `balancePendingMs` ni `createdOn`, la bienvenida queda igual que hoy.
- **Borrador v1 en una app nueva:** §2.3.

## 8. Servidor: parches y columnas (F16)

- En `develop` el último parche es el **044** (`044_bienvenida_respuestas.sql`, de B02-8). (En la V1.1 era el 043.)
- **B02-7** agrega `llegar` al CHECK de `que_mejorar` con un parche nuevo (siguiente número libre). **B04-8** no agrega columnas: usa `saldo_at` y `created_at`, que ya existen.
- **Ya no se reservan números.** La V1 reservaba 044 y 045, pero 044 también lo nombra B23-1 (`044_agent_actions`) y 045 lo reclaman B04-1 y B13-5 (E0-15 §10). Cada tarjeta toma el **siguiente número libre al fusionar**, y los contratos nombran el parche por su contenido.
- **B02-8** agrega a `perfiles_financieros`: `deudas_declaradas`, `que_mejorar`, `te_alcanza`, `perfil_inicial` y `perfil_reglas_version`. Las dos últimas no salen nunca (§5.4). **B02-7** agrega la llamada del cierre (§5.3).
- **E0-16:** la tabla del permiso, según E0-15.
- La revisión del PR comprueba en `develop` que el número no está tomado (T36).

## 9. El permiso de datos (F09)

Lo define E0-15. B04-1 solo fija cómo llega desde la bienvenida:

- La casilla empieza **sin marcar**. No marcarla no es lo mismo que no haberla visto: `dataConsent` empieza en `null` y pasa a `false` o `true` al tocar «Crear cuenta».
- Viaja en la etapa 6, **solo si es `true`**, con `source: "bienvenida"`.
- Un `true` del borrador nunca pisa una decisión posterior: el servidor lo ignora si la persona ya tiene filas (E0-15 R12).
- La analítica no se enciende por guardar el borrador, por iniciar sesión ni por el `true` del borrador. Se enciende solo con el 200 de la etapa 6 (E0-15 §5).
- Antes de la cuenta no se envía ningún evento (E0-15 PD5 = A). **Sigue igual con el invitado:** usar la app como invitado, anotar gastos o llamar a la ruta de invitado no manda ningún evento de analítica.

**Datos del invitado y puerta legal (16-dic):**
- Sin cuenta, lo que la persona anota se queda **en el celular** (borrador cifrado y cola). Para calcular la cifra, la app manda esos datos a la ruta de invitado (§5.6). El servidor los usa solo para ese cálculo y **no los guarda**, ni en la base ni en los registros.
- **La ruta de invitado no llega a producción** hasta que el aviso de PUB-13 esté publicado (PUB-14a) y el abogado haya respondido. Ricardo recibe el párrafo de qué datos salen del celular, como comentario en PUB-13.
- Si el abogado pide cambiar «Tu avance queda en este celular» (P03B), hace falta el sí de David, porque cambia un texto del diseño aprobado.
- La casilla **se vuelve a mostrar** en la confirmación del §3.2, con el valor que traía el borrador (E0-15 PE2). El borrador guarda la versión y el idioma del texto que vio la persona, y la app maneja 200, 409 y 503 como dice E0-15 §5.3. (Agregado el 12-dic.)

## 10. Casos de prueba

Los 36 casos de la auditoría (T01-T36), con su resultado esperado, la tarjeta que los corre y el tipo de prueba, están en `B04-1 — Casos de prueba — V1.1.md`. **Ninguno se ha corrido:** el software no existe todavía.

**Casos del diseño de la bienvenida como invitado (Q01 a Q09, p. 18), agregados en la V1.2.** Van también al documento de casos de B04-1 en Drive. Cada uno necesita una compilación identificable, datos de prueba ficticios y una captura o prueba automática. El recorrido completo lo hace B04-15 y la regresión final B16-14 y B16-18.

| # | Caso | Resultado esperado | Lo corre |
|---|---|---|---|
| Q01 | Acceso directo | De P01A a P11A sin correo ni nombre. Anota un gasto y vuelve al plan. Si después dice el saldo, ese gasto no se descuenta otra vez | B04-7, B04-10, B05-1 |
| Q02 | Cuota e ingreso | Con $300.000 y una cuota de $180.000 ve $120.000. «Revisar mi cuota» conserva el monto. Cambiarla a $190.000 deja $110.000 | B04-7, B02-2, B04-2 |
| Q03 | Respuestas parciales | Saldo en cero, saldo omitido, varias fuentes, fecha incierta y sin pagos. Al volver, los datos siguen y cada uno conserva su significado (`null` no es `0`) | B02-2, B02-3 |
| Q04 | Tres estados | Con los casos aprobados por Felipe y el mismo objetivo: botones de P07 y P08 y acceso al Inicio correctos. Ninguna etiqueta del perfil en la pantalla ni en la analítica | B02-6b, B02-7, B02-11 |
| Q05 | Primer gasto | Anotar $8.000 desde $120.000 deja $112.000. «Ahora no» conserva $120.000. Un doble toque crea un solo movimiento | B05-1, B04-7 |
| Q06 | Continuidad | Cerrar y abrir la app, cancelar el registro, cortar el respaldo y reintentar. Desde otro equipo se ve un plan, un gasto y una cuota, sin duplicados | B04-3, B04-12, B04-8, B04-9 |
| Q07 | Cuenta existente | Inicia sesión una cuenta con plan: no se sobrescribe ni se combina sola. Probar cancelar, salir, cambiar de usuario y borrar lo local | B04-3, B04-12, B04-14 |
| Q08 | Permisos y oferta | Sin permiso no sale analítica. La salida gratis sigue, la restauración funciona y no aparece oferta al crear cuenta, omitir o cancelar | B04-3, B02-11, B13-11 |
| Q09 | Accesibilidad | En Android y iPhone, con letra grande, teclado, lector de pantalla y sin red: foco, contraste, áreas táctiles y nada recortado | B04-15, B16-10 |

## 11. Decisiones

### Tomadas por David el 11-dic-2026

| # | Decisión | Lo decidido |
|---|---|---|
| DB1 | ¿Confirmar en pantalla la cuenta de destino? | Sí (§3.2) |
| DB2 | ¿Cuánto vive un borrador sin reclamar? | 30 días desde la última edición (A3) |
| DB3 | Inicio de sesión normal con respuestas en el celular | Preguntar «¿Son tuyas?» sin mostrarlas (§6, caso 3) |
| DB4 | ¿Cuándo se calcula el primer paso? | En una llamada de cierre, con todo guardado, y queda fijo (§5.3) |
| DB5 | Copias de seguridad en Android | `allowBackup="false"` en toda la app (A5) |
| DB6 | Números de parche | Siguiente libre al fusionar, sin reservas (§8) |

### Tomadas por David el 16-dic-2026 (V1.2)

| # | Decisión | Lo decidido |
|---|---|---|
| DB7 | ¿Cifra antes de la cuenta? | Sí. Revoca la decisión del 10-dic. La calcula el servidor en una ruta sin sesión que no guarda nada; moneda `COP` sin preguntar el país (§1, §4.4, §5.6) |
| DB8 | Valores de P01A, P01B y P02B | Tabla del §2.5, con `llegar` nuevo |
| DB9 | Valores de los pagos (P02A, P06A) | «Cuotas» = `cuotas`, «Tarjeta de crédito» = `tarjeta`, «Pagos fijos» no agrega nada; «No tengo pagos pendientes» y «Lo reviso después» = `debts: null` + marca local. Nunca `ninguna` (§2.5) |
| DB10 | Fecha del próximo ingreso | Para todas las fuentes elegidas, hasta un mes adelante (§2.5) |
| DB11 | Orden de las preguntas | «Llegar al próximo pago» como cuotas; «Entender mis gastos» como ahorro (§2.5) |
| DB12 | Hora del saldo y fecha de los pagos | `balancePendingMs` fuera de la huella y `createdOn` fijo (§2.5, §5.2) |
| DB13 | Datos más viejos que el rango | La app manda el límite (hoy − 31 días; 180 días). No falla y la cuota sigue vencida (§2.5) |
| DB14 | Vencimiento con gastos o meta | No vence (A3) |
| DB15 | Dueño del respaldo | Uno solo, `claim.userId`, para respuestas, pagos, gastos y meta (§3) |
| DB16 | Cuenta que ya tenía plan | No se pisa ni se combina; gastos y meta solo con un sí; el borrador no se borra sin preguntar (§3.3, §4.3) |
| DB17 | Primer paso distinto al del invitado | Vale el del cierre; B04-5 muestra el cambio (§5.3) |
| DB18 | Nombres de `firstStep` | `repartir`, `anotar`, `pagos`, definitivos (§5.3) |
| DB19 | «Revisar mi cuota» en P04A | Si el objetivo es cuotas y hay pagos, sin tocar las reglas (§5.6) |
| DB20 | Valor por día | Sale de la tarjeta del Inicio; va en «¿cómo sale?» (B03-4) (§5.6) |
| DB21 | Método de presupuesto (B21-3) | Solo con cuenta en la 1.0 (§5.6) |
| DB22 | Comparar la cifra al guardar | Antes de la meta; si no cuadra, conserva lo local y avisa (B04-12) (§4.1) |

## 12. Criterios de aceptación de ClickUp

**De B04-1 (V1.1):**

| Criterio | Estado |
|---|---|
| `docs/contratos/bienvenida-sin-cuenta.md` en un PR de fintrack, con cada campo nuevo (nombre, tipo, si es opcional) y el orden de las llamadas | Cumple (§2.5, §4, §5) |
| Dice que la etiqueta del perfil nunca viaja a la app y que el servidor devuelve solo el primer paso | Cumple (§5.3, §5.4) |
| Los 5 casos raros tienen respuesta escrita | Cumple, ahora 12 (§6) |
| Los parches de B02-8 y E0-16 no chocan con 041, 042 ni 043 | Cumple con la regla del §8 |
| Contrato aprobado | **Cumple**: David aprobó la V1.1 el 12-dic |

**De B04-6 (V1.2):**

| Criterio | Estado |
|---|---|
| Dice V1.2 y la decisión del 10-dic aparece revocada por escrito, con la fecha | Cumple (§1) |
| La tabla opción → valor cubre todas las opciones de P01A, P01B y P02B | Cumple (§2.5), también P02A, P06A y P03A |
| La entrada de la ruta de invitado está campo por campo, con tipo, si es opcional y topes, y dice que el «hoy» lo pone el servidor | Cumple (§5.6) |
| `balancePendingMs` y `createdOn` con tipo, rango y regla de reintentos | Cumple (§2.5, §5.2) |
| Orden del respaldo y dueño único, con el caso «respaldo cortado en A, entra B» | Cumple (§3, §4.1, §6 caso 9) |
| Una cuenta que ya tenía plan no se sobrescribe ni se combina, y el borrador no se borra sin preguntar | Cumple (§3.3, §4.3) |
| A3 dice que el borrador con gastos o metas no vence a los 30 días | Cumple (A3) |
| Q01 a Q09 están en el documento de casos de B04-1 | En el contrato (§10). Falta copiarlos al documento de casos en Drive |
| David aprobó la V1.2, está en Drive y Ricardo recibió el párrafo de los datos del invitado | Pendiente: aprobación en el PR, Drive y comentario a Ricardo |

## 13. Pendiente de aprobar

- [x] David: DB1 a DB6 (11-dic).
- [x] David aprobó la V1.1 el 12-dic. Nicolás y Felipe ya no aprueban contratos.
- [x] Nombres de `firstStep`: definitivos (DB18, 16-dic).
- [x] David: DB7 a DB22 (16-dic).
- [ ] David aprueba la V1.2 en el PR.
- [ ] Respuesta del abogado sobre el aviso (PUB-13). No frena el contrato; frena el encendido de la ruta en producción (§9).
- [ ] `TRUST_PROXY` bien puesto en Render antes de encender la ruta (§5.6).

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
- **Servidor, citas nuevas de la V1.2** (`develop` 18bee09):
  - `backend/src/validators/money-profile.validator.js`: 16 (`MAX_COMMITMENTS = 30`), 227-229 (valores permitidos), 310 (`MAX_SOURCES = 8`).
  - `db/patches/044_bienvenida_respuestas.sql`: 14 (CHECK de `que_mejorar`).
  - `backend/src/services/income.logic.js`: 302-309 (`legacyIncomeType`).
  - `backend/src/services/free-number.logic.js`: 128 (`createdOn`), 200-215 (`freeNumber`).
  - `backend/src/validators/sync.validator.js`: 6 (`MAX_OPERATIONS = 200`), 9.
  - `backend/src/validators/transactions.validator.js`: 14 (`MAX_PENDING_MS`, 180 días), 15, 205-208.
  - `backend/src/validators/vacas.validator.js`: 141-158 (`personal`).
  - `backend/src/routes/liquidity.routes.js`: 15 (`noStore`).
  - `backend/src/config/env.js`: 152 (`TRUST_PROXY`, por defecto 0).
  - `backend/src/services/money-profile.service.js`: 116-117 (huella de la llave).
- **App, citas nuevas de la V1.2** (`rinde`, `main` 8e6c98d): `lib/features/onboarding/domain/income_sources.dart`: 152, 161.
- **Diseño aprobado** de la bienvenida como invitado (`Rinde-Para-Claude.pdf`): p. 1 a 12 (P01A a P12B), p. 17 (decisiones por ruta) y p. 18 (Q01 a Q09).
- **Contratos:** E0-15 V1 (§4.2, §5, §7, R12); B23-1 V1 §7.3; B03-1 V1.2 (§5 y §6).
- **Auditoría:** «B04-1 — Auditoría y propuesta de correcciones — ChatGPT.docx» (16 hallazgos, T01-T36).

## Historial

| Versión | Fecha | Cambio |
|---|---|---|
| V1 | 10-dic-2026 | PR 259 |
| V1.1 borrador | 11-dic-2026 | Aplica la auditoría de ChatGPT. Ver «Qué cambió» y la matriz. David toma DB1-DB6 (las recomendadas). Queda como versión final: no hay segunda ronda de ChatGPT |
| V1.1 aprobada | 12-dic-2026 | David la aprueba; Nicolás y Felipe ya no aprueban contratos. §9: la casilla se vuelve a mostrar en la confirmación (E0-15 PE2) |
| V1.2 | 16-dic-2026 | B04-6: bienvenida como invitado. Revoca la decisión del 10-dic (cifra sin cuenta), agrega la ruta de invitado, los valores de cada opción, la hora del saldo y la fecha de los pagos, el dueño único y el orden del respaldo con gastos y meta, y Q01 a Q09. David toma DB7 a DB22. Ver «Qué cambió en la V1.2» |
