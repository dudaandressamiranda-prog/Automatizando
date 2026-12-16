/**
 * Etiqueta de um produto que não está no catálogo: a pessoa digita o nome e
 * o código na hora. Aceita o mesmo que o resto do app imprime — número de
 * 6 a 14 dígitos (EAN-13 válido sai como EAN-13, qualquer outro como Code
 * 128).
 */
// extensão .ts explícita: os testes rodam direto no Node, que não a adivinha
import { simbologia } from './codigoBarras.ts';
import { cleanBarcode } from './normalize.ts';
import type { ItemEtiqueta } from './zpl.ts';

export type EtiquetaAvulsa = { ok: true; item: ItemEtiqueta } | { ok: false; erro: string };

export const MAX_COPIAS = 999;

export function lerEtiquetaAvulsa(nome: string, codigo: string, copias: number): EtiquetaAvulsa {
  const nomeLimpo = nome.trim().replace(/\s+/g, ' ');
  if (!nomeLimpo) return { ok: false, erro: 'Escreva o nome do produto.' };
  if (!codigo.trim()) return { ok: false, erro: 'Digite o código de barras.' };
  const cod = cleanBarcode(codigo);
  if (!cod || !simbologia(cod)) {
    return { ok: false, erro: 'Código inválido — use só números, de 6 a 14 dígitos.' };
  }
  const n = Math.min(MAX_COPIAS, Math.max(1, Math.round(copias) || 1));
  return { ok: true, item: { nome: nomeLimpo, barcode: cod, copias: n } };
}
