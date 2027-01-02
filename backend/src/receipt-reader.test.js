import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReceipt, readReceipt, receiptDirection } from './services/receipt-reader.service.js';

const TODAY = '2026-11-02';
const read = (data) => parseReceipt(JSON.stringify(data), TODAY);

test('parseReceipt valida cada dato y deja en null lo que no sirve', () => {
  assert.deepEqual(read({ clase: 'recibo', monto: '$ 45.000,00', fecha: '2026-11-01', comercio: ' D1  Centro ', de: 'null' }), {
    kind: 'recibo',
    amount: 45000,
    foreign: false,
    date: '2026-11-01',
    phrase: null,
    bank: null,
    merchant: 'D1 Centro',
    from: null,
    to: null,
    reference: null,
  });
  // `45.000` sin comillas llega como 45: mejor no saber que anotar mal.
  for (const monto of [45.0, null, '', 'gratis', '0', '-', '99999999999999']) assert.equal(read({ monto }).amount, null, String(monto));
  for (const fecha of ['2026-11-03', '2025-10-01', '2026-02-30', '01/11/2026', null]) assert.equal(read({ fecha }).date, null, String(fecha));
  assert.equal(read({ monto: 'USD 12.50' }).foreign, true);
});

test('parseReceipt aguanta una respuesta que no es la esperada', () => {
  for (const answer of ['', 'no sé', '{"clase": ', '[]', 'null']) {
    const receipt = parseReceipt(answer, TODAY);
    assert.deepEqual([receipt.kind, receipt.amount], ['otro', null], answer);
  }
  assert.equal(parseReceipt('```json\n{"clase":"recibo","monto":"1.000"}\n```', TODAY).amount, 1000);
});

test('receiptDirection: papel es gasto; en un comprobante manda lo que dice la pantalla', () => {
  assert.equal(receiptDirection(read({ clase: 'recibo' }), { forwarded: true }), 'gasto');
  const voucher = (frase, context) => receiptDirection(read({ clase: 'comprobante', frase }), context);
  for (const frase of ['Envío realizado', 'Enviaste', '¡Transferencia exitosa!', 'Pago exitoso', 'Pagaste', 'Compra aprobada', 'Pasaste plata']) {
    assert.equal(voucher(frase), 'gasto', frase);
  }
  for (const frase of ['Recibiste', 'Te enviaron plata', 'Recibiste un pago', 'Te llegó dinero', 'Transferencia recibida']) {
    assert.equal(voucher(frase), 'ingreso', frase);
  }
  for (const frase of [null, 'Comprobante No. 123', 'Detalle del movimiento', 'Envío recibido', 'Pago recibido']) {
    assert.equal(voucher(frase), null, String(frase));
  }
  assert.equal(voucher('Enviaste', { forwarded: true }), 'ingreso');
  assert.equal(voucher('Recibiste', { forwarded: true }), null);
});

test('receiptDirection: un nombre que contradice deja la duda; uno que confirma, no cambia nada', () => {
  const sent = read({ clase: 'comprobante', frase: 'Enviaste', de: 'ANA MARIA RUIZ', para: 'José Gil' });
  assert.equal(receiptDirection(sent, { userName: 'Ana Ruiz' }), 'gasto');
  assert.equal(receiptDirection(sent, { userName: 'Jose Gil' }), null);
  assert.equal(receiptDirection(sent, { userName: 'José' }), 'gasto');
  assert.equal(receiptDirection(sent, { userName: 'Ana Ruiz', forwarded: true }), null);
});

test('readReceipt manda la foto en base64 y nada de la persona', async () => {
  let request;
  const receipt = await readReceipt(Buffer.from('foto'), 'image/png', TODAY, async (input) => {
    request = input;
    return '{"clase":"recibo","monto":"12.000"}';
  });
  assert.equal(receipt.amount, 12000);
  assert.deepEqual(request.image, { mimeType: 'image/png', data: Buffer.from('foto').toString('base64') });
});
