import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { createApp } from './app.js';
import { createVerifiedSession } from './verified-session.helper.js';
import { pool } from './config/db.js';

// Estas pruebas usan la base de datos real: necesitan el esquema de `db/init/`.
// Si la tabla `transacciones` no existe se omiten con un aviso en vez de fallar.
const { rows } = await pool.query("SELECT to_regclass('public.transacciones') AS tabla");
const options = {
  skip: rows[0].tabla ? false : 'Esquema no aplicado: ejecuta db/init/*.sql sobre la base de datos',
};

const PASSWORD = 'clave-segura-1';
const TEST_DOMAIN = '@reports-test.fintrack.test';
const EXPORT_OCT = '/reports/export?format=csv&from=2026-10-01&to=2026-10-31';

// Borra los usuarios de prueba; sus movimientos caen por ON DELETE CASCADE.
after(async () => {
  if (!options.skip) {
    await pool.query('DELETE FROM usuarios WHERE email LIKE $1', [`%${TEST_DOMAIN}`]);
  }
  await pool.end();
});

/**
 * @typedef {(path: string, init?: { method?: string, body?: unknown, token?: string }) =>
 *   Promise<{ status: number, headers: Headers, text: string, buffer: Buffer, body: object|null }>} ApiClient
 */

/**
 * Levanta la app en un puerto libre y ejecuta `fn` con un cliente de la API.
 * A diferencia de otras pruebas, devuelve también los encabezados y el contenido crudo (es un archivo):
 * `buffer` con los bytes (Excel) y `text` decodificado en UTF-8 (CSV).
 * @param {(api: ApiClient) => Promise<void>} fn
 * @returns {Promise<void>}
 */
async function withApi(fn) {
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = async (path, { method = 'GET', body, token } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const buffer = Buffer.from(await res.arrayBuffer());
    const text = buffer.toString('utf8');
    const isJson = res.headers.get('content-type')?.includes('application/json');
    return { status: res.status, headers: res.headers, text, buffer, body: isJson && text ? JSON.parse(text) : null };
  };
  try {
    await fn(api);
  } finally {
    server.close();
  }
}

/**
 * Crea un usuario nuevo y devuelve su access token.
 * @returns {Promise<string>}
 */
async function newUser() {
  const body = await createVerifiedSession({
    email: `u-${randomUUID()}${TEST_DOMAIN}`,
    password: PASSWORD,
  });
  return body.accessToken;
}

/**
 * Registra un movimiento con categoría elegida (sin pasar por la IA).
 * @param {ApiClient} api
 * @param {string} token
 * @param {object} data Cuerpo de POST /transactions.
 * @returns {Promise<string>} Id del movimiento.
 */
async function addTransaction(api, token, data) {
  const res = await api('/transactions', { method: 'POST', token, body: data });
  assert.equal(res.status, 201, `no se pudo crear el movimiento: ${res.text}`);
  return res.body.transaction.id;
}

test('exporta los movimientos del periodo como CSV descargable, en orden cronológico', options, async () => {
  await withApi(async (api) => {
    const token = await newUser();
    await addTransaction(api, token, { type: 'gasto', amount: 18000, description: 'Almuerzo; con postre', category: 'alimentacion', date: '2026-10-17' });
    await addTransaction(api, token, { type: 'ingreso', amount: 350000.5, description: 'Pago monitoría', category: 'salario', date: '2026-10-02' });
    await addTransaction(api, token, { type: 'gasto', amount: 5000, description: 'Fuera del rango', category: 'transporte', date: '2026-11-01' });

    const res = await api(EXPORT_OCT, { token });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/csv; charset=utf-8');
    assert.equal(res.headers.get('content-disposition'), 'attachment; filename="rinde_2026-10.csv"');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(res.text.replace(/^\uFEFF/, '').split('\r\n'), [
      'Fecha;Tipo;Categoría;Descripción;Monto;Origen',
      '2026-10-02;Ingreso;Salario;Pago monitoría;350000,50;Manual',
      '2026-10-17;Gasto;Alimentación;"Almuerzo; con postre";18000;Manual',
      '',
    ]);
  });
});

test('exporta el reporte en Excel con resumen y movimientos', options, async () => {
  await withApi(async (api) => {
    const token = await newUser();
    await addTransaction(api, token, { type: 'ingreso', amount: 350000, description: 'Pago', category: 'salario', date: '2026-10-02' });
    await addTransaction(api, token, { type: 'gasto', amount: 18000, description: 'Almuerzo', category: 'alimentacion', date: '2026-10-17' });

    const res = await api('/reports/export?format=xlsx&from=2026-10-01&to=2026-10-31', { token });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.equal(res.headers.get('content-disposition'), 'attachment; filename="rinde_2026-10.xlsx"');

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(res.buffer);
    assert.deepEqual(workbook.worksheets.map((w) => w.name), ['Resumen', 'Movimientos', 'Categorías', 'Evolución']);
    const summary = workbook.getWorksheet('Resumen');
    assert.equal(summary.getCell('B5').value.result, 350000);
    assert.equal(summary.getCell('E5').value.result, 18000);
    assert.equal(workbook.getWorksheet('Movimientos').rowCount, 6, 'encabezado, 2 movimientos y 3 totales (ingresos, gastos y ahorro)');
  });
});

test('la vista previa trae las mismas cifras que los archivos, solo del usuario', options, async () => {
  await withApi(async (api) => {
    const token = await newUser();
    const other = await newUser();
    await addTransaction(api, token, { type: 'ingreso', amount: 350000, description: 'Pago', category: 'salario', date: '2026-10-02' });
    await addTransaction(api, token, { type: 'gasto', amount: 18000, description: 'Almuerzo; con postre', category: 'alimentacion', date: '2026-10-17' });
    await addTransaction(api, other, { type: 'gasto', amount: 999, description: 'De otro', category: 'otros', date: '2026-10-07' });

    const res = await api('/reports/preview?from=2026-10-01&to=2026-10-31', { token });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const { totals, expenseByCategory, series, insights, csv } = res.body;
    assert.deepEqual([totals.income, totals.expense, totals.balance, totals.count], [350000, 18000, 332000, 2]);
    assert.deepEqual(expenseByCategory.map((c) => [c.name, c.amount]), [['Alimentación', 18000]]);
    assert.equal(series.points.reduce((sum, p) => sum + p.expense, 0), 18000);
    assert.ok(insights.length >= 2);
    assert.deepEqual(csv.columns, ['Fecha', 'Tipo', 'Categoría', 'Descripción', 'Monto', 'Origen']);
    assert.deepEqual(csv.rows[1], ['2026-10-17', 'Gasto', 'Alimentación', 'Almuerzo; con postre', 18000, 'Manual']);

    // El trozo de CSV es, letra por letra, el comienzo del archivo que se descarga.
    const file = await api(EXPORT_OCT, { token });
    assert.ok(file.text.replace(/^\uFEFF/, '').startsWith(csv.text));
  });
});

test('la vista previa responde 422 sin movimientos o con fechas inválidas, y 401 sin token', options, async () => {
  await withApi(async (api) => {
    const token = await newUser();
    const empty = await api('/reports/preview?from=2026-10-01&to=2026-10-31', { token });
    assert.equal(empty.status, 422);
    assert.equal(empty.body.error.code, 'NO_DATA');
    const bad = await api('/reports/preview?from=2026-10-31&to=2026-10-01', { token });
    assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
    assert.equal((await api('/reports/preview?from=2026-10-01&to=2026-10-31')).status, 401);
  });
});

test('el PDF sin detalle es más corto que el completo', options, async () => {
  await withApi(async (api) => {
    const token = await newUser();
    for (let day = 1; day <= 28; day += 1) {
      await addTransaction(api, token, { type: 'gasto', amount: 1000 * day, description: `Gasto ${day}`, category: 'otros', date: `2026-10-${String(day).padStart(2, '0')}` });
    }
    const url = '/reports/export?format=pdf&from=2026-10-01&to=2026-10-31';
    const full = await api(url, { token });
    const summary = await api(`${url}&detail=false`, { token });
    assert.equal(summary.status, 200);
    assert.ok(summary.buffer.length < full.buffer.length);
  });
});

test('el Excel también responde 422 NO_DATA sin movimientos', options, async () => {
  await withApi(async (api) => {
    const token = await newUser();
    const res = await api('/reports/export?format=xlsx&from=2026-10-01&to=2026-10-31', { token });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'NO_DATA');
  });
});

test('no incluye movimientos eliminados ni de otros usuarios', options, async () => {
  await withApi(async (api) => {
    const token = await newUser();
    const other = await newUser();
    await addTransaction(api, token, { type: 'gasto', amount: 1000, description: 'Mío', category: 'otros', date: '2026-10-05' });
    const removed = await addTransaction(api, token, { type: 'gasto', amount: 2000, description: 'Borrado', category: 'otros', date: '2026-10-06' });
    await api(`/transactions/${removed}`, { method: 'DELETE', token });
    await addTransaction(api, other, { type: 'gasto', amount: 3000, description: 'De otro', category: 'otros', date: '2026-10-07' });

    const { text } = await api(EXPORT_OCT, { token });
    assert.match(text, /Mío/);
    assert.doesNotMatch(text, /Borrado/);
    assert.doesNotMatch(text, /De otro/);
  });
});

test('responde 422 NO_DATA si no hay movimientos en el periodo (REQ-033)', options, async () => {
  await withApi(async (api) => {
    const token = await newUser();
    const res = await api(EXPORT_OCT, { token });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'NO_DATA');
  });
});

test('exporta el reporte en PDF', options, async () => {
  await withApi(async (api) => {
    const token = await newUser();
    await addTransaction(api, token, { type: 'gasto', amount: 1000, description: 'Algo', category: 'otros', date: '2026-10-05' });

    const pdf = await api('/reports/export?format=pdf&from=2026-10-01&to=2026-10-31', { token });
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.equal(pdf.headers.get('content-disposition'), 'attachment; filename="rinde_2026-10.pdf"');
    assert.equal(pdf.buffer.subarray(0, 5).toString(), '%PDF-');
  });
});

test('responde 422 si los parámetros no son válidos', options, async () => {
  await withApi(async (api) => {
    const token = await newUser();
    const bad = await api('/reports/export?format=csv&from=2026-10-31&to=2026-10-01', { token });
    assert.equal(bad.status, 422);
    assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
  });
});

test('exige un access token (401)', options, async () => {
  await withApi(async (api) => {
    assert.equal((await api(EXPORT_OCT)).status, 401);
  });
});

test('F-03 diciembre: vista previa, CSV, Excel y PDF separan el consumo (80.000) del ahorro (1.000.000) como el resumen del mes', options, async () => {
  await withApi(async (api) => {
    const token = await newUser();
    const saving = [['2026-12-03', 50000], ['2026-12-05', 600000], ['2026-12-10', 50000], ['2026-12-12', 300000]];
    for (const [date, amount] of saving) {
      await addTransaction(api, token, { type: 'gasto', amount, description: 'Aporte a meta', category: 'ahorro_inversion', date });
    }
    await addTransaction(api, token, { type: 'gasto', amount: 80000, description: 'Almuerzo', category: 'alimentacion', date: '2026-12-15' });
    const period = 'from=2026-12-01&to=2026-12-31';

    const preview = await api(`/reports/preview?${period}`, { token });
    const { totals, expenseByCategory } = preview.body;
    assert.deepEqual(
      [totals.count, totals.expense, totals.saving, totals.balance],
      [5, 80000, 1000000, -1080000],
    );
    assert.deepEqual(expenseByCategory.map((c) => [c.name, c.amount]), [['Alimentación', 80000]]);

    // Las mismas cifras que el resumen del mes de Movimientos/Inicio.
    const month = (await api('/transactions/summary?period=month&date=2026-12-15', { token })).body;
    assert.equal(month.expense.total, totals.expense);
    assert.equal(month.savings.total, totals.saving);

    // CSV: la lista de movimientos no cambia; sumando por categoría salen las mismas cifras.
    const csv = await api(`/reports/export?format=csv&${period}`, { token });
    const lines = csv.text.replace(/^\uFEFF/, '').trim().split('\r\n').slice(1).map((l) => l.split(';'));
    assert.equal(lines.length, 5);
    const sum = (keep) => lines.filter(keep).reduce((s, c) => s + Number(c[4]), 0);
    assert.equal(sum((c) => c[2] === 'Ahorro/Inversión'), 1000000);
    assert.equal(sum((c) => c[2] !== 'Ahorro/Inversión'), 80000);

    const xlsx = await api(`/reports/export?format=xlsx&${period}`, { token });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.buffer);
    const value = (cell) => cell.value?.result ?? cell.value;
    assert.equal(value(wb.getWorksheet('Resumen').getCell('E5')), 80000);
    assert.equal(value(wb.getWorksheet('Resumen').getCell('H5')), -1080000);
    assert.equal(value(wb.getWorksheet('Evolución').getCell('B9')), 1000000);

    const pdf = await api(`/reports/export?format=pdf&${period}`, { token });
    assert.equal(pdf.buffer.subarray(0, 5).toString(), '%PDF-');
  });
});
