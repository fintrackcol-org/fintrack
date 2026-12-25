# Bienvenida: preguntas y frases de Rin

Tarjetas **B02-5** (v0.6, cerrada) y **B02-12** (v0.7) · Dueño: Julián · Revisan: Nicolás (los textos van en
sus pantallas) y David (valores del contrato B04-1)

**Versión:** 0.7, para aprobar · **Fecha:** 25-dic-2026

Este documento trae las opciones, los valores y lo que dice Rin en la bienvenida como invitado, según el
diseño aprobado. Rin escucha: no califica, no regaña y no da cifras. Lo usan B02-2, B02-3 y B04-2 (pantallas)
y B02-4 (reacciones de Rin). Si falta un texto, se agrega aquí; no se inventa en la pantalla.

> **Fuentes.** Diseño aprobado de la bienvenida como invitado, páginas 1 a 8 (vistas P01A a P08B) · Contrato
> B04-1 V1.4 (`docs/contratos/bienvenida-sin-cuenta.md` §2.5: valores, orden y qué queda solo en el celular) ·
> «Sistema de Rin» §2 a §4 (voz y palabras que no usa) · `rinde/lib/features/rin/rin_motion.dart` para
> emociones y gestos · `rinde/docs/RIN_EN_MOBILE.md`.
> En este documento `rinde/` es el repositorio rinde-mobile.

**Cómo leer las tablas.** La columna «Fuente» dice de dónde sale cada frase: **Diseño** = copiada tal cual, no
se cambia sin David; **Nueva** = escrita en esta versión; **0.6** = viene de la versión anterior.

---

## 1. Reglas para usar las frases

1. **Al entrar** a una pregunta, Rin muestra la nota de la pantalla. **La reacción a cada opción es de B02-4:**
   al tocar una opción, la nota cambia por la de esa opción y Rin hace el gesto una sola vez. Hasta que B02-4
   esté lista, la nota de la pantalla se queda, como en el diseño.
2. **Si se pueden marcar varias** (ingresos), se muestra la frase de la última que se marcó. Al desmarcarla,
   vuelve la de la marcada antes; si no queda ninguna, no hay nota.
3. **Dejar algo pendiente no es responder.** «Prefiero no responder», «No estoy seguro», «Lo reviso después» y
   «Completar después» nunca guardan `0`, `ninguna` ni un valor inventado. Los enlaces que pasan de pantalla no
   llevan frase.
4. **«Sin gesto»** es `null` en el código. En Saldo y en Pagos Rin queda quieto (B02-4) y no se dibuja con el
   teclado abierto («Sistema de Rin» §4); la frase se ve al cerrarlo.
5. **El texto lo dice todo.** Con «reducir movimiento» Rin no se mueve y la frase cambia igual.
6. **Nada de esto va a la analítica:** ni la respuesta, ni la frase, ni la emoción.
7. **Máximo 70 caracteres por frase.** Es un límite provisional: falta verlo en un teléfono, a 320 de ancho y
   con letra 1,3.
8. **Ninguna frase dice qué concluyó Rinde ni anuncia el primer paso:** eso dejaría ver el diagnóstico interno.
   Rin confirma lo que oyó y presenta la pregunta que sigue.
9. **Rin solo repite lo que la persona eligió.** Si edita la respuesta, la frase cambia. Si no respondió o dijo
   «No estoy seguro», la frase no le atribuye nada.
10. **Rin no celebra** con «Llego con lo justo» ni con «A veces me falta», en ninguna pantalla que venga
    después: ni `feliz`, ni `emocionado`, ni el gesto `celebrar`.

---

## 2. Las dos primeras preguntas

**Orden.** Primero el objetivo, después «¿te alcanza?» y luego según el objetivo (contrato §2.5, DB11):

| Objetivo | Después de «¿te alcanza?» |
|---|---|
| Organizar mis cuotas o Llegar al próximo pago | Pagos → ingresos → saldo |
| Empezar a ahorrar o Entender mis gastos | Ingresos → saldo → pagos |

### 2.1 ¿Qué quieres resolver con tu plata hoy? (P01A)

Campo `improveFirst` · una sola opción · siempre visible · «¡Hola! Soy Rin.» · **Bajo el título:** «Elige por
dónde quieres empezar.»

| Id | Valor | Opción | Emoción | Gesto |
|---|---|---|---|---|
| M0 | — | *Al entrar* | `feliz` | `saludar` |
| M1 | `llegar` | Llegar al próximo pago | `curioso` | `asentir` |
| M2 | `deudas` | Organizar mis cuotas | `curioso` | `asentir` |
| M3 | `ahorro` | Empezar a ahorrar | `curioso` | `asentir` |
| M4 | `gastos` | Entender mis gastos | `curioso` | `asentir` |

- Aquí Rin es grande y no tiene nota: el diseño no la trae. Lo que dice de cada objetivo está en la nota de la
  pantalla siguiente (2.2).
- Salidas: «Continuar» e «Ir a Inicio como invitado», que deja `improveFirst: null`.
- `aprender` sigue siendo válido en el contrato, pero ninguna opción lo produce.

### 2.2 ¿Te suele alcanzar la plata hasta tu próximo ingreso? (P01B)

Campo `usuallyEnough` · una sola opción · la opción exacta se guarda **solo en el celular**
(`usuallyEnoughChoice`)

**Nota al entrar, según el objetivo:**

| Id | Objetivo | Nota de Rin | Emoción | Gesto | Fuente |
|---|---|---|---|---|---|
| A0a | `deudas` | Con esto sabré cómo ayudarte a organizar tus cuotas. | `curioso` | sin gesto | Diseño |
| A0b | `llegar` | Con esto sabré cómo ayudarte a llegar a tu próximo pago. | `curioso` | sin gesto | Nueva |
| A0c | `ahorro` | Con esto sabré cómo ayudarte a empezar a ahorrar. | `curioso` | sin gesto | Nueva |
| A0d | `gastos` | Con esto sabré cómo ayudarte a entender tus gastos. | `curioso` | sin gesto | Nueva |
| A0e | `null` | Con esto sabré cómo ayudarte mejor. | `curioso` | sin gesto | Nueva |

**Opciones:**

| Id | Valor | En el celular | Opción | Frase de Rin | Emoción | Gesto | Fuente |
|---|---|---|---|---|---|---|---|
| A1 | `si` | `sobra` | Me suele sobrar | Listo: te suele sobrar algo hasta tu próximo ingreso. | `tranquilo` | `asentir` | Nueva |
| A2 | `a_veces` | `justo` | Llego con lo justo | Entendido: llegas con lo justo. Lo miramos con calma. | `tranquilo` | `asentir` | Nueva |
| A3 | `a_veces` | `falta` | A veces me falta | Gracias por contarme. Vamos un paso a la vez, sin afán. | `empatico` | `asentir` | Nueva |
| A4 | `null` | `no_se` | No estoy seguro | Está bien no saberlo. Lo vamos mirando juntos. | `tranquilo` | `asentir` | Nueva |
| A5 | `null` | `prefiero_no` | Prefiero no responder | Dale, seguimos. No tienes que contarme todo. | `tranquilo` | `asentir` | 0.6 |

- «Llego con lo justo» y «A veces me falta» viajan igual (`a_veces`), pero son respuestas distintas: cada una
  conserva su frase en P02A, P03B y P07B.
- Con «Me suele sobrar» tampoco celebra: Rin reconoce hábitos, no cuánta plata hay.
- `casi_nunca` sigue siendo válido en el contrato, sin opción en pantalla.

---

## 3. Pagos, ingresos, saldo y resumen

### 3.1 ¿Qué pagos tienes por delante? (P06A, P02A y P05A)

Ya no hay una pregunta aparte de deudas: las cuotas y la tarjeta se anotan como pagos.

| Id | Opción | Ayuda de la opción | Qué guarda |
|---|---|---|---|
| D1 | Cuotas | Moto, celular o préstamo | El pago en `commitments` y `cuotas` en `debts` |
| D2 | Tarjeta de crédito | El pago que viene | El pago en `commitments` y `tarjeta` en `debts` |
| D3 | Pagos fijos | Arriendo, servicios o internet | Solo el pago en `commitments` |
| D4 | No tengo pagos pendientes | — | `commitments: []` y `debts: null`; en el celular, `paymentsReviewed: true` |
| D5 | Lo reviso después | — | Los pagos que ya anotó, sin cambios; en el celular, `paymentsReviewed: false` |

- **No tener pagos pendientes no es no tener deudas:** desde aquí nunca sale `ninguna`.
- Ninguna pantalla menciona topes ni Premium: las deudas son gratis y sin límite.

**Nota de Rin.** Gana la primera fila que se cumple:

| Id | Cuándo | Nota de Rin | Emoción | Gesto | Fuente |
|---|---|---|---|---|---|
| P0 | Todavía no hay pagos (P06A) | ¿Tienes algún pago pendiente? Si no, sigue con el próximo paso. | `tranquilo` | sin gesto | Diseño |
| P1 | «Llego con lo justo» | Dijiste que llegas con lo justo. Veamos qué pagos vienen primero. | `tranquilo` | sin gesto | Diseño |
| P2 | «Me suele sobrar» | Dijiste que te suele sobrar. Veamos qué pagos vienen primero. | `tranquilo` | sin gesto | Nueva |
| P3 | «A veces me falta» | Dijiste que a veces te falta. Veamos qué pagos vienen primero. | `empatico` | sin gesto | Nueva |
| P4 | «No estoy seguro», «Prefiero no responder» o sin respuesta | Veamos qué pagos vienen primero. | `tranquilo` | sin gesto | Nueva |

### 3.2 ¿Cómo te entra la plata? (P02B y P06B)

**Bajo el título:** «Elige todas tus fuentes de ingreso.» · se pueden marcar varias

| Id | Valor | Opción | Frase de Rin | Emoción | Gesto | Fuente |
|---|---|---|---|---|---|---|
| I1 | `sueldo` | Sueldo | Dime cuándo llega lo próximo y planeamos hasta ese día. | `tranquilo` | `asentir` | Nueva |
| I2 | `mesada` | Mesada o ayuda | Esa plata también cuenta y también se organiza. | `tranquilo` | `asentir` | 0.6 |
| I3 | `proyectos` | Trabajo por mi cuenta | Unos meses entra más y otros menos. Planeamos con eso. | `tranquilo` | `asentir` | 0.6 |
| I4 | `proyectos`, con el nombre «Otra fuente» | Otra fuente | Listo. Venga de donde venga, también se organiza. | `tranquilo` | `asentir` | Nueva |

**¿Cuándo vuelves a recibir plata?**

| Id | Opción | Qué guarda | Nota de Rin | Emoción | Gesto | Fuente |
|---|---|---|---|---|---|---|
| F1 | Una fecha | `payDays: [día]` en cada fuente marcada | Sin nota | — | — | — |
| F2 | No tengo una fecha fija | `payDays: []` | Usaremos un periodo de referencia. Podrás ajustar la fecha después. | `tranquilo` | sin gesto | Diseño |

- El diseño no trae nota al entrar a esta pantalla: sale solo al marcar algo.
- F2 le gana a las frases de I1 a I4 mientras esté marcada.
- Las cuatro fuentes llevan la misma emoción a propósito: ninguna es mejor que otra. En la 0.6 era `feliz`;
  ahora «¿te alcanza?» va antes, y no se celebra después de «A veces me falta» (regla 10).
- `comisiones` y `diario` siguen siendo válidos en el contrato; el diseño no los ofrece.

### 3.3 ¿Cuánta plata tienes hoy? (P03A)

**Bajo el título:** «Suma el efectivo y lo que tienes en tus cuentas. No incluyas el próximo pago.» · **Bajo el
monto:** «Si hoy no tienes saldo, puedes poner $0.»

| Id | Opción | Qué guarda |
|---|---|---|
| B1 | Un monto | `balance` con ese monto |
| B2 | $0 | `balance: 0`. Es una respuesta: hoy no tiene plata |
| B3 | Completar después | `balance: null`. No es $0 |

**Nota de Rin.** Gana la primera fila que se cumple:

| Id | Cuándo | Nota de Rin | Emoción | Gesto | Fuente |
|---|---|---|---|---|---|
| S1 | Ya anotó al menos una cuota | Incluye la plata que tienes para la cuota. Yo la descuento después. | `tranquilo` | sin gesto | Diseño |
| S2 | Dijo «No tengo pagos pendientes» | Desde ahí empezamos a sumar y restar. | `tranquilo` | sin gesto | 0.6 |
| S3 | Cualquier otro caso: pagos sin cuotas, o todavía no llega a Pagos | Incluye también la plata para tus pagos. Yo la descuento después. | `tranquilo` | sin gesto | Nueva |

S3 hace falta porque con «Empezar a ahorrar» y «Entender mis gastos» el saldo se pregunta **antes** que los
pagos: ahí todavía no hay ninguna cuota de la cual hablar.

### 3.4 ¿Quedó todo bien? (P03B)

**Nota de Rin (diseño):** «Puedes ver tu plan sin crear cuenta. Tu avance queda en este celular.» ·
`tranquilo` · sin gesto

| Fila | Qué muestra | Fuente |
|---|---|---|
| Tu objetivo | La opción de P01A, tal cual | Diseño |
| Cómo sueles llegar | `justo`: «Con lo justo» | Diseño |
| | `sobra`: «Me suele sobrar» · `falta`: «A veces me falta» · `no_se`: «No estoy seguro» | Nueva |
| | `prefiero_no`: «Sin responder» | Nueva |
| Próximo ingreso | Etiqueta «Próximo sueldo» si la única fuente es Sueldo | Diseño |
| | Etiqueta «Próximo ingreso» con cualquier otra fuente o con varias | Nueva |
| | Sin fecha: «Sin fecha fija» | Nueva |
| Pagos o saldo pendientes | «Por completar», nunca $0 | Nueva |

### 3.5 Resultado por organizar (P07B)

| Id | Cuándo | Nota de Rin | Emoción | Gesto | Fuente |
|---|---|---|---|---|---|
| R1 | «A veces me falta» | Me dijiste que a veces te falta plata. ¿Quedó algún gasto por fuera? | `empatico` | sin gesto | Diseño |
| R2 | Cualquier otra respuesta, o ninguna | ¿Quedó algún gasto por fuera? | `tranquilo` | sin gesto | Diseño, sin la primera frase |

Los demás textos de las pantallas de resultado (P04A, P07A, P08A y P08B) están completos en el diseño: B04-2 los
toma de ahí.

---

## 4. Qué cambia frente a la 0.6

| # | En la 0.6 | En la 0.7 | Por qué |
|---|---|---|---|
| 1 | Orden: deudas, si alcanza, qué mejorar | Objetivo, si alcanza y después según el objetivo | Diseño aprobado y contrato §2.5 (DB11) |
| 2 | «¿Qué quieres mejorar primero?» salía solo si cambiaba algo visible | «¿Qué quieres resolver con tu plata hoy?» sale siempre y es la primera | Ahora sí cambia algo que la persona ve: el orden de las preguntas |
| 3 | Pregunta aparte: «¿Estás pagando algo a cuotas o debes plata?» | No existe. Cuotas, Tarjeta de crédito y Pagos fijos se anotan como pagos | Diseño aprobado |
| 4 | Sí, A veces, Casi nunca, Prefiero omitir | Me suele sobrar, Llego con lo justo, A veces me falta, No estoy seguro, Prefiero no responder | Diseño aprobado. Los valores del contrato no cambian |
| 5 | Objetivo «Aprender sobre plata» | «Llegar al próximo pago» (`llegar`) | Diseño aprobado |
| 6 | Cinco formas de ingreso | Cuatro | Diseño aprobado |

**Consecuencia para las lecciones.** La bienvenida ya no pregunta por préstamos informales, así que
`prestamo_informal` no sale de aquí. La lección L05 (crédito informal) no puede depender de esta respuesta; lo
ajusta Felipe en B18-2 y B11-1.

**Traducción.** Cada pantalla traduce sus textos en `rinde/tool/l10n_mobile/`, como piden B02-2 y B02-3.

## 5. Por confirmar

| # | Duda | Quién | Mientras tanto |
|---|---|---|---|
| 1 | En Saldo, el diseño dice «No incluyas el próximo pago» y, debajo, «Incluye la plata que tienes para la cuota». «Próximo pago» se puede leer como la cuota: quien la quite del saldo la verá descontada dos veces. Propuesta: «No incluyas tu próximo ingreso.» | David | Queda el texto del diseño |
| 2 | ¿Sirve el máximo de 70 caracteres con letra 1,3 en un teléfono real? | Nicolás, en B02-3 | Ninguna frase lo pasa |
