# Contrato · Eventos de métodos, deuda, agente y Premium, y cómo se cuenta cada meta (B25-1)

| | |
|---|---|
| **Tarjeta** | [B25-1](https://app.clickup.com/t/1dfvykj2q34) · Felipe |
| **Amplía** | `ml/docs/catalogo_eventos.md` (E0-8). Sus secciones 1 a 4 valen aquí igual: nada antes del permiso, lista cerrada y nada privado |
| **Lo usan** | B25-4 y B25-6 (panel CEO), B15-15 (retención), B24-8 (decisión de lanzar) y las tarjetas que envían cada evento (secciones 2 a 5) |
| **Aprueba** | David |
| **Estado** | V1.0 · 30-dic-2026. Queda vigente cuando David lo aprueba y se fusiona su PR |

Los nombres de los eventos y las metas salen de «Contratos y catálogos Rinde 1.0 v3.3», §7. Este contrato
agrega **cuándo** se dispara cada evento, **qué** puede llevar y **cómo** se calcula cada meta de la beta.

---

## 1. Reglas de los 34 eventos

1. **Solo salen con el permiso encendido** («Ayúdanos a mejorar Rinde») y con cuenta. Un invitado, el modo
   demostración y una versión de depuración no envían nada.
2. **Se envían cuando pasó de verdad.** Si depende del servidor, después de su respuesta correcta. Si no hay
   red o la respuesta es dudosa, no se envía nada.
3. **Una repetición no es otro evento.** Reintentar, refrescar o reabrir no vuelve a enviarlo. La app guarda en
   el teléfono la marca de lo que ya envió; los ids que use para eso **nunca** se envían.
4. **No hay parámetros nuevos.** Solo `metodo` y `pantalla`, con los valores de estas tablas. `ambiente`,
   `plataforma` y `version_app` los agrega la capa sola.
5. **Nunca** van montos, tasas, fechas de pago, nombres de deudas o metas, categorías, el resultado de un
   cálculo, el motivo que alguien escribió ni ids.
6. Lo que pasa en el servidor o en WhatsApp no se envía a Firebase: se cuenta en nuestra base.

**Valores nuevos de `metodo`:**

| Grupo | Valores | De dónde salen |
|---|---|---|
| Presupuesto | `cash_flow`, `envelopes`, `priority_obligations` | G3 V1.1 |
| Ahorro | `goals`, `emergency_fund`, `pay_yourself_first` | G4 V1.1, R17 |
| Deuda, recomendado | `avalanche`, `snowball` | `recomendador.md` §8 |
| Deuda, elegido | `avalanche`, `snowball`, `current` (seguir como va) | B20-7 V1.1, D11 |
| Agente | `preparar_movimiento`, `preparar_presupuesto` (qué acción preparó) | B23-1 V1.1 |

---

## 2. Métodos (12 eventos)

| Evento | Cuándo se envía | Parámetros | Sin duplicar | Lo envía |
|---|---|---|---|---|
| `budget_method_recommended` | Se ve la tarjeta con un método recomendado, definitivo o provisional. Si no hay recomendación, no se envía | `metodo` (presupuesto) | Una vez por método y día | B21-4 |
| `budget_method_explained` | Abre el «por qué» o la explicación de un método | `metodo` (presupuesto) | Una vez por método y día | B21-4 |
| `budget_method_selected` | El servidor confirma el **primer** método de la cuenta | `metodo` (presupuesto) | Una sola vez por cuenta | B21-4 |
| `budget_method_changed` | El servidor confirma un método **distinto** al que tenía | `metodo` (el nuevo) | Uno por cambio. Elegir el mismo o ver la vista previa no envía nada | B21-4 |
| `savings_method_selected` | El servidor confirma que activó «apartar primero» (`pay_yourself_first`), que marcó su fondo de emergencia (`emergency_fund`) o que creó su primera meta de ahorro que no es el fondo (`goals`) | `metodo` (ahorro) | Uno por activación. Cambiar el valor a apartar o la meta no lo repite | B17-3 y B22-6 |
| `debt_method_recommended` | El simulador muestra un método recomendado, definitivo o provisional. Si solo dice «primero lo que vence» o no hay preferencia, no se envía | `metodo` (deuda, recomendado) | Una vez por método y día | B20-6; con la regla de B21-2 |
| `debt_method_selected` | En el simulador, toca elegir uno de los tres caminos | `metodo` (deuda, elegido) | Uno por elección distinta en la misma visita | B20-6 |
| `budget_created` | El servidor confirma un presupuesto nuevo. Editar no cuenta; repetir los del mes pasado cuenta como uno, si creó alguno | `pantalla` | Uno por acción | **Falta ficha** (sección 8) |
| `budget_reviewed` | Abre sus presupuestos del mes, ya cargaron y hay al menos uno. Vacío, cargando o con error no cuenta | `pantalla` (`presupuestos`, `presupuestos_detalle`) | Una vez por día | **Falta ficha** |
| `financial_goal_created` | El servidor confirma una meta **personal** nueva. Una vaca compartida no cuenta | `pantalla` | Uno por meta | **Falta ficha** |
| `debt_reviewed` | Abre el diagnóstico de sus deudas y ya cargó | Ninguno (decisión 2) | Una vez por día | B20-16 |
| `payment_reviewed` | Abre sus pagos o el calendario, ya cargaron y hay al menos un pago | `pantalla` (`mi_plata_pagos`, `calendario`) | Una vez por día | **Falta ficha** |

---

## 3. Deuda (8 eventos)

Todos hablan de lo que la persona **debe**. Lo que le deben a ella («Me deben») no envía ninguno.

| Evento | Cuándo se envía | Parámetros | Sin duplicar | Lo envía |
|---|---|---|---|---|
| `debt_scenario_compared` | El simulador muestra los caminos ya calculados. Si no se pudo estimar ninguno, no se envía | Ninguno | Una vez por visita, aunque mueva el pago adicional | B20-6 |
| `debt_plan_created` | Llega al resumen «revisa tu plan», con método y pago adicional, **antes** de activarlo. Aún no hay nada guardado | `metodo` (deuda, elegido) | Una vez por visita | B20-8 |
| `debt_plan_activated` | El servidor confirma que guardó el plan (`POST /debts/plans`) | `metodo` (deuda, elegido) | Uno por plan. La repetición de la misma petición no cuenta | B20-8 |
| `debt_payment_recorded` | El servidor confirma un pago a una deuda hecho **desde la app**: un abono, o saldarla con pago | `pantalla` | Uno por pago. Editarlo o borrarlo no envía nada | **Falta ficha** |
| `debt_plan_reviewed` | Abre el seguimiento de su plan activo y ya cargó | `metodo` (deuda, elegido) | Una vez por día | B20-8 |
| `debt_plan_recalculation_proposed` | La app muestra la propuesta de recalcular | Ninguno | Una por propuesta. Mientras no decida, es la misma | B20-8 |
| `debt_plan_updated` | El servidor confirma la versión nueva (`/confirm`). «Seguir igual» no envía nada | `metodo` (el de la versión nueva) | Uno por versión | B20-8 |
| `debt_completed` | El servidor confirma que **una** deuda quedó saldada por algo que hizo en la app. No depende de tener plan | Ninguno | Uno por deuda, aunque la reabra. Borrar la deuda o dejar el plan no es completarla | **Falta ficha** |

**Por qué `created` y `activated` son dos.** El servidor crea y activa el plan en el mismo paso. Si los dos se
enviaran ahí, dirían lo mismo. Así, la diferencia entre ellos muestra cuántas personas llegaron al resumen y no
se animaron.

---

## 4. Agente (6 eventos)

Reglas de B23-1 V1.1 §12. Nunca llevan lo que la persona escribió ni lo que respondió Rin.

| Evento | Cuándo se envía | Parámetros | Sin duplicar | Lo envía |
|---|---|---|---|---|
| `agent_opened` | Abre el asistente | `pantalla` | Una vez por apertura | **Falta ficha** |
| `agent_request_completed` | El asistente respondió una pregunta. Un error, el tope del día o «no disponible» no cuentan | Ninguno | Uno por pregunta | **Falta ficha** |
| `agent_action_previewed` | Se dibuja la tarjeta con la vista previa | `metodo` (agente) | Una vez por acción | B23-4 |
| `agent_action_confirmed` | El servidor dice que la acción se hizo, y no es una respuesta repetida | `metodo` (agente) | Una vez por acción | B23-4 |
| `agent_action_cancelled` | El servidor confirma que se canceló | `metodo` (agente) | Una vez por acción | B23-4 |
| `agent_action_failed` | Rinde responde 403, 404 o 409. Sin red o con un error dudoso no se envía | `metodo` (agente) | Una vez por acción | B23-4 |

El código del error no viaja (decisión 3): queda en la tabla `agent_actions` de nuestra base (B23-2).

---

## 5. Premium (8 eventos)

Compras, renovaciones, cancelaciones y reembolsos **no** son eventos de la app: salen de RevenueCat. La oferta
nunca aparece en Deudas, así que `pantalla` nunca vale `cuentas` en este grupo.

| Evento | Cuándo se envía | Parámetros | Sin duplicar | Lo envía |
|---|---|---|---|---|
| `paywall_viewed` | Se muestra una oferta de Premium o la pantalla de planes | `pantalla` | Una vez por aparición | B13-10 y B13-11 |
| `paywall_dismissed` | La cierra o toca «Seguir gratis». Salir de la app no cuenta | `pantalla` | Una vez por aparición | B13-10 y B13-11 |
| `premium_offer_selected` | Toca para conocer Premium: desde una oferta o entrando a los planes desde «Yo» | `pantalla` (dónde tocó) | Una vez por día | B13-10 y B13-11 |
| `trial_offer_viewed` | La pantalla de planes le ofrece la prueba porque la tienda dice que puede tenerla | Ninguno | Una vez por día | B13-10 |
| `subscription_checkout_started` | Se abre la ventana de pago de la tienda | Ninguno | Uno por intento | B13-10 |
| `trial_activated` | RevenueCat confirma en la app que empezó la prueba. Restaurar una compra no cuenta, y una compra de prueba (`SANDBOX`) tampoco | Ninguno | Uno por cuenta | B13-10 |
| `premium_value_summary_viewed` | Ve el resumen de lo que usó, antes de que venza la prueba | Ninguno | Una vez por prueba | B24-4 |
| `subscription_feedback_submitted` | Envía la encuesta de por qué no siguió. **El motivo no viaja** | Ninguno | Una vez por encuesta | La pantalla de la encuesta que defina B24-6 |

`premium_demo_completed` no existe en 1.0 (decidido el 11-dic).

---

## 6. Cómo se cuenta: definiciones comunes

| Palabra | Qué quiere decir |
|---|---|
| **Cuenta nueva** | Cuenta con el correo verificado (`usuarios.email_verificado_at`), por su fecha de creación. Quien se fue sin crear cuenta no se ve, y se dice |
| **Activa un día** | Ese día entró a la app (una fila en `refresh_tokens`), anotó un movimiento (`COALESCE(registrado_at, created_at)`, aunque luego lo borre) o le escribió al bot (`whatsapp_mensajes`) |
| **Día y semana** | Día de calendario en la hora de la persona (`usuarios.timezone`). La semana va de lunes a domingo. En Google Analytics, la propiedad debe estar en hora de Bogotá |
| **Día 7** | El séptimo día después de crear la cuenta; el de creación es el día 0 |
| **Madura** | Ya pasó completa la ventana de la meta. Lo que no ha madurado se muestra como «falta» y no entra en el porcentaje |
| **Cuentas que no cuentan** | Las del equipo y las de prueba. La lista la guarda David, fuera del repositorio porque son correos (decisión 4). El informe dice cuántas se quitaron |

**Reglas para no engañarnos:**

1. **Arriba y abajo, las mismas personas.** El numerador siempre sale del grupo del denominador. No se divide una
   cifra de Firebase entre una de la base, porque Firebase no sabe quién es quién. RevenueCat sí se puede cruzar
   con la base: conoce cada cuenta por su `usuarios.id` (B13-4 V1.1).
2. **No se multiplican metas.** «Nuevo a pago» se cuenta directo; no es «inicio de prueba» por «prueba a pago».
3. **Borrar la cuenta no mejora la cifra.** Al borrarla se borran sus filas, así que desaparecería también del
   denominador. Por eso cada noche se guarda **solo el conteo** de cuentas nuevas del día, sin ids, y ese número
   no baja. Quien borró la cuenta cuenta como que no volvió.
4. **El numerador se guarda al madurar.** Los mensajes del bot se borran a los 62 días y las respuestas de la
   bienvenida se pueden editar después: recalcular meses más tarde daría otra cifra.
5. **Decir no al permiso no es abandono.** Esas personas sí entran en las metas de la base. En las de Firebase no,
   y al lado va la **cobertura**: cuántas activas dieron el permiso, de cuántas.
6. **Toda cifra se muestra completa:** numerador, denominador, porcentaje, plataforma, periodo y fuente. Con 50 a
   100 personas son señales, no pruebas estadísticas. Con denominador 0 se escribe «sin datos», no 0 %.
7. **Solo producción:** en Firebase, `ambiente = prod`; en RevenueCat, sus gráficas ya dejan por fuera las
   compras de prueba.

**Límite de Firebase.** No enviamos quién es la persona, así que Google cuenta **teléfonos**. Reinstalar, tener
dos o cerrar sesión suma uno más. Por eso lo que se puede contar en la base se cuenta en la base.

---

## 7. Las 14 metas de la beta

«Frena» es lo que impide lanzar según el §10 de Contratos.

### 7.1 Se cuentan en nuestra base (todas las personas)

| # | Meta | Numerador | Denominador | Ventana | Valor | Frena |
|---|---|---|---|---|---|---|
| 1 | **Terminar la bienvenida** | Las que la cerraron (`perfiles_financieros.bienvenida_at`) y respondieron al menos una pregunta | Cuentas nuevas | El mismo día | ≥75 % | <60 % |
| 2 | **Primer plan** | Las que recibieron su primer paso (`perfil_inicial` calculado) y dejaron al menos un dato de su plata: cómo le entra, saldo, un pago, una deuda o una meta | Cuentas nuevas | 7 días | ≥65 % | — |
| 3 | **Primer movimiento** | Las que anotaron al menos uno por cualquier medio, también WhatsApp, aunque luego lo borren. No cuentan los que crea Rinde (`gasto_del_sistema`) | Cuentas nuevas | 7 días | ≥60 % | <60 % |
| 4 | **Día 7** | Activas el día 7 | Cuentas nuevas con ese día ya cumplido | Día 7 | ≥30 % | <20 % |
| 5 | **Día 30** | Activas el día 30 | Cuentas nuevas con ese día ya cumplido | Día 30 | ≥15 % | Se lee si maduró |
| 6 | **Comprensión** | Ofertas cuya primera `respuesta` fue correcta | Ofertas con `respuesta` (`eventos_lecciones`) | Al momento | ≥80 % | <60 % con 30 o más respuestas |
| 7 | **Utilidad de Rin** | Ofertas con `utilidad` en «sí» | Ofertas con `utilidad` | Al momento | ≥70 % | <60 % con 30 o más respuestas |

- **1.** `onboarding_started` pasa antes del permiso y de la cuenta, así que «terminaron ÷ empezaron» no se puede
  medir (E0-15 V1.1 §7). Omitir también llena `bienvenida_at`; por eso se exige una respuesta. Al lado va cuántas
  omitieron todo.
- **2.** «Que iniciaron» quiere decir cuentas nuevas, por lo mismo.
- **4 y 5.** También se muestra el **día 1**, sin meta. «Sigue **anotando** a los 30 días» es otra cifra más
  exigente, la de B15-15: se muestra aparte y no reemplaza a la 5.
- **6 y 7.** «Oferta» es la de `eventos-lecciones.md`. Al lado van la **tasa de evaluación** (ofertas con
  `respuesta` ÷ ofertas con `abierta`) y la **tasa de respuesta** (ofertas con `utilidad` ÷ ofertas con
  `terminada`): un 90 % de 10 respuestas entre 100 lecciones no dice mucho.

### 7.2 Se cuentan en Firebase (solo quienes dieron permiso)

| # | Meta | Numerador | Denominador | Ventana | Valor | Frena |
|---|---|---|---|---|---|---|
| 8 | **Revisión significativa (North Star)** | Del denominador, quienes enviaron `weekly_review_completed`, `movements_reviewed`, `debt_plan_reviewed` o `budget_reviewed` | Quienes enviaron algún `screen_view` esa semana | Semana | ≥40 % | — |
| 9 | **Descubrir Premium** | Del denominador, quienes enviaron `premium_offer_selected` | Quienes enviaron algún `screen_view` en ese periodo | 14 días seguidos | ≥60 % | — |

- **8.** Cada persona cuenta una vez, aunque haga las cuatro cosas. Abrir la app sola no es revisar. Mientras falte
  alguno de los cuatro eventos, el panel dice cuáles está contando.
- **9.** Quien ya es Premium también entra en el denominador: Firebase no sabe quién lo es. Se dice al lado.

### 7.3 Se cuentan en RevenueCat (plata real)

| # | Meta | Numerador | Denominador | Ventana | Valor | Frena |
|---|---|---|---|---|---|---|
| 10 | **Inicio de prueba** | Pruebas gratis iniciadas | Cuentas nuevas **elegibles** | 14 días | ≥15 % | Ninguna prueba ni compra entre las elegibles |
| 11 | **Prueba a pago** | Pruebas que terminaron en un pago | Pruebas **ya vencidas**, también las que cancelaron antes | Al vencer | ≥30 % | — |
| 12 | **Nuevo a pago** | Las que hicieron su primer pago, con o sin prueba | Cuentas nuevas elegibles | 30 días | ≥4,5 % | — |
| 13 | **Primera renovación** | Suscripciones pagas que se cobraron por segunda vez | Suscripciones pagas que llegaron a su primera fecha de renovación | Fecha real | ≥60 % | — |
| 14 | **Reembolsos** | Pagos devueltos, también en parte | Pagos hechos | 30 días desde el pago | <5 % | — |

- **Elegible:** cuenta nueva que podía pagar de verdad. Usa Android desde la prueba cerrada de Google Play, no es
  probador de licencia (sus compras son simuladas) y no ha tenido la prueba antes. TestFlight no cuenta: ahí nadie
  paga. El número sale de la lista de participantes (B24-5), no de los «clientes nuevos» de RevenueCat, que
  incluyen a quien nunca pudo pagar.
- **11.** En la gráfica *Trial Conversion* de RevenueCat, el porcentaje divide entre las pruebas **iniciadas**.
  Hay que restar las que siguen activas y las que tienen el cobro en reintento: esas todavía no han vencido.
- **13.** Pasar de la prueba al primer pago **no** es una renovación. Si está en periodo de gracia, espera. Los
  planes anuales no llegan a esa fecha durante la beta.
- **14.** Se cuenta por la fecha del **pago**, no la de la devolución: así lo hace la gráfica *Refund Rate*. Por eso
  la cifra de un mes viejo puede subir.

---

## 8. Lo que falta para que las cifras existan

**1. Conectar las pantallas que ya existen.** Al 30-dic, la app solo envía `screen_view` (E0-10). Los eventos de
esta tabla no están en ninguna ficha: hace falta una antes de la beta (5-mar).

| Grupo | Eventos sin ficha que los envíe |
|---|---|
| Activación (E0-8 §5.1) | `account_created`, `financial_plan_created`, `transaction_created`; `first_transaction_created` va en B05-1 |
| Valor (E0-8 §5.4) | `weekly_review_started`, `weekly_review_completed`, `balance_reviewed`, `balance_confidence_rated`, `movements_reviewed`, `monthly_review_completed` |
| Métodos | `budget_created`, `budget_reviewed`, `financial_goal_created`, `payment_reviewed` |
| Deuda | `debt_payment_recorded`, `debt_completed` |
| Agente | `agent_opened`, `agent_request_completed` |

Sin `weekly_review_completed`, `movements_reviewed` y `budget_reviewed`, **la North Star no se puede medir**.

**2. Preparar Google Analytics (B25-4).** Registrar como dimensiones personalizadas `pantalla`, `leccion_id`,
`metodo`, `paso`, `resultado`, `ambiente`, `plataforma` y `version_app` **antes** de la beta: sin eso los informes
no las muestran, y tardan 1 o 2 días en aparecer. Son 8 de las 50 que permite.

**3. Guardar los conteos de cada noche** (reglas 3 y 4 de la sección 6), en B25-4 y B25-6.

---

## 9. Decisiones de David

Ninguna frena esta versión: vale la columna «Queda así» mientras David no diga otra cosa.

| # | Pregunta | Queda así | Por qué |
|---|---|---|---|
| 1 | ¿Qué es «activa el día 7 y el 30»? | Usó Rinde **ese día exacto** | Es lo que dice §7. Contar toda la semana siguiente con la misma meta la haría más fácil de pasar. Responde también lo que B15-15 dejó por confirmar |
| 2 | G2 (DG21) pide que `debt_reviewed` lleve el estado, el nivel de pago y la capacidad | **Sin nada de eso** | Diría que a alguien no le alcanza para pagar. Choca con «nunca el resultado de un cálculo» (E0-8 §3.2). Si hace falta, se cuenta en la base |
| 3 | B23-1 (D9) permite el código del error en `agent_action_failed` | **Solo la acción** | Sería un parámetro nuevo y el código queda en nuestra base |
| 4 | ¿Qué cuentas del equipo se quitan? | Las que David ponga en una lista privada | Con 50 a 100 personas, 5 cuentas del equipo mueven cualquier cifra |

---

## 10. Fuentes

- «Contratos y catálogos Rinde 1.0 v3.3», §7 (eventos y metas) y §10 (criterios para lanzar).
- `ml/docs/catalogo_eventos.md` (E0-8), `docs/contratos/eventos-lecciones.md` (E0-12) y
  `docs/contratos/recomendador.md` (B21-1).
- Contratos aprobados en Drive: E0-15 V1.1, G2 V1.1, G3 V1.1, G4 V1.1, B13-4 V1.1, B20-7 V1.1 y B23-1 V1.1.
- RevenueCat, leído el 30-dic-2026: [gráficas](https://www.revenuecat.com/docs/dashboard-and-metrics/charts),
  [Trial Conversion](https://www.revenuecat.com/docs/dashboard-and-metrics/charts/trial-conversion-chart),
  [Subscription Retention](https://www.revenuecat.com/docs/dashboard-and-metrics/charts/subscription-retention-chart) y
  [Refund Rate](https://www.revenuecat.com/docs/dashboard-and-metrics/charts/refund-rate-chart).
- Google Analytics, leído el 30-dic-2026:
  [dimensiones personalizadas](https://support.google.com/analytics/answer/14240153).
