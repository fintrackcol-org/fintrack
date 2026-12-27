# Pagos con Apple Pay: encender la función y armar el atajo (B26-2)

Cuando la persona paga acercando el iPhone, la app Atajos manda el comercio y el monto a Rinde. El pago
queda en **Por confirmar** y nada entra a los movimientos hasta que la persona lo apruebe. La ruta está
en [openapi.yaml](api/openapi.yaml) (`POST /shortcuts/payments`).

## Encender y apagar

Se controla con una sola variable en Render → el servicio → *Environment*: `SHORTCUTS_ALLOWED_EMAILS`.
Guardar reinicia el servidor; no hay que tocar código.

| Valor | Quién puede usarla |
|---|---|
| `*` | Todas las cuentas |
| Correos separados por coma | Solo esas cuentas |
| Vacía | En producción (`NODE_ENV=production`), nadie. Fuera de producción, todas |

Para apagarla fuera de producción, vacía no sirve: hay que poner un correo que no exista
(`nadie@rinde.invalid`). Al apagarla, los atajos ya instalados reciben un 403 y no guardan nada; los pagos
que ya estaban en Por confirmar se pueden seguir confirmando.

**Antes de poner `*` en producción** tienen que estar las tres:

1. La política de privacidad publicada nombra estos pagos: comercio, monto, fecha y nombre de la tarjeta (B26-6).
2. Producción no se duerme. El atajo manda cada pago una sola vez, y el servidor dormido tardó 31 s en
   contestar el 27-dic-2026: ese pago se puede perder. El workflow *Keep alive* pide un ping cada 10
   minutos, pero GitHub lo corre cada 3 a 8 horas.
3. El atajo se probó con un pago real en QA (abajo).

## Armar el atajo «Rinde · Apple Pay»

> Receta escrita desde la guía de Apple y la ruta del servidor. **Falta probarla en un iPhone**: los
> nombres de los botones pueden cambiar un poco según la versión.

Hace falta un iPhone con iOS 27 y una tarjeta en Wallet; en Windows no se puede. Desde iOS 27 el atajo
compartido lleva la automatización adentro (llega apagada y la persona la enciende). En iOS 26 o
anterior, cada persona crea la automatización a mano y elige este atajo.

1. En Atajos, crear uno nuevo con el nombre **Rinde · Apple Pay**.
2. Agregarle la automatización de **Transacción** (Wallet): todas las tarjetas y **Ejecutar inmediatamente**.
3. Acción **Texto**: aquí va el código personal. Es lo único que se le pregunta a quien lo instala.
4. Acción **Formatear fecha**: *Fecha actual*, formato **ISO 8601**, con la hora incluida. Con el formato
   normal del iPhone («27 dic 2026, 10:15 a. m.») el servidor rechaza el pago.
5. Acción **Obtener contenido de URL**:
   - URL: `https://rinde-api-qa.onrender.com/api/v1/shortcuts/payments` para probar en QA;
     `https://api.rindecol.online/api/v1/shortcuts/payments` en el que se publica.
   - Método `POST`. Encabezado `Authorization`: `Bearer ` (con el espacio) y el *Texto* del paso 3.
   - Cuerpo **JSON**, los cuatro campos de tipo **Texto**:

   | Campo | Valor (de *Entrada del atajo*) |
   |---|---|
   | `merchant` | Comercio |
   | `amount` | Importe. Como texto, para que llegue también la moneda («US$5.99») |
   | `card` | Tarjeta |
   | `date` | La fecha del paso 4 |

6. Acción **Obtener valor del diccionario**: clave `error.message` de la respuesta. Si tiene algún valor,
   **Mostrar notificación** «Rinde no anotó este pago:» y ese valor. Así la persona se entera si el
   código ya no sirve o si algo falló.
7. En la configuración del atajo, **Agregar nueva pregunta** sobre el *Texto* del paso 3: «Pega aquí tu
   código de Rinde». Con la pregunta puesta, Apple borra ese campo al compartir.
8. Compartir → **Copiar enlace de iCloud**. Abrir el enlace en otro equipo y confirmar que el campo del
   código sale vacío **antes** de pasárselo a alguien.

El código se crea en la web de Rinde: *Cuenta → Pagos con Apple Pay*. En la app lo trae B26-5.

## Qué probar en el iPhone (con QA)

- [ ] Instalarlo desde el enlace en otro iPhone: solo pide el código y encender la automatización.
- [ ] Un pago real en una tienda llega **una** vez a Por confirmar, con comercio, monto y fecha correctos.
- [ ] Anotar aquí cómo escribe el iPhone el monto y el nombre de la tarjeta.
- [ ] Con un código revocado, sale la notificación del paso 6.

## Qué no cubre

- Compras por internet o dentro de una app: el activador de Apple es para cuando se acerca el dispositivo.
- Pagos en otra moneda: no se guardan y llega un aviso para anotarlos a mano. Si el iPhone manda solo «$»
  y la persona usa pesos o dólares, no se sabe de qué país es y se toma como su moneda.
- Dos compras iguales (mismo comercio y monto) en el mismo minuto quedan como una.
- Tope: 200 pagos sin revisar por persona y 30 envíos por minuto por conexión a internet.
