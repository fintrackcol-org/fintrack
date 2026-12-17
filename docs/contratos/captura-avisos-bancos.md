# Contrato · Lectura de avisos de bancos en Android (B26-1) — V1

| | |
|---|---|
| **Tarjeta** | B26-1 · Reunir notificaciones reales de bancos y escribir el contrato de reglas |
| **Dueño** | David (servidor y captura automática). Solo David aprueba contratos (decisión del 12-dic-2026) |
| **Versión** | **V1**, 17-dic-2026. Hecha con 25 avisos reales que mandó el equipo ese día: 19 movimientos y 6 de publicidad o estafa |
| **Estado** | Propuesta aprobada por David el 17-dic-2026. **Incompleta:** a Nequi le falta 1 ejemplo y Mercado Pago no tiene ninguno (§9) |
| **Tareas que dependen** | B26-2 a B26-7 (David). Lo que toque la app (`rinde/lib`) lo revisa Nicolás |

Cómo leer este documento:
- **Visto** = está en un pantallazo real. Todos los ejemplos van **sin datos personales**: `[PERSONA]` es el nombre de alguien, `[TITULAR]` el dueño del celular, `[COMERCIO]` un negocio, `*XXXX` los últimos dígitos de una cuenta o tarjeta, `[LLAVE]` una llave Bre-B y `[TELÉFONOS]` las líneas de atención del banco. Las cifras, fechas y horas sí son las reales.
- **Verificado** = lo leí o lo probé en el código. Citas del servidor: `develop` 7aff502.
- **Regla** = lo que este contrato fija para B26-2 en adelante.
- Nada de esto está programado. Los casos del §10 son criterios de aceptación para las tarjetas que lo construyen.

Este documento fija, antes de programar:
- de quién se escucha un aviso y de quién no;
- qué texto trae cada tipo de aviso y qué se saca de él;
- qué avisos se ignoran;
- qué hace Rinde con un aviso que entendió y con uno que no.

## 1. Qué se escucha

### 1.1 Por dónde avisa cada app (visto)

| App | Por dónde avisa | Remitente | Paquete en Android |
|---|---|---|---|
| Bancolombia | SMS | **85540** y **85784** (dos números distintos) | `co.com.bancolombia.personas.superapp` (Mi Bancolombia) |
| DaviPlata | SMS | **85888** | `com.davivienda.daviplataapp` |
| Nu | Notificación de su app | La app | `com.nu.production` (Nu Colombia) |
| Nequi | Notificación de su app **y** correo | La app · `notificaciones@nequi.com.co` | `com.nequi.MobileApp` |
| Mercado Pago | Sin ejemplos | — | `com.mercadopago.wallet` |

Los paquetes se comprobaron en Google Play el 17-dic-2026. Los SMS llegan a Android como notificación de la app de mensajes: `com.google.android.apps.messaging` (Mensajes de Google) o `com.samsung.android.messaging` (Samsung). Este último viene instalado en los Samsung y no aparece en Google Play.

### 1.2 Remitentes permitidos (regla)

**Solo se lee un aviso si viene de un remitente de esta lista.** Todo lo demás se descarta en el celular sin guardarlo:

| Fuente | Se acepta si… |
|---|---|
| Notificación de una app de banco | El paquete es uno de los de la tabla 1.1 |
| SMS | La app es una app de mensajes **y** el remitente es 85540, 85784 o 85888 |
| Correo | **No se lee en la 1.0** (decisión D3) |

Por qué: el 17-dic llegó un SMS que imita a DaviPlata desde un **celular normal**, con un enlace acortado (§4, I01). Sin esta lista, Rinde habría anotado $168.000 que no existen. Un texto que «parece» de un banco no basta: tiene que venir del remitente del banco.

## 2. Cómo se lee la cifra

**Regla:** se usa la función que ya existe en el servidor, `parseAmountText` (`backend/src/validators/pending-payments.validator.js:46`). La app de Flutter la copia tal cual o manda el texto de la cifra al servidor.

Cómo decide (verificado): toma solo números, puntos y comas. Si el **último** separador va seguido de 1 o 2 cifras, es el decimal; si va seguido de 3, es de miles.

Por qué hace falta: cada banco escribe distinto, y **Bancolombia usa dos estilos** según el aviso.

| Cifra en el aviso | App | Resultado |
|---|---|---|
| `2.500,00` | Nu | 2.500 |
| `90.000,00` | Nu | 90.000 |
| `38,00` | Nu | 38 |
| `$41.565,60` | Nu | 41.565,60 |
| `40.000` | Nequi (correo) | 40.000 |
| `120000` | Nequi (app) | 120.000 |
| `$26.390,00` | Bancolombia (compra) | 26.390 |
| `$30.000,00` | Bancolombia (compra) | 30.000 |
| `$8,000.00` | Bancolombia (transferencia) | 8.000 |
| `$20,000.00` | Bancolombia (transferencia) | 20.000 |
| `$4,500.00` | Bancolombia (transferencia) | 4.500 |
| `$26,000.00` | Bancolombia (transferencia) | 26.000 |
| `$1,100,000` | DaviPlata | 1.100.000 |
| `$610,727` | DaviPlata | 610.727 |
| `$900` | DaviPlata | 900 |
| `$168.000` | SMS falso (I01) | 168.000, pero se descarta antes por el remitente |

**Probado el 17-dic-2026:** las 16 cifras dan el resultado de la tabla con la función actual.

Límite conocido: una cifra como `1.500` se lee como mil quinientos. En pesos colombianos es lo correcto, porque casi nunca hay centavos con tres cifras.

## 3. Reglas por aviso

Cada regla dice: el texto (con `<cifra>`, `<comercio>`, `<persona>`, `<fecha>` y `<hora>` donde cambia), qué tipo de movimiento es y qué se saca. Las mayúsculas no importan («Transferiste» y «transferiste» son iguales).

### 3.1 Bancolombia (SMS 85540 y 85784)

| Regla | Texto (visto) | Tipo | Qué se saca |
|---|---|---|---|
| **R-BC1 · Compra con débito** | `Bancolombia: Compraste $<cifra> en <comercio> con tu T.Deb *XXXX, el <dd/mm/aaaa> a las <hh:mm>. Si tienes dudas, encuentranos aqui: [TELÉFONOS]. Estamos cerca.` | **Gasto** | Cifra, comercio, fecha y hora |
| **R-BC2 · Transferencia enviada a una llave** | `Bancolombia: [TITULAR], transferiste $<cifra> a la llave [LLAVE] desde tu cuenta *XXXX a <persona> el <dd/mm/aa> a las <hh:mm>. Con Bre-b es de una y gratis. Dudas al [TELÉFONOS].` | **Gasto** (envío) | Cifra, fecha y hora. La persona solo se muestra en el celular |
| **R-BC3 · Transferencia enviada a una cuenta** | `Bancolombia: Transferiste $<cifra> desde tu cuenta *XXXX a la cuenta *XXXX el <dd/mm/aa> a las <hh:mm>. ¿Dudas? Llamanos al [TELÉFONOS]. Estamos cerca.` | **Gasto** (envío), **o paso entre tus cuentas** | Cifra, fecha y hora. No dice a quién: se pregunta (§6) |
| **R-BC4 · Transferencia recibida** | `Bancolombia: Recibiste una transferencia por $<cifra> de <persona> en tu cuenta **XXXX, el <dd/mm/aa> a las <hh:mm>. Si tienes dudas, hablemos: [TELÉFONOS]` | **Ingreso** | Cifra, fecha y hora |

Visto: R-BC1 con 2 ejemplos ($26.390,00 y $30.000,00), R-BC2 con 1 ($8,000.00), R-BC3 con 1 ($20,000.00) y R-BC4 con 2 ($4,500.00 y $26,000.00). Los de 85540 se vieron en un **Android**.

Ojo: las compras traen la fecha con año de 4 cifras (`18/11/2026`) y las transferencias con 2 (`02/12/26`). El comercio puede venir cortado por el banco (`EL ARBOL GRAZZIA RES`): se usa tal cual.

### 3.2 DaviPlata (SMS 85888)

| Regla | Texto (visto) | Tipo | Qué se saca |
|---|---|---|---|
| **R-DP1 · Retiro** | `DaviPlata: acabas de Sacar $<cifra> de tu DaviPlata. Para saber mas, consulta tus movimientos en la app.` | **Se ignora** (decisión D1) | Nada |
| **R-DP2 · Plata recibida** | `Recibiste $<cifra>. Para saber mas, consulta tus movimientos.` | **Ingreso** | Cifra. La fecha es la del SMS |

Visto: R-DP1 con 4 ejemplos ($1,100,000, $300,000, $610,000 y $600,000) y R-DP2 con 3 ($99,190, $900 y $610,727).

Ojo: R-DP2 **no dice «DaviPlata»**. Lo único que prueba que es de DaviPlata es el remitente 85888 (§1.2). Tampoco dice de quién viene.

### 3.3 Nu (notificación de su app)

| Regla | Texto (visto) | Tipo | Qué se saca |
|---|---|---|---|
| **R-NU1 · Plata recibida** | Título: `Recibiste <cifra> en tu cuenta` · Texto: `Te llegó dinero de <persona> con tu llave.` | **Ingreso** | Cifra (sin `$`). La fecha es la del aviso |
| **R-NU2 · Pago con la cuenta** | Título: `Nu` · Texto: `Pago aprobado por $<cifra> Pagaste en <comercio> con tu cuenta de ahorros. Si tienes dudas contáctanos via chat.` | **Gasto** | Cifra y comercio |

Visto: R-NU1 con 3 ejemplos (2.500,00, 90.000,00 y 38,00) y R-NU2 con 1 ($41.565,60).

Ojo: en R-NU1 la cifra va en el **título** y sin `$`; en R-NU2 va en el **texto** y con `$`. Android entrega título y texto por separado: la regla mira los dos.

### 3.4 Nequi (notificación de su app)

| Regla | Texto (visto) | Tipo | Qué se saca |
|---|---|---|---|
| **R-NQ1 · Plata recibida** | Título: `Envío` · Texto: `<persona> te envió <cifra>, ¡lo mejor!` | **Ingreso** | Cifra (sin `$` ni separadores) |

Visto: 1 ejemplo (120000), en un iPhone. El ícono es una «N» con un punto rosado; falta confirmar con quien lo mandó que es Nequi.

Ojo: el título dice **«Envío»**, pero el texto dice que **te** enviaron: es plata que llegó. **La regla se decide por el texto, nunca por el título.**

Visto también, pero **fuera de la 1.0** (decisión D3): el correo de `notificaciones@nequi.com.co` con asunto `¡Recibiste plata por Bre-B!` y texto `¡Hola, [TITULAR]! Recibiste <cifra> de <persona> el <día> de <mes> de <año> a las <hora>, desde el banco <banco>.` En el ejemplo, quien envía y quien recibe son la **misma persona**: un paso de su Nu a su Nequi (§6).

### 3.5 Mercado Pago

Sin ejemplos. No se escribe ninguna regla hasta tener avisos reales (§9).

## 4. Avisos que se ignoran

**Regla general:** si un aviso no cumple el §1.2 o no coincide con ninguna regla del §3, **no se anota nada**. Rinde nunca adivina.

| Id | Aviso (visto) | Por qué se ignora |
|---|---|---|
| **I01 · SMS falso** | Desde un **celular normal**: `Su Daviplata fue cargado con $168.000 por transfiya tiene 1 hora para aceptarlos ingresando aqui: [ENLACE ACORTADO]` | Muy probablemente una estafa: no viene del 85888 y pide abrir un enlace. Lo frena el §1.2 |
| **I02 · Publicidad de Nu** | `Recibe dinero al instante — Registra tus llaves ahora…` · `¿Ya activaste tu tarjeta virtual? Hazlo y úsala…` · `¡[TITULAR] tu Cuenta está li[sta]… Haz tu primer depósito…` | No es un movimiento. Viene de una app permitida, pero no coincide con ninguna regla |
| **I03 · Publicidad con cifra** | `Aprovecha hasta $25.000 de ahorro con cupón…` | Tiene una cifra pero es publicidad. Llegó por SMS y el remitente no se ve en el pantallazo: si no es uno permitido lo frena el §1.2, y si lo fuera no coincide con ninguna regla |
| **I04 · Operador** | SMS 890103: `Tu paquete Claro Prepago vence hoy. Recarga aqui…` | No es un banco |
| **I05 · Retiros de DaviPlata** | R-DP1 | Decisión D1: la plata sigue siendo de la persona |
| **I06 · Otras apps** | Instagram, WhatsApp, Snapchat, Facebook, BeReal, Pinterest, Epic Games, SHEIN, cámaras, Tiempo en pantalla | No son bancos: ni siquiera se leen |
| **I07 · Códigos y saldos** | No se vieron todavía | Regla: un aviso con un código de verificación o que solo informa el saldo nunca se anota y nunca se guarda |

## 5. Qué hace Rinde con un aviso que entendió

**Regla (decisión D2):** en la 1.0, **todo aviso entendido va a «por confirmar»**; nada se anota solo. La persona ve, por ejemplo, «¿Anoto $30.000 en [COMERCIO]?» y lo confirma con un toque.

Por qué: hay estafas que imitan a los bancos, textos que confunden (el «Envío» de Nequi), pasos entre las propias cuentas y avisos repetidos. Confirmar con un toque sigue siendo mucho más fácil que escribir el gasto.

Qué existe hoy (verificado):
- Los pagos por confirmar ya existen para el atajo del iPhone: `POST /api/v1/shortcuts/payments` (`backend/src/validators/pending-payments.validator.js:80`). Recibe comercio, cifra, fecha y tarjeta.
- **Solo maneja gastos:** al confirmar se anota con tipo `gasto` (`backend/src/services/pending-payments.service.js:232`). Para los **ingresos** de este contrato (R-BC4, R-DP2, R-NU1, R-NQ1) hay que ampliarlo. Eso es de B26-3 o B26-4.

## 6. Pasos entre las propias cuentas y avisos repetidos

**Pasos entre las propias cuentas.** No cambian la plata de la persona, pero el banco los avisa igual que un pago o un cobro.

| Caso | Cómo se nota | Regla |
|---|---|---|
| El aviso nombra a la persona que envía o recibe y es el **mismo nombre** que el de la cuenta de Rinde | Visto en el correo de Nequi | Sale en «por confirmar» marcado «parece un paso entre tus cuentas», con la opción **no anotar** preseleccionada |
| El aviso **no dice a quién** (R-BC3, R-DP2) | No se puede saber | Sale en «por confirmar» con la pregunta «¿Fue a otra persona o a tu otra cuenta?» |

Los nombres se comparan sin tildes ni mayúsculas y **solo en el celular** (§8).

**Avisos repetidos.** Un mismo movimiento puede avisarse dos veces: la app y el correo (Nequi), o el que envía y el que recibe cuando la persona tiene las dos cuentas.

Reglas:
- Si llega **el mismo texto, de la misma fuente, en menos de 2 minutos**, cuenta como uno solo. Android a veces vuelve a publicar la misma notificación.
- Si llega un aviso con **la misma cifra y del tipo contrario** (uno enviado y otro recibido) en menos de 10 minutos, se juntan en un solo «por confirmar» como posible paso entre cuentas.

## 7. Retiros

**Regla (decisión D1):** los retiros **se ignoran**. Sacar $600.000 de DaviPlata no cambia la plata que tiene la persona: solo pasa de la cuenta al bolsillo. Si se anotara como gasto, el número libre bajaría de golpe, y lo que se pague después en efectivo se restaría dos veces.

Lo que se pague en efectivo se anota como siempre: a mano, por voz o por WhatsApp.

## 8. Privacidad

- El aviso se lee **en el celular**. Lo que no cumple el §1.2 se descarta en el momento, sin guardarlo ni escribirlo en ningún registro.
- Al servidor solo va lo necesario para el «por confirmar»: tipo, cifra, comercio (solo en gastos), fecha y hora, la app y una huella del texto para detectar repetidos. **Nunca** va el texto completo.
- Los nombres de personas, las llaves y los números de cuenta o tarjeta **no se guardan**. El nombre de quien envía o recibe se puede mostrar en el celular mientras la persona confirma, y luego se descarta.
- Los avisos de este documento se recibieron por WhatsApp con datos visibles. Aquí van anonimizados; los pantallazos originales no se suben al repositorio ni a Drive.
- El permiso de Android para leer avisos y la política de Google Play son de B26-6.

## 9. Qué falta para cerrar B26-1

El criterio de la tarjeta es **al menos 3 ejemplos reales por app**, cada uno con su regla.

| App | Ejemplos | ¿Cumple? | Qué falta |
|---|---|---|---|
| Bancolombia | 6 | ✅ | Opcional: un retiro |
| DaviPlata | 7 | ✅ | Opcional: una compra y un envío |
| Nu | 4 (más 3 de publicidad) | ✅ | Opcional: un envío y un aviso visto en Android |
| Nequi | 1 de la app (más 1 por correo) | ❌ | Al menos 2 avisos más de la app: una compra y un envío |
| Mercado Pago | 0 | ❌ | 3 avisos. Si no llegan antes del 21-dic, decide David (D4) |

También falta confirmar en un **Android** al menos un aviso de Nu y uno de Nequi. Los vistos en Android hasta ahora son solo de Bancolombia.

## 10. Casos de prueba

Cada fila es un aviso real (anonimizado) y lo que Rinde debe hacer con él. B26-2 y B26-3 los convierten en pruebas automáticas.

| # | Fuente | Aviso | Resultado esperado |
|---|---|---|---|
| C01 | SMS 85540 | R-BC1, `$26.390,00`, 18/11/2026 18:39 | Por confirmar: gasto de 26.390 en [COMERCIO] |
| C02 | SMS 85784 | R-BC1, `$30.000,00`, 15/12/2026 20:24 | Por confirmar: gasto de 30.000 en [COMERCIO] |
| C03 | SMS 85540 | R-BC2, `$8,000.00`, 02/12/26 17:53 | Por confirmar: envío de 8.000 |
| C04 | SMS 85540 | R-BC3, `$20,000.00`, 10/12/26 20:41 | Por confirmar: envío de 20.000, preguntando si fue a otra cuenta propia |
| C05 | SMS 85784 | R-BC4, `$4,500.00`, 15/12/26 20:07 | Por confirmar: ingreso de 4.500 |
| C06 | SMS 85784 | R-BC4, `$26,000.00`, 15/12/26 19:49 | Por confirmar: ingreso de 26.000 |
| C07 | SMS 85888 | R-DP1, `$1,100,000` | Nada (retiro) |
| C08 | SMS 85888 | R-DP2, `$610,727` | Por confirmar: ingreso de 610.727 |
| C09 | SMS 85888 | R-DP2, `$900` | Por confirmar: ingreso de 900 |
| C10 | App Nu | R-NU1, `2.500,00` | Por confirmar: ingreso de 2.500 |
| C11 | App Nu | R-NU1, `38,00` | Por confirmar: ingreso de 38 (no 3.800) |
| C12 | App Nu | R-NU2, `$41.565,60` | Por confirmar: gasto de 41.565,60 en [COMERCIO] |
| C13 | App Nequi | R-NQ1, título «Envío», `120000` | Por confirmar: **ingreso** de 120.000 |
| C14 | SMS de un celular | I01, `$168.000` | Nada (remitente no permitido) |
| C15 | App Nu | I02, «¿Ya activaste tu tarjeta virtual?…» | Nada (no coincide con ninguna regla) |
| C16 | SMS 890103 | I04, paquete de Claro | Nada (remitente no permitido) |
| C17 | Correo de Nequi | Recibiste 40.000 de [TITULAR] | Nada en la 1.0 (D3) |
| C18 | SMS 85784 | El mismo texto de C05 dos veces en 1 minuto | Un solo «por confirmar» |
| C19 | SMS 85540 | Un texto de Bancolombia que no coincide con ninguna regla | Nada, y se cuenta como aviso no entendido para revisar las reglas |

## 11. Decisiones

### Tomadas por David el 17-dic-2026

| Id | Decisión |
|---|---|
| D0 | En la beta entran las cinco apps: Nequi, Bancolombia, Nu, DaviPlata y Mercado Pago |
| D1 | Los retiros se ignoran (§7) |
| D2 | En la 1.0 todo aviso entendido va a «por confirmar»; nada se anota solo (§5) |
| D3 | El correo de Nequi queda fuera de la 1.0: solo se lee la notificación de su app (§1.2) |
| D5 | Solo se leen avisos de los remitentes permitidos (§1.2) |

D1, D2, D3 y D5 eran la recomendación de la propuesta de B26-1 que David aprobó el 17-dic-2026 («Sí, apruebo»).

### Pendientes

| Id | Pregunta | Recomendación |
|---|---|---|
| D4 | Si para el 21-dic nadie tiene avisos de Mercado Pago, ¿se deja para después de la beta o se cierra B26-1 con lo que haya? | Dejar Mercado Pago apagado en la beta hasta tener 3 avisos reales: sin ejemplos no hay regla, y una regla inventada anotaría mal |
