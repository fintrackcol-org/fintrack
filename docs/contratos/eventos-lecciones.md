# Contrato · Eventos de las lecciones (E0-12)

| | |
|---|---|
| **Tarjeta** | [E0-12](https://app.clickup.com/t/1dfvykj2q36) · Felipe |
| **Lo programan** | E0-13a (tabla, David) · E0-13b (ruta, Felipe) · B11-9 (envío desde la app, César) · B10-4c (tarjeta de Rin, Julián) |
| **Lo leen** | B15-11 (elige la lección cada noche) · B11-5 (`GET /api/v1/lessons/next`) · métricas de la beta |
| **Aprueban** | David y César |
| **Estado** | V1.0 · Propuesta. Queda vigente cuando David y César aprueban y se fusiona su PR |

Un **evento** es una fila que dice qué hizo una persona con una lección: la vio, la abrió, la terminó, la
rechazó. Este contrato fija qué se guarda, cómo lo manda la app y cómo se cuentan los topes de Rin. Cómo es
una lección por dentro lo dice `docs/contratos/lecciones.md` (B11-1).

---

## 1. Reglas de oro

1. **Nada de texto libre, montos ni emociones.** Todo valor sale de una lista cerrada, es un sí o no, o es
   un número con límites.
2. **Un evento se guarda una sola vez**, aunque la app lo reenvíe. Lo reconoce por su `localId`.
3. **Cada persona solo escribe y lee lo suyo.** El usuario sale del token, nunca del cuerpo ni de la URL.
4. **Se guarda siempre**, con o sin la casilla «Ayúdanos a mejorar Rinde», porque los topes de Rin lo
   necesitan. La copia en Firebase sí pide ese permiso (`ml/docs/catalogo_eventos.md` §5.3). Si las dos
   cuentas no coinciden, manda esta tabla.
5. **Es un dato personal:** que a alguien le salga L01 dice algo de sus deudas. No va a los registros
   (*logs*) del servidor, tampoco dentro de un error, y el equipo solo mira totales, nunca una persona.

---

## 2. La tabla `eventos_lecciones`

| Columna | Tipo | ¿Vacía? | Qué es |
|---|---|---|---|
| `id` | `UUID` | no | Id del servidor |
| `usuario_id` | `UUID` | no | De quién es. Se borra con la cuenta (`ON DELETE CASCADE`) |
| `leccion_id` | `VARCHAR(3)` | no | `L01` a `L35` |
| `leccion_version` | `INTEGER` | no | Versión de la lección que vio, de 1 a 9999 |
| `tipo` | `VARCHAR(20)` | no | Uno de los 12 de la sección 3 |
| `correcta` | `BOOLEAN` | sí | Si acertó. Solo en `respuesta` y `seguimiento`, y ahí es obligatoria |
| `util` | `BOOLEAN` | sí | Si le sirvió. Solo en `utilidad`, y ahí es obligatoria |
| `local_id` | `VARCHAR(34)` | no | Id que le puso el celular: `l-` y 32 caracteres hexadecimales |
| `ocurrido_at` | `TIMESTAMPTZ` | no | Cuándo pasó en el celular (sección 4.2) |
| `created_at` | `TIMESTAMPTZ` | no | Cuándo llegó al servidor |

```sql
CREATE TABLE IF NOT EXISTS eventos_lecciones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  leccion_id VARCHAR(3) NOT NULL CHECK (leccion_id ~ '^L(0[1-9]|[12][0-9]|3[0-5])$'),
  leccion_version INTEGER NOT NULL CHECK (leccion_version BETWEEN 1 AND 9999),
  tipo VARCHAR(20) NOT NULL CHECK (tipo IN (
    'ofrecida', 'abierta', 'iniciada', 'respuesta', 'terminada', 'despues', 'no_me_interesa',
    'no_es_asi', 'accion_elegida', 'accion_hecha', 'utilidad', 'seguimiento')),
  correcta BOOLEAN NULL,
  util BOOLEAN NULL,
  local_id VARCHAR(34) NOT NULL CHECK (local_id ~ '^l-[0-9a-f]{32}$'),
  ocurrido_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT eventos_lecciones_correcta_check
    CHECK ((correcta IS NOT NULL) = (tipo IN ('respuesta', 'seguimiento'))),
  CONSTRAINT eventos_lecciones_util_check
    CHECK ((util IS NOT NULL) = (tipo = 'utilidad'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_eventos_lecciones_usuario_local
  ON eventos_lecciones(usuario_id, local_id);
CREATE INDEX IF NOT EXISTS idx_eventos_lecciones_usuario_fecha
  ON eventos_lecciones(usuario_id, ocurrido_at DESC);
```

- E0-13a la agrega como los demás cambios: el siguiente parche libre en `db/patches/`, `db/init/` y
  `config/migrations.js`.
- La seguridad por fila (RLS) la activa el paso genérico que ya cubre toda tabla nueva de `public`. Por eso
  B15-11 lee por la vista `ml.v_eventos_lecciones`, que crea esa misma tarjeta con `usuario_id`,
  `leccion_id`, `tipo` y `ocurrido_at`, y que lee con el permiso de su dueño, como las demás de `ml`
  (`ml/docs/senales.md` §9). Si leyera la tabla directo, vería cero filas sin ningún error.
- El servidor nunca edita ni borra un evento. Solo desaparece al eliminar la cuenta.

---

## 3. Los 12 tipos

Una **oferta** es una persona, una lección y un día: el de `ofrecida`, en la hora de la persona
(`usuarios.timezone`). Dos `ofrecida` del mismo día son la misma oferta. Los demás eventos pertenecen a la
oferta de ese día o, si no hay, a la anterior más cercana. Se comparan **días y no horas**, porque la
demora de la red puede dejar un toque unos segundos antes de la `ofrecida` que lo causó.

| `tipo` | Cuándo lo manda la app | Evento en Firebase |
|---|---|---|
| `ofrecida` | La tarjeta de Rin se ve en el Inicio. Una vez por lección y día | `rin_lesson_offered` |
| `abierta` | Toca «Ver ahora» y se abre la lección | `rin_lesson_opened` |
| `iniciada` | Pasa de la primera pantalla | `rin_lesson_started` |
| `respuesta` | Responde la pregunta de comprensión. Solo el primer intento, con `correcta` | `lesson_answer_submitted` |
| `terminada` | Llega a la última pantalla | `rin_lesson_completed` |
| `despues` | Toca «Después» en la tarjeta | — |
| `no_me_interesa` | Toca «No me interesa» | `rin_lesson_dismissed` |
| `no_es_asi` | Toca «No es así» en «¿Por qué veo esto?» | — |
| `accion_elegida` | Toca el botón de la acción | `lesson_action_selected` |
| `accion_hecha` | La acción quedó hecha (ver abajo) | `lesson_action_completed` |
| `utilidad` | Responde «¿Te sirvió?», con `util` | `lesson_usefulness_rated` |
| `seguimiento` | Responde la pregunta de días después, con `correcta` | `lesson_followup_completed` |

- **`accion_hecha`** depende de `accion.hecha_cuando` de la lección (B11-1): con `abrir`, cuando se abre la
  pantalla; con `guardar`, cuando el servidor confirma lo primero que se guarda en la pantalla que abrió el
  botón (por ejemplo, la meta creada). Si sale de esa pantalla sin guardar, no se manda.
- **El ejercicio no manda evento.** Solo cuenta la pregunta de comprensión.
- **Cerrar la lección a la mitad tampoco.** Se sabe porque hay `abierta` y no hay `terminada`.
- El servidor **no exige orden**: sin conexión, `terminada` puede llegar antes que `abierta`.
- **L25 en la bienvenida (B22-2):** la persona la ve antes de tener cuenta. La app guarda en el celular su
  `ofrecida` y, si llegó al final, su `terminada`, y las manda con `pendingMs` cuando la persona confirma la
  cuenta donde guarda su plan (`bienvenida-sin-cuenta.md` §3). Si saltó la lección, manda solo `ofrecida`. Así
  L25 descansa 30 días (T3) y Rin no la repite recién creada la cuenta. Si el borrador se borra sin pasar a una
  cuenta, estos eventos se borran con él. A Firebase no va ninguno: son de antes del permiso.

### Qué cuenta como lección aprovechada

**Una lección está aprovechada («se la comió») cuando la oferta tiene `terminada`.** Abrirla solo muestra
curiosidad. Hacer la acción se mide aparte, porque alguien puede aprender sin necesitar la acción.

| Medida | Cuenta |
|---|---|
| Apertura | ofertas con `abierta` ÷ ofertas |
| **Aprovechada** | ofertas con `terminada` ÷ ofertas |
| Comprensión | primera `respuesta` con `correcta = true` ÷ ofertas con `respuesta` |
| Utilidad | `utilidad` con `util = true` ÷ ofertas con `utilidad` |
| Acción | ofertas con `accion_hecha` ÷ ofertas con `terminada` |

Si por error una oferta trae dos veces el mismo tipo, vale la de `ocurrido_at` más temprano.

---

## 4. `POST /api/v1/lessons/:id/events`

Con sesión (`requireAuth`). `:id` es la lección, de `L01` a `L35`. Un evento por petición. Toda respuesta
de la ruta lleva `Cache-Control: private, no-store`. El 400 de un JSON dañado y el 413 salen antes de llegar
a ella, y no traen datos.

### 4.1 Cuerpo

| Campo | Tipo | Obligatorio | Regla |
|---|---|---|---|
| `localId` | texto | sí | `l-` y 32 hexadecimales en minúscula: 16 bytes al azar, igual que `newLocalId()` pero con `l-` en vez de `m-`. Se crea al ocurrir el evento y **no cambia al reenviar** |
| `tipo` | texto | sí | Uno de los 12 |
| `version` | entero | sí | La `version` que trajo la lección, de 1 a 9999 |
| `correcta` | sí/no | solo en `respuesta` y `seguimiento` | En otro tipo, 400 |
| `util` | sí/no | solo en `utilidad` | En otro tipo, 400 |
| `pendingMs` | entero | no (0) | Milisegundos que esperó en la cola del celular, de 0 a 180 días |

**Cualquier otro campo responde 400.** Así nadie cuela un texto o un monto por error. Un campo que no aplica
se omite; `null` también responde 400.

```http
POST /api/v1/lessons/L01/events
Authorization: Bearer <token>

{ "localId": "l-0f3a9c1e5b7d42688e1f0a2b3c4d5e6f", "tipo": "respuesta", "version": 1, "correcta": true }
```

### 4.2 Cuándo ocurrió

El servidor guarda `ocurrido_at = now() − pendingMs`, igual que los movimientos sin conexión
(`registrado_at`). La app **no manda una fecha**: si el reloj del celular está mal puesto, la fecha saldría
mal y se dañarían los topes. `pendingMs` se vuelve a calcular en cada envío, y vale el del primero que llegó.

### 4.3 Respuestas

| Código | Cuándo | Cuerpo |
|---|---|---|
| **201** | Evento nuevo | `{ "evento": { … } }` |
| **200** | Ese `localId` ya estaba guardado. No crea otra fila ni cambia la que hay | `{ "evento": { … } }` con lo guardado la primera vez |
| **400** `VALIDATION_ERROR` | Lección, tipo o campo inválido, campo de más, o cuerpo que no es JSON | `{ "error": { "code", "message", "details" } }`. Con un JSON dañado no hay `details` |
| **401** `UNAUTHORIZED` o `TOKEN_EXPIRED` | Sin token, token inválido o vencido, o la cuenta ya se borró | `{ "error": { "code", "message" } }` |
| **413** `PAYLOAD_TOO_LARGE` | Cuerpo de más de 100 kB | igual |
| **429** `RATE_LIMITED` | Más de 300 peticiones en 24 horas de la misma persona | igual |
| **500** `INTERNAL_ERROR` | Falla del servidor | igual |

```json
{
  "evento": {
    "id": "6b1f3c2a-8d4e-4f5a-9b7c-1e2d3f4a5b6c",
    "leccion": "L01",
    "version": 1,
    "tipo": "respuesta",
    "correcta": true,
    "util": null,
    "localId": "l-0f3a9c1e5b7d42688e1f0a2b3c4d5e6f",
    "ocurridoEn": "2027-01-18T14:05:09.000Z"
  }
}
```

- **Sin duplicar:** `INSERT … ON CONFLICT (usuario_id, local_id) DO NOTHING RETURNING`, como
  `transactions.repository.js`. Si no devuelve fila, se busca la que ya estaba y se responde 200. Dos envíos
  a la vez dejan una sola fila.
- **El mismo `localId` en otra persona no choca:** la llave incluye al usuario.
- Los `details` nombran el campo, nunca repiten el valor recibido.
- **Cuenta borrada con el token todavía vivo:** la base rechaza la fila (error `23503`) y se responde 401, no
  500, para que la app no reintente. Cualquier otro error de la base se relanza sin su `detail`, que trae la
  fila completa.
- El servidor no revisa si la lección existe todavía: un evento atrasado de una lección retirada también vale.

### 4.4 Qué hace la app

| Le pasa | Hace |
|---|---|
| 201 o 200 | Saca el evento de la cola |
| Sin conexión, 429 o 5xx | Lo deja en la cola y reintenta más tarde con el **mismo** `localId` |
| 401 | Renueva la sesión y reintenta. Si la sesión se cerró, la cola espera a esa misma persona |
| 400, 413 o cualquier otro 4xx | Lo descarta: reintentarlo daría siempre lo mismo |
| Más de 180 días en la cola | Lo descarta |

La cola es de cada persona y se borra al eliminar la cuenta. Mandar un evento nunca bloquea la pantalla ni
le muestra un error a la persona.

---

## 5. Topes de Rin

Los aplican igual B15-11 (al elegir en la noche) y B11-5 (al servir la lección), porque un evento puede
llegar después de que corrió la noche. El día es el de la persona (`usuarios.timezone`) y sale de
`ocurrido_at`.

| Regla | Qué dice |
|---|---|
| **T1. Cerrada hoy** | Si hoy hay `terminada`, `despues`, `no_me_interesa` o `no_es_asi` de **cualquier** lección, no sale ninguna más hoy |
| **T2. Una al día** | Si hoy ya hubo `ofrecida` de una lección y no aplica T1, solo puede salir **esa misma**. Si hubo dos (por ejemplo, en dos celulares), la última |
| **T3. Descanso de 30 días** | Una lección no sale si su última `ofrecida` fue hace menos de 30 días. Excepciones: la de hoy (T2), y la que tiene un `despues` del mismo día de esa `ofrecida` o posterior, que puede volver desde el día siguiente si desde ese día no hay una `terminada`. Esta última vale hasta el segundo «Después» (abajo) |
| **T4. «No me interesa»** | Esa lección no vuelve a salir nunca. Las demás del mismo tema sí |
| **T5. «No es así»** | Esa lección no sale hasta 30 días después de ese evento |

T2 existe para que la tarjeta no desaparezca si la persona recarga el Inicio o cierra la app sin tocarla.

**El tercer «Después».** Si la última oferta de una lección tiene `despues`, y también otras dos ofertas suyas de
los 29 días anteriores, la lección descansa los 30 días de T3, contados desde esa última oferta. Cuando vuelve,
esas tres ya no cuentan. Sin este límite, la lección de mayor prioridad volvería todos los días y taparía a las
demás.

**Casos de referencia.** Hoy es 20 de enero:

| # | Eventos de la persona | ¿Puede salir L01? | ¿Y L08? | Por |
|---|---|---|---|---|
| C1 | Ninguno | sí | sí | — |
| C2 | L01 `ofrecida` hoy | sí | no | T2 |
| C3 | L01 `ofrecida` y `abierta` hoy | sí | no | T2 |
| C4 | L01 `ofrecida` y `terminada` hoy | no | no | T1 |
| C5 | L01 `ofrecida` y `despues` hoy | no | no | T1 |
| C6 | L01 `ofrecida` y `despues` ayer | sí | sí | T3 |
| C7 | L01 `ofrecida` ayer, sin tocarla | no | sí | T3 |
| C8 | L01 `ofrecida` el 22 de diciembre (29 días) | no | sí | T3 |
| C9 | L01 `ofrecida` el 21 de diciembre (30 días) | sí | sí | T3 |
| C10 | L01 `no_me_interesa` hace un año | no | sí | T4 |
| C11 | L01 `ofrecida` y `no_es_asi` el 22 de diciembre | no | sí | T3 y T5 |
| C12 | L01 `ofrecida` hoy a las 11:30 p. m., enviada mañana | mañana: no | mañana: sí | T3, con el día de `ocurrido_at` |
| C13 | Ayer, L01 `ofrecida` a las 12:00:06 y `despues` a las 12:00:03, por la demora de la red | sí | sí | T3, que compara días |
| C14 | L01 `ofrecida` y `despues` el 10 de enero, y otra vez `ofrecida` ayer, sin tocarla | no | sí | T3, con la última `ofrecida` |
| C15 | Ayer, L01 `ofrecida`, `despues` y luego `terminada` desde otro celular | no | sí | T3: ya la terminó |
| C16 | L01 `ofrecida` y `despues` el 5, el 12 y el 19 de enero | no | sí | T3: tercer «Después» |
| C17 | L01 `ofrecida` y `despues` el 12 y el 19 de enero | sí | sí | T3: van dos |
| C18 | L01 `ofrecida` y `despues` el 7, el 14 y el 21 de diciembre | sí | sí | T3: ya descansó 30 días |

---

## 6. Qué se prueba (E0-13a y E0-13b)

- 201 con cada uno de los 12 tipos y 200 al repetir el mismo `localId`, con una sola fila.
- Cinco envíos iguales a la vez dejan una sola fila.
- 400 con `L00`, `L36`, `l01`, un tipo desconocido, un campo de más, `correcta` en `abierta`, `respuesta` sin
  `correcta`, un `localId` con otro formato y `pendingMs` negativo o de más de 180 días.
- 401 sin token y con token vencido.
- Dos personas con el mismo `localId` guardan una fila cada una, y ninguna ve la de la otra.
- Al eliminar la cuenta no queda ningún evento. Un envío posterior con el token viejo da 401, y el registro
  del servidor no trae el usuario ni la lección.
- La petición 301 del día da 429 y no guarda.
- Los casos C1 a C18 (B11-5 y B15-11).
- L25 vista en la bienvenida, terminada o saltada, no vuelve a salir en 30 días después de crear la cuenta (B22-2).

---

## 7. Decisiones y por qué

| Decisión | Por qué | Qué se descartó |
|---|---|---|
| Lección aprovechada = `terminada` | Es lo único que prueba que vio todo el contenido | `abierta` (solo es curiosidad) y `accion_hecha` (no siempre hace falta) |
| `pendingMs` en vez de una fecha | Un reloj mal puesto no daña los topes, y ya se usa en movimientos | Mandar la hora del celular |
| `localId` con formato fijo | Con texto abierto, alguien podría guardar ahí un nombre o un monto | Hasta 64 caracteres, como en movimientos |
| «No me interesa» quita la lección, no el tema | Un toque en una lección de deudas no debe esconder todas las de deudas | Callar el tema por 30 días |
| «Después» no gasta el descanso de 30 días, salvo el tercero | La persona pidió verla después, no dejar de verla. Pero si siempre la aplaza, esa lección taparía a las demás | Que descanse 30 días desde el primero, o que vuelva sin límite |
| La oferta no tiene columna propia | La persona, la lección y el día ya la identifican | Una columna `oferta_id` |
| 400 para un campo inválido | Lo pide la tarjeta, y la app trata igual todos los 4xx que no se arreglan reintentando | El 422 que usan movimientos y presupuestos |
| Límite por persona y no por IP | En un mismo wifi, unos no le gastan el cupo a otros | 120 por minuto por IP |
