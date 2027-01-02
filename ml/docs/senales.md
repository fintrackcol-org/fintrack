# Contrato de señales de Rinde 1.0 (beta)

Tarjeta **B18-2** · Sprint S3 · Dueño: Felipe (Aprendizaje e inteligencia) · Aprueba: David
Versión V1.0 · Estado: vigente desde que David aprueba y se fusiona su PR

Una **señal** es un dato que el trabajo nocturno calcula sobre cómo maneja una persona su plata, por
ejemplo «tiene 2 deudas activas» o «su ingreso cambia mucho». Con las señales se decide qué lección
de Rin puede salirle. Este documento fija, **antes de escribir el SQL**, qué significa cada señal,
con cuántos datos vale y qué lección dispara, para que todos programen lo mismo.

Lo usan: B15-2a (esquema `ml`), B15-4 (tabla de comportamiento), B15-6 (lecciones como reglas y perfil), B15-7 y B15-8 (detectores),
B15-11 (selección nocturna), B11-1 (contrato de lecciones) y B15-14a (trabajo nocturno).

> **Fuentes.** «Contratos y catálogos Rinde 1.0 v3.3» (documento interno, en el Drive del equipo), §2 (señales), §5.1 (lecciones), §6 (Kakeibo) y
> §7 (eventos). Umbrales de Kakeibo y emoción: comentario de David en B18-1 (16-dic). L05: decisión de
> David del 16-dic en esta tarjeta. Columnas: `db/init/01_schema.sql` de `develop`.
>
> **Todas las cifras son hipótesis** que se calibran con los datos de la beta. Este documento no trae
> ninguna cifra real de producción.

**Las reglas de este documento se prueban solas.** Los bloques SQL marcados con `<!-- prueba: … -->`
los corre `ml/pruebas/test_senales.py` contra la base local con personas simuladas: si una columna no
existe o una regla no da lo que espera el simulador, la prueba falla. Las vistas viven en
`ml/esquema/00_rol_y_vistas.sql` (B15-2a), y otra prueba comprueba que ese archivo trae los mismos bloques.

---

## 1. Reglas de oro

1. **Señal vacía no es cero.** Si no hay datos suficientes, la señal queda en `NULL` y ninguna lección
   se dispara por ella. Cero significa «se midió y dio cero».
2. **Ventana por defecto: 30 días**, contados en el día local de la persona (`usuarios.timezone`,
   que por defecto es `America/Bogota`). Así calcula el servidor el «hoy» de las tarjetas
   (`todayIso(…, user.timezone)` en `cards.service.js`). S14 (déficit) sale de `GET /liquidity/free`
   (`free-number.service.js`), que también usa la zona de cada persona.
3. **Nunca el texto ni el valor sensible.** Ninguna señal guarda `descripcion`, el valor de Kakeibo o
   de la emoción por gasto, ni montos de una persona fuera de su fila.
4. **El perfil interno nunca se muestra en la app.** (La entrega por la Ley 1581 está en la sección 11.) «¿Por qué veo esto?» nombra la señal («tienes 2 deudas
   activas»), nunca «estable», «por organizar» ni «prioritario».
5. **Ninguna lección por frecuencia sola** cuando la condición pide algo declarado o registrado.

---

## 2. La vista `ml.v_gastos`

Es la lista limpia de gastos de la que salen casi todas las señales. Una fila por gasto vivo.

| Columna | De dónde sale | Qué significa |
|---|---|---|
| `id`, `usuario_id`, `monto`, `fecha`, `categoria_id`, `tarjeta_id` | `transacciones` | Igual que en la tabla |
| `gasto_del_sistema` | el `id` está en `transaccion_id` de `abonos_cuenta`, `cuentas_personales`, `vaca_aportes` o `ajustes_tarjeta` | Lo creó la app al abonar una deuda, saldar una cuenta, aportar a una vaca o ajustar una tarjeta. No es una compra de la persona: queda fuera de hormiga, recurrentes y etapas |
| `via_atajo` | el `id` está en `pagos_por_confirmar.transaccion_id` | Llegó por el atajo de notificaciones. **Cuenta como gasto normal**; la marca solo sirve para medir el atajo |
| `tiene_kakeibo` | `transacciones.kakeibo IS NOT NULL` | Sí o no. **Nunca el valor** (necesidad, deseo…). S01 excluye «necesidad» dentro de `ml.v_hormiga` |
| `tiene_emocion` | `transacciones.emocion IS NOT NULL` | Sí o no. **Nunca el valor** |
| `created_at`, `registrado_at` | `transacciones` | `registrado_at` (parche 043) es cuándo se anotó en el celular sin conexión; si es `NULL`, vale `created_at`. Nunca queda después de `created_at` (hora del servidor), por si el reloj del celular va adelantado |

Fuera de la vista: `tipo = 'ingreso'`, `deleted_at IS NOT NULL`, la `descripcion` (texto libre) y los
valores de Kakeibo y emoción.

<!-- prueba: v_gastos -->
```sql
CREATE OR REPLACE VIEW ml.v_gastos WITH (security_barrier) AS
SELECT t.id, t.usuario_id, t.monto, t.fecha, t.categoria_id, t.tarjeta_id,
       t.kakeibo IS NOT NULL AS tiene_kakeibo,
       t.emocion IS NOT NULL AS tiene_emocion,
       EXISTS (SELECT 1 FROM public.abonos_cuenta a WHERE a.transaccion_id = t.id)
         OR EXISTS (SELECT 1 FROM public.cuentas_personales c WHERE c.transaccion_id = t.id)
         OR EXISTS (SELECT 1 FROM public.vaca_aportes v WHERE v.transaccion_id = t.id)
         OR EXISTS (SELECT 1 FROM public.ajustes_tarjeta j WHERE j.transaccion_id = t.id) AS gasto_del_sistema,
       EXISTS (SELECT 1 FROM public.pagos_por_confirmar p WHERE p.transaccion_id = t.id) AS via_atajo,
       t.created_at, LEAST(COALESCE(t.registrado_at, t.created_at), t.created_at) AS registrado_at
FROM public.transacciones t
WHERE t.tipo = 'gasto' AND t.deleted_at IS NULL;
```

Dos vistas más usan lo que esta no muestra, sin dejarlo salir:

- **`ml.v_hormiga`** (S01): el total por persona, `hormiga_n_30d` y `hormiga_acumulado_30d`, ya sin los gastos
  marcados «necesidad» y con el umbral de $ 20.000. Queda `NULL` con menos de 10 gastos propios o si la moneda no
  es COP. No marca cuáles gastos son «necesidad», pero quien lee también `ml.v_gastos` a veces lo puede deducir
  restando: por eso solo la lee `ml_noche`, y ese cruce no se hace.
- **`ml.v_comercios`** (S02): por cada gasto, un número de `grupo` igual para la misma descripción normalizada, y
  `es_compromiso` si se llama igual que un compromiso. El número solo sirve dentro de una persona y puede cambiar
  de una noche a otra: no se guarda.

---

## 3. Historial y etapas del perfil

- **`dias_historial`**: días desde el **primer gasto propio anotado** hasta hoy, contando los dos
  extremos, en el día local de la persona. Se usa cuándo se anotó (`registrado_at`) y no la `fecha`
  del gasto, porque alguien puede anotar el primer día gastos de hace dos meses: eso no es historial
  de uso. Sin gastos propios = 0.
- **`n_gastos`**: gastos propios vivos (sin `gasto_del_sistema`), sin ventana.

| Etapa | Nombre | Cuándo (hipótesis) | Qué puede salir |
|---|---|---|---|
| 0 | semilla | menos de lo de la etapa 1 | Solo lecciones por lo declarado o registrado (sección 6) |
| 1 | mixta | `dias_historial` ≥ 14 **y** `n_gastos` ≥ 10 | Lo de semilla + señales con poco historial |
| 2 | comportamiento | `dias_historial` ≥ 30 **y** `n_gastos` ≥ 20 | Todas |

El `CASE` revisa de la etapa más alta a la más baja y termina en `ELSE 0`, así que **cada persona
queda en una sola etapa y nadie queda sin etapa**, también quien no tiene gastos.

<!-- prueba: etapas -->
```sql
CREATE OR REPLACE VIEW ml.v_etapas WITH (security_barrier) AS
WITH base AS (
  SELECT u.id AS usuario_id,
         (now() AT TIME ZONE u.timezone)::date AS hoy,
         min((g.registrado_at AT TIME ZONE u.timezone)::date) AS primer_dia,
         count(g.id) AS n_gastos
  FROM public.usuarios u
  LEFT JOIN ml.v_gastos g ON g.usuario_id = u.id AND NOT g.gasto_del_sistema
  GROUP BY u.id, u.timezone
)
SELECT usuario_id,
       COALESCE(hoy - primer_dia + 1, 0) AS dias_historial,
       n_gastos,
       CASE
         WHEN COALESCE(hoy - primer_dia + 1, 0) >= 30 AND n_gastos >= 20 THEN 2
         WHEN COALESCE(hoy - primer_dia + 1, 0) >= 14 AND n_gastos >= 10 THEN 1
         ELSE 0
       END AS etapa
FROM base;
```

**Umbrales configurables (B15-6).** La noche toma los cortes de la tabla `ml.reglas_etapas`, que llena
`ml/sql/10_reglas.sql`, y deja la etapa en `ml.perfil`: esa es la que se usa para elegir lecciones. La vista de arriba
los trae fijos; si se cambian, se cambian en los dos sitios (una prueba falla si no coinciden).

**Perfil interno (`ml.perfil.perfil_actual`, B15-6).** Una fila por persona: `usuario_id`, `perfil_actual` (`estable`,
`por_organizar`, `prioritario` o vacío), `etapa` y `dias_historial`. Sigue las reglas de la bienvenida
(`perfil_inicial.json`), pero con datos registrados:

| Lo registrado | Perfil |
|---|---|
| `deficit` (de menos de 12 horas) o `pago_parcial` | `prioritario` |
| `deficit = false` y al menos un pago en `compromisos` | `estable` |
| `deficit = false` y ningún pago anotado | `por_organizar` |
| `deficit` vacío y sin pago parcial | No se sabe |

| Etapa | Qué manda |
|---|---|
| 0 semilla | `perfil_inicial`. Si omitió la bienvenida o es una cuenta vieja, queda vacío: no se sabe |
| 1 mixta | Lo registrado; si no se sabe, `perfil_inicial`; si tampoco hay, `por_organizar` |
| 2 comportamiento | Lo registrado; si no se sabe, `por_organizar` |

Ninguna lección depende de `perfil_actual`, y ni el servidor ni la app leen esta tabla. No usa Kakeibo ni emoción.

---

## 4. Señales de la beta

Tablas destino: `ml.comportamiento` (una fila por persona con datos de uso; la crea B15-4 y B15-2a le
agrega sus columnas) y `ml.senales` (una fila por persona con las señales que disparan lecciones; la
crea B15-2a en `ml/esquema/00_rol_y_vistas.sql`, porque el servidor también escribe en ella). Archivos de `ml/sql/`
en el orden de la sección 8.

| Señal | Columna | Tabla | Archivo | Ventana | Mínimo para no ser `NULL` | `NULL` significa | Lección |
|---|---|---|---|---|---|---|---|
| Historial | `dias_historial`, `n_gastos`, `etapa` | `ml.comportamiento` | `11_comportamiento.sql` | toda | — (nunca `NULL`) | — | Etapas |
| Kakeibo marcado | `n_kakeibo_30d`, `dias_kakeibo_30d`, `cobertura_kakeibo_30d` | `ml.comportamiento` | `11_comportamiento.sql` | 30 días por `fecha` | 8 gastos propios en la ventana | Pocos gastos para medir | Ninguna en la beta (reflexión, L20 después) |
| Emoción marcada | `n_emocion_30d`, `dias_emocion_30d`, `cobertura_emocion_30d` | `ml.comportamiento` | `11_comportamiento.sql` | 30 días por `fecha` | 8 gastos propios **y** permiso de emociones | Pocos gastos o sin permiso | Ninguna en la beta |
| Días sin anotar | `dias_sin_anotar` | `ml.comportamiento` | `11_comportamiento.sql` (B15-4) | toda | 1 gasto propio | No tiene gastos propios | Ninguna: hábito de registro y momento de la lección |
| Días hasta el ingreso | `dias_hasta_ingreso` | `ml.comportamiento` | `11_comportamiento.sql` (B15-4) | hasta el próximo día de pago | ingreso con fecha fija | No tiene fecha fija | Ninguna: momento de la lección |
| Pago parcial de tarjeta | `pago_parcial_tarjeta` | `ml.comportamiento` | `11_comportamiento.sql` (B15-4) | ciclo del extracto vigente | 1 extracto vigente | Ninguna tarjeta tiene un extracto vigente | L01, por S10 (ver abajo) |
| S01 gasto hormiga | `hormiga_n_30d`, `hormiga_acumulado_30d` | `ml.senales` | `12_detectores.sql` (B15-7) | 30 días | 10 gastos propios | Pocos gastos | L11 |
| S02 cobro recurrente | `recurrentes_n` | `ml.senales` | `12_detectores.sql` (B15-8) | 2 meses | 2 ciclos del mismo cobro | Sin historia suficiente | L22 |
| S10 pago parcial | `pago_parcial` | `ml.senales` | `13_senales.sql` | última cuota vencida o extracto de tarjeta vigente | — (nunca `NULL`) | Sin cuotas vencidas ni extracto vigente da `false`, no `NULL` | L01 |
| S12 varias deudas | `n_deudas_activas` | `ml.senales` | `13_senales.sql` | hoy | — (0 es un valor) | — | L02, L23, L24 |
| S14 déficit | `deficit` | `ml.senales` | lo escribe el servidor (ver abajo) | hasta el próximo ingreso | ingreso y pagos anotados | El servidor no pudo calcular el libre | L08, L02 |
| S15 ingreso variable | `ingreso_variable` | `ml.senales` | `13_senales.sql` | 3 meses | una fuente activa o `tipo_ingreso` | No dijo cómo le pagan | L09 |
| S18 meta sin aportes | `metas_sin_aportes_30d` | `ml.senales` | `13_senales.sql` | 30 días | 1 meta propia (vaca `personal`) | No tiene metas | L19 |
| Debo a alguien | `debe_a_persona` | `ml.senales` | `13_senales.sql` | hoy | — | — | L05 |
| Bienvenida | `bienvenida_at` | `ml.senales` | `13_senales.sql` | — | — | No ha pasado por la bienvenida (ni la respondió ni la omitió) | L25, L08 |

Notas:

- **Kakeibo y emoción (B18-1):** con el mínimo, la cobertura es `marcados ÷ gastos propios` en 30
  días. Para afirmar un patrón (L20 y S07, después de la beta) se piden 15 a 20 marcados, 30 % de
  cobertura y al menos 5 días distintos, porque la adherencia se mide mejor por días que por total.
- **Emoción:** solo se calcula con el permiso propio de emociones (nivel 3, después de la beta). Sin
  permiso las tres columnas quedan en `NULL`, aunque haya datos.
- **Días sin anotar (B15-4):** desde el último gasto propio **anotado** (`registrado_at` de `ml.v_gastos`,
  no la `fecha` del gasto) hasta hoy, en el día local. 0 es «anotó hoy».
- **Días hasta el ingreso (B15-4):** hasta el próximo día de `perfiles_financieros.dias_pago`, con la regla
  de `nextPayDate` (`money-plan.service.js`): siempre después de hoy (si hoy es día de pago, cuenta el
  siguiente) y el 31 cae el último día del mes. Se usa el perfil y no `fuentes_ingreso`, porque de ahí lee
  el servidor el número libre.
- **Pago parcial de tarjeta (B15-4):** `true` si alguna tarjeta viva tiene un extracto vigente con abonos
  que no lo cubren, lo mismo que `cycleStatus = 'partial'` en `cards.logic.js` (contrato B12-1). Vigente es
  el extracto sin cubrir hasta un mes después de su fecha límite, o el ya cubierto hasta el día de esa fecha. Con extracto vigente y sin abonos da `false`.
- **Columnas nuevas:** B15-4 ya creó `ml.comportamiento`, así que un `CREATE TABLE IF NOT EXISTS` no le
  agrega nada: B15-2a suma las suyas con `ALTER TABLE … ADD COLUMN IF NOT EXISTS`.
- **S14 déficit:** el dinero libre lo calcula el servidor en JavaScript (B03-2, `GET
  /api/v1/liquidity/free`), no el SQL. Para no tener dos fórmulas, el trabajo nocturno de Node lo
  escribe en `ml.senales.deficit` (`true` si `free < 0`), con la hora en `deficit_at`. Va **antes** de `run.py`:
  `backend/scripts/ml-deficit.js`, con la credencial del servidor, porque `ml_noche` no lee `public`. Si faltan
  datos o el cálculo de alguien falla, queda `NULL`. `13_senales.sql` **nunca calcula esa columna**: solo la vacía si
  tiene más de 12 horas, para que el valor de ayer no pase por el de hoy. Quien la lea
  también exige `deficit_at` de menos de 12 horas, por si ese archivo falló.
- **S10 pago parcial:** en cuentas a cuotas, el calendario es el mismo del servidor (`schedule()` de
  `debt-schedule.js`): en pesos (COP) las cuotas van en pesos enteros y la última absorbe la
  diferencia; la mensual cae el mismo día de cada mes o el último si el mes es más corto. Una cuota
  vence **al terminar su día**: la de hoy todavía no cuenta. Una cuenta vieja con cuota de 0 (de
  antes del freno de B20-2b) no da error: se ignora. Límite conocido: si todas vencieron y lo abonado
  es justo un múltiplo de la cuota normal, la última a medias no se marca. «Parcial» es abonar una parte de la
  cuota que toca; **no abonar nada no es parcial** (eso es atraso, otra señal). En la beta S10 mira
  cuentas a cuotas **y tarjetas**, como el catálogo v3.3 (§5.1, L01): B15-2a escribe
  `ml.senales.pago_parcial` como `ml.v_reglas.pago_parcial OR COALESCE(pago_parcial_tarjeta, false)`,
  sin repetir la regla de la tarjeta. En la tarjeta cuenta desde que abona una parte, aunque no haya
  llegado la fecha límite: todavía está a tiempo de completar el pago.
- **S18 meta sin aportes:** una meta es una vaca de una sola persona (`vacas.personal`, parche 021).
  `true` si tiene una meta y ningún aporte suyo en `vaca_aportes` en 30 días. Un aporte a cualquiera de sus
  metas ya da `false`. Lo escribe B15-2a.
- **S15 ingreso variable:** `true` si tiene una fuente activa de tipo `comisiones`, `proyectos` o
  `diario`, o con `frecuencia = 'irregular'`, o si `perfiles_financieros.tipo_ingreso = 'sin_fecha'`.
  El coeficiente de variación > 0,3 en 3 meses con 3 ingresos (v3.3) lo suma B15-6 en la etapa 2:
  **dos montos distintos no bastan**.
- **S12 varias deudas:** cuenta las cuentas «Debo» sin saldar más las tarjetas vivas que deben algo,
  con la misma cuenta que el servidor (`purchasesSince` y `listPayments` de `cards.repository.js`):
  deuda base + compras desde la base − pagos desde la base. Una tarjeta pagada completa no cuenta. **L24
  pide además tasas**, que hoy no existen en `cuentas_personales` ni `tarjetas`: llegan con el motor
  de deuda (B20). Hasta entonces L24 no sale.
- **S01 y S02** las define el detector de su tarjeta (B15-7 y B15-8). Aquí solo se fija su columna,
  mínimo y lección.

<!-- prueba: reglas -->
```sql
CREATE OR REPLACE VIEW ml.v_reglas WITH (security_barrier) AS
SELECT u.id AS usuario_id,
       -- S12: cuentas «Debo» sin saldar + tarjetas vivas que deben algo (misma cuenta que el servidor).
       (SELECT count(*) FROM public.cuentas_personales c
         WHERE c.usuario_id = u.id AND c.tipo = 'por_pagar' AND c.saldada_at IS NULL)
       + (SELECT count(*) FROM public.tarjetas k
           WHERE k.usuario_id = u.id AND k.deleted_at IS NULL
             AND k.deuda_base
                 + (SELECT COALESCE(sum(t.monto), 0) FROM public.transacciones t
                     WHERE t.tarjeta_id = k.id AND t.usuario_id = k.usuario_id AND t.tipo = 'gasto'
                       AND t.deleted_at IS NULL AND COALESCE(t.registrado_at, t.created_at) > k.base_at
                       AND t.fecha >= (k.base_at AT TIME ZONE u.timezone)::date)
                 - (SELECT COALESCE(sum(p.monto), 0) FROM public.pagos_tarjeta p
                     WHERE p.tarjeta_id = k.id AND p.usuario_id = k.usuario_id AND p.deleted_at IS NULL
                       AND p.created_at > k.base_at AND p.fecha >= (k.base_at AT TIME ZONE u.timezone)::date)
                 >= 0.01)
         AS n_deudas_activas,
       -- L05: le debe plata a una persona y lo anotó (nunca por frecuencia).
       EXISTS (SELECT 1 FROM public.cuentas_personales c
               WHERE c.usuario_id = u.id AND c.tipo = 'por_pagar' AND c.saldada_at IS NULL) AS debe_a_persona,
       -- S15: ingreso variable por lo que dijo (fuentes activas o tipo de ingreso).
       CASE
         WHEN EXISTS (SELECT 1 FROM public.fuentes_ingreso f WHERE f.usuario_id = u.id AND f.activo
                        AND (f.tipo IN ('comisiones', 'proyectos', 'diario') OR f.frecuencia = 'irregular'))
              OR p.tipo_ingreso = 'sin_fecha' THEN true
         WHEN EXISTS (SELECT 1 FROM public.fuentes_ingreso f WHERE f.usuario_id = u.id AND f.activo)
              OR p.tipo_ingreso IS NOT NULL THEN false
       END AS ingreso_variable,
       -- S10, cuentas a cuotas: va atrasada y la cuota que toca quedó pagada solo en parte.
       EXISTS (
         SELECT 1 FROM public.cuentas_personales c
         CROSS JOIN LATERAL (SELECT COALESCE(sum(a.monto), 0) AS pagado
                             FROM public.abonos_cuenta a WHERE a.cuenta_id = c.id) ab
         -- Cuota como schedule() del servidor: pesos enteros en COP y monedas sin centavos.
         CROSS JOIN LATERAL (
           SELECT CASE WHEN u.moneda IN ('COP', 'CLP', 'PYG', 'JPY', 'KRW', 'VND', 'XAF') AND c.monto >= c.cuotas
                       THEN floor(round(c.monto) / c.cuotas)
                       ELSE floor(c.monto * 100 / c.cuotas) / 100 END AS cuota) q
         -- Cuotas cuyo día ya terminó; la mensual suma meses a la primera (31-ene → 28-feb → 31-mar).
         CROSS JOIN LATERAL (
           SELECT count(*) AS vencidas
           FROM generate_series(0, c.cuotas - 1) k
           WHERE CASE c.frecuencia WHEN 'mensual' THEN (c.primera_cuota + k * interval '1 month')::date
                                   WHEN 'semanal' THEN c.primera_cuota + k * 7
                                   ELSE c.primera_cuota + k * 15 END
                 < (now() AT TIME ZONE u.timezone)::date) v
         WHERE c.usuario_id = u.id AND c.tipo = 'por_pagar' AND c.saldada_at IS NULL AND c.cuotas IS NOT NULL
           AND v.vencidas > 0
           AND ab.pagado < CASE WHEN v.vencidas = c.cuotas THEN c.monto ELSE v.vencidas * q.cuota END
           AND q.cuota > 0 AND mod(ab.pagado, q.cuota) > 0) AS pago_parcial
FROM public.usuarios u
LEFT JOIN public.perfiles_financieros p ON p.usuario_id = u.id;
```

---

## 5. Reglas de las lecciones que dependen de columnas

| Lección | Qué enseña | Sale cuando | Excluye |
|---|---|---|---|
| L01 | Pagar el mínimo o una parte cuesta intereses | `pago_parcial` | Pago acordado con el acreedor (falso positivo conocido) |
| L02 | Qué pagar primero | `n_deudas_activas` ≥ 2 **o** `deficit` | Deudas saldadas y las solo declaradas en la bienvenida (cuentan las registradas) |
| L05 | Costo y presión del crédito informal | `debe_a_persona` | Nada por frecuencia: ni deuda semanal ni 3 abonos por sí solos |
| L09 | Ingresos variables y flujo de caja | `ingreso_variable` | Transferencias propias |
| L08 | Cuánto gastar hoy | `deficit`, o ingreso declarado (fuente activa o `tipo_ingreso`) | — |
| L25 | Planear antes de gastar | `bienvenida_at` no es `NULL` (la respondió o la omitió) | — |
| L23 | Bola de nieve | `n_deudas_activas` ≥ 2 | — |
| L24 | Avalancha | `n_deudas_activas` ≥ 2 con tasas | No sale hasta B20 |
| L19 | Págate primero | `deficit = false` y `metas_sin_aportes_30d` | El número fino lo define B15-6 |
| L11 | Gastos hormiga | `hormiga_n_30d` ≥ 5, como avisa hoy el servidor (B15-7 lo puede cambiar) | — |
| L22 | Cobros recurrentes | `recurrentes_n` ≥ 1 | — |

Las filas de L08 a L22 son la propuesta para B15-6, que puede afinar umbrales con datos de la beta.
Con un pago en riesgo solo salen L01, L02, L05, L23, L24 y L08 (sección 6).

**L05 (decisión de David, 16-dic):** la bienvenida ya no pregunta por préstamos (B04-1 V1.4), así que
L05 deja de depender de ella y queda para todos. Sale desde la **etapa semilla** cuando la persona anotó en «Debo» que le debe plata a alguien y no lo ha saldado,
porque es un dato que ella registró y no una frecuencia. En la prioridad va **debajo de L01 y L02**.
Falso positivo conocido: alguien que anota un crédito de banco en «Debo».

---

## 6. Etapa mínima y prioridad de las 11 lecciones de la beta

Manda v3.3 §5.1 sobre el título de B18-2: en la etapa semilla pueden salir **L08, L09 y L25** por lo
declarado. Este documento suma L01, L02 y L05 a la etapa semilla, porque salen de una deuda que la
persona registró y no de una frecuencia.

| Prioridad | Lección | Qué enseña | Etapa mínima | Se apoya en |
|---|---|---|---|---|
| 1 | L01 | Pago mínimo y parcial | 0 semilla | S10 |
| 2 | L02 | Qué pagar primero | 0 semilla | S12, S14 |
| 3 | L05 | Crédito informal | 0 semilla | Debo a alguien |
| 4 | L24 | Avalancha (primero la de mayor tasa) | 1 mixta | S12 con tasas (llegan con B20) |
| 5 | L23 | Bola de nieve (primero la más pequeña) | 1 mixta | S12 |
| 6 | L08 | Cuánto gastar hoy | 0 semilla | Ingreso declarado, S14 |
| 7 | L09 | Ingresos variables | 0 semilla | S15 |
| 8 | L25 | Planear antes de gastar | 0 semilla | Bienvenida |
| 9 | L19 | Págate primero | 1 mixta | `deficit = false` y S18 |
| 10 | L11 | Gastos hormiga | 2 comportamiento | S01 |
| 11 | L22 | Cobros recurrentes | 2 comportamiento | S02 |

- Con un pago en riesgo (`deficit`, `pago_parcial` o el saldo de hoy bajo cero; B11-1 §5), **solo
  lecciones de deuda** (L01, L02, L05, L23, L24) **y L08**, que es la que responde al déficit.
- Los topes (una al día, no repetir la misma en 30 días, «Después» y «No me interesa») los aplica
  B15-11 con los eventos de E0-12.
- **Dónde viven (B15-6):** en `ml.reglas_lecciones`, una fila por lección, que llena `ml/sql/10_reglas.sql`. L23, L24 y
  L25 las agrega B19-4. L20 está en la tabla, apagada.
- La prioridad es una propuesta para B15-6: el orden fino lo ajustan con datos de la beta.

---

## 7. Mapa «qué quieres mejorar» → lección

`perfiles_financieros.que_mejorar` (parche 044). Sirve para **desempatar** entre lecciones que ya
cumplen su condición; nunca dispara una lección sola.

| `que_mejorar` | Lecciones que suben |
|---|---|
| `deudas` | L02, L23, L24, L05 |
| `gastos` | L11, L22, L08 |
| `ahorro` | L19, L25 |
| `aprender` | L25, L08 |
| `llegar` (lo agrega B02-7 a la base) | L08, L09 |

---

## 8. Orden de la noche

`run.py` corre los `.sql` de `ml/sql/` en orden de nombre. El perfil corre **después** de los detectores
y las señales, porque los usa. Las vistas **no** corren en la noche: las crea el dueño de las tablas con
`ml/esquema/00_rol_y_vistas.sql`, porque el rol nocturno no puede leer `public` (E0-15 §6.1).

| Orden | Archivo | Qué hace | Tarjeta |
|---|---|---|---|
| 1 | `10_reglas.sql` | umbrales de las etapas y reglas de las lecciones. Va de primero porque 12 y 14 leen de ahí | B15-6 |
| 2 | `11_comportamiento.sql` | días sin anotar, días hasta el ingreso y pago parcial de tarjeta (B15-4); historial, etapas, Kakeibo y emoción (B15-2a) | B15-4, B15-2a |
| 3 | `12_detectores.sql` | S01 hormiga y S02 recurrentes | B15-7, B15-8 |
| 4 | `13_senales.sql` | S10, S12, S15, S18, debe a alguien, bienvenida | B15-2a |
| 5 | `14_perfil.sql` | perfil único (semilla, mixto, comportamiento) | B15-6 |
| 6 | `15_seleccion.sql` | la lección de cada persona, con topes | B15-11 |
| 7 | `16_historia.sql` | foto del día para comparar después, y su borrado (E0-15 §6.3) | B18-7 |

S14 (déficit) lo escribe el servidor en el paso 0, antes de `run.py` (`backend/scripts/ml-deficit.js`; lo programa
B15-14a). Si ese paso falla, la noche sigue y `13_senales.sql` deja la señal vacía.

---

## 9. Quién lee qué

| Quién | Qué puede leer | Dónde |
|---|---|---|
| `ml_lector` | Solo vistas agregadas sin `usuario_id` (hoy `ml.v_resumen_etapas`, con grupos de 5 o más), como pide E0-15 §6.1 | Producción |
| `ml_noche` (trabajo nocturno) | Las demás vistas de `ml`, `ml.senales` y las tablas que crea ahí; nada de `public` | Todos |
| Credencial nocturna de QA | Lo mismo que `ml_noche`. La base de QA solo tiene personas simuladas (B15-3); nunca se copia producción ahí | QA |
| Servidor (`GET /api/v1/lessons/next`, B11-5) | Solo `ml.leccion_sugerida` (B15-10) | Todos |
| Personas del equipo | Agregados, nunca una persona | Producción |

Las vistas de `ml` leen `cuentas_personales`, `tarjetas` y demás con el permiso de su dueño: `ml_noche`
ve el resultado de la vista, no esas tablas. Es a propósito.

---

## 10. Kakeibo y emoción: eventos sin valor

Los eventos son los del catálogo (`ml/docs/catalogo_eventos.md`, §7 de v3.3), no `kakeibo_marcado` ni
`emocion_marcada`, que no existen: `kakeibo_prompt_shown`, `kakeibo_classified`, `kakeibo_skipped`,
`spending_reflection_completed` y `spending_reflection_skipped`. **Ninguno lleva el valor elegido**
(necesidad, deseo, cómo se sintió). Las señales de la sección 4 salen de la base, no de los eventos.

---

## 11. Qué entrega la consulta del perfil de una persona

Ley 1581 de 2012, art. 8 a: la persona puede conocer los datos que se tienen sobre ella. La consulta
la escribe David en B15-2. Desde `ml` entrega:

- `etapa`, `dias_historial` y `n_gastos`;
- las señales de la sección 4 con su valor de hoy (incluida la cobertura de Kakeibo y, si dio el
  permiso, la de emoción);
- las lecciones que se le mostraron y con qué señal («¿Por qué veo esto?»).

El perfil interno (estable, por organizar o prioritario) nunca se muestra en la app ni sale por la
API (B04-1 §5.4). Pero si la persona pide formalmente sus datos por la Ley 1581, **sí se le entrega**,
explicado en palabras sencillas (por ejemplo, «por organizar: Rinde le muestra primero lecciones para
ordenar sus gastos»). Esta entrega queda pendiente de confirmación legal.

---

## 12. Decisiones de este documento

- Ventana en el día local de `usuarios.timezone`, como el servidor de tarjetas.
- `dias_historial` desde el primer gasto **anotado**, no desde la `fecha` del gasto.
- L01, L02 y L05 desde la etapa semilla; L05 con «Debo» sin saldar, debajo de L01 y L02.
- Con un pago en riesgo salen las lecciones de deuda y L08.
- Para L02 cuentan las deudas registradas, no las declaradas en la bienvenida.
- L25 sale con la bienvenida respondida u omitida.
- S14 no se recalcula en SQL: lo escribe el servidor.
- `dias_hasta_ingreso` sale de los días de pago del perfil, no de `fuentes_ingreso`.
- El perfil interno no se muestra en la app, pero se entrega explicado si la persona lo pide por la Ley 1581 (pendiente de confirmación legal).
- S10 de la beta con cuentas a cuotas y tarjetas (decisión de David, 26-dic-2026); S15 de la beta solo por lo declarado.

---

## 13. Catálogo de señales, parte 1: las 7 prioritarias

Tarjeta **B19-1** · Sprint S4 · Dueño: Julián · Revisa: Felipe

Una ficha por cada señal marcada «P» en el catálogo v3.3 (§2): S01, S02, S04, S10, S12, S14 y S15. Sirve para
programarlas sin adivinar. **La ventana, el mínimo, la columna y el archivo salen de la sección 4.** Si una
ficha y la sección 4 no coinciden, manda la sección 4.

**Cómo leer las fichas**

- **Vacía** es `NULL`: no se sabe. Cero y `false` quieren decir que se midió y dio eso. S10 y S12 nunca quedan
  vacías, porque para ellas «no tiene deudas» es una respuesta.
- **30 días** son hoy y los 29 anteriores, por `fecha` y en el día local de la persona.
- **Confianza** es una guía de B19-1 para leer los falsos positivos. No es una columna ni cambia qué sale.
  *Alta:* lo dijo o lo registró la persona. *Media:* es una cuenta exacta, pero falla si falta un dato.
  *Baja:* deduce un hábito a partir de un patrón.
- **Los casos** usan las personas de `ml/simulador/esperado.json` (semilla 42). Las cifras son inventadas.
- **«Pendiente»** es algo que hoy no tiene tarjeta o decisión. Están reunidos en la sección 13.9.

| Señal | Confianza | Lección o acción | La programa | Estado |
|---|---|---|---|---|
| S01 gasto hormiga | Baja | L11 | B15-7 (S5) y B15-7c (S8b) | Lista, con la vista de P1 |
| S02 cobro recurrente | Baja | L22 | B15-8 (S5) y B15-8c (S8b) | Falta decidir P3 |
| S04 exceso de presupuesto | Media | Revisar el presupuesto | Ya existe en el servidor | Lista, con una diferencia en el borde (P7) |
| S10 pago parcial | Media | L01 | B15-2a (S4) | Lista |
| S12 varias deudas | Alta | L02, L23 y L24 | B15-2a (S4) | Lista |
| S14 déficit | Media | L08 y L02 | El servidor, antes de la noche (B15-2a, S4) | Lista |
| S15 ingreso variable | Alta | L09 | B15-2a (S4) | Lista por lo declarado |

### 13.1 S01 · Gasto hormiga

| Campo | Definición |
|---|---|
| Fuente | `ml.v_hormiga` (`hormiga_n_30d`, `hormiga_acumulado_30d`), que crea B15-2a. Trae el total por persona, ya con el umbral, el mínimo y las exclusiones de esta ficha. No dice cuáles gastos son «Necesidad» (P1) |
| Fórmula | Gastos propios con `monto` menor o igual al umbral: cuántos son (`hormiga_n_30d`) y cuánto suman (`hormiga_acumulado_30d`). El umbral es una hipótesis: hoy el servidor usa $ 20.000 (`SMALL_EXPENSE_MAX`). El umbral personal del catálogo (p25) lo deciden B15-7 y Felipe |
| Comparación | El acumulado frente al dinero libre y al presupuesto lo agrega B15-7c. Sin un valor válido para dividir, queda solo el acumulado |
| Ventana | 30 días |
| Mínimo | 10 gastos propios en la ventana. Con menos, las dos columnas quedan vacías |
| Exclusiones | Los marcados «Necesidad» (P1), los del sistema (abonos, aportes a metas y ajustes de tarjeta) y los borrados. Las compras del atajo **sí** cuentan. Si la moneda de la persona no es COP, queda vacía, porque el umbral está en pesos |
| Confianza | Baja |
| Falsos positivos | Pasajes y almuerzos que la persona no marcó como «Necesidad». Sin Kakeibo no se sabe: no se da por hecho que sea gusto ni necesidad |
| Lección | L11, desde la etapa 2 y con `hormiga_n_30d` mayor o igual al mínimo que fije B15-7 (el servidor avisa desde 5) |
| Caso simulado | Con umbral de $ 20.000: `sim-a1` da 43 compras y $ 386.200. `sim-c1` tiene 40 compras pequeñas y da 34, porque 6 son «Necesidad». `ml.v_hormiga` da lo mismo que contar los datos simulados a mano |
| Caso vacío | 9 gastos propios en 30 días: las dos columnas en `NULL` |
| La programa | B15-7 (S5), en `12_detectores.sql`. La prueban B15-9 (S7) y B11-11b en la app |

La tarjeta B15-7 habla del mes calendario y de `n_hormiga_mes`: manda la sección 4 (30 días y `hormiga_n_30d`).
Para comparar con el servidor, `smallExpenses` recibe la lista de gastos: basta con pasarle los mismos 30 días.

### 13.2 S02 · Cobro recurrente

| Campo | Definición |
|---|---|
| Fuente | `ml.v_gastos` (`monto`, `fecha`, `gasto_del_sistema`) y `ml.v_comercios` (`grupo`, `es_compromiso`), que crea B15-2a. Se unen por `id` (P2) |
| Fórmula | `recurrentes_n`: cuántos cobros del mismo comercio se repiten en 2 meses seguidos con un monto a ±10 %. Contra qué monto se mide el 10 % lo fija B15-8 |
| Ventana | 2 meses |
| Mínimo | 2 ciclos. Con menos de 2 meses de historia queda vacía. Con historia y sin cobros repetidos da 0 |
| Exclusiones | Lo que ya está en `compromisos`, los gastos del sistema (así los abonos a personas no parecen suscripciones) y los borrados. Obligaciones, duplicados y transferencias los separa B15-8c |
| Confianza | Baja |
| Falsos positivos | Servicios necesarios y **compras de todos los días** (P3): el bus o el almuerzo también se repiten a un precio parecido. Una misma descripción tampoco asegura que sea el mismo comercio |
| Lección | L22, desde la etapa 2 y con `recurrentes_n` ≥ 1. Pide confirmar si lo usa. Nunca cancela nada ni sugiere cancelar una obligación |
| Caso | $ 30.000 en «Plataforma de música» en noviembre y otra vez en diciembre, sin compromiso: da 1. Si ya es un compromiso con ese nombre: da 0. Dos abonos iguales a una deuda: da 0 |
| Caso vacío | Primer gasto hace 20 días: `NULL` |
| La programa | B15-8 (S5), en `12_detectores.sql`. La prueban B15-9 (S7) y B11-11b en la app. El simulador todavía no trae un cobro repetido a propósito |

Para saber si ya es un compromiso se usa la regla de hoy de `isPaymentOf`: el nombre y la descripción,
normalizados, son **iguales**. Ya viene aplicada en `es_compromiso`. La tarjeta B15-8 describe la anterior
(«aparece dentro»).

### 13.3 S04 · Exceso de presupuesto

| Campo | Definición |
|---|---|
| Fuente | `presupuestos` (`categoria_id`, `mes`, `monto_limite`) y los gastos vivos de esa categoría y ese mes en `transacciones` |
| Dónde existe | `buildBudgetStatus` en `backend/src/services/budgets.service.js`. Sale en `GET /api/v1/budgets` y en el aviso «Te pasaste», que se manda una sola vez por presupuesto y nivel (tabla `alertas`) |
| Fórmula | Gastado ÷ presupuesto. El catálogo pide «mayor que 1». El servidor redondea el porcentaje a dos decimales y marca `exceeded_100` desde 100 y `warning_80` desde 80. Por eso no son iguales: ver «El borde del 100 %» |
| Ventana | El mes calendario del presupuesto, no 30 días |
| Mínimo | 1 presupuesto en ese mes. Sin presupuesto no hay señal: no es 0 % |
| Exclusiones | Ingresos y borrados. Los gastos del sistema **sí** suman, porque el presupuesto mide todo lo que salió de la categoría |
| Confianza | Media |
| Falsos positivos | Presupuesto mal puesto o gasto en la categoría equivocada |
| Acción | Revisar el presupuesto (el aviso abre `/app/presupuestos`). No tiene lección en la beta |
| Caso | Presupuesto de $ 1.000.000: con $ 799.949 no avisa; con $ 799.950, `warning_80`; con $ 999.949, `warning_80`; con $ 999.950, $ 1.000.000 y $ 1.000.001, `exceeded_100` |
| Caso vacío | Categoría sin presupuesto: sin alerta (`null`) |
| La programa | Ya existe en el servidor. No tiene columna en `ml.senales` ni tarjeta que la cree, y la beta no la necesita: ninguna lección la usa |

**El borde del 100 %.** Por el redondeo, el aviso «Te pasaste» sale desde el 99,995 % real, antes de llegar al
presupuesto, y también al gastar justo el presupuesto. Según el catálogo, ninguno de los dos es exceso. Con el 80 %
pasa lo mismo desde el 79,995 %. Aquí solo se documenta: no cambia el servidor ni sus umbrales (P7).

El aviso se calcula al anotar o editar con conexión, por WhatsApp, al confirmar un pago o al ajustar una tarjeta.
Lo que entra por la sincronización sin conexión y los abonos a deudas suman en el presupuesto, pero no avisan en
ese momento.

### 13.4 S10 · Pago parcial

| Campo | Definición |
|---|---|
| Fuente | Cuentas a cuotas: `ml.v_reglas.pago_parcial`. Tarjetas: `ml.comportamiento.pago_parcial_tarjeta` (B15-4) |
| Fórmula | `ml.senales.pago_parcial` = `pago_parcial OR COALESCE(pago_parcial_tarjeta, false)` |
| Ventana | La última cuota vencida o el extracto de tarjeta vigente |
| Mínimo | Ninguno. Nunca queda vacía: sin cuotas vencidas ni extracto vigente da `false` |
| Exclusiones | Deudas saldadas, «Me deben», y pagos de tarjeta o tarjetas borrados. No abonar nada es atraso, no pago parcial. La cuota que vence hoy todavía no cuenta |
| Confianza | Media |
| Falsos positivos | Pago acordado con el acreedor, o un abono que la persona hizo y no anotó |
| Lección | L01, desde la etapa 0. El servidor la revisa otra vez antes de entregarla (`lecciones.md` §4.2, V6) |
| Caso simulado | `sim-c1` y `sim-c2` dan `true`. `sim-b2`, que debe una cuota y no ha abonado, da `false` |
| Caso límite | Tarjeta con extracto vigente de $ 300.000 y $ 120.000 abonados: `true`. Sin abonos: `false` |
| La programa | B15-2a (S4), en `13_senales.sql`. Ya la prueban `test_senales.py` (cuotas) y `test_comportamiento.py` (tarjetas) |

### 13.5 S12 · Varias deudas

| Campo | Definición |
|---|---|
| Fuente | `ml.v_reglas.n_deudas_activas`, que lee `cuentas_personales`, `tarjetas`, `transacciones` y `pagos_tarjeta` |
| Fórmula | Cuentas «Debo» sin saldar más tarjetas vivas que deben algo. Hay señal con 2 o más |
| Ventana | Hoy |
| Mínimo | Ninguno. Nunca queda vacía: 0 es un valor |
| Exclusiones | Deudas saldadas, tarjetas borradas o pagadas del todo, «Me deben» y las deudas que solo se mencionaron en la bienvenida |
| Confianza | Alta |
| Falsos positivos | Quien usa la tarjeta y la paga completa cada mes: entre la compra y el pago cuenta como deuda |
| Lección | L02 desde la etapa 0. L23 desde la etapa 1. L24 desde la etapa 1 y solo con tasas |
| Caso simulado | `sim-c2` y `sim-e2` dan 3 (dos cuentas y una tarjeta). `sim-c1` da 1: no hay señal. `sim-a1` da 0 |
| La programa | B15-2a (S4), en `13_senales.sql`. Ya la prueba `test_senales.py` |

La sección 4 dice que las tasas no existen todavía. Desde B20-17 las cuentas ya pueden guardarlas
(`cuentas_personales.tasa_valor` y `tasa_tipo`); las tarjetas no. Cuándo sale L24 lo fija B19-4.

### 13.6 S14 · Déficit

| Campo | Definición |
|---|---|
| Fuente | `getFree` en `backend/src/services/free-number.service.js`, el mismo cálculo de `GET /api/v1/liquidity/free`. No se repite en SQL |
| Fórmula | `ml.senales.deficit` = `true` si `free` es menor que 0, y `false` si es 0 o más |
| Ventana | Hasta el próximo día de pago. Sin fecha fija, hasta el fin de mes (o el del mes siguiente, si faltan menos de 14 días) |
| Mínimo | Que el servidor pueda calcular el libre. Con `missing_data` (falta el saldo, cómo le pagan o el día de pago) o con un error, queda vacía |
| Exclusiones | Metas personales. «Apartar primero» (B17-2) no crea déficit: solo aparta hasta donde alcanza |
| Confianza | Media |
| Falsos positivos | Un ingreso o un saldo sin anotar |
| Lección | L08 y L02. Es una de las tres condiciones de «pago en riesgo» (`lecciones.md` §5) |
| Caso simulado | `sim-a1` da `true` |
| Caso vacío | `sim-a2` y `sim-e1`, que no dijeron cómo les pagan: `NULL` |
| La programa | B15-2a (S4): `backend/scripts/ml-deficit.js`, antes de `run.py` (secciones 4 y 8). `13_senales.sql` solo la vacía si es vieja |

**Un valor viejo no cuenta como el de hoy.** Si esa noche el servidor da `missing_data` o falla, la columna debe
quedar en `NULL`, no con lo de ayer.

**El campo `deficit` de `esperado.json` no sirve para probar S14:** dice si gastó más de lo que le entró en 90
días. Por ejemplo, `sim-e1` tiene `deficit: true` y S14 debe quedar vacía.

### 13.7 S15 · Ingreso variable

| Campo | Definición |
|---|---|
| Fuente | `ml.v_reglas.ingreso_variable`, que lee `fuentes_ingreso` (`tipo`, `frecuencia`, `activo`) y `perfiles_financieros.tipo_ingreso` |
| Fórmula | `true` si una fuente activa es de `comisiones`, `proyectos` o `diario`, o llega de forma `irregular`, o si dijo que no tiene fecha (`sin_fecha`) |
| Ventana | Lo que tiene declarado hoy. Los 3 meses de la sección 4 son para el cálculo por montos (P5) |
| Mínimo | Una fuente activa o `tipo_ingreso`. Sin ninguno, queda vacía |
| Exclusiones | Fuentes inactivas. Las transferencias propias solo importan para el cálculo por montos |
| Confianza | Alta |
| Falsos positivos | Alguien que cobra por proyectos, pero siempre lo mismo. Dos montos distintos no bastan para decir que varía |
| Lección | L09, desde la etapa 0 |
| Caso simulado | `sim-a1`, `sim-c2` y `sim-d2` dan `true`. `sim-b1` da `false` |
| Caso vacío | `sim-a2` y `sim-e1`, que no dijeron cómo les pagan: `NULL` |
| La programa | B15-2a (S4), en `13_senales.sql`. Ya la prueba `test_senales.py` |

### 13.8 Pruebas comunes

Cada tarjeta que programa una señal prueba, además de los casos de su ficha:

1. **Pocos datos:** queda en `NULL`, nunca en 0 ni en `false`. S10 y S12 son la excepción de la sección 4.
2. **Exclusiones en S01 y S02:** cinco abonos de $ 10.000, un aporte a una meta, un ajuste de tarjeta y un gasto
   borrado no cambian el resultado. Una compra del atajo sí.
3. **Transferencias:** `transacciones.tipo` solo tiene ingreso y gasto, así que hoy no se pueden reconocer ni
   excluir. Las trata B15-8c.
4. **Zona horaria:** el corte de la ventana usa el día local, con una persona a cada lado de la medianoche UTC.
5. **Repetir la noche** no duplica filas ni cambia los valores.

**«No es así» en la beta.** Se propone contar, por lección, las ofertas con `no_es_asi` ÷ las ofertas
(`eventos-lecciones.md` §3). **Mide cuántas personas rechazan la recomendación, no los falsos positivos de la
señal.** Alguien puede rechazar una señal cierta, y quien no responde no la está confirmando.

- Se reporta solo en totales y con el número de ofertas al lado. Sin ofertas es «sin dato», no 0 %.
- Los eventos no guardan la señal. Solo se separa por señal si se puede saber cuál originó esa oferta en su
  momento (`ml.leccion_sugerida.senal`, `lecciones.md` §4.1). No se deduce del ID: L02 sale por S12 o por S14.
- S04 no tiene lección, así que no se mide así.

**Falsos positivos de verdad.** Se miden contra casos con respuesta conocida: los simulados y los que prueba cada
tarjeta. Qué se hace con personas reales es P6.

### 13.9 Pendientes de decidir

**P1 y P2 ya están decididas:** David las aprobó el 30-dic-2026 como se proponen aquí, y B15-2a crea las dos vistas.
Sus alternativas quedan debajo de la tabla, como registro. P3 a P7 son propuestas, no decisiones. Esta sección no
cambia B18-2: lo que sea una excepción a ese contrato necesita que Felipe y David la aprueben.

| # | Qué falta | Por qué importa | Propuesta | Decide | Antes de |
|---|---|---|---|---|---|
| P1 | S01 excluye «Necesidad», pero B18-2 deja el valor de Kakeibo fuera de `ml.v_gastos` y dice que ninguna señal de la beta lo necesita | B15-7 no puede cumplir su criterio. Sin la exclusión, `sim-c1` pasa de 34 a 40 | Un filtro solo para S01 que entregue el total por persona, no gasto por gasto: `ml.v_hormiga` | **Aprobada** (David, 30-dic) | B15-2a (S4) |
| P2 | La vista no trae nada para reconocer el mismo comercio | S02 no se puede calcular | Agrupar dentro de la vista, por persona, sin sacar el texto ni una huella: `ml.v_comercios` | **Aprobada** (David, 30-dic) | B15-2a (S4) |
| P3 | La regla de S02 no separa un cobro recurrente de una compra frecuente | Tal como está, marca de 9 a 11 candidatos en 8 de las 10 personas simuladas (corrida del 29-dic): bus, almuerzo, tinto. El simulador usa solo 11 descripciones, así que no es una tasa de error real | Evaluar en B15-8 la **regularidad**: si los cobros llegan cada cierto tiempo parecido. Si no es claro, no marcar. La regla de la sección 4 sigue igual mientras tanto | Felipe | B15-8 (S5) |
| P4 | B18-2 ya dice que B15-2a fija el paso nocturno que escribe `deficit`. La ficha de B15-2a todavía no lo menciona | Si se pasa por alto, S14 queda vacía, y de ella dependen L02, L08 y L19 | Incluir el paso en B15-2a, antes de `15_seleccion.sql`, y probar que un fallo deja `NULL` | **Resuelta** en B15-2a: paso 0, antes de `run.py` | B15-2a (S4) |
| P5 | El cálculo de S15 por montos (coeficiente mayor que 0,3 en 3 meses con 3 ingresos) no está en la tarjeta de B15-6 | La sección 4 se lo asigna y la sección 12 deja la beta solo con lo declarado | Dejarlo fuera de la beta. Mientras se decide, vale lo declarado | Felipe | B15-6 (S4) |
| P6 | El catálogo manda contar los falsos positivos en B18-10a, pero esa tarjeta mide otra cosa: si la gente anota menos | Nadie los mediría | Sumar el rechazo de 13.8 a las métricas de la beta, con ese nombre, y decidir si se hace una revisión voluntaria de casos | Felipe con César | La beta (5-mar) |
| P7 | S04 no avisa en el mismo punto que pide el catálogo | El aviso puede decir «Te pasaste» sin haberse pasado | Decidir si S04 usa la alerta del servidor tal como está o la regla del catálogo | Felipe y David | Antes de usar S04 en una lección |

**Alternativas de P1**

| Opción | Qué deja ver | Comentario |
|---|---|---|
| **Total por persona (aprobada).** La vista filtra adentro y entrega solo cuántos gastos y cuánto suman | Lo mismo que S01 ya guarda en `ml.senales` | No muestra el grupo de ningún gasto. El umbral queda dentro de la vista. Quien lea también `ml.v_gastos` a veces lo podría deducir restando: por eso solo la lee el trabajo nocturno |
| Una vista aparte con los gastos que entran en S01 | Comparada con `ml.v_gastos`, deja saber cuáles son «Necesidad» | Protege menos de lo que parece |
| Una columna `es_necesidad` en `ml.v_gastos` | Si cada gasto es «Necesidad» | Es un dato sensible por gasto y una excepción clara al contrato |
| Dejar S01 sin esa exclusión | Nada nuevo | Se aparta del catálogo y cuenta necesidades como gasto hormiga |

Con cualquiera, un gasto sin Kakeibo se trata como «no se sabe», y el dato no se usa para entrenar ni se muestra al
equipo.

**Alternativas de P2**

| Opción | Qué deja ver | Comentario |
|---|---|---|
| **Número de grupo por persona (aprobada).** La vista normaliza la descripción adentro y entrega un número que solo sirve para esa persona | Qué gastos de una persona se parecen entre sí | No sale el texto y no se puede cruzar entre personas. Sigue siendo un dato personal |
| Huella con clave (HMAC), distinta por persona | Lo mismo, y se mantiene de un día a otro | Hay que guardar la clave fuera del alcance de quien lee `ml` |
| Huella simple (`md5` de la descripción) | El texto, para quien pruebe palabras comunes, y qué personas compran en el mismo sitio | **No es anonimizar.** No se recomienda |
| Un identificador de comercio | El comercio | Hoy no existe en `transacciones`. Solo las compras del atajo traen el nombre (`pagos_por_confirmar.comercio`) |

Ninguna resuelve los alias: el mismo comercio con dos nombres queda en dos grupos.

**Casos para decidir P3.** Cobro mensual, quincenal y semanal; precio que cambia; cobro duplicado o devuelto; cobro
que llega tarde; dos cobros legítimos el mismo mes; bus o almuerzo frecuentes; y el mismo comercio con otro nombre.
Exigir exactamente un cobro al mes deja por fuera varios de ellos.

### 13.10 Las otras 13 señales

Parte 2: B19-1b (S8d). S03 gasto acelerado, S05 concentración poscobro, S06 patrón semanal, S07 compras poco
satisfactorias declaradas, S08 imprevistos, S09 gastos futuros sin reserva, S11 dependencia del crédito, S13
intereses y comisiones, S16 ingreso extraordinario, S17 inflación del estilo de vida, S18 metas sin aportes, S19
diferencia entre estimación y registro, y S20 gasto de alto valor personal.

S18 ya tiene ventana, mínimo y columna en la sección 4, porque la usa L19. Su ficha también va en la parte 2.
