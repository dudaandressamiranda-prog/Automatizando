// Rode com: npm test (dentro de catalogo-produtos/app)
import test from 'node:test';
import assert from 'node:assert/strict';
import { lerEtiquetaAvulsa } from '../src/lib/etiquetaAvulsa.ts';
import { gerarZpl, FORMATOS } from '../src/lib/zpl.ts';

test('produto digitado na hora vira item da fila', () => {
  const r = lerEtiquetaAvulsa('  Coleira   Azul  P ', '789 1234-567895', 3);
  assert.deepEqual(r, { ok: true, item: { nome: 'Coleira Azul P', barcode: '7891234567895', copias: 3 } });
});

test('nome e código são obrigatórios, e o código só aceita 6 a 14 números', () => {
  assert.equal(lerEtiquetaAvulsa('', '7891234567895', 1).ok, false);
  assert.equal(lerEtiquetaAvulsa('Coleira', '', 1).ok, false);
  for (const ruim of ['12345', 'ABC123456', '123456789012345', '78912x4567895']) {
    const r = lerEtiquetaAvulsa('Coleira', ruim, 1);
    assert.equal(r.ok, false, ruim);
  }
});

test('cópias: pelo menos 1, no máximo 999, sempre inteiro', () => {
  const copias = (n: number) => (lerEtiquetaAvulsa('X', '7891234567895', n) as { item: { copias: number } }).item.copias;
  assert.equal(copias(0), 1);
  assert.equal(copias(-4), 1);
  assert.equal(copias(Number.NaN), 1);
  assert.equal(copias(2.6), 3);
  assert.equal(copias(5000), 999);
});

test('código com dígito errado também imprime, em Code 128', () => {
  const r = lerEtiquetaAvulsa('Gerador externo', '7890001112220', 1);
  assert.equal(r.ok, true);
  const zpl = gerarZpl([(r as { item: never }).item], { formato: FORMATOS[0]! });
  assert.match(zpl, /\^BCN/);
  assert.doesNotMatch(zpl, /\^BEN/);
});
