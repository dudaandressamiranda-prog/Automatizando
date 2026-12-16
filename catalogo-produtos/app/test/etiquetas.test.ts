// Rode com: npm test (dentro de catalogo-produtos/app)
import test from 'node:test';
import assert from 'node:assert/strict';
import { linguagemPeloNome } from '../src/lib/browserprint.ts';
import { gerarEpl, gerarEplTeste } from '../src/lib/epl.ts';
import {
  FORMATOS, cortesMm, gerarZpl, gerarZplTeste, larguraFitaMm, layoutRoupa, mmParaPontos, quebrarLinhas,
} from '../src/lib/zpl.ts';

const roupa = FORMATOS.find((f) => f.id === '43x75x2-roupa')!;
const itens = [
  { nome: 'Camiseta Pet Listrada Azul e Branca Tamanho G', barcode: '7891234567895', copias: 1 },
  { nome: 'Bandana', barcode: '7890001112220', copias: 1 }, // dígito errado: sai em Code 128
];

test('nome quebra em até 3 linhas, sem cortar palavra, e o resto vira "..."', () => {
  assert.deepEqual(quebrarLinhas('Bandana', 22, 3), ['Bandana']);
  assert.deepEqual(quebrarLinhas('Camiseta Pet Listrada Azul', 22, 3), ['Camiseta Pet Listrada', 'Azul']);
  const longa = quebrarLinhas('Camiseta Pet Listrada Azul e Branca Tamanho G Extra Grande Premium Importada Edicao Limitada Colecao', 22, 3);
  assert.equal(longa.length, 3);
  assert.ok(longa[2]!.endsWith('...'));
  assert.ok(longa.every((l) => l.length <= 22));
  assert.deepEqual(quebrarLinhas('Supercalifragilisticexpialidocious', 10, 2), ['Supercalif']);
});

test('rolo de roupa cabe na cabeça da ZD220 (104 mm)', () => {
  assert.ok(larguraFitaMm(roupa) <= 104);
});

test('roupa: corpo grande no alto e 3 tiras, cortes nos picotes', () => {
  assert.deepEqual(cortesMm(roupa), [0, 36, 48.5, 61, 75]);
  assert.equal(layoutRoupa(roupa).length, 4);
});

test('ZPL de roupa: nome só no corpo, nada cruza picote, nada na zona do furo', () => {
  const zpl = gerarZpl(itens, { formato: roupa, ribbon: true });
  assert.match(zpl, /\^MTT/); // com ribbon
  const secoes = layoutRoupa(roupa);
  // 2 etiquetas: 1 nome e 4 códigos em cada uma
  assert.equal((zpl.match(/\^FB/g) ?? []).length, 2);
  assert.equal((zpl.match(/\^BEN/g) ?? []).length + (zpl.match(/\^BCN/g) ?? []).length, 8);
  assert.match(zpl, /\^FDCamiseta Pet\\&Listrada[^^]+\^FS/); // quebra o nome em linhas
  // o nome começa abaixo do furo
  const yNome = Number(/\^FO\d+,(\d+)\^A0N/.exec(zpl)![1]);
  assert.ok(yNome >= mmParaPontos(6), `nome em y=${yNome} bate no furo`); // furo: centro a 4,5 mm, ⌀3
  // cada código fica inteiro dentro da sua seção, com a legenda antes do picote
  const folga = mmParaPontos(1.2);
  const legenda = mmParaPontos(3);
  for (const s of secoes) {
    assert.ok(s.yCodigo >= s.y0 + folga - 1);
    assert.ok(s.yCodigo + s.alturaBarras + legenda <= s.y1 - folga + 1, 'código passa do picote');
  }
  // o nome (3 linhas) termina antes do código do corpo
  const corpo = secoes[0]!;
  assert.ok(corpo.yNome + corpo.linhasNome * mmParaPontos(3) <= corpo.yCodigo);
});

test('ZPL: ajuste vertical vira ^LT', () => {
  assert.doesNotMatch(gerarZpl(itens, { formato: roupa }), /\^LT/);
  assert.match(gerarZpl(itens, { formato: roupa, ajusteVerticalMm: -2 }), /\^LT-16/);
  assert.match(gerarZpl(itens, { formato: roupa, ajusteVerticalMm: 1 }), /\^LT8/);
});

test('ZPL: picotes e furo editados na tela mudam o desenho', () => {
  const outro = { ...roupa, picotes: [34, 47, 60], furoMm: 7 };
  assert.deepEqual(cortesMm(outro), [0, 34, 47, 60, 75]);
  assert.notEqual(gerarZpl(itens, { formato: outro }), gerarZpl(itens, { formato: roupa }));
});

test('EPL de roupa: mesmo desenho', () => {
  const epl = gerarEpl(itens, { formato: roupa });
  assert.equal((epl.match(/^B\d+,\d+,0,E30,/gm) ?? []).length, 4); // 1 EAN × 4 seções
  assert.equal((epl.match(/^B\d+,\d+,0,1,/gm) ?? []).length, 4); // Code 128 × 4 seções
  assert.match(epl, /^A\d+,\d+,0,3,1,1,N,"Bandana"$/m);
});

test('etiquetas pequenas continuam como antes', () => {
  const pequena = FORMATOS.find((f) => f.id === '33x21x3')!;
  const zpl = gerarZpl([itens[0]!], { formato: pequena });
  assert.doesNotMatch(zpl, /\^FB/);
  assert.equal((zpl.match(/\^BEN/g) ?? []).length, 1);
});

test('etiqueta de teste marca picotes e furo', () => {
  const zpl = gerarZplTeste({ formato: roupa });
  assert.equal((zpl.match(/\^GB\d+,2,2/g) ?? []).length, 6); // 3 picotes × 2 colunas
  assert.match(zpl, /\^GC/); // círculo do furo
  assert.equal((gerarEplTeste({ formato: roupa }).match(/^LO/gm) ?? []).length, 6);
});

test('linguagem pelo nome do driver da impressora', () => {
  assert.equal(linguagemPeloNome('ZDesigner ZD220-203dpi ZPL'), 'zpl');
  assert.equal(linguagemPeloNome('Zebra ZD220'), 'zpl');
  assert.equal(linguagemPeloNome('ZDesigner ZD230-203dpi ZPL'), 'zpl');
  assert.equal(linguagemPeloNome('ZDesigner TLP 2844'), 'epl');
  assert.equal(linguagemPeloNome('ZDesigner LP 2844 (EPL)'), 'epl');
  assert.equal(linguagemPeloNome('ZDesigner TLP 2844-Z'), 'zpl');
  assert.equal(linguagemPeloNome('Impressora qualquer'), null);
});
