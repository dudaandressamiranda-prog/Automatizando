/**
 * Gera ZPL — a linguagem que as impressoras Zebra entendem — para etiquetas
 * de código de barras.
 *
 * O código de barras é desenhado pela própria impressora (comando ^BE), não
 * enviado como imagem: sai muito mais nítido e legível ao leitor, que é o
 * que importa numa etiqueta de gôndola.
 *
 * Rolo de várias colunas (3 etiquetas lado a lado, por exemplo) é impresso
 * uma FILEIRA por vez: o ^PW cobre a largura toda da fita e cada etiqueta
 * entra numa posição horizontal. Mandar uma etiqueta por vez desperdiçaria
 * as outras duas colunas da fileira.
 */
// extensão .ts explícita: os testes rodam direto no Node, que não a adivinha
import { code128Modulos, code128Zpl } from './code128.ts';
import { simbologia, type Simbologia } from './codigoBarras.ts';

/**
 * Modelos de etiqueta em uso na loja, em milímetros.
 *
 * Medir o rolo antes de escolher não é preciosismo: quando o tamanho
 * declarado é menor que o real, cada etiqueta impressa fica um pouco atrás
 * da física, o erro se acumula e em poucas linhas o conteúdo passa a cair
 * em cima do picote. O sintoma parece falta de calibração, mas nenhuma
 * calibração conserta — o que está errado é a medida.
 */
export interface FormatoEtiqueta {
  id: string;
  label: string;
  larguraMm: number;
  alturaMm: number;
  /** Etiquetas lado a lado na fita. */
  colunas: number;
  /** Espaço entre uma coluna e a seguinte. */
  gapMm: number;
  /**
   * Altura das barras já testada e impressa com sucesso nesta etiqueta —
   * quando presente, vale no lugar da fração calculada automaticamente
   * (veja `blocoEtiqueta`). Só faz sentido guardar aqui um valor que já
   * saiu alinhado e dentro dos limites físicos da etiqueta.
   */
  alturaCodigoMm?: number;
  /**
   * Etiqueta de roupa (tag de pendurar): distância, em mm contados do topo,
   * de cada picote. Entre o topo e o 1º picote fica o CORPO (com o furo),
   * que leva nome e código; cada trecho seguinte é uma TIRA destacável, que
   * leva só o código. Nada é impresso em cima de um picote.
   */
  picotes?: number[];
  /** Altura, no topo do corpo, reservada para o furo de pendurar (mm). */
  furoMm?: number;
}

export const FORMATOS: FormatoEtiqueta[] = [
  {
    id: '33x21x3',
    label: '33 × 21 mm — 3 colunas (ZD230 e ZD220)',
    larguraMm: 33,
    alturaMm: 21,
    colunas: 3,
    gapMm: 3,
    alturaCodigoMm: 15,
  },
  {
    id: '43x75x2-roupa',
    label: '43 × 75 mm — 2 colunas, roupa (corpo + 3 tiras)',
    larguraMm: 43,
    alturaMm: 75,
    colunas: 2,
    gapMm: 3,
    // medidas tiradas do rolo com régua; ajustáveis na tela de Etiquetas
    picotes: [36, 48.5, 61],
    furoMm: 8,
  },
  { id: '33x22x3', label: '33 × 22 mm — 3 colunas', larguraMm: 33, alturaMm: 22, colunas: 3, gapMm: 3 },
  { id: '30x15x3', label: '30 × 15 mm — 3 colunas', larguraMm: 30, alturaMm: 15, colunas: 3, gapMm: 2 },
  { id: '30x15', label: '30 × 15 mm — 1 coluna', larguraMm: 30, alturaMm: 15, colunas: 1, gapMm: 0 },
  { id: '33x22', label: '33 × 22 mm', larguraMm: 33, alturaMm: 22, colunas: 1, gapMm: 0 },
  { id: '40x25', label: '40 × 25 mm', larguraMm: 40, alturaMm: 25, colunas: 1, gapMm: 0 },
  { id: '50x30', label: '50 × 30 mm', larguraMm: 50, alturaMm: 30, colunas: 1, gapMm: 0 },
  { id: '60x40', label: '60 × 40 mm', larguraMm: 60, alturaMm: 40, colunas: 1, gapMm: 0 },
];

/** A TLP 2844 e a maioria das Zebra de mesa são 203 dpi = 8 pontos por mm. */
export const DPI_PADRAO = 203;
export const mmParaPontos = (mm: number, dpi = DPI_PADRAO) => Math.round((mm * dpi) / 25.4);

/** Largura total da fita ocupada por uma fileira de etiquetas. */
export function larguraFitaMm(f: FormatoEtiqueta): number {
  return f.colunas * f.larguraMm + (f.colunas - 1) * f.gapMm;
}

export interface ItemEtiqueta {
  nome: string;
  barcode: string;
  copias: number;
  /** Preço digitado à mão (o catálogo não guarda preço); só a etiqueta de roupa usa. */
  preco?: string;
}

/**
 * Fila passada de uma tela para outra (a entrada de nota manda os produtos
 * recém-cadastrados para as etiquetas). Vai pelo armazenamento local porque
 * a navegação é por hash e não carrega estado entre telas.
 */
export const FILA_ETIQUETAS = 'catalogo.etiquetas.fila';

export function enviarParaEtiquetas(itens: ItemEtiqueta[]): void {
  localStorage.setItem(FILA_ETIQUETAS, JSON.stringify(itens));
}

export interface OpcoesZpl {
  formato: FormatoEtiqueta;
  dpi?: number;
  /** Escurecimento (~10 a 30). Etiqueta clara demais o leitor não pega. */
  darkness?: number;
  mostrarNome?: boolean;
  /**
   * Com ribbon (transferência térmica) ou sem (térmica direta).
   *
   * Errar aqui gasta um rolo sem imprimir nada: a impressora configurada
   * para térmica direta não aquece o ribbon, e a etiqueta sai em branco.
   * Como vai no comando, o ajuste acompanha o trabalho e não depende de
   * ninguém ter configurado a impressora antes.
   */
  ribbon?: boolean;
  /**
   * Sobe (negativo) ou desce (positivo) tudo o que é impresso, em mm. Serve
   * para quando a impressora começa a imprimir um pouco antes ou depois do
   * topo da etiqueta — cada impressora e cada rolo têm a sua folga.
   */
  ajusteVerticalMm?: number;
}

/**
 * Cabeçalho comum: tamanho, escurecimento e tipo de mídia.
 *
 * ^MT diz se tem ribbon; ^MNY manda usar o sensor de vão, que é o certo
 * para etiqueta picotada em rolo. Sem esses dois, vale o que estiver
 * guardado na impressora — e aí a mesma etiqueta sai diferente em cada
 * máquina, que é exatamente o tipo de surpresa difícil de diagnosticar.
 */
function cabecalho(o: OpcoesZpl, fitaPt: number, alturaPt: number): string[] {
  // ^LT aceita de -120 a 120 pontos (uns ±15 mm)
  const lt = Math.max(-120, Math.min(120, mmParaPontos(o.ajusteVerticalMm ?? 0, o.dpi ?? DPI_PADRAO)));
  return [
    '^XA',
    `^PW${fitaPt}`,
    `^LL${alturaPt}`,
    '^LH0,0',
    ...(lt ? [`^LT${lt}`] : []),
    `^MD${o.darkness ?? 15}`,
    `^MT${o.ribbon ?? true ? 'T' : 'D'}`,
    '^MNY', // sensor de vão entre etiquetas
    '^CI28', // UTF-8
  ];
}

/** Tira acento e caractere que a fonte padrão da Zebra não imprime. */
function limpaTexto(txt: string): string {
  return txt
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/[\^~]/g, '-') // ^ e ~ são caracteres de comando do ZPL
    .trim();
}

/**
 * Largura do módulo, em pontos.
 *
 * O EAN-13 gasta 113 módulos com as zonas de silêncio (95 do código + 11 à
 * esquerda + 7 à direita). Em 30 mm a 203 dpi só cabe módulo de 2 pontos —
 * 3 pontos passariam de 42 mm e o código sairia cortado, que é o erro
 * clássico de etiqueta pequena.
 */
export function moduloParaLargura(larguraMm: number, dpi = DPI_PADRAO, modulos = 113): number {
  const disponivel = mmParaPontos(larguraMm - 1, dpi); // 0,5 mm de folga de cada lado
  const modulo = Math.floor(disponivel / modulos);
  return Math.max(1, Math.min(4, modulo));
}

/**
 * Módulos que o código ocupa e quantos usar para escolher a espessura.
 *
 * No Code 128 a zona de silêncio do padrão (10 módulos de cada lado) não
 * cabe numa etiqueta de 33 mm sem afinar a barra para 1 ponto — fina
 * demais para leitor comum. Reservamos só 2 módulos de cada lado: o resto
 * da margem vem da borda branca da etiqueta.
 */
export function medidaCodigo(barcode: string): { simb: Simbologia; modulosCodigo: number; modulosComMargem: number } {
  if (simbologia(barcode) === 'code128') {
    const modulosCodigo = code128Modulos(barcode).length;
    return { simb: 'code128', modulosCodigo, modulosComMargem: modulosCodigo + 4 };
  }
  return { simb: 'ean13', modulosCodigo: 95, modulosComMargem: 113 };
}

/**
 * Quebra o nome em até `maxLinhas` linhas de `maxChars` letras, sem cortar
 * palavra no meio quando dá; o que não couber vira "...". A impressora não
 * faz isso sozinha direito: no ZPL o texto que sobra é impresso por cima da
 * última linha, e no EPL nem existe quebra.
 */
export function quebrarLinhas(texto: string, maxChars: number, maxLinhas: number): string[] {
  const palavras = texto.split(/\s+/).filter(Boolean);
  const linhas: string[] = [];
  let atual = '';
  for (const p of palavras) {
    const tentativa = atual ? `${atual} ${p}` : p;
    if (tentativa.length <= maxChars) {
      atual = tentativa;
      continue;
    }
    if (atual) linhas.push(atual);
    atual = p.length > maxChars ? p.slice(0, maxChars) : p;
  }
  if (atual) linhas.push(atual);
  if (linhas.length <= maxLinhas) return linhas;
  const visiveis = linhas.slice(0, maxLinhas);
  const ultima = visiveis[maxLinhas - 1]!;
  visiveis[maxLinhas - 1] = (ultima.length > maxChars - 3 ? ultima.slice(0, maxChars - 3) : ultima) + '...';
  return visiveis;
}

/** Cortes da etiqueta de roupa, em mm do topo: 0, os picotes (em ordem) e a altura. */
export function cortesMm(f: FormatoEtiqueta): number[] {
  const picotes = (f.picotes ?? [])
    .filter((mm) => Number.isFinite(mm) && mm > 0 && mm < f.alturaMm)
    .sort((a, b) => a - b);
  return [0, ...picotes, f.alturaMm];
}

/** Altura de cada linha do nome e da legenda numérica, em mm. */
export const LINHA_NOME_MM = 3;
export const LEGENDA_MM = 3;
export const FURO_PADRAO_MM = 8;

/** O que cada pedaço da etiqueta de roupa leva, de cima para baixo. */
export interface ConteudoSecao {
  nome: boolean;
  codigo: boolean;
  preco: boolean;
}
const CONTEUDO_ROUPA: ConteudoSecao[] = [
  { nome: true, codigo: true, preco: false }, // corpo (com o furo): nome e código
  { nome: false, codigo: true, preco: false }, // 1ª tira: só o código
  { nome: true, codigo: false, preco: false }, // 2ª tira: só o nome
  { nome: false, codigo: false, preco: true }, // última tira: o preço
];
export const conteudoSecao = (i: number): ConteudoSecao =>
  CONTEUDO_ROUPA[i] ?? { nome: false, codigo: true, preco: false };

/** "12,9", "12.90", "R$ 1.299,90" → "R$ 12,90"; texto que não é valor → null. */
export function formatarPreco(txt: string | undefined): string | null {
  if (!txt) return null;
  let t = txt.replace(/R\$/gi, '').replace(/\s/g, '');
  if (!/^[\d.,]+$/.test(t)) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0 || n >= 100000) return null;
  const [int, dec] = n.toFixed(2).split('.');
  return `R$ ${int!.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec}`;
}

export interface SecaoRoupa extends ConteudoSecao {
  /** O corpo (primeira seção) tem o furo. */
  corpo: boolean;
  /** Começo e fim da seção, em pontos, contados do topo da etiqueta. */
  y0: number;
  y1: number;
  yNome: number;
  linhasNome: number;
  yCodigo: number;
  alturaBarras: number;
  yPreco: number;
  alturaPreco: number;
}

/**
 * Onde fica cada coisa na etiqueta de roupa. No corpo, o nome começa abaixo
 * do furo e o código ocupa o que sobra; nas tiras, o conteúdo (código, nome ou
 * preço — ver CONTEUDO_ROUPA) ocupa a tira toda, com uma folga junto de cada
 * picote. Barras e legenda numérica terminam antes do picote de baixo — é isso
 * que o teste confere.
 */
export function layoutRoupa(f: FormatoEtiqueta, dpi = DPI_PADRAO): SecaoRoupa[] {
  const cortes = cortesMm(f).map((mm) => mmParaPontos(mm, dpi));
  const folga = mmParaPontos(1.2, dpi);
  const legenda = mmParaPontos(LEGENDA_MM, dpi);
  const linha = mmParaPontos(LINHA_NOME_MM, dpi);
  const passo = linha + 2;
  const secoes: SecaoRoupa[] = [];
  for (let i = 0; i < cortes.length - 1; i++) {
    const y0 = cortes[i]!;
    const y1 = cortes[i + 1]!;
    const h = y1 - y0;
    const corpo = i === 0;
    const c = conteudoSecao(i);
    let linhasNome = 0;
    let yNome = 0;
    if (c.nome) {
      if (corpo) {
        linhasNome = 3;
        yNome = y0 + mmParaPontos(f.furoMm ?? FURO_PADRAO_MM, dpi);
      } else {
        // tira: 2 linhas se couberem, centradas na altura da tira
        linhasNome = h - 2 * folga >= 2 * passo ? 2 : 1;
        yNome = y0 + Math.max(folga, Math.round((h - linhasNome * passo) / 2));
      }
    }
    let yCodigo = 0;
    let alturaBarras = 0;
    if (c.codigo) {
      yCodigo = corpo ? yNome + linhasNome * passo + mmParaPontos(1, dpi) : y0 + folga;
      alturaBarras = Math.max(16, y1 - folga - legenda - yCodigo);
    }
    const alturaPreco = c.preco ? Math.min(h - 2 * folga, mmParaPontos(8, dpi)) : 0;
    const yPreco = c.preco ? y0 + Math.round((h - alturaPreco) / 2) : 0;
    secoes.push({ ...c, corpo, y0, y1, yNome, linhasNome, yCodigo, alturaBarras, yPreco, alturaPreco });
  }
  return secoes;
}

/** Etiqueta de roupa: corpo (nome + código), tira só com código, tira só com nome e tira com o preço. */
function blocoRoupa(item: ItemEtiqueta, o: OpcoesZpl, dpi: number, xPt: number): string[] {
  const f = o.formato;
  const larguraPt = mmParaPontos(f.larguraMm, dpi);
  const folgaX = mmParaPontos(1.5, dpi);
  const linha = mmParaPontos(LINHA_NOME_MM, dpi);
  const { simb, modulosCodigo, modulosComMargem } = medidaCodigo(item.barcode);
  const modulo = moduloParaLargura(f.larguraMm, dpi, modulosComMargem);
  const xCodigo = xPt + Math.max(0, Math.round((larguraPt - modulosCodigo * modulo) / 2));
  // fonte 0 um pouco estreitada; a conta usa a letra maiúscula mais larga
  // (nome do Tiny costuma vir todo em maiúsculas) para nunca passar da linha
  const larguraLetra = Math.round(linha * 0.85);
  const charsLinha = Math.floor((larguraPt - 2 * folgaX) / (larguraLetra * 0.8));
  const nomeLimpo = limpaTexto(item.nome);
  const preco = formatarPreco(item.preco);
  const util = larguraPt - 2 * folgaX;

  const linhas: string[] = [];
  for (const s of layoutRoupa(f, dpi)) {
    if (s.nome) {
      const nome = quebrarLinhas(nomeLimpo, charsLinha, s.linhasNome);
      if (nome.length) {
        linhas.push(
          `^FO${xPt + folgaX},${s.yNome}^A0N,${linha},${larguraLetra}^FB${util},${s.linhasNome},2,C^FD${nome.join('\\&')}^FS`,
        );
      }
    }
    if (s.codigo) {
      linhas.push(
        `^FO${xCodigo},${s.yCodigo}^BY${modulo}`,
        ...(simb === 'code128'
          ? [`^BCN,${s.alturaBarras},Y,N,N`, `^FD${code128Zpl(item.barcode)}^FS`]
          : [`^BEN,${s.alturaBarras},Y,N`, `^FD${item.barcode.slice(0, 12)}^FS`]),
      );
    }
    if (s.preco && preco) {
      // dígitos têm ~0,8 da largura da letra maiúscula mais larga; nunca passa da etiqueta
      const larguraP = Math.min(Math.round(s.alturaPreco * 0.85), Math.floor(util / (preco.length * 0.8)));
      linhas.push(`^FO${xPt + folgaX},${s.yPreco}^A0N,${s.alturaPreco},${larguraP}^FB${util},1,0,C^FD${preco}^FS`);
    }
  }
  return linhas;
}

/** Uma etiqueta desenhada numa posição horizontal da fileira. */
function blocoEtiqueta(item: ItemEtiqueta, o: OpcoesZpl, dpi: number, xPt: number): string[] {
  if (o.formato.picotes) return blocoRoupa(item, o, dpi, xPt);
  const larguraPt = mmParaPontos(o.formato.larguraMm, dpi);
  const alturaPt = mmParaPontos(o.formato.alturaMm, dpi);
  const margem = Math.max(2, Math.round(dpi / 25.4)); // ~1 mm

  const { simb, modulosCodigo, modulosComMargem } = medidaCodigo(item.barcode);
  const modulo = moduloParaLargura(o.formato.larguraMm, dpi, modulosComMargem);
  const mostrarNome = o.mostrarNome ?? false;
  const alturaNome = mostrarNome ? Math.round(alturaPt * 0.16) : 0;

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

  const linhas: string[] = [];
  if (mostrarNome) {
    const nome = limpaTexto(item.nome).slice(0, 28);
    linhas.push(
      `^FO${xPt},${margem}^A0N,${alturaNome},${alturaNome}^FB${larguraPt},1,0,C^FD${nome}^FS`,
    );
  }
  // Centralização na mão, e não com ^FB: aquele comando é de bloco de
  // TEXTO. Aplicado a código de barras ele não centraliza — desloca o
  // campo, e o código sai numa etiqueta ao lado, por cima do nome.
  const larguraCodigo = modulosCodigo * modulo;
  const xCodigo = xPt + Math.max(0, Math.round((larguraPt - larguraCodigo) / 2));
  linhas.push(
    `^FO${xCodigo},${margem + alturaNome}^BY${modulo}`,
    // EAN-13 recebe 12 dígitos e a impressora calcula o 13º
    ...(simb === 'code128'
      ? [`^BCN,${alturaBarras},Y,N,N`, `^FD${code128Zpl(item.barcode)}^FS`]
      : [`^BEN,${alturaBarras},Y,N`, `^FD${item.barcode.slice(0, 12)}^FS`]),
  );
  return linhas;
}

/** Expande as cópias numa lista simples: cada etiqueta vira um elemento. */
export function expandir(itens: ItemEtiqueta[]): ItemEtiqueta[] {
  const todas: ItemEtiqueta[] = [];
  for (const i of itens) {
    if (!simbologia(i.barcode)) continue;
    for (let n = 0; n < Math.max(1, i.copias); n++) todas.push({ ...i, copias: 1 });
  }
  return todas;
}

/**
 * Uma fileira (^XA...^XZ) por elemento — é o que a impressão direta usa
 * para mandar aos poucos em vez de um payload só. Mandar uma etiquetagem
 * grande (uma fila de 60-70 etiquetas, por exemplo) inteira num só
 * `/write` já derrubou o Browser Print com erro 500: o programa não
 * gosta de payload enorme numa chamada. Fileira por fileira, cada uma é
 * pequena e a impressora vai processando conforme chega.
 */
export function gerarZplFileiras(itens: ItemEtiqueta[], o: OpcoesZpl): string[] {
  const dpi = o.dpi ?? DPI_PADRAO;
  const f = o.formato;
  const passoPt = mmParaPontos(f.larguraMm + f.gapMm, dpi);
  const fitaPt = mmParaPontos(larguraFitaMm(f), dpi);
  const alturaPt = mmParaPontos(f.alturaMm, dpi);

  const todas = expandir(itens);
  const fileiras: string[] = [];

  for (let i = 0; i < todas.length; i += f.colunas) {
    const daFileira = todas.slice(i, i + f.colunas);
    const linhas = cabecalho(o, fitaPt, alturaPt);
    daFileira.forEach((item, col) => linhas.push(...blocoEtiqueta(item, o, dpi, col * passoPt)));
    linhas.push('^XZ');
    fileiras.push(linhas.join('\n'));
  }

  return fileiras;
}

export function gerarZpl(itens: ItemEtiqueta[], o: OpcoesZpl): string {
  return gerarZplFileiras(itens, o).join('\n');
}

/**
 * Etiqueta de calibração: moldura de cada coluna e um código conhecido.
 * A moldura mostra na hora se a largura, o passo entre colunas ou o
 * alinhamento do rolo estão errados — bem mais fácil de diagnosticar do
 * que olhar uma etiqueta torta.
 */
export function gerarZplTeste(o: OpcoesZpl): string {
  const dpi = o.dpi ?? DPI_PADRAO;
  const f = o.formato;
  const passoPt = mmParaPontos(f.larguraMm + f.gapMm, dpi);
  const larguraPt = mmParaPontos(f.larguraMm, dpi);
  const fitaPt = mmParaPontos(larguraFitaMm(f), dpi);
  const alturaPt = mmParaPontos(f.alturaMm, dpi);
  const roupa = Boolean(f.picotes);

  const linhas = cabecalho(o, fitaPt, alturaPt);
  for (let col = 0; col < f.colunas; col++) {
    const x = col * passoPt;
    // Moldura recuada 2 pontos: encostada na borda ela cai exatamente no
    // picote e some, e aí não dá para saber se acertou o tamanho ou se
    // simplesmente não imprimiu.
    linhas.push(`^FO${x + 2},2^GB${larguraPt - 4},${alturaPt - 4},2^FS`);
    linhas.push(`^FO${x + 6},6^A0N,18,18^FD${f.larguraMm}x${f.alturaMm} c${col + 1}^FS`);
    if (roupa) {
      // uma linha onde o app acha que fica cada picote, e um círculo onde
      // acha que fica o furo — é só sobrepor ao rolo para ver se bate
      for (const mm of cortesMm(f).slice(1, -1)) {
        linhas.push(`^FO${x + 2},${mmParaPontos(mm, dpi)}^GB${larguraPt - 4},2,2^FS`);
      }
      const d = mmParaPontos(3, dpi);
      const cx = x + Math.round(larguraPt / 2) - Math.round(d / 2);
      linhas.push(`^FO${cx},${mmParaPontos(4.5, dpi) - Math.round(d / 2)}^GC${d},2,B^FS`);
    }
  }
  const meio = Math.floor(f.colunas / 2) * passoPt;
  if (roupa) {
    // o desenho de verdade, com um código de exemplo, na última coluna
    linhas.push(...blocoRoupa({ nome: 'TESTE DE ETIQUETA DE ROUPA', barcode: '7896006207740', copias: 1, preco: '19,90' }, o, dpi, (f.colunas - 1) * passoPt));
  } else {
    // um EAN-13 real no meio, para conferir a leitura
    const modulo = moduloParaLargura(f.larguraMm, dpi);
    const xCodigo = meio + Math.max(0, Math.round((larguraPt - 95 * modulo) / 2));
    linhas.push(
      `^FO${xCodigo},${Math.round(alturaPt * 0.35)}^BY${modulo}`,
      `^BEN,${Math.round(alturaPt * 0.4)},Y,N`,
      '^FD789600620774^FS',
    );
  }
  linhas.push('^XZ');
  return linhas.join('\n');
}

/** Calibração do sensor de mídia no ZPL, equivalente ao AutoSense do EPL. */
export function zplCalibrar(): string {
  return '~JC';
}
