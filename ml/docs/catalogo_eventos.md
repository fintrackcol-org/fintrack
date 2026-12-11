# Catálogo de eventos de Rinde 1.0 (beta)

Tarjeta **E0-8** · Sprint S1 · Dueño: Felipe (Aprendizaje e inteligencia) · Revisan: David y Nicolás

Este documento es **la regla** de la analítica de la app. La capa de analítica (E0-9) solo deja pasar
lo que esté aquí. Si un evento o un parámetro no está en este archivo, no se envía.

Lo usan: E0-9 (capa de analítica), E0-12 (eventos de lecciones), E0-19 y E0-20 (pruebas de
analítica), B18-2 (señales), PUB-6 (fichas de las tiendas) y B25-1, que amplía este catálogo con
Métodos, Deuda, Agente y Comercial.

> **Fuente.** «Contratos y catálogos Rinde 1.0 v3.3 (6-dic-2026)», §7 *Eventos, privacidad y metas
> de la beta* (Drive › 01 Gestión de sprints › 00 Plan maestro Rinde 1.0). Manda el plan v3.3, no el
> «prompt §14» de v3.2. Los nombres de evento, los grupos, los dueños y las metas son los de §7; este
> documento agrega cuándo se dispara cada uno, sus parámetros y cómo no contarlo dos veces.

---

## 1. Reglas de oro

1. **Nada privado sale del teléfono.** Ningún evento lleva montos, textos escritos por la persona,
   emociones, el valor del Kakeibo, el perfil interno ni las respuestas de la bienvenida. Es
   criterio de lanzamiento (§10): un evento con datos privados bloquea la salida a tiendas.
2. **Apagada hasta que la persona diga que sí.** La analítica arranca apagada y solo se enciende con
   la casilla «Ayúdanos a mejorar Rinde» (E0-17). Si la persona la desmarca, se apaga en ese momento.
3. **Firebase no es la fuente de las cifras del negocio.** D1, D7 y D30, los registros y las
   lecciones se cuentan en nuestra base. Firebase sirve para embudos y recorridos de quienes dieron
   permiso. Rechazar la analítica no es abandono: esas personas se cuentan con métricas agregadas
   del servidor. No se mezclan tasas con denominadores distintos, y cada cifra se reporta con tamaño
   de muestra, plataforma y periodo.
4. **Lista cerrada.** Un evento nuevo es una fila nueva en este archivo, aprobada en un PR. Nadie
   llama a Firebase desde una pantalla: todo pasa por `rinde/lib/core/analytics`.

---

## 2. Parámetros permitidos (allowlist)

Estos son los **únicos** parámetros que `track()` acepta (§7: pantalla, id de lección, método,
paso, resultado sí/no, versión y plataforma, más el ambiente que pide la tarjeta). Cada evento usa
solo los que su fila indica. Todos los valores salen de una lista cerrada: nunca se copia algo que la
persona escribió.

| Parámetro | Valores posibles | Para qué |
|---|---|---|
| `pantalla` | nombre fijo de la ruta (p. ej. `inicio`, `anotar`, `mi_plata`, `bienvenida`, `leccion`) | Saber dónde pasó |
| `leccion_id` | `L01` … `L35` | Qué lección |
| `metodo` | lista cerrada por evento (ver cada fila; p. ej. `texto`, `voz`, `google`, `correo`) | Cómo lo hizo |
| `paso` | número entero `1` … `20` | En qué paso de un recorrido va |
| `resultado` | `si` / `no` | Si acertó, si le sirvió, si confía en la cifra |
| `version_app` | versión de la app, p. ej. `1.0.0+12` | Separar versiones |
| `plataforma` | `android` / `ios` | Separar sistemas |
| `ambiente` | `qa` / `prod` | Ver la sección 6 |

`version_app`, `plataforma` y `ambiente` los agrega la capa sola en todos los eventos; las pantallas
no los escriben.

**Límites de Firebase** que la capa también hace cumplir: nombre de evento de hasta 40 caracteres,
solo minúsculas, números y `_`, sin empezar por `firebase_`, `google_` ni `ga_`; valor de parámetro
de hasta 100 caracteres; máximo 25 parámetros por evento.

---

## 3. Lo que nunca se envía

### 3.1 Llaves que `track()` rechaza

Si un parámetro se llama así (o **contiene** una de estas palabras, sin importar mayúsculas ni
tildes), la capa lo rechaza: en depuración lanza un error y en la versión publicada descarta el
evento completo.

| Llave prohibida | Por qué |
|---|---|
| `monto` | Montos, saldos, cuotas, ingresos, «libre hasta…»: cifras de plata de la persona |
| `texto` | Cualquier cosa que la persona escribió o dictó (notas, descripciones, mensajes al asistente) |
| `emocion` | Cómo se sintió con un gasto (pregunta B del Kakeibo) |
| `kakeibo` | El valor de la clasificación, también en `kakeibo_classified` |
| `perfil` | El perfil interno (estable, por organizar, prioritario) y la etapa (semilla, mixta, comportamiento) |
| `respuesta` | Las respuestas de la bienvenida y de las preguntas de las lecciones |

Para que el filtro no dependa solo del nombre, la capa también rechaza cualquier valor que no esté
en la lista cerrada del parámetro (sección 2). Así, un monto escondido en `pantalla` tampoco pasa.

### 3.2 Otras cosas que no se hacen

- No se llama a `setUserId` ni se manda correo, nombre, teléfono, id de usuario ni id del
  dispositivo como parámetro.
- No se usan propiedades de usuario (`setUserProperty`) en la beta.
- No se recoge el id de publicidad, no se activan Google Signals ni la personalización de anuncios.
- No se manda la categoría de un gasto, el banco ni el nombre de una deuda, tarjeta o meta.
- No se manda el resultado de un cálculo (cuánto queda libre, cuánto se debe, cuánto falta).
- Lo que pasa en el servidor (WhatsApp, webhook de RevenueCat, trabajos de la noche) **no** va a
  Firebase: se cuenta en nuestra base. Compras, renovaciones y cancelaciones salen de RevenueCat.

---

## 4. Contrato de la capa (lo construye E0-9)

```dart
abstract class Analytics {
  /// Arranca en false. Solo la cambia la casilla «Ayúdanos a mejorar Rinde» (E0-17).
  Future<void> setEnabled(bool enabled);

  /// Solo eventos y parámetros de este catálogo. Rechaza las 6 llaves prohibidas.
  void track(String nombre, [Map<String, Object> parametros = const {}]);

  /// Atajo para el evento `screen_view` con el parámetro `pantalla` (ver 5.5).
  void screen(String pantalla);
}
```

- `setEnabled(true)` llama a `setAnalyticsCollectionEnabled(true)`; `setEnabled(false)` llama a
  `setAnalyticsCollectionEnabled(false)` y a `resetAnalyticsData()` para borrar lo que quedó en el
  teléfono.
- Mientras esté apagada, `track()` y `screen()` no hacen nada (no guardan eventos para después).
- Sin Firebase configurado, en modo demostración (`demoMode`) o en una versión de depuración
  (`kDebugMode`), la capa no envía nada aunque el permiso esté encendido.
- **Recolección apagada desde el arranque**, antes de iniciar Firebase:
  - Android (E0-4): en `AndroidManifest.xml`, `firebase_analytics_collection_enabled = false`,
    `google_analytics_adid_collection_enabled = false` y
    `google_analytics_default_allow_ad_personalization_signals = false`.
  - iOS (E0-7): en `Info.plist`, `FIREBASE_ANALYTICS_COLLECTION_ENABLED = NO` y
    `GOOGLE_ANALYTICS_DEFAULT_ALLOW_AD_PERSONALIZATION_SIGNALS = NO`.
- Como la recolección arranca apagada, Firebase **no** registra `first_open` ni otros eventos
  automáticos de quien no ha dado permiso. Es lo esperado.
- **Sin PostHog** ni otra herramienta de analítica en 1.0 (§7: Firebase Analytics/GA4, Messaging,
  Crashlytics, Remote Config y RevenueCat).
- Dónde queda guardado el permiso (solo en el teléfono o también en el servidor) lo decide
  E0-15/E0-16.

---

## 5. Eventos de la beta

Columnas: **Cuándo** se dispara · **Parámetros** permitidos (además de `version_app`, `plataforma`
y `ambiente`) · **Métrica** de §7 que alimenta · **Sin duplicar**: cómo se evita contarlo dos veces.
El dueño de cada grupo es el que fija §7.

«Una vez por instalación» o «una vez por X» significa que la app guarda en el teléfono una marca de
que ya lo envió. Los ids locales que usa para eso (de un movimiento, de una oferta de lección)
**nunca** se envían.

### 5.1 Activación · dueño Nicolás

| Evento | Cuándo | Parámetros | Métrica (§7) | Sin duplicar |
|---|---|---|---|---|
| `onboarding_started` | Se muestra la primera pregunta de la bienvenida | `pantalla` | Finalización de la bienvenida (denominador) y Primer plan (denominador: «nuevos que iniciaron») | Una vez por instalación |
| `onboarding_step_viewed` | Se muestra un paso de la bienvenida | `paso` | Embudo de la bienvenida (dónde se cae) | Una vez por `paso` por instalación |
| `onboarding_step_completed` | Responde un paso y avanza | `paso` | Embudo de la bienvenida | Una vez por `paso` por instalación |
| `onboarding_completed` | Termina la bienvenida | — | Finalización de la bienvenida: `onboarding_completed / onboarding_started`, mismo día, meta ≥75 % | Una vez por instalación |
| `onboarding_skipped` | Sale de la bienvenida sin terminarla | `paso` (dónde la dejó) | Embudo de la bienvenida | Una vez por instalación |
| `first_value_delivered` | Ve por primera vez su número «Libre hasta tu próximo ingreso» | `pantalla` | Activación (tiempo hasta el primer valor) | Una vez por instalación |
| `account_created` | Se crea la cuenta en «Guarda tu plan» | `metodo` (`google`, `correo`, `apple`) | Embudo bienvenida → cuenta | Solo si el servidor responde que la cuenta es nueva |
| `financial_plan_created` | Queda guardado su primer plan | `pantalla` | Primer plan: `financial_plan_created / nuevos que iniciaron`, 7 días, meta ≥65 % | Una vez por cuenta: solo si el servidor confirma que es el primero |
| `first_transaction_created` | Se guarda el primer gasto o ingreso de la cuenta | `metodo` (`texto`, `voz`, `rapido`) | Primer movimiento: `first_transaction_created / nuevos`, 7 días, meta ≥60 % | **Una sola vez por cuenta**: solo si el servidor confirma que es el primer movimiento; si se anotó sin conexión, se envía al sincronizar |
| `transaction_created` | Se guarda un gasto o ingreso desde la app (no WhatsApp) | `metodo` (`texto`, `voz`, `rapido`) | Uso de la app (cómo anotan). D1, D7 y D30 se calculan en la base, no aquí | Uno por movimiento nuevo; al sincronizar no se reenvía |

### 5.2 Kakeibo · dueño César

Ninguno lleva la clasificación ni la emoción elegida: solo que pasó.

| Evento | Cuándo | Parámetros | Métrica | Sin duplicar |
|---|---|---|---|---|
| `kakeibo_prompt_shown` | Después de guardar un gasto, se muestra la pregunta A o B (§6) | `pantalla` | Base del % de respuesta (sin meta en §7; apoya B18) | Una vez por movimiento |
| `kakeibo_classified` | Elige una opción | `pantalla` | % de preguntas respondidas | Una vez por movimiento; si cambia de opinión no se reenvía |
| `kakeibo_skipped` | Cierra la pregunta sin elegir | `pantalla` | % que omite (la rotación usa los 3 «omitir» seguidos, que cuenta el teléfono, no Firebase) | Una vez por movimiento |
| `spending_reflection_completed` | Termina la reflexión semanal del gasto | `pantalla` | % de reflexiones hechas | Una vez por reflexión |
| `spending_reflection_skipped` | Cierra la reflexión sin terminarla | `paso` | En qué paso la dejan | Una vez por reflexión |

### 5.3 Educación · dueño Felipe

Los mismos momentos quedan guardados **siempre** en nuestra base por E0-12
(`POST /api/v1/lessons/:id/events`), con o sin permiso de analítica, porque la tubería de ML y los
topes de la noche los necesitan. La copia en Firebase solo sirve para el embudo y solo sale con
permiso. Si las dos cifras no coinciden, manda la base. Los tipos que E0-12 guarda y §7 no tiene en
Firebase («después», «no es así») se quedan solo en la base.

«Oferta» = una vez que Rin muestra una lección a una persona.

| Evento | Cuándo | Parámetros | Métrica (§7) | Sin duplicar |
|---|---|---|---|---|
| `rin_lesson_offered` | Rin muestra la invitación a una lección | `leccion_id`, `pantalla` | Base del embudo de lecciones | Una por oferta (máx. 1 lección al día) |
| `rin_lesson_opened` | Abre la lección | `leccion_id` | % de apertura | Una por oferta |
| `rin_lesson_started` | Pasa de la primera tarjeta | `leccion_id` | % que empieza | Una por oferta |
| `lesson_answer_submitted` | Responde la pregunta de comprensión | `leccion_id`, `resultado` (correcta sí/no) | Comprensión: correctas / evaluados, inmediata, meta ≥80 % (y tasa de evaluación) | Una por oferta: cuenta el primer intento |
| `rin_lesson_completed` | Llega al final | `leccion_id` | % que termina | Una por oferta |
| `rin_lesson_dismissed` | Toca «No me interesa» | `leccion_id` | Rechazo | Una por oferta |
| `lesson_action_selected` | Elige la acción que propone la lección | `leccion_id` | % que elige acción | Una por oferta |
| `lesson_action_completed` | Hace la acción (p. ej. crea la vaca) | `leccion_id` | % que la cumple | Una por oferta; lo confirma el servidor |
| `lesson_usefulness_rated` | Responde «¿te sirvió?» | `leccion_id`, `resultado` (útil sí/no) | Utilidad de Rin: «sí» / respondientes, meta ≥70 % (y tasa de respuesta) | Una por oferta |
| `lesson_followup_completed` | Responde la comprobación de días después | `leccion_id`, `resultado` (correcta sí/no) | Comprensión a los 7 días | Una por oferta |

### 5.4 Valor · dueño Nicolás

| Evento | Cuándo | Parámetros | Métrica (§7) | Sin duplicar |
|---|---|---|---|---|
| `weekly_review_started` | Abre la revisión de la semana | `pantalla` | Embudo de la revisión semanal | Una vez por semana por cuenta |
| `weekly_review_completed` | Termina la revisión de la semana | — | **Revisión significativa (North Star)**, meta ≥40 % de activos semanales | Una vez por semana por cuenta |
| `balance_reviewed` | Abre «¿cómo sale?» del número libre | `pantalla` | Uso del número libre | Una vez por día |
| `balance_confidence_rated` | Responde si confía en la cifra | `resultado` (sí/no) | Confianza en el número | Una vez por semana |
| `movements_reviewed` | Revisa sus movimientos (abre la lista y la recorre) | `pantalla` | **North Star** | Una vez por día |
| `monthly_review_completed` | Termina la revisión del mes | — | Hábito mensual | Una vez por mes |

La North Star de §7 también cuenta `debt_plan_reviewed` y `budget_reviewed`, que entran con B25-1
(grupos Deuda y Métodos). Hasta entonces se reporta con los dos eventos de Valor y se dice así.

### 5.5 `screen_view` (propuesta para aprobar)

`screen()` envía el evento estándar `screen_view` solo con `pantalla`. No está en la tabla de §7;
sirve para ver qué pantallas nadie usa. Si David o Nicolás no lo aprueban, `screen()` queda como
función vacía y no se envía nada.

### 5.6 Lo que queda para B25-1 (S3)

Métodos, Deuda, Agente y Comercial (§7) los agrega B25-1 en `docs/contratos/eventos.md`, con
numerador, denominador y ventana de cada meta. Deben respetar las secciones 1 a 4 de este documento.

---

## 6. QA y producción (ambiente)

Decisión de David (10-dic): hoy hay **un solo proyecto de Firebase** (`rinde-514719`) para QA y
producción, y la app no tiene variantes. Para la beta no se crea un segundo proyecto:

1. La capa pone `ambiente` en cada evento, sacado de `APP_ENV`: `config/qa.json` → `qa`;
   `APP_ENV=production` → `prod`.
2. Las versiones de depuración no envían nada (sección 4).
3. Todos los informes y el panel CEO (B25-4) filtran `ambiente = prod`. Para revisar QA se usa
   DebugView de Firebase con un teléfono de prueba, nunca con cuentas ni datos reales.
4. Los usuarios simulados de César (Maestro) corren solo contra QA.

Si con datos de la beta esto no alcanza (por ejemplo, QA ensucia los embudos), se monta un proyecto
de Firebase solo para QA.

---

## 7. Cómo se prueba que esto se cumple (E0-19, E0-20)

- E0-9 tiene una prueba por cada llave prohibida (sección 3.1), una con la capa apagada (no llega
  nada al SDK) y una encendida (solo lo permitido).
- `git grep FirebaseAnalytics.instance` solo aparece en `rinde/lib/core/analytics`.
- Antes de la beta (S9), Julián o César revisan en DebugView un recorrido completo y confirman que
  ningún evento lleva montos, textos, emociones, Kakeibo, perfil ni respuestas, que `ambiente`
  llega bien y que los eventos «una sola vez» no se repiten.

---

## 8. Decisiones abiertas

| Tema | Propuesta | Quién decide |
|---|---|---|
| `premium_demo_completed` aparece en la meta «Descubrir Premium» de §7, pero no en la lista de eventos | Quitarlo de la meta y medir con `premium_offer_selected` solo, porque la 1.0 no tiene una demo de Premium. Si se diseña una demo, B25-1 lo agrega al grupo Comercial | David y Felipe, en B25-1 |
| `screen_view` (5.5) | Enviarlo solo con `pantalla` | David y Nicolás |
| Dónde se guarda el permiso «Ayúdanos a mejorar Rinde» | Lo define E0-15/E0-16 | David |
| `metodo = apple` en `account_created` | Solo si «Iniciar sesión con Apple» entra en 1.0 | Nicolás |
| Qué cuenta como «se comió la lección» | Lo propone Felipe en E0-12 | Felipe |
