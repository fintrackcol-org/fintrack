# Catálogo de eventos de Rinde 1.0 (beta)

Tarjeta **E0-8** · Sprint S1 · Dueño: Felipe (Aprendizaje e inteligencia) · Revisan: David y Nicolás

Este documento es **la regla** de la analítica de la app. La capa de analítica (E0-9) solo deja pasar
lo que esté aquí. Si un evento o un parámetro no está en este archivo, no se envía.

Lo usan: E0-9 (capa de analítica), E0-12 (eventos de lecciones), E0-19, B18-2 (señales), PUB-6
(fichas de las tiendas) y B25-1, que amplía este catálogo con Deuda, Métodos, Agente y Comercial.

> **Fuente.** La tabla base es `CONTRATOS_Y_CATALOGOS_V3.3.md §7` (manda el plan v3.3, no el
> «prompt §14» de v3.2). Los nombres marcados con ⚠️ son propuesta de este documento y se deben
> cotejar con §7 en la revisión del PR. Los que no tienen marca ya aparecen tal cual en las tarjetas
> del plan v3.3 (E0-8, B18-2, E0-12).

---

## 1. Reglas de oro

1. **Nada privado sale del teléfono.** Ningún evento lleva montos, textos escritos por la persona,
   emociones, el valor del Kakeibo, el perfil interno ni las respuestas de la bienvenida. Esto es
   criterio de lanzamiento: un evento con datos privados bloquea la salida a tiendas.
2. **Apagada hasta que la persona diga que sí.** La analítica arranca apagada y solo se enciende con
   la casilla «Ayúdanos a mejorar Rinde» (E0-17). Si la persona la desmarca, se apaga en ese momento.
3. **Firebase no es la fuente de las cifras del negocio.** La retención D30 (la métrica norte), los
   registros y las lecciones se cuentan en nuestra base. Firebase solo sirve para ver recorridos y
   embudos de quienes dieron permiso. Por eso un evento perdido en Firebase nunca cambia una cifra
   oficial.
4. **Lista cerrada.** Un evento nuevo es una fila nueva en este archivo, aprobada en un PR. Nadie
   llama a Firebase desde una pantalla: todo pasa por `rinde/lib/core/analytics`.

---

## 2. Parámetros permitidos (allowlist)

Estos son los **únicos** parámetros que `track()` acepta. Cada evento usa solo los que su fila
indica. Todos los valores salen de una lista cerrada: nunca se copia algo que la persona escribió.

| Parámetro | Valores posibles | Para qué |
|---|---|---|
| `pantalla` | nombre fijo de la ruta (p. ej. `inicio`, `anotar`, `mi_plata`, `bienvenida`, `leccion`) | Saber dónde pasó |
| `leccion_id` | `L01` … `L35` | Qué lección |
| `metodo` | lista cerrada por evento (ver cada fila; p. ej. `texto`, `voz`, `google`, `correo`) | Cómo lo hizo |
| `paso` | número entero `1` … `20` | En qué paso de un recorrido va |
| `resultado` | `si` / `no` | Si salió bien, si fue útil, si acertó |
| `version_app` | versión de la app, p. ej. `1.0.0+12` | Separar versiones |
| `plataforma` | `android` / `ios` | Separar sistemas |
| `ambiente` | `qa` / `produccion` | Ver la sección 6 |

`version_app`, `plataforma` y `ambiente` los agrega la capa sola en todos los eventos; las pantallas
no los escriben.

**Límites de Firebase** que la capa también hace cumplir: nombre de evento de hasta 40 caracteres,
solo letras minúsculas, números y `_`, sin empezar por `firebase_`, `google_` ni `ga_`; valor de
parámetro de hasta 100 caracteres; máximo 25 parámetros por evento.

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
| `emocion` | Cómo se sintió con un gasto |
| `kakeibo` | El valor de la clasificación (necesidad, deseo, cultura, imprevisto) |
| `perfil` | El perfil interno (estable, por organizar, prioritario) y la etapa (semilla, mixta, comportamiento) |
| `respuesta` | Las respuestas de la bienvenida y de las preguntas de las lecciones |

Para que el filtro no dependa solo del nombre, la capa también rechaza cualquier valor que no esté en
la lista cerrada del parámetro (sección 2). Así, un monto escondido en `pantalla` tampoco pasa.

### 3.2 Otras cosas que no se hacen

- No se llama a `setUserId` ni se manda correo, nombre, teléfono, id de usuario ni id del
  dispositivo como parámetro.
- No se usan propiedades de usuario (`setUserProperty`) en la beta.
- No se recoge el id de publicidad, no se activan Google Signals ni la personalización de anuncios.
- No se manda la categoría de un gasto, el banco, el nombre de una deuda, de una tarjeta ni de una
  meta.
- No se manda el resultado de un cálculo (cuánto queda libre, cuánto se debe, cuánto falta).
- Los eventos que pasan en el servidor (WhatsApp, webhook de RevenueCat, trabajos de la noche) **no**
  van a Firebase: se cuentan en nuestra base.

---

## 4. Contrato de la capa (lo construye E0-9)

```dart
abstract class Analytics {
  /// Arranca en false. Solo la cambia la casilla «Ayúdanos a mejorar Rinde» (E0-17).
  Future<void> setEnabled(bool enabled);

  /// Solo eventos y parámetros de este catálogo. Rechaza las 6 llaves prohibidas.
  void track(String nombre, [Map<String, Object> parametros = const {}]);

  /// Atajo para el evento `screen_view` con el parámetro `pantalla`.
  void screen(String pantalla);
}
```

- `setEnabled(true)` llama a `setAnalyticsCollectionEnabled(true)`; `setEnabled(false)` llama a
  `setAnalyticsCollectionEnabled(false)` y a `resetAnalyticsData()` para borrar lo que quedó en el
  teléfono.
- Mientras esté apagada, `track()` y `screen()` no hacen nada (no guardan eventos para después).
- Sin Firebase configurado o en modo demostración (`demoMode`), la capa no hace nada.
- **Recolección apagada desde el arranque**, antes de que corra cualquier código:
  - Android (E0-4): en `AndroidManifest.xml`, `firebase_analytics_collection_enabled = false`,
    `google_analytics_adid_collection_enabled = false` y
    `google_analytics_default_allow_ad_personalization_signals = false`.
  - iOS (E0-7): en `Info.plist`, `FIREBASE_ANALYTICS_COLLECTION_ENABLED = NO` y
    `GOOGLE_ANALYTICS_DEFAULT_ALLOW_AD_PERSONALIZATION_SIGNALS = NO`.
- Como la recolección arranca apagada, Firebase **no** registra `first_open` ni otros eventos
  automáticos de quien no ha dado permiso. Es lo esperado.
- **Sin PostHog** ni otra herramienta de analítica en 1.0.
- Dónde queda guardado el permiso (solo en el teléfono o también en el servidor) lo decide E0-15/E0-16.

---

## 5. Eventos de la beta

Columnas: **Cuándo** se dispara · **Parámetros** permitidos (además de `version_app`,
`plataforma` y `ambiente`) · **Dueño** · **Métrica** que alimenta · **Sin duplicar**: cómo se evita
contarlo dos veces.

Dueños: Nicolás pone la llamada en la pantalla (rinde/lib/features); Felipe es dueño del catálogo y
de la lectura de la métrica. En la columna «Dueño» va quien responde por la métrica.

### 5.1 Activación

| Evento | Cuándo | Parámetros | Dueño | Métrica | Sin duplicar |
|---|---|---|---|---|---|
| `onboarding_started` ⚠️ | Se muestra la primera pregunta de la bienvenida | `pantalla` | Nicolás | Embudo de bienvenida (inicio) | Una vez por instalación: marca local `ya_envio_onboarding_started` |
| `onboarding_step_completed` ⚠️ | La persona responde un paso y avanza | `paso` | Nicolás | Embudo de bienvenida (dónde se cae) | Una vez por `paso` por instalación |
| `onboarding_completed` ⚠️ | Termina la bienvenida y ve su primer número | — | Nicolás | % que termina la bienvenida | Una vez por instalación |
| `account_created` ⚠️ | Se crea la cuenta en «Guarda tu plan» | `metodo` (`google`, `correo`, `apple`) | David | % de bienvenidas que guardan el plan | El servidor responde si la cuenta es nueva; solo se envía si es nueva |
| `first_transaction_created` | Se guarda el primer gasto o ingreso de la cuenta | `metodo` (`texto`, `voz`, `rapido`) | Felipe | Activación: primer registro en las primeras 24 h | **Una sola vez por cuenta**: solo si el servidor confirma que es el primer movimiento de la cuenta; si se anotó sin conexión, se envía cuando sincroniza |
| `free_amount_explained` ⚠️ | Abre «¿cómo sale?» del número «Libre hasta tu próximo ingreso» | `pantalla` | Felipe | Entienden el número | Una vez por día por cuenta |

### 5.2 Kakeibo y reflexión del gasto

Ninguno lleva la clasificación ni la emoción elegida: solo que pasó.

| Evento | Cuándo | Parámetros | Dueño | Métrica | Sin duplicar |
|---|---|---|---|---|---|
| `kakeibo_prompt_shown` | Se le pregunta a la persona cómo clasifica un gasto | `pantalla` | Felipe | Base del % de clasificación | Una vez por movimiento (la app lleva la cuenta con el id local del movimiento, que **no** se envía) |
| `kakeibo_classified` | La persona elige una clasificación | `pantalla` | Felipe | % de gastos clasificados | Una vez por movimiento; si cambia de opinión no se vuelve a enviar |
| `kakeibo_skipped` | La persona cierra la pregunta sin elegir | `pantalla` | Felipe | % que omite | Una vez por movimiento |
| `spending_reflection_completed` | Termina la reflexión del gasto | `pantalla` | Felipe | % de reflexiones hechas | Una vez por reflexión (id local, no se envía) |
| `spending_reflection_skipped` | Cierra la reflexión sin terminarla | `pantalla`, `paso` | Felipe | % que la omite y en qué paso | Una vez por reflexión |

### 5.3 Educación (lecciones de Rin)

Los mismos momentos quedan guardados **siempre** en nuestra base por E0-12
(`POST /api/v1/lessons/:id/events`), con o sin permiso de analítica, porque la tubería de ML y los
topes de la noche los necesitan. La copia en Firebase solo sirve para el embudo y solo sale con
permiso. Si las dos cifras no coinciden, manda la base.

| Evento | Cuándo | Parámetros | Dueño | Métrica | Sin duplicar |
|---|---|---|---|---|---|
| `lesson_offered` ⚠️ | Rin muestra la invitación a una lección | `leccion_id`, `pantalla` | Felipe | Lecciones ofrecidas (base de todo el embudo) | Una vez por lección por día por cuenta |
| `lesson_opened` ⚠️ | Abre la lección | `leccion_id` | Felipe | % de apertura | Una vez por oferta |
| `lesson_started` ⚠️ | Pasa de la primera tarjeta | `leccion_id` | Felipe | % que empieza | Una vez por oferta |
| `lesson_answered` ⚠️ | Responde la pregunta de comprensión | `leccion_id`, `resultado` (acertó sí/no) | Felipe | Comprensión | Una vez por oferta (cuenta el primer intento) |
| `lesson_completed` ⚠️ | Llega al final | `leccion_id` | Felipe | % que termina | Una vez por oferta |
| `lesson_later` ⚠️ | Toca «Después» | `leccion_id` | Felipe | Aplazadas | Una vez por oferta |
| `lesson_dismissed` ⚠️ | Toca «No me interesa» | `leccion_id` | Felipe | Rechazo (alimenta los topes) | Una vez por oferta |
| `lesson_not_accurate` ⚠️ | Toca «No es así» | `leccion_id` | Felipe | Errores de las reglas | Una vez por oferta |
| `lesson_action_chosen` ⚠️ | Elige la acción que propone la lección | `leccion_id` | Felipe | % que elige acción | Una vez por oferta |
| `lesson_action_done` ⚠️ | Hace la acción (p. ej. crea el presupuesto) | `leccion_id` | Felipe | % que la cumple (lo que «se comió» la lección) | Una vez por oferta; lo confirma el servidor |
| `lesson_rated` ⚠️ | Responde si le sirvió | `leccion_id`, `resultado` (útil sí/no) | Felipe | Utilidad | Una vez por oferta |

«Oferta» = una vez que Rin muestra una lección a una persona. La app la identifica con un id local
que **no** se envía a Firebase.

### 5.4 Valor (vuelve y le sirve)

| Evento | Cuándo | Parámetros | Dueño | Métrica | Sin duplicar |
|---|---|---|---|---|---|
| `transaction_created` ⚠️ | Se guarda un gasto o ingreso desde la app (no WhatsApp) | `metodo` (`texto`, `voz`, `rapido`) | Felipe | Cómo anotan (texto vs voz). **La D30 se calcula en la base, no aquí** | Uno por movimiento nuevo; los que llegan por sincronización no se repiten (id local, no se envía) |
| `reminder_opened` ⚠️ | Abre la app desde un aviso | `pantalla` (a dónde lleva el aviso) | David | % de avisos que traen de vuelta | Uno por aviso abierto |
| `screen_view` | Entra a una pantalla (lo envía `screen()`) | `pantalla` | Nicolás | Recorridos y pantallas que nadie usa | Uno por entrada a la pantalla |

### 5.5 Lo que queda para B25-1 (S3)

Deuda, Métodos (flujo de caja, sobres, obligaciones prioritarias, Págate primero), Agente (acciones
con vista previa) y Comercial (paywall, prueba de 14 días, compra) los agrega B25-1 en
`docs/contratos/eventos.md`, con numerador, denominador y ventana de cada meta. Deben respetar las
secciones 1 a 4 de este documento.

---

## 6. QA y producción (ambiente)

Propuesta (**por confirmar con David**, que administra Firebase):

1. **Dos proyectos de Firebase separados**: uno para QA y otro para producción, igual que hoy hay
   dos bases (Supabase `rinde-qa` y la real) y dos API en Render. La app de QA usa el
   `google-services.json` / `GoogleService-Info.plist` de QA y nunca se mezcla con el de producción.
2. **Además**, la capa pone `ambiente` en cada evento, sacado de `APP_ENV` (`config/qa.json` →
   `qa`; `APP_ENV=production` → `produccion`). Si por error una versión de QA apunta al proyecto de
   producción, el filtro `ambiente = qa` la separa en los informes.
3. Para probar eventos en QA se usa DebugView de Firebase con un teléfono de prueba; nunca con
   cuentas reales ni datos reales.
4. Los usuarios simulados de César (Maestro) corren solo contra QA.

Si David prefiere un solo proyecto, el plan B es el mismo proyecto con el parámetro `ambiente` y un
filtro que excluya `qa` en todos los informes. Es más simple pero más fácil de ensuciar.

---

## 7. Cómo se prueba que esto se cumple

- E0-9 tiene una prueba por cada llave prohibida (sección 3.1), una con la capa apagada (no llega
  nada al SDK) y una encendida (solo lo permitido).
- `git grep FirebaseAnalytics.instance` solo aparece en `rinde/lib/core/analytics`.
- Antes de la beta (S9), Julián o César revisan en DebugView de QA un recorrido completo y confirman
  que ningún evento lleva montos, textos, emociones, Kakeibo, perfil ni respuestas.

---

## 8. Por confirmar en la revisión del PR

| Tema | Quién |
|---|---|
| Cotejar los nombres marcados ⚠️ con `CONTRATOS_Y_CATALOGOS_V3.3.md §7` y la tabla de metas | David y Felipe |
| QA y producción: dos proyectos de Firebase o uno con `ambiente` (sección 6) | David |
| Dónde se guarda el permiso «Ayúdanos a mejorar Rinde» (E0-15/E0-16) | David |
| Si `account_created` incluye `apple` desde la 1.0 (Google en iPhone queda para PUB-9) | Nicolás |
| Qué cuenta como «se comió la lección» (abrir, terminar o hacer la acción) | Felipe, con E0-12 |
