/**
 * Gera EPL2 — a linguagem das Zebra da linha Eltron, como a TLP 2844.
 *
 * Nem toda Zebra fala ZPL. A TLP 2844 e as irmãs (LP 2844, TLP 2824) vêm
 * de fábrica com firmware EPL, e mandar ZPL para elas não dá erro
 * silencioso: o trabalho morre na fila do Windows com "Erro", que é
 * exatamente o sintoma difícil de diagnosticar. O Zebra Setup Utilities
 * denuncia a linguagem no título da janela — "[EPL]" ou "[ZPL]".
 *
 * Como no ZPL, o código de barras é desenhado pela impressora (comando B),
 * não mandado como imagem: sai nítido e o leitor pega de primeira.
 */
import type { FormatoEtiqueta, ItemEtiqueta } from './zpl.ts';
import {
  cortesMm, expandir, formatarPreco, larguraFitaMm, layoutRoupa, medidaCodigo, mmParaPontos, moduloParaLargura, quebrarLinhas,
} from './zpl.ts';

export interface OpcoesEpl {
  formato: FormatoEtiqueta;
  dpi?: number;
  /** Densidade de 0 a 15 no EPL (o ZPL usa 0 a 30). */
  densidade?: number;
  /** Velocidade: 1 a 4 na TLP 2844. Mais devagar = barra mais definida. */
  velocidade?: number;
  mostrarNome?: boolean;
  /** Vão vertical entre as fileiras de etiquetas, em mm. */
  gapVerticalMm?: number;
}

/** EPL não tem escape: aspas e barra invertida precisam ser neutralizadas. */
function limpaTexto(txt: string): string {
  return txt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/["\\]/g, "'")
    .trim();
}

/**
 * Comandos de uma etiqueta numa posição horizontal da fileira.
 *
 * B x,y,rot,tipo,estreita,larga,altura,legivel,"dados"
 *   E30 = EAN-13. Mandamos 12 dígitos e a impressora calcula o 13º.
 *   1   = Code 128 com troca automática de subconjunto (pares no C).
 * A x,y,rot,fonte,mult-h,mult-v,reverso,"texto"
 */
/**
 * Etiqueta de roupa: nome e código no corpo, só o código em cada tira —
 * mesmo desenho do ZPL (`layoutRoupa`). A fonte 3 do EPL tem 12 × 20 pontos
 * (14 de passo com o espaço), e o EPL não centraliza texto: a conta é feita
 * aqui.
 */
function blocoRoupa(item: ItemEtiqueta, o: OpcoesEpl, dpi: number, xPt: number): string[] {
  const f = o.formato;
  const larguraPt = mmParaPontos(f.larguraMm, dpi);
  const folgaX = mmParaPontos(1.5, dpi);
  const { simb, modulosCodigo, modulosComMargem } = medidaCodigo(item.barcode);
  const estreita = moduloParaLargura(f.larguraMm, dpi, modulosComMargem);
  const xCodigo = xPt + Math.max(0, Math.round((larguraPt - modulosCodigo * estreita) / 2));
  const passoLetra = 14;
  const alturaLinha = 22;
  const nomeLimpo = limpaTexto(item.nome);
  const charsLinha = Math.floor((larguraPt - 2 * folgaX) / passoLetra);
  const preco = formatarPreco(item.preco);
  const [tipo, dados] = simb === 'code128' ? ['1', item.barcode] : ['E30', item.barcode.slice(0, 12)];

  const linhas: string[] = [];
  for (const s of layoutRoupa(f, dpi)) {
    if (s.nome) {
      quebrarLinhas(nomeLimpo, charsLinha, s.linhasNome).forEach((l, k) => {
        const x = xPt + Math.max(folgaX, Math.round((larguraPt - l.length * passoLetra) / 2));
        linhas.push(`A${x},${s.yNome + k * alturaLinha},0,3,1,1,N,"${l}"`);
      });
    }
    if (s.codigo) {
      linhas.push(`B${xCodigo},${s.yCodigo},0,${tipo},${estreita},${estreita * 2},${s.alturaBarras},B,"${dados}"`);
    }
    if (s.preco && preco) {
      // fonte 4 (passo 16 × altura 24), dobrada quando cabe na largura
      const mult = preco.length * 32 <= larguraPt - 2 * folgaX && s.alturaPreco >= 48 ? 2 : 1;
      const larguraTexto = preco.length * 16 * mult;
      const x = xPt + Math.max(folgaX, Math.round((larguraPt - larguraTexto) / 2));
      const y = s.y0 + Math.round(((s.y1 - s.y0) - 24 * mult) / 2);
      linhas.push(`A${x},${y},0,4,${mult},${mult},N,"${preco}"`);
    }
  }
  return linhas;
}

function blocoEtiqueta(item: ItemEtiqueta, o: OpcoesEpl, dpi: number, xPt: number): string[] {
  if (o.formato.picotes) return blocoRoupa(item, o, dpi, xPt);
  const larguraPt = mmParaPontos(o.formato.larguraMm, dpi);
  const alturaPt = mmParaPontos(o.formato.alturaMm, dpi);
  const margem = Math.max(2, Math.round(dpi / 25.4));

  const { simb, modulosCodigo, modulosComMargem } = medidaCodigo(item.barcode);
  const estreita = moduloParaLargura(o.formato.larguraMm, dpi, modulosComMargem);
  const larga = estreita * 2;
  const mostrarNome = o.mostrarNome ?? false;
  const alturaNome = mostrarNome ? 20 : 0;

  /*
   * Altura das barras: uma FRAÇÃO do que sobra, não todo o resto.
   *
   * Usar todo o espaço restante deixava a etiqueta com 21,6 mm de conteúdo
   * numa etiqueta de 22 mm — matematicamente cabe, na prática não: a
   * legenda numérica ocupa mais do que a conta reservava, e sem margem
   * embaixo qualquer desvio de registro joga o código para fora do papel.
   * Com 70% as barras seguem altas o bastante para o leitor e sobra folga
   * visível nas duas pontas.
   */
  const util = alturaPt - alturaNome - margem * 2;
  const alturaBarras = o.formato.alturaCodigoMm
    ? mmParaPontos(o.formato.alturaCodigoMm, dpi)
    : Math.max(20, Math.round(util * 0.7));

  // centraliza na etiqueta o que o código ocupa
  const larguraCodigo = modulosCodigo * estreita;
  const xCodigo = xPt + Math.max(0, Math.round((larguraPt - larguraCodigo) / 2));

  const linhas: string[] = [];
  if (mostrarNome) {
    const nome = limpaTexto(item.nome).slice(0, 24);
    linhas.push(`A${xPt + margem},${margem},0,2,1,1,N,"${nome}"`);
  }
  const [tipo, dados] = simb === 'code128' ? ['1', item.barcode] : ['E30', item.barcode.slice(0, 12)];
  linhas.push(
    `B${xCodigo},${margem + alturaNome},0,${tipo},${estreita},${larga},${alturaBarras},B,"${dados}"`,
  );
  return linhas;
}

/** Cabeçalho comum: limpa o buffer e declara o tamanho da mídia. */
function cabecalho(o: OpcoesEpl, dpi: number): string[] {
  const f = o.formato;
  const fitaPt = mmParaPontos(larguraFitaMm(f), dpi);
  const alturaPt = mmParaPontos(f.alturaMm, dpi);
  const gapPt = mmParaPontos(o.gapVerticalMm ?? 3, dpi);
  return [
    'N', // limpa o buffer da imagem
    `q${fitaPt}`, // largura da fita, em pontos
    `Q${alturaPt},${gapPt}`, // altura da etiqueta e vão entre elas
    `S${o.velocidade ?? 2}`,
    `D${Math.min(15, Math.max(0, o.densidade ?? 10))}`,
    'JF', // liga o alimentador automático (back-feed)
  ];
}

/** Uma fileira por elemento — ver o comentário equivalente em zpl.ts. */
export function gerarEplFileiras(itens: ItemEtiqueta[], o: OpcoesEpl): string[] {
  const dpi = o.dpi ?? 203;
  const f = o.formato;
  const passoPt = mmParaPontos(f.larguraMm + f.gapMm, dpi);

  const todas = expandir(itens);
  const fileiras: string[] = [];

  for (let i = 0; i < todas.length; i += f.colunas) {
    const daFileira = todas.slice(i, i + f.colunas);
    const linhas = cabecalho(o, dpi);
    daFileira.forEach((item, col) => linhas.push(...blocoEtiqueta(item, o, dpi, col * passoPt)));
    linhas.push('P1'); // imprime uma fileira
    fileiras.push(linhas.join('\n'));
  }

  return fileiras;
}

export function gerarEpl(itens: ItemEtiqueta[], o: OpcoesEpl): string {
  return gerarEplFileiras(itens, o).join('\n');
}

/**
 * Etiqueta de calibração: moldura de cada coluna e um EAN conhecido. A
 * moldura mostra na hora se largura, passo entre colunas ou alinhamento do
 * rolo estão errados.
 *
 * X x1,y1,espessura,x2,y2 desenha o retângulo.
 */
export function gerarEplTeste(o: OpcoesEpl): string {
  const dpi = o.dpi ?? 203;
  const f = o.formato;
  const passoPt = mmParaPontos(f.larguraMm + f.gapMm, dpi);
  const larguraPt = mmParaPontos(f.larguraMm, dpi);
  const alturaPt = mmParaPontos(f.alturaMm, dpi);
  const estreita = moduloParaLargura(f.larguraMm, dpi);

  const linhas = cabecalho(o, dpi);
  for (let col = 0; col < f.colunas; col++) {
    const x = col * passoPt;
    linhas.push(`X${x},0,2,${x + larguraPt - 1},${alturaPt - 1}`);
    linhas.push(`A${x + 6},6,0,1,1,1,N,"${f.larguraMm}x${f.alturaMm} c${col + 1}"`);
    // etiqueta de roupa: uma linha onde o app acha que fica cada picote
    if (f.picotes) {
      for (const mm of cortesMm(f).slice(1, -1)) linhas.push(`LO${x + 2},${mmParaPontos(mm, dpi)},${larguraPt - 4},2`);
    }
  }
  if (f.picotes) {
    // o desenho de verdade, com um código de exemplo, na última coluna
    linhas.push(...blocoRoupa({ nome: 'TESTE DE ETIQUETA DE ROUPA', barcode: '7896006207740', copias: 1, preco: '19,90' }, o, dpi, (f.colunas - 1) * passoPt));
  } else {
    const meio = Math.floor(f.colunas / 2) * passoPt;
    const larguraCodigo = 95 * estreita;
    const xCodigo = meio + Math.max(0, Math.round((larguraPt - larguraCodigo) / 2));
    linhas.push(
      `B${xCodigo},${Math.round(alturaPt * 0.3)},0,E30,${estreita},${estreita * 2},${Math.round(alturaPt * 0.4)},B,"789600620774"`,
    );
  }
  linhas.push('P1');
  return linhas.join('\n');
}

/**
 * Manda a impressora medir sozinha o vão entre as etiquetas (AutoSense).
 *
 * Sem isso ela não sabe onde uma etiqueta termina e a outra começa, e a
 * impressão sai deslocada ou avançando etiqueta a mais. É o mesmo que o
 * truque de ligar segurando o botão de avanço, só que por comando.
 */
export function eplCalibrar(): string {
  return 'xa';
}
