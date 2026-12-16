import { type CSSProperties, type FormEvent, useEffect, useMemo, useState } from 'react';
import {
  diagnosticar, enviarParaImpressora, linguagemPeloNome, nomeImpressora, type Diagnostico, type Impressora,
} from '../lib/browserprint';
import { codigoSvg, simbologia } from '../lib/codigoBarras';
import { eplCalibrar, gerarEpl, gerarEplFileiras, gerarEplTeste } from '../lib/epl';
import { useCatalog } from '../lib/catalog';
import { lerEtiquetaAvulsa } from '../lib/etiquetaAvulsa';
import { criarBusca } from '../lib/busca';
import {
  conteudoSecao,
  cortesMm,
  formatarPreco,
  FILA_ETIQUETAS,
  FORMATOS,
  type FormatoEtiqueta,
  gerarZpl,
  gerarZplFileiras,
  gerarZplTeste,
  larguraFitaMm,
  moduloParaLargura,
  zplCalibrar,
  type ItemEtiqueta,
} from '../lib/zpl';
import { CopiarCodigo } from '../components/CopiarCodigo';
import { STATUS_LABEL } from '../lib/types';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Impressão de etiquetas de código de barras na Zebra.
 *
 * Sai na linguagem nativa da impressora (EPL ou ZPL) em vez de imagem: o
 * código de barras é desenhado pela própria Zebra e fica muito mais nítido
 * para o leitor.
 *
 * A escolha da linguagem não é detalhe: a TLP 2844 é da linha Eltron e só
 * entende EPL. Mandar ZPL para ela não dá aviso nenhum — o trabalho morre
 * na fila do Windows com "Erro", que é o sintoma mais difícil de ligar à
 * causa.
 */

/** Característica da impressora e do rolo da loja, não de cada impressão. */
const PREF_LINGUAGEM = 'catalogo.etiquetas.linguagem';
const PREF_RIBBON = 'catalogo.etiquetas.ribbon';
const PREF_FORMATO = 'catalogo.etiquetas.formato';
const PREF_MEDIDA = 'catalogo.etiquetas.medida';

/**
 * Configuração de cada impressora (linguagem, ribbon, tamanho...), pela
 * identificação que o Browser Print dá a ela. Com duas Zebras no mesmo
 * computador — uma EPL e outra ZPL, por exemplo — trocar de impressora na
 * lista troca tudo junto; senão a linguagem errada vai para a impressora
 * errada, e ela não avisa: o trabalho só morre em "Erro".
 */
const PREF_POR_IMPRESSORA = 'catalogo.etiquetas.porImpressora';
const PREF_ULTIMA_IMPRESSORA = 'catalogo.etiquetas.ultimaImpressora';

interface PrefImpressora {
  linguagem: 'epl' | 'zpl';
  ribbon: boolean;
  formatoId: string;
  medida: Medida;
  darkness: number;
  mostrarNome: boolean;
  picotes?: number[];
  furoMm?: number;
  ajusteMm?: number;
}

function lerPrefsImpressoras(): Record<string, PrefImpressora> {
  try {
    return JSON.parse(localStorage.getItem(PREF_POR_IMPRESSORA) ?? '{}') as Record<string, PrefImpressora>;
  } catch {
    return {};
  }
}

/** Opção que libera digitar as medidas do rolo. */
const CUSTOM = '__medido__';

type Medida = Pick<FormatoEtiqueta, 'larguraMm' | 'alturaMm' | 'colunas' | 'gapMm'>;

export function Labels() {
  // etiqueta não depende de o produto estar ativo: desativado também imprime
  const { products, loading } = useCatalog({ incluirInativos: true });
  const [q, setQ] = useState('');
  // fila indexada pelo código de barras, e carregando os próprios dados: a
  // entrada de nota manda produtos para cá sem depender do catálogo já
  // ter recarregado
  const [fila, setFila] = useState<Record<string, ItemEtiqueta>>({});
  const [formatoId, setFormatoId] = useState(() => localStorage.getItem(PREF_FORMATO) ?? FORMATOS[0]!.id);
  /**
   * Medidas do rolo, em milímetros. Rolo de fornecedor varia — 33×22 de um
   * é 32×21 de outro — e errar por 2 mm basta para o conteúdo andar até
   * cair no picote. Por isso dá para digitar as medidas reais em vez de
   * depender de a lista ter exatamente o seu rolo.
   */
  const [medida, setMedida] = useState(() => {
    const salvo = localStorage.getItem(PREF_MEDIDA);
    if (salvo) { try { return JSON.parse(salvo) as Medida; } catch { /* usa o padrão */ } }
    const f = FORMATOS[0]!;
    return { larguraMm: f.larguraMm, alturaMm: f.alturaMm, colunas: f.colunas, gapMm: f.gapMm };
  });
  const [darkness, setDarkness] = useState(10);
  /*
   * Etiqueta de roupa: onde ficam os picotes e o furo, e o ajuste fino da
   * altura da impressão. Guardados por impressora, como o resto: cada
   * impressora e cada rolo têm a sua folga.
   */
  const presetInicial = FORMATOS.find((x) => x.id === formatoId);
  const [picotes, setPicotes] = useState<number[]>(presetInicial?.picotes ?? []);
  const [furoMm, setFuroMm] = useState(presetInicial?.furoMm ?? 8);
  const [ajusteMm, setAjusteMm] = useState(0);
  /*
   * Linguagem e ribbon ficam guardados no aparelho: são característica da
   * impressora da loja, não escolha de cada impressão. Reconfigurar a cada
   * visita é o caminho mais curto para mandar a linguagem errada — e ela
   * não avisa, o trabalho só morre em "Erro".
   */
  const [linguagem, setLinguagem] = useState<'epl' | 'zpl'>(
    () => (localStorage.getItem(PREF_LINGUAGEM) as 'epl' | 'zpl' | null) ?? 'epl',
  );
  const [ribbon, setRibbon] = useState(() => localStorage.getItem(PREF_RIBBON) !== 'nao');
  useEffect(() => { localStorage.setItem(PREF_LINGUAGEM, linguagem); }, [linguagem]);
  useEffect(() => { localStorage.setItem(PREF_RIBBON, ribbon ? 'sim' : 'nao'); }, [ribbon]);
  // etiqueta pequena não tem altura para nome e código: o código vem antes
  const [mostrarNome, setMostrarNome] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [zebras, setZebras] = useState<Impressora[]>([]);
  const [zebraUid, setZebraUid] = useState('');
  const [enviando, setEnviando] = useState(false);

  const [procurando, setProcurando] = useState(true);
  const [diag, setDiag] = useState<Diagnostico | null>(null);

  /**
   * Procura o Zebra Browser Print na máquina. Só com ele a etiqueta sai sem
   * passar pela janela de impressão — navegador nenhum deixa uma página
   * mandar para a impressora sozinha, por segurança.
   */
  function procurarImpressoras() {
    setProcurando(true);
    diagnosticar()
      .then((d) => {
        setDiag(d);
        const ps = d.estado === 'ok' ? d.impressoras : [];
        setZebras(ps);
        // volta para a última impressora usada, se ela ainda está ligada
        let ultima: string | null = null;
        try { ultima = localStorage.getItem(PREF_ULTIMA_IMPRESSORA); } catch { /* segue com a primeira */ }
        const alvo = ps.find((p) => p.uid === ultima) ?? ps[0];
        if (alvo) escolherImpressora(alvo.uid, ps);
      })
      .finally(() => setProcurando(false));
  }
  useEffect(procurarImpressoras, []);

  /** Troca de impressora levando junto a configuração guardada para ela. */
  function escolherImpressora(uid: string, lista: Impressora[] = zebras) {
    setZebraUid(uid);
    const p = lerPrefsImpressoras()[uid];
    if (p) {
      setLinguagem(p.linguagem);
      setRibbon(p.ribbon);
      setFormatoId(p.formatoId);
      setMedida(p.medida);
      setDarkness(p.darkness);
      setMostrarNome(p.mostrarNome);
      const preset = FORMATOS.find((x) => x.id === p.formatoId);
      setPicotes(p.picotes ?? preset?.picotes ?? []);
      setFuroMm(p.furoMm ?? preset?.furoMm ?? 8);
      setAjusteMm(p.ajusteMm ?? 0);
      return;
    }
    const z = lista.find((x) => x.uid === uid);
    const ling = z ? linguagemPeloNome(`${z.name ?? ''} ${z.deviceType ?? ''}`) : null;
    if (ling) setLinguagem(ling);
  }

  // o que for mudado na tela fica guardado para a impressora escolhida
  useEffect(() => {
    if (!zebraUid) return;
    const todas = lerPrefsImpressoras();
    todas[zebraUid] = { linguagem, ribbon, formatoId, medida, darkness, mostrarNome, picotes, furoMm, ajusteMm };
    try {
      localStorage.setItem(PREF_POR_IMPRESSORA, JSON.stringify(todas));
      localStorage.setItem(PREF_ULTIMA_IMPRESSORA, zebraUid);
    } catch {
      /* sem armazenamento: só não lembra na próxima vez */
    }
  }, [zebraUid, linguagem, ribbon, formatoId, medida, darkness, mostrarNome, picotes, furoMm, ajusteMm]);

  const base: FormatoEtiqueta =
    formatoId === CUSTOM
      ? { id: CUSTOM, label: `${medida.larguraMm} × ${medida.alturaMm} mm — ${medida.colunas} coluna(s)`, ...medida }
      : FORMATOS.find((f) => f.id === formatoId)!;
  // etiqueta de roupa leva os picotes e o furo medidos na tela
  const formato: FormatoEtiqueta = base.picotes ? { ...base, picotes, furoMm } : base;

  useEffect(() => { localStorage.setItem(PREF_FORMATO, formatoId); }, [formatoId]);
  useEffect(() => { localStorage.setItem(PREF_MEDIDA, JSON.stringify(medida)); }, [medida]);

  /** Trocar de preset leva as medidas junto, para o modo manual partir delas. */
  function escolherFormato(id: string) {
    setFormatoId(id);
    const f = FORMATOS.find((x) => x.id === id);
    if (f) setMedida({ larguraMm: f.larguraMm, alturaMm: f.alturaMm, colunas: f.colunas, gapMm: f.gapMm });
    setPicotes(f?.picotes ?? []);
    setFuroMm(f?.furoMm ?? 8);
  }

  // EAN-13 válido sai como EAN-13; outro código numérico sai em Code 128
  const buscaveis = useMemo(
    () => products.filter((p) => p.barcode && simbologia(p.barcode)),
    [products],
  );

  const resultados = useMemo(() => {
    const casa = criarBusca(q);
    if (!casa) return [];
    return buscaveis
      .filter((p) => casa(`${p.name} ${p.brand ?? ''} ${p.barcode}`))
      .slice(0, 30);
  }, [q, buscaveis]);

  const itens = useMemo(() => Object.values(fila), [fila]);
  const emCode128 = itens.filter((i) => simbologia(i.barcode) === 'code128');

  const totalEtiquetas = itens.reduce((s, i) => s + i.copias, 0);

  /** Etiquetas agrupadas em fileiras, do mesmo jeito que saem na fita. */
  const fileiras = useMemo(() => {
    const todas = itens.flatMap((i) => Array.from({ length: i.copias }, () => i));
    const linhas: ItemEtiqueta[][] = [];
    for (let i = 0; i < todas.length; i += formato.colunas) {
      linhas.push(todas.slice(i, i + formato.colunas));
    }
    return linhas;
  }, [itens, formato.colunas]);
  const zpl = useMemo(
    () =>
      linguagem === 'epl'
        ? gerarEpl(itens, { formato, densidade: darkness, mostrarNome })
        : gerarZpl(itens, { formato, darkness, mostrarNome, ribbon, ajusteVerticalMm: ajusteMm }),
    [itens, formato, darkness, mostrarNome, linguagem, ribbon, ajusteMm],
  );
  /**
   * Uma fileira por elemento — é o que vai pra impressão direta. Mandar a
   * fila inteira (etiquetagem grande, 60-70+ etiquetas) num só `/write` já
   * derrubou o Browser Print com erro 500; fileira por fileira cada
   * chamada é pequena e a impressora processa conforme chega.
   */
  const zplFileiras = useMemo(
    () =>
      linguagem === 'epl'
        ? gerarEplFileiras(itens, { formato, densidade: darkness, mostrarNome })
        : gerarZplFileiras(itens, { formato, darkness, mostrarNome, ribbon, ajusteVerticalMm: ajusteMm }),
    [itens, formato, darkness, mostrarNome, linguagem, ribbon, ajusteMm],
  );

  // produto que não está no catálogo: nome e código digitados na hora
  const [avulsoNome, setAvulsoNome] = useState('');
  const [avulsoCodigo, setAvulsoCodigo] = useState('');
  const [avulsoCopias, setAvulsoCopias] = useState(1);
  const [avulsoErro, setAvulsoErro] = useState<string | null>(null);
  const [avulsoOk, setAvulsoOk] = useState<string | null>(null);

  function adicionarAvulso(e: FormEvent) {
    e.preventDefault();
    const r = lerEtiquetaAvulsa(avulsoNome, avulsoCodigo, avulsoCopias);
    if (!r.ok) {
      setAvulsoOk(null);
      setAvulsoErro(r.erro);
      return;
    }
    const { item } = r;
    setFila((f) => ({
      ...f,
      [item.barcode]: { ...item, copias: (f[item.barcode]?.copias ?? 0) + item.copias },
    }));
    setAvulsoErro(null);
    setAvulsoOk(`${item.nome} entrou na fila (${item.copias} etiqueta${item.copias === 1 ? '' : 's'}).`);
    setAvulsoNome('');
    setAvulsoCodigo('');
    setAvulsoCopias(1);
  }

  function addProduto(nome: string, barcode: string) {
    setFila((f) => ({
      ...f,
      [barcode]: { nome, barcode, copias: (f[barcode]?.copias ?? 0) + 1 },
    }));
    setQ('');
  }
  function setPreco(barcode: string, preco: string) {
    setFila((f) => (f[barcode] ? { ...f, [barcode]: { ...f[barcode]!, preco } } : f));
  }
  function setCopias(barcode: string, n: number) {
    setFila((f) => {
      const next = { ...f };
      if (n <= 0) delete next[barcode];
      else if (next[barcode]) next[barcode] = { ...next[barcode]!, copias: n };
      return next;
    });
  }

  // fila mandada por outra tela (entrada de nota)
  useEffect(() => {
    const salvo = localStorage.getItem(FILA_ETIQUETAS);
    if (!salvo) return;
    localStorage.removeItem(FILA_ETIQUETAS);
    try {
      const vindos = JSON.parse(salvo) as ItemEtiqueta[];
      setFila((f) => {
        const next = { ...f };
        for (const i of vindos) {
          if (!i.barcode) continue;
          next[i.barcode] = { ...i, copias: (next[i.barcode]?.copias ?? 0) + i.copias };
        }
        return next;
      });
    } catch {
      // fila corrompida: ignora e segue com a tela vazia
    }
  }, []);

  function baixarZpl() {
    const blob = new Blob([zpl], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `etiquetas-${new Date().toISOString().slice(0, 10)}.${linguagem}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function copiarZpl() {
    await navigator.clipboard.writeText(zpl);
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2000);
  }

  /**
   * Caminho de melhor qualidade: manda os comandos direto, na linguagem
   * escolhida, e a impressora desenha o código de barras.
   */
  async function imprimirDireto(conteudo = zpl) {
    const z = zebras.find((p) => p.uid === zebraUid);
    if (!z) return;
    setEnviando(true);
    setAviso(null);
    try {
      const r = await enviarParaImpressora(z, conteudo);
      setAviso(r.ok ? `Enviado para ${nomeImpressora(z)}.` : `Não consegui imprimir — ${r.erro}`);
    } finally {
      setEnviando(false);
    }
  }

  /**
   * Manda a fila inteira, fileira por fileira, em vez de um payload só —
   * ver o comentário de `zplFileiras`. Para no primeiro erro e conta pra
   * quem está vendo quantas já saíram, já que um lote grande pode ter
   * ido em parte antes de travar.
   */
  async function imprimirTudo() {
    const z = zebras.find((p) => p.uid === zebraUid);
    if (!z || zplFileiras.length === 0) return;
    setEnviando(true);
    setAviso(null);
    try {
      for (let i = 0; i < zplFileiras.length; i++) {
        const r = await enviarParaImpressora(z, zplFileiras[i]!);
        if (!r.ok) {
          setAviso(
            `Enviei ${i} de ${zplFileiras.length} fileiras e travou — ${r.erro}. ` +
              'As etiquetas já enviadas devem ter saído; tente de novo para o resto.',
          );
          return;
        }
        setAviso(`Enviando… ${i + 1}/${zplFileiras.length}`);
        if (i < zplFileiras.length - 1) await sleep(150);
      }
      setAviso(`Enviado para ${nomeImpressora(z)} — ${zplFileiras.length} fileira${zplFileiras.length === 1 ? '' : 's'}.`);
    } finally {
      setEnviando(false);
    }
  }

  /** Faz a impressora medir o vão entre as etiquetas antes de imprimir. */
  async function calibrar() {
    const cmd = linguagem === 'epl' ? eplCalibrar() : zplCalibrar();
    if (zebras.length > 0) {
      await imprimirDireto(cmd);
      setAviso('Calibração enviada — a impressora vai puxar algumas etiquetas medindo o vão.');
      return;
    }
    await navigator.clipboard.writeText(cmd);
    setAviso('Comando de calibração copiado — cole no Zebra Setup Utilities e envie.');
  }

  /** Uma fileira com moldura, para conferir tamanho e alinhamento do rolo. */
  async function imprimirTeste() {
    const teste =
      linguagem === 'epl'
        ? gerarEplTeste({ formato, densidade: darkness })
        : gerarZplTeste({ formato, darkness, ribbon, ajusteVerticalMm: ajusteMm });
    if (zebras.length > 0) {
      await imprimirDireto(teste);
      return;
    }
    await navigator.clipboard.writeText(teste);
    setAviso(`${linguagem.toUpperCase()} de teste copiado — cole no Zebra Setup Utilities e envie.`);
  }

  return (
    <main className="content">
      <div className="page-head">
        <a href="#/" className="back">‹ Início</a>
        <h1>Etiquetas</h1>
      </div>
      <p className="muted review-hint">
        Monte a fila, confira o tamanho e imprima. Com o Zebra Browser Print
        instalado aparece <strong>Imprimir na Zebra</strong>, que manda os
        comandos direto e não abre a janela de impressão. Sem ele restam{' '}
        <strong>Imprimir</strong> pelo navegador, <strong>Copiar</strong> para
        colar no Zebra Setup Utilities e <strong>Baixar</strong> em arquivo.
        <br />
        Confira a <strong>linguagem</strong>: a TLP 2844 e as outras da linha
        Eltron falam <strong>EPL</strong>, as mais novas falam{' '}
        <strong>ZPL</strong> — mandar a errada faz o trabalho morrer em "Erro"
        sem explicação.
      </p>

      <div className="etq-busca">
        <input
          type="search"
          placeholder="Buscar por nome, marca ou código — use % entre palavras"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {resultados.length > 0 && (
          <ul className="etq-resultados">
            {resultados.map((p) => (
              <li key={p.id}>
                <button onClick={() => addProduto(p.name, p.barcode!)}>
                  <span className="etq-res-nome">
                    {p.name}
                    {p.status !== 'ativo' && (
                      <span className={`badge badge-${p.status} etq-res-status`}>{STATUS_LABEL[p.status]}</span>
                    )}
                  </span>
                  <CopiarCodigo codigo={p.barcode!} className="tiny muted" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {q && resultados.length === 0 && !loading && (
          <p className="muted small">
            Nenhum produto do catálogo com esse nome ou código. Se ele não está
            cadastrado, use <strong>Produto que não está no catálogo</strong>, logo abaixo.
          </p>
        )}
      </div>

      <details className="etq-avulso" open={itens.length === 0 || undefined}>
        <summary>➕ Produto que não está no catálogo</summary>
        <form className="etq-avulso-form" onSubmit={adicionarAvulso}>
          <label>
            Nome do produto
            <input
              value={avulsoNome}
              onChange={(e) => setAvulsoNome(e.target.value)}
              placeholder="Como deve aparecer na etiqueta"
              autoComplete="off"
            />
          </label>
          <div className="etq-avulso-linha">
            <label className="etq-avulso-codigo">
              Código de barras
              <input
                value={avulsoCodigo}
                onChange={(e) => setAvulsoCodigo(e.target.value)}
                inputMode="numeric"
                placeholder="6 a 14 números"
                autoComplete="off"
              />
            </label>
            <label>
              Etiquetas
              <input
                type="number"
                min={1}
                max={999}
                value={avulsoCopias}
                onChange={(e) => setAvulsoCopias(Number(e.target.value))}
              />
            </label>
          </div>
          {avulsoErro && <p className="error">{avulsoErro}</p>}
          {avulsoOk && <p className="nf-ok">{avulsoOk}</p>}
          <button type="submit" className="primary">Adicionar à fila</button>
          <span className="tiny muted">
            O produto não é cadastrado: só vai para a fila de impressão. Depois de
            imprimir, a fila não guarda nada.
          </span>
        </form>
      </details>

      {itens.length > 0 && (
        <>
          <div className="etq-config">
            {zebras.length > 0 && (
              <label className="etq-impressora">
                Impressora
                {zebras.length > 1 ? (
                  <select value={zebraUid} onChange={(e) => escolherImpressora(e.target.value)}>
                    {zebras.map((z) => <option key={z.uid} value={z.uid}>{nomeImpressora(z)}</option>)}
                  </select>
                ) : (
                  <strong>{nomeImpressora(zebras[0]!)}</strong>
                )}
                <span className="tiny muted">
                  Linguagem, mídia, tamanho e escurecimento ficam guardados para cada impressora.
                </span>
              </label>
            )}
            <label>
              Tamanho
              <select value={formatoId} onChange={(e) => escolherFormato(e.target.value)}>
                {FORMATOS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                <option value={CUSTOM}>Medir o meu rolo…</option>
              </select>
            </label>
            {formatoId === CUSTOM && (
              <div className="etq-medir">
                {([
                  ['larguraMm', 'Largura'],
                  ['alturaMm', 'Altura'],
                  ['colunas', 'Colunas'],
                  ['gapMm', 'Vão'],
                ] as [keyof Medida, string][]).map(([campo, rotulo]) => (
                  <label key={campo}>
                    {rotulo}{campo === 'colunas' ? '' : ' (mm)'}
                    <input
                      type="number"
                      min={campo === 'colunas' ? 1 : 0}
                      max={campo === 'colunas' ? 6 : 200}
                      step={campo === 'colunas' ? 1 : 0.5}
                      value={medida[campo]}
                      onChange={(e) =>
                        setMedida((m) => ({ ...m, [campo]: Number(e.target.value) || 0 }))
                      }
                    />
                  </label>
                ))}
              </div>
            )}
            <label>
              Linguagem
              <select value={linguagem} onChange={(e) => setLinguagem(e.target.value as 'epl' | 'zpl')}>
                <option value="epl">EPL — TLP 2844, LP 2844, TLP 2824</option>
                <option value="zpl">ZPL — ZD220, ZD230, GC420, GK420, ZD421</option>
              </select>
            </label>
            {linguagem === 'zpl' && (
              <label>
                Mídia
                <select value={ribbon ? 'ribbon' : 'direta'} onChange={(e) => setRibbon(e.target.value === 'ribbon')}>
                  <option value="ribbon">Com ribbon (transferência térmica)</option>
                  <option value="direta">Sem ribbon (térmica direta)</option>
                </select>
              </label>
            )}
            <label>
              Escurecimento
              <input
                type="number"
                min={0}
                max={linguagem === 'epl' ? 15 : 30}
                value={darkness}
                onChange={(e) => setDarkness(Number(e.target.value))}
              />
            </label>
            {linguagem === 'zpl' && (
              <label title="Sobe (negativo) ou desce (positivo) tudo o que é impresso">
                Ajuste vertical (mm)
                <input
                  type="number"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={ajusteMm}
                  onChange={(e) => setAjusteMm(Number(e.target.value) || 0)}
                />
              </label>
            )}
            {formato.picotes ? (
              <span className="tiny muted etq-check">Etiqueta de roupa: corpo com nome e código; tiras: só o código, só o nome e o preço.</span>
            ) : (
              <label className="etq-check">
                <input
                  type="checkbox"
                  checked={mostrarNome}
                  onChange={(e) => setMostrarNome(e.target.checked)}
                />
                Imprimir o nome
              </label>
            )}
            <button className="secondary" onClick={calibrar} disabled={enviando}>
              📏 Calibrar
            </button>
            <button className="secondary" onClick={imprimirTeste} disabled={enviando}>
              📐 Imprimir teste
            </button>
          </div>

          {formato.picotes && (
            <div className="etq-roupa-medidas">
              <strong className="small">Medidas da etiqueta de roupa</strong>
              <span className="tiny muted">
                Meça com régua, a partir da borda de cima da etiqueta. Depois toque em{' '}
                <strong>Imprimir teste</strong>: as linhas e o círculo do teste mostram onde o app
                acha que estão os picotes e o furo — se não baterem com o rolo, ajuste aqui.
              </span>
              <div className="etq-roupa-campos">
                {picotes.map((mm, k) => (
                  <label key={k}>
                    Picote {k + 1} (mm)
                    <input
                      type="number"
                      min={1}
                      max={formato.alturaMm - 1}
                      step={0.5}
                      value={mm}
                      onChange={(e) => {
                        const v = Number(e.target.value) || 0;
                        setPicotes((ps) => ps.map((x, i) => (i === k ? v : x)));
                      }}
                    />
                  </label>
                ))}
                <label>
                  Furo (mm do topo)
                  <input
                    type="number"
                    min={0}
                    max={20}
                    step={0.5}
                    value={furoMm}
                    onChange={(e) => setFuroMm(Number(e.target.value) || 0)}
                  />
                </label>
              </div>
            </div>
          )}

          <p className="tiny muted etq-medidas">
            Fita de <strong>{larguraFitaMm(formato)} mm</strong> ({formato.colunas} ×{' '}
            {formato.larguraMm} mm{formato.colunas > 1 && ` + ${formato.gapMm} mm entre colunas`}) ·
            módulo do código {(moduloParaLargura(formato.larguraMm) * 25.4 / 203).toFixed(2)} mm ·{' '}
            código ocupa {(113 * moduloParaLargura(formato.larguraMm) * 25.4 / 203).toFixed(1)} mm
            dos {formato.larguraMm} mm da etiqueta.
            {moduloParaLargura(formato.larguraMm) * 25.4 / 203 < 0.264 && (
              <> <strong>Abaixo do tamanho recomendado pela GS1</strong> — funciona com leitor
              de perto, mas teste antes de imprimir o rolo todo.</>
            )}
          </p>
          {emCode128.length > 0 && (
            <p className="tiny etq-medidas">
              ⚠️ <strong>{emCode128.length} código{emCode128.length === 1 ? '' : 's'} fora do padrão EAN-13</strong>{' '}
              (dígito verificador não confere) — sai{emCode128.length === 1 ? '' : 'em'} em{' '}
              <strong>Code 128</strong>, que o leitor lê exatamente como está cadastrado. É mais
              largo que o EAN-13: imprima um teste e confira a leitura antes do rolo todo.
            </p>
          )}

          <ul className="etq-fila">
            {itens.map((i) => (
              <li key={i.barcode} className="etq-item">
                <div
                  className="etq-preview"
                  // svg gerado aqui mesmo, sem entrada externa
                  dangerouslySetInnerHTML={{ __html: codigoSvg(i.barcode, { modulo: 2, altura: 44 }) }}
                />
                <div className="etq-item-info">
                  <span className="etq-item-nome">{i.nome}</span>
                  <span className="tiny muted">
                    <CopiarCodigo codigo={i.barcode} />
                    {simbologia(i.barcode) === 'code128' && ' · Code 128'}
                  </span>
                  {formato.picotes && (
                    <label className="etq-preco">
                      Preço (R$)
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="ex.: 29,90"
                        value={i.preco ?? ''}
                        onChange={(e) => setPreco(i.barcode, e.target.value)}
                        aria-invalid={!!i.preco && formatarPreco(i.preco) === null}
                      />
                      {!i.preco && <span className="tiny muted">sem preço, a última tira sai em branco</span>}
                      {!!i.preco && formatarPreco(i.preco) === null && <span className="tiny" style={{ color: 'var(--danger, #b3261e)' }}>valor inválido</span>}
                    </label>
                  )}
                </div>
                <div className="etq-copias">
                  <button onClick={() => setCopias(i.barcode, i.copias - 1)} aria-label="Menos uma">−</button>
                  <input
                    type="number"
                    min={1}
                    value={i.copias}
                    onChange={(e) => setCopias(i.barcode, Number(e.target.value))}
                  />
                  <button onClick={() => setCopias(i.barcode, i.copias + 1)} aria-label="Mais uma">+</button>
                </div>
                <button className="cart-del" onClick={() => setCopias(i.barcode, 0)} aria-label="Tirar da fila">✕</button>
              </li>
            ))}
          </ul>

          <div className="etq-acoes">
            <span className="muted small">
              {totalEtiquetas} etiqueta{totalEtiquetas === 1 ? '' : 's'} · {formato.label}
            </span>
            {zebras.length > 0 ? (
              <>
                <button className="primary" onClick={imprimirTudo} disabled={enviando}>
                  {enviando
                    ? 'Enviando…'
                    : `🖨️ Imprimir na ${zebras.length > 1 ? nomeImpressora(zebras.find((z) => z.uid === zebraUid) ?? zebras[0]!) : 'Zebra'}`}
                </button>
                <button className="secondary" onClick={() => window.print()}>Imprimir pelo navegador</button>
              </>
            ) : (
              <button className="primary" onClick={() => window.print()}>🖨️ Imprimir</button>
            )}
            <button className="secondary" onClick={copiarZpl}>
              {copiado ? 'Copiado!' : `Copiar ${linguagem.toUpperCase()}`}
            </button>
            <button className="secondary" onClick={baixarZpl}>Baixar arquivo</button>
            <button className="secondary" onClick={() => setFila({})}>Limpar</button>
          </div>
          {aviso && <p className="nf-ok">{aviso}</p>}

          {zebras.length > 0 ? (
            <p className="tiny muted etq-dica">
              ✓ Impressão direta ligada — a etiqueta sai sem abrir a janela de
              impressão, e o código de barras é desenhado pela própria Zebra.
            </p>
          ) : (
            <div className="etq-setup">
              {diag?.estado === 'sem-impressora' ? (
                <>
                  <strong className="small">Programa achado, mas sem impressora</strong>
                  <p className="tiny">
                    O Zebra Browser Print está rodando ({diag.porta}), só que não
                    enxerga nenhuma impressora. Confira se ela está ligada e
                    conectada, e se aparece em <strong>Dispositivos e
                    Impressoras</strong> do Windows. Se acabou de ligá-la, feche e
                    abra o Browser Print pela bandeja do sistema.
                  </p>
                </>
              ) : (
                <>
                  <strong className="small">Imprimir sem abrir a janela de impressão</strong>
                  <p className="tiny">
                    Nenhum navegador deixa uma página mandar direto para a
                    impressora — é trava de segurança, e a janela sempre aparece.
                    Quem resolve isso é o <strong>Zebra Browser Print</strong>, um
                    programinha gratuito da própria Zebra: instalado, o botão daqui
                    manda os comandos direto e a etiqueta sai na hora.
                  </p>
                  <ol className="tiny">
                    <li>
                      Baixe em{' '}
                      <a href="https://www.zebra.com/br/pt/support-downloads/printer-software/by-product/browser-print.html" target="_blank" rel="noopener noreferrer">
                        zebra.com → Browser Print ↗
                      </a>{' '}
                      (pede um cadastro gratuito).
                    </li>
                    <li>Instale e deixe o programa aberto — ele fica no relógio do Windows.</li>
                    <li>
                      Abra{' '}
                      <a href="https://localhost:9101/ssl_support" target="_blank" rel="noopener noreferrer">
                        https://localhost:9101/ssl_support ↗
                      </a>{' '}
                      e aceite o certificado. Sem isso o site não consegue falar com ele.
                    </li>
                    <li>
                      Nas configurações do Browser Print, deixe a impressora marcada
                      em <strong>Default Device</strong> — em algumas versões a
                      varredura vem vazia e é só de lá que ela aparece.
                    </li>
                    <li>Volte aqui e clique em procurar.</li>
                  </ol>
                  {diag?.estado === 'sem-programa' && (
                    <>
                      <p className="tiny muted">Nenhuma resposta nos endereços testados:</p>
                      <pre className="etq-diag">{diag.detalhe.split(' · ').join('\n')}</pre>
                      <p className="tiny muted">
                        "TimeoutError" ou "TypeError" costuma ser o programa fechado
                        ou o certificado recusado. Se aparecer bloqueio de rede
                        privada, é o Chrome barrando o acesso ao localhost — abra{' '}
                        <strong>chrome://flags/#block-insecure-private-network-requests</strong>{' '}
                        e mude para <strong>Disabled</strong>.
                      </p>
                    </>
                  )}
                </>
              )}
              <button className="secondary" onClick={procurarImpressoras} disabled={procurando}>
                {procurando ? 'Procurando…' : '🔄 Procurar impressora'}
              </button>
            </div>
          )}


          {/*
            Folha de impressão: só aparece no papel, no tamanho exato da
            etiqueta. Esconde o resto por visibility em vez de display —
            assim não depende de onde a folha está na árvore da página.
          */}
          <style>{`
            @media print {
              @page { size: ${larguraFitaMm(formato)}mm ${formato.alturaMm}mm; margin: 0; }
              body * { visibility: hidden !important; }
              .etq-folha, .etq-folha * { visibility: visible !important; }
              .etq-folha {
                display: block !important;
                position: absolute !important;
                left: 0; top: 0; margin: 0; padding: 0;
              }
              .etq-fileira { gap: ${formato.gapMm}mm; }
            }
          `}</style>
          <div className="etq-folha" aria-hidden>
            {fileiras.map((fileira, fi) => (
              <div
                key={fi}
                className="etq-fileira"
                style={{ width: `${larguraFitaMm(formato)}mm`, height: `${formato.alturaMm}mm` }}
              >
                {fileira.map((i, ci) => (
                  <div
                    key={`${i.barcode}-${ci}`}
                    className="etq-papel"
                    style={{ width: `${formato.larguraMm}mm`, height: `${formato.alturaMm}mm` }}
                  >
                    {formato.picotes ? (
                      // etiqueta de roupa: nome e código no corpo, só o código nas tiras
                      cortesMm(formato).slice(0, -1).map((topo, k, todos) => {
                        const altura = cortesMm(formato)[k + 1]! - topo;
                        const corpo = k === 0;
                        const c = conteudoSecao(k);
                        const preco = formatarPreco(i.preco);
                        return (
                          <div
                            key={k}
                            className={`etq-parte ${corpo ? 'etq-parte-corpo' : ''}`}
                            style={{
                              height: `${altura}mm`,
                              paddingTop: corpo ? `${furoMm}mm` : undefined,
                              '--maxh': `${Math.max(4, altura - (corpo ? furoMm + 14 : 5.4))}mm`,
                            } as CSSProperties}
                            data-secao={`${k + 1}/${todos.length}`}
                          >
                            {c.nome && <span className="etq-papel-nome">{i.nome}</span>}
                            {c.codigo && (
                              <div
                                className="etq-papel-cod"
                                dangerouslySetInnerHTML={{ __html: codigoSvg(i.barcode, { modulo: 2, altura: 40 }) }}
                              />
                            )}
                            {c.preco && preco && <span className="etq-papel-preco">{preco}</span>}
                          </div>
                        );
                      })
                    ) : (
                      <>
                        {mostrarNome && <span className="etq-papel-nome">{i.nome}</span>}
                        <div
                          className="etq-papel-cod"
                          dangerouslySetInnerHTML={{
                            __html: codigoSvg(i.barcode, { modulo: 2, altura: mostrarNome ? 46 : 60 }),
                          }}
                        />
                      </>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>

          <details className="etq-zpl">
            <summary>Ver o {linguagem.toUpperCase()} gerado</summary>
            <pre>{zpl}</pre>
          </details>
        </>
      )}

      {itens.length === 0 && !loading && (
        <p className="muted center-msg">
          Busque um produto acima, ou digite um que não está no catálogo, para começar a fila.
        </p>
      )}
    </main>
  );
}
