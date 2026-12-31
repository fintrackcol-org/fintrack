# Contrato · Las lecciones de Rin (B11-1)

| | |
|---|---|
| **Tarjeta** | [B11-1](https://app.clickup.com/t/1dfvykj2ptq) · Felipe |
| **Escriben contenido** | Julián: B11-2a (L01, L02 y L05), B11-2b (L08, L09 y L19), B11-3 (L11 y L22), B22-1 (L25) y B19-3 (L23 y L24) |
| **Lo programan** | B11-5, B11-6a y B11-6b (servidor, Felipe) · B11-8a en adelante (pantallas, César) · B10-4c (tarjeta de Rin, Julián) |
| **Aprueban** | David, Nicolás y César |
| **Estado** | V1.1 · Propuesta. Queda vigente cuando los tres aprueban y se fusiona su PR |
| **Qué cambió en la V1.1** | Sección 6, con la revisión de Nicolás: el aviso de la próxima tarjeta (`cardNext`) ya no calla a Rin, y Rin espera a que el Inicio termine de cargar |

Una **lección** es una explicación de 30 a 90 segundos que Rin ofrece cuando algo pasa con la plata de la
persona. Este contrato fija cómo es por dentro (un archivo JSON), cómo la entrega el servidor y cuándo sale
en el Inicio.

No repite lo que ya dicen otros documentos:

- **Qué señal dispara cada lección y su prioridad:** [senales.md](../../ml/docs/senales.md) (B18-2), §6.
- **Qué cara pone Rin en cada caso:** [estados-rin.md](../../ml/reglas/estados-rin.md) (B10-2).
- **Qué eventos se guardan y los topes de Rin (T1 a T5):** `docs/contratos/eventos-lecciones.md` (E0-12), §5.

---

## 1. Reglas de oro

1. **Una sola copia de cada lección:** `backend/src/content/lessons/L01.json`. El ML solo guarda el ID
   (`L01`). No existe `ml/lecciones` ni una prueba que compare dos copias.
2. **Ninguna cifra de la persona se escribe en el archivo.** Van como marcadores (`{falta}`) y los llena el
   servidor.
3. **«¿Por qué veo esto?» nombra lo que pasó**, nunca el perfil interno (estable, por organizar o
   prioritario) ni la palabra «perfil».
4. **Si algo falta, no sale ninguna lección.** Mejor nada que una lección con un hueco o un dato viejo.
5. **Las lecciones no piden casilla de permiso** y son solo en español. Lo de la casilla cambia si el
   concepto legal de E0-14 lo exige.
6. **Nunca se sugiere pagar solo el mínimo**, prestarse más plata ni dejar de pagar.

---

## 2. El archivo de una lección

Todos los campos son obligatorios, salvo los marcados como opcionales. Un campo que no está en esta tabla
hace fallar la validación. La última columna dice si llega a la app.

| Campo | Tipo | Regla | ¿Llega a la app? |
|---|---|---|---|
| `id` | texto | `L01` a `L35`, igual al nombre del archivo | sí |
| `version` | entero | Empieza en 1. Sube con **cualquier** cambio que la persona pueda ver | sí |
| `idioma` | texto | Siempre `"es"` | sí |
| `pilar` | texto | `deuda`, `planificacion`, `ahorro` o `conciencia` | sí |
| `titulo` | texto | Hasta 60 caracteres. Encabeza la pantalla | sí |
| `duracion_s` | entero | De 30 a 90 | sí |
| `senales_requeridas` | lista | De 1 a 3 señales de la sección 2.1 | no |
| `etapa_minima` | entero | 0, 1 o 2 (`senales.md` §6) | no |
| `exclusiones` | lista de textos | Notas para quien revisa. El servidor no las lee. Puede ir vacía | no |
| `rin` | objeto | `emocion` (nombre de `RinEmotion`) y `gesto` (nombre de `RinGesture` o `null`) | sí |

Las **9 partes** del catálogo v3.3 (§5.1):

| Parte | Campo | Contenido | ¿Llega a la app? |
|---|---|---|---|
| 1. Concepto | `concepto` | `texto`: la idea en una frase, hasta 160 caracteres | sí |
| 2. Condición | `condicion` | `regla` (`"alguna"` o `"todas"` las señales) y `por_que` (un texto por cada señal requerida) | solo como `por_que` |
| 3. Explicación | `explicacion` | De 1 a 3 textos, hasta 280 caracteres cada uno. Uno por pantalla | sí |
| 4. Ejercicio | `ejercicio` | Ver 2.2 | sí |
| 5. Retroalimentación | `retroalimentacion` | `acierto` y `desacierto`, o solo `neutra` si el ejercicio no tiene respuesta correcta | sí |
| 6. Acción | `accion` | `texto` del botón, `ruta` y `hecha_cuando` (`"abrir"` o `"guardar"`) | sí |
| 7. Seguimiento | `seguimiento` | `dias` (7), `pregunta`, `opciones` y `correcta` | no; lo sirve B19-6 |
| 8. Comprensión | `comprension` | `pregunta`, `opciones`, `correcta`, `acierto` y `desacierto` | sí |
| 9. Fuentes | `fuentes` | De 1 a 3: `titulo`, `url` (https) y `revisada` (`AAAA-MM-DD`) | sí |

Opcional: **`ayuda`**, de 1 a 3 líneas de atención (la usa L05). Cada una lleva `nombre`, `contacto` (el texto
que se ve, por ejemplo un teléfono) y `url` (`tel:` o `https:`, lo que se abre al tocarla). Llega a la app.

**Orden de las pantallas:** concepto → explicación (una por texto) → ejercicio con su retroalimentación →
comprensión → **pantalla final**, con la acción, la ayuda, las fuentes y «¿Te sirvió?». `terminada` se manda
al mostrar la pantalla final; responder «¿Te sirvió?» o tocar la acción es opcional.

- **`opciones`** siempre es una lista de 2 a 4 objetos `{ "id": "a", "texto": "…" }`, y `correcta` es el `id`
  de una de ellas.
- **Emoción:** `pensativo` en todas (`estados-rin.md` §3). El gesto lo pone cada lección. L02 usa `asentir`
  hasta que la app porte `senalar` (B10-8); ese día L02 sube de versión.
- **`ruta`** es una ruta de `routes.dart` de la app que empieza por `/app/`, o el marcador `{origen_ruta}`.
  La app solo abre rutas que conoce. Con cualquier otra, no muestra el botón.
- **`hecha_cuando`** decide cuándo se manda `accion_hecha` (E0-12 §3).

### 2.1 Señales que se pueden nombrar

`S01`, `S02`, `S10`, `S12`, `S14`, `S15` y `S18` del catálogo, y tres que salen de lo que la persona contó:
`debe_a_persona`, `bienvenida` e `ingreso_declarado`. Cada una se calcula como dice `senales.md` §4.

| Lección | `senales_requeridas` | `regla` | `pilar` |
|---|---|---|---|
| L01 | `S10` | alguna | deuda |
| L02 | `S12`, `S14` | alguna | deuda |
| L05 | `debe_a_persona` | alguna | deuda |
| L08 | `S14`, `ingreso_declarado` | alguna | planificacion |
| L09 | `S15` | alguna | planificacion |
| L11 | `S01` | alguna | conciencia |
| L19 | `S14`, `S18` | todas | ahorro |
| L22 | `S02` | alguna | conciencia |
| L23 | `S12` | alguna | deuda |
| L24 | `S12` | alguna | deuda |
| L25 | `bienvenida` | alguna | planificacion |

El archivo **nombra** las señales; el umbral vive en la consulta de la noche (B15-6). Por ejemplo, L19
necesita que S14 diga que **no** hay déficit, y L24, que las deudas tengan tasa. Si este cuadro y
`senales.md` no coinciden, manda `senales.md`. Para agregar otra lección (L03, por ejemplo), primero se agrega
aquí su fila.

### 2.2 Los 6 tipos de ejercicio

Todos llevan `tipo` y `pregunta`. Es para pensar: ninguna respuesta se guarda ni manda evento.

| `tipo` | Qué hace la persona | Campos | Retroalimentación |
|---|---|---|---|
| `seleccion` | Escoge una opción | `opciones`, `correcta` | `acierto` y `desacierto` |
| `prediccion` | Adivina antes de ver la respuesta | `opciones`, `correcta` | `acierto` y `desacierto` |
| `ordenar` | Pone las opciones en orden | `opciones`, `orden_correcto` (todos los `id`, sin repetir) | `acierto` y `desacierto` |
| `comparacion` | Mira dos casos y escoge uno | 2 `opciones` con `detalle`, `correcta` | `acierto` y `desacierto` |
| `simulacion` | Mueve un valor y ve el resultado | `opciones` con `resultado` | `neutra` |
| `reflexion` | Escoge lo que más se le parece | `opciones` | `neutra` |

Si la respuesta depende de los datos de la persona (por ejemplo, cuál deuda va primero en L23), `correcta`,
cada `id` de `orden_correcto` y los textos de `opciones` pueden ser marcadores. En ese caso el servidor
revisa, después de llenarlos, que apunten a una opción y no se repitan. Si no, la lección no sale (V7).
`comprension` y `seguimiento` no llevan marcadores en `correcta`.

### 2.3 Marcadores

- Se escriben `{nombre}`: minúsculas, números y guion bajo, empezando por letra. Cualquier otra llave suelta
  hace fallar la validación.
- El servidor tiene la lista de marcadores que sabe llenar para cada lección (B11-6a). **Quien escribe una
  lección propone los suyos en su PR**, con una tabla como la de L01, y Felipe los agrega a la lista en esa
  misma PR. Por eso escribir L02 a L25 no espera a este contrato.
- La plata llega ya escrita, con `formatMoney` (`$ 180.000`).
- El servidor los cambia **en una sola pasada**. Si el nombre de una tarjeta trae `{falta}`, sale tal cual y
  no se vuelve a llenar. La app lo pinta como texto normal, sin interpretar enlaces ni formato.
- Si uno de los que se van a entregar queda sin valor, la lección no sale. Los de un `por_que` que no se usa
  no cuentan.

**Los de L01:**

| Marcador | Qué es | Tarjeta | Cuenta a cuotas |
|---|---|---|---|
| `{origen_nombre}` | De qué es el pago | «tu tarjeta» y su `nombre` | «la cuota de tu deuda con» y `persona`, que es a quién le debe |
| `{abonado}` | Lo que ya pagó | `cyclePaid` | `{total}` menos `{falta}` |
| `{total}` | Lo que tocaba pagar | `cycleTotal` | valor de la primera cuota sin cubrir, en `schedule()` |
| `{falta}` | Lo que falta | `cycleRemaining` | `progress().next.amount` |
| `{origen_ruta}` | A dónde lleva el botón | `/app/tarjetas/{id}` | `/app/cuentas/{id}` |

`{origen_nombre}` lleva las palabras de antes porque una cuenta no tiene nombre propio, solo `persona`. Sin ellas
diría «Pagaste una parte de Carlos». Con ellas dice «Pagaste una parte de la cuota de tu deuda con Carlos:
$ 50.000 de $ 100.000». Si el nombre de la tarjeta ya empieza por «tarjeta», va solo «tu» y el nombre.

En la cuenta se usa la **primera cuota sin cubrir** y no la última vencida, porque los abonos llenan las
cuotas en orden. Si hay varias deudas con pago parcial, va primero la tarjeta y, entre iguales, la que vence
antes.

### 2.4 Qué revisa la validación

Una prueba del servidor (B11-4) lee todos los archivos y falla si:

- falta un campo, sobra uno o tiene otro tipo;
- `id` no coincide con el nombre del archivo, o hay dos iguales;
- `por_que` no tiene un texto por cada señal requerida, o tiene uno de más;
- un valor incumple la columna «Regla» de la sección 2 o las tablas 2.1 y 2.2 (por ejemplo, un pilar o un
  gesto que no existe, 5.000 segundos o cero fuentes);
- `correcta` u `orden_correcto` no apuntan a sus opciones ni son un marcador (que solo se acepta en `ejercicio`),
  o se repite un `id` de opción;
- hay una cifra de plata escrita, aunque sea de ejemplo: `$` y un número, o un número seguido de «mil»,
  «millón», «millones», «peso» o «pesos»;
- hay una llave suelta, un marcador que no está en la lista de esa lección (`{fatla}`), o una
  ruta que no empieza por `/app/`;
- un texto que dice Rin trae, sin mirar tildes ni mayúsculas, algo que él no usa: palabras que empiecen por
  *culpa*, *culpable*, *deberias*, *fracas*, *garantiza*, *cuidado*, *alerta*, *perfil* o *prioritari*, o la
  frase *por organizar*. En `por_que` tampoco va *estable*. No se revisan los títulos de `fuentes` ni `exclusiones`.

Todo esto se revisa en el **archivo**, antes de llenar los marcadores. En la respuesta no, porque una persona
puede llamar «Prioritaria» a su tarjeta.

---

## 3. Ejemplo: L01 completa

`backend/src/content/lessons/L01.json`. B11-2a puede pulir los textos; los campos quedan así.

```json
{
  "id": "L01",
  "version": 1,
  "idioma": "es",
  "pilar": "deuda",
  "titulo": "Pagar una parte también cuenta",
  "duracion_s": 60,
  "senales_requeridas": ["S10"],
  "etapa_minima": 0,
  "exclusiones": ["Pago acordado con el acreedor: es un falso positivo conocido"],
  "rin": { "emocion": "pensativo", "gesto": "asentir" },
  "concepto": {
    "texto": "Lo que queda sin pagar puede seguir sumando intereses."
  },
  "condicion": {
    "regla": "alguna",
    "por_que": {
      "S10": "Pagaste una parte de {origen_nombre}: {abonado} de {total}. Faltan {falta}."
    }
  },
  "explicacion": [
    "Pagar una parte baja lo que debes. Eso ya es un avance.",
    "Lo que falta sigue pendiente. Si tu deuda cobra intereses, se calculan sobre eso. Y si fue menos del mínimo, también pueden cobrarte mora.",
    "Cuando se paga solo el mínimo mes a mes, la deuda dura más y termina costando más."
  ],
  "ejercicio": {
    "tipo": "prediccion",
    "pregunta": "Dos personas deben lo mismo, con la misma tasa de interés y sin compras nuevas. Una paga siempre el mínimo y la otra paga más. ¿Quién termina primero?",
    "opciones": [
      { "id": "a", "texto": "La que paga el mínimo" },
      { "id": "b", "texto": "La que paga más" },
      { "id": "c", "texto": "Las dos al tiempo" }
    ],
    "correcta": "b"
  },
  "retroalimentacion": {
    "acierto": "Eso es. Cada peso de más baja la deuda y los intereses que vienen.",
    "desacierto": "Termina primero la que paga más: debe menos cada mes y le cobran menos intereses."
  },
  "accion": {
    "texto": "Ver lo que falta",
    "ruta": "{origen_ruta}",
    "hecha_cuando": "abrir"
  },
  "seguimiento": {
    "dias": 7,
    "pregunta": "Si una deuda cobra intereses y pagas solo una parte, ¿sobre qué se calculan?",
    "opciones": [
      { "id": "a", "texto": "Sobre lo que falta por pagar" },
      { "id": "b", "texto": "Sobre lo que ya pagaste" }
    ],
    "correcta": "a"
  },
  "comprension": {
    "pregunta": "¿Qué pasa si pagas solo el mínimo todos los meses?",
    "opciones": [
      { "id": "a", "texto": "La deuda se acaba más rápido" },
      { "id": "b", "texto": "Pagas más intereses en total" },
      { "id": "c", "texto": "No cambia nada" }
    ],
    "correcta": "b",
    "acierto": "Así es. La deuda dura más y cuesta más.",
    "desacierto": "Pagas más intereses en total, porque la deuda dura más tiempo."
  },
  "fuentes": [
    {
      "titulo": "El Espectador: cómo leer la factura de la tarjeta de crédito",
      "url": "https://www.elespectador.com/economia/como-leer-la-factura-de-la-tarjeta-de-credito-article-753275/",
      "revisada": "2026-12-30"
    },
    {
      "titulo": "Portafolio: consecuencias de pagar menos del mínimo de la tarjeta de crédito",
      "url": "https://www.portafolio.co/economia/finanzas/cuidado-pagar-menos-del-minimo-en-su-tarjeta-de-credito-trae-consecuencias-graves-641163",
      "revisada": "2026-12-30"
    }
  ]
}
```

---

## 4. `GET /api/v1/lessons/next`

Con sesión (`requireAuth`). No recibe parámetros. El usuario sale del token. Toda respuesta lleva
`Cache-Control: private, no-store`, porque trae cifras de la persona.

| Código | Cuándo | Cuerpo |
|---|---|---|
| **200** | Hay una lección para mostrar | `{ "leccion": { … } }` |
| **200** | No hay (sección 4.2) | `{ "leccion": null }` |
| **401** `UNAUTHORIZED` o `TOKEN_EXPIRED` | Sin token, token inválido o vencido | `{ "error": { "code", "message" } }` |
| **500** `INTERNAL_ERROR` | Falla del servidor. La app la trata como «no hay» y no muestra error | igual |

Vacío es `{ "leccion": null }` y no un 204, para que la app lea siempre un JSON con la misma forma. No dice
el motivo; tampoco va en un encabezado.

### 4.1 Respuesta de L01

Persona simulada. **Las cifras y el nombre son inventados.**

```json
{
  "leccion": {
    "id": "L01",
    "version": 1,
    "idioma": "es",
    "pilar": "deuda",
    "titulo": "Pagar una parte también cuenta",
    "duracion_s": 60,
    "por_que": "Pagaste una parte de tu tarjeta Visa de ejemplo: $ 120.000 de $ 300.000. Faltan $ 180.000.",
    "rin": { "emocion": "pensativo", "gesto": "asentir" },
    "concepto": {
      "texto": "Lo que queda sin pagar puede seguir sumando intereses."
    },
    "explicacion": [
      "Pagar una parte baja lo que debes. Eso ya es un avance.",
      "Lo que falta sigue pendiente. Si tu deuda cobra intereses, se calculan sobre eso. Y si fue menos del mínimo, también pueden cobrarte mora.",
      "Cuando se paga solo el mínimo mes a mes, la deuda dura más y termina costando más."
    ],
    "ejercicio": {
      "tipo": "prediccion",
      "pregunta": "Dos personas deben lo mismo, con la misma tasa de interés y sin compras nuevas. Una paga siempre el mínimo y la otra paga más. ¿Quién termina primero?",
      "opciones": [
        { "id": "a", "texto": "La que paga el mínimo" },
        { "id": "b", "texto": "La que paga más" },
        { "id": "c", "texto": "Las dos al tiempo" }
      ],
      "correcta": "b"
    },
    "retroalimentacion": {
      "acierto": "Eso es. Cada peso de más baja la deuda y los intereses que vienen.",
      "desacierto": "Termina primero la que paga más: debe menos cada mes y le cobran menos intereses."
    },
    "accion": {
      "texto": "Ver lo que falta",
      "ruta": "/app/tarjetas/00000000-0000-4000-8000-000000000001",
      "hecha_cuando": "abrir"
    },
    "comprension": {
      "pregunta": "¿Qué pasa si pagas solo el mínimo todos los meses?",
      "opciones": [
        { "id": "a", "texto": "La deuda se acaba más rápido" },
        { "id": "b", "texto": "Pagas más intereses en total" },
        { "id": "c", "texto": "No cambia nada" }
      ],
      "correcta": "b",
      "acierto": "Así es. La deuda dura más y cuesta más.",
      "desacierto": "Pagas más intereses en total, porque la deuda dura más tiempo."
    },
    "fuentes": [
      {
        "titulo": "El Espectador: cómo leer la factura de la tarjeta de crédito",
        "url": "https://www.elespectador.com/economia/como-leer-la-factura-de-la-tarjeta-de-credito-article-753275/",
        "revisada": "2026-12-30"
      },
      {
        "titulo": "Portafolio: consecuencias de pagar menos del mínimo de la tarjeta de crédito",
        "url": "https://www.portafolio.co/economia/finanzas/cuidado-pagar-menos-del-minimo-en-su-tarjeta-de-credito-trae-consecuencias-graves-641163",
        "revisada": "2026-12-30"
      }
    ]
  }
}
```

**`por_que`** es el texto de la señal que eligió la lección esa noche. Para saber cuál fue,
`ml.leccion_sugerida` guarda `senal` junto al ID (B15-10). Si valían varias, guarda la primera de
`senales_requeridas`; en L19, `S18`.

**La app ignora los campos que no conoce**, así se pueden agregar otros sin romper versiones viejas. Si no
entiende el `tipo` del ejercicio, hace como si no hubiera lección. Si no conoce el gesto, Rin se queda quieto.

**La lección abierta se queda en memoria** hasta que la persona sale de ella, aunque la app vuelva a pedir. Si
`/app/lecciones/{id}` se abre sin tenerla, la app llama esta ruta y, si no llega esa misma lección, va al
Inicio.

### 4.2 Cuándo responde vacío

El servidor revisa en este orden y para en el primero que se cumpla:

| # | Caso | Detalle |
|---|---|---|
| V1 | El idioma no es español | `currentRegion().language` distinto de `es`. `Accept-Language: en`, `pt` o `zh` dan vacío. Sin encabezado, o con un idioma que Rinde no tiene (`fr`), el servidor usa `es` y sí hay lección |
| V2 | No hay lección sugerida para hoy | La noche no eligió, falló, o la fila es de otro día. «Hoy» es el día de `usuarios.timezone` |
| V3 | La persona ya cerró una hoy | «Después», «No me interesa», «No es así» o la terminó (T1) |
| V4 | Otro tope la frena | Ya salió otra hoy, la misma salió hace menos de 30 días, o la rechazó antes (T2 a T5) |
| V5 | Hay un pago en riesgo y la lección no sirve para eso | Sección 5 |
| V6 | Lo que la disparó ya no es cierto | Por ejemplo, L01 y la persona ya pagó lo que faltaba. Se revisa en vivo con S10, S12, S14 y `debe_a_persona`, que salen de las tablas del servidor. Con las demás vale lo que dijo la noche |
| V7 | Falta un marcador | Por ejemplo, borró la tarjeta |
| V8 | El archivo no existe o no pasa la validación | Además deja un aviso en los registros con el ID de la lección, sin datos de la persona |

- **La misma lección se vuelve a entregar durante el día** mientras la persona no la cierre ni la termine.
  Si no, recargar el Inicio la haría desaparecer. El servidor no anota nada al responder: el tope cuenta
  desde que la app manda `ofrecida`.
- Los topes se revisan otra vez aquí, aunque la noche ya los aplicó, porque un evento sin conexión puede
  llegar después.
- El servidor no cambia por otra lección si la de hoy no pasa. Espera a la noche siguiente.

### 4.3 El resto de rutas

`POST /api/v1/lessons/:id/events` está completo en `eventos-lecciones.md` (E0-12): tipos, `localId` para no
duplicar, respuestas y topes.

---

## 5. Con un pago en riesgo

**Solo salen L01, L02, L05, L23, L24 y L08.** Las cinco primeras son de deuda. L08 («cuánto gastar hoy») es
de planificación, pero responde justo a que la plata no alcanza (`senales.md` §6).

- **El filtro lo hace el servidor** (B11-6a), por ID de lección. La app no vuelve a filtrar por `pilar`:
  bloquearía L08.
- **Hay un pago en riesgo**, igual en la noche y en esta ruta, si se cumple una de tres: el número libre está
  en negativo (`getFree` con `status: "negative"`), el saldo de hoy está bajo cero, o hay un pago parcial
  (S10). Si el cálculo falla, la ruta responde 500 y no sale lección.
- **Si no se sabe** (`status: "missing_data"`, sin pago parcial y sin saldo bajo cero), el servidor entrega la
  lección y decide el Inicio (sección 6).
- **Es la única definición para elegir la lección.** Suma el saldo bajo cero a la de `senales.md` §6, y la
  noche también lo mira, solo para filtrar: `deficit` se sigue escribiendo igual. La R1 de `estados-rin.md`
  solo decide la cara de Rin; desde su versión 0.8 dice lo mismo que esta sección.
- **La app vuelve a pedir la lección** cuando cambian los datos del Inicio o el día. Así no queda en pantalla
  una que ya no toca. Antes de pedirla, envía los eventos que tenga en cola.

---

## 6. Prioridad en el Inicio

**Aviso, después invitación y después Rin.** Sale una cosa a la vez, con dos excepciones: el aviso de la próxima
tarjeta y el acceso a Mi plata. Con esas dos, Rin sale debajo. Gana la primera fila que se cumple.

| # | Lo que hay en el Inicio | Qué se ve | ¿Sale Rin? |
|---|---|---|---|
| 1 | Un aviso que calla a Rin: `cardLate`, `budgetExceeded`, `cardSoon` o `budgetWarning` | El aviso | No |
| 2 | El aviso de la próxima tarjeta (`cardNext`) | El aviso y, **debajo**, la tarjeta de Rin | Sí |
| 3 | La invitación (`MoneyInviteCard`) | La invitación | No. B10-4c agrega esta condición: hoy `RinCard` solo mira el aviso |
| 4 | El acceso a Mi plata (`MoneySetupLink`) | El acceso y, **debajo**, la tarjeta de Rin | Sí |
| 5 | Nada de lo anterior | La tarjeta de Rin | Sí |

**Por qué `cardNext` no calla a Rin.** Sale cuando alguien debe en una tarjeta que no figura como pagada y
faltan más de 3 días, aunque ya haya abonado una parte. Es justo el caso de L01: si callara a Rin, esa lección
nunca saldría por una tarjeta. Los otros cuatro sí lo callan, porque piden atención ya. Por eso, L01 de una
tarjeta sale mientras ninguna tarjeta por pagar esté atrasada o a 3 días o menos, y ningún presupuesto avise.

El acceso a Mi plata es un enlace pequeño y puede quedarse muchos días. Si callara a Rin, quien no ha
completado su plata nunca vería una lección, y a esa persona le sirven.

**Rin espera a que el Inicio termine de cargar.** No sale hasta que hayan llegado bien los datos que deciden si le
toca: el perfil, el plan, la cifra libre (si la hay), los totales del mes, **las tarjetas y los presupuestos**.

- Si uno está cargando por primera vez, Rin no sale. Al cambiar el día o la sesión se espera igual, porque la app
  suelta los datos anteriores.
- Si el último intento de uno falló, Rin no sale hasta que ese dato cargue bien.
- Al recargar el Inicio con todo ya cargado, Rin sigue si ya se veía. Si no se veía, espera a que termine.
- `ofrecida` se manda cuando la tarjeta de Rin se ve, nunca durante la espera. Si no, Rin podría aparecer un
  segundo, taparse con un aviso y descansar 30 días (T3) sin que nadie lo leyera.
- Hoy la app no distingue «no hay aviso» de «las tarjetas o los presupuestos no han llegado, o fallaron»: en los
  dos casos `notice` es `null`. B10-4c lo revisa en `rinHomeOfferProvider`, donde irán las otras condiciones de esa tarjeta.

**Lo que ya está programado y cambia por el aviso:** la línea de `RinCard` en `home_screen.dart` (B10-4b) y la fila
E4 de `rinStateFor` (B10-3), que hoy callan a Rin con cualquier aviso. Aparte va lo de `HeroMissing`, más abajo.
Todo lo hace B10-4c, con el visto bueno de Nicolás, y pone al día `RIN_EN_MOBILE.md` (B10-6). El saludo de la cuenta
vacía queda como está.

**Rin tampoco sale** si está silenciado, sin conexión, con datos viejos o con error, con la cuenta sin
movimientos, o si **falta el saldo**. La cara y el texto de cada caso están en `estados-rin.md` §2.

**Si falta otro dato, como el día de pago, pero se sabe el saldo, `HeroMissing` cuenta como `HeroMoney`** en
todas las filas de `estados-rin.md`. La app de hoy calla a Rin en ese caso, y eso dejaría sin lecciones a quien
no ha completado su plata. Para lograrlo, B10-4c le agrega el saldo a `HeroMissing`;
`FreeMoney` ya lo trae.

**Sin cuenta creada no se llama esta ruta.** L25 durante la bienvenida va dentro de la app.

### Los botones

| Botón | Qué pasa | Evento |
|---|---|---|
| «Ver ahora» | Abre `/app/lecciones/{id}` (E0-10) | `abierta` |
| «Después» | Rin no ofrece más por hoy. Esta lección puede volver desde mañana; al tercer «Después» descansa 30 días (T3) | `despues` |
| «No me interesa» | Esta lección no vuelve | `no_me_interesa` |
| «¿Por qué veo esto?» | Muestra `por_que` | — |
| «No es así» (dentro de «¿Por qué veo esto?») | Se cierra y descansa 30 días | `no_es_asi` |

Con los tres que la cierran, la tarjeta desaparece al instante, sin esperar al servidor. La app recuerda en el
celular, por cada persona, que hoy se cerró o se terminó una lección, y no muestra otra hasta mañana, aunque
el evento siga en cola y el servidor todavía mande una. Se borra con la cuenta, igual que la cola.

---

## 7. Qué se prueba

- La validación de 2.4 con L01 y con un archivo dañado por cada regla.
- Cada caso V1 a V8 responde `{ "leccion": null }`.
- Dos llamadas seguidas sin eventos entregan la misma lección. Después de `terminada`, vacío.
- Con `getFree` en negativo, con saldo bajo cero o con pago parcial: L08 y L01 pueden salir; L25 no.
- L01 de una cuenta con tres cuotas vencidas de 100 y 150 abonados: `{abonado}` 50, `{total}` 100, `{falta}` 50,
  y `por_que` dice «la cuota de tu deuda con» y la persona.
- Una tarjeta llamada `{falta}` o «Prioritaria» sale con ese nombre.
- La respuesta no trae `senales_requeridas`, `etapa_minima`, `exclusiones`, `condicion` ni `seguimiento`, y
  todos los marcadores entregados tienen valor.
- 401 sin token. Una persona nunca recibe cifras de otra.
- En la app, los cinco avisos: solo con `cardNext` sale Rin, debajo, aunque falte la bienvenida. Con una sola
  tarjeta, a 4 días y con un abono parcial, sale L01; a 3 días, no. Con otra tarjeta a 2 días, tampoco.
- En la app, con cualquiera de los seis datos de la sección 6 cargando o con error, Rin no sale ni se manda
  `ofrecida`. Si después llega un aviso que lo calla, tampoco. Al recargar, sigue solo si ya se veía. Al cambiar
  el día, espera.
- En la app: cada fila de la tabla del Inicio, un campo y un `tipo` de ejercicio desconocidos, y «Después» sin
  conexión: la tarjeta no reaparece al recargar.

---

## 8. Decisiones y por qué

| Decisión | Por qué | Qué se descartó |
|---|---|---|
| Una sola copia, en el servidor | Es lo que dice el catálogo v3.3, y dos copias terminan distintas | `ml/lecciones` más una prueba que las compare |
| Vacío con `{ "leccion": null }` | La app lee siempre la misma forma | 204 sin cuerpo |
| El servidor llena las cifras y filtra | La app no calcula plata, y la regla queda en un solo lugar | Mandar las señales a la app |
| Se entrega la misma lección todo el día | Recargar no debe hacerla desaparecer | Vacío desde la segunda llamada |
| Rin sale debajo del acceso a Mi plata | El acceso puede quedarse semanas | Tratarlo como un aviso |
| `cardNext` no calla a Rin | Sale casi todo el mes a quien debe en una tarjeta, y taparía L01 | Que todo aviso calle a Rin |
| Rin espera a que cargue el Inicio | Verse un segundo contaría como `ofrecida` y lo haría descansar 30 días | Mostrarlo apenas llegue la lección |
| `asentir` en L02 por ahora | `senalar` está en la lista de gestos, pero todavía no hace nada | Portar el gesto antes de la beta |
| Las 9 partes con nombre propio | La prueba puede revisar que no falte ninguna | Una lista libre de pantallas |
