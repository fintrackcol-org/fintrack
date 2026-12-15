# Bienvenida: preguntas nuevas y frases de Rin

Tarjeta **B02-5** · Sprint S1 · Dueño: Julián · Revisan: Nicolás (los textos van en sus pantallas) y
David (valores del contrato B04-1)

**Versión:** 0.6, para aprobar · **Fecha:** 15-dic-2026

Este documento trae los textos de las 3 preguntas nuevas de la bienvenida y lo que dice Rin con cada
respuesta. Rin escucha: no califica, no regaña y no da cifras. Lo usan B02-2 y B02-3 (pantallas) y
B02-4 (reacciones de Rin). Si falta un texto, se agrega aquí; no se inventa en la pantalla.

> **Fuentes.** Contrato B04-1 V1.1 (`docs/contratos/bienvenida-sin-cuenta.md` §2.5 para los campos y
> valores, §5.2 para las reglas de validación) · «Rinde + Rin: propuesta unificada v3», pasos 2 y 3 ·
> «Sistema de Rin» §2 a §4 (voz y palabras que no usa) · «Contratos y catálogos v3.3» §5.1 y §7 ·
> `rinde/lib/features/rin/rin_motion.dart` para emociones y gestos ·
> `rinde/lib/features/onboarding/domain/income_sources.dart` para las formas de ingreso.
> En este documento `rinde/` es el repositorio rinde-mobile.

---

## 1. Reglas para usar las frases

1. **Al entrar** a una pregunta, Rin muestra la frase «Al entrar». Al tocar una opción, la cambia por
   la de esa opción y hace el gesto una sola vez.
2. **Si se pueden marcar varias** (ingresos y deudas), se muestra la frase de la última que se marcó.
   Al desmarcarla, vuelve la de la marcada antes; si no queda ninguna, la de «Al entrar».
3. **«Prefiero omitir»** es una opción de las 3 preguntas nuevas: tiene frase, borra lo que estuviera
   marcado en esa pregunta y guarda `null`. No es lo mismo que `ninguna`, que sí es una respuesta.
   Ingresos, Saldo y Pagos no tienen esa opción: ahí está el botón «Omitir» de arriba, que pasa de
   pantalla enseguida. Por eso omitir esos pasos no lleva frase.
4. **«Sin gesto»** es `null` en el código. En Saldo y en Pagos Rin queda quieto (B02-4) y no se
   dibuja con el teclado abierto («Sistema de Rin» §4); la frase se ve al cerrarlo.
5. **El texto lo dice todo.** Con «reducir movimiento» Rin no se mueve y la frase cambia igual.
6. **Nada de esto va a la analítica:** ni la respuesta, ni la frase, ni la emoción.
7. **Máximo 70 caracteres por frase.** Las de este documento ocupan 2 líneas en `RinNote` en un celular
   de 360 de ancho y hasta 3 en uno de 320, con letra 1,3 (calculado con Inter Tight; falta verlo en
   un teléfono).
8. **Ninguna frase anuncia el primer paso** («mira tus pagos», «reparte tu plata», «anota tus gastos») ni
   dice qué concluyó Rinde: eso dejaría ver el diagnóstico interno. Rin confirma lo que oyó y acompaña.

---

## 2. Las 3 preguntas nuevas

Van en este orden. La sección 4 explica qué cambia frente a la tarjeta.

### 2.1 ¿Estás pagando algo a cuotas o debes plata?

Campo `debts` · se pueden marcar varias · **Ayuda bajo el título:** «Marca todo lo que tengas.»

| Id | Valor | Opción | Ayuda de la opción | Frase de Rin | Emoción | Gesto |
|---|---|---|---|---|---|---|
| D0 | — | *Al entrar* | — | Te pregunto para saber por dónde empezar contigo. | `curioso` | sin gesto |
| D1 | `tarjeta` | Una tarjeta de crédito | — | Listo, ya sé que usas tarjeta. Luego la agregas con calma. | `tranquilo` | `asentir` |
| D2 | `cuotas` | Compras a cuotas | Celular, computador, ropa… | Las cuotas también cuentan. Luego las agregas una por una. | `tranquilo` | `asentir` |
| D3 | `prestamo_banco` | Un préstamo de un banco | También de una cooperativa o financiera | Entendido. Luego lo agregas con los datos que tengas. | `tranquilo` | `asentir` |
| D4 | `prestamo_informal` | Un préstamo de un particular | Familia, amigos, un prestamista o «gota a gota», con o sin intereses | Gracias por contarme. Vamos paso a paso, a tu ritmo. | `empatico` | `asentir` |
| D5 | `ninguna` | Nada por ahora | — | Listo. Si más adelante cambia, lo anotas en Deudas. | `tranquilo` | `asentir` |
| D6 | `null` | Prefiero omitir | — | Dale, seguimos. Cuéntame solo lo que quieras. | `tranquilo` | `asentir` |

- `ninguna` va sola: al marcarla se desmarcan las demás, y al marcar otra se desmarca `ninguna`.
- `prestamo_informal` incluye lo que se le debe a un familiar o a un amigo, aunque no cobre intereses.
- Las frases no dicen que la deuda ya entró en las cuentas: aquí solo se marca el tipo, sin montos.
- La pregunta no menciona topes ni Premium: las deudas son gratis y sin límite.

### 2.2 ¿Te suele alcanzar hasta el siguiente ingreso?

Campo `usuallyEnough` · una sola opción

| Id | Valor | Opción | Frase de Rin | Emoción | Gesto |
|---|---|---|---|---|---|
| A0 | — | *Al entrar* | Responde como lo sientes: no es un examen. | `curioso` | sin gesto |
| A1 | `si` | Sí | Entendido: te suele alcanzar hasta el próximo ingreso. | `tranquilo` | `asentir` |
| A2 | `a_veces` | A veces | Hay veces que alcanza y otras que no. Lo miramos con calma. | `tranquilo` | `asentir` |
| A3 | `casi_nunca` | Casi nunca | Te acompaño. Vamos un paso a la vez, sin afán. | `empatico` | `asentir` |
| A4 | `null` | Prefiero omitir | Dale, seguimos. No tienes que contarme todo. | `tranquilo` | `asentir` |

- Con `casi_nunca` Rin acompaña: nunca `feliz`, `emocionado` ni el gesto `celebrar`.
- Con `si` tampoco celebra: Rin reconoce hábitos, no cuánta plata hay.

### 2.3 ¿Qué quieres mejorar primero?

Campo `improveFirst` · una sola opción · **Sale solo si la respuesta cambia algo visible** (sección 4)

| Id | Valor | Opción | Frase de Rin | Emoción | Gesto |
|---|---|---|---|---|---|
| M0 | — | *Al entrar* | Elige una para empezar. Las demás también caben después. | `curioso` | sin gesto |
| M1 | `gastos` | Entender mis gastos | Entendido: quieres tener más claros tus gastos. | `curioso` | `asentir` |
| M2 | `ahorro` | Ahorrar | De a poquitos también vale. Vamos paso a paso. | `tranquilo` | `asentir` |
| M3 | `deudas` | Manejar mis deudas | Cuenta conmigo para tus deudas, sin afán ni regaños. | `empatico` | `asentir` |
| M4 | `aprender` | Aprender sobre plata | Te voy contando cosas cortas, en palabras simples. | `curioso` | `asentir` |
| M5 | `null` | Prefiero omitir | Dale, seguimos. Lo vas descubriendo con el uso. | `tranquilo` | `asentir` |

---

## 3. Frases para los pasos que ya existen

### 3.1 ¿Cómo te entra la plata?

Se conservan el título y las opciones de `income_step.dart`. La frase «Al entrar» de hoy pasa de 70
caracteres; I0 la reemplaza y conserva para qué sirve y que es solo para planear. Las 5 formas de
ingreso llevan la misma emoción a propósito: ninguna es mejor que otra. `feliz` es lo que ya hace la
pantalla al marcar cualquier fuente: responde a que la persona contestó, no a cuánto gana.

| Id | Valor (`IncomeKind`) | Opción | Frase de Rin | Emoción | Gesto |
|---|---|---|---|---|---|
| I0 | — | *Al entrar* | Así sé cuándo te entra plata. Es solo para planear. | `tranquilo` | sin gesto |
| I1 | `sueldo` | Sueldo fijo | Si me dices tus días de pago, sé cuándo llega lo próximo. | `feliz` | `asentir` |
| I2 | `comisiones` | Sueldo + comisiones | Una parte fija y otra que cambia: planeamos con las dos. | `feliz` | `asentir` |
| I3 | `proyectos` | Por proyectos u honorarios | Unos meses entra más y otros menos. Planeamos con eso. | `feliz` | `asentir` |
| I4 | `diario` | Por días o por apps | Tu plata se mueve día a día. Vamos a ese ritmo. | `feliz` | `asentir` |
| I5 | `mesada` | Mesada o ayuda | Esa plata también cuenta y también se organiza. | `feliz` | `asentir` |

### 3.2 ¿Cuánta plata tienes hoy, más o menos?

| Id | Situación | Frase de Rin | Emoción | Gesto |
|---|---|---|---|---|
| S1 | Escribió un monto | Desde ahí empezamos a sumar y restar. | `tranquilo` | sin gesto |

### 3.3 ¿Qué pagos fijos tienes?

| Id | Situación | Frase de Rin | Emoción | Gesto |
|---|---|---|---|---|
| P1 | Agregó un pago | Listo, ese pago ya quedó en tu lista. | `tranquilo` | sin gesto |

---

## 4. Qué cambia frente a la tarjeta

Las tres mejoras se aprobaron el 13-dic. Salen del estudio de bienvenida del equipo, que ya comparó
tres versiones y 54 preguntas.

| # | En la tarjeta | Queda así | Por qué |
|---|---|---|---|
| 1 | «¿Tienes deudas, cuotas o tarjeta de crédito?» | «¿Estás pagando algo a cuotas o debes plata?» | Es la redacción que recomienda el estudio (§8). Mucha gente paga un celular a cuotas y no lo llama deuda. Los valores guardados no cambian |
| 2 | Orden: deudas, qué mejorar, si alcanza | Orden: deudas, si alcanza, qué mejorar | Junta las dos preguntas sobre su situación y la bienvenida termina mirando hacia adelante |
| 3 | «¿Qué quieres mejorar primero?» siempre sale | Sale solo si la respuesta cambia algo que la persona ve | El estudio pide no hacer preguntas que no cambien nada visible |

**Cómo se comprueba la mejora 3.** Las reglas del primer paso (`backend/src/reglas/perfil_inicial.json`, B02-6)
reciben esta respuesta. La pregunta sale si, con las demás respuestas iguales, al menos dos opciones llevan a un
primer paso distinto. Si no, no sale y se guarda `null`.

**Deudas con familia o amigos.** También se decidió el 13-dic: deberle a un familiar o a un amigo, aunque
no cobre intereses, es `prestamo_informal`. Como esa respuesta puede traer la lección L05 (crédito
informal), B11-2a y B18-2 deben tener en cuenta que no siempre es un «gota a gota».

## 5. Por confirmar

Nada de esto impide revisar los textos.

| # | Duda | Quién | Mientras tanto |
|---|---|---|---|
| 1 | ¿Sirven el nombre «Un préstamo de un particular» y su ayuda? | Felipe y David | Se usan esos textos |
| 2 | ¿Sirve el máximo de 70 caracteres con letra 1,3 en un teléfono real? Es un límite provisional | Nicolás | Ninguna frase lo pasa |
| 3 | La app está en español, inglés y portugués. ¿Quién traduce estas frases en `rinde/tool/l10n_mobile`? | Nicolás | Solo español |
| 4 | Rin en Saldo y Pagos cambia la decisión vigente de `rinde/docs/RIN_EN_MOBILE.md` (opción B) | Nicolás, en B02-4 | Frases listas; el dibujo lo decide él |
