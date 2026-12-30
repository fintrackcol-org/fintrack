# Catálogo de eventos de Rinde 1.0 (beta)

Tarjeta **E0-8** · Sprint S1 · Dueño: Felipe (Aprendizaje e inteligencia) · Revisan: David y Nicolás

Este documento es **la regla** de la analítica de la app. La capa de analítica (E0-9) solo deja pasar
lo que esté aquí o en `docs/contratos/eventos.md` (B25-1). Si un evento, un parámetro o un valor no está
en uno de los dos, no se envía.

Lo usan: E0-9 (capa de analítica), E0-12 (eventos de lecciones), E0-19 y E0-20 (pruebas de
analítica), B18-2 (señales), PUB-6 (fichas de las tiendas) y B25-1 (`docs/contratos/eventos.md`), que
amplía este catálogo con Métodos, Deuda, Agente y Premium y dice cómo se cuenta cada meta.

> **Fuentes.** «Contratos y catálogos Rinde 1.0 v3.3 (6-dic-2026)», §7 *Eventos, privacidad y metas
> de la beta* (Drive › 01 Gestión de sprints › 00 Plan maestro Rinde 1.0): nombres, grupos, dueños y
> metas. **E0-15 V1.1** (permiso de datos, decidido el 11-dic; Drive › 03 Desarrollo tecnológico › Arquitectura de software › «E0-15 — Contrato del permiso de datos — V1.1»): qué pasa antes del permiso (PD5) y el
> ciclo de vida de la capa (§5.5, PE5). Este documento agrega cuándo se dispara cada evento, sus
> parámetros y cómo no contarlo dos veces.

---

## 1. Reglas de oro

1. **Nada privado sale del teléfono.** Ningún evento lleva montos, textos escritos por la persona,
   emociones, el valor del Kakeibo, el perfil interno ni las respuestas de la bienvenida. Es
   criterio de lanzamiento (§10 de Contratos): un evento con datos privados bloquea la salida a
   tiendas.
2. **Nada antes del permiso.** La analítica arranca apagada y solo se enciende con la casilla
   «Ayúdanos a mejorar Rinde» (E0-17), leída del servidor en esa misma sesión (sección 4). Ningún
   evento ocurrido antes del permiso sale ni se guarda en una cola para mandarlo después
   (E0-15 V1.1, PD5). Si la persona retira el permiso, se apaga en ese momento.
3. **Firebase no es la fuente de las cifras del negocio.** D1, D7 y D30, la bienvenida, los
   registros y las lecciones se cuentan en nuestra base. Firebase sirve para embudos y recorridos de
   quienes dieron permiso. Rechazar la analítica no es abandono: esas personas se cuentan con
   métricas agregadas del servidor. No se mezclan tasas con denominadores distintos, y cada cifra se
   reporta con tamaño de muestra, plataforma y periodo.
4. **Lista cerrada.** Un evento o un valor nuevo es una fila nueva en este archivo o en el de B25-1,
   aprobada en un PR. Nadie llama a Firebase desde una pantalla: todo pasa por
   `rinde-mobile/lib/core/analytics`.

---

## 2. Parámetros permitidos (allowlist)

Estos son los **únicos** parámetros que `track()` acepta (§7: pantalla, id de lección, método,
paso, resultado sí/no, versión y plataforma, más el ambiente que pide la tarjeta). Cada evento usa
solo los que su fila indica. Cada parámetro tiene una lista cerrada de valores: nunca se copia algo
que la persona escribió.

| Parámetro | Valores exactos | Para qué |
|---|---|---|
| `pantalla` | Uno de la lista de la sección 2.1 | Saber dónde pasó |
| `leccion_id` | `L01` … `L35` (dos dígitos, siempre con `L` mayúscula) | Qué lección |
| `metodo` | Los que diga la fila del evento. En la sección 5: `texto`, `voz`, `rapido`, `google`, `correo`. Los de presupuesto, ahorro, deuda y agente, en `docs/contratos/eventos.md` §1 | Cómo lo hizo |
| `paso` | Número entero de `1` a `20` | En qué paso de un recorrido va |
| `resultado` | Exactamente `si` o `no` (en minúscula y sin tilde) | Si acertó, si le sirvió o si confía en la cifra |
| `version_app` | La versión de la app, p. ej. `1.0.0+12` | Separar versiones |
| `plataforma` | `android` o `ios` | Separar sistemas |
| `ambiente` | `qa` o `prod` (sección 6) | Separar QA de producción |

`version_app`, `plataforma` y `ambiente` los agrega la capa sola en todos los eventos; las pantallas
no los escriben.

**Límites de Firebase** que la capa también hace cumplir: nombre de evento de hasta 40 caracteres,
solo minúsculas, números y `_`, sin empezar por `firebase_`, `google_` ni `ga_`; valor de parámetro
de hasta 100 caracteres; máximo 25 parámetros por evento.

### 2.1 Valores de `pantalla`

Salen de `rinde-mobile/lib/app/routes.dart` (revisado el 28-dic-2026, main en `12d0b62` más la ruta de E0-10). Regla: se
quita `/app/`, los `/` y `-` pasan a `_`, los parámetros de la consulta (`?tipo=…`, `?lado=…`,
`?mes=…`) se ignoran y **todo id o código se cambia por `detalle`**, para que nunca viaje un id. La
lista de abajo es la que manda: `track()` y `screen()` la usan como un conjunto cerrado. Tres valores
no siguen la regla y están escritos aparte en la app: `inicio`, `vacas_unirse` y
`transacciones_editar`.

| Valor | Ruta |
|---|---|
| `inicio` | `/app` |
| `bienvenida` | `/app/bienvenida` |
| `bienvenida_preguntas` | `/app/bienvenida/preguntas` |
| `movimientos` | `/app/movimientos` |
| `anotar` | `/app/anotar` (gasto o ingreso) |
| `planear` | `/app/planear` |
| `cuenta` | `/app/cuenta` (la pestaña «Yo») |
| `invitar` | `/app/invitar` |
| `planes` | `/app/planes` |
| `lo_que_viene` | `/app/lo-que-viene` |
| `notificaciones` | `/app/notificaciones` |
| `mi_plata` | `/app/mi-plata` |
| `mi_plata_pagos` | `/app/mi-plata/pagos` |
| `mi_plata_corregir` | `/app/mi-plata/corregir` |
| `ingresos` | `/app/ingresos` |
| `gastos` | `/app/gastos` |
| `por_confirmar` | `/app/por-confirmar` |
| `presupuestos` | `/app/presupuestos` |
| `presupuestos_detalle` | `/app/presupuestos/{categoría}` |
| `metas` | `/app/metas` |
| `metas_detalle` | `/app/metas/{id}` |
| `vacas` | `/app/vacas` |
| `vacas_detalle` | `/app/vacas/{id}` |
| `vacas_unirse` | `/app/vacas/unirse/{código}` |
| `tarjetas` | `/app/tarjetas` |
| `tarjetas_detalle` | `/app/tarjetas/{id}` |
| `calendario` | `/app/calendario` |
| `cuentas` | `/app/cuentas` (deudas: «Debo» y «Me deben») |
| `cuentas_detalle` | `/app/cuentas/{id}` |
| `cuentas_abonos` | `/app/cuentas/abonos` |
| `insights` | `/app/insights` |
| `transacciones_detalle` | `/app/transacciones/{id}` |
| `transacciones_editar` | `/app/transacciones/{id}/editar` |
| `transacciones_exportar` | `/app/transacciones/exportar` |
| `renta` | `/app/renta` |
| `liquidez` | `/app/liquidez` |
| `lecciones_detalle` | `/app/lecciones/{id}` (E0-10; no dice cuál lección) |

Las pantallas sin sesión (`/arranque`, `/bienvenida`, `/bienvenida/preguntas`, `/login`, `/registro`,
`/recuperar`) no
tienen valor: ahí todavía no hay permiso leído del servidor, así que nada se envía. Tampoco lo tiene
`/app/guardar` («Guardar en mi cuenta»), que es del invitado y no ha dado permiso. Cuando una tarjeta
cree una ruta nueva, agrega su valor aquí el mismo día; una prueba de la app
(`test/core/analytics/screen_observer_test.dart`) falla si una ruta de `/app` no está en la lista de
la app. En `rin_lesson_offered`, `pantalla` es donde Rin mostró la lección (por lo general `inicio`),
no `lecciones_detalle`.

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

Además, la capa rechaza de la misma forma cualquier nombre de evento que no esté en la sección 5 ni en
`docs/contratos/eventos.md` y
cualquier valor que no esté en la lista cerrada de su parámetro (sección 2 y 2.1). Así, un monto
escondido en `pantalla` tampoco pasa.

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
  /// Arranca en false. Solo la enciende el permiso leído de GET /users/me en esta sesión.
  Future<void> setEnabled(bool enabled);

  /// Apaga y borra lo que quedó en el teléfono. Se llama sin await, antes de cualquier otro paso.
  void shutdown();

  /// Solo eventos, parámetros y valores de este catálogo. Rechaza las 6 llaves prohibidas.
  void track(String nombre, [Map<String, Object> parametros = const {}]);

  /// Envía `screen_view` con el parámetro `pantalla` (ver 5.5).
  void screen(String pantalla);
}
```

### 4.1 Encender y apagar

- `setEnabled(true)` llama a `setAnalyticsCollectionEnabled(true)`. `setEnabled(false)` llama a
  `setAnalyticsCollectionEnabled(false)`.
- `shutdown()` llama a `setAnalyticsCollectionEnabled(false)` y a `resetAnalyticsData()` sin esperar
  la respuesta, y deja la capa apagada en memoria al instante.
- Mientras esté apagada, `track()` y `screen()` no hacen nada. **No hay cola**: lo que pasa con la
  capa apagada se pierde para Firebase (E0-15 V1.1, PD5).
- Sin Firebase configurado, en modo demostración (`demoMode`) o en una versión de depuración
  (`kDebugMode`), la capa no envía nada aunque el permiso esté encendido.

### 4.2 Ciclo de vida (E0-15 V1.1 §5.5, PE5)

Firebase **guarda** el último valor de `setAnalyticsCollectionEnabled` en el teléfono y, en los
arranques siguientes, ese valor gana sobre el del manifiesto. Por eso la capa no confía en lo que
quedó guardado:

1. **Al pasar a segundo plano** (`AppLifecycleState.paused` o `detached`): `setEnabled(false)`. Así
   el siguiente arranque en frío empieza apagado aunque la persona tuviera el permiso encendido.
2. **Al arrancar o volver** (`resumed`): sigue apagada hasta que la app lea `GET /api/v1/users/me`
   **en esa sesión** y el permiso venga encendido. Solo entonces `setEnabled(true)`. Si la lectura
   falla (sin conexión, servidor dormido), sigue apagada.
3. **Al salir de la cuenta**: `shutdown()` es la **primera línea**, antes de cualquier `await`, de
   las tres salidas de `rinde-mobile/lib/features/auth/application/session_controller.dart`:
   - `_signOut()` (cerrar sesión), antes de `pushControllerProvider.unregister()`.
   - `leaveDeleted()` (cuenta eliminada), antes de `_holder.clear()`.
   - El aviso de sesión vencida (`_holder.onExpired` en `build()`), antes de cambiar el estado.

   Va al principio de cada salida y no en `_forget()`, porque `_forget()` tiene un retorno temprano
   para las cuentas reales. `shutdown()` también sube un número de sesión de la capa, para que se
   descarte un evento que estuviera en camino de la sesión anterior (E0-15 V1.1, N18).
4. **Al retirar el permiso** en Cuenta (`PUT /api/v1/users/me/data-consent`, E0-15 V1.1):
   `shutdown()` antes de mandar la petición.

`resetAnalyticsData()` borra el id de instancia y lo que quedó en el teléfono sin enviar. **No
borra lo que ya se envió a los servidores de Google.** Como no se manda ningún id de usuario, eso
que ya se envió no se puede ligar a una persona.

### 4.3 Recolección apagada desde el arranque

Antes de iniciar Firebase, y aunque nunca se haya dado permiso:

- **Android (E0-4)**, en `AndroidManifest.xml`, las tres en `false`:
  `firebase_analytics_collection_enabled`, `google_analytics_adid_collection_enabled` y
  `google_analytics_default_allow_ad_personalization_signals`.
  **Dependencia:** `rinde-mobile#49` (E0-4, ya fusionado) solo trae la primera. Las otras dos las
  agrega el PR de E0-9 (decisión de David, 11-dic).
- **iOS (E0-7)**, en `Info.plist`: `FIREBASE_ANALYTICS_COLLECTION_ENABLED = NO` y
  `GOOGLE_ANALYTICS_DEFAULT_ALLOW_AD_PERSONALIZATION_SIGNALS = NO`.
- Como la recolección arranca apagada, Firebase **no** registra `first_open` ni otros eventos
  automáticos de quien no ha dado permiso. Es lo esperado.
- **Sin PostHog** ni otra herramienta de analítica en 1.0 (§7: Firebase Analytics/GA4, Messaging,
  Crashlytics, Remote Config y RevenueCat).

---

## 5. Eventos de la beta

Columnas: **Cuándo** se dispara · **Parámetros** permitidos (además de `version_app`, `plataforma`
y `ambiente`) · **Métrica** de §7 que alimenta · **Sin duplicar**: cómo se evita contarlo dos veces.
El dueño de cada grupo es el que fija §7. Todos salen **solo con la capa encendida**; lo que pasa
antes del permiso no se envía ni se guarda.

«Una vez por X» significa que la app guarda en el teléfono una marca de que ya lo envió. Los ids
locales que usa para eso (de un movimiento, de una oferta de lección) **nunca** se envían.

### 5.1 Activación · dueño Nicolás

**La bienvenida se mide en el servidor.** La bienvenida sin cuenta (B04-1) ocurre antes de
«Guarda tu plan», y el permiso se lee después de crear la cuenta. Por eso estos eventos de §7 **no
se envían a Firebase en 1.0**: su meta se mide en el servidor sobre cuentas verificadas
(E0-15 V1.1, PD5). Siguen en el catálogo para que nadie los reutilice con otro sentido.

| Evento de §7 | Por qué no sale | Dónde se mide |
|---|---|---|
| `onboarding_started` | Ocurre antes del permiso | Servidor, sobre cuentas verificadas |
| `onboarding_step_viewed` | Ocurre antes del permiso | No se mide en 1.0 |
| `onboarding_step_completed` | Ocurre antes del permiso | No se mide en 1.0 |
| `onboarding_skipped` | Ocurre antes del permiso | Servidor, sobre cuentas verificadas |
| `onboarding_completed` | Ocurre antes del permiso | Servidor, sobre cuentas verificadas: Finalización de la bienvenida, meta ≥75 % |
| `first_value_delivered` | La cifra sale justo **después** de crear la cuenta, cuando el servidor devuelve el primer paso (B04-1 §1, paso 6). Es el mismo momento en que se confirma el permiso, así que en Firebase no se sabría si la capa ya estaba encendida; se mide solo en el servidor para no depender de ese orden | Servidor, sobre cuentas verificadas |

Cómo calcula el servidor esas cifras está en `docs/contratos/eventos.md` §6 y §7.1 (B25-1); las muestra el
panel CEO (B25-4).

Estos sí salen, con la regla de la sección 4:

| Evento | Cuándo | Parámetros | Métrica (§7) | Sin duplicar |
|---|---|---|---|---|
| `account_created` | El servidor creó la cuenta **en esta sesión** (registro con correo o con Google) y el permiso se confirmó **a continuación en la misma sesión**: se envía en cuanto llega el 200 que trae `dataConsent: true` (subida de «Guarda tu plan» o `PUT /api/v1/users/me/data-consent`) y la capa queda encendida | `metodo` (`google`, `correo`) | Embudo cuenta → plan. La cifra oficial de cuentas nuevas es la del servidor | Una sola vez por cuenta (E0-15 V1.1 §7, N30). La app recuerda en memoria «cuenta nueva en esta sesión»; si la sesión cambia o se cierra antes del permiso, se descarta y no se envía nunca. Los reintentos no lo duplican |
| `financial_plan_created` | El servidor guardó el primer plan de la cuenta en esta sesión y el permiso se confirmó en la misma sesión (misma regla que `account_created`), o el primer plan se guarda más tarde con la capa ya encendida | `pantalla` | Primer plan: la meta (≥65 % en 7 días) se mide en el servidor, porque su denominador («nuevos que iniciaron») es de antes del permiso. Firebase solo lo usa para embudos | Una vez por cuenta: solo si el servidor confirma que es el primero |
| `first_transaction_created` | El servidor confirma el **primer** movimiento de la cuenta | `metodo` (`texto`, `voz`, `rapido`) | Primer movimiento (meta ≥60 % en 7 días; la cifra oficial es la del servidor) | Una sola vez por cuenta. Ese movimiento **no** envía también `transaction_created` |
| `transaction_created` | El servidor confirma un movimiento nuevo hecho desde la app, del **segundo** en adelante (no WhatsApp) | `metodo` (`texto`, `voz`, `rapido`) | Cómo anotan (texto o voz). D1, D7 y D30 se calculan en la base, no aquí | Uno por movimiento |

**Sin conexión.** Un movimiento anotado sin conexión no envía nada al guardarse en el teléfono. Se
envía cuando sincroniza y el servidor confirma que lo creó: `first_transaction_created` si era el
primero de la cuenta, `transaction_created` si no. Un reintento de la sincronización no lo vuelve a
enviar (marca por id local). Si cuando sincroniza la capa está apagada, no se envía nunca.

### 5.2 Kakeibo · dueño César

Ninguno lleva la clasificación ni la emoción elegida: solo que pasó.

| Evento | Cuándo | Parámetros | Métrica | Sin duplicar |
|---|---|---|---|---|
| `kakeibo_prompt_shown` | Después de guardar un gasto, se muestra la pregunta A o B (§6 de Contratos) | `pantalla` | Base del % de respuesta (sin meta en §7; apoya B18) | Una vez por movimiento |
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
| `lesson_answer_submitted` | Responde la pregunta de comprensión | `leccion_id`, `resultado` (`si` = acertó, `no` = no acertó) | Comprensión: correctas / evaluados, inmediata, meta ≥80 % (y tasa de evaluación) | Una por oferta: cuenta el primer intento |
| `rin_lesson_completed` | Llega al final | `leccion_id` | % que termina | Una por oferta |
| `rin_lesson_dismissed` | Toca «No me interesa» | `leccion_id` | Rechazo | Una por oferta |
| `lesson_action_selected` | Elige la acción que propone la lección | `leccion_id` | % que elige acción | Una por oferta |
| `lesson_action_completed` | Hace la acción (p. ej. crea la vaca) | `leccion_id` | % que la cumple | Una por oferta. Si la acción es guardar algo, lo confirma el servidor; si es ver una pantalla, basta con abrirla (E0-12 §3) |
| `lesson_usefulness_rated` | Responde «¿te sirvió?» | `leccion_id`, `resultado` (`si` = le sirvió, `no` = no le sirvió) | Utilidad de Rin: «sí» / respondientes, meta ≥70 % (y tasa de respuesta) | Una por oferta |
| `lesson_followup_completed` | Responde la comprobación de días después | `leccion_id`, `resultado` (`si` = acertó, `no` = no acertó) | Comprensión a los 7 días | Una por oferta |

### 5.4 Valor · dueño Nicolás

| Evento | Cuándo | Parámetros | Métrica (§7) | Sin duplicar |
|---|---|---|---|---|
| `weekly_review_started` | Abre la revisión de la semana | `pantalla` | Embudo de la revisión semanal | Una vez por semana por cuenta |
| `weekly_review_completed` | Termina la revisión de la semana | — | **Revisión significativa (North Star)**, meta ≥40 % de activos semanales | Una vez por semana por cuenta |
| `balance_reviewed` | Abre «¿cómo sale?» del número libre | `pantalla` | Uso del número libre | Una vez por día |
| `balance_confidence_rated` | Responde si confía en la cifra | `resultado` (`si` = confía, `no` = no confía) | Confianza en el número | Una vez por semana |
| `movements_reviewed` | Revisa sus movimientos (abre la lista y la recorre) | `pantalla` | **North Star** | Una vez por día |
| `monthly_review_completed` | Termina la revisión del mes | — | Hábito mensual | Una vez por mes |

La North Star de §7 también cuenta `debt_plan_reviewed` y `budget_reviewed` (`docs/contratos/eventos.md`
§2, §3 y §7.2). Mientras la app no envíe los cuatro, se reporta con los que haya y se dice cuáles son.

### 5.5 `screen_view`

`screen()` envía el evento estándar `screen_view` solo con `pantalla` (valores de la sección 2.1).
Lo manda un observador de la navegación (E0-10): uno por cada cambio de pantalla, también al volver
atrás. Cambiar solo la consulta (`?lado=…`), abrir una hoja o refrescar la sesión no cuenta. La
pantalla que estaba abierta antes de encenderse la capa no se manda después (sección 1, regla 2).
Al leer los datos: `inicio` es la ruta `/app`, que también muestra la carga antes de la bienvenida, y
sale contado de menos, porque suele estar abierta antes de leer el permiso.
No está en la tabla de §7; sirve para ver qué pantallas nadie usa. David lo aprobó el 11-dic; va
salvo que Nicolás diga lo contrario. Si se cae, `screen()` queda como función vacía y no se envía
nada.

### 5.6 Métodos, Deuda, Agente y Premium (B25-1)

Los 34 eventos de esos grupos están en `docs/contratos/eventos.md`, con el numerador, el denominador y la
ventana de cada meta de la beta. Respetan las secciones 1 a 4 de este documento.
`premium_demo_completed` sale de la meta «Descubrir Premium», que se mide solo con
`premium_offer_selected` (sección 8).

---

## 6. QA y producción (ambiente)

Decisión de David (10-dic): hoy hay **un solo proyecto de Firebase** (`rinde-514719`) para QA y
producción, y la app no tiene variantes. Para la beta no se crea un segundo proyecto:

1. La capa pone `ambiente` en cada evento, sacado de `APP_ENV`
   (`rinde-mobile/lib/core/config/app_config.dart`, que vale `local`, `qa` o `production`; por
   defecto `local`):

   | `APP_ENV` | `ambiente` |
   |---|---|
   | `local` | `qa` |
   | `qa` | `qa` |
   | `production` | `prod` |

   Solo `production` da `prod`. Cualquier otro valor da `qa`.
2. Las versiones de depuración no envían nada (sección 4.1).
3. Todos los informes y el panel CEO (B25-4) filtran `ambiente = prod`. Para revisar QA se usa
   DebugView de Firebase con un teléfono de prueba, nunca con cuentas ni datos reales.
4. Los usuarios simulados de César (Maestro) corren solo contra QA.

Si con datos de la beta esto no alcanza (por ejemplo, QA ensucia los embudos), se monta un proyecto
de Firebase solo para QA.

---

## 7. Cómo se prueba que esto se cumple (E0-19, E0-20)

- E0-9 tiene una prueba por cada llave prohibida (sección 3.1), una por evento o valor fuera de la
  lista, una con la capa apagada (no llega nada al SDK) y una encendida (solo lo permitido).
- Pruebas del ciclo de vida (sección 4.2): al pasar a `paused` la capa queda apagada; al volver no
  se enciende hasta leer `/users/me`; en las tres salidas de `session_controller.dart`, `shutdown()`
  ocurre antes del primer `await`.
- `git grep FirebaseAnalytics.instance` solo aparece en `rinde-mobile/lib/core/analytics`.
- **Arranque en frío** (E0-15 V1.1 §5.5, N19): con `true` guardado en el teléfono, después de un
  cierre forzado, un fallo, la sesión vencida, sin conexión y con cambio de cuenta, no sale ningún
  evento antes de leer `/users/me`. **Si E0-9 no lo puede demostrar, la analítica no se activa en
  producción** (PE5).
- Antes de la beta (S9), Julián o César revisan en DebugView un recorrido completo y confirman que
  ningún evento lleva montos, textos, emociones, Kakeibo, perfil ni respuestas, que nada sale antes
  del permiso, que `ambiente` llega bien y que los eventos «una sola vez» no se repiten.

---

## 8. Decisiones

| Tema | Estado |
|---|---|
| `premium_demo_completed` | **Decidido (11-dic):** sale de la meta «Descubrir Premium», que se mide solo con `premium_offer_selected`. Si algún día hay una demo de Premium, se agrega en `docs/contratos/eventos.md` |
| Dónde se guarda el permiso | **Decidido** en E0-15 V1.1: `PUT /api/v1/users/me/data-consent`; la app lo lee de `GET /api/v1/users/me` |
| Eventos antes del permiso | **Decidido** en E0-15 V1.1 (PD5): no salen ni se guardan en cola; la bienvenida se mide en el servidor (sección 5.1) |
| `metodo = apple` | **Fuera del allowlist** hasta que la app tenga «Iniciar sesión con Apple». Ese PR lo agrega aquí |
| `screen_view` (5.5) | **Aprobado por David (11-dic).** Va, salvo que Nicolás diga lo contrario |
| Qué cuenta como «se comió la lección» | **Definido en E0-12** (`docs/contratos/eventos-lecciones.md` §3): la oferta con `terminada` |
