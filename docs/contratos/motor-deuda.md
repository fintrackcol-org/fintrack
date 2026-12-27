# Contrato · Motor de deuda (B20-1)

**Versión 2.2** · **Estado:** aprobado por David el 12-dic-2026 (decisión 6: tarjetas después de la beta) · **Dueño:** David (servidor) · **Aprueba:** David (desde el 12-dic-2026 los contratos los aprueba solo él)
**Tareas que dependen de este contrato:** B20-4, B20-5 y B20-7 (David) · B20-4b, B20-15 y B21-2 (Felipe) · B21-1 (Julián) · B20-3 y B20-3b (César; Julián recalcula casos al azar) · B20-6 (Nicolás)

Este documento fija, antes de programar, qué recibe y qué devuelve el motor que simula cómo salir de las deudas. Es la única fuente de verdad: si un ejemplo y una regla no coinciden, manda la regla y el ejemplo es un error que se reporta.

El motor **solo calcula**. No usa IA, no promete ahorros, no mueve plata, no registra pagos y no toca saldos. Lo que devuelve es una **simulación con supuestos**, nunca el estado real de un crédito ni una obligación.

Base aprobada: §1 de `CONTRATOS_Y_CATALOGOS_V3.3.md`. Donde este contrato cambia o precisa algo de esa sección, lo dice. Los cambios frente a las versiones 1, 2 y 2.1 están en §14.

## 1. Qué es y dónde vive

- **Motor:** función pura en `backend/src/services/debt-strategy.js` (nuevo, B20-4). Sin base de datos, sin reloj, sin red y sin efectos: todo le llega por parámetro y la misma entrada da siempre la misma salida.
- **Endpoint:** `POST /api/v1/debts/strategy/simulate` (B20-5). Se encarga de la sesión, de leer las deudas de la persona, de armar la entrada y de las validaciones de fuera.
- **El servidor es el único que calcula.** La app muestra lo que recibe y no repite ninguna regla de este contrato. (Hoy `debt_schedule.dart` repite el calendario de cuotas; el motor no sigue ese camino.)
- **Costo:** como mucho 50 deudas × 3 escenarios × 360 meses = 54.000 pasos simples por simulación. No necesita cola, caché ni servicio aparte.
- **Gratis y sin límite de plan** (decisión v3.3).

**Nombres:** campos en inglés y `camelCase`, como el resto de la API (`amount`, `dueDate`, `installments`, `frequency`). La equivalencia con CONTRATOS está en §11.

## 2. Entrada del motor

```json
{
  "today": "2027-01-12",
  "start": "2027-01",
  "currency": "COP",
  "extra": 50000,
  "debts": [
    {
      "id": "moto",
      "balance": 300000,
      "rate": { "type": "monthly", "value": 0.02 },
      "minimumPayment": 100000,
      "frequency": "monthly",
      "dueDate": "2027-01-20",
      "createdAt": "2026-08-03"
    }
  ]
}
```

| Campo | Tipo | Obligatorio | Regla |
|---|---|---|---|
| `today` | fecha `AAAA-MM-DD` | sí | La pone el endpoint con la zona horaria de la persona. Solo decide qué está en mora |
| `start` | mes `AAAA-MM` | no | Por defecto el mes de `today`. Es el mes 1 de la simulación. Va de `2000-01` a `9970-01`, para que el mes 360 quepa en `AAAA-MM` |
| `currency` | ISO 4217 | sí | Se devuelve tal cual. El motor no convierte ni mezcla monedas |
| `extra` | número ≥ 0 con 2 decimales como máximo, al mes | no | Por defecto `0` |
| `debts` | lista de 0 a 50 | sí | Lista vacía es válida |
| `debts[].id` | texto no vacío | sí | Sin repetidos |
| `debts[].balance` | número > 0, con 2 decimales como máximo | sí | Lo que se debe hoy y sobre lo que se cobran intereses (§2.1) |
| `debts[].rate.type` | `ea`, `monthly`, `unknown` | sí | — |
| `debts[].rate.value` | fracción ≥ 0 (`0.2682` = 26,82 %) | según el tipo | Con `ea` o `monthly`: obligatorio. Con `unknown`: debe ser `null` |
| `debts[].minimumPayment` | número > 0 con 2 decimales como máximo, o `null` | sí | Lo que se paga en cada `frequency`. Con `null` la deuda queda excluida (§3.7) |
| `debts[].frequency` | `weekly`, `biweekly`, `monthly` o `null` | sí | Cada cuánto se paga `minimumPayment`. El motor nunca la supone. Solo puede ser `null` si `minimumPayment` es `null` (C38, C39) |
| `debts[].dueDate` | fecha o `null` | no | Próximo pago. Solo ordena las obligaciones (§3.9) |
| `debts[].createdAt` | fecha o `null` | no | Solo desempata |

**Tope de valores:** montos hasta 9.999.999.999,99 (`numeric(12,2)`); `monthly` hasta `1` (100 % mensual) y `ea` hasta `100` (10.000 % E.A.); la tasa admite 6 decimales. Son dos **topes de captura distintos**, no equivalentes: 10.000 % E.A. es cerca de 46,9 % mensual. Solo evitan valores absurdos y caben en la columna `NUMERIC(9,6)`.

**Validación del motor.** Lanza un error que nombra el campo, y el endpoint lo convierte en 422, si: falta un campo obligatorio, un tipo no es el esperado, hay `id` repetidos, un número no es finito, un monto es negativo, cero donde no se permite, pasa el tope o trae más de 2 decimales, una tasa trae más de 6 decimales, una tasa conocida no trae valor o una desconocida sí lo trae, la tasa pasa el tope, la frecuencia no existe o falta en una deuda con cuota, una fecha o un mes no existen (`2027-02-30`, `2027-13`), `start` está fuera de rango, o hay más de 50 deudas. El motor nunca corrige, redondea ni adivina una entrada mala: un saldo de `0.004` es un error, no un saldo de cero (C29, C30, C32). Da igual cómo venga escrito el número en el JSON (`1e3` es `1000`); cuenta su valor. Los decimales se cuentan en la escritura más corta del número, que es la misma en JavaScript (`String(x)`) y en Python (`repr(x)`): `0.1 + 0.2` llega como `0.30000000000000004` y es un error.

**No son entradas en 1.0:** comisiones, seguros, cuotas de manejo y costo de prepago. Se ignoran y la salida lo dice siempre con `fees_ignored`.

### 2.1 De dónde saca el endpoint cada dato (B20-5)

Entran las cuentas `payable` sin saldar. Lo que le deben a la persona (`receivable`) nunca entra.

**El saldo es el punto delicado.** Hoy el `amount` de una deuda es **todo lo que se acordó pagar**: el calendario lo reparte en cuotas iguales (`schedule()`) y un abono no puede pasar de lo pendiente (`addPayment`). Si alguien anotó un préstamo con sus intereses ya incluidos y además le pusiéramos una tasa encima, **los intereses se contarían dos veces**. Por eso:

| La deuda tiene | Qué pasa | `balance` | `rate` |
|---|---|---|---|
| Tasa mayor que 0 **y** `principal` (§12) | Se simula | `principal`: lo que la persona dice que debe hoy, sin los intereses que faltan | La guardada |
| Tasa mayor que 0, sin `principal` | **No se simula:** va a `excluded` con `principal_missing` | — | — |
| Tasa 0 | Se simula | `pending` (`amount − paid`) | `monthly` con `0` |
| Sin tasa | Se simula | `pending` | `unknown` |

- **Nunca se aplica una tasa mayor que 0 sobre `pending`, y nunca se cambia una tasa conocida por `unknown`.**
- La API de deudas no deja guardar una tasa mayor que 0 sin `principal` (§12). `principal_missing` solo protege de un dato dañado.
- `pending` es «lo que falta del compromiso anotado». No es un capital verificado.
- `principal` puede ser mayor que `amount` (una deuda que creció). No se rechaza por eso.
- El motor no le resta abonos al `principal` y simular no cambia `amount`, `paid` ni el calendario.
- **Saldo viejo.** El servidor guarda el momento en que la persona escribió el `principal` (`principalUpdatedAt`; lo pone él, así que no puede ser futuro). Está viejo si pasaron **más de 31 días** contados en la fecha local de la persona (31 vale, 32 no), o si hay un abono **creado después** de ese momento (se comparan los dos instantes, así que el orden dentro de un mismo día se conoce). Rinde no puede saber qué parte de un abono fue capital: no lo calcula. La deuda **se simula con el valor guardado y el aviso `balance_outdated`** (decisión 3 de §13). El saldo viejo puede quedar por encima o por debajo del real: un abono lo baja, pero si la cuota no cubre el interés o un pago no se hizo, el real sube. Los abonos no se editan; uno borrado deja de contar (`debts.routes.js:25-26`).

**Si una deuda tiene varios motivos para quedar por fuera** se reporta uno solo, en este orden: `no_payment`, `principal_missing`.

| Otro dato | Sale de |
|---|---|
| `minimumPayment` | Campo nuevo, con su propia frecuencia (§12). Si no lo hay y la deuda es a cuotas: la **cuota regular** del calendario (`schedule()`), no lo que falta de la cuota en curso, con el supuesto `payment_from_schedule`. Si no hay ninguna de las dos: `null` |
| `frequency` | La de la cuota manual; si la cuota salió del calendario, la del calendario (`FREQUENCY_FROM_DB`). Si no hay cuota, `null`: una deuda de fecha fija no tiene frecuencia (`01_schema.sql:706-709`) y sale por `no_payment` (§3.7), sin tumbar la simulación |
| `dueDate` | La próxima cuota (`progress().next.date`) o la fecha fija |
| `currency` | `usuarios.moneda`. Hoy todas las deudas de una persona están en su moneda |

## 3. Reglas de cálculo

### 3.1 Aritmética

Todo el cálculo es con **enteros**, para que cualquier programa llegue al mismo centavo.

- **Plata:** cada monto de entrada se pasa a centavos enteros una sola vez, redondeando al centavo más cercano. La salida vuelve a unidades con 2 decimales.
- **Tasa:** se guarda como un entero de **billonésimas** (12 decimales). Una tasa `monthly` de hasta 6 decimales queda exacta. Una `ea` se convierte una sola vez (§3.2) y se redondea a 12 decimales. Después no se vuelve a redondear.
- **Redondeo:** siempre «mitad hacia arriba» (0,5 centavos sube a 1). El interés de un mes es `(saldoEnCentavos × tasaEnBillonésimas + 500.000.000.000) ÷ 1.000.000.000.000`, con división entera.
- **Sin librería nueva:** `BigInt` de Node alcanza. Con números de punto flotante, 50 centavos al 3 % dan 1 o 2 centavos según la máquina; con enteros siempre dan 2 (caso C17).
- **Error de redondear la tasa a 12 decimales:** como mucho medio centavo al mes en el saldo más alto permitido.
- Los acumulados se suman en `BigInt`. La salida va en unidades con 2 decimales, y un número de JSON solo guarda los centavos exactos hasta 2⁵² − 1 centavos (unos 45 billones): por encima, el escenario termina con `amount_limit_exceeded` (§3.8). La salida se escribe como `Number(centavos) / 100`: por debajo de ese tope, el JSON muestra siempre los centavos exactos.

### 3.2 Tasas

- **E.A. a mensual:** `mensual = (1 + EA)^(1/12) − 1`. Ejemplos: 25 % E.A. = 1,8769265122 % mensual; 26,8242 % E.A. = 2,0000013769 % mensual.
- **Cómo se calcula sin depender de la máquina.** `Math.pow` no garantiza el mismo último dígito en todos los lenguajes. Con `A` = la E.A. en millonésimas, `M` = 10⁶ y `Q` = 10¹², se busca por mitades el mayor entero `k` entre 0 y `Q` que cumple `(Q + k)¹² × M ≤ (M + A) × Q¹²`. Se le suma 1 si `(2Q + 2k + 1)¹² × M ≤ (M + A) × (2Q)¹²`. Ese `k` es la tasa mensual en billonésimas. Control: 25 % E.A. da `k` = 18.769.265.122.
- **Mensual a E.A.** (solo para mostrar): `EA = (1 + mensual)^12 − 1`.

Cuatro situaciones que no se confunden:

| Situación | Qué hace el motor |
|---|---|
| Tasa conocida de 0 % (`monthly`, `0`) | Deuda sin intereses. Sus intereses son `0`, un dato real |
| Tasa desconocida (`unknown`) | Se simula **como si** no cobrara intereses, solo para tener un plazo. Sus intereses son `null`, nunca `0`. Aviso `rate_unknown` y supuesto `unknown_rate_as_zero` |
| Tasa inválida (negativa, texto, fuera del tope) | Error 422 |
| Tipo conocido sin valor, o `unknown` con valor | Error 422 |

**Tasa muy alta:** si la mensual equivalente es **mayor** que 10 % se avisa con `rate_high` («revisa si es mensual o E.A.»). Exactamente 10 % no avisa. No bloquea. El 10 % es parte de las reglas `motor-1`: no es una configuración; si cambia, cambia `rulesVersion`.

### 3.3 El periodo es el mes

El motor simula **mes a mes** y devuelve **meses** (`2027-08`), nunca días.

| `frequency` | Cuota del mes | Nota |
|---|---|---|
| `monthly` | la cuota | — |
| `biweekly` | cuota × 2 | También es una **aproximación**: el calendario de Rinde suma 15 días (`addPeriods`), unos 24,3 pagos al año, y el motor cuenta 24 |
| `weekly` | cuota × 52 ÷ 12, redondeada al centavo | Es un **promedio** |

- Con cuotas semanales o quincenales se agrega el supuesto `frequency_converted`, y `simulated[].monthlyPayment` dice el valor usado.
- **El promedio no es el calendario.** Una cuota semanal de $100.000 se simula como $433.333,33 al mes, pero un mes real tiene 4 o 5 pagos: $400.000 o $500.000. La app lo dice (§6) y sigue mostrando el calendario real de `debt-schedule.js`, que el motor no reemplaza.
- **Fechas:** el mes 1 es un mes teórico **completo**, no lo que queda del mes en curso. El motor supone que desde `start` cada deuda paga su cuota del mes, todos los meses. No mira si el primer pago cae después, ni cobra mora por lo atrasado: es el supuesto `payments_on_time`. `dueDate` solo ordena las obligaciones.
- **Por qué meses:** con datos que la persona da de memoria y deudas de frecuencias distintas, un día exacto sería falsa precisión. Esto precisa el §1.2 de CONTRATOS.

### 3.4 Qué pasa cada mes

Del mes 1 al 360, en este orden:

1. **Intereses.** A cada deuda viva se le suma el interés de su saldo (§3.1). Con tasa `unknown` o 0, nada.
2. **Cuotas.** Cada deuda viva recibe `min(cuota del mes, saldo)`. Si la cuota es mayor que el saldo, solo se paga el saldo y **el resto no va a ninguna parte ese mes**.
3. **Bolsa** (solo `avalanche` y `snowball`). La bolsa del mes es `extra` más las cuotas de las deudas liquidadas en **meses anteriores**. Va a la primera deuda viva del orden; si sobra porque esa se liquidó, el resto pasa a la siguiente, y así. Lo que sobre cuando ya no quedan deudas **no se cuenta como pago**.
4. **Liquidación.** Una deuda queda liquidada cuando su saldo llega exactamente a 0, sea por su cuota o por la bolsa. Desde el mes siguiente no genera intereses y su cuota completa entra a la bolsa.
5. **Cierre.** Primero se revisan los límites (§3.8). Si no se tocó ninguno y todas están en 0, el escenario termina y ese mes es `months` (C42).

Ningún saldo queda negativo, ninguna plata se usa dos veces y una cuota liberada entra a la bolsa una sola vez.

### 3.5 Los tres escenarios

| `method` | Qué simula | `order` |
|---|---|---|
| `current` | Solo las cuotas. Sin `extra` y sin bolsa: «si sigues como vas» | `[]` |
| `avalanche` | La bolsa va a la deuda más cara | Tasa mensual de mayor a menor; después las de tasa `unknown`; al final las de tasa 0 |
| `snowball` | La bolsa va a la deuda más pequeña | Saldo de menor a mayor |

- **Desempate, igual en los dos:** menor saldo, después `createdAt` más antiguo (sin fecha va de último), después `id`. Los `id` se comparan carácter por carácter por su código (el `<` de JavaScript), nunca con reglas de idioma (`localeCompare`). El resultado **no depende del orden en que llegan las deudas**.
- **Por qué `unknown` va antes que la tasa 0:** una deuda sin intereses nunca cuesta más que una de la que no se sabe nada. No se le supone ninguna tasa.
- **El orden se fija al comienzo** con los saldos y tasas iniciales y no cambia durante la simulación.
- **Con `extra` = 0** se calculan igual los tres. `avalanche` y `snowball` muestran qué pasa si, al terminar una deuda, la persona sigue pagando lo mismo. Nunca se impone un abono: `extra` lo escribe la persona.

**`identical`** es `true` cuando los tres escenarios **terminaron** y tienen iguales `months`, `payoffMonth`, `interest`, `interestComplete`, `total`, `limits`, el resultado de cada deuda (comparado por `id`) y cada renglón de `perPeriod`. `method` y `order` no cuentan. Se calcula comparando, nunca se deduce de `extra` ni del número de deudas. Con una deuda y `extra` = 0, los tres son iguales (C01). Con una deuda y `extra` mayor que 0, `avalanche` y `snowball` son iguales entre sí. Casi siempre son distintos de `current` (C04, C24), pero si la cuota ya paga todo en el mes 1 los tres son iguales y `identical` es `true` (C23). Si alguno no terminó, también es `false` (C11, C16).

### 3.6 Cuando la cuota no baja la deuda

Se compara la cuota del mes con el **interés redondeado del mes 1**, en deudas con tasa mayor que 0:

| Caso | Qué pasa | Aviso |
|---|---|---|
| Cuota mayor que el interés | El saldo baja | — |
| Cuota igual al interés | El saldo no se mueve | `interest_only` |
| Cuota menor que el interés | El saldo crece | `negative_amortization` |

- El motor supone que el interés que no se alcanza a pagar **se suma a la deuda**. Es un supuesto del modelo (`unpaid_interest_capitalized`), no algo que Rinde haya verificado en el contrato de ese crédito.
- En `current` esa deuda no termina nunca: el escenario sale sin cifras (§3.8).
- En `avalanche` y `snowball` **sí se simula**. Si la bolsa la alcanza a liquidar, se muestra cuándo. Si tampoco alcanza, el escenario sale sin cifras (C11).
- **El aviso no desaparece** porque un escenario logre liquidarla. Con la cuota de hoy, esa deuda crece (`negative_amortization`) o no baja (`interest_only`).
- Esto precisa CONTRATOS («no se proyecta su liquidación»): dejarla por fuera quitaría la respuesta justo a quien tiene la deuda más cara.

### 3.7 Deudas que no entran

Una deuda con `minimumPayment` en `null` no se puede simular: va a `excluded` con el motivo `no_payment`. No aparece en ningún escenario ni en `simulated`, pero **sí** en `obligations`.

Mientras `excluded` no esté vacío, ningún escenario significa «quedas sin deudas»: `months` y `total` hablan solo de las deudas simuladas.

### 3.8 Límites

Se revisan **al cierre de cada mes**, después de intereses, cuotas y bolsa, en este orden:

| Límite | Código |
|---|---|
| A una deuda le queda un saldo mayor que 9.999.999.999,99 | `balance_limit_exceeded` |
| Lo pagado en el escenario pasa de 2⁵² − 1 centavos | `amount_limit_exceeded` |
| Terminó el mes 360 y queda alguna deuda viva | `horizon_exceeded` |

- Un saldo que pasa el tope **dentro** del mes y se paga ese mismo mes no detiene nada (C25).
- Si en un mismo mes se cumplen dos, se reporta el primero de la tabla.
- Liquidar todo **en** el mes 360 es válido: `months` es 360 (C15). Si queda un centavo, es `horizon_exceeded` (C16).
- Al tocar un límite el escenario se detiene. Queda así: `months`, `payoffMonth`, `interest` y `total` en `null`; `perPeriod` vacío; `limits` con el código.
- **Lo que sí se conserva:** las deudas que se liquidaron antes, o en ese mismo mes, guardan su `payoffMonth`, `months`, `totalPaid` e `interest`. Las demás van con todo en `null`.
- Un límite afecta solo a su escenario. Puede fallar `current` y resolverse `avalanche` (C03).
- Los códigos no dicen lo mismo: `horizon_exceeded` es «con estos pagos no termina en 30 años» (puede no terminar nunca, como C37); `balance_limit_exceeded` es «con estos pagos la deuda no deja de crecer» (un saldo solo pasa el tope creciendo); `amount_limit_exceeded` es «las cifras son demasiado grandes para calcularlas».

### 3.9 Orden de obligaciones

`obligations` lista **todas** las deudas, también las excluidas: primero las que están en mora (`dueDate` anterior a `today`, la más atrasada primero), después por `dueDate` más cercano, y al final las que no tienen fecha. Empates por `id`. El criterio de «consecuencia» (qué pasa si no se paga) necesita el tipo de deuda y queda para B21-1.

## 4. Salida del motor

Todos los campos vienen **siempre**. Lo que no se sabe es `null`, nunca `0` ni un campo ausente. Las listas nunca son `null`.

| Campo | Tipo | Significa |
|---|---|---|
| `rulesVersion` | texto | `"motor-1"`. Cambia cuando cambia una regla de cálculo de un motor ya publicado. No es la versión de este documento: mientras el motor no exista, las correcciones del contrato siguen siendo `motor-1` |
| `currency`, `start`, `extra` | — | Lo que se usó |
| `identical` | booleano | §3.5. Con `scenarios` vacío es `false` |
| `scenarios` | lista | **Exactamente tres** (`current`, `avalanche`, `snowball`, en ese orden) si hay al menos una deuda simulada. **Vacía** si no hay ninguna |
| `simulated` | lista | Una fila por deuda simulada, en el orden de entrada: `id`, `balance`, `frequency`, `monthlyPayment` (la cuota del mes que se usó) y `monthlyRate` (fracción, o `null` si es desconocida) |
| `obligations` | lista de `id` | §3.9 |
| `excluded` | lista | `{ id, reason }`, ordenada por `id` |
| `notices` | lista | `{ code, debtId }`. Avisos sobre una deuda **simulada**, ordenados por `debtId` y después por el orden de §4.1 |
| `assumptions` | lista de códigos | Supuestos de toda la simulación, sin repetidos y en el orden de §4.1 |
| `recommendation` | `null` | Reservado para B21-1 y B21-2. El motor siempre devuelve `null` |
| `eligibleDebts` | entero | Lo agrega el **endpoint**: cuántas deudas `payable` sin saldar tiene la persona. Si es mayor que las simuladas, la simulación no cubre todo (§6) |

Cada escenario:

| Campo | Tipo | Significa |
|---|---|---|
| `method` | texto | `current`, `avalanche` o `snowball` |
| `order` | lista de `id` | En qué orden reciben la bolsa. Trae todas las deudas simuladas; en `current` va vacía |
| `months` | entero o `null` | Meses hasta liquidar **las deudas simuladas** |
| `payoffMonth` | mes o `null` | Mes en que termina la última |
| `interest` | número o `null` | Suma de los intereses de las deudas de **tasa conocida**. Si ninguna tiene tasa conocida vale `0` y no significa «sin intereses» (mira `interestComplete`) |
| `interestComplete` | booleano | `false` si alguna deuda simulada tiene tasa `unknown`. Entonces `interest` son solo «los intereses conocidos», y `months`, `payoffMonth`, `total` y los saldos de **los tres escenarios** valen solo si esas deudas no cobran intereses. `true` no garantiza el costo real del crédito ni cubre las deudas no simuladas |
| `total` | número o `null` | Todo lo pagado en la simulación. No es el costo real de ningún crédito |
| `debts` | lista | Una fila por deuda simulada, en el orden de entrada: `id`, `payoffMonth`, `months`, `interest` y `totalPaid`. `interest` es `null` si la tasa es `unknown` o si la deuda no se liquidó |
| `perPeriod` | lista | Un renglón por mes: `month`, `paid`, `interest` y `balance` (lo que queda al final), sumando todas las deudas. Vacía si el escenario no terminó |
| `limits` | lista de códigos | Vacía si terminó. Si no, un código de §3.8 |

**Sumas que siempre cuadran en un escenario terminado:** `total` = saldos iniciales + `interest`; la suma de `perPeriod[].paid` es `total`; la de `perPeriod[].interest` es `interest`; la de `debts[].totalPaid` es `total`.

**No existe un campo de «ahorro».** El motor no lo calcula y la app no lo deduce cuando `interestComplete` es `false` (§6).

### 4.1 Códigos

El servidor devuelve **códigos**; la app pone el texto en su idioma. Un código que la app no conozca se muestra como un aviso genérico, nunca se ignora.

| Lista | Código | Cuándo | Lo agrega |
|---|---|---|---|
| `assumptions` | `monthly_periods`, `constant_rate`, `no_new_charges`, `payments_on_time`, `fees_ignored` | Siempre que hay escenarios | Motor |
| `assumptions` | `frequency_converted` | Hay cuotas semanales o quincenales | Motor |
| `assumptions` | `unknown_rate_as_zero` | Alguna tasa es `unknown` | Motor |
| `assumptions` | `unpaid_interest_capitalized` | Hay `negative_amortization` | Motor |
| `assumptions` | `payment_from_schedule` | Alguna cuota salió del calendario | Endpoint |
| `notices` | `rate_unknown` | Tasa `unknown` | Motor |
| `notices` | `rate_high` | Mensual equivalente mayor que 10 % | Motor |
| `notices` | `interest_only` | Tasa conocida mayor que 0 y cuota igual al interés | Motor |
| `notices` | `negative_amortization` | Tasa conocida mayor que 0 y cuota menor que el interés | Motor |
| `notices` | `balance_outdated` | El saldo de capital está viejo (§2.1) | Endpoint |
| `limits` | `balance_limit_exceeded`, `amount_limit_exceeded`, `horizon_exceeded` | §3.8 | Motor |
| `excluded[].reason` | `no_payment` | Deuda sin cuota | Motor |
| `excluded[].reason` | `principal_missing` | Tasa mayor que 0 sin saldo de capital (§2.1) | Endpoint |

## 5. Endpoint

`POST /api/v1/debts/strategy/simulate`, con `requireAuth`.

```json
{ "extra": 50000, "debtIds": ["3f1c…", "9a2e…"] }
```

| Entrada | Regla |
|---|---|
| `extra` | Opcional. Número ≥ 0 hasta el tope; se redondea al centavo como hace hoy la API con `amount`. Otro tipo, negativo o fuera de tope: 422 |
| `debtIds` ausente | Entran todas las deudas `payable` sin saldar. Si son más de 50: 422 pidiendo elegir |
| `debtIds: []` | 422: debe traer al menos un `id` |
| `debtIds` con repetidos, con algo que no es un UUID o con más de 50 | 422 |
| Un `id` que no existe, es de otra persona, es `receivable` o ya está saldado | **404** `NOT_FOUND` para toda la petición, sin decir cuál |
| Cuerpo que no es un objeto JSON | 400, como hoy |

- **200** con la salida del §4 más `eligibleDebts`. El endpoint junta sus exclusiones y avisos con los del motor, también cuando ninguna deuda llega al motor. Sin deudas: 200 con `scenarios` vacío (ejemplo C de §9). Las deudas que excluye el endpoint (`principal_missing`) también van en `obligations`, en el orden de §3.9 junto con las demás (C44).
- Errores con el formato de siempre: `{ "error": { "code", "message", "details": [{ "field", "problem" }] } }`.
- **No guarda nada** y se puede repetir las veces que sea. Activar un plan es otro endpoint (B20-7).
- **Abuso:** un tope de peticiones por persona y por minuto con el limitador que ya existe (`rate-limit.middleware.js`). Es protección del servidor, no un beneficio de plan: el número lo fija B20-5 y es igual en Gratis y Premium. El cuerpo ya está limitado por `express.json()`.
- **Eventos:** sin montos, tasas ni nombres de deudas.

## 6. Cómo debe leerlo la app (B20-6)

No es diseño: son las reglas para que la pantalla no diga más de lo que el motor sabe.

1. **Un `null` nunca se pinta como `$0`.** Se muestra «no se puede estimar» con el motivo de `limits` o `notices`.
2. **Todo se presenta como simulación:** «podrías terminar en…», «pagarías cerca de…». Nunca «terminarás» ni «pagarás».
3. **El resultado habla solo de las deudas simuladas.** Si `excluded` no está vacío, o `eligibleDebts` es mayor que las simuladas, no se dice «quedas sin deudas». Se dice cuántas quedaron por fuera porque falta un dato («dinos cuánto pagas», «conocemos tu tasa, pero falta cuánto debes hoy») y cuántas porque la persona no las eligió. No se mezclan las dos cuentas.
4. **Si `interestComplete` es `false`:** el plazo va con su condición («si esta deuda no cobra intereses, podrías terminar de pagarla en 7 meses; como no conocemos su tasa, no sabemos su fecha real ni su costo total»). Los intereses se rotulan «intereses conocidos en esta simulación»; si ninguna deuda tiene tasa conocida, «no se pueden estimar los intereses», nunca `$0`. No se muestra diferencia de plata entre escenarios como ahorro.
5. **Con `negative_amortization` o `interest_only`** el aviso se ve siempre junto a esa deuda, en los tres escenarios: «con lo que pagas hoy, esta deuda crece» o «no baja». Es lo que pasaría de aquí en adelante según el modelo: Rinde no reconstruye intereses pasados ni calcula mora o cargos.
6. **Con `frequency_converted`:** «usamos un promedio de $433.333 al mes; hay meses de 5 pagos». Las fechas reales de pago siguen en el calendario de la deuda.
7. **La bolsa se explica en una frase:** «cuando termines una deuda, lo que pagabas por ella pasa a la siguiente».
8. **`horizon_exceeded`:** «con estos pagos no terminas de pagar en 30 años». **`balance_limit_exceeded`:** «con estos pagos esta deuda no deja de crecer». **`amount_limit_exceeded`:** «las cifras son demasiado grandes para calcularlas». No se intercambian.
9. **`extra` es una decisión de la persona.** Junto al control se dice que el resultado solo vale si lo mantiene todos los meses.
10. **`assumptions` siempre a la vista**, al menos resumidos: tasa fija, sin compras nuevas, pagos a tiempo, sin seguros ni comisiones.
11. En pesos colombianos la app muestra pesos enteros; la cifra del servidor manda.
12. **`balance_outdated`:** «actualiza cuánto debes hoy; este cálculo usa un saldo viejo». Va junto a esa deuda, en los tres escenarios, como en la regla 5.

**Para B21-1 (recomendador):** con una deuda en `negative_amortization`, no se recomienda un orden que la deje de última sin decir que mientras tanto sigue creciendo (C03: bola de nieve paga $207.958,58 más de intereses que avalancha). La persona siempre elige.

## 7. Invariantes

Se cumplen para cualquier entrada válida. Sirven para pruebas por propiedades en B20-4 y B20-14.

1. Ningún saldo es negativo.
2. Ningún pago supera lo que se debe en ese momento.
3. La bolsa de un mes nunca supera `extra` más las cuotas liberadas en meses anteriores.
4. Una deuda liquidada no vuelve a generar intereses ni a recibir pagos.
5. La misma entrada produce la misma salida, byte a byte.
6. Cambiar el orden de `debts` no cambia ningún resultado. Solo cambia el orden de las filas de `simulated` y de `scenarios[].debts`, que siguen la entrada. `order`, `obligations`, `excluded`, `notices` y `assumptions` salen igual.
7. En un escenario terminado se cumplen las cuatro sumas de §4.
8. `current` nunca termina antes que `avalanche` ni que `snowball`.
9. Una tasa `unknown` nunca aparece como `0` en `monthlyRate` ni en `interest`.

Los invariantes 1, 5, 6, 7 y 8 se probaron contra el cálculo de referencia con 3.000 entradas al azar (9.000 escenarios), sin fallas. No es invariante que `avalanche` pague siempre menos intereses que `snowball`: casi siempre pasa, pero el motor no lo promete.

## 8. Casos de referencia

Calculados dos veces, con programas distintos escritos desde estas reglas: uno con enteros en JavaScript y otro con decimales exactos en Python. Coinciden en los 78 escenarios de los 26 casos, y en 3.000 tasas E.A. convertidas por los dos caminos. **El motor todavía no existe**: estos números son la referencia para B20-3 y B20-3b, que los vuelven a calcular por su cuenta. Todos empiezan en `2027-01` salvo C14.

### C01 · Una deuda con tasa, mes a mes

$1.000.000 al 2 % mensual, cuota $200.000, sin excedente.

| Mes | Interés | Pago | Saldo |
|---|---:|---:|---:|
| 2027-01 | 20.000,00 | 200.000,00 | 820.000,00 |
| 2027-02 | 16.400,00 | 200.000,00 | 636.400,00 |
| 2027-03 | 12.728,00 | 200.000,00 | 449.128,00 |
| 2027-04 | 8.982,56 | 200.000,00 | 258.110,56 |
| 2027-05 | 5.162,21 | 200.000,00 | 63.272,77 |
| 2027-06 | 1.265,46 | 64.538,23 | 0,00 |

6 meses, intereses $64.538,23, total $1.064.538,23. Los tres escenarios son iguales.

### C02 · Tres deudas con excedente de $100.000

| Deuda | Saldo | Tasa mensual | Cuota |
|---|---:|---:|---:|
| `banco` | 1.500.000 | 2 % | 150.000 |
| `celular` | 600.000 | 1 % | 100.000 |
| `informal` | 400.000 | 10 % | 80.000 |

Mes 1: intereses 30.000 + 6.000 + 40.000 = 76.000. `informal` está en 10 % exacto: no lleva `rate_high`.

### C03 · Una deuda que crece y otra sin tasa

| Deuda | Saldo | Tasa | Cuota |
|---|---:|---|---:|
| `gota` | 500.000 | 20 % mensual | 80.000 al mes |
| `amigo` | 300.000 | `unknown` | 25.000 quincenal (50.000 al mes) |

Excedente $50.000. `gota` paga 80.000 y genera 100.000 de interés. En `current`, `amigo` termina en `2027-06` y `gota` nunca: su saldo pasa el tope en el mes 64.

### Todos los casos

| Caso | Qué prueba | Entrada (saldo · tasa mensual · cuota) | `current` | `avalanche` | `snowball` | `identical` | Avisos |
|---|---|---|---|---|---|---|---|
| C01 | una deuda | `a` 1.000.000,00 · 2 % · cuota 200.000,00<br>extra 0,00 | 6 m · 2027-06<br>int 64.538,23<br>total 1.064.538,23 | 6 m · 2027-06<br>int 64.538,23<br>total 1.064.538,23 | 6 m · 2027-06<br>int 64.538,23<br>total 1.064.538,23 | sí | — |
| C02 | tres deudas | `banco` 1.500.000,00 · 2 % · cuota 150.000,00<br>`celular` 600.000,00 · 1 % · cuota 100.000,00<br>`informal` 400.000,00 · 10 % · cuota 80.000,00<br>extra 100.000,00 | 12 m · 2027-12<br>int 395.041,40<br>total 2.895.041,40 | 7 m · 2027-07<br>int 229.298,06<br>total 2.729.298,06<br>orden informal, banco, celular | 7 m · 2027-07<br>int 233.688,55<br>total 2.733.688,55<br>orden informal, celular, banco | no | — |
| C03 | crece y sin tasa | `gota` 500.000,00 · 20 % · cuota 80.000,00<br>`amigo` 300.000,00 · sin tasa · cuota 25.000,00 quincenal<br>extra 50.000,00 | sin cifras: `balance_limit_exceeded` en el mes 64 | 8 m · 2027-08<br>int 535.027,46<br>total 1.335.027,46<br>orden gota, amigo | 9 m · 2027-09<br>int 742.986,04<br>total 1.542.986,04<br>orden amigo, gota | no | `rate_unknown` amigo<br>`rate_high` gota<br>`negative_amortization` gota |
| C04 | una deuda con excedente | `a` 1.000.000,00 · 2 % · cuota 200.000,00<br>extra 100.000,00 | 6 m · 2027-06<br>int 64.538,23<br>total 1.064.538,23 | 4 m · 2027-04<br>int 45.949,76<br>total 1.045.949,76 | 4 m · 2027-04<br>int 45.949,76<br>total 1.045.949,76 | no | — |
| C05 | cuota mayor que el saldo | `a` 50.000,00 · 2 % · cuota 200.000,00<br>extra 0,00 | 1 m · 2027-01<br>int 1.000,00<br>total 51.000,00 | 1 m · 2027-01<br>int 1.000,00<br>total 51.000,00 | 1 m · 2027-01<br>int 1.000,00<br>total 51.000,00 | sí | — |
| C06 | excedente mayor que todo | `a` 100.000,00 · 1 % · cuota 20.000,00<br>`b` 50.000,00 · 0 % · cuota 10.000,00<br>extra 1.000.000,00 | 6 m · 2027-06<br>int 3.111,71<br>total 153.111,71 | 1 m · 2027-01<br>int 1.000,00<br>total 151.000,00<br>orden a, b | 1 m · 2027-01<br>int 1.000,00<br>total 151.000,00<br>orden b, a | no | — |
| C07 | dos idénticas | `b` 300.000,00 · 2 % · cuota 50.000,00<br>`a` 300.000,00 · 2 % · cuota 50.000,00<br>extra 50.000,00 | 7 m · 2027-07<br>int 45.783,06<br>total 645.783,06 | 5 m · 2027-05<br>int 32.591,09<br>total 632.591,09<br>orden a, b | 5 m · 2027-05<br>int 32.591,09<br>total 632.591,09<br>orden a, b | no | — |
| C08 | tasa 0 conocida | `a` 600.000,00 · 0 % · cuota 100.000,00<br>extra 0,00 | 6 m · 2027-06<br>int 0,00<br>total 600.000,00 | 6 m · 2027-06<br>int 0,00<br>total 600.000,00 | 6 m · 2027-06<br>int 0,00<br>total 600.000,00 | sí | — |
| C09 | todas sin tasa | `a` 200.000,00 · sin tasa · cuota 40.000,00<br>`b` 90.000,00 · sin tasa · cuota 30.000,00<br>extra 20.000,00 | 5 m · 2027-05<br>int 0,00<br>total 290.000,00 | 4 m · 2027-04<br>int 0,00<br>total 290.000,00<br>orden b, a | 4 m · 2027-04<br>int 0,00<br>total 290.000,00<br>orden b, a | no | `rate_unknown` a<br>`rate_unknown` b |
| C10 | cuota igual al interés | `a` 1.000.000,00 · 2 % · cuota 20.000,00<br>extra 30.000,00 | sin cifras: `horizon_exceeded` | 26 m · 2029-02<br>int 289.872,85<br>total 1.289.872,85 | 26 m · 2029-02<br>int 289.872,85<br>total 1.289.872,85 | no | `interest_only` a |
| C11 | excedente no alcanza | `a` 1.000.000,00 · 20 % · cuota 80.000,00<br>extra 50.000,00 | sin cifras: `balance_limit_exceeded` en el mes 54 | sin cifras: `balance_limit_exceeded` en el mes 57 | sin cifras: `balance_limit_exceeded` en el mes 57 | no | `rate_high` a<br>`negative_amortization` a |
| C12 | dos terminan el mismo mes | `a` 200.000,00 · 0 % · cuota 100.000,00<br>`b` 150.000,00 · 0 % · cuota 75.000,00<br>`c` 400.000,00 · 1 % · cuota 50.000,00<br>extra 0,00 | 9 m · 2027-09<br>int 19.047,74<br>total 769.047,74 | 4 m · 2027-04<br>int 11.471,55<br>total 761.471,55<br>orden c, b, a | 4 m · 2027-04<br>int 11.471,55<br>total 761.471,55<br>orden b, a, c | no | — |
| C13 | cuota semanal | `a` 2.000.000,00 · 3 % · cuota 100.000,00 semanal<br>extra 0,00 | 6 m · 2027-06<br>int 185.126,98<br>total 2.185.126,98 | 6 m · 2027-06<br>int 185.126,98<br>total 2.185.126,98 | 6 m · 2027-06<br>int 185.126,98<br>total 2.185.126,98 | sí | — |
| C14 | cambio de año | `a` 300.000,00 · 0 % · cuota 100.000,00<br>extra 0,00 · empieza 2027-11 | 3 m · 2028-01<br>int 0,00<br>total 300.000,00 | 3 m · 2028-01<br>int 0,00<br>total 300.000,00 | 3 m · 2028-01<br>int 0,00<br>total 300.000,00 | sí | — |
| C15 | termina justo en el mes 360 | `a` 360.000,00 · 0 % · cuota 1.000,00<br>extra 0,00 | 360 m · 2056-12<br>int 0,00<br>total 360.000,00 | 360 m · 2056-12<br>int 0,00<br>total 360.000,00 | 360 m · 2056-12<br>int 0,00<br>total 360.000,00 | sí | — |
| C16 | queda un centavo en el mes 360 | `a` 360.000,01 · 0 % · cuota 1.000,00<br>extra 0,00 | sin cifras: `horizon_exceeded` | sin cifras: `horizon_exceeded` | sin cifras: `horizon_exceeded` | no | — |
| C17 | medio centavo exacto | `a` 0,50 · 3 % · cuota 0,30<br>extra 0,00 | 2 m · 2027-02<br>int 0,03<br>total 0,53 | 2 m · 2027-02<br>int 0,03<br>total 0,53 | 2 m · 2027-02<br>int 0,03<br>total 0,53 | sí | — |
| C18 | menos de medio centavo | `a` 0,24 · 2 % · cuota 0,20<br>extra 0,00 | 2 m · 2027-02<br>int 0,00<br>total 0,24 | 2 m · 2027-02<br>int 0,00<br>total 0,24 | 2 m · 2027-02<br>int 0,00<br>total 0,24 | sí | — |
| C19 | tasa E.A. 25 % | `a` 1.000.000,00 · 25 % E.A. · cuota 100.000,00<br>extra 0,00 | 12 m · 2027-12<br>int 118.035,23<br>total 1.118.035,23 | 12 m · 2027-12<br>int 118.035,23<br>total 1.118.035,23 | 12 m · 2027-12<br>int 118.035,23<br>total 1.118.035,23 | sí | — |
| C20 | umbral 10 % exacto y por encima | `a` 100.000,00 · 10 % · cuota 50.000,00<br>`b` 100.000,00 · 10,0001 % · cuota 50.000,00<br>extra 0,00 | 3 m · 2027-03<br>int 35.200,20<br>total 235.200,20 | 3 m · 2027-03<br>int 35.200,20<br>total 235.200,20<br>orden b, a | 3 m · 2027-03<br>int 35.200,20<br>total 235.200,20<br>orden a, b | sí | `rate_high` b |
| C21 | valores máximos | `a` 9.999.999.999,99 · 0 % · cuota 9.999.999.999,99<br>extra 0,00 | 1 m · 2027-01<br>int 0,00<br>total 9.999.999.999,99 | 1 m · 2027-01<br>int 0,00<br>total 9.999.999.999,99 | 1 m · 2027-01<br>int 0,00<br>total 9.999.999.999,99 | sí | — |
| C22 | tasa 0, sin tasa y con tasa | `cero` 100.000,00 · 0 % · cuota 20.000,00<br>`nose` 200.000,00 · sin tasa · cuota 20.000,00<br>`cara` 300.000,00 · 3 % · cuota 30.000,00<br>extra 50.000,00 | 13 m · 2028-01<br>int 62.026,39<br>total 662.026,39 | 6 m · 2027-06<br>int 23.051,35<br>total 623.051,35<br>orden cara, nose, cero | 6 m · 2027-06<br>int 37.809,38<br>total 637.809,38<br>orden cero, nose, cara | no | `rate_unknown` nose |
| C23 | la cuota cubre todo y sobra el excedente | `a` 100.000,00 · 0 % · cuota 100.000,00<br>extra 50.000,00 | 1 m · 2027-01<br>int 0,00<br>total 100.000,00 | 1 m · 2027-01<br>int 0,00<br>total 100.000,00 | 1 m · 2027-01<br>int 0,00<br>total 100.000,00 | sí | — |
| C24 | tasa 0 con excedente | `a` 250.000,00 · 0 % · cuota 100.000,00<br>extra 10.000,00 | 3 m · 2027-03<br>int 0,00<br>total 250.000,00 | 3 m · 2027-03<br>int 0,00<br>total 250.000,00 | 3 m · 2027-03<br>int 0,00<br>total 250.000,00 | no | — |
| C25 | el saldo pasa el tope solo dentro del mes | `a` 9.000.000.000,00 · 20 % · cuota 9.000.000.000,00<br>extra 0,00 | 2 m · 2027-02<br>int 2.160.000.000,00<br>total 11.160.000.000,00 | 2 m · 2027-02<br>int 2.160.000.000,00<br>total 11.160.000.000,00 | 2 m · 2027-02<br>int 2.160.000.000,00<br>total 11.160.000.000,00 | sí | `rate_high` a |
| C37 | cuota igual al interés, sin excedente | `a` 1.000.000,00 · 2 % · cuota 20.000,00<br>extra 0,00 | sin cifras: `horizon_exceeded` | sin cifras: `horizon_exceeded` | sin cifras: `horizon_exceeded` | no | `interest_only` a |

C01 a C22 dan lo mismo que en la versión 2. Lo único que se movió es `identical` en C11 y C16, que ya era `false` desde la corrección de esa versión.

### Casos de datos y del endpoint

No son de cálculo. Los marcados «comprobado» se corrieron contra el cálculo de referencia; los demás son el resultado esperado para B20-5 y la tarjeta de §12, que todavía no existen.

| Caso | Condición | Resultado esperado |
|---|---|---|
| C26 | Hay un abono creado después de actualizar el capital | Se simula con el aviso `balance_outdated`. Sigue en `obligations` (decisión 3 de §13) |
| C27 | Capital actualizado hace 31 y hace 32 días, sin abonos | 31: sin aviso. 32: `balance_outdated` |
| C28 | Tasa mayor que 0 y sin capital | Al guardar: 422. Si el dato ya existe: `excluded` con `principal_missing`, sin `rate_unknown`, y sigue en `obligations` |
| C29, C30 | Saldo o cuota de `0.004` | Error por más de 2 decimales; no se crea un saldo en cero. Comprobado |
| C31 | Cuota manual sin frecuencia | 422 al guardar |
| C32 | Tasa `0.1234567` | Error por más de 6 decimales. Comprobado |
| C33 | Todas excluidas por falta de cuota, con tasa desconocida | `scenarios` y `notices` vacíos (`rate_unknown` solo sale de deudas simuladas); `obligations` y `excluded` completas. Es el ejemplo D |
| C34 | Capital mayor que `amount`, dentro del tope | Se acepta |
| C35 | La persona elige 1 de sus 3 deudas | `eligibleDebts` es 3 y `simulated` trae 1: la app dice «1 de 3» |
| C36 | Las mismas deudas en otro orden, con varios avisos | Mismos resultados y `notices` en el mismo orden. Comprobado con 3.000 entradas |
| C38 | Deuda sin cuota y sin frecuencia (fecha fija) | `excluded` con `no_payment`; la simulación sigue con las demás. Comprobado |
| C39 | Cuota de 50.000 sin frecuencia | Error en `frequency`. Comprobado |
| C44 | El endpoint excluye una deuda por `principal_missing` y el motor otra por `no_payment` | Las dos en `excluded`, ordenadas por `id`, y en `obligations` en el orden de §3.9 junto con las simuladas |

Controles adicionales:

- **Lo pagado no cabe en la salida:** 50 deudas de 9.900 millones al 100 % mensual con cuota de 9.900 millones dan `amount_limit_exceeded` en el mes 91, en los tres escenarios. Comprobado.
- **Valores límite válidos:** saldo y cuota de 9.999.999.999,99; saldo de un centavo; tasa `monthly` `0.123456`; `ea` de `0` y de `100`. Comprobado.
- **Errores:** saldo `0`, `unknown` con valor, `ea` de `100.000001`, un número no finito, `id` repetidos, fecha inexistente, 51 deudas. Los cuatro primeros, comprobados.
- **Endpoint:** `debtIds: []` da 422; un `id` ajeno da 404.
- **C42 · Orden de los límites:** si todo se paga en el mismo mes en que lo pagado pasa el tope, el resultado es `amount_limit_exceeded`, no `months`. Con el tope real no se conoce una entrada válida que llegue ahí: se prueba bajando el tope en una prueba unitaria. Comprobado así con C05 (tope de 5.099.999 centavos: los tres escenarios dan `amount_limit_exceeded` en el mes 1).
- **Salida exacta:** `Number(centavos) / 100` escrito en JSON da los centavos exactos en 201.004 valores de 0 a 2⁵² − 1 centavos. Por encima falla (2⁵³ + 1). Comprobado.
- **`start`:** con `9970-01` el mes 360 es `9999-12`; con `9971-01` ya no cabe. Ojo: en JavaScript, `Date.UTC` lleva los años 0 a 99 a 1900-1999, por eso el rango empieza en `2000-01`. Comprobado.
- **No aplican:** monedas distintas (la moneda es de la persona, no de la deuda, y no se puede cambiar si ya tiene deudas: `users.service.js:84-97`, `users.repository.js:96-107`) y capital con fecha futura (el momento lo pone el servidor).

## 9. Ejemplos completos

Generados con el mismo cálculo de §8.

### A · Todo se puede estimar

Entrada: `moto` $300.000 al 2 % mensual, cuota $100.000, vence el 20; `celular` $150.000 al 0 %, cuota $50.000, vence el 15. `extra` $50.000, `today` `2027-01-12`.

```json
{
  "rulesVersion": "motor-1",
  "currency": "COP",
  "start": "2027-01",
  "extra": 50000,
  "identical": false,
  "scenarios": [
    {
      "method": "current",
      "order": [],
      "months": 4,
      "payoffMonth": "2027-04",
      "interest": 12568.85,
      "interestComplete": true,
      "total": 462568.85,
      "debts": [
        { "id": "moto", "payoffMonth": "2027-04", "months": 4, "interest": 12568.85, "totalPaid": 312568.85 },
        { "id": "celular", "payoffMonth": "2027-03", "months": 3, "interest": 0, "totalPaid": 150000 }
      ],
      "perPeriod": [
        { "month": "2027-01", "paid": 150000, "interest": 6000, "balance": 306000 },
        { "month": "2027-02", "paid": 150000, "interest": 4120, "balance": 160120 },
        { "month": "2027-03", "paid": 150000, "interest": 2202.4, "balance": 12322.4 },
        { "month": "2027-04", "paid": 12568.85, "interest": 246.45, "balance": 0 }
      ],
      "limits": []
    },
    {
      "method": "avalanche",
      "order": ["moto", "celular"],
      "months": 3,
      "payoffMonth": "2027-03",
      "interest": 9302.4,
      "interestComplete": true,
      "total": 459302.4,
      "debts": [
        { "id": "moto", "payoffMonth": "2027-03", "months": 3, "interest": 9302.4, "totalPaid": 309302.4 },
        { "id": "celular", "payoffMonth": "2027-03", "months": 3, "interest": 0, "totalPaid": 150000 }
      ],
      "perPeriod": [
        { "month": "2027-01", "paid": 200000, "interest": 6000, "balance": 256000 },
        { "month": "2027-02", "paid": 200000, "interest": 3120, "balance": 59120 },
        { "month": "2027-03", "paid": 59302.4, "interest": 182.4, "balance": 0 }
      ],
      "limits": []
    },
    {
      "method": "snowball",
      "order": ["celular", "moto"],
      "months": 3,
      "payoffMonth": "2027-03",
      "interest": 11322.4,
      "interestComplete": true,
      "total": 461322.4,
      "debts": [
        { "id": "moto", "payoffMonth": "2027-03", "months": 3, "interest": 11322.4, "totalPaid": 311322.4 },
        { "id": "celular", "payoffMonth": "2027-02", "months": 2, "interest": 0, "totalPaid": 150000 }
      ],
      "perPeriod": [
        { "month": "2027-01", "paid": 200000, "interest": 6000, "balance": 256000 },
        { "month": "2027-02", "paid": 200000, "interest": 4120, "balance": 60120 },
        { "month": "2027-03", "paid": 61322.4, "interest": 1202.4, "balance": 0 }
      ],
      "limits": []
    }
  ],
  "simulated": [
    { "id": "moto", "balance": 300000, "frequency": "monthly", "monthlyPayment": 100000, "monthlyRate": 0.02 },
    { "id": "celular", "balance": 150000, "frequency": "monthly", "monthlyPayment": 50000, "monthlyRate": 0 }
  ],
  "obligations": ["celular", "moto"],
  "excluded": [],
  "notices": [],
  "assumptions": ["monthly_periods", "constant_rate", "no_new_charges", "payments_on_time", "fees_ignored"],
  "recommendation": null,
  "eligibleDebts": 2
}
```

### B · Tasa desconocida, deuda que crece y una excluida

Entrada: el caso C03 más `tia`, $200.000 sin cuota y sin fecha. `gota` venció el 5 de enero. `current` no se puede estimar; los otros dos sí.

```json
{
  "rulesVersion": "motor-1",
  "currency": "COP",
  "start": "2027-01",
  "extra": 50000,
  "identical": false,
  "scenarios": [
    {
      "method": "current",
      "order": [],
      "months": null,
      "payoffMonth": null,
      "interest": null,
      "interestComplete": false,
      "total": null,
      "debts": [
        { "id": "gota", "payoffMonth": null, "months": null, "interest": null, "totalPaid": null },
        { "id": "amigo", "payoffMonth": "2027-06", "months": 6, "interest": null, "totalPaid": 300000 }
      ],
      "perPeriod": [],
      "limits": ["balance_limit_exceeded"]
    },
    {
      "method": "avalanche",
      "order": ["gota", "amigo"],
      "months": 8,
      "payoffMonth": "2027-08",
      "interest": 535027.46,
      "interestComplete": false,
      "total": 1335027.46,
      "debts": [
        { "id": "gota", "payoffMonth": "2027-08", "months": 8, "interest": 535027.46, "totalPaid": 1035027.46 },
        { "id": "amigo", "payoffMonth": "2027-06", "months": 6, "interest": null, "totalPaid": 300000 }
      ],
      "perPeriod": [
        { "month": "2027-01", "paid": 180000, "interest": 100000, "balance": 720000 },
        { "month": "2027-02", "paid": 180000, "interest": 94000, "balance": 634000 },
        { "month": "2027-03", "paid": 180000, "interest": 86800, "balance": 540800 },
        { "month": "2027-04", "paid": 180000, "interest": 78160, "balance": 438960 },
        { "month": "2027-05", "paid": 180000, "interest": 67792, "balance": 326752 },
        { "month": "2027-06", "paid": 180000, "interest": 55350.4, "balance": 202102.4 },
        { "month": "2027-07", "paid": 180000, "interest": 40420.48, "balance": 62522.88 },
        { "month": "2027-08", "paid": 75027.46, "interest": 12504.58, "balance": 0 }
      ],
      "limits": []
    },
    {
      "method": "snowball",
      "order": ["amigo", "gota"],
      "months": 9,
      "payoffMonth": "2027-09",
      "interest": 742986.04,
      "interestComplete": false,
      "total": 1542986.04,
      "debts": [
        { "id": "gota", "payoffMonth": "2027-09", "months": 9, "interest": 742986.04, "totalPaid": 1242986.04 },
        { "id": "amigo", "payoffMonth": "2027-03", "months": 3, "interest": null, "totalPaid": 300000 }
      ],
      "perPeriod": [
        { "month": "2027-01", "paid": 180000, "interest": 100000, "balance": 720000 },
        { "month": "2027-02", "paid": 180000, "interest": 104000, "balance": 644000 },
        { "month": "2027-03", "paid": 180000, "interest": 108800, "balance": 572800 },
        { "month": "2027-04", "paid": 180000, "interest": 114560, "balance": 507360 },
        { "month": "2027-05", "paid": 180000, "interest": 101472, "balance": 428832 },
        { "month": "2027-06", "paid": 180000, "interest": 85766.4, "balance": 334598.4 },
        { "month": "2027-07", "paid": 180000, "interest": 66919.68, "balance": 221518.08 },
        { "month": "2027-08", "paid": 180000, "interest": 44303.62, "balance": 85821.7 },
        { "month": "2027-09", "paid": 102986.04, "interest": 17164.34, "balance": 0 }
      ],
      "limits": []
    }
  ],
  "simulated": [
    { "id": "gota", "balance": 500000, "frequency": "monthly", "monthlyPayment": 80000, "monthlyRate": 0.2 },
    { "id": "amigo", "balance": 300000, "frequency": "biweekly", "monthlyPayment": 50000, "monthlyRate": null }
  ],
  "obligations": ["gota", "amigo", "tia"],
  "excluded": [
    { "id": "tia", "reason": "no_payment" }
  ],
  "notices": [
    { "code": "rate_unknown", "debtId": "amigo" },
    { "code": "rate_high", "debtId": "gota" },
    { "code": "negative_amortization", "debtId": "gota" }
  ],
  "assumptions": ["monthly_periods", "constant_rate", "no_new_charges", "payments_on_time", "fees_ignored", "frequency_converted", "unknown_rate_as_zero", "unpaid_interest_capitalized"],
  "recommendation": null,
  "eligibleDebts": 3
}
```

### C · Sin deudas

```json
{
  "rulesVersion": "motor-1",
  "currency": "COP",
  "start": "2027-01",
  "extra": 0,
  "identical": false,
  "scenarios": [],
  "simulated": [],
  "obligations": [],
  "excluded": [],
  "notices": [],
  "assumptions": [],
  "recommendation": null,
  "eligibleDebts": 0
}
```

### D · Todas excluidas

```json
{
  "rulesVersion": "motor-1",
  "currency": "COP",
  "start": "2027-01",
  "extra": 0,
  "identical": false,
  "scenarios": [],
  "simulated": [],
  "obligations": ["tia"],
  "excluded": [
    { "id": "tia", "reason": "no_payment" }
  ],
  "notices": [],
  "assumptions": [],
  "recommendation": null,
  "eligibleDebts": 1
}
```

### E · Supera el horizonte

Entrada: el caso C16.

```json
{
  "rulesVersion": "motor-1",
  "currency": "COP",
  "start": "2027-01",
  "extra": 0,
  "identical": false,
  "scenarios": [
    {
      "method": "current",
      "order": [],
      "months": null,
      "payoffMonth": null,
      "interest": null,
      "interestComplete": true,
      "total": null,
      "debts": [
        { "id": "lote", "payoffMonth": null, "months": null, "interest": null, "totalPaid": null }
      ],
      "perPeriod": [],
      "limits": ["horizon_exceeded"]
    },
    {
      "method": "avalanche",
      "order": ["lote"],
      "months": null,
      "payoffMonth": null,
      "interest": null,
      "interestComplete": true,
      "total": null,
      "debts": [
        { "id": "lote", "payoffMonth": null, "months": null, "interest": null, "totalPaid": null }
      ],
      "perPeriod": [],
      "limits": ["horizon_exceeded"]
    },
    {
      "method": "snowball",
      "order": ["lote"],
      "months": null,
      "payoffMonth": null,
      "interest": null,
      "interestComplete": true,
      "total": null,
      "debts": [
        { "id": "lote", "payoffMonth": null, "months": null, "interest": null, "totalPaid": null }
      ],
      "perPeriod": [],
      "limits": ["horizon_exceeded"]
    }
  ],
  "simulated": [
    { "id": "lote", "balance": 360000.01, "frequency": "monthly", "monthlyPayment": 1000, "monthlyRate": 0 }
  ],
  "obligations": ["lote"],
  "excluded": [],
  "notices": [],
  "assumptions": ["monthly_periods", "constant_rate", "no_new_charges", "payments_on_time", "fees_ignored"],
  "recommendation": null,
  "eligibleDebts": 1
}
```

### F · Entrada inválida

`POST` con `{ "extra": -1, "debtIds": [] }` responde **422**:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Datos inválidos",
    "details": [
      { "field": "extra", "problem": "Debe ser un número mayor o igual que 0" },
      { "field": "debtIds", "problem": "Debe traer al menos un id" }
    ]
  }
}
```

## 10. Lo que el motor no hace en 1.0

- Comisiones, seguros, cuotas de manejo y costo de prepago.
- Tasas que cambian en el tiempo, intereses de mora y compras nuevas.
- Calcular la cuota a partir del plazo y la tasa.
- Deudas sin cuota: salen en `obligations`, no en los escenarios.
- Decir cuál método conviene (B21-1 y B21-2) y comparar contra los ingresos (B20-15).
- Guardar o seguir un plan (B20-7).
- Tarjetas de crédito (§13).

## 11. Equivalencia con CONTRATOS §1.3

| CONTRATOS | Este contrato |
|---|---|
| `escenarios`, `metodo`, `orden` | `scenarios`, `method`, `order` |
| `actual`, `avalancha`, `bola_de_nieve` | `current`, `avalanche`, `snowball` |
| `meses`, `intereses`, `total` | `months`, `interest`, `total` |
| `fechas_estimadas` | `payoffMonth` del escenario y de cada deuda |
| `por_periodo_resumido` | `perPeriod` |
| `recomendacion`, `supuestos`, `limites` | `recommendation`, `assumptions`, `limits` y `notices` |

## 12. Pendiente que este contrato destapa

**Al escribir este contrato ninguna deuda guardaba tasa, cuota ni saldo de capital.** Los agrega la ficha **B20-17** «Guardar tasa, cuota y saldo de capital» (S7, ClickUp `1dfvykj2whr`), que nació de esta sección y se renombró desde B20-16 el 11-dic-2026. `cuentas_personales` tiene monto, cuotas, frecuencia y fechas; el formulario de la app (`debt_sheet.dart`) tampoco los pide. Sin eso el motor solo puede simular deudas a cuotas y siempre con tasa `unknown`.

### Ficha B20-17 · «Guardar tasa, cuota y saldo de capital de una deuda»

**Objetivo:** que la persona pueda decir cuánto le cobran, cuánto paga y cuánto debe hoy, para que el motor calcule intereses sin contarlos dos veces.

| Parte | Qué | Responsable sugerido | Estimado |
|---|---|---|---|
| Base | Parche con el siguiente número libre, copiado a `db/init/01_schema.sql`. En `cuentas_personales`: `tasa_tipo VARCHAR(8) NULL CHECK (tasa_tipo IN ('ea','mensual'))`, `tasa_valor NUMERIC(9,6) NULL`, `cuota_minima NUMERIC(12,2) NULL`, `cuota_minima_frecuencia VARCHAR(10) NULL`, `saldo_capital NUMERIC(12,2) NULL`, `saldo_capital_actualizado TIMESTAMPTZ NULL`. Van juntos o ninguno: los dos de tasa, los dos de cuota y los dos de capital. Solo agrega columnas que aceptan vacío: las deudas de hoy no cambian | David | 7 h: parche, validador, repositorio, API y pruebas |
| API de deudas | `rate: { type, value } \| null`, `minimumPayment: { amount, frequency } \| null` y `principal: number \| null` al crear, editar y listar; `principalUpdatedAt` solo de lectura. Sin ellos la API responde igual que hoy | David | incluido |
| App | En el formulario de deuda: «¿Te cobran intereses?» con E.A., mensual o «No lo sé»; «¿Cuánto pagas y cada cuánto?»; y, si hay tasa, «¿Cuánto debes hoy sin contar los intereses que faltan?» (obligatorio) | Nicolás | 6 h: campos, modelo y pruebas |

**Por qué la cuota lleva su propia frecuencia:** la columna `frecuencia` de hoy está amarrada a las cuotas del calendario (una restricción la obliga a ir vacía si la deuda no es a cuotas). Una deuda de fecha fija no podría decir cada cuánto paga.

**Criterios de aceptación:** una deuda vieja sin estos datos se lista y se edita igual que hoy; tasa sin tipo o tipo sin tasa responde 422; **tasa mayor que 0 sin saldo de capital responde 422**; cuota sin frecuencia responde 422; la tasa no pasa los topes de §2 ni trae más de 6 decimales; el saldo de capital puede ser mayor que `amount`; cambiar el saldo de capital actualiza `saldo_capital_actualizado` y no toca `monto`, los abonos ni el calendario; «No lo sé» guarda la tasa vacía, nunca 0.

**Cuándo:** el servidor antes de B20-5 y la app antes de B20-6. No bloquea B20-3, B20-3b, B20-4 ni B20-4b, que trabajan con la función pura. Bloquea que B20-5, B20-6b y B20-13 muestren intereses reales.

Referencia: el formulario de deuda de Kuma pide E.A. o M.V. y la cuota (KUMA-DEB-003).

**Estado:** el servidor se hizo con el parche 047. Falta la parte de la app. Un detalle que esta ficha no decía: mandar `principal` con el mismo valor también actualiza `principalUpdatedAt`, porque es la forma de confirmar que se debe lo mismo (quien solo paga intereses no baja el capital). Por eso la app lo manda solo si la persona lo escribió, no en cada edición.

## 13. Decisiones

**Tomadas por David el 12-dic-2026: todas las recomendadas.** Donde abajo dice «pendiente» o «recomendación», vale como decidido.

Las aprueba David al aprobar este contrato. Solo la 6 sigue abierta.

1. **El periodo es el mes y las fechas son meses** (§3.3).
2. **La deuda cuya cuota no cubre el interés sí se simula con excedente** (§3.6).
3. **Saldo de capital viejo: se avisa y se sigue simulando.** Decidido por David (Product Owner) el 10-dic-2026. Este contrato **avisa** (`balance_outdated`) y sigue simulando. La segunda revisión propone **sacarla** de la simulación hasta que la persona actualice el dato. A favor de avisar: después de un abono el saldo viejo suele ser mayor que el real (no siempre: si la cuota no cubre el interés, es menor) y sacarla obliga a reconfirmar el saldo después de cada pago, cuando en la feria el 86 % dijo que deja de anotar por olvido. A favor de sacarla: nunca se muestra un plazo calculado con un dato que se sabe viejo.
4. **Tarjeta de §12:** resuelta. Existe como B20-17 en S7. Sin ella el motor funciona, pero no calcula intereses de nadie.
5. **Cálculo con enteros y tasa a 12 decimales** (§3.1), y topes de tasa distintos para mensual y E.A. (§2).
6. **Tarjetas de crédito:** este contrato no las incluye. Hoy una tarjeta no guarda tasa ni pago mínimo. Entran **después de la beta**: lo decidió David el 12-dic-2026. Mientras tanto, una tarjeta se puede anotar como deuda.
7. **Nombres en inglés**, como el resto de la API (§11).

## 14. Registro de cambios

### De la versión 1 a la 2

Tras una revisión externa del borrador (10-dic-2026).

| # | Gravedad | Problema en la versión 1 | Corrección | Dónde |
|---|---|---|---|---|
| 1 | Alta | El saldo salía de `amount − paid`, que ya puede traer intereses: se contarían dos veces | Tasa mayor que 0 solo con saldo de capital declarado | §2.1, §12 |
| 2 | Alta | Redondeo con punto flotante: medio centavo exacto daba resultados distintos según la máquina | Enteros, tasa a 12 decimales, mitad hacia arriba | §3.1 |
| 3 | Alta | C03 `current` decía `horizon_exceeded`; en realidad el saldo pasa el tope en el mes 64 | Dos códigos distintos y momento exacto de cada revisión | §3.8 |
| 4 | Media | «Con una sola deuda los tres salen idénticos» era falso con excedente | `identical` definido por comparación de resultados | §3.5 |
| 5 | Media | El ejemplo marcaba `rate_high` en una deuda de 10 % exacto | El aviso es para **más** de 10 % | §3.2 |
| 6 | Media | `scenarios` «siempre tres» y también «lista vacía» | Tres si hay algo que simular; vacía si no | §4 |
| 7 | Media | Un escenario sin cifras podía traer meses parciales que no sumaban | `perPeriod` vacío; se conserva lo de las deudas ya liquidadas | §3.8 |
| 8 | Media | El desempate dependía del orden de llegada | Saldo, fecha de creación, `id` | §3.5 |
| 9 | Media | Tasa desconocida y tasa 0 se podían confundir | Cuatro situaciones separadas; `unknown` va antes que 0 en avalancha | §3.2, §3.5 |
| 10 | Media | Cuota igual al interés caía en el mismo aviso que cuota menor | `interest_only` aparte; supuesto de capitalización explícito | §3.6 |
| 11 | Media | Tope de tasa que no cabía en la columna propuesta | `monthly` hasta 1 y `ea` hasta 100, con 6 decimales | §2 |
| 12 | Media | El promedio semanal podía leerse como calendario | `simulated[].monthlyPayment` y regla para la app | §3.3, §6 |
| 13 | Baja | Ejemplo JSON incompleto y una deuda excluida que faltaba en `obligations` | Cinco respuestas completas generadas con el cálculo | §9 |
| 14 | Baja | Faltaban validaciones de `debtIds`, repetidos y control de abuso | Tabla del endpoint | §5 |
| 15 | Baja | No decía cómo debe leerlo la app | Once reglas | §6 |
| 16 | Baja | Sin invariantes ni casos borde | 9 invariantes y 22 casos | §7, §8 |

**No se aplicó de la primera revisión:** partir el contrato en seis documentos (dos fuentes de verdad se contradicen), y un campo de moneda por deuda (hoy la moneda es de la persona, no de la deuda).

### De la versión 2 a la 2.1 · matriz de cierre

Segunda revisión externa (10-dic-2026), 18 hallazgos `MD-V2`. Cada uno se contrastó con el código de `develop` y con el cálculo de referencia. «Cerrado» quiere decir corregido en este documento; nada de esto es una prueba del motor, que todavía no existe.

| Hallazgos | Gravedad | Qué pedía | Decisión | Evidencia | Dónde | Estado |
|---|---|---|---|---|---|---|
| MD-V2-01, 02, 15 | Alta | No cambiar una tasa conocida por `unknown` cuando falta el capital | **Aceptado.** La deuda se excluye con `principal_missing` y la API no deja guardarla así | La versión 2 decía «no conocemos tu tasa» de una tasa que sí se conoce | §2.1, §12 | Cerrado |
| MD-V2-01, 02, 15 | Alta | No exigir capital menor o igual que `amount` | **Aceptado** | Una deuda que crece debe más capital del que se anotó | §2.1, §12 | Cerrado |
| MD-V2-01, 02, 15 | Alta | Excluir la deuda si el capital está viejo | **Aceptado en parte.** La vigencia quedó exacta (31 días, instantes, sin fechas futuras). Se mantiene avisar en vez de excluir | Estudio de feria: 86 % deja de anotar por olvido; el error del saldo viejo es prudente | §2.1, §13 | Cerrado: David decidió avisar (10-dic-2026) |
| MD-V2-10, 11 | Alta | Frecuencia explícita para la cuota manual | **Aceptado.** Columna propia y `frequency` obligatoria en el motor; se elimina `frequency_assumed` | `01_schema.sql`: la restricción obliga a `frecuencia` vacía si no hay cuotas | §2, §12 | Cerrado |
| MD-V2-10, 11 | Media | Decir que quincenal × 2 es una aproximación | **Aceptado** | `addPeriods` suma 15 días: 24,3 pagos al año | §3.3 | Cerrado |
| MD-V2-07, 08, 14, 17 | Media | Rechazar más de 2 y de 6 decimales, y valores que redondean a cero | **Aceptado** en el motor. El `extra` del endpoint se redondea como hoy hace la API con `amount` | C29, C30 y C32 corridos | §2, §5 | Cerrado |
| MD-V2-07, 08, 14, 17 | Media | Convertir la E.A. sin `Math.pow` | **Aceptado.** Búsqueda entera exacta | 3.000 tasas iguales por dos caminos; 25 % da 18.769.265.122 | §3.2 | Cerrado |
| MD-V2-07, 08, 14, 17 | Baja | Los topes de mensual y E.A. no son equivalentes | **Aceptado:** se documentan como topes de captura distintos | 10.000 % E.A. es 46,9017 % mensual | §2, §13 | Cerrado |
| MD-V2-07, 08, 14, 17 | Baja | Umbral de `rate_high` fijo, no configurable | **Aceptado** | Una función pura no lee configuración | §3.2 | Cerrado |
| MD-V2-03, 04 | Alta | Revisar el tope de saldo al cierre del mes, no después del interés | **Aceptado** | C25: la versión 2 detenía una deuda que se paga en 2 meses. C03 sigue en el mes 64 | §3.4, §3.8 | Cerrado |
| MD-V2-03, 04 | Media | Los totales pueden no caber exactos en un número de JSON | **Aceptado.** `amount_limit_exceeded` a partir de 2⁵² − 1 centavos | Control de 50 deudas: mes 91. La versión 2 decía 2⁵³, que ya no guarda centavos | §3.1, §3.8 | Cerrado |
| MD-V2-05, 06, 13 | Media | `identical` compara también cada mes | **Aceptado** | — | §3.5 | Cerrado |
| MD-V2-05, 06, 13 | Media | Orden fijo de avisos, exclusiones e `id`; corregir el invariante 6 | **Aceptado** | La versión 2 cambiaba el orden de `notices` al invertir la entrada. 3.000 entradas invertidas, sin diferencias | §3.5, §4, §7 | Cerrado |
| MD-V2-09, 12, 16, 18 | Media | `interestComplete` no es una garantía; con todo desconocido no mostrar `$0` | **Aceptado** | — | §4, §6 | Cerrado |
| MD-V2-09, 12, 16, 18 | Media | Decir cuántas deudas quedaron por fuera por selección y por exclusión | **Aceptado.** Campo `eligibleDebts` del endpoint | — | §4, §5, §6 | Cerrado |
| MD-V2-09, 12, 16, 18 | Baja | El mes 1 es un mes teórico completo; el modelo no reconstruye intereses pasados | **Aceptado** | — | §3.3, §6 | Cerrado |
| Mensajes de §6 | Baja | Textos «el saldo simulado supera el rango admitido» y «no se pudo proyectar dentro de 30 años» | **No aplicado.** Se dejan los textos que dicen qué pasa: «esta deuda no deja de crecer», «tardarías más de 30 años». Son ciertos siempre (§3.8) | Un saldo solo pasa el tope creciendo | §6 | Cerrado |
| Entregables | — | Tres documentos: contrato, matriz y casos | **No aplicado.** Un solo documento: la matriz es esta tabla y los casos son §8 | Dos fuentes de verdad se contradicen | — | Cerrado |

**Casos:** C01 a C22 dan los mismos números. Se agregan C23, C24, C25 y C37 de cálculo y C26 a C36 de datos y endpoint (§8).

### De la versión 2.1 a la 2.2

Última auditoría de ChatGPT (12-dic-2026), 7 hallazgos. Cada uno se contrastó con el código de `develop` (`be50842`) y con los programas de referencia. El detalle está en «B20-1 — Matriz de resolución de hallazgos — V2.2».

| Hallazgo | Decisión | Qué cambió | Dónde |
|---|---|---|---|
| H01 | Aceptado | Aprueba solo David. La tarjeta de §12 ya existe: B20-17 en S7 | Cabecera, §12, §13 |
| H02 | Aceptado | `frequency` puede ser `null` solo sin cuota (antes una deuda de fecha fija tumbaba toda la simulación). Rango de `start`. Los decimales se cuentan en la escritura más corta | §2, §2.1 |
| H03 | En parte | Se quita que el saldo viejo «siempre» es prudente. Se mantiene simular con aviso (decisión de David). El aviso va junto a la deuda | §2.1, §6, §13 |
| H04 | En parte | Los límites se revisan antes de dar por terminado. Texto de `horizon_exceeded` sin prometer un plazo. Se corrige «sigue creciendo» para `interest_only`. Se mantiene el texto de `balance_limit_exceeded` | §3.4, §3.6, §3.8, §6 |
| H05 | Aceptado | `identical` con una deuda y `extra`: C23 da `true` | §3.5 |
| H06 | En parte | Cómo se escribe la salida exacta y `obligations` con las exclusiones del endpoint. No se agrega política de moneda: el código ya no deja cambiarla | §3.1, §5, §8 |
| H07 | En parte | Casos C38, C39, C42 y C44. No se agregan C40, C41 ni C43 | §8 |

**Casos:** ningún número cambia. Los 78 escenarios de C01 a C25 y C37, y los ejemplos A a E, salen iguales con los programas de la V2.1 (`verificacion/b20-1-v2.2/`).

### Historial de versiones

| Versión | Fecha | Cambio |
|---|---|---|
| V1 | 10-dic-2026 | Primer borrador |
| V2 | 10-dic-2026 | Primera revisión externa |
| V2.1 | 10-dic-2026 | Segunda revisión externa (PR 260) |
| V2.2 | 12-dic-2026 | Última auditoría de ChatGPT aplicada y contrastada con el código |
| V2.2 aprobada | 12-dic-2026 | David aprueba el contrato; decisión 6 = tarjetas después de la beta |

**Dictamen:** aprobada por David el 12-dic-2026. La condición de la V2.1 (crear la tarjeta de §12) ya se cumplió: B20-17. Lo aprueba David, no una IA.
