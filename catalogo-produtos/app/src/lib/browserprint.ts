/**
 * Zebra Browser Print — o programinha da Zebra que roda na máquina e deixa
 * o navegador falar direto com a impressora.
 *
 * Quando está instalado, os comandos vão direto para a Zebra e o código de
 * barras é desenhado pela impressora, que é o jeito de melhor qualidade — e
 * a etiqueta sai sem passar pela janela de impressão.
 *
 * A porta 9101 (https) existe justamente para páginas servidas em https,
 * como esta: chamar http://localhost de uma página segura é bloqueado pelo
 * navegador. Por isso ela é tentada primeiro.
 */

/*
 * Versões diferentes do Browser Print atendem em nomes diferentes: umas
 * emitem o certificado para "localhost", outras para "127.0.0.1". Quando o
 * nome não bate com o do certificado, o navegador recusa a conexão antes
 * mesmo de chegar ao programa. Por isso tentamos os quatro.
 */
const ENDERECOS = [
  'https://localhost:9101',
  'https://127.0.0.1:9101',
  'http://localhost:9100',
  'http://127.0.0.1:9100',
];

export interface Impressora {
  name: string;
  uid: string;
  connection: string;
  deviceType: string;
  provider: string;
  manufacturer?: string;
}

/**
 * Por que a busca falhou. Serve para a tela dizer o que fazer em vez de
 * só sumir com o botão: "não achei o programa" e "achei o programa mas
 * nenhuma impressora" pedem soluções bem diferentes.
 */
export type Diagnostico =
  | { estado: 'ok'; impressoras: Impressora[]; porta: string }
  | { estado: 'sem-programa'; detalhe: string }
  | { estado: 'sem-impressora'; porta: string };

async function buscar(base: string): Promise<{ ok: boolean; corpo?: unknown; erro?: string }> {
  try {
    const res = await fetch(`${base}/available`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return { ok: false, erro: `respondeu ${res.status}` };
    return { ok: true, corpo: await res.json().catch(() => null) };
  } catch (e) {
    return { ok: false, erro: e instanceof Error ? e.name : 'falhou' };
  }
}

/** Aceita os formatos que o Browser Print já usou entre versões. */
function extrair(corpo: unknown): Impressora[] {
  if (!corpo) return [];
  if (Array.isArray(corpo)) return corpo as Impressora[];
  const o = corpo as { printer?: Impressora[]; device?: Impressora[]; usb?: Impressora[] };
  return o.printer ?? o.device ?? o.usb ?? [];
}

/**
 * Impressora marcada como padrão nas configurações do Browser Print.
 *
 * É consultada quando a varredura não devolve nada: o /available faz uma
 * busca nova a cada chamada e pode vir vazio, enquanto o /default entrega
 * o que já está configurado na tela de ajustes do programa. Foi o caso
 * aqui — a impressora aparecia em "Default Devices" e a varredura não a
 * encontrava.
 */
async function padrao(base: string): Promise<Impressora | null> {
  try {
    const res = await fetch(`${base}/default?type=printer`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const corpo = await res.json().catch(() => null);
    if (!corpo) return null;
    const d = corpo as Impressora & { device?: Impressora };
    const dispositivo = d.device ?? d;
    return dispositivo.uid ? dispositivo : null;
  } catch {
    return null;
  }
}

export async function diagnosticar(): Promise<Diagnostico> {
  const falhas: string[] = [];
  for (const base of ENDERECOS) {
    const r = await buscar(base);
    if (!r.ok) {
      falhas.push(`${base}: ${r.erro}`);
      continue;
    }
    const impressoras = extrair(r.corpo);
    if (impressoras.length > 0) return { estado: 'ok', impressoras, porta: base };

    // varredura vazia: tenta a que está marcada como padrão
    const p = await padrao(base);
    if (p) return { estado: 'ok', impressoras: [p], porta: base };

    return { estado: 'sem-impressora', porta: base };
  }
  return { estado: 'sem-programa', detalhe: falhas.join(' · ') };
}

/** Nome legível: algumas versões só devolvem o identificador interno. */
export function nomeImpressora(p: Impressora): string {
  const n = (p.name ?? '').trim();
  // uid puro (só letras e números, sem espaço) não diz nada a quem lê
  if (n && !/^[a-z0-9]+$/i.test(n)) return n;
  const partes = [p.manufacturer, p.deviceType, p.connection].filter(Boolean);
  return partes.length > 0 ? `Zebra (${partes.join(' · ')})` : `Impressora ${p.uid.slice(0, 8)}`;
}

/** Lista simples, para quem só quer saber se dá para imprimir. */
export async function listarImpressoras(): Promise<Impressora[]> {
  const d = await diagnosticar();
  return d.estado === 'ok' ? d.impressoras : [];
}

/**
 * Manda os comandos crus para a impressora. Devolve o erro em texto quando
 * não vai.
 *
 * Cru mesmo: pode ser EPL ou ZPL, e quem escolhe é a tela — a linha Eltron
 * (TLP 2844 e irmãs) só entende EPL, as novas entendem ZPL. Este canal não
 * traduz nem confere nada; mandar a linguagem errada faz o trabalho morrer
 * na impressora sem mensagem.
 */
export async function enviarParaImpressora(
  impressora: Impressora,
  comandos: string,
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const falhas: string[] = [];
  for (const base of ENDERECOS) {
    try {
      const res = await fetch(`${base}/write`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device: impressora, data: comandos }),
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) return { ok: true };
      falhas.push(`${base}: ${res.status}`);
    } catch (e) {
      falhas.push(`${base}: ${e instanceof Error ? e.name : 'falhou'}`);
    }
  }
  return { ok: false, erro: falhas.join(' · ') };
}

/** Linguagem pelo nome do driver, para a primeira vez que a impressora aparece. */
export function linguagemPeloNome(nome: string): 'epl' | 'zpl' | null {
  if (/\bEPL\b/i.test(nome)) return 'epl';
  if (/\bZPL\b/i.test(nome)) return 'zpl';
  // a TLP 2844-Z é a versão ZPL; a TLP/LP 2844 comum fala EPL
  if (/\bT?LP\s?28\d\d-?Z\b/i.test(nome)) return 'zpl';
  if (/\bT?LP\s?28\d\d/i.test(nome)) return 'epl';
  if (/\b(ZD\d{3}|GC420|GK420|ZT\d{3})/i.test(nome)) return 'zpl';
  return null;
}
