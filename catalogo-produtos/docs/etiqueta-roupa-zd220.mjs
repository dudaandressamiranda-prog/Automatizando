// Etiqueta de roupa 43 x 75 mm (2 colunas, 3 picotes) para Zebra ZD220 (ZPL, 203 dpi).
// Sem dependências. Uso:
//   gerarZplRoupa([{ nome: 'COLETE G LILITO PET', barcode: '7890000349864', preco: '69,90', copias: 2 }])
// devolve o texto ZPL para mandar à impressora (uma etiqueta por cópia, 2 lado a lado por fileira).

const DPI = 203;
const pt = (mm) => Math.round((mm * DPI) / 25.4);

// ---- configuração (tudo medido no rolo real) ----
export const CFG = {
  larguraMm: 43, alturaMm: 75, colunas: 2, gapMm: 3,
  picotes: [36, 48.5, 61], // mm contados do topo da etiqueta
  furoMm: 8,               // o nome do corpo começa 8 mm abaixo do topo (furo de pendurar)
  ajusteVerticalMm: 1.5,   // a ZD220 imprime ~1,5 mm alta: ^LT desce tudo
  escurecimento: 10,       // ^MD
  ribbon: true,            // ^MTT (transferência térmica)
};

// ---- texto e preço ----
const limpaTexto = (t) =>
  t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, '').replace(/[\^~]/g, '-').trim();

export function formatarPreco(txt) {
  if (!txt) return null;
  let t = String(txt).replace(/R\$/gi, '').replace(/\s/g, '');
  if (!/^[\d.,]+$/.test(t)) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0 || n >= 100000) return null;
  const [int, dec] = n.toFixed(2).split('.');
  return `R$ ${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec}`;
}

// quebra em até maxLinhas linhas sem cortar palavra; o que sobra vira "..."
function quebrarLinhas(texto, maxChars, maxLinhas) {
  const linhas = [];
  let atual = '';
  for (const p of texto.split(/\s+/).filter(Boolean)) {
    const tent = atual ? `${atual} ${p}` : p;
    if (tent.length <= maxChars) { atual = tent; continue; }
    if (atual) linhas.push(atual);
    atual = p.length > maxChars ? p.slice(0, maxChars) : p;
  }
  if (atual) linhas.push(atual);
  if (linhas.length <= maxLinhas) return linhas;
  const vis = linhas.slice(0, maxLinhas);
  const ult = vis[maxLinhas - 1];
  vis[maxLinhas - 1] = (ult.length > maxChars - 3 ? ult.slice(0, maxChars - 3) : ult) + '...';
  return vis;
}

// ---- código de barras ----
function eanValido(c) {
  if (!/^\d{13}$/.test(c)) return false;
  let s = 0;
  for (let i = 0; i < 12; i++) s += Number(c[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (s % 10)) % 10 === Number(c[12]);
}
// EAN-13 válido -> EAN-13; qualquer outro número de 6 a 14 dígitos -> Code 128
// (EAN com dígito verificador errado NUNCA vai como EAN-13: a Zebra recalcularia o último dígito).
export function simbologia(c) {
  c = c.trim();
  if (eanValido(c)) return 'ean13';
  return /^\d{6,14}$/.test(c) ? 'code128' : null;
}
function modulosCode128(c) {
  // início (11) + pares de dígitos (11 cada) + [troca p/ B + 1 dígito, se ímpar] + checagem (11) + fim (13)
  const simbolos = Math.floor(c.length / 2) + (c.length % 2 ? 2 : 0);
  return 35 + 11 * simbolos;
}
function code128Zpl(c) {
  const pares = c.length - (c.length % 2);
  return '>;' + c.slice(0, pares) + (pares < c.length ? '>6' + c.slice(pares) : '');
}

// ---- geometria ----
const cortes = () => [0, ...CFG.picotes, CFG.alturaMm];
// o que cada pedaço leva, de cima para baixo
const CONTEUDO = [
  { nome: true, codigo: true, preco: false },  // corpo (com furo): nome + código
  { nome: false, codigo: true, preco: false }, // tira 1: só o código
  { nome: true, codigo: false, preco: false }, // tira 2: só o nome
  { nome: false, codigo: false, preco: true }, // tira 3 (última): preço
];

function layout() {
  const c = cortes().map(pt);
  const folga = pt(1.2), legenda = pt(3), linha = pt(3), passo = linha + 2;
  const out = [];
  for (let i = 0; i < c.length - 1; i++) {
    const y0 = c[i], y1 = c[i + 1], h = y1 - y0, corpo = i === 0, k = CONTEUDO[i];
    const s = { ...k, corpo, y0, y1, linhasNome: 0, yNome: 0, yCodigo: 0, alturaBarras: 0, yPreco: 0, alturaPreco: 0 };
    if (k.nome) {
      if (corpo) { s.linhasNome = 3; s.yNome = y0 + pt(CFG.furoMm); }
      else { s.linhasNome = h - 2 * folga >= 2 * passo ? 2 : 1; s.yNome = y0 + Math.max(folga, Math.round((h - s.linhasNome * passo) / 2)); }
    }
    if (k.codigo) {
      s.yCodigo = corpo ? s.yNome + s.linhasNome * passo + pt(1) : y0 + folga;
      s.alturaBarras = Math.max(16, y1 - folga - legenda - s.yCodigo);
    }
    if (k.preco) { s.alturaPreco = Math.min(h - 2 * folga, pt(8)); s.yPreco = y0 + Math.round((h - s.alturaPreco) / 2); }
    out.push(s);
  }
  return out;
}

// uma etiqueta, deslocada xPt pontos para a direita (0 na coluna 1, passo na coluna 2)
function etiqueta(item, xPt) {
  const larguraPt = pt(CFG.larguraMm), folgaX = pt(1.5), util = larguraPt - 2 * folgaX;
  const linha = pt(3), larguraLetra = Math.round(linha * 0.85);
  const charsLinha = Math.floor(util / (larguraLetra * 0.8));
  const cod = item.barcode.trim();
  const simb = simbologia(cod);
  const modulosCodigo = simb === 'ean13' ? 95 : modulosCode128(cod);
  const modulosComMargem = simb === 'ean13' ? 113 : modulosCodigo + 4;
  const modulo = Math.max(1, Math.min(4, Math.floor(pt(CFG.larguraMm - 1) / modulosComMargem)));
  const xCodigo = xPt + Math.max(0, Math.round((larguraPt - modulosCodigo * modulo) / 2));
  const nomeLimpo = limpaTexto(item.nome);
  const preco = formatarPreco(item.preco);

  const z = [];
  for (const s of layout()) {
    if (s.nome) {
      const nome = quebrarLinhas(nomeLimpo, charsLinha, s.linhasNome);
      if (nome.length) z.push(`^FO${xPt + folgaX},${s.yNome}^A0N,${linha},${larguraLetra}^FB${util},${s.linhasNome},2,C^FD${nome.join('\\&')}^FS`);
    }
    if (s.codigo) {
      z.push(`^FO${xCodigo},${s.yCodigo}^BY${modulo}`);
      if (simb === 'code128') z.push(`^BCN,${s.alturaBarras},Y,N,N`, `^FD${code128Zpl(cod)}^FS`);
      else z.push(`^BEN,${s.alturaBarras},Y,N`, `^FD${cod.slice(0, 12)}^FS`); // a Zebra calcula o 13º dígito
    }
    if (s.preco && preco) {
      const lp = Math.min(Math.round(s.alturaPreco * 0.85), Math.floor(util / (preco.length * 0.8)));
      z.push(`^FO${xPt + folgaX},${s.yPreco}^A0N,${s.alturaPreco},${lp}^FB${util},1,0,C^FD${preco}^FS`);
    }
  }
  return z;
}

export function gerarZplRoupa(itens) {
  const passoPt = pt(CFG.larguraMm + CFG.gapMm);
  const fitaPt = pt(CFG.colunas * CFG.larguraMm + (CFG.colunas - 1) * CFG.gapMm);
  const alturaPt = pt(CFG.alturaMm);
  const lt = Math.max(-120, Math.min(120, pt(CFG.ajusteVerticalMm)));
  // uma etiqueta por cópia; item com código inválido é ignorado
  const todas = [];
  for (const i of itens) {
    if (!simbologia(i.barcode)) continue;
    for (let n = 0; n < Math.max(1, i.copias ?? 1); n++) todas.push(i);
  }
  const fileiras = [];
  for (let i = 0; i < todas.length; i += CFG.colunas) {
    const z = ['^XA', `^PW${fitaPt}`, `^LL${alturaPt}`, '^LH0,0', ...(lt ? [`^LT${lt}`] : []),
      `^MD${CFG.escurecimento}`, `^MT${CFG.ribbon ? 'T' : 'D'}`, '^MNY', '^CI28'];
    todas.slice(i, i + CFG.colunas).forEach((item, col) => z.push(...etiqueta(item, col * passoPt)));
    z.push('^XZ');
    fileiras.push(z.join('\n'));
  }
  return fileiras.join('\n');
}
