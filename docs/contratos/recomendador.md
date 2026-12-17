# Contrato · Recomendador de métodos de presupuesto y ahorro (B21-1)

| | |
|---|---|
| **Tarjeta** | [B21-1](https://app.clickup.com/t/1dfvykj2q2v) · Reglas deterministas del recomendador de presupuesto, ahorro y deuda · Julián |
| **Lo programan** | [B21-3](https://app.clickup.com/t/1dfvykj2puj) (presupuesto y ahorro, Felipe, S6) · [B21-2](https://app.clickup.com/t/1dfvykj2q9d) (deuda dentro del simulador, Felipe, S8d) · [B21-4](https://app.clickup.com/t/1dfvykj2q8w) (pantalla para elegir, César, S8b) |
| **Versión de reglas** | `recomendador-1` |
| **Aprueba** | David |
| **Estado** | **Versión 1, para revisión de David (17-dic-2026).** Los criterios de §2 los aprobó David el 17-dic, incluida la precedencia final (punto 9). Lo marcado **[P]** es propuesta técnica que David revisa en este PR |

**Cómo leer este documento.**
- **[David]** = decisión de David del 17-dic-2026 (texto en §2).
- **[A]** = ya aprobado en otro contrato o tarjeta; se cita dónde.
- **[H]** = regla de «Contratos y catálogos v3.3» §3, que el catálogo llama «v1» y cuyos umbrales son hipótesis.
- **[P]** = propuesta técnica de este documento: nombres de códigos, formato y detalles que David revisa en este PR.

Este contrato **no repite ningún cálculo**. El número libre lo calcula B03-1, la capacidad G2, el fondo G4, los métodos G3 y los escenarios de deuda B20-1. Aquí solo se leen sus resultados.

---

## 1. Qué es y qué no

**Qué es.** Una función pura que, con la foto de datos de una persona, dice qué método de presupuesto conviene mirar y adónde podría ir su ahorro, con el porqué, la alternativa, qué falta y qué lección la explica. Más la regla con la que el simulador de deuda presenta avalancha y bola de nieve.

**Qué no hace** [A]:
- No cambia el método de nadie. Elegir es de la persona (B21-1, B21-4, G3 R3).
- No aparta plata, no crea metas, no escribe nada.
- No recomienda ahorrar con faltante (B21-3) ni abonos sin excedente (B21-2).
- No propone porcentajes ni montos (B21-3).
- No usa IA. La misma entrada siempre da la misma salida (G3 R1, B21-3).
- Base cero y 50/30/20 nunca salen como método: son lecciones (CONTRATOS §3.1, G3 §1).
- En 1.0 solo llega con cuenta, no a la ruta de invitado (David, 16-dic, en B21-3).

---

## 2. Decisiones de David (17-dic-2026, texto literal)

Respuestas de David a Julián (puntos 1 a 8 y notas; punto 9 en una segunda respuesta del mismo día). **Mandan sobre cualquier otra parte de este documento.**

1. **Sobres sin G2:** «de acuerdo. Que la respuesta diga que es provisional y qué dato falta (la capacidad mensual), para que la app no lo muestre como definitivo.»
2. **Obligaciones de más del 50 %:** «de acuerdo con las dos reglas por separado. Para la segunda usa paymentRatio y el nivel very_high de G2 (cuotas ÷ ingreso ≥ 50 %), no «obligaciones > 50 %» como dice el catálogo. Así lo dejó anotado el mismo G2. Las dos reglas llevan a «obligaciones primero».»
3. **Págate primero:** «aquí hay un error. B17-2 y B17-3 no están en la 1.1: se adelantaron a la beta y están en la 1.0. B17-3 es de Nicolás (S6) y B17-2 es mía (S8d). Entonces la regla del catálogo («con capacidad → págate primero») sí va en recomendador-1, pero solo se ofrece como algo que funciona cuando B17-2 esté en el servidor. Antes de eso queda como lección (L19). Sí acepto tu prioridad: mientras el fondo de emergencia no llegue al primer escalón de G4, el destino sugerido es el fondo. G4 dejó esa decisión para B21-1, así que escríbela tú en el contrato. El orden entre B22-4 (S8c) y B17-2 (S8d) lo reviso yo.»
4. **Deuda cara:** «de acuerdo con dejarla para después. Cuando haya tasas (B20-17) y un umbral aprobado, entra como regla nueva y la versión sube. Mientras tanto no cambia nada en la práctica: con el punto 3, el primer escalón del fondo ya va primero.»
5. **Estrategia sin preferencia:** «de acuerdo, sin método predeterminado. Si no responde, se muestran avalancha y bola de nieve comparadas, y el motor ya calcula las dos. Deja la regla del catálogo para tasas desconocidas: avalancha no puede calcular esos intereses (rate_unknown), así que va el aviso. Y nunca se cambia el método solo.»
6. **Consecuencia de no pagar:** «de acuerdo. Así se decidió en B20-1 y en G3 (DG3-6): el orden por vencimiento y mora se queda, y la consecuencia es solo texto educativo en la 1.0.»
7. **Ruta:** «confirmada, GET /api/v1/budget-method/recommendation, y es el recomendador de presupuesto. Como B21-3 también cubre ahorro, deja escrito en el contrato si el ahorro va en la misma respuesta. Yo lo pondría ahí, como un bloque aparte, para no crear otra ruta. La deuda se queda en B20.»
8. **Datos que faltan:** «de acuerdo, flujo de caja provisional, sin cifras y diciendo qué falta. Es lo que pide la ficha de B21-1. No mostrar nada sería peor para quien apenas empieza.»
9. **Precedencia final** (segunda respuesta del 17-dic): «Sí, de acuerdo contigo: si el nivel very_high ya está confirmado, va obligaciones primero, aunque falten datos para el número libre. El dato que sí tenemos es justamente el que muestra el riesgo, así que no tiene sentido esconderlo detrás de un flujo de caja provisional.
   Para dejarlo cerrado en el contrato:
   Orden de precedencia: very_high confirmado por G2 → obligaciones primero. Después va el déficit del número libre → obligaciones primero. Si faltan datos y no hay very_high → flujo de caja provisional. Los demás casos siguen las reglas normales.
   Solo cuenta si está confirmado. Si G2 tampoco pudo calcular el nivel porque le faltan datos, vuelves al flujo de caja provisional. El nivel high (30 % a 50 %) no activa esta regla.
   La respuesta va marcada como provisional y dice qué falta para el número libre, sin mostrar esa cifra ni decir que hay capacidad.
   Escribe este caso en la lista de pruebas: very_high confirmado y número libre sin calcular → obligaciones primero, provisional, con lo que falta.»

**Además:**
- «Que todo el texto sea educativo («este método suele servir cuando…») y nunca «haz esto», para que no parezca consejo financiero personalizado.»
- «rulesVersion: "recomendador-1", igual que hace G3 con metodos-1».

**Corrección de planificación:** el análisis previo suponía que B17-2 y B17-3 eran de la versión 1.1. David aclaró que están en 1.0: B17-3 en S6 (Nicolás) y B17-2 en S8d (David). En ClickUp, el 17-dic, las dos tarjetas todavía aparecen en la lista «Versión 1.1 · 12-30 abr», aunque su texto dice «Adelantada a la beta». Ese desfase lo corrige quien administra ClickUp; este contrato sigue a David.

---

## 3. Entradas

El recomendador no lee la base de datos. Quien lo llama arma la entrada con estas fuentes, todas de **la misma persona** y del **mismo momento** [A: G3 R2, B03-1 R4].

| Entrada | Fuente | Campos que usa | Existe desde |
|---|---|---|---|
| `free` | `getFree` de B03-1 (`GET /api/v1/liquidity/free`) | `status`, `free`, `missing`, `rulesVersion` | Ya está en `develop` |
| `income` | `perfiles_financieros.tipo_ingreso` y las fuentes activas de `fuentes_ingreso` | `tipo_ingreso` (`fecha_fija` o `sin_fecha`); `frecuencia` de cada fuente | Ya existe |
| `diagnosis` | G2, `GET /api/v1/debts/diagnosis` (B20-15) | `paymentLevel`, `capacityStatus`, `missing`, `rulesVersion` | **S8b** |
| `emergencyFund` | G4, `GET /api/v1/savings/emergency-fund` (B22-5) | `fund.metaId`, `fund.currentStep`, `fund.steps`, `essential.missing`, `essential.warnings`, `rulesVersion` | **S7** |
| `saveFirstAvailable` | Si B17-2 está en el servidor | `true` o `false` | **S8d** |

**Disponibilidad [P].** La decide el servidor con lo que tiene desplegado, no con las fechas del plan: una ruta que todavía no existe es una fuente no disponible. Una fuente no disponible va en `unavailable` y **nunca** se interpreta como cero, «no» ni «insuficiente» (R5).

---

## 4. Definiciones

| Término | Qué significa aquí | Origen |
|---|---|---|
| **Déficit** | `free.status = "negative"` | [A] B03-1 R14 |
| **Cuotas muy altas confirmadas** | G2 está disponible y devuelve `paymentLevel = "very_high"` (`paymentRatio` ≥ 50 %). Si G2 no está o `paymentLevel` es `null`, no hay confirmación. `high` (30 % a 50 %) no cuenta | [David 2 y 9]; [A] G2 DG10 |
| **Ingreso irregular** | `tipo_ingreso = "sin_fecha"`, o alguna fuente activa con `frecuencia = "irregular"` | [P] |
| **Capacidad comprobada** | `diagnosis.capacityStatus = "surplus"` | [A] G2 DG13 |
| **Sin capacidad** | `diagnosis.capacityStatus` es `"even"` o `"short"` | [A] G2 DG13 |
| **Capacidad desconocida** | `diagnosis` no disponible, o `capacityStatus = null` | [P] |
| **Fondo insuficiente** | `fund.currentStep = 1`, o no hay fondo marcado (`fund.metaId = null`) y los escalones existen | [A] G4 R8 y §7 |
| **Fondo con primer escalón** | `fund.currentStep` es `3`, `6` o `"complete"`. G4 calcula el escalón actual como el primero de 1, 3 y 6 cuya meta todavía no se alcanza; el 1 se alcanza cuando lo ahorrado es mayor o igual que `fund.steps["1"]` (1 × gasto esencial). Ejemplo de G4 F08: 1.049.999 de 1.050.000 todavía es escalón 1. El recomendador no recalcula nada: lee `currentStep` | [A] G4 R8 |
| **Fondo desconocido** | `emergencyFund` no disponible, o `fund.steps = null`. G4 lo da así sin gasto esencial (`essential.missing` con `essential_expenses`) o con gasto esencial en 0 (`essential_zero`) | [A] G4 §7 |
| **`missing`** | Datos de la persona que faltan, con los códigos de su fuente: B03-1 (`income_type`, `balance`, `next_income_date`, `currency_unsupported`), G2 (`income`, `essential_expenses`) y G4 (`essential_expenses`). Reúne los de las fuentes que la regla necesitó, en ese orden (B03-1, G2, G4) y sin repetidos | [P], con códigos [A] |
| **`unavailable`** | Lo que el sistema todavía no tiene: `diagnosis`, `emergency_fund` o `save_first` | [P] |

`currency_unsupported` viene de B03-1 R5 y no siempre lo resuelve la persona (puede ser una meta compartida en otra moneda). Se copia igual, y el texto no le pide «completar» ese dato [P].

---

## 5. Reglas comunes (`recomendador-1`)

- **R1. Solo el servidor decide**, sin IA. La app muestra y no calcula [A: G3 R1].
- **R2. Gana la primera regla que se cumple** en cada bloque. Las tablas cubren todos los casos [P].
- **R3. Tres estados:** `recommended`, `provisional` (vale con lo que se sabe, y dice qué falta o qué no hay) y `no_recommendation` [P]. La app nunca muestra un `provisional` como definitivo [David 1].
- **R4. Sin cifras:** la respuesta no trae montos, porcentajes ni nombres [P; coherente con B03-1 R19 y G3 R11].
- **R5. Lo desconocido nunca es cero.** Si una fuente no está o un campo es `null`, la regla que lo necesita no se cumple, y lo que falta va en `missing` o `unavailable` [P; como G2: «Lo que no se sabe es `null`, nunca `0`»].
- **R6. Sin escrituras:** la ruta no escribe datos financieros ni de la persona. No crea métodos, metas, aportes ni elecciones [A: G3 R3 y R5]. La telemetría no sale del servidor: la manda la app (§10.1).
- **R7. Determinista:** la misma entrada da la misma salida, sin importar el orden de las listas [A: B21-3; como B03-1 R17].

---

## 6. Bloque de presupuesto

Métodos de G3: `cash_flow`, `envelopes` y `priority_obligations` [A].

| # | Condición | Estado | Método | Motivo [P] | Alternativa | Lección | Origen |
|---|---|---|---|---|---|---|---|
| B1 | Cuotas muy altas confirmadas (G2 `very_high`) | `recommended`; **`provisional`** si `free.status = "missing_data"` | `priority_obligations` | `payments_very_high` | `cash_flow` | L02 | [David 2 y 9]; G2 §16 #7 |
| B2 | `free.status = "negative"` | `recommended` | `priority_obligations` | `free_deficit` | `cash_flow` | L02 | [David 2 y 9] |
| B3 | `free.status = "missing_data"`, sin cuotas muy altas confirmadas | `provisional` | `cash_flow` | `missing_data` | `null` | L08 | [David 8 y 9]; ficha B21-1 |
| B4 | Ingreso irregular | `recommended` | `cash_flow` | `income_irregular` | `priority_obligations` | L09 | [H] |
| B5 | `ok`, `free.free` > 0, fecha fija y capacidad comprobada | `recommended` | `envelopes` | `stable_with_capacity` | `cash_flow` | `null` | [H] |
| B6 | `ok`, `free.free` > 0, fecha fija y capacidad desconocida | `provisional` | `envelopes` | `capacity_unknown` | `cash_flow` | `null` | [David 1] |
| B7 | Lo demás: `ok` con `free.free` = 0, o sin capacidad (`even` o `short`) | `recommended` | `cash_flow` | `no_margin` | `priority_obligations` | L08 | [P]: cierra la tabla |

**Notas.**
- **Precedencia** [David 9]: cuotas muy altas confirmadas (B1), después déficit (B2), después datos faltantes (B3) y luego las demás reglas.
- **B1 y B2 son independientes** [David 2]: B1 mira un mes flojo típico (G2) y B2 la plata de hoy (B03-1). No se restan ni se comparan (G2 §8) [A]. Si se cumplen las dos, gana B1 y el resultado es el mismo método.
- **B1 con número libre sin calcular** [David 9]: `provisional`, con el `missing` del número libre. No muestra cifras ni dice que haya capacidad: B1 no lee `capacityStatus`, y su texto (§12) no habla de capacidad.
- **Solo cuenta lo confirmado** [David 9]: si G2 no está, o no pudo calcular el nivel (`paymentLevel = null`), B1 no se cumple y, con `missing_data`, va B3. En ese caso `missing` también trae lo que le falta a G2. `high` no activa B1.
- **B3 va antes que B4 a B7** porque con `missing_data` B03-1 no entrega `free` ni `shortfall` (B03-1 R5; `free-number.logic.js`), y esas reglas no se pueden evaluar [A].
- **B4 no calcula nada aparte:** el libre ya es conservador. No suma ingresos futuros (B03-1 R11) y, sin fecha, el horizonte va a fin de mes (B03-1 R6) [A].
- **B6** lleva `unavailable: ["diagnosis"]` si G2 no existe. Si G2 existe y `capacityStatus` es `null`, copia el `missing` de G2 (`income` o `essential_expenses`) [David 1].
- **Sin presupuestos creados** la regla no cambia: un sobre es un presupuesto de G3, y el texto lo explica [A].

---

## 7. Bloque de ahorro

Es un **destino** sugerido, no un método de G3. Acciones [P]: `emergency_fund`, `save_first` y `none`. El campo `actionAvailable` es **solo disponibilidad técnica**: dice si la función que haría falta existe en el servidor (G4 para el fondo, B17-2 para págate primero). **No** dice que la persona tenga capacidad para ahorrar; eso lo dicen `status`, `missing` y `unavailable`. Si es `false`, la app solo muestra la explicación o la lección y **no** ofrece activar nada. Con acción `none` siempre es `false` [P].

| # | Condición | Estado | Acción | `actionAvailable` | Motivo [P] | Lección | Origen |
|---|---|---|---|---|---|---|---|
| S1 | `free.status = "missing_data"` | `no_recommendation` | `none` | `false` | `missing_data` | `null` | [P]: no se sabe si hay faltante, y con faltante no se sugiere ahorrar (B21-3) |
| S2 | `free.status = "negative"` | `no_recommendation` | `none` | `false` | `free_deficit` | `null` | [A] B21-3 |
| S3 | `free.free` = 0 | `no_recommendation` | `none` | `false` | `no_free_money` | `null` | [H] «Sin capacidad → nada» |
| S4 | Sin capacidad (`even` o `short`) | `no_recommendation` | `none` | `false` | `no_capacity` | `null` | [H]; [A] G2 |
| S5 | Fondo desconocido | `provisional` | `emergency_fund` | `true` si G4 está desplegado; si no, `false` | `emergency_fund_unknown` | `null` | [David 3] + [P] |
| S6 | Fondo insuficiente | `recommended` con capacidad comprobada; si no, `provisional` | `emergency_fund` | `true` | `emergency_fund_first_step` | `null` | [David 3] |
| S7 | Fondo con primer escalón y `saveFirstAvailable = true` | `recommended` con capacidad comprobada; si no, `provisional` | `save_first` | `true` | `save_first` | L19 | [David 3] + [H] |
| S8 | Fondo con primer escalón y `saveFirstAvailable = false` | `provisional` | `save_first` | **`false`** | `save_first_lesson_only` | L19 | [David 3] |

**Notas.**
- **La tabla cubre todo.** Si no se cumple ninguna de S1 a S4, el libre es positivo y no hay capacidad negativa conocida. Entonces el fondo solo puede ser desconocido (S5), insuficiente (S6) o con primer escalón (S7 o S8).
- **Capacidad desconocida** (G2 no existe, o `capacityStatus = null`): S6 y S7 salen `provisional`, con `unavailable: ["diagnosis"]` o con el `missing` de G2. Ninguna sugerencia de ahorro sale definitiva sin comprobar la capacidad del mes [P, por analogía con David 1].
- **S5 no es S6.** No conocer el fondo no quiere decir que sea insuficiente [P]. S5 lleva `unavailable: ["emergency_fund"]` (G4 no existe), el `missing` de G4 (`essential_expenses`) o el aviso `essential_zero` [A: G4 §7].
- **Págate primero solo se activa con B17-2.** Con `saveFirstAvailable = false`, el resultado es S8: `actionAvailable: false`, `unavailable: ["save_first"]`, la lección L19 y ningún texto que invite a activarlo [David 3]. El orden entre B22-4 (S8c) y B17-2 (S8d) lo revisa David [David 3].
- **«Deuda cara» no existe en `recomendador-1`.** Entra con tasas (B20-17) y un umbral aprobado, y sube la versión [David 4].
- **G4 R14** deja a B21-1 el destino sugerido; esta tabla lo fija [David 3].

---

## 8. Deuda: cómo presenta el simulador los métodos (B21-2)

**La deuda se queda en B20** [David 7] y no va en la ruta de §10. B21-2 usa estas reglas dentro de la respuesta del simulador, en `recommendation`, el campo que B20-1 reserva [A: B20-1 §4]. Solo leen los escenarios del motor: no cambian ningún cálculo.

**`extra` no prueba capacidad [P].** Es lo que la persona **escribe** para simular, y el resultado vale solo si lo mantiene (B20-1 §6, regla 9) [A]. La capacidad comprobada solo sale de G2, y el número libre tiene que estar calculado (`ok`). Con capacidad desconocida o número libre en `missing_data`, D5 y D6 salen `provisional`, con lo que falta en `missing` o `unavailable`.

| # | Condición | Estado | Resultado | Motivo [P] | Origen |
|---|---|---|---|---|---|
| D1 | No hay deudas simulables | `no_recommendation` | — | `no_debts` | [P] |
| D2 | `extra` = 0 | `recommended` | `order_obligations`: el orden por vencimiento, sin abonos | `no_surplus` | [A] B21-2 |
| D3 | `free.status = "negative"`, o sin capacidad (`even` o `short`) | `recommended` | `order_obligations` | `free_deficit` o `no_capacity` | [A] B21-2 + [H] «nunca abonos sin capacidad» |
| D4 | Hay preferencia («ver avances» o «menos intereses») y alguna deuda simulada con tasa `unknown` | **`provisional`** | `snowball`, con aviso `rate_unknown` | `rate_unknown` | [David 5]; [H] |
| D5 | Preferencia «ver avances» | `recommended` solo con capacidad comprobada y número libre `ok`; si no, `provisional` | `snowball` | `preference_progress` | [H] |
| D6 | Preferencia «menos intereses», tasas conocidas | `recommended` solo con capacidad comprobada y número libre `ok`; si no, `provisional` | `avalanche` | `preference_interest` | [H] |
| D7 | Sin preferencia | `no_recommendation` | Sin método. Se muestran las dos opciones comparadas; con alguna tasa `unknown`, con el aviso `rate_unknown` | `no_preference` | [David 5] |

**Por qué D4 solo aplica con preferencia** [David 5]: sin preferencia no hay método predeterminado, tampoco con tasas desconocidas. Ahí va D7, y la regla del catálogo para tasas desconocidas se cumple con el aviso `rate_unknown`.

**Viabilidad comparada (siempre que haya deudas simulables) [P].** El resultado trae `options` con `avalanche` y `snowball`. De cada una copia del escenario del motor:
- `finished`: `limits` vacío;
- `limits`: el código si no terminó (`horizon_exceeded`, `balance_limit_exceeded` o `amount_limit_exceeded`);
- `interestComplete`.

Así se ve si un escenario no termina o si sus intereses están incompletos, **sin cambiar el método por eso** [David 5: «nunca se cambia el método solo»].
- **Una opción con `finished: false` nunca se presenta como viable.** Su texto dice que, con ese `extra`, el escenario no termina dentro de lo que el simulador calcula (§12), y lleva el aviso `scenario_not_finished`.
- Si el método de D4, D5 o D6 no terminó, el estado pasa a `provisional` con ese aviso. El método no cambia.
- Si ninguna de las dos termina, ninguna se presenta como viable.

**Notas.**
- `negative_amortization` e `interest_only`: el aviso del motor va siempre junto a esa deuda [A: B20-1 §6]. Si el método indicado (D4, D5 o D6) deja una deuda con `negative_amortization` después de otras, el texto dice que mientras tanto esa deuda sigue creciendo [A: B20-1 §6, «Para B21-1»; caso C03].
- **Se retira la regla del catálogo de tasas parecidas** («±3 puntos E.A. → bola de nieve»): sería un método predeterminado, y David decidió que no lo hay [David 5].
- **Nunca** se dice cuánto «ahorra» un método [A: B20-1 §4 y §6].
- La preferencia es un parámetro opcional de la consulta, no un dato guardado [P].

---

## 9. La consecuencia de no pagar

[David 6]; G3 DG3-6 y R8; B20-1 §3.9.
- **El orden no cambia:** lo vencido primero, después lo que vence antes y al final lo que no tiene fecha.
- **La consecuencia solo aparece como texto educativo** en `priority_obligations` y `order_obligations` (§12).
- Usarla para ordenar exigiría guardar de qué tipo es cada deuda y cada pago fijo. Sería otra tarjeta y otra versión [P].

---

## 10. API

### 10.1 Ruta
`GET /api/v1/budget-method/recommendation` [David 7; prefijo de G3 §7.1].
- **Sin parámetros.** Responde por la persona del token. `requireAuth`: sin token o con token vencido, 401. Un `userId` en la URL no cambia nada [A: como B03-1 R18].
- **`Cache-Control: private, no-store`** en 200, 401 y 500 [A: como B03-1 R18 y G3 §7.1].
- **Sin escrituras (R6).** La elección y `version_recomendador` se guardan solo cuando la persona usa `PUT /api/v1/budget-method` (G3 R4) [A].
- **Errores:**
  - Si falla la lectura del número libre: 500 `INTERNAL_ERROR`, sin cifras [A: B03-1 R20 y G3 §8].
  - Si falla una fuente que sí está disponible (G2 o G4): también 500. Una falla no es lo mismo que «no disponible» [P].
- **Telemetría:** el servidor no la manda. La app envía `budget_method_recommended` con el método como único parámetro (B21-4: eventos «sin montos»; CONTRATOS §7) [A]. Para el bloque de ahorro no hay evento de recomendación en §7, y no se inventa ninguno [P].

### 10.2 Respuesta [P]

| Campo | Tipo | ¿Puede ser `null`? | Valores |
|---|---|---|---|
| `rulesVersion` | texto | no | `"recomendador-1"` |
| `sources.free` | texto | no | Versión de B03-1, por ejemplo `"libre-1.2"` |
| `sources.diagnosis` | texto | sí | Versión de G2, o `null` si no está |
| `sources.emergencyFund` | texto | sí | Versión de G4, o `null` si no está |
| `budget.status` | enumerado | no | `recommended`, `provisional` |
| `budget.method` | enumerado | no | `cash_flow`, `envelopes`, `priority_obligations` |
| `budget.rule` | texto | no | `B1` a `B7` |
| `budget.reason` | enumerado | no | §11 |
| `budget.alternative` | enumerado | sí | Un método de G3, o `null` |
| `budget.missing`, `budget.unavailable` | lista | no (puede ir vacía) | §11 |
| `budget.lesson` | texto | sí | Id de lección de CONTRATOS §5.1, o `null` |
| `savings.status` | enumerado | no | `recommended`, `provisional`, `no_recommendation` |
| `savings.action` | enumerado | no | `emergency_fund`, `save_first`, `none` |
| `savings.actionAvailable` | booleano | no | |
| `savings.rule` | texto | no | `S1` a `S8` |
| `savings.reason` | enumerado | no | §11 |
| `savings.missing`, `savings.unavailable`, `savings.warnings` | lista | no (puede ir vacía) | §11 |
| `savings.lesson` | texto | sí | Id de lección, o `null` |

El bloque de presupuesto siempre trae un método (B1 a B7), nunca `no_recommendation` [David 8].

### 10.3 Ejemplos [P]

**Enero (S6): ingreso con fecha fija, libre positivo, sin G2 ni G4**

```json
{
  "rulesVersion": "recomendador-1",
  "sources": { "free": "libre-1.2", "diagnosis": null, "emergencyFund": null },
  "budget": {
    "status": "provisional", "method": "envelopes", "rule": "B6", "reason": "capacity_unknown",
    "alternative": "cash_flow", "missing": [], "unavailable": ["diagnosis"], "lesson": null
  },
  "savings": {
    "status": "provisional", "action": "emergency_fund", "actionAvailable": false, "rule": "S5",
    "reason": "emergency_fund_unknown", "missing": [], "unavailable": ["diagnosis", "emergency_fund"],
    "warnings": [], "lesson": null
  }
}
```

**Faltan datos del número libre, sin cuotas muy altas confirmadas**

```json
{
  "rulesVersion": "recomendador-1",
  "sources": { "free": "libre-1.2", "diagnosis": null, "emergencyFund": null },
  "budget": {
    "status": "provisional", "method": "cash_flow", "rule": "B3", "reason": "missing_data",
    "alternative": null, "missing": ["income_type"], "unavailable": [], "lesson": "L08"
  },
  "savings": {
    "status": "no_recommendation", "action": "none", "actionAvailable": false, "rule": "S1",
    "reason": "missing_data", "missing": ["income_type"], "unavailable": [], "warnings": [], "lesson": null
  }
}
```

**Cuotas muy altas confirmadas y número libre sin calcular** [David 9]

```json
{
  "rulesVersion": "recomendador-1",
  "sources": { "free": "libre-1.2", "diagnosis": "diagnostico-1", "emergencyFund": "ahorro-1" },
  "budget": {
    "status": "provisional", "method": "priority_obligations", "rule": "B1", "reason": "payments_very_high",
    "alternative": "cash_flow", "missing": ["next_income_date"], "unavailable": [], "lesson": "L02"
  },
  "savings": {
    "status": "no_recommendation", "action": "none", "actionAvailable": false, "rule": "S1",
    "reason": "missing_data", "missing": ["next_income_date"], "unavailable": [], "warnings": [], "lesson": null
  }
}
```

**Febrero, todo disponible: capacidad comprobada y fondo con primer escalón, pero B17-2 todavía sin desplegar**

```json
{
  "rulesVersion": "recomendador-1",
  "sources": { "free": "libre-1.2", "diagnosis": "diagnostico-1", "emergencyFund": "ahorro-1" },
  "budget": {
    "status": "recommended", "method": "envelopes", "rule": "B5", "reason": "stable_with_capacity",
    "alternative": "cash_flow", "missing": [], "unavailable": [], "lesson": null
  },
  "savings": {
    "status": "provisional", "action": "save_first", "actionAvailable": false, "rule": "S8",
    "reason": "save_first_lesson_only", "missing": [], "unavailable": ["save_first"], "warnings": [], "lesson": "L19"
  }
}
```

---

## 11. Códigos [P]

| Grupo | Valores |
|---|---|
| `status` | `recommended`, `provisional`, `no_recommendation` |
| `budget.reason` | `missing_data`, `free_deficit`, `payments_very_high`, `income_irregular`, `stable_with_capacity`, `capacity_unknown`, `no_margin` |
| `savings.reason` | `missing_data`, `free_deficit`, `no_free_money`, `no_capacity`, `emergency_fund_unknown`, `emergency_fund_first_step`, `save_first`, `save_first_lesson_only` |
| `savings.warnings` | `essential_zero` (copiado de G4) |
| `missing` | `income_type`, `balance`, `next_income_date`, `currency_unsupported` (B03-1); `income`, `essential_expenses` (G2 y G4) |
| `unavailable` | `diagnosis`, `emergency_fund`, `save_first` |
| Deuda: `reason` | `no_debts`, `no_surplus`, `free_deficit`, `no_capacity`, `rate_unknown`, `preference_progress`, `preference_interest`, `no_preference` |
| Deuda: `warnings` | `rate_unknown`, `scenario_not_finished`, más los avisos del motor |

---

## 12. Textos educativos [P]

Regla [David]: «este método suele servir cuando…», nunca «haz esto», y sin promesas. Ningún texto usa formas imperativas. La redacción final la revisa David y la muestra la app (B21-4).

| Motivo | Texto |
|---|---|
| `missing_data` | «Con lo que sabemos, el flujo de caja suele ser un buen punto de partida. Falta: [dato]. La elección es tuya.» |
| `free_deficit` | «Cuando la plata de hoy no alcanza para lo que viene, ordenar las obligaciones suele ayudar a ver qué se cubre primero. La elección es tuya.» |
| `payments_very_high` | «Cuando las cuotas se llevan la mitad del ingreso o más, este método suele servir para ver los pagos en orden. La elección es tuya.» |
| `payments_very_high`, provisional (B1 con número libre sin calcular) | «Cuando las cuotas se llevan la mitad del ingreso o más, este método suele servir para ver los pagos en orden. Para completar el panorama falta: [dato]. La elección es tuya.» (sin cifras y sin hablar de capacidad) [David 9] |
| `income_irregular` | «Cuando la plata no llega en fechas fijas, el flujo de caja suele servir porque mira solo lo que ya tienes. La elección es tuya.» |
| `stable_with_capacity` | «Cuando el ingreso llega en fechas fijas y sobra algo cada mes, los sobres suelen servir para repartirlo por categorías. La elección es tuya.» |
| `capacity_unknown` | «Los sobres suelen servir cuando sobra algo cada mes. Todavía no tenemos cómo comprobarlo, así que esta sugerencia es provisional. La elección es tuya.» |
| `no_margin` | «Cuando el margen es justo, el flujo de caja suele servir para ver cuánto queda por día. La elección es tuya.» |
| `emergency_fund_unknown` | «Un fondo para imprevistos suele ser el primer destino del ahorro. Todavía no sabemos cuánto llevas en el tuyo, así que esta sugerencia es provisional.» |
| `emergency_fund_first_step` | «Un fondo para imprevistos suele ser el primer destino del ahorro. El primer paso es reunir el equivalente a un mes de gastos esenciales.» |
| `save_first` | «Apartar apenas entra la plata suele ayudar a que el ahorro no dependa de lo que sobre.» |
| `save_first_lesson_only` | «Apartar apenas entra la plata es una idea que se explica en esta lección.» (abre L19 y no ofrece activar nada) |
| Deuda que crece y queda después de otras (`negative_amortization`) | «Con lo que se paga hoy, esta deuda sigue creciendo mientras se pagan las que van antes.» |
| Deuda, opción con `scenario_not_finished` | «Con este monto extra, este escenario no termina dentro de lo que el simulador alcanza a calcular.» |
| Consecuencia (en `priority_obligations` y `order_obligations`) | «Algunos pagos atrasados pueden traer consecuencias, como el corte de un servicio o un reporte en el historial de crédito. Esas consecuencias cambian de un pago a otro.» [David 6] |

No se usan: «deberías», «tienes que», «revisa», «haz», «tómalo», «garantizado», «vas a ahorrar» [A: riesgo de consejo de B21-1; G3 R-5].

---

## 13. Versionado
- **`rulesVersion: "recomendador-1"`** en toda respuesta [David].
- **Sube la versión** con cualquier cambio de regla, orden, umbral o definición, y con la entrada de «deuda cara» [David 4]. También si una fuente cambia de forma que altere el resultado.
- **No sube la versión** cuando llega una fuente ya prevista (G2, G4 o B17-2): sus reglas ya están escritas en esta versión, y lo que cambia es `sources` y `unavailable` [P].
- **Tampoco sube** por un texto educativo que no cambia el sentido [P].
- Al elegir el método recomendado se guarda `version_recomendador` (G3 R4) [A].

---

## 14. Matriz de casos de prueba [P]

«Libre» es la respuesta de `getFree`. «G2 no» = diagnóstico no disponible.

**Presupuesto (20 casos)**

| Caso | Libre | Ingreso | G2 | Sale |
|---|---|---|---|---|
| RB01 | `missing_data` (`income_type`) | — | no | B3: `cash_flow` provisional, con `income_type` en `missing` |
| RB02 | `missing_data` | `sin_fecha` | no | B3 gana a B4 |
| RB03 | `missing_data` (`next_income_date`) | fecha fija | `very_high` | **B1: `priority_obligations` provisional, con `next_income_date` en `missing`, alternativa `cash_flow`** (caso pedido por David) |
| RB04 | `missing_data` (`currency_unsupported`) | fecha fija | no | B3, con `currency_unsupported` en `missing` |
| RB05 | `missing_data` (`income_type`) | — | `high` | B3: `high` no activa B1 |
| RB06 | `missing_data` (`income_type`) | — | disponible, `paymentLevel = null` (falta `income`) | B3, con `income_type` e `income` en `missing` |
| RB07 | `negative` | fecha fija | no | B2 |
| RB08 | `negative` | irregular | `surplus` | B2 gana a B4 (déficit con capacidad positiva) |
| RB09 | `negative` | fecha fija | `very_high` | B1, `recommended` (gana a B2; mismo método) |
| RB10 | `ok`, libre > 0 | fecha fija | `very_high`, `surplus` | B1, `recommended` |
| RB11 | `ok` | fecha fija | `paymentRatio` 0,5000 (`very_high`) | B1: el 50 % exacto cuenta |
| RB12 | `ok`, libre > 0 | fecha fija | `paymentRatio` 0,4999 (`high`), `surplus` | B5 |
| RB13 | `ok`, libre > 0 | `sin_fecha` | no | B4 |
| RB14 | `ok`, libre > 0 | fecha fija, con una fuente `irregular` | no | B4 |
| RB15 | `ok`, libre > 0 | fecha fija | `surplus` | B5 |
| RB16 | `ok`, libre > 0 | fecha fija | no | B6, con `diagnosis` en `unavailable` |
| RB17 | `ok`, libre > 0 | fecha fija | disponible, `capacityStatus = null` (falta `essential_expenses`) | B6, con `essential_expenses` en `missing` |
| RB18 | `ok`, libre > 0 | fecha fija | `short` | B7 (libre positivo, capacidad negativa) |
| RB19 | `ok`, libre > 0 | fecha fija | `even` | B7 |
| RB20 | `ok`, libre 0 | fecha fija | no | B7 |

**Ahorro (15 casos)**

| Caso | Entrada | Sale |
|---|---|---|
| RS01 | `missing_data` | S1 |
| RS02 | `negative` | S2 |
| RS03 | `ok`, libre 0 | S3 |
| RS04 | Libre > 0, G2 `short` | S4 |
| RS05 | Libre > 0, G2 `even` | S4 |
| RS06 | Libre > 0, sin G2 ni G4 | S5, `actionAvailable: false`, con `diagnosis` y `emergency_fund` en `unavailable` |
| RS07 | Libre > 0, G2 `surplus`, G4 sin gasto esencial (`steps = null`, falta `essential_expenses`) | S5, con `essential_expenses` en `missing` |
| RS08 | Libre > 0, G2 `surplus`, G4 con gasto esencial en 0 (`essential_zero`) | S5, con aviso `essential_zero` |
| RS09 | Libre > 0, G2 `surplus`, sin fondo marcado (`fund.metaId = null`, con escalones) | S6, `recommended` |
| RS10 | Libre > 0, G2 `surplus`, ahorrado 1.049.999 con `steps["1"]` = 1.050.000 (`currentStep = 1`, G4 F08) | S6 |
| RS11 | Igual que RS10, pero sin G2 | S6 `provisional`, con `diagnosis` en `unavailable` |
| RS12 | Libre > 0, G2 `surplus`, ahorrado 1.050.000 (`currentStep = 3`, G4 F02), B17-2 disponible | S7 |
| RS13 | Igual que RS12, sin B17-2 | S8: `actionAvailable: false`, con `save_first` en `unavailable`, L19 |
| RS14 | Libre > 0, G2 desplegado con `capacityStatus = null` (falta `essential_expenses`), `currentStep = 1` | S6 `provisional`, con `essential_expenses` en `missing`, `actionAvailable: true` (disponibilidad técnica, no capacidad) |
| RS15 | `missing_data` y G2 `very_high` | S1 (el presupuesto sale por B1; el ahorro no sugiere nada) |

**Deuda, B21-2 (18 casos)**

| Caso | Entrada | Sale |
|---|---|---|
| RD01 | Sin deudas simulables | D1 |
| RD02 | `extra` 0 | D2 |
| RD03 | `extra` > 0 y libre `negative` | D3, motivo `free_deficit` |
| RD04 | `extra` > 0 y G2 `short` | D3, motivo `no_capacity` |
| RD05 | `extra` > 0, G2 no disponible, preferencia «menos intereses» | D6 `provisional` (`extra` no prueba capacidad) |
| RD06 | Una tasa `unknown`, preferencia «menos intereses» | D4: `snowball` provisional, aviso `rate_unknown` |
| RD07 | Preferencia «ver avances», G2 `surplus`, libre `ok`, escenarios terminan | D5 `recommended` |
| RD08 | Preferencia «menos intereses», tasas conocidas, G2 `surplus`, libre `ok`, escenarios terminan | D6 `recommended` |
| RD09 | Sin preferencia, tasas distintas | D7: las dos opciones, sin método |
| RD10 | Sin preferencia, tasas parecidas | D7 (ya no existe la regla de ±3 puntos) |
| RD11 | Sin preferencia; avalancha termina y bola de nieve da `horizon_exceeded` | D7: `options` muestra las dos con su estado; bola de nieve con `scenario_not_finished` y sin presentarse como viable |
| RD12 | Varias deudas en `negative_amortization` | Aviso del motor en cada una; `scenario_not_finished` si el escenario indicado no terminó |
| RD13 | `extra` > 0, libre `missing_data`, G2 `surplus`, preferencia «menos intereses» | D6 `provisional`, con lo que falta del número libre en `missing` |
| RD14 | G2 desplegado con `capacityStatus = null`, libre `ok`, preferencia «ver avances» | D5 `provisional`, con el `missing` de G2 |
| RD15 | Sin preferencia; ninguno de los dos escenarios termina | D7: ninguna opción se presenta como viable; `scenario_not_finished` en las dos |
| RD16 | Preferencia «ver avances», G2 `surplus`, libre `ok`; bola de nieve da `balance_limit_exceeded` | D5 `provisional` con `scenario_not_finished`; el método sigue siendo `snowball` |
| RD17 | Sin preferencia y una tasa `unknown` | D7: las dos opciones, sin método, con aviso `rate_unknown` (D4 no aplica) |
| RD18 | Caso C03 del motor (`gota` en `negative_amortization`, `amigo` sin tasa), preferencia «ver avances» | D4: `snowball` provisional; el texto dice que `gota` sigue creciendo mientras se paga `amigo` |

**Generales (11 casos)**

| Caso | Qué se comprueba |
|---|---|
| RG01 | La misma entrada da la misma salida, también con las listas en otro orden |
| RG02 | Ninguna respuesta trae montos, porcentajes ni nombres |
| RG03 | La ruta no escribe: se cuentan las filas de métodos, metas, aportes y movimientos antes y después |
| RG04 | La ruta no cambia el método activo de la persona |
| RG05 | Sin token, 401; con un `userId` ajeno en la URL, se ignora |
| RG06 | Una persona no ve datos de otra (aislamiento por token) |
| RG07 | `no-store` en 200, 401 y 500 |
| RG08 | Si falla el número libre: 500 sin cifras |
| RG09 | Si falla G2 o G4 estando disponibles: 500 sin cifras |
| RG10 | Una fuente no disponible va en `unavailable`, nunca como cero ni «no» |
| RG11 | Ningún texto de §12 usa formas imperativas ni promesas (revisión de texto) |

**Total: 64 casos** (20 + 15 + 18 + 11).

---

## 15. Dependencias y fechas

| Pieza | Sprint | Mientras no esté |
|---|---|---|
| B21-3: esta ruta, presupuesto y ahorro | S6 (12-15 ene) | — |
| B17-3: elegir cuánto apartar (Nicolás) | S6 | — |
| B22-5: fondo de emergencia (G4) | S7 (18-22 ene) | S5, con `emergency_fund` en `unavailable` |
| B20-15: diagnóstico (G2) | S8b (1-5 feb) | B1 no se cumple; B6, S6, S7, D5 y D6 salen provisionales |
| B21-4: pantalla para elegir (César) | S8b | — |
| B22-4: págate primero (David) | S8c | Su orden frente a B17-2 lo revisa David [David 3] |
| B21-6: métodos en el servidor | S8c | — |
| B17-2: apartar primero en el servidor (David) | S8d | S8: solo la lección L19 |
| B21-2: deuda en el simulador | S8d | — |
| B20-17: tasas | Sin sprint | «Deuda cara» no existe [David 4]; D4 se cumple a menudo |

---

## 16. Pendientes

1. **ClickUp:** B17-2 y B17-3 siguen en la lista «Versión 1.1». Lo corrige quien administra ClickUp.
2. **Propuestas técnicas [P]:** los códigos, los campos y su forma (§10.2 y §11), `actionAvailable`, `options` de deuda, los 500 por falla de G2 o G4 y la definición de «ingreso irregular». Van en este PR como propuesta, y las revisa David.

---

## 17. Referencias
- **Tarjetas:** B21-1, B21-3, B21-2, B21-4 (eventos en la app), B21-6, B17-2, B17-3, B22-4, B22-5, B20-15 y B20-17 (ClickUp, Rinde 1.0 · Plan v3.3).
- **Contratos y catálogos v3.3:** §3 (recomendadores v1), §3.1 (métodos de 1.0), §5.1 (lecciones de la beta), §5.2 (posteriores) y §7 (eventos). [Drive](https://docs.google.com/document/d/135PusDnaysmNmtagY7QgKvhZ6z4K92yiw97SnN1SFuM).
- **G3 V1.1** (métodos, aprobado el 13-dic): §1, §2.2, R1 a R5, R8, R11, R12, §7.1, §8, §16 (R-5) y DG3-1 y DG3-6. [Drive](https://docs.google.com/document/d/19KAEbVTauUj3ypLnyogKdXkBE7N7McA1OK2NHhMgsIE).
- **B03-1 V1.2** (número libre, aprobado el 12-dic): R4, R5, R6, R11, R14, R17, R18, R19 y R20. [Drive](https://docs.google.com/document/d/1mpQne5Sbkn3XTAfNkfffYsca5x5gbq3owj_J9RRMQSc). Código: `backend/src/services/free-number.logic.js` y `free-number.service.js`.
- **G2 V1.1** (diagnóstico, aprobado el 13-dic; adjunto en B20-15): §4, §5.3, §5.4 (DG10 a DG12), §5.5 (DG13), §6, §8 y §16 #7.
- **G4 V1.1** (ahorro, aprobado el 13-dic; adjunto en B22-5): §4, R7, R8 (escalones y `currentStep`), R14, §7 («sin fondo marcado», `essential_zero`) y casos F01, F02 y F08.
- **B20-1 V2.2** (motor de deuda, aprobado): `docs/contratos/motor-deuda.md` §3.5, §3.6, §3.9, §4 y §6.
