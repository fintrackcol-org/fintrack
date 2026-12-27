# Estados de Rin: qué cara pone y qué dice en cada situación

Tarjeta **B10-2** · Sprint S1 · Dueño: Julián

**Versión:** 0.7, para aprobar · **Fecha:** 25-dic-2026 · **Aprueba: Felipe**

Esta es la única regla de cuándo cambia Rin en el Inicio y qué dice. La programan B10-3
(`rinStateFor`) y B10-4c (la tarjeta), y la dibuja B10-6 (manual visual). César programa
también el saludo de la cuenta vacía, en B10-3. El servidor filtra las lecciones (contrato B11-1, Felipe).

> **Fuentes.** «Rinde + Rin: propuesta unificada v3», «Rin: acompaña, no interrumpe» · «Contratos y
> catálogos v3.3» §5.1 (pilar de cada lección) · «Sistema de Rin» §2 a §4 ·
> `rinde/lib/features/home/domain/home_view.dart` ·
> `rinde/lib/features/home/presentation/widgets/home_empty.dart` ·
> `rinde/lib/features/rin/rin_motion.dart` ·
> tarjetas B10-3, B10-4c, B10-6 y B11-1.
> En este documento `rinde/` es el repositorio rinde-mobile.

---

## 1. Cómo se lee la tabla

1. **Gana la primera fila que se cumple**, de arriba hacia abajo. Varias condiciones pueden ser ciertas
   a la vez; el orden decide. Siempre queda una respuesta.
2. Solo se usan datos que ya trae `HomeView` (`hero`, `notice`, `empty`, `offline`, `stale`,
   `loadError`) y dos entradas: `hasOffer` (hay una lección que se puede ofrecer **ahora**) y `muted`
   (Rin silenciado). El diagnóstico interno no entra.
3. **Pago en riesgo** tiene tres respuestas: sí, no y no se sabe (tabla de abajo). Cuando este documento
   dice «con un pago en riesgo», habla de R1.
4. **La tabla de la sección 2 manda en la tarjeta de Rin.** «Calla» quiere decir que la tarjeta no sale.
   El Rin que saluda en `HomeEmpty` es otra pieza: obedece a la fila que gana y a las reglas H1 a H3.
5. **«Sin gesto»** es `null` en el código. Un gesto se hace una vez y Rin queda quieto.
6. `hasOffer` es un sí o un no: no dice de qué trata la lección. Por eso el tema se filtra **antes**, con
   la tabla siguiente, y ningún texto de la tarjeta nombra el tema.

### ¿Hay un pago en riesgo?

Gana la primera fila que se cumple.

| Id | Respuesta | Condición en `HomeView` |
|---|---|---|
| R1 | Sí | `HeroPlan` con `negative` o `short`, `HeroFree` con `negative`, o `HeroMoney` con `money` menor que cero. Vale aunque los datos sean viejos |
| R2 | No | `HeroPlan` con `free`, `HeroFree` sin `negative`, o `HeroMoney` con `money` de cero en adelante; en los tres casos sin `offline`, `stale` ni `loadError` |
| R3 | No se sabe | Todo lo demás: cargando, sin conexión, datos viejos, error de carga, `HeroUnknown` o `HeroMissing` |

**No decir el saldo (`noBalance`) es R3, no R2:** que falte el dato no quiere decir que no haya riesgo.

### Cuándo `hasOffer` es verdadero

**Con un pago en riesgo, Rin solo ofrece lecciones de deudas. Ese filtro lo hace el servidor** en
`GET /lessons/next`: si no hay una lección de deudas para ofrecer, no manda ninguna. Felipe deja el campo
`pilar` explícito en el contrato B11-1 (22-dic). Gana la primera fila que se cumple.

| Id | Situación | `hasOffer` | Quién lo cumple |
|---|---|---|---|
| O1 | No se sabe si hay un pago en riesgo (R3), o hay datos viejos o un error de carga (`stale` o `loadError`) | falso | La app. **Propuesta técnica** |
| O2 | No hay lección, o la persona ya dijo «Después» o «No me interesa» hoy | falso | El servidor no la manda y la tarjeta no la muestra (B10-4c) |
| O3 | Hay lección y se sabe que no hay un pago en riesgo (R2) | verdadero | El servidor |
| O4 | Hay un pago en riesgo y la lección es del pilar Deuda | verdadero | El servidor |
| O5 | Hay un pago en riesgo y la lección es de otro pilar, o no se sabe de cuál es | falso | El servidor. Revisarlo otra vez en la app es **propuesta técnica** |

- **El servidor y la app deben entender lo mismo por «pago en riesgo»:** la definición de R1. B11-1 tiene
  que dejarla escrita.
- **Lecciones de la beta que pasan O4:** L01, L02, L05, L23 y L24. L08 («Cuánto puedes gastar hoy»)
  también se activa con déficit, pero es de Planificación: con un pago en riesgo no se ofrece.

**Propuesta técnica, sin aprobar: una segunda revisión en la app.** La lección pudo pedirse antes de que
el pago quedara en riesgo. En ese caso el servidor filtró bien, pero la tarjeta mostraría un tema que ya
no toca. Para evitarlo, la tarjeta compararía `pilar` con el `HomeView` de ese momento antes de poner
`hasOffer` en verdadero. No reemplaza el filtro del servidor. Si no se acepta, basta con volver a pedir la
lección cuando cambie el plan.

## 2. Tabla del Inicio

| Id | Situación | Condición en `HomeView` | Estado | Gesto | Texto |
|---|---|---|---|---|---|
| E1 | La persona silenció a Rin | `muted` | `dormido` | sin gesto | Calla |
| E2 | El Inicio está cargando | `hero` es `HeroLoading` | `tranquilo` | sin gesto | Calla |
| E3 | Sin conexión, haya o no lección | `offline` | `tranquilo` | sin gesto | Calla |
| E4 | El Inicio ya muestra un aviso | `notice` no es `null` | `tranquilo` | sin gesto | Calla |
| E5 | Cuenta sin movimientos y pago en riesgo | `empty` y pago en riesgo | `empatico` | sin gesto | Calla |
| E6 | Cuenta sin movimientos y datos al día: Rin recibe | `empty`, sin `stale` ni `loadError` | `feliz` | `saludar` | Calla; quedan los textos que ya tiene `HomeEmpty` |
| E6b | Cuenta sin movimientos, con datos viejos o error de carga | `empty` con `stale` o `loadError` | `tranquilo` | sin gesto | Calla; quedan los textos que ya tiene `HomeEmpty` |
| E7 | Plan en negativo y hay lección | `HeroPlan` con `negative` y `hasOffer` | `empatico` | sin gesto | Vamos con calma. Tengo algo corto que te puede servir. ¿Lo vemos? |
| E8 | No alcanza para los pagos y hay lección | `HeroPlan` con `short` o `HeroFree` con `negative`, y `hasOffer` | `empatico` | sin gesto | Vamos con calma. Tengo algo corto que te puede servir. ¿Lo vemos? |
| E9 | Saldo bajo cero, sin plan, y hay lección | `HeroMoney` con `money` menor que cero y `hasOffer` | `empatico` | sin gesto | Vamos con calma. Tengo algo corto que te puede servir. ¿Lo vemos? |
| E10 | Pago en riesgo, sin lección que se pueda ofrecer | Pago en riesgo y no `hasOffer` | `empatico` | sin gesto | Calla |
| E11 | No se sabe cuánta plata hay | `hero` es `HeroUnknown` o `HeroMissing` | `tranquilo` | sin gesto | Calla |
| E12 | Le alcanza y hay lección: Rin descubre un dato | `HeroPlan` con `free` o `HeroFree` sin `negative`, y `hasOffer` | `curioso` | `asentir` | Encontré algo que te puede servir. ¿Te cuento en un minuto? |
| E13 | Hay saldo, sin plan, y hay lección | `HeroMoney` y `hasOffer` | `curioso` | `asentir` | Encontré algo que te puede servir. ¿Te cuento en un minuto? |
| E14 | Todo va según el plan: Rin reposa | `HeroPlan` con `free` o `HeroFree` sin `negative`, y no `hasOffer` | `tranquilo` | sin gesto | Calla |
| E15 | Hay saldo, sin plan ni lección | `HeroMoney` y no `hasOffer` | `tranquilo` | sin gesto | Calla |

Los botones de la tarjeta no cambian: «Ver ahora», «Después» y «No me interesa».

Si hay un pago en riesgo y la única lección disponible es de otro tema, `hasOffer` es falso (O5), gana E10
y la tarjeta no sale.

### El saludo de la cuenta vacía (`HomeEmpty`)

**Con un pago en riesgo no hay saludo animado, aunque la cuenta esté vacía.**

**Qué hace hoy la app** (`home_empty.dart`, rinde-mobile `8317379`):

- Rin sale `tranquilo`, no `feliz`: `HomeEmpty` no le pasa ninguna emoción.
- Hace el gesto `saludar` la primera vez que se dibuja la cuenta vacía en la sesión. No mira si hay un pago
  en riesgo, un aviso, datos viejos o un error.
- El saludo se marca como hecho al crear el dibujo, aunque Rin no salude, por ejemplo con «reducir
  movimiento».

**Qué debe hacer.** Es trabajo de César en B10-3 y todavía no está hecho. También gana la primera fila.

| Id | Situación | Rin en `HomeEmpty` |
|---|---|---|
| H1 | Pago en riesgo (R1), gane la fila que gane en la tabla del Inicio | Quieto: sin gesto y con `animate` en falso |
| H2 | La tabla del Inicio da E6 | Saluda: `feliz` con el gesto `saludar`, una vez por sesión. Después queda quieto |
| H3 | Cualquier otro caso: silenciado, cargando, sin conexión, con aviso, o datos viejos o error (E1 a E4 y E6b) | Quieto |

- En H1 y H3 la cara es la de la fila que gana: nunca `feliz`.
- H1 está decidido. H3 es una propuesta técnica y cubre un caso real: la cuenta vacía se dibuja mientras el
  plan carga. Si Rin saluda ahí, puede aparecer un pago en riesgo un instante después.
- **Quedarse quieto por H1 o H3 no gasta el saludo.** Se marca como hecho cuando Rin saluda, no cuando se
  crea el dibujo. Si el plan termina de cargar y gana E6, ahí saluda.
- **Con el saldo sin decir y los datos al día, Rin sí saluda** (E6), aunque sea R3. Es el caso de una
  cuenta nueva que omitió el saldo, y dar la bienvenida no es decir que todo va bien. Es una propuesta: ver
  la duda 7.
- Los textos y botones de `HomeEmpty` no cambian.

### Cruces que también se prueban

Cada fila tiene su prueba. Estos cruces comprueban además que el orden se respeta. En C1 a C6, «con
lección» quiere decir `hasOffer` verdadero, también donde O1 no dejaría llegar a ese caso: la función debe
dar lo mismo. C8 y C9 se prueban en el servidor; en la app, solo si se acepta la segunda revisión. C14 a
C16 se prueban en la pantalla de la lección (sección 3):

| Id | Se cumplen a la vez | Gana |
|---|---|---|
| C1 | Silenciado, sin conexión, con aviso y con lección | E1 |
| C2 | Sin conexión, pago en riesgo y con lección | E3 |
| C3 | Con aviso, pago en riesgo y con lección | E4 |
| C4 | Cuenta vacía, pago en riesgo y con lección | E5 |
| C5 | Cuenta vacía, saldo sin decir (`noBalance`) y con lección | E6 |
| C6 | Saldo sin decir, con movimientos y con lección | E11 |
| C7 | No alcanza para los pagos y la lección es de Deuda | E8 |
| C8 | No alcanza para los pagos y la lección es de otro pilar | E10 |
| C9 | No alcanza para los pagos y no se sabe el pilar de la lección | E10 |
| C10 | Cuenta vacía, plan con `free` y error de carga | E6b |
| C11 | Cuenta vacía, saldo sin decir y error de carga | E6b |
| C12 | Cuenta vacía, saldo de cero en adelante y datos viejos | E6b |
| C13 | Cuenta vacía, pago en riesgo y error de carga | E5 |
| C14 | Lección abierta y saldo sin decir | X1 |
| C15 | Lección abierta, plan con `free` y error de carga | X1 |
| C16 | Lección abierta, plan con `free` y datos al día | X2 |

### De los cinco estados de «Sistema de Rin» a `RinEmotion`

| Sistema de Rin | Aquí | Dónde |
|---|---|---|
| Tranquilo | `tranquilo` | Reposo y cuando calla |
| Atento | `curioso` al ofrecer; `pensativo` al explicar | E12, E13, X1 y X2 |
| Contento | `feliz` | Solo el saludo, E6 |
| Concentrado | `empatico` | Pago en riesgo |
| Dormido | `dormido` | Solo silenciado, E1 |

## 3. Dentro de la lección

Este momento no lo calcula `rinStateFor`, porque `HomeView` no sabe si hay una lección abierta. Se
prueba en la pantalla de lección, no en B10-3. También gana la primera fila.

| Id | Situación | Condición | Estado | Gesto | Texto |
|---|---|---|---|---|---|
| X1 | Rin explica con un pago en riesgo, o sin saber si lo hay | La lección está abierta y la respuesta es R1 o R3 | `pensativo` | `asentir` si la lección lo pide; si pide otro, sin gesto. Nunca `celebrar` | El de la lección |
| X2 | Rin explica y se sabe que no hay un pago en riesgo | La lección está abierta y la respuesta es R2 | `pensativo` | El que pide cada lección en «Contratos y catálogos» §5.1: `asentir`, `saludar`, `celebrar`, `toque` o sin gesto | El de la lección |

- **Si no se sabe, se trata como si hubiera riesgo.** Celebrar ante alguien que no puede pagar es peor que
  no celebrar ante alguien que sí puede.
- Si la lección se abre sin que el Inicio haya cargado, la respuesta es R3 y vale X1.
- Si la respuesta cambia con la lección abierta, desde ahí vale la fila nueva. No se repite un gesto que ya
  se hizo.
- L02 pide «señalar», que llega en B10-8 (versión 1.1). Mientras tanto cuenta como `asentir`.

## 4. Cuándo calla

| Regla | Quién la cumple |
|---|---|
| Nunca sale mientras la persona escribe, paga o corrige: solo vive en el Inicio | La tarjeta (B10-4c) |
| No dice nada si todo va según el plan | E14 y E15 |
| No sale si el Inicio tiene un aviso | E4 |
| No sale sin conexión | E3 |
| No sale con datos viejos, con error de carga ni si no se sabe si hay un pago en riesgo | O1, propuesta técnica |
| Con un pago en riesgo, solo lecciones de deudas | O4 y O5, en el servidor (`GET /lessons/next`, B11-1) |
| Con un pago en riesgo, Rin no saluda en la cuenta vacía | H1, en B10-3 (César) |
| Con datos viejos, error de carga o el Inicio cargando, tampoco saluda | E2, E6b y H3, en B10-3 (César) |
| No sale si la cuenta está vacía | E5, E6 y E6b |
| No sale si la persona lo silenció | E1 |
| Máximo una lección al día, y no repite la misma en 30 días | El servidor (B11-1) |
| Con «Después» o «No me interesa» no vuelve ese día | La tarjeta (B10-4c): `hasOffer` pasa a falso |
| Con un pago en riesgo Rin nunca celebra ni se ve feliz | E5, E7 a E10, H1 y X1 |
| En una lección, si no se sabe si hay un pago en riesgo, tampoco celebra | X1 |
| Con «reducir movimiento» queda quieto; el texto dice lo mismo | `rin.dart` |

## 5. Por confirmar

Nada de esto impide revisar la tabla: cada fila dice qué vale mientras tanto.

| # | Duda | Quién | Mientras tanto |
|---|---|---|---|
| 1 | Si la persona no dijo cuánta plata tiene y ya tiene movimientos, ¿Rin ofrece la lección? | Felipe | Calla (O1 y E11). Quien omitió el saldo no vería lecciones hasta ponerlo |
| 2 | Con la cuenta vacía y sin pago en riesgo, ¿va primero el primer gasto o una lección de la bienvenida (L08 o L25)? | Felipe | Primero el saludo y el primer gasto (E6) |
| 3 | Con datos viejos, error de carga o Rin silenciado, ¿tampoco se ofrece lección ni hay saludo animado? | Felipe y Nicolás | Tampoco (O1, E6b y H3) |
| 4 | ¿Se acepta la segunda revisión de `pilar` en la app? | Felipe y Nicolás | Manda el filtro del servidor |
| 5 | ¿Qué pasa con la tarjeta cuando el Inicio muestra la invitación o el acceso a Mi plata (`footer`)? | Nicolás y Felipe, en B11-1 | La tarjeta lo resuelve; la función no lo mira |
| 6 | ¿Estos textos van solo en español? | Nicolás | Solo español: el servidor no ofrece lecciones en otro idioma (B11-1) |
| 7 | Con la cuenta vacía, los datos al día y el saldo sin decir, ¿Rin saluda? | Felipe | Sí (E6). Si no, quien omitió el saldo nunca vería el saludo |
| 8 | En una lección, si no se sabe si hay un pago en riesgo, ¿se aplica X1? | Felipe | Sí: Rin explica sin celebrar |
