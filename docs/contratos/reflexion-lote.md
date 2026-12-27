# Contrato · Gastos sin grupo en la reflexión semanal (B18-15)

| | |
|---|---|
| **Tarjeta** | [B18-15](https://app.clickup.com/t/1dfvykj2pt5) · David |
| **Lo usan** | B18-8 (pantalla para clasificar, César) y B18-18 (planificación de la semana, César) |
| **Aprueba** | David |
| **Estado** | Versión 1. Orden y contenido de la lista aprobados por David el 27-dic-2026 |

## 1. Qué entrega

`GET /api/v1/transactions/reflection` agrega `pendingKakeibo`: de 0 a 5 gastos de la semana que quedaron
sin grupo Kakeibo. Cada uno tiene la misma forma que un movimiento de `GET /transactions`.

| Regla | Detalle |
|---|---|
| **Semana** | La misma de la respuesta (`from` a `to`, lunes a domingo). Con `?date=` se puede pedir otra |
| **Orden** | Del más reciente al más viejo: `date` y, si empatan, `createdAt` |
| **Entran** | Los de WhatsApp, del atajo, de «Ya lo pagué» y sin conexión; también los que tienen emoción pero no grupo |
| **No entran** | Los borrados, los de ahorro (`ahorro_inversion`) y los que creó Rinde |

**Gastos que creó Rinde:** abono o saldo de una deuda, aporte a una vaca o meta y ajuste de tarjeta. Es la
misma regla de `gasto_del_sistema` en `ml/docs/senales.md`. Un aporte queda en ahorro si nadie le pone otra
categoría, y el ahorro nunca ha contado en la reflexión: ni en `expenses` ni en los grupos.

## 2. Qué cambia en los totales

- `withoutKakeibo` ya no cuenta los gastos que creó Rinde. Su `count` dice cuántos faltan por clasificar en
  total, aunque la lista traiga 5.
- `expenses` no cambia: sigue contando todos los gastos de la semana, también esos.
- Por eso los grupos más `withoutKakeibo` pueden sumar menos que `expenses.total`. **Los porcentajes de la
  barra se calculan sobre la suma de lo que muestra la barra**, no sobre `expenses.total`.

Si la persona le puso grupo a un abono desde su detalle, ese abono sí cuenta en su grupo.

## 3. Cómo se clasifica

`PUT /api/v1/transactions/{id}` con `{ "kakeibo": "necesidad" | "deseo" | "cultura" | "imprevisto" }`, la
ruta que ya existe. Al volver a pedir la reflexión, ese gasto sale de la lista y entra el siguiente.
