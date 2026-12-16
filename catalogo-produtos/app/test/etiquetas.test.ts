// Rode com: npm test (dentro de catalogo-produtos/app)
import test from 'node:test';
import assert from 'node:assert/strict';
import { linguagemPeloNome } from '../src/lib/browserprint.ts';
import { gerarEpl, gerarEplTeste } from '../src/lib/epl.ts';
import {
  FORMATOS, gerarZpl, gerarZplTeste, larguraFitaMm, medidasParte, mmParaPontos, quebrarLinhas,
} from '../src/lib/zpl.ts';

const roupa = FORMATOS.find((f) => f.id === '43x75x2-roupa')!;
const itens = [
  { nome: 'Camiseta Pet Listrada Azul e Branca Tamanho G', barcode: '7891234567895', copias: 1 },
  { nome: 'Bandana', barcode: '7890001112220', copias: 1 }, // dígito errado: sai em Code 128
];

test('nome quebra em até 2 linhas, sem cortar palavra, e o resto vira "..."', () => {
  assert.deepEqual(quebrarLinhas('Bandana', 22, 2), ['Bandana']);
  assert.deepEqual(quebrarLinhas('Camiseta Pet Listrada Azul', 22, 2), ['Camiseta Pet Listrada', 'Azul']);
  const longa = quebrarLinhas('Camiseta Pet Listrada Azul e Branca Tamanho G', 22, 2);
  assert.equal(longa.length, 2);
  assert.ok(longa[1]!.endsWith('...'));
  assert.ok(longa.every((l) => l.length <= 22));
  assert.deepEqual(quebrarLinhas('Supercalifragilisticexpialidocious', 10, 2), ['Supercalif']);
});

test('rolo de roupa cabe na cabeça da ZD220 (104 mm)', () => {
  assert.ok(larguraFitaMm(roupa) <= 104);
});

test('ZPL de roupa: nome e código em cada uma das 3 partes, longe dos picotes', () => {
  const zpl = gerarZpl(itens, { formato: roupa, ribbon: true });
  assert.match(zpl, /\^MTT/); // com ribbon
  const { partePt, folga } = medidasParte(roupa);
  // 2 etiquetas × 3 partes
  assert.equal((zpl.match(/\^FB/g) ?? []).length, 6);
  assert.equal((zpl.match(/\^BEN/g) ?? []).length, 3);
  assert.equal((zpl.match(/\^BCN/g) ?? []).length, 3);
  assert.match(zpl, /\^FDCamiseta Pet\\&[^^\\]+\.\.\.\^FS/); // 2 linhas; o resto vira ...
  // cada campo começa dentro de uma parte, a pelo menos 1,5 mm do picote de cima
  for (const m of zpl.matchAll(/\^FO\d+,(\d+)/g)) {
    const y = Number(m[1]);
    assert.ok(y % partePt >= folga - 1, `campo em y=${y} encostado no picote`);
  }
  // as barras terminam antes do picote de baixo (com a legenda numérica)
  const alturaBarras = Number(/\^BEN,(\d+)/.exec(zpl)![1]);
  const ys = [...zpl.matchAll(/\^FO\d+,(\d+)\^BY/g)].map((m) => Number(m[1]));
  for (const y of ys) assert.ok((y % partePt) + alturaBarras + mmParaPontos(3) <= partePt - folga + 1);
});

test('EPL de roupa: mesmo desenho', () => {
  const epl = gerarEpl(itens, { formato: roupa });
  assert.equal((epl.match(/^B\d+,\d+,0,E30,/gm) ?? []).length, 3);
  assert.equal((epl.match(/^B\d+,\d+,0,1,/gm) ?? []).length, 3);
  assert.match(epl, /^A\d+,\d+,0,3,1,1,N,"Bandana"$/m);
});

test('etiquetas pequenas continuam como antes', () => {
  const pequena = FORMATOS.find((f) => f.id === '33x21x3')!;
  const zpl = gerarZpl([itens[0]!], { formato: pequena });
  assert.doesNotMatch(zpl, /\^FB/);
  assert.equal((zpl.match(/\^BEN/g) ?? []).length, 1);
});

test('etiqueta de teste marca onde o app acha que ficam os picotes', () => {
  assert.equal((gerarZplTeste({ formato: roupa }).match(/\^GB\d+,2,2/g) ?? []).length, 4);
  assert.equal((gerarEplTeste({ formato: roupa }).match(/^LO/gm) ?? []).length, 4);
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
