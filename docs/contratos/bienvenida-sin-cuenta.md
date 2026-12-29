# Contrato · Bienvenida sin cuenta (B04-1) — V1.4

| | |
|---|---|
| **Tarjeta** | B04-1 · Contrato de la bienvenida sin cuenta. La V1.2, la V1.3 y la V1.4 las hace **B04-6** |
| **Dueño** | David (servidor). V1.1 aprobada por David el 12-dic-2026. Solo David aprueba contratos (decisión del 12-dic) |
| **Versión** | **V1.4**, 16-dic-2026. Corrige la V1.3 con la segunda revisión de ChatGPT (6 correcciones, B1 a B6, `anticipacion-sprints/bienvenida-invitado/B04-6_MATRIZ_REVISION_2.md`). La V1.3 corrigió la V1.2 con su auditoría (21 hallazgos, `B04-6_MATRIZ_AUDITORIA.md`). La V1.2 cambió la V1.1 para el diseño aprobado de la bienvenida como invitado (vistas P01A a P12B): la persona ve su cifra antes de crear cuenta |
| **Estado** | V1.2 aprobada por David y fusionada el 16-dic (fintrack#289). La V1.3 la aprobó David el 16-dic en la matriz de la auditoría («Sí, todo recomendado»), con las decisiones DB23 a DB26 (§11). La V1.4 la aprobó David el 16-dic en la matriz de la segunda revisión («Sí, todo recomendado»), con DB27 a DB30. **Queda como versión final:** no hay tercera ronda de ChatGPT (DB30) |
| **Tareas que dependen** | B01-1, B01-2, B02-1, B02-2, B02-3, B02-12, B04-2, B04-3, B04-12 y B04-14 (Nicolás) · B02-8, B02-7, B04-7, B04-8, B04-9, B04-10 y E0-16 (David) · B02-6 y B02-6b (Felipe) · B04-5 (Julián) |

Cómo leer este documento:
- **Verificado** = lo leí en el código y cito archivo y línea. Citas de la V1.1: servidor `develop` faadf64 y app `main` 2fbd52c. Citas nuevas de la V1.2: servidor `develop` 18bee09 y app `main` 8e6c98d. Citas nuevas de la V1.3 y la V1.4: servidor `develop` d79b76f.
- **Regla** = lo que este contrato fija para B04-3 y B02-8.
- Nada de esto está programado. Ninguna regla se probó contra el software: las pruebas del §10 son criterios de aceptación para las tarjetas que lo construyen.

Este documento fija, antes de programar:
- qué guarda el celular mientras la persona responde sin cuenta;
- cómo pasa eso a una cuenta, y solo a la correcta;
- qué se sube, en qué orden y cómo se retoma si algo se corta;
- qué devuelve el servidor;
- qué pasa en los casos raros.

Lo legal (Ley 1581) es de E0-15.

## Qué cambió en la V1.4 (16-dic-2026, segunda revisión de ChatGPT)

La segunda revisión dejó 5 hallazgos cerrados, 16 en parte y ninguno abierto, y pidió 6 correcciones (B1 a B6) antes de fusionar. Ninguna cambia las pantallas aprobadas.

| # | Cambio | Dónde | Corrección |
|---|---|---|---|
| 52 | La etapa 3 solo escribe con la versión **propia** de la bienvenida (la que se mandó + 1). Si la repetición trae una versión mayor, alguien editó después y la etapa 3 se detiene. El 409 de la etapa 3 nunca vuelve al §4.3. La etapa 1 también compara el idioma | §4.1, §4.2, §4.3, §4.5, §5.5 | B1 |
| 53 | Marca «copia completa» antes de borrar lo anónimo. Pasar gastos con otro borrador en la cuenta exige plan y moneda confirmados | §3.3 | B2 |
| 54 | La cola de un borrador dañado se aparta con él y solo se borra al reinstalar. El invitado siguiente empieza con una cola limpia | A2, A4, §6 | B2 |
| 55 | Riesgo aceptado de DB3 escrito con su ejemplo; el caso 5 se acota | §3.2, §6 | B2 |
| 56 | Margen de 2 minutos entre cada gasto y el saldo, para que la demora de la red no invierta el orden | §2.5 | B3 |
| 57 | **Cambia DB26:** a la ruta de invitado van los anotados después del saldo **y además** los que tienen fecha desde el día 1 del mes anterior. Sin los segundos, una cuota ya pagada se restaba otra vez | §5.6, §4.1, §11 | B4 |
| 58 | Sin fuentes, la etapa 3 se salta y nunca manda una lista vacía. La comparación sin saldo, con 422 o en otro día tiene regla. El resultado y el permiso de borrar se guardan por separado. La meta pendiente nunca entra en un borrado general | §4.1, §4.2, §4.3 | B5 |
| 59 | Lotes de hasta 200 gastos y 90 kB; con 413 se parte el lote. `E0-16` entra en la puerta de publicación | §4.1, §5.5, §7 | B6 |
| 60 | Casos Q19 a Q30 | §10 | B1 a B6 |

## Qué cambió en la V1.3 (16-dic-2026, auditoría de ChatGPT)

Cada fila dice el hallazgo de la auditoría (H01 a H21). Ninguno cambia las pantallas aprobadas.

| # | Cambio | Dónde | Hallazgo |
|---|---|---|---|
| 31 | «Envío propio» = reenviar la misma llave y recibir la repetición (`Idempotent-Replayed: true`). Una marca local sola ya no basta | §4.3, §4.5 | H01 |
| 32 | Los gastos se confirman uno por uno con `synced[]` y no salen del celular hasta el cierre | §4.1, §4.2 | H02 |
| 33 | El paso del borrador mira el destino **antes** de escribir. La cola y la meta pasan con pasos propios | §3.3 | H03 |
| 34 | Saldo de más de 180 días: se pide el saldo de hoy antes de guardar (DB23, cambia DB13 en el saldo) | §2.5 | H04 |
| 35 | La comparación usa un cálculo nuevo justo antes de guardar; sin fuentes no aplica (DB25, cambia el cómo de DB22) | §4.1 | H05 |
| 36 | Meta rechazada: el cierre sigue, pero el borrador no se borra mientras la meta esté pendiente | §4.1, §6 | H06 |
| 37 | Prueba de cada etapa con lo que ya existe; «sin conexión» solo si falló antes de conectar | §4.2, §5.5 | H07 |
| 38 | Se mantiene DB3 (DB24). Cancelar o «No es mi cuenta» anula el intento. El modo invitado no prueba identidad | §3.1, §3.2, §6 | H08 |
| 39 | «Ir a Inicio como invitado» no pasa por P01B | §1, §2.5 | H09 |
| 40 | Reinstalar borra también la cola anónima. Un borrador dañado se aparta, no se borra | A2, A4, §6 | H10 |
| 41 | A una cuenta con plan no se le cambia la región. El aviso dice «cambiar» y no «bajar» | §4.1, §4.3 | H11 |
| 42 | «Lo reviso después» no borra pagos anotados. A la ruta de invitado van solo los gastos posteriores al saldo (DB26) | §2.5, §5.6 | H12 |
| 43 | Casos con «hoy» fijo en prueba automática. Cuota única = `once` | §2.5, §5.6, §10 | H13 |
| 44 | Los validadores actuales son el esquema de cada campo; ejemplo corregido | §5.6 | H14, H17 |
| 45 | Cuerpo armado con lista fija de campos y prueba de registros con datos marcados | §5.6 | H15 |
| 46 | La analítica se enciende solo con el permiso **efectivo** en `true` | §4.1, §9 | H16 |
| 47 | El cierre ya no devuelve `rulesVersion`. Dos cierres a la vez devuelven el guardado | §5.3 | H18 |
| 48 | La tabla `firstStep` → botón la hace Nicolás en B04-2 y la revisa Felipe (B02-6b) | §5.3 | H19 |
| 49 | **Corrección:** la meta personal **no** cambia la cifra (D9). DB22 se queda, cambia su porqué | §4.1, §11 | H20 |
| 50 | Casos Q10 a Q18 | §10 | H21 |
| 51 | Revisión interna antes de publicar: la cola pasa a una clave de respaldo que no se sube sola; la llave se busca antes de revisar las fechas (B04-8); con otro borrador en la cuenta se ofrece pasar gastos y meta; reinstalar no borra lo que ya tiene dueño; 409 en la etapa 3 no queda en bucle; la comparación trata 413, 422 y 429 | §2.5, A2, A4, §3.2, §3.3, §4.1, §4.2, §4.3, §6, §11 | Coherencia |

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
   - **Atajo (V1.3, H09):** «Ir a Inicio como invitado» en P01A lleva directo a P11A, sin P01B ni las demás preguntas. Sin fuentes la app no llama a la ruta de invitado; Inicio, Anotar y «Armar mi plan» siguen disponibles. Si después responde el saldo, lo anotado antes no se descuenta otra vez (Q01).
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
- Dañado (no es JSON) o con versión mayor que 2: **ya no se borra** (cambia en la V1.3, H10). Ahora puede tener la meta del invitado y ser el único ejemplar. Se mueve tal cual a la clave `rinde.bienvenida.<id>.danado`, sin leer ni registrar su contenido. La bienvenida empieza en blanco con «No pudimos abrir lo que tenías guardado» y «Empezar de nuevo», que borra la copia apartada. La copia apartada **no vence** (A3 no se puede aplicar a algo que no se lee); se borra con «Empezar de nuevo» o al reinstalar (A4).
- **La cola se aparta con él (V1.4, B2; DB28).** No se sabe si el borrador dañado tenía dueño, así que en el mismo momento la cola `rinde.pendientes.anon` se mueve a `rinde.pendientes.anon.apartada.<fecha>`. Esa cola apartada **no se muestra ni se pasa a ninguna cuenta**, y solo se borra al reinstalar. «Empezar de nuevo» **no** la libera ni la borra. El invitado siguiente usa una `rinde.pendientes.anon` nueva y vacía.

**A3. Vencimiento del borrador anónimo (DB2, cambiado por DB14).** Si nadie lo reclamó, el borrador `anon` se borra 30 días después de su última edición (`updatedAt`). Lo revisa la app cada vez que abre. El borrador de una persona con sesión no vence.
- **Excepción (16-dic):** si hay gastos en la cola `rinde.pendientes.anon` o una meta en el borrador, **no vence**. Se queda hasta que se guarde en una cuenta o la persona lo borre. Sin gastos ni meta sigue la regla de 30 días.

**A4. Reinstalación.**
- La primera vez que la app abre después de instalarse (no hay una marca en `SharedPreferences`, que el sistema sí borra al desinstalar), borra `rinde.bienvenida.anon`, `rinde.bienvenida.anon.danado`, `rinde.permiso.pendiente`, la cola anónima `rinde.pendientes.anon` y las colas apartadas `rinde.pendientes.anon.apartada.*` (V1.4) (V1.3, H10: la cola también vive en el llavero, `movement_saver.dart:312`, y en iOS sobreviviría a la desinstalación). Una actualización de la app no es una reinstalación: la marca de `SharedPreferences` sigue ahí y no se borra nada. **Excepción:** si `rinde.bienvenida.anon` ya tiene `claim.userId` (paso a medias del §3.3, o «Ahora no» con dueño), se conservan ese borrador y su cola: son de `U`, no del invitado.
- Así, en iOS, un borrador viejo no reaparece después de reinstalar.

**A5. Copias de seguridad (DB5).** `android:allowBackup="false"` en el manifiesto de la app. Lo cifrado no debe restaurarse en otro teléfono: allá queda ilegible y la bienvenida se quedaría en «Intentar de nuevo» para siempre.

**A6. Nunca en registros.** Ni el borrador, ni el correo pendiente, ni la llave van a logs, analítica ni Crashlytics (como hoy).

### 2.3 Versión del borrador

- Pasa de `v: 1` a `v: 2`.
- `fromJson` lee **v1 y v2**. A un v1 le pone los campos nuevos vacíos y **conserva sus marcas de envío** (`sentWelcome`, `welcomeKey`, `sourcesSent`, `confirmedBalance`).
- Un borrador con versión **mayor que 2** no se pisa: se aparta como dice A2. Así una app vieja no borra lo que escribió una más nueva.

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
| `paymentsReviewed` | `null` / `true` / `false` | `true` = ya revisó sus pagos: tocó «No tengo pagos pendientes» (lista vacía) o «Confirmar mis pagos» (con pagos anotados); `false` = «Lo reviso después»; `null` = no ha llegado a esa pregunta, o agregó, cambió o quitó un pago y no ha vuelto a confirmar (ajuste del 29-dic, B02-2). `true` solo no dice que no tenga pagos: hay que mirar también que la lista esté vacía. **Solo en el celular.** «Lo reviso después» aplaza la revisión: nunca borra pagos ya anotados. Borrar un pago es otra acción, con su confirmación | `null` | B02-2 |
| `balanceSaidAt` | fecha y hora | Cuándo dijo el saldo. Cambia cada vez que lo edita. Viaja como `balancePendingMs` | `null` | B02-2 |
| `items[].createdOn` | AAAA-MM-DD | Día en que anotó cada pago (hora de Bogotá). No cambia al editar el monto | — | B02-2 |
| `goal` | objeto | La meta del invitado: `{ localId, name, goal, deadline }` (B04-14). Una sola | ausente | B04-14 |
| `guestPlan` | objeto | Última respuesta de la ruta de invitado y su fecha. Sirve para mostrarla sin red, marcada como pendiente de actualizar (P12), y para mostrar el antes y el después (B04-5). Desde la V1.3 ya no se usa para comparar al guardar (§4.1, DB25) | ausente | B04-10 |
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
| | Confirmar mis pagos (ajuste del 29-dic) | Los pagos que ya anotó, sin cambios | `paymentsReviewed: true` |
| | Lo reviso después | **Los pagos que ya anotó, sin cambios** (V1.3, H12). Si no anotó ninguno: `commitments: []`, `debts: null` | `paymentsReviewed: false` |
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

**Orden de las preguntas (DB11).** En el recorrido guiado, P01A y P01B siempre van primero; P01B se puede dejar sin responder. El atajo «Ir a Inicio como invitado» no pasa por P01B (§1).

| Objetivo | Después de P01B |
|---|---|
| Organizar mis cuotas o Llegar al próximo pago | Pagos → ingresos → saldo |
| Empezar a ahorrar o Entender mis gastos | Ingresos → saldo → pagos |

Cambiar el objetivo desde P03B cambia el orden y conserva lo ya respondido.

**Hora del saldo y fecha de los pagos (DB12, DB13).**

| Campo | Viaja en | Tipo y rango | Reintentos |
|---|---|---|---|
| `balancePendingMs` | Ruta de invitado (§5.6) y bienvenida (etapa 2) | Entero en ms, de 0 a 180 días (15.552.000.000). = ahora − `balanceSaidAt`. Sin saldo, no se manda | Se recalcula en cada intento. El servidor lo lee **aparte**, como `expectedVersion`, y no entra en la huella de la llave (`money-profile.service.js:116-117`): si entrara, cada reintento daría 409 |
| `createdOn` (en cada pago) | Ruta de invitado y bienvenida (etapa 2) | AAAA-MM-DD, de hoy a 31 días atrás | Es una fecha fija: se calcula **una vez**, en el primer envío, y se guarda en el borrador. No cambia entre reintentos |

- **Saldo de más de 150 días (DB23, límite ajustado el 16-dic; cambia DB13 en el saldo):** antes de guardar en la cuenta, y antes de llamar a la ruta de invitado, la app pide el saldo de hoy («Tu saldo es de hace más de 5 meses. ¿Cuánto tienes hoy?»). No se recorta a 180 días: recortar dos cosas viejas al mismo límite borraba cuál fue primero, y un gasto anterior al saldo se habría restado. Con el saldo nuevo, todo lo anotado antes queda antes y no se resta. «Completar después» deja `balance: null`.
- **Gasto de más de 180 días:** su `pendingMs` se manda en el límite. Como el saldo tiene como máximo 150 días al empezar el respaldo, ese gasto sigue quedando antes del saldo aunque el respaldo se corte y se retome hasta 30 días después. Si se retoma más tarde, un gasto anotado el mismo día del saldo, antes de decirlo, podría restarse otra vez: riesgo aceptado por David.
- **Pago de más de 31 días:** la app manda `createdOn` = hoy − 31 (DB13, sin cambios), calculado en el **primer** envío y guardado en el borrador; los reintentos mandan el mismo (V1.3). El guardado no falla y la cuota sigue restando como vencida. Ese `createdOn` es solo la fecha de alta para el transporte: no cambia el día de pago (`dayOfMonth` o `startDate`) ni la frecuencia del pago.
- **Orden saldo-gasto:** las dos edades (`balancePendingMs` y el `pendingMs` de cada gasto) se calculan con el reloj del celular en el momento de enviar. El servidor las vuelve hora con su propio reloj al recibirlas. Entre dos llamadas se cuela la demora de la red, que es distinta en cada una.
- **Margen de 2 minutos (V1.4, B3).** Con un gasto a las 10:00:00 y un saldo a las 10:00:02, una demora de 5 segundos en el gasto lo haría parecer posterior y se restaría dos veces. La app conoce las dos horas en el mismo reloj. Por eso, al enviar un gasto anotado **antes** del saldo, manda `pendingMs` ≥ edad del saldo + 2 minutos; si se anotó **después**, `pendingMs` ≤ edad del saldo − 2 minutos, sin bajar de 0. Si el gasto es de menos de 2 minutos después del saldo, el servidor lo ve 2 minutos después. Solo cambia la hora registrada, nunca la fecha ni el monto. Una petición nunca tarda 2 minutos: la app corta a los 20 s de conectar y a los 45 s de recibir (`api_client.dart:24-26`, app local). No hace falta una columna nueva.
- **El saldo no se vuelve a pedir a mitad del respaldo (V1.4).** Si cumple 150 días después de guardarse en la etapa 2, el que quedó guardado sirve.
- **Reintento de otro día con `createdOn` en el límite:** si el servidor responde 422 en `commitments[i].createdOn`, la app primero reconcilia (§4.2). Si la bienvenida no quedó, recalcula el límite y la manda **con una llave nueva**. `expectedVersion` sigue impidiendo que se pise un perfil.
- **La llave se busca antes de revisar las fechas (V1.3; regla para B04-8).** Hoy `postWelcome` valida el cuerpo **antes** de buscar la llave (`money-profile.controller.js:85-86`). Si B04-8 agrega ahí el rango de `createdOn` y `balancePendingMs`, reenviar días después una llave **ya aplicada** respondería 422 y no la repetición: la app concluiría «no quedó» y mandaría una llave nueva. Esa llave chocaría con `409 PROFILE_CHANGED`, la app creería que su propio plan es de otro intento (§4.3) y dejaría por fuera las fuentes. *(Corregido en la V1.4: la V1.3 decía que la cuota quedaba dos veces. No es así: la versión lo frena y el nombre del pago es único por persona, `01_schema.sql:363`.)* Por eso B04-8 revisa el rango de esas dos fechas **solo si la llave es nueva**: una llave ya aplicada con la misma huella responde 200 con `Idempotent-Replayed: true` aunque las fechas ya estén fuera de rango. Así, un 422 de fechas prueba que la llave nunca se aplicó y la llave nueva es segura. Caso en Q11.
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
- Tocar otra vez «Crear cuenta» reemplaza el intento (nuevo `attemptId`), **solo si el anterior no tiene `userId`** (V1.4).
- **Se anula (V1.3, H08)** si la persona cancela el inicio de sesión, si falla, si toca «No es mi cuenta» o si entra otra identidad. Anular = borrar `claim` mientras no tenga `userId`. El avance se conserva. Una respuesta del inicio de sesión que llega después de anularlo se descarta.
- **Vence a las 24 h:** lo que dura el enlace del correo (`VERIFY_TOKEN_HOURS`, `auth.service.js:42`). Si vence, el borrador sigue `anon` y hay que volver a tocar «Guardar en mi cuenta».

### 3.2 Quién puede reclamar

Al abrirse una sesión con usuario `U`, el borrador `anon` pasa a `U` **solo si** se cumplen las tres condiciones:

1. Tiene un `claim` vigente (no vencido, sin `userId` de otra persona).
2. Si el método es correo: el correo de la sesión (lo confirmó el servidor al verificar) es igual a `claim.email`. Si es Google, no hace falta, porque la condición 3 lo cubre.
3. **La persona confirma en pantalla** (DB1): «Vamos a guardar tus respuestas en **ana@correo.com**». Botones: «Guardar aquí» y «No es mi cuenta».
   - «No es mi cuenta» cierra la sesión y anula el intento (§3.1). Las respuestas quedan como estaban.
   - La pantalla **no muestra montos** hasta que la persona confirma.

Con un inicio de sesión cualquiera, o si se cancela, falla o abre otra identidad, **no se reclama nada** y el intento se anula (§3.1).

**Lo que este contrato no puede prometer (V1.3, H08; DB24):** el modo invitado no prueba identidad. Quien tenga el celular desbloqueado puede abrir el modo invitado y ver, anotar o borrar lo que hay. Lo que protege lo anotado sin cuenta es **el bloqueo del celular**. Las reglas de este §3 evitan que el borrador pase **por error** a una cuenta que no es; no lo protegen de quien ya tiene el celular en la mano. Por eso se mantiene DB3 (§6, caso 3).

**Riesgo aceptado (V1.4, B2; DB29).** En un celular compartido, Ana anota una cuota sin cuenta. Después Bruno inicia sesión, cree que la pregunta «¿Son tuyas?» habla de lo suyo y confirma su correo: la cuota de Ana queda en la cuenta de Bruno. Confirmar el correo prueba a qué cuenta va, no quién anotó. Se acepta porque la posesión del celular desbloqueado y la doble confirmación bastan para datos de verdad anónimos. Lo que **sí** se garantiza: nada pasa solo, y nunca se pasa un borrador que ya tiene dueño ni una cola apartada.

### 3.3 Cómo se pasa (se puede retomar en cualquier punto)

Son claves separadas en el llavero (borrador, cola de gastos), así que no hay una transacción que las cubra. Se hace en este orden, y cada paso solo sigue si el anterior quedó escrito (A1). **Cambia en la V1.3 (H03):** antes el paso 2 escribía en `rinde.bienvenida.U` sin mirar si ya había algo, y la meta y la cola no tenían pasos propios.

| Paso | Qué hace | Si la app se cierra justo después |
|---|---|---|
| 1 | Escribe `claim.userId = U` y `claim.confirmedAt` en el borrador `anon` | Al abrir, ve que el `anon` ya tiene dueño `U`: sigue en el paso 2. El destino **ya no cambia** y el dueño ya no vence (ni a las 24 h del intento ni a los 30 días de A3) |
| 2 | **Mira el destino antes de escribir.** Lee `rinde.bienvenida.U`. Si no existe, o tiene el mismo `attemptId`, sigue. Si tiene otro borrador, **no escribe**: aplica la última viñeta de esta sección | Al abrir, repite el paso 2 |
| 3 | Escribe en `rinde.bienvenida.U` el mismo borrador (con `claim`, la meta y `guestPlan`) | Al abrir, sigue en el paso 4 |
| 4 | Lee `rinde.bienvenida.U` y comprueba el mismo `attemptId`, las mismas respuestas y la misma meta (`goal.localId`) | Si no coincide, repite el paso 3 |
| 5 | **Pasa la cola gasto por gasto:** copia cada gasto de `rinde.pendientes.anon` a **`rinde.respaldo.pendientes.U`** con su mismo `localId` (si ese `localId` ya está ahí, no lo duplica) y comprueba que quedó. **No** va a `rinde.pendientes.U`: esa es la cola sin conexión de la cuenta, que se sube sola cada 30 s y con tope de 50 (`movement_saver.dart:22`, `:312`, `:341-358`). Si fueran ahí, subirían antes de la etapa 2, sin el «sí» del §4.3 y aunque la moneda fuera otra. La cola de respaldo solo la sube la etapa 4 o el «Sí, pasarlos» del §4.3. **Cuando comprobó que están todos**, escribe la marca `claim.colaCompleta = true` en `rinde.bienvenida.U` (V1.4, B2) | Sin la marca: repite el paso 5 entero. Un `localId` ya copiado no se copia dos veces |
| 6 | **Solo con `claim.colaCompleta` (V1.4, B2):** borra `rinde.pendientes.anon` y después `rinde.bienvenida.anon` | Si un borrado falla, al abrir se ve un `anon` con dueño y la marca en `U`: se vuelve a intentar borrar. **Sin la marca no se borra nada:** un corte a mitad de la copia se ve igual que un corte antes de borrar, y sin ella se perderían gastos |

- Los pasos 2 a 6 no necesitan sesión: el destino ya quedó fijo en el paso 1. Se terminan en el siguiente arranque, haya o no sesión, y nunca reemplazan algo más nuevo que ya esté en `U`.
- Un `anon` con `claim.userId` **no se muestra** en la bienvenida sin cuenta ni en el modo invitado, y **no lo puede reclamar nadie más**. Lo mismo su cola: el modo invitado no muestra los gastos de una cola que ya tiene dueño.
- Si `rinde.bienvenida.U` ya tenía **otro** borrador sin enviar: no se mezclan ni se pisa ninguno. Se conserva el de `U` y el `anon` queda aparte, con dueño `U`, junto con su cola y su meta: no se hacen los pasos 3 a 6. El `anon` **no se borra sin preguntar** (DB16): «Ya tenías respuestas guardadas en esta cuenta; seguimos con esas. ¿Borramos las de este celular?» (si hay gastos o meta, la pregunta dice cuántos), con «Sí, borrar» y «Ahora no». Esta pregunta se hace solo con la sesión de `U` abierta. Con «Ahora no» se quedan con su dueño `U` y no se muestran a nadie más. **Si hay gastos o meta, antes de esa pregunta se ofrece pasarlos** como en el §4.3, punto 1 (etapas 4 y 5, sin comparación), para que la persona no tenga que elegir entre borrarlos o dejarlos guardados para siempre (V1.3). **Solo si la etapa 0 confirma que la cuenta ya tiene plan y la misma moneda (V1.4, B2):** si no, se quedan aparte hasta que la cuenta termine su bienvenida, porque subirlos antes sería lo que la etapa 4 prohíbe. El «sí» vale solo para esos gastos, aunque `U` tenga otra cola.
- Mientras pasa el borrador, las respuestas son de solo lectura. Lo que quiera cambiar después lo cambia en Mi plata.

### 3.4 Cambio de cuenta a mitad de camino

- Antes de cada llamada de §4, la app comprueba que la sesión sigue siendo de `claim.userId`. Si no, no llama.
- Una respuesta que llega después de un cambio de cuenta **no escribe** en ningún borrador. Hoy el controlador ya escribe en la clave con que se construyó (`onboarding_controller.dart:149`, `:685-686`).
- Al cerrar sesión se cancela lo que esté esperando y el borrador de `U` queda guardado para cuando `U` vuelva.

## 4. Qué se sube y en qué orden

### 4.1 Las etapas y el cierre (orden de la V1.2, corregido en la V1.3)

Con el borrador ya en `U`:

| # | Llamada | Lleva | Para qué y en qué orden |
|---|---|---|---|
| 0 | `GET /api/v1/users/me` y `GET /api/v1/money-profile` | — | **Leer antes de escribir (V1.3, H11).** Con esto se sabe la moneda de la cuenta y si ya tenía bienvenida (§4.3). Una cuenta con plan **no pasa por la etapa 1**: no se le cambian país, idioma ni moneda por importar lo del invitado |
| 1 | `PATCH /api/v1/users/me` | `country: "CO"`, `language`, `currency: "COP"` (como hoy `saveRegion`, `onboarding_repository.dart:130-142`) | Solo si la cuenta no tenía bienvenida. Está hecha cuando `GET /users/me` trae país, **idioma** y moneda iguales (V1.4). Fija la moneda antes de guardar montos (R-M1 del §4.4) |
| 2 | `POST /api/v1/money-profile/welcome` + `Idempotency-Key` | `balance` (el que escribió la persona), `balancePendingMs` (fuera de la huella), `commitments` con `createdOn`, `incomeType: null`, `payDays: []`, `debts`, `improveFirst`, `usuallyEnough`, **`expectedVersion`** | Guarda el perfil. Se envía la `version` leída en `GET /money-profile` justo antes |
| 3 | `PUT /api/v1/money-profile/sources` | `sources`, **`expectedVersion`** = la versión **propia** de la etapa 2 | Va **después** de la 2: la 2 manda `incomeType: null` y borraría el tipo de ingreso. **Versión propia (V1.4, B1)** = la que se mandó en la etapa 2 + 1, porque cada escritura del perfil sube la versión en 1 (`money-profile.repository.js:82`). Si la etapa 2 se confirmó por repetición y el perfil ya trae una versión **mayor**, alguien editó después desde otro teléfono: la etapa 3 **no se manda**, se conservan las fuentes del celular y se avisa (ver la viñeta «Si la etapa 3 se detiene»). Nunca se usa la versión más nueva. **Sin fuentes (V1.4, B5), la etapa 3 se salta** (`skipped`): una lista vacía borraría las de la cuenta (`money-profile.validator.js:376-391`) |
| 4 | `POST /api/v1/sync/batch` | Los gastos de la cola, en lotes de hasta 200 (`sync.validator.js:6`) **y hasta 90 kB** de JSON (V1.4, B6), cada uno con su `localId`, su `pendingMs` y **siempre con categoría** | Van **después** de las fuentes: si suben antes, la cuenta queda con movimientos y sin bienvenida (B04-12). Un gasto sin categoría manda su descripción a la IA; por eso siempre lleva una. **Cada gasto se confirma solo** (V1.3, H02): ver la viñeta de abajo |
| — | Comparación (DB22, DB25) | La ruta de invitado (§5.6) con el borrador y la cola **tal como se subieron**, y `GET /api/v1/liquidity/free` de la cuenta, uno detrás del otro | **Cambia en la V1.3 (H05).** Ya no se compara con la última cifra que vio el invitado (`guestPlan`), que puede ser de otro día o no existir. Las dos cifras salen en el mismo momento y con los mismos datos, y deben ser iguales. **No aplica** (se salta y queda anotado así) si no hay fuentes, si hay más de 200 gastos para la ruta de invitado (DB27), si **ninguna** de las dos tiene cifra porque no hay saldo (V1.4, B5), si la persona siguió con los ingresos de la cuenta (V1.4, B1), si la ruta de invitado responde 404, 413, 5xx o no hay red, o si la cuenta ya tenía plan (§4.3). Con 429 se espera y se repite. Con 422 cuenta como «no cuadra» y se guarda la causa: no hay segunda cifra que mostrar, y no se inventa. Si solo una de las dos tiene cifra, no cuadra. Se comparan montos solo si traen la misma moneda y la misma fecha de cálculo: si las dos llamadas cruzaron la medianoche de Bogotá, se repiten las dos una vez (V1.4, B5). Si no aplica, bastan las confirmaciones de cada etapa. Si no cuadra: ver la viñeta de abajo |
| 5 | `POST /api/v1/vacas` + `Idempotency-Key` (B04-9) | La meta del borrador con `personal: true` | Va después de la comparación (DB22). **Corrección de la V1.3 (H20):** la V1.2 decía que una meta con fecha cambia la cifra. Es falso para una meta personal: el cálculo no aparta metas personales (D9, `free-number.logic.js:234`, `free-number.service.js:62`). El orden se mantiene porque no hace daño. Si la fecha ya pasó, el servidor responde 422 y la meta queda **pendiente de corregir** (B04-14): ver la viñeta de abajo |
| 6 | `PUT /api/v1/users/me/data-consent` (E0-15 §4.2) | `{ granted: true, version, source: "bienvenida" }` | **Solo si `dataConsent` es `true`.** Con `null` o `false` se salta: el servidor ya tiene `false`. La analítica se enciende solo si la respuesta trae el permiso **efectivo** en `true` (§9, V1.3, H16) |
| Cierre | `POST /api/v1/money-profile/first-step` (§5.3) | sin cuerpo | Pide el primer paso con bienvenida, fuentes y gastos ya guardados. No espera a la meta: la meta personal no cambia la cifra (D9) y, **como regla**, las reglas del primer paso (B02-6, B02-7) no usan la meta |

- **Una etapa por vez.** No se salta a la siguiente sin la confirmación de la anterior. La meta pendiente de corregir es la única que no frena a las siguientes.
- Sin gastos o sin meta, esa etapa queda `skipped`.
- **Gastos confirmados uno por uno (V1.3, H02).** La respuesta del lote trae `synced[]` con el `localId` de cada gasto aplicado, y repetir un `localId` no crea otro movimiento: devuelve el que ya estaba (verificado, `sync.service.js:115-135`). Un gasto queda subido solo si su `localId` vino en `synced[]`. Los que no vinieron se reenvían con el mismo `localId`, y solo esos. Con **413** la app parte el lote en dos y sigue, con los mismos `localId` (el tope de 100 kB de `app.js:72` vale también para esta ruta; V1.4, B6). Si un `localId` vuelve con un contenido distinto del que está en el celular, ese gasto se detiene y se conservan los dos. Un gasto subido **no se borra del celular**: queda marcado como subido hasta la limpieza. Un gasto de la cola ya no se edita desde que empezó el respaldo (§3.3: solo lectura).
- **Si la etapa 3 se detiene (V1.4, B1).** El respaldo no puede quedar trabado. La app dice que los ingresos de la cuenta se cambiaron desde otro teléfono y da dos botones. «Seguir con los de mi cuenta» descarta los ingresos del celular, deja la etapa 3 como `skipped` y continúa con la 4; la comparación **no aplica**, porque los ingresos son otros. «Revisar después» deja todo como está. En ningún caso se escribe encima de lo que está en la cuenta.
- **Si la comparación no cuadra (V1.3, H05).** La app no sigue sola y no borra nada. Muestra lo que ya quedó guardado en la cuenta, la cifra del celular y la de la cuenta, con dos botones. «Seguir» continúa con las etapas 5, 6 y el cierre, pero el borrador y la cola se quedan en el celular hasta que la persona diga «Sí, borrar». «Seguir» **no** es permiso de borrar. «Revisar después» deja todo como está para retomarlo. Reintentar no vuelve a enviar lo ya confirmado.
- **Meta pendiente de corregir (V1.3, H06).** Con 422 en la etapa 5, la meta no se omite en silencio y no se pierde. La persona usa el Inicio con su cuenta, y la meta espera en el borrador con «Corregir la fecha», «Guardarla después» o «Descartar la meta». Solo «Descartar» o una meta guardada con 2xx la sacan del borrador.
- **Limpieza (cambia en la V1.3).** El borrador y la cola se borran solo cuando se cumplen **todas** estas condiciones:
  1. El cierre respondió 200.
  2. Cada gasto vino en `synced[]`.
  3. No había meta, quedó guardada, o la persona la descartó **expresamente**. Una meta pendiente de corregir o aplazada no se borra con ningún «Sí, borrar» general, ni aquí, ni en el §3.3, ni en el §4.3 (V1.4, B5).
  4. La comparación cuadró, no aplicaba, o la persona dijo «Sí, borrar» después de ver la diferencia.

  Antes de borrar se escribe `{v: 0}` y después se borra, como hace hoy `_done` (`onboarding_controller.dart:716-722`). El orden es: `{v: 0}`, la cola `rinde.respaldo.pendientes.U` y el borrador. Si la app se cierra en medio, al ver `{v: 0}` termina de borrar los dos: un intento siguiente nunca hereda esa cola (V1.4, B2). En la cuenta que ya tenía plan (§4.3) no hay cierre: se borra solo con «Sí, borrar».
- **No hay reintento automático en bucle** (como hoy, `:524-527`). Si una etapa falla, el borrador queda, la pantalla muestra el error con «Intentar de nuevo», y al reabrir la app se retoma desde la etapa pendiente.

### 4.2 Estado por etapa (`stages`)

Cada etapa tiene uno de estos estados: `pending`, `sent`, `done` o `skipped`.

| Regla | Detalle |
|---|---|
| Marca antes de enviar | Se escribe `sent` **antes** de la llamada. Si no se pudo escribir (A1), no se llama |
| Confirmación | `done` solo con una respuesta 2xx válida, o con la prueba de esa etapa en la tabla de abajo (cambia en la V1.3, H07: `GET /money-profile` no muestra gastos, meta ni permiso) |
| Respuesta dudosa | Espera vencida, 5xx o corte después de conectar: la etapa queda `sent` y se reconcilia al retomar, **antes** de volver a enviar. Nunca se da por guardada sin comprobarlo. Solo un fallo **antes de conectar** (sin red, sin DNS, conexión rechazada) deja la etapa en `pending`, porque ahí la llamada no salió |
| Lo enviado no se edita | Desde que una etapa está `sent`, su contenido queda fijo y se reenvía igual. Etapa 2: la misma llave mientras el cuerpo sea el mismo (`:602-605`) |
| Llave vieja | Una etapa 2 o 5 en `sent` con más de 30 días no se reenvía con la misma llave (el servidor la olvida a los 30 días, `idempotency.repository.js:36`). Sin prueba suficiente, **no se crea otra operación a ciegas**: la etapa queda detenida, se conservan los datos y se le muestra a la persona qué no se pudo comprobar |

**Prueba de cada etapa cuando la respuesta se perdió (V1.3, H07).** Se usa lo que ya existe o ya está planeado. No hace falta un comprobante nuevo en el servidor.

| Etapa | Cómo se comprueba | Reenviar es seguro porque |
|---|---|---|
| 1 Región | `GET /users/me` trae `country`, `language` y `currency` iguales (V1.4) | Poner lo mismo otra vez no cambia nada |
| 2 Bienvenida | Reenviar **la misma llave con el mismo cuerpo**: 200 con `Idempotent-Replayed: true` = la aplicó este intento (§4.3) | La llave ya aplicada no se aplica dos veces (`money-profile.repository.js:245-252`) |
| 3 Fuentes | `GET /money-profile`: la `version` es mayor que la propia y las fuentes son las enviadas | Si la `version` sigue siendo la propia, se reenvía con ella. Si es mayor y las fuentes no son las enviadas, alguien editó después: se detiene (V1.4, B1), nunca se reenvía con la versión nueva. **Si la etapa 2 fue propia y la 3 recibe `409 PROFILE_CHANGED`** (alguien editó Mi plata desde otro teléfono entre las dos), se detiene igual: conserva las fuentes en el celular, avisa a la persona y no reintenta, para no quedar en un bucle. No vuelve al §4.3 |
| 4 Gastos | Reenviar los gastos que faltan con su mismo `localId`; vuelven en `synced[]` | Un `localId` repetido devuelve el que ya estaba |
| 5 Meta | Reenviar con la misma `Idempotency-Key` (B04-9) | La llave de B04-9 no crea otra meta |
| 6 Permiso | El estado **efectivo** del permiso que devuelve E0-16 | E0-15 R12: un `true` viejo no pisa una decisión posterior |
| Cierre | Repetir la llamada | Siempre devuelve el primer paso ya guardado (§5.3) |

- El resultado de la comparación se guarda con su valor: `igual`, `distinto` o `no_aplica` (V1.4, B5), **antes** de enviar la meta, para que una respuesta perdida de la meta no obligue a comparar otra vez. El permiso de borrar (`cleanupAuthorized`) se guarda **aparte**. Un `distinto` no cambia a `no_aplica` aunque después falle la red. Así, reabrir la app nunca confunde «las cifras eran iguales» con «la persona dio permiso».
- Un 422 definitivo deja corregir esa operación sin repetir las que ya quedaron confirmadas.

### 4.3 La cuenta ya tenía bienvenida

En la etapa 0 (§4.1), antes de escribir nada, la app lee `GET /money-profile`:

| Lo que ve | Qué hace |
|---|---|
| `welcomeDone = false` | Sigue normal |
| `welcomeDone = true` **y** el borrador tiene una marca `sentWelcome` con su llave | **Puede** ser su propio envío que se cortó, o el de otro teléfono. **Cambia en la V1.3 (H01):** la marca sola no lo prueba, porque el otro teléfono también tiene la suya. La app reenvía **la misma llave con el mismo cuerpo** (el `balancePendingMs` y `expectedVersion` van fuera de la huella). Hay tres salidas. **200 con `Idempotent-Replayed: true`:** el servidor ya había aplicado esa llave, es su envío, y sigue con la etapa 3, que se manda solo si el perfil sigue en la versión propia (§4.1, V1.4). **`409 PROFILE_CHANGED`:** esa llave nunca se aplicó y el plan es de otro intento; se aplica la fila de abajo. **Llave de más de 30 días, o sin respuesta comprobable:** resultado incierto; se detiene, conserva todo y le dice a la persona que no se pudo comprobar. Nunca se usa la `version` que trajo otro intento para forzar una escritura |
| `welcomeDone = true` **sin** marca propia, o la salida «otro intento» de la fila de arriba | La bienvenida la hizo otro intento (otro teléfono, otra vez). El plan de la cuenta **no se sobrescribe ni se combina**: no se envían las etapas 1, 2 y 3. Muestra: «Ya tenías un plan guardado en esta cuenta; seguimos con ese. Tus respuestas de ahora no se guardaron». Después sigue como dice la lista de abajo. No hay cierre |

Verificado: el servidor responde `Idempotent-Replayed: true` cuando la llave ya se había aplicado con esa huella (`money-profile.controller.js:86-87`, `money-profile.repository.js:245-252`). Una llave que no se aplicó vuelve a pasar por el control de versión y choca con `409 PROFILE_CHANGED` sin quedar reclamada (`:255-258`).

**Cuenta que ya tenía plan (DB16, caso Q07):**
1. **Gastos y meta suben solo con un sí.** La app muestra cuántos gastos e ingresos son, con su total, y la meta, y pregunta: «Anotaste N movimientos y una meta en este celular. ¿Los pasamos a tu cuenta? Van a cambiar tu saldo» (V1.3, H11: un ingreso lo sube). La confirmación vale para esa cuenta y ese contenido. Con «Sí, pasarlos» hace las etapas 4 y 5 (sin la comparación, porque la cifra de la cuenta es otra). Si la meta recibe 422, queda pendiente y fuera del borrado general (§4.1). Con «No» se quedan en el celular, con su dueño `U`. Respuestas y fuentes nunca pasan por esta vía.
2. Hace la etapa 6 si `dataConsent` es `true` (E0-15 caso 7).
3. **El borrador no se borra sin preguntar:** «¿Borramos de este celular lo que anotaste como invitado?», con «Sí, borrar» y «Ahora no». Con «Ahora no» se queda con dueño `U`; no vence (§3.3, paso 1).

Cancelar, cerrar sesión o cambiar de usuario en medio de estas preguntas no sube nada (§3.4).

### 4.4 Moneda (F11)

- **R-M1 (cambiada el 16-dic).** En la 1.0 la bienvenida sin cuenta **no pregunta el país**. El borrador nace con `currency: "COP"` y la etapa 1 manda `country: "CO"`. Antes decía que la bienvenida pedía el país primero.
- **R-M2.** Si la persona cambia de país después de escribir montos y la moneda cambia, la app avisa y vuelve al saldo y a los pagos para que los revise. **No convierte nada.** En la 1.0 no pasa antes de la cuenta, porque no hay pregunta de país.
- **R-M3.** La etapa 1 debe devolver `currency` igual a la del borrador. Hoy, si la cuenta ya tiene montos en otra moneda, el servidor responde `409 CURRENCY_LOCKED` (`users.service.js:91-98`) y la app guarda solo país e idioma (`onboarding_repository.dart:137-141`). En ese caso **no se manda ningún monto**. La app explica: «Tu cuenta ya usa USD y tus respuestas están en COP. Revisa los montos en USD». Después vuelve al saldo. **V1.3 (H11):** con monedas distintas tampoco suben la cola de gastos ni la meta; todo se conserva en el celular con sus montos originales. La moneda se conoce en la etapa 0, antes de escribir.

### 4.5 Concurrencia entre teléfonos (F04)

Verificado:
- El servidor ya acepta `expectedVersion` en la bienvenida y en las fuentes (`money-profile.controller.js:83-89`, `:159-161`). La comprueba **dentro** de la misma transacción que reclama la llave y guarda el perfil (`money-profile.repository.js:240-270`).
- `GET /money-profile` devuelve `version: 0` si todavía no hay perfil (`money-profile.service.js:47-48`). Un perfil nuevo nace con versión 1 (`01_schema.sql:338`).
- Con versión 0, el primer teléfono inserta el perfil. El segundo choca con `ON CONFLICT ... WHERE p.version = 0` y recibe `409 PROFILE_CHANGED` sin cambiar nada (`money-profile.repository.js:71-85`).
- **Hoy la app no envía `expectedVersion` en la bienvenida.** Solo lo usa `money_writer.dart:97`.

Reglas:
- Las etapas 2 y 3 del flujo nuevo **siempre** llevan `expectedVersion`.
- Con `409 PROFILE_CHANGED`: no se reintenta con otra llave. Se vuelve a leer el perfil y se aplica el §4.3, que distingue envío propio, de otro intento o incierto reenviando la misma llave (V1.3, H01). **Excepción (V1.4, B1):** un 409 en la etapa 3 después de una etapa 2 propia **no** vuelve al §4.3: se detiene (§4.2).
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
| `expectedVersion` | Sin cambios (`parseExpectedVersion`, `:265`) | 422 |

**Campo ausente ≠ `null`:**
- Si el campo **no viene** en el cuerpo, la columna no cambia. Una app vieja no borra lo que respondió en la nueva.
- Si viene `null`, la persona prefirió omitir y se guarda `null`.
- Un cuerpo `{}` sigue significando «Ahora no». No borra un perfil que ya existe (`money-profile.service.js:110-113`).

### 5.3 Primer paso (cierre) — llamada nueva (DB4)

`POST /api/v1/money-profile/first-step` · `requireAuth` · sin cuerpo · `Cache-Control: private, no-store` · la construye **B02-7**, sobre las columnas de B02-8

> Hoy los criterios de B02-7 en ClickUp piden que «la respuesta de la bienvenida trae el primer paso» y que la repetición con la misma llave dé el mismo. Con el código actual eso no se puede cumplir (F07), así que esos criterios hay que cambiarlos a esta llamada.

- Se pide al final del respaldo (§4.1), con bienvenida, fuentes y gastos ya subidos. No espera a la meta (V1.3, H06): la meta personal no cambia la cifra (D9) y, **como regla**, las reglas del primer paso (B02-6, B02-7) no usan la meta. Si algún día la usaran, el cierre tendría que esperarla.
- **Si sale distinto del que la persona vio como invitada, vale este (DB17).** Ya incluye los gastos subidos. B04-5 muestra el antes y el después; la app no conserva el del invitado.
- Si el perfil todavía no tiene diagnóstico, el servidor lo calcula **con lo ya guardado**. Guarda `perfil_inicial` y `perfil_reglas_version` (columnas de B02-8) una sola vez: `UPDATE ... WHERE perfil_inicial IS NULL`.
- Si ya lo tenía, devuelve el guardado. **Repetir la llamada siempre da lo mismo**, aunque después cambien el perfil o las reglas.
- **Dos cierres al mismo tiempo (V1.3, H18):** los dos devuelven el que quedó guardado. Después del `UPDATE ... WHERE perfil_inicial IS NULL`, el servidor **vuelve a leer** el guardado y responde con ese, no con lo que calculó cada llamada.
- Las reglas son de B02-6 (Felipe) y B02-7 (David). Si la persona omitió todo, se aplica la regla de respaldo de B02-7, que debe existir. Nunca se inventa saldo, tasa ni recomendación.
- El permiso de datos **no** condiciona este cálculo: es parte del servicio.

Respuesta `200`:

```json
{ "firstStep": "pagos" }
```

| Campo | Valores | Nota |
|---|---|---|
| `firstStep` | `repartir`, `anotar`, `pagos` | **Nombres definitivos** (David, 16-dic, DB18). Nicolás los usa así en B04-2 |

- **Sin `rulesVersion` (V1.3, H18).** La V1.2 lo devolvía, pero es el mismo dato que `perfil_reglas_version`, que el §5.4 prohíbe sacar. Se quitó.
- **Qué botón abre cada valor (V1.3, H19).** La tabla `firstStep` → objetivo → texto → destino de P07A, P07B, P08A y P08B la escribe Nicolás en B04-2 y la revisa Felipe en B02-6b. Debe cumplir tres cosas. Si falta el saldo, va primero «Completar mi saldo», sin cifra. Con objetivo cuotas y pagos, aparece «Revisar mi cuota» (DB19). «Ir a Inicio» está en todas las variantes. Flutter decide con `firstStep`, nunca con la etiqueta interna.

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
| `409 PROFILE_CHANGED` | 2 | Otro teléfono cambió el perfil: se aplica el §4.3. No se usa una llave nueva para forzar |
| `409 PROFILE_CHANGED` | 3 | Si la etapa 2 fue propia: se detiene y se conservan las fuentes del celular (§4.2). No vuelve al §4.3 (V1.4, B1) |
| `413 PAYLOAD_TOO_LARGE` | 4 | Se parte el lote en dos con los mismos `localId` (§4.1, V1.4, B6) |
| `409 CURRENCY_LOCKED` | 1 | R-M3 |
| `409 CONSENT_OUTDATED` | 6 | La etapa queda `done` sin permiso; el interruptor de Cuenta queda apagado (E0-15 §5) |
| `409 WELCOME_PENDING` | Cierre | Primero reconcilia la etapa 2 con la misma llave (§4.2). Solo si no quedó la vuelve a enviar (V1.3, H07) |
| `422 VALIDATION_ERROR` | 2 a 6 | No se reintenta igual. Se muestra el campo (`details[].field`) y se lleva a corregirlo. Excepción: `createdOn` en un reintento (§2.5). Meta con fecha pasada: B04-14 |
| `429 RATE_LIMITED` | Todas | Espera; respeta `Retry-After` si viene |
| `500`, espera vencida o corte después de conectar | Todas | En duda: se reconcilia con la prueba de esa etapa (§4.2) antes de reenviar. Nunca se supone que se deshizo |
| Sin conexión **antes de conectar** (sin red, DNS, conexión rechazada) | Todas | La etapa no salió: queda `pending`, «Intentar de nuevo» (V1.3, H07) |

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
- **Registros (V1.3, H15).** Ya existe: un JSON mal formado responde 400 sin registrar el cuerpo (`error.middleware.js:26-31`), y la ruta no toca la base. B04-7 agrega tres cosas. (1) Toda validación responde con `AppError`, que no se registra. (2) Ningún `console.*` de la ruta imprime el cuerpo, las cabeceras ni el objeto de error con datos. (3) Una prueba automática manda datos ficticios marcados (por ejemplo, descripción `ZZ-PRUEBA-INVITADO` y monto `1234567`) por el camino feliz, un 422 y un error forzado, y comprueba que no aparecen en la salida del proceso.
- **Tamaño (V1.3, H17).** Ya existe: todo cuerpo JSON tiene un tope de 100 kB (`express.json()` por defecto, `app.js:72`) y lo que pasa responde `413 PAYLOAD_TOO_LARGE` antes de calcular (`error.middleware.js:33-40`). Hoy ese 413 dice «El audio es demasiado largo»: B04-7 lo cambia por un texto general. El tope se queda en 100 kB. Con 200 gastos de descripción normal el cuerpo pesa unos 75 kB. En el peor caso (200 descripciones de 200 caracteres con símbolos de varios bytes) pasa de 100 kB y responde 413. Textos: los mismos topes de largo que `parseCreateTransaction` (200 caracteres, `transactions.validator.js:4`) y `readCommitment` (60, `money-profile.validator.js:10`). Con 413 la app conserva todo y muestra la cifra como pendiente.

**Entrada (cuerpo JSON):**

| Campo | Tipo | Opcional | Regla y tope |
|---|---|---|---|
| `balance` | número o `null` | Sí | El saldo que escribió la persona. `null` = no lo dijo. Mismos límites que la bienvenida (§5.2) |
| `balancePendingMs` | entero | Sí | 0 a 180 días en ms (§2.5). Sin él, 0 |
| `commitments` | lista | Sí | Hasta **30** (`MAX_COMMITMENTS`). Mismos campos y reglas que `readCommitment` (`money-profile.validator.js:97-151`), cada uno **con** `createdOn` obligatorio (sin él `freeNumber` falla, `free-number.logic.js:128`). Un pago de una sola vez (P05A, P09A) viaja con `frequency: "once"` y su `startDate` (`:35`, `:38`), nunca como mensual |
| `sources` | lista | No | De **1 a 8** (`MAX_SOURCES`, `money-profile.validator.js:310`). Mismas reglas que `PUT /money-profile/sources` (`readSource`, `:348-367`): **el monto es opcional** y el diseño no lo pide, así que no se manda ni se inventa. Pueden ir dos fuentes a la vez (por ejemplo «Trabajo por mi cuenta» y «Otra fuente»), cada una con sus `payDays` o con `[]`. Tipo de ingreso y días de pago salen de `legacyIncomeType`, igual que con cuenta. Sin fuentes la app no llama a la ruta |
| `debts`, `improveFirst`, `usuallyEnough` | como §5.2 | Sí | Solo para el primer paso; no cambian la cifra |
| `expenses` | lista | Sí | **Los gastos e ingresos que cumplan al menos una de estas dos condiciones** (DB27, V1.4, B4; cambia DB26): (a) se anotaron **después** del saldo, con cualquier fecha; (b) su fecha es del día 1 del mes anterior en adelante, la ventana que usa el motor para saber si un pago fijo ya se pagó (`free-number.logic.js:98-125`). Hacen falta las dos: el saldo puede tener hasta 180 días, y la cuenta resta todo lo anotado después de él (`money-profile.repository.js:124-128`), aunque sea de hace tres meses. Cada uno va **una sola vez**. El servidor aplica la misma regla que en la cuenta: solo los anotados **después** del saldo cambian la plata; los anteriores sirven solo para reconocer pagos. *Por qué cambió:* si la persona anotó «Cuota del celular» $180.000 y después dijo que le quedan $300.000, la cuota ya salió. Sin ese gasto, la ruta la restaba otra vez y mostraba $120.000 en vez de $300.000. Hasta **200** (como `/sync/batch`, `sync.validator.js:6`). Si entre los dos grupos hay más de 200, la app **no llama** a la ruta, no recorta la lista y no suma cálculos por partes: guarda todo, muestra la cifra como pendiente e invita a «Guardar en mi cuenta», donde suben en lotes. Sin saldo (`balance: null`) no hay cifra y no se mandan gastos. Cada uno: `amount`, `type` (`gasto` o `ingreso`), `date` (AAAA-MM-DD), `description`, `category` y `pendingMs` (0 a 180 días). Mismas reglas que `parseCreateTransaction` (`transactions.validator.js`) |

```json
{
  "balance": 300000,
  "balancePendingMs": 5400000,
  "commitments": [{ "name": "Cuota del celular", "amount": 180000, "frequency": "once", "startDate": "2026-12-18", "createdOn": "2026-12-16" }],
  "sources": [{ "kind": "sueldo", "name": "Sueldo", "payDays": [30] }],
  "improveFirst": "llegar", "usuallyEnough": "a_veces", "debts": ["cuotas"],
  "expenses": [{ "amount": 8000, "type": "gasto", "date": "2026-12-16", "description": "Almuerzo", "category": "Comida", "pendingMs": 600000 }]
}
```

**Salida:** `200` con el mismo formato de `GET /api/v1/liquidity/free` (contrato B03-1 V1.2 §5), más `firstStep` (nombres del §5.3), calculado con las reglas de B02-7 sobre estos datos. Con el ejemplo y **«hoy» fijo en el 16-dic-2026 en Bogotá**, el cálculo da $300.000 − $180.000 − $8.000 = $112.000 libres. La cuota única del 18 cae antes del próximo ingreso del 30, y el gasto se anotó hace 10 minutos, después del saldo, que dijo hace 90 minutos. Si el gasto se hubiera anotado antes de decir el saldo, no se resta y quedan $120.000 (Q01).

- **El ejemplo depende de la fecha (V1.3, H13).** Corrido otro día puede dar otra cifra. Por eso estos números se prueban en **prueba automática con «hoy» inyectado**, como ya hace B03-1 con `liquidity.b03-1-casos.json`, y no contra el reloj de Render «Rinde QA», que no se puede fijar. La ruta nunca acepta `today` del cliente.
- **Fechas de un pago.** `createdOn` es el día en que se anotó; `startDate` o `dayOfMonth` es el día en que se paga; `frequency` dice si se repite. Ajustar `createdOn` al límite de 31 días (§2.5) no cambia el día de pago ni la frecuencia. Los días 29 a 31, el cambio de mes y el borde del periodo (un pago el mismo día del ingreso) siguen las reglas de B03-1, ya implementadas en `free-number.logic.js`. Los casos de B04-7 deben incluir un pago el 30 con ingreso el 30 y un día 31 en un mes de 30.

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
- **Cuerpo con lista fija de campos (V1.3, H15).** La app arma el cuerpo copiando **solo** los campos de la tabla de entrada, nunca serializando el borrador entero. Nunca viajan `usuallyEnoughChoice`, `paymentsReviewed`, `claim` (ni el correo), `goal`, `guestPlan`, `dataConsent` ni `stages`. De «¿te alcanza?» solo viaja `usuallyEnough`. La descripción de gastos y pagos sí viaja: el cálculo la usa para reconocer un pago ya hecho con el mismo nombre (`free-number.logic.js:100`) y no restarlo dos veces.

## 6. Casos raros

| # | Caso | Qué pasa |
|---|---|---|
| 1 | **Registro con correo.** No hay sesión hasta confirmar el correo | El intento queda en el `anon` con `method: email` y el correo (§3.1). Se reclama solo en un inicio de sesión **con ese correo**, antes de 24 h y con la confirmación del §3.2. Con otro correo no se reclama |
| 2 | **La cuenta ya tenía bienvenida** | §4.3: si el envío es propio, se retoma; si no, se avisa, se respeta el plan guardado y no se pisa nada |
| 3 | **Inicio de sesión normal con respuestas sin guardar en el celular** (por ejemplo, «Ya tengo cuenta») | No se reclama solo (DB3). Después del inicio de sesión, si el `anon` tiene respuestas, la app pregunta sin mostrarlas: «Hay respuestas sin guardar en este celular. ¿Son tuyas?». «Sí, guardarlas aquí» anota un intento para esta cuenta (§3.1) y pide la confirmación del §3.2 (condición 3). «No, borrarlas» dice cuántos gastos y meta se van a borrar, y los borra junto con las respuestas; así no queda una cola sin dueño que otra persona reutilice (V1.4). Si no responde, se quedan hasta que venzan (A3). **Se mantiene en la V1.3 (DB24, H08):** quien tenga el celular desbloqueado ya puede ver y borrar todo desde el modo invitado, así que quitar esta pregunta no protege nada. Lo que protege es el bloqueo del celular (§3.2) |
| 4 | **¿Cuándo se borra el borrador?** | En la limpieza del §4.1 (cierre 200, cada gasto confirmado, meta guardada o descartada, comparación bien o aceptada), con «Sí, borrar» en el §3.3 o en el §4.3, con «No, borrarlas» en el caso 3, o cuando vence (A3; con gastos o meta no vence). Si la comparación no cuadró, solo con «Sí, borrar» (§4.1). **Llavero bloqueado: nunca. Dañado: se aparta y se borra con «Empezar de nuevo» o al reinstalar (A2, A4, V1.3)** |
| 5 | **Otra persona inicia sesión en el mismo celular** | Nada pasa solo. Un `anon` con dueño, una cola de respaldo y una cola apartada **nunca** pasan a otra cuenta (§3.3, A2). Los datos de verdad anónimos solo pasan si esa persona confirma dos veces (caso 3): es el riesgo aceptado del §3.2 (V1.4, DB29) |
| 6 | **La app se cierra en cualquier punto** | §3.3 para el paso del borrador y §4.2 para las etapas: se retoma desde la marca guardada, sin duplicar |
| 7 | **Dos teléfonos con la misma cuenta** | §4.5: el segundo recibe 409 y aplica el §4.3 |
| 8 | **App vieja o servidor viejo** | §7 |
| 9 | **Respaldo cortado en la cuenta A y entra la cuenta B** | B no recibe nada. Todo sigue con dueño A y se retoma cuando A vuelve (§3, un solo dueño) |
| 10 | **Cuenta con plan y gastos o meta de invitado** | No se pisa ni se combina. Gastos y meta suben solo con un sí, avisando que van a cambiar el saldo. El borrador no se borra sin preguntar (§4.3, Q07) |
| 11 | **Invitado sin red o con el servidor caído** | Entra al Inicio, conserva lo anotado y ve la última cifra marcada como pendiente de actualizar (§5.6, P12) |
| 12 | **Pago anotado hace más de 31 días o saldo de hace más de 150** | Pago: se manda el límite, el guardado no falla y la cuota sigue como vencida. Saldo: **se pide el saldo de hoy** antes de guardar o calcular (DB23, V1.3) (§2.5) |
| 13 | **Meta con fecha vencida al guardar** (V1.3, H06) | El resto se guarda y el cierre sigue. La meta queda pendiente de corregir en el borrador, que no se borra hasta que se corrija o se descarte (§4.1) |
| 14 | **Respuesta perdida en cualquier etapa** (V1.3, H07) | Se comprueba con la prueba de esa etapa (§4.2) y solo se reenvía lo que falta, con la misma identidad |
| 15 | **Se reinstala la app** (V1.3, H10) | Se borran borrador anónimo, copia dañada, permiso pendiente y cola anónima (A4). Lo que ya tenía dueño `U` (incluido un `anon` con `claim.userId`) no se borra: en iOS el llavero lo conserva y se retoma cuando `U` vuelve a entrar. En Android desinstalar borra todo lo que no se subió (no hay copias de seguridad, A5) |

## 7. Compatibilidad entre versiones (F13)

- **App nueva con servidor viejo.**
  - La app habilita «Guardar en mi cuenta» solo si `GET /money-profile` trae la clave `debts`, aunque sea `null`. Eso prueba que B02-8 está desplegado, **y nada más** (V1.3, H17): no prueba que existan el cierre, la llave de la meta ni la ruta de invitado. Esas las garantiza la puerta de salida de abajo, porque la app con B04-3 y B04-10 no se publica sin todo eso en producción. No se agrega una ruta de «capacidades».
  - Si no la trae, la persona puede crear la cuenta, pero el borrador no se sube y la app muestra «Estamos actualizando Rinde; tus respuestas quedan guardadas».
  - Si la ruta de invitado responde 404 (apagada o servidor viejo), la app sigue sin cifra, como el caso 11 del §6.
  - **Puerta de salida:** B02-8, B02-7 (cierre y `llegar`), B04-7, B04-8, B04-9 y E0-16 (V1.4) deben estar en producción antes de publicar en las tiendas la versión de la app con B04-3 y B04-10. La ruta de invitado, además, encendida con la puerta legal del §9.
  - La comprobación de `debts` frena la primera escritura después del inicio de sesión, nunca el registro. Si una de estas piezas se retira con la app ya publicada, su etapa queda pendiente, no se borra nada, y se retoma con sus mismas llaves cuando vuelva (V1.4, B6).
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
- La analítica no se enciende por guardar el borrador, por iniciar sesión ni por el `true` del borrador.
- **Solo el permiso efectivo la enciende (cambia en la V1.3, H16).** La V1.2 decía «con el 200 de la etapa 6», pero por E0-15 R12 el servidor puede responder 200 **ignorando** el `true` si la persona ya había decidido antes (por ejemplo, lo retiró desde otro equipo). La analítica se enciende solo si la respuesta de la etapa 6, o la lectura del permiso, trae el permiso **efectivo** de esa cuenta en `true` con la versión vigente. E0-16 debe devolver ese estado efectivo. Se apaga al cerrar sesión, al volver a invitado o al cambiar de cuenta. Los eventos de antes del permiso no se guardan para mandarlos después. Una respuesta tardía de la cuenta A no enciende nada si ya entró la cuenta B.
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

**Casos de la auditoría del 16-dic (Q10 a Q18), agregados en la V1.3 (H21).** Cubren lo que corrigió la V1.3. Cada corte se prueba en tres momentos: antes de enviar, después de que el servidor lo aplicó y antes de que el celular lo anote. Todo con datos ficticios y, donde haya montos, con «hoy» fijo en prueba automática.

| # | Caso | Resultado esperado | Lo corre |
|---|---|---|---|
| Q10 | Dos teléfonos, una cuenta (H01, H18) | A y B tienen borrador. A guarda primero. B recibe 409 en la etapa 2, reenvía su misma llave, vuelve a recibir 409 y aplica DB16: no manda fuentes ni toma el plan de A como suyo. Si A pierde la respuesta, su misma llave da 200 con `Idempotent-Replayed: true` y sigue. B nunca pide el cierre. **Aparte (V1.4):** dos llamadas de cierre a la vez, de la misma cuenta y del intento que ganó, devuelven el mismo primer paso | B04-3, B04-12, B02-7 |
| Q11 | Lote con respuesta perdida (H02, H07) | Con 3 gastos se pierde la respuesta del lote. Al retomar se reenvían con el mismo `localId`: en la cuenta quedan exactamente 3. Ninguno sale del celular antes de la limpieza. Variante: la respuesta de la etapa 2 se pierde con un pago de hace 28 días y la app vuelve 5 días después; la misma llave da la repetición y la cuota queda **una sola vez** | B04-12, B04-8 |
| Q12 | Destino con otro borrador y cortes en el paso (H03) | `rinde.bienvenida.U` ya tenía otro borrador: reclamar no lo pisa y pregunta antes de borrar. Cortar después de cada paso del §3.3 y reabrir: cada gasto queda una sola vez en `U`, y la cola y la meta no aparecen en el modo invitado | B04-3 |
| Q13 | Meta rechazada (H06) | Meta con fecha pasada: 422. El Inicio funciona, el cierre corre y el borrador no se borra. Corregir la fecha guarda la meta una sola vez (también si se pierde la respuesta). «Descartar la meta» permite la limpieza | B04-14, B04-9 |
| Q14 | Saldo viejo (H04) | Saldo de hace 182 días y gasto de $8.000 de hace 181: la app pide el saldo de hoy. Con $300.000 de hoy y una cuota de $180.000 quedan $120.000 (el gasto viejo no se resta). Un ingreso anotado después del saldo suma. Con un saldo de 151 días también pide el de hoy; con 149, no. Corte: saldo de 149 días, gasto del mismo día anotado antes, respaldo cortado después de la etapa 2 y retomado 29 días después: el gasto no se resta | B04-10, B04-7 |
| Q15 | Cuenta con plan (H11) | Cuenta con plan, otro país e idioma: no cambian. Con moneda distinta no sube nada. Con un ingreso en la cola, el aviso dice «Van a cambiar tu saldo» | B04-3, B04-12 |
| Q16 | Permiso ignorado (H16) | El permiso se retiró desde otro equipo. La etapa 6 manda `true`, responde 200 con el permiso efectivo en `false`, y la analítica sigue apagada. Una respuesta tardía de A después de entrar B no enciende nada | E0-16, B04-3 |
| Q17 | Reinstalar y borrador dañado (H10) | En iPhone, reinstalar no deja ver gastos anónimos de antes. Actualizar la app no borra nada. Un borrador dañado se aparta: «Empezar de nuevo» lo borra, pero su cola queda apartada y no pasa a nadie (V1.4, DB28) | B04-3, B04-10 |
| Q18 | «Lo reviso después» y más de 200 gastos (H12) | Con una cuota de $180.000 ya anotada, «Lo reviso después» no la borra. Con 201 gastos que deban ir a la ruta (DB27), no se llama, la cifra queda pendiente y los 201 se conservan. Con 200 sí se llama | B04-10, B04-7 |

**Casos de la segunda revisión (Q19 a Q30), agregados en la V1.4.** Propuestos por ChatGPT el 16-dic y unidos a la corrección que prueban. Las reglas de arriba valen igual: datos ficticios y «hoy» fijo en prueba automática.

| # | Caso | Resultado esperado | Corrección | Lo corre |
|---|---|---|---|---|
| Q19 | Se pierde la respuesta de la bienvenida (v1) y otro teléfono edita las fuentes (v2). Se repite la llave. Probar también fuentes borradas y un 409 en la etapa 3 | Se conserva v2. La etapa 3 no escribe, las fuentes del celular quedan guardadas y se avisa. Sin bucle. Con «Seguir con los de mi cuenta» el respaldo termina | B1 | B04-3, B04-12 |
| Q20 | Cortar la copia con 1 de 3 gastos, después de comprobar los 3, entre los dos borrados y después de escribir `{v:0}`. Reabrir con B y, pasadas 24 h, con A | B no recibe nada. A tiene exactamente 3 gastos y una meta. Ninguna cola vieja se reutiliza | B2 | B04-3, B04-12 |
| Q21 | La cuenta tiene otro borrador sin enviar: sin plan, con plan en otra moneda y con plan compatible. Elegir «Ahora no» y reabrir | Sin plan o con otra moneda no sube nada antes de tiempo. Con plan compatible sube solo lo confirmado. «Ahora no» se respeta | B2 | B04-3, B04-14 |
| Q22 | Se daña el borrador con dueño antes de terminar la copia. «Empezar de nuevo», B anota un gasto y guarda. Aparte, probar DB3 con dos personas y un intento cancelado | La cola apartada no pasa a nadie. B recibe solo su gasto. El intento cancelado no vuelve. DB3 se comporta como el riesgo aceptado del §3.2 | B2 | B04-3, B04-10 |
| Q23 | Gasto a las 10:00:00 y saldo a las 10:00:02 con demoras de 5 s y 0,2 s, y al revés. Empate. Ingreso posterior. Cruce de los 180 días entre lotes | Con cuota de $180.000 y saldo de $300.000: el gasto anterior deja $120.000 y el posterior $112.000. Un ingreso posterior de $8.000 deja $128.000. Cada movimiento queda una sola vez | B3 | B04-8, B04-12 |
| Q24 | La cuota ya está anotada como pagada antes del saldo, con el mismo nombre. Comparar con la misma cuota sin pagar. Repetir con dos pagos que el motor lee igual («Teléfono» y «Telefono»). Aparte: saldo de hace 90 días y un gasto de $8.000 anotado hace 80 | $300.000 en el primero y $120.000 en el segundo. Con dos nombres que se leen igual, el motor no adivina cuál se pagó y resta los dos (regla actual). El gasto de hace 80 días sí se resta, igual que en la cuenta | B4 | B04-7, B04-10 |
| Q25 | Entrar directo, anotar un gasto y guardar sin fuentes. Después: fuentes sin saldo, saldo cero, cambio de día entre las dos llamadas y 422 | El respaldo termina con el gasto, sin fuente ni saldo inventados. Cero y «no respondido» no se confunden. Nunca se muestra una cifra que no existe | B5 | B04-3, B04-12 |
| Q26 | La comparación sale distinta, la persona toca «Seguir» y se reinicia. Repetir con cuenta con plan, meta vencida y «Guardarla después» más borrado general | Sin permiso expreso no se borra nada. La meta aplazada sobrevive hasta guardarla o descartarla | B5 | B04-12, B04-14 |
| Q27 | Crear la meta antes de la fecha, perder la respuesta y repetir después de la fecha. Aparte, repetir con la llave vencida | La meta queda una sola vez: B04-9 busca la llave antes de revisar la fecha. Con la llave vencida y sin prueba, no se crea otra | B5 | B04-9, B04-14 |
| Q28 | Lote de 200 con 199 en `synced[]`. Contenido en conflicto. 413 por peso. 201 gastos | Se reenvía solo el que faltó, con su mismo `localId`. El conflicto conserva las dos versiones. Los lotes partidos dejan 200 o 201 gastos únicos | B6 | B04-12 |
| Q29 | Una pieza del servidor falta o se retira con la app publicada. Incluir E0-16 sin desplegar con la casilla marcada | Nada se borra, la analítica sigue apagada y se retoma lo pendiente cuando vuelve | B6 | B04-3, E0-16, B02-7 |
| Q30 | Pago anotado hace 31 días: primera simulación hoy y primer guardado mañana. Repetir una llave aplicada y otra que nunca se aplicó | La fecha de pago no cambia, el pago queda una sola vez, y la fecha original se distingue de la de transporte | B3 (B04-8) | B04-7, B04-8 |

**Cómo se reporta cada caso.** Se anota la compilación o el commit, la evidencia (captura o prueba automática), quién lo corrió y el resultado. **Un caso sin correr no cuenta como superado.** Hoy ninguno se ha corrido: el contrato está especificado, no implementado ni probado.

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
| DB9 | Valores de los pagos (P02A, P06A) | «Cuotas» = `cuotas`, «Tarjeta de crédito» = `tarjeta`, «Pagos fijos» no agrega nada; «No tengo pagos pendientes» = `debts: null` + marca local. «Lo reviso después» conserva los pagos ya anotados y su `debts` (V1.3, H12). Nunca `ninguna` (§2.5) |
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
| DB22 | Comparar la cifra al guardar | Antes de la meta; si no cuadra, conserva lo local y avisa (B04-12) (§4.1). **Corregido en la V1.3 (H20):** el motivo «una meta con fecha cambia la cifra» era falso para una meta personal (D9). El orden se mantiene porque no hace daño |

### Tomadas por David el 16-dic-2026 (V1.3, auditoría de ChatGPT)

David aprobó la matriz de los 21 hallazgos con «Sí, todo recomendado» (`anticipacion-sprints/bienvenida-invitado/B04-6_MATRIZ_AUDITORIA.md`).

| # | Pregunta | Decisión |
|---|---|---|
| DB23 | Saldo de más de 150 días al guardar o calcular (era 180; David lo ajustó el 16-dic por la advertencia final de ChatGPT) | Se pide el saldo de hoy; ya no se recorta a 180 días. **Cambia DB13 en el saldo**; los pagos siguen con el límite de 31 días (§2.5) |
| DB24 | ¿Se cambia DB3 como pedía la auditoría (H08)? | **No.** Se mantiene DB3. Cancelar o «No es mi cuenta» anula el intento, y el contrato dice que el modo invitado no prueba identidad (§3.1, §3.2, §6 caso 3) |
| DB25 | ¿Contra qué se compara la cifra al guardar? | Contra un cálculo nuevo de la ruta de invitado, hecho en el mismo momento que la cifra de la cuenta. Sin fuentes, con más de 200 gastos, con la ruta caída o con una cuenta que ya tenía plan, no aplica. **Cambia el cómo de DB22**, no el orden (§4.1) |
| DB26 | Más de 200 gastos sin cuenta | **Cambiada por DB27 (V1.4).** A la ruta de invitado van solo los gastos posteriores al saldo. Si pasan de 200, la cifra queda pendiente y se invita a guardar en la cuenta; nada se recorta (§5.6) |

### Tomadas por David el 16-dic-2026 (V1.4, segunda revisión de ChatGPT)

David aprobó la matriz de B1 a B6 con «Sí, todo recomendado» (`anticipacion-sprints/bienvenida-invitado/B04-6_MATRIZ_REVISION_2.md`).

| # | Pregunta | Decisión |
|---|---|---|
| DB27 | ¿Qué gastos van a la ruta de invitado? (B4) | Los que tienen fecha desde el día 1 del mes anterior, la ventana del motor, **sin dejar por fuera** los anotados después del saldo (precisión hecha al redactar: con un saldo de hace más de dos meses se habrían perdido). **Cambia DB26.** Más de 200 en total = cifra pendiente (§5.6) |
| DB28 | ¿Qué se hace con la cola de un borrador dañado sin dueño conocido? (B2) | Queda apartada, no pasa a nadie y solo se borra al reinstalar (A2, A4) |
| DB29 | ¿Se mantiene DB3 con el riesgo de un celular compartido? (B2) | Sí. Se mantiene DB24 y se escribe el riesgo aceptado (§3.2, §6 caso 5) |
| DB30 | ¿Hay tercera ronda de ChatGPT? | No. La V1.4 queda final con la aprobación de David |

## 12. Criterios de aceptación de ClickUp

**De B04-1 (V1.1):**

| Criterio | Estado |
|---|---|
| `docs/contratos/bienvenida-sin-cuenta.md` en un PR de fintrack, con cada campo nuevo (nombre, tipo, si es opcional) y el orden de las llamadas | Cumple (§2.5, §4, §5) |
| Dice que la etiqueta del perfil nunca viaja a la app y que el servidor devuelve solo el primer paso | Cumple (§5.3, §5.4) |
| Los 5 casos raros tienen respuesta escrita | Cumple, ahora 15 (§6) |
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
| Q01 a Q09 están en el documento de casos de B04-1 | Cumple: en el contrato (§10) y pegados en el documento de casos en Drive el 16-dic |
| David aprobó la V1.2, está en Drive y Ricardo recibió el párrafo de los datos del invitado | Cumple: fusionada el 16-dic (fintrack#289), doc V1.2 en Drive y comentario a Ricardo en PUB-13 |

**De la auditoría del 16-dic (V1.3):**

| Criterio | Estado |
|---|---|
| Cada uno de los 21 hallazgos tiene una decisión (acepta, acepta con ajuste o descarta) con su evidencia | Cumple: matriz aprobada por David y «Qué cambió en la V1.3» |
| Lo que choca con una decisión anterior de David tiene su sí | Cumple: DB23 a DB26 |
| Q10 a Q18 en el contrato y en el documento de casos | En el contrato (§10). Drive: con este PR |
| Las pantallas aprobadas no cambian | Cumple: solo se agregan textos de error y de confirmación dentro de las mismas pantallas |

**De la segunda revisión del 16-dic (V1.4):**

| Criterio | Estado |
|---|---|
| B1 a B6 tienen una regla en el contrato, contrastada con el código | Cumple: «Qué cambió en la V1.4» |
| Lo que choca con una decisión anterior tiene el sí de David | Cumple: DB27 a DB30 |
| Q19 a Q30 en el contrato y en el documento de casos | En el contrato (§10). Drive: con este PR |

## 13. Pendiente de aprobar

- [x] David: DB1 a DB6 (11-dic).
- [x] David aprobó la V1.1 el 12-dic. Nicolás y Felipe ya no aprueban contratos.
- [x] Nombres de `firstStep`: definitivos (DB18, 16-dic).
- [x] David: DB7 a DB22 (16-dic).
- [x] David aprobó la V1.2 y se fusionó el 16-dic (fintrack#289).
- [x] David: matriz de la auditoría y DB23 a DB26 (16-dic).
- [x] David: matriz de la segunda revisión y DB27 a DB30 (16-dic).
- [ ] Fusionar el PR #290 con la V1.4.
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
- **Servidor, citas nuevas de la V1.3** (`develop` d79b76f):
  - `backend/src/controllers/money-profile.controller.js`: 86-87 (`Idempotent-Replayed`).
  - `backend/src/repositories/money-profile.repository.js`: 245-258 (llave antes que versión; 409 sin reclamar la llave), 127-133 (solo cuenta lo anotado después del saldo).
  - `backend/src/services/sync.service.js`: 115-135 (`synced[]` por `localId`, sin duplicar).
  - `backend/src/services/free-number.logic.js`: 9 (`libre-1.2`), 100 (pago reconocido por nombre), 234 (D9: metas personales no se apartan).
  - `backend/src/services/free-number.service.js`: 62.
  - V1.4: `money-profile.repository.js`: 82-85 (la versión sube en 1); `free-number.logic.js`: 98-125 (ventana para reconocer pagos); `money-profile.validator.js`: 376-391 (una lista vacía borra las fuentes); `money-profile.repository.js`: 124-128 (qué resta la cuenta después del saldo); `01_schema.sql`: 363 (nombre de pago único).
  - `backend/src/validators/money-profile.validator.js`: 10 (nombre, 60), 35 y 38 (`once` con `startDate`), 97-151 (`readCommitment`), 348-367 (`readSource`, monto opcional).
  - `backend/src/validators/transactions.validator.js`: 4 (descripción, 200).
  - `backend/src/app.js`: 72 (`express.json()`, 100 kB por defecto).
  - `backend/src/middlewares/error.middleware.js`: 26-31 (JSON mal formado sin registrar), 33-40 (413).
- **App, citas nuevas de la V1.3** (`rinde`, copia local en `main` 7a2d4de): `lib/features/movements/application/movement_saver.dart`: 312 (la cola vive en el llavero, `rinde.pendientes.`).
- **Contratos:** E0-15 V1 (§4.2, §5, §7, R12); B23-1 V1 §7.3; B03-1 V1.2 (§5 y §6). En la V1.3, B03-1 y E0-15 no se leyeron enteros: se usó el código que los implementa.
- **Auditoría:** «B04-1 — Auditoría y propuesta de correcciones — ChatGPT.docx» (16 hallazgos, T01-T36).
- **Auditoría de la V1.2:** «Rinde-Auditoria-B04-6.md» de ChatGPT, 16-dic-2026 (21 hallazgos, 8 bloqueantes), y la matriz de resolución aprobada por David.

## Historial

| Versión | Fecha | Cambio |
|---|---|---|
| V1 | 10-dic-2026 | PR 259 |
| V1.1 borrador | 11-dic-2026 | Aplica la auditoría de ChatGPT. Ver «Qué cambió» y la matriz. David toma DB1-DB6 (las recomendadas). Queda como versión final: no hay segunda ronda de ChatGPT |
| V1.1 aprobada | 12-dic-2026 | David la aprueba; Nicolás y Felipe ya no aprueban contratos. §9: la casilla se vuelve a mostrar en la confirmación (E0-15 PE2) |
| V1.2 | 16-dic-2026 | B04-6: bienvenida como invitado. Revoca la decisión del 10-dic (cifra sin cuenta), agrega la ruta de invitado, los valores de cada opción, la hora del saldo y la fecha de los pagos, el dueño único y el orden del respaldo con gastos y meta, y Q01 a Q09. David toma DB7 a DB22. Ver «Qué cambió en la V1.2» |
| V1.3 | 16-dic-2026 | Aplica la auditoría de ChatGPT a la V1.2 (21 hallazgos): 6 aceptados, 14 con ajuste y 1 descartado en lo principal (H08, se mantiene DB3). David toma DB23 a DB26. Corrige el motivo de DB22 (la meta personal no cambia la cifra). Agrega Q10 a Q18. Ver «Qué cambió en la V1.3» |
| V1.4 | 16-dic-2026 | Aplica la segunda revisión de ChatGPT (B1 a B6). David toma DB27 (cambia DB26: además de los posteriores al saldo, van los gastos desde el día 1 del mes anterior), DB28, DB29 y DB30 (sin tercera ronda: versión final). Agrega Q19 a Q30. Ver «Qué cambió en la V1.4». Ajuste del mismo día: el saldo de hoy se pide desde 150 días y no 180 (DB23, §2.5, Q14). Ajuste del 29-dic-2026 (B02-2, rinde-mobile#80): `paymentsReviewed: true` también es «Confirmar mis pagos», y vuelve a `null` si cambia la lista (§2.5). No cambia lo que viaja al servidor |
