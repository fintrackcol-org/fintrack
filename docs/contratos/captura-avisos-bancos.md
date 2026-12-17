# Contrato · Lectura de avisos de bancos en Android (B26-1) — V1.1

| | |
|---|---|
| **Tarjeta** | B26-1 · Reunir notificaciones reales de bancos y escribir el contrato de reglas |
| **Dueño** | David (servidor y captura automática). Solo David aprueba contratos (decisión del 12-dic-2026) |
| **Versión** | **V1.1**, 17-dic-2026. Hecha con 40 avisos reales que mandó el equipo ese día (34 movimientos y 6 de publicidad o estafa) y 3 reglas tomadas de textos publicados en internet. La V1 tenía 25 avisos (fintrack#295) |
| **Estado** | V1 aprobada y validada por David el 17-dic-2026. Los 8 cambios de la V1.1 los aprobó David el mismo día («Sí, apruebo»). Cuatro de las cinco apps cumplen el criterio de la tarjeta; Mercado Pago queda apagado en la beta (D4) |
| **Tareas que dependen** | B26-2 a B26-7 (David). Lo que toque la app (`rinde/lib`) lo revisa Nicolás |

Cómo leer este documento:
- **Visto** = está en un pantallazo real. Todos los ejemplos van **sin datos personales**: `[PERSONA]` es el nombre de alguien, `[TITULAR]` el dueño del celular, `[COMERCIO]` un negocio, `*XXXX` los últimos dígitos de una cuenta o tarjeta, `[LLAVE]` una llave Bre-B y `[TELÉFONOS]` las líneas de atención del banco. Las cifras, fechas y horas sí son las reales.
- **De internet** = el texto está publicado por otra persona y el equipo no ha visto el aviso. Vale para escribir la regla, pero hay que confirmarlo en un celular propio antes de la beta (§9).
- **Verificado** = lo leí o lo probé en el código. Citas del servidor: `develop` 5781943.
- **Regla** = lo que este contrato fija para B26-2 en adelante.
- Nada de esto está programado. Los casos del §10 son criterios de aceptación para las tarjetas que lo construyen.

Este documento fija, antes de programar:
- de quién se escucha un aviso y de quién no;
- qué texto trae cada tipo de aviso y qué se saca de él;
- qué avisos se ignoran;
- qué hace Rinde con un aviso que entendió y con uno que no.

## Qué cambió en la V1.1 (17-dic-2026)

1. **Números oficiales de Nequi** en la lista de permitidos: 85954, 890270, 890706 y 890806 (§1.2). En la V1 no estaban, y Rinde habría ignorado todas las compras de Nequi.
2. **Siete reglas nuevas:** R-NQ2 a R-NQ4, R-DP3 a R-DP5 y R-BC5 (§3).
3. **La cifra puede venir con `$` o sin él** en la misma app (§3).
4. **Un SMS con enlace se descarta** aunque venga de un número permitido (§1.2).
5. **El mismo movimiento por SMS y por la app se muestra una sola vez** (§6).
6. **Corrección:** la V1 trataba como uno solo dos textos iguales en menos de 2 minutos. Los SMS de Nequi no traen hora ni referencia, así que dos compras iguales de verdad se habrían contado como una. Ahora se compara la identidad del aviso, no su texto (§6).
7. Se separa lo **visto** por el equipo de lo que viene **de internet**.
8. **D4 tomada:** Mercado Pago queda apagado en la beta (§11).

## 1. Qué se escucha

### 1.1 Por dónde avisa cada app (visto)

| App | Por dónde avisa | Remitente | Paquete en Android |
|---|---|---|---|
| Bancolombia | SMS | **85540** y **85784** (dos números distintos) | `co.com.bancolombia.personas.superapp` (Mi Bancolombia) |
| DaviPlata | SMS **y** notificación de su app | **85888** · La app | `com.davivienda.daviplataapp` |
| Nu | Notificación de su app | La app | `com.nu.production` (Nu Colombia) |
| Nequi | Notificación de su app, SMS **y** correo | La app · **890806** (visto); oficiales también 85954, 890270 y 890706 · `notificaciones@nequi.com.co` | `com.nequi.MobileApp` |
| Mercado Pago | Sin ejemplos de Colombia | — | `com.mercadopago.wallet` (apagado en la beta, D4) |

Los paquetes se comprobaron en Google Play el 17-dic-2026. Los SMS llegan a Android como notificación de la app de mensajes: `com.google.android.apps.messaging` (Mensajes de Google) o `com.samsung.android.messaging` (Samsung). Este último viene instalado en los Samsung y no aparece en Google Play.

Los cuatro números de Nequi salen de su [centro de ayuda](https://ayuda.nequi.com.co/hc/es/articles/34035324161037), consultado el 17-dic-2026. Notas de prensa más viejas solo nombran el 85954.

### 1.2 Remitentes permitidos (regla)

**Solo se lee un aviso si viene de un remitente de esta lista.** Todo lo demás se descarta en el celular sin guardarlo:

| Fuente | Se acepta si… |
|---|---|
| Notificación de una app de banco | El paquete es uno de los de la tabla 1.1, menos Mercado Pago (apagado, D4) |
| SMS | La app es una app de mensajes, el remitente es 85540, 85784, 85888, 85954, 890270, 890706 o 890806 **y** el texto no trae un enlace |
| Correo | **No se lee en la 1.0** (decisión D3) |

Por qué: el equipo compartió el 17-dic un SMS que imita a DaviPlata y llegó desde un **celular normal**, con un enlace acortado (§4, I01). Sin esta lista, Rinde habría anotado $168.000 que no existen. Un texto que «parece» de un banco no basta: tiene que venir del remitente del banco.

**Enlace** quiere decir que el texto contiene `http://` o `https://`. No se usa una regla más amplia (como «algo.com/») porque hay comercios que se llaman así, por ejemplo `APPLE.COM/BILL`, y se perdería una compra real. Ninguno de los avisos de bancos vistos trae un enlace; el SMS falso I01 sí lo trae.

## 2. Cómo se lee la cifra

**Regla:** se usa la función que ya existe en el servidor, `parseAmountText` (`backend/src/validators/pending-payments.validator.js:46`). La app de Flutter la copia tal cual o manda el texto de la cifra al servidor.

Cómo decide (verificado): toma solo números, puntos y comas. Si el **último** separador va seguido de 1 o 2 cifras, es el decimal; si va seguido de 3, es de miles.

Por qué hace falta: cada banco escribe distinto, **Bancolombia usa dos estilos** según el aviso, y DaviPlata escribe distinto por SMS (`64,300`) y por su app (`$87.000`).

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
| `7,000.` (con el punto final de la frase) | DaviPlata (SMS) | 7.000 |
| `1,087,000.` | DaviPlata (SMS) | 1.087.000 |
| `$87.000` | DaviPlata (app) | 87.000 |
| `36.620,00` | Nequi (SMS) | 36.620 |
| `$5.000.` | Nequi (app, de internet) | 5.000 |
| `$168.000` | SMS falso (I01) | 168.000, pero se descarta antes por el remitente |

**Probado el 17-dic-2026:** 38 cifras de los pantallazos y de internet, incluidas todas las de la tabla, dan el resultado esperado con la función actual.

Límite conocido: una cifra como `1.500` se lee como mil quinientos. En pesos colombianos es lo correcto, porque casi nunca hay centavos con tres cifras.

## 3. Reglas por aviso

Cada regla dice: el texto (con `<cifra>`, `<comercio>`, `<persona>`, `<fecha>` y `<hora>` donde cambia), qué tipo de movimiento es y qué se saca. Las mayúsculas no importan («Transferiste» y «transferiste» son iguales), los espacios repetidos cuentan como uno y el `$` antes de la cifra es **opcional** en todas las reglas.

### 3.1 Bancolombia (SMS 85540 y 85784)

| Regla | Texto (visto) | Tipo | Qué se saca |
|---|---|---|---|
| **R-BC1 · Compra con débito** | `Bancolombia: Compraste $<cifra> en <comercio> con tu T.Deb *XXXX, el <dd/mm/aaaa> a las <hh:mm>. Si tienes dudas, encuentranos aqui: [TELÉFONOS]. Estamos cerca.` | **Gasto** | Cifra, comercio, fecha y hora |
| **R-BC2 · Transferencia enviada a una llave** | `Bancolombia: [TITULAR], transferiste $<cifra> a la llave [LLAVE] desde tu cuenta *XXXX a <persona> el <dd/mm/aa> a las <hh:mm>. Con Bre-b es de una y gratis. Dudas al [TELÉFONOS].` | **Gasto** (envío) | Cifra, fecha y hora. La persona solo se muestra en el celular |
| **R-BC3 · Transferencia enviada a una cuenta** | `Bancolombia: Transferiste $<cifra> desde tu cuenta *XXXX a la cuenta *XXXX el <dd/mm/aa> a las <hh:mm>. ¿Dudas? Llamanos al [TELÉFONOS]. Estamos cerca.` | **Gasto** (envío), **o paso entre tus cuentas** | Cifra, fecha y hora. No dice a quién: se pregunta (§6) |
| **R-BC4 · Transferencia recibida** | `Bancolombia: Recibiste una transferencia por $<cifra> de <persona> en tu cuenta **XXXX, el <dd/mm/aa> a las <hh:mm>. Si tienes dudas, hablemos: [TELÉFONOS]…` (el final no se vio: los dos ejemplos vienen cortados, así que la regla no lo exige) | **Ingreso** | Cifra, fecha y hora |
| **R-BC5 · Transferencia recibida por llave** (de internet) | `Bancolombia: [TITULAR], recibiste una transferencia de <persona> por $<cifra> en tu cuenta *XXXX conectada a la llave [LLAVE] el <dd/mm/aa> a las <hh:mm>. Con llaves es de una y gratis. Dudas al [TELÉFONOS].` | **Ingreso** | Cifra, fecha y hora |

Visto: R-BC1 con 2 ejemplos ($26.390,00 y $30.000,00), R-BC2 con 1 ($8,000.00), R-BC3 con 1 ($20,000.00) y R-BC4 con 2 ($4,500.00 y $26,000.00). Los de 85540 se vieron en un **Android**. R-BC5 viene de internet (§9): es otra forma del mismo aviso, con la persona antes de la cifra.

Ojo: las compras traen la fecha con año de 4 cifras (`18/11/2026`) y las transferencias con 2 (`02/12/26`). El comercio puede venir cortado por el banco (`EL ARBOL GRAZZIA RES`): se usa tal cual.

### 3.2 DaviPlata (SMS 85888 y notificación de su app)

| Regla | Texto (visto) | Tipo | Qué se saca |
|---|---|---|---|
| **R-DP1 · Retiro** | `DaviPlata: acabas de Sacar $<cifra> de tu DaviPlata. Para saber mas, consulta tus movimientos en la app.` | **Se ignora** (decisión D1) | Nada |
| **R-DP2 · Plata recibida** | `Recibiste $<cifra>. Para saber mas, consulta tus movimientos.` | **Ingreso** | Cifra. La fecha es la del SMS |
| **R-DP3 · Pago** (SMS) | `DaviPlata: Pago exitoso por <cifra>. Para saber mas consulta tus movimientos en la app DaviPlata.` | **Gasto** | Cifra. No dice en qué: se pregunta (§5) |
| **R-DP4 · Pago con QR** (SMS) | `DaviPlata: pagaste <cifra>. usando un QR. Consulta tus movimientos para saber mas. Compra en la Tienda Virtual de la App y aprovecha los beneficios.` | **Gasto** | Cifra. No dice en qué: se pregunta (§5) |
| **R-DP5 · Envío** (app) | Título: `DaviPlata` · Texto: `Transaccion exitosa: Pasaste $<cifra> a <persona> usando Llaves. Conoce mas desde los movimientos de tu DaviPlata.` | **Gasto** (envío) | Cifra. La persona solo se muestra en el celular |

Visto: R-DP1 con 5 ejemplos ($1,100,000, $300,000, $610,000, $600,000 y 1,000,000), R-DP2 con 6 ($99,190, $900, $610,727, 7,000, 90,000 y 1,087,000), R-DP3 con 1 (64,300), R-DP4 con 1 (5,000) y R-DP5 con 1 ($87.000).

Ojo: R-DP2 **no dice «DaviPlata»**. Lo único que prueba que es de DaviPlata es el remitente 85888 (§1.2). Tampoco dice de quién viene.

Ojo: el mismo SMS llega con `$` en un celular y sin `$` en otro. También se vio, cortado, un SMS de pago de un convenio («Acabas de realizar un pago de…»): no tiene regla hasta verlo completo (§9).

### 3.3 Nu (notificación de su app)

| Regla | Texto (visto) | Tipo | Qué se saca |
|---|---|---|---|
| **R-NU1 · Plata recibida** | Título: `Recibiste <cifra> en tu cuenta` · Texto: `Te llegó dinero de <persona> con tu llave.` | **Ingreso** | Cifra (sin `$`). La fecha es la del aviso |
| **R-NU2 · Pago con la cuenta** | Título: `Nu` · Texto: `Pago aprobado por $<cifra> Pagaste en <comercio> con tu cuenta de ahorros. Si tienes dudas contáctanos via chat.` | **Gasto** | Cifra y comercio |

Visto: R-NU1 con 3 ejemplos (2.500,00, 90.000,00 y 38,00) y R-NU2 con 1 ($41.565,60).

Ojo: en R-NU1 la cifra va en el **título** y sin `$`; en R-NU2 va en el **texto** y con `$`. Android entrega título y texto por separado: la regla mira los dos.

### 3.4 Nequi (notificación de su app y SMS)

| Regla | Texto (visto) | Tipo | Qué se saca |
|---|---|---|---|
| **R-NQ1 · Plata recibida** | Título: `Envío` · Texto: `<persona> te envió <cifra>, ¡lo mejor!` | **Ingreso** | Cifra (sin `$` ni separadores) |
| **R-NQ2 · Compra** (SMS 890806) | `NEQUI: Pagaste <cifra> en <comercio>` | **Gasto** | Cifra y comercio. La fecha es la del SMS |
| **R-NQ3 · Plata recibida por Bre-B** (app, de internet) | Título: `Te enviaron plata por Bre-B` · Texto: `Te enviaron $<cifra>. Entra a tu app y revisa tu saldo.` | **Ingreso** | Cifra. No dice de quién |
| **R-NQ4 · Envío** (app, de internet) | Título: `Envío de plata exitoso` · Texto: `Te contamos que el envío de plata por $<cifra> fue exitoso. Puedes revisar en tus movimientos el detalle del envío.` | **Gasto** (envío) | Cifra. No dice a quién: se pregunta (§6) |

Visto: R-NQ1 con 1 ejemplo (120000), en un iPhone, y R-NQ2 con 8 (36.620,00, 19.541,00, 22.010,00, 15.645,00, 75.141,00, 10.000,00, 17.000,00 y 11.500,00), también en un iPhone. Un proyecto de GitHub publica el mismo texto de R-NQ1 tomado de un Android (§9).

Ojo: el título dice **«Envío»**, pero el texto dice que **te** enviaron: es plata que llegó. Y R-NQ4, que sí es un gasto, se titula `Envío de plata exitoso`. **La regla se decide por el texto, nunca por el título.**

Visto también, pero **fuera de la 1.0** (decisión D3): el correo de `notificaciones@nequi.com.co` con asunto `¡Recibiste plata por Bre-B!` y texto `¡Hola, [TITULAR]! Recibiste <cifra> de <persona> el <día> de <mes> de <año> a las <hora>, desde el banco <banco>.` En el ejemplo, quien envía y quien recibe son la **misma persona**: un paso de su Nu a su Nequi (§6).

### 3.5 Mercado Pago

Apagado en la beta (D4). No se encontró ningún aviso de Colombia, ni en el equipo ni en internet. Sí hay textos publicados de Argentina y México (por ejemplo, título `Recibiste $ 200.00`), pero no se usan: el formato de la cifra cambia según el país y una regla copiada podría anotar mal. Se escribe la regla cuando haya 3 avisos reales de Colombia.

## 4. Avisos que se ignoran

**Regla general:** si un aviso no cumple el §1.2 o no coincide con ninguna regla del §3, **no se anota nada**. Rinde nunca adivina.

| Id | Aviso (visto) | Por qué se ignora |
|---|---|---|
| **I01 · SMS falso** | Desde un **celular normal**: `Su Daviplata fue cargado con $168.000 por transfiya tiene 1 hora para aceptarlos ingresando aqui: [ENLACE ACORTADO]` | Muy probablemente una estafa: no viene del 85888 y pide abrir un enlace. Lo frena el §1.2 |
| **I02 · Publicidad de Nu** | `Recibe dinero al instante — Registra tus llaves ahora…` · `¿Ya activaste tu tarjeta virtual? Hazlo y úsala…` · `¡[TITULAR] tu Cuenta está li[sta]… Haz tu primer depósito…` | No es un movimiento. Viene de una app permitida, pero no coincide con ninguna regla |
| **I03 · Publicidad con cifra** | `Aprovecha hasta $25.000 de ahorro con cupon…` | Tiene una cifra pero es publicidad. Llegó por SMS y el remitente no se ve en el pantallazo: si no es uno permitido lo frena el §1.2, y si lo fuera no coincide con ninguna regla |
| **I04 · Operador** | SMS 890103: `Tu paquete Claro Prepago vence hoy. Recarga aqu un nuevo paquete…` (así, sin la «i») | No es un banco |
| **I05 · Retiros de DaviPlata** | R-DP1 | Decisión D1: la plata sigue siendo de la persona |
| **I06 · Otras apps** | Instagram, WhatsApp, Snapchat, Facebook, BeReal, Pinterest, Epic Games, SHEIN, cámaras, Tiempo en pantalla | No son bancos: ni siquiera se leen |
| **I07 · Códigos y saldos** | No se vieron todavía | Regla: un aviso con un código de verificación o que solo informa el saldo nunca se anota y nunca se guarda |
| **I08 · SMS falso de Bre-B** (de internet) | `[PERSONA], te enviaron $655.000 por medio de (Bre..B) Confírmalos dentro de 24 Hrs o serán retornados a su emisor.` | Estafa [publicada por Noticias RCN](https://www.noticiasrcn.com/colombia/mensajes-con-los-que-estan-estafando-por-bre-b-998712) el 5-mar-2026. Se parece a R-NQ3: lo frena el remitente, no el texto |
| **I09 · Registro de una llave** (de internet) | SMS 85540: `Bancolombia: [TITULAR] Genial. Ya registraste tu llave [LLAVE] y esta conectada a la cuenta *XXXX…` | Viene de un número permitido, pero no mueve plata y no coincide con ninguna regla |

## 5. Qué hace Rinde con un aviso que entendió

**Regla (decisión D2):** en la 1.0, **todo aviso entendido va a «por confirmar»**; nada se anota solo. La persona ve, por ejemplo, «¿Anoto $30.000 en [COMERCIO]?» y lo confirma con un toque.

Si el aviso **no dice en qué fue el gasto** (R-DP3 y R-DP4), la propuesta lo pregunta: «Pagaste $64.300. ¿En qué fue?».

Por qué: hay estafas que imitan a los bancos, textos que confunden (el «Envío» de Nequi), pasos entre las propias cuentas y avisos repetidos. Confirmar con un toque sigue siendo mucho más fácil que escribir el gasto.

Qué existe hoy (verificado):
- Los pagos por confirmar ya existen para el atajo del iPhone: `POST /api/v1/shortcuts/payments` (`backend/src/validators/pending-payments.validator.js:80`). Recibe comercio, cifra, fecha y tarjeta.
- **Solo maneja gastos:** al confirmar se anota con tipo `gasto` (`backend/src/services/pending-payments.service.js:232`). Para los **ingresos** de este contrato (R-BC4, R-BC5, R-DP2, R-NU1, R-NQ1, R-NQ3) hay que ampliarlo. Eso es de B26-3 o B26-4.

## 6. Pasos entre las propias cuentas y avisos repetidos

**Pasos entre las propias cuentas.** No cambian la plata de la persona, pero el banco los avisa igual que un pago o un cobro.

| Caso | Cómo se nota | Regla |
|---|---|---|
| El aviso nombra a la persona que envía o recibe y es el **mismo nombre** que el de la cuenta de Rinde | Visto en el correo de Nequi | Sale en «por confirmar» marcado «parece un paso entre tus cuentas», con la opción **no anotar** preseleccionada |
| Plata que **salió** y el aviso no dice a quién (R-BC3, R-NQ4) | No se puede saber | Sale en «por confirmar» con la pregunta «¿Fue a otra persona o a tu otra cuenta?» |
| Plata que **llegó** y el aviso no dice de quién (R-DP2, R-NQ3) | No se puede saber | Sale en «por confirmar» con la pregunta «¿Te la mandaron o la pasaste de otra cuenta tuya?» |

Los nombres se comparan sin tildes ni mayúsculas y **solo en el celular** (§8).

**Avisos repetidos.** Un mismo movimiento puede avisarse dos veces: Android vuelve a publicar la misma notificación, la app avisa por SMS y por su notificación (DaviPlata y Nequi usan los dos), o avisan el que envía y el que recibe cuando la persona tiene las dos cuentas.

Reglas:
- **Mismo aviso publicado otra vez:** cuenta como uno solo si tiene la misma app, el mismo identificador de notificación y la misma hora de origen. En los SMS se usan el remitente y la hora de cada mensaje. **Dos textos iguales con hora distinta son dos movimientos.** B26-2 comprueba en un celular real qué entrega Android, también cuando la app de mensajes junta varios SMS en una sola notificación.
- **Mismo movimiento por SMS y por la app:** si el mismo banco avisa la misma cifra y el mismo tipo por los **dos canales** en menos de 2 minutos, sale un solo «por confirmar», con los datos del aviso más completo. Nunca se juntan dos avisos del mismo canal. Todavía no se ha visto que pase.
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

## 9. De dónde sale cada aviso y qué falta

El criterio de la tarjeta es **al menos 3 ejemplos reales por app**, cada uno con su regla. Aquí solo cuentan los avisos **vistos** por el equipo.

| App | Vistos | ¿Cumple? | Qué sería bueno conseguir |
|---|---|---|---|
| Bancolombia | 6 | ✅ | Un retiro, un aviso de R-BC5 y uno de R-BC4 completo |
| DaviPlata | 14 | ✅ | El SMS de pago de un convenio, completo |
| Nu | 4 (más 3 de publicidad) | ✅ | Un envío |
| Nequi | 9 de la app y SMS (más 1 por correo) | ✅ | Un envío y uno recibido por Bre-B (R-NQ3 y R-NQ4) |
| Mercado Pago | 0 | Apagado en la beta (D4) | 3 avisos de Colombia |

**Antes de la beta** hay que ver en un Android del equipo:
- un aviso de Nu, uno de DaviPlata y uno de Nequi (hasta ahora solo se vio Bancolombia);
- las tres reglas de internet: R-BC5, R-NQ3 y R-NQ4. Salen de los casos de prueba de un [proyecto colombiano en GitHub](https://github.com/csaenzs/nitificacionespagos) para Android, que los marca como reales del 8-dic-2026. Solo se usó el texto de los avisos. El proyecto no tiene licencia: **no se copia su código**.

**Pistas de internet sin regla todavía.** Una búsqueda en código abierto del 17-dic-2026 encontró más avisos de Nequi. No se convierten en reglas en la V1.1 porque no estaban en la propuesta aprobada: quedan para una V1.2, después de verlos en un celular del equipo.

| Aviso | Qué sería | Fuente |
|---|---|---|
| Título `Recarga realizada` · `Recarga desde Bancolombia por $71.800,00` | Plata que entra a Nequi desde otra cuenta, casi siempre de la misma persona | [Proyecto ORDEVA](https://github.com/cristhianlujan45-blip/ORDEVA), marcado «foto del dueño» |
| `NEQUI: Reversamos 300,00 de tu compra en [COMERCIO] a tu Tarjeta` | Devolución de una compra | [Proyecto MailGasto-IA](https://github.com/edwarchris01/MailGasto-IA), marcado «observado» |
| `NEQUI: Pagaste 30.000,00 en [COMERCIO] con tu Tarjeta` | La misma compra de R-NQ2, pero con un final más. La regla no debe exigir que el comercio sea lo último | El mismo proyecto, sin marcar como observado |
| `Tu plata llegó con éxito, la plata ya está en el Nequi destino` | Envío **sin cifra**: no se puede anotar | [Proyecto codecpos](https://github.com/douglastabordasanchez-droid/codecpos) |

La misma búsqueda encontró una **app falsa** de Nequi en GitHub (paquete `com.ios.nequixofficialv2`) que publica notificaciones con el título `Nequi Colombia` y el texto `[PERSONA] te envió $XXXX, ¡lo mejor!`. Es otra razón para filtrar por el paquete exacto (§1.2) y no por el nombre de la app.

## 10. Casos de prueba

Cada fila dice qué debe hacer Rinde con un aviso. B26-2 y B26-3 los convierten en pruebas automáticas. **†** = caso armado para probar una regla; **‡** = texto de internet; los demás son avisos reales anonimizados.

| # | Fuente | Aviso | Resultado esperado |
|---|---|---|---|
| C01 | SMS 85540 | R-BC1, `$26.390,00`, 18/11/2026 18:39 | Por confirmar: gasto de 26.390 en [COMERCIO] |
| C02 | SMS 85784 | R-BC1, `$30.000,00`, 15/12/2026 20:24 | Por confirmar: gasto de 30.000 en [COMERCIO] |
| C03 | SMS 85540 | R-BC2, `$8,000.00`, 02/12/26 17:53 | Por confirmar: envío de 8.000 |
| C04 | SMS 85540 | R-BC3, `$20,000.00`, 10/12/26 20:41 | Por confirmar: envío de 20.000, preguntando si fue a otra cuenta propia |
| C05 | SMS 85784 | R-BC4, `$4,500.00`, 15/12/26 20:07 | Por confirmar: ingreso de 4.500 |
| C06 | SMS 85784 | R-BC4, `$26,000.00`, 15/12/26 19:49 | Por confirmar: ingreso de 26.000 |
| C07 | SMS 85888 | R-DP1, `$1,100,000` | Nada (retiro) |
| C08 | SMS 85888 | R-DP2, `$610,727` | Por confirmar: ingreso de 610.727, preguntando si vino de otra cuenta propia |
| C09 | SMS 85888 | R-DP2, `$900` | Por confirmar: ingreso de 900, preguntando si vino de otra cuenta propia |
| C10 | App Nu | R-NU1, `2.500,00` | Por confirmar: ingreso de 2.500 |
| C11 | App Nu | R-NU1, `38,00` | Por confirmar: ingreso de 38 (no 3.800) |
| C12 | App Nu | R-NU2, `$41.565,60` | Por confirmar: gasto de 41.565,60 en [COMERCIO] |
| C13 | App Nequi | R-NQ1, título «Envío», `120000` | Por confirmar: **ingreso** de 120.000 |
| C14 | SMS de un celular | I01, `$168.000` | Nada (remitente no permitido) |
| C15 | App Nu | I02, «¿Ya activaste tu tarjeta virtual?…» | Nada (no coincide con ninguna regla) |
| C16 | SMS 890103 | I04, paquete de Claro | Nada (remitente no permitido) |
| C17 | Correo de Nequi | Recibiste 40.000 de [TITULAR] | Nada en la 1.0 (D3) |
| C18 † | SMS 85784 | Android vuelve a publicar el aviso de C05, con la misma hora de origen | Un solo «por confirmar» |
| C19 † | SMS 85540 | Un texto de Bancolombia que no coincide con ninguna regla | Nada, y se cuenta como aviso no entendido para revisar las reglas |
| C20 | SMS 890806 | R-NQ2, `36.620,00` | Por confirmar: gasto de 36.620 en [COMERCIO] |
| C21 † | SMS 890806 | El mismo texto de R-NQ2, `11.500,00`, dos veces en 1 minuto con hora distinta | **Dos** «por confirmar» |
| C22 ‡ | App Nequi | R-NQ3, `$5.000` | Por confirmar: ingreso de 5.000, preguntando si vino de otra cuenta propia |
| C23 ‡ | App Nequi | R-NQ4, `$4.000` | Por confirmar: envío de 4.000, preguntando si fue a otra cuenta propia |
| C24 | SMS 85888 | R-DP3, `64,300` | Por confirmar: gasto de 64.300, preguntando en qué fue |
| C25 | SMS 85888 | R-DP4, `5,000.` | Por confirmar: gasto de 5.000, preguntando en qué fue |
| C26 | App DaviPlata | R-DP5, `$87.000` | Por confirmar: envío de 87.000 |
| C27 | SMS 85888 | R-DP2 sin `$` y con dos espacios, `1,087,000` | Por confirmar: ingreso de 1.087.000, preguntando si vino de otra cuenta propia |
| C28 ‡ | SMS 85540 | R-BC5, `$5,000.00` | Por confirmar: ingreso de 5.000 |
| C29 ‡ | SMS de un celular | I08, `$655.000` | Nada (remitente no permitido) |
| C30 † | SMS 890806 | El texto de C20 con un `https://…` al final | Nada (trae un enlace) |
| C31 † | SMS 890806 | R-NQ2 con el comercio `APPLE.COM/BILL` | Por confirmar: gasto en APPLE.COM/BILL (no es un enlace) |
| C32 † | SMS y app del mismo banco | Dos avisos con la misma cifra y el mismo tipo, uno por SMS y otro por la app, en 1 minuto. Hoy ninguna pareja de reglas lo produce: B26-3 arma el caso con la primera pareja real que se vea | Un solo «por confirmar», con los datos del aviso más completo |
| C33 ‡ | SMS 85540 | I09, registro de una llave | Nada (no coincide con ninguna regla) |

## 11. Decisiones

### Tomadas por David el 17-dic-2026

| Id | Decisión |
|---|---|
| D0 | En la beta entran las cinco apps: Nequi, Bancolombia, Nu, DaviPlata y Mercado Pago |
| D1 | Los retiros se ignoran (§7) |
| D2 | En la 1.0 todo aviso entendido va a «por confirmar»; nada se anota solo (§5) |
| D3 | El correo de Nequi queda fuera de la 1.0: se leen la notificación de su app y, desde la V1.1, sus SMS (§1.2) |
| D4 | Mercado Pago queda apagado en la beta hasta tener 3 avisos reales de Colombia (§3.5) |
| D5 | Solo se leen avisos de los remitentes permitidos (§1.2) |
| D6 | Los 8 cambios de la V1.1 |

D1, D2, D3 y D5 eran la recomendación de la propuesta de B26-1 que David aprobó el 17-dic-2026 («Sí, apruebo»). D4 la tomó ese día siguiendo la recomendación de la V1, y D6 al aprobar la propuesta de la V1.1. No quedan decisiones pendientes.
