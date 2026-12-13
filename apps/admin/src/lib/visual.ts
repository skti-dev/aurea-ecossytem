import {
  MINUTOS_DESAFIO_ADMIN,
  limparTextoExibivel,
  type EstadoAssinatura,
  type ResultadoCobrancaSuspensao,
  type TenantAdminDetalhe
} from "@aurea/contracts";

/**
 * Lógica pura da repaginação do admin (core/0049). Fica aqui, sem DOM, porque a suíte do app roda em `node`: os
 * componentes só ligam estas funções a eventos e classes.
 *
 * ⚠️ Nada aqui busca dado: tudo recebe o que as leituras L1–L4 e G1 já devolveram (a exceção à invariante 1 não
 * alarga).
 */

// ── Iniciais ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Palavras de ligação que não viram inicial ("Barbearia do Zé" ⇒ "BZ"). Comparadas sem caixa. */
const LIGACAO = new Set(["de", "da", "do", "das", "dos", "e"]);

/**
 * As iniciais do quadrado ao lado de um nome. A primeira letra das duas primeiras palavras que não são de ligação; uma
 * palavra só ⇒ as duas primeiras letras dela; nada ⇒ "?". O nome passa por `limparTextoExibivel`, como a trilha já faz.
 */
export function iniciais(nome: string): string {
  const palavras = limparTextoExibivel(nome)
    .split(/\s+/)
    .filter((p) => p.length > 0 && !LIGACAO.has(p.toLocaleLowerCase("pt-BR")));
  if (palavras.length === 0) return "?";
  if (palavras.length === 1) return [...palavras[0]!].slice(0, 2).join("").toLocaleUpperCase("pt-BR");
  return (([...palavras[0]!][0] ?? "") + ([...palavras[1]!][0] ?? "")).toLocaleUpperCase("pt-BR");
}

// ── Números ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** O primeiro quadro do `NumeroRolante`: zeros no mesmo formato, para os dígitos rolarem até o valor (0048, C16). */
export function zerosDoMesmoFormato(valor: string): string {
  return valor.replace(/\d/g, "0");
}

/** A ordem fixa das fatias (a mesma dos números do Resumo). */
export const ORDEM_ESTADOS: readonly EstadoAssinatura[] = ["ativa", "em_teste", "em_graca", "vencida", "encerrada"];

export interface Fatia {
  estado: EstadoAssinatura;
  quantidade: number;
  fracao: number;
}

/** As fatias da barra de distribuição: só as com quantidade, na ordem fixa; total zero ⇒ nenhuma. */
export function fatiasDistribuicao(porEstado: Record<EstadoAssinatura, number>): Fatia[] {
  const total = ORDEM_ESTADOS.reduce((soma, e) => soma + Math.max(0, porEstado[e] ?? 0), 0);
  if (total <= 0) return [];
  return ORDEM_ESTADOS.filter((e) => (porEstado[e] ?? 0) > 0).map((estado) => ({
    estado,
    quantidade: porEstado[estado],
    fracao: porEstado[estado] / total
  }));
}

// ── Cobrança ──────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A cobrança pausada não acompanha o status do estabelecimento (core/0049 C14; critério da core/0050): suspenso com a
 * cobrança correndo, ou ativo com ela pausada — exatamente as linhas que a varredura da reconciliação converge
 * (`ReconciliarAssinaturasService`, `convergirCobrancas`).
 *
 * Desde a core/0050 quem diz "há cobrança no Stripe para pausar" é o `cobravelNoStripe` da L2 (id da assinatura ∧
 * espelho `ativa`), e não mais o estado "Ativa": o pagante em carência ou vencido, com o Stripe ainda retentando,
 * também acusa; o teste local e a linha do dev sem id do Stripe (#231) não.
 */
export function cobrancaForaDoStatus(detalhe: Pick<TenantAdminDetalhe, "status" | "cobranca">): boolean {
  if (!detalhe.cobranca?.cobravelNoStripe) return false;
  return (detalhe.status === "suspenso") !== detalhe.cobranca.cobrancaPausada;
}

/**
 * O que aconteceu com a cobrança no Stripe, para o toast da alavanca (core/0035). `null` = nada a dizer: a pausa já
 * estava certa, ou não há assinatura viva para pausar. Fonte única das frases (core/0050, crítica 7).
 */
export const FRASE_COBRANCA: Record<ResultadoCobrancaSuspensao, string | null> = {
  pausada: "Cobrança pausada no Stripe.",
  retomada: "Cobrança retomada no Stripe.",
  inalterada: null,
  sem_cobranca: null,
  pendente:
    "Não conseguimos falar com o Stripe agora; a cobrança será ajustada sozinha na próxima verificação."
};

type FraseDoToast = { tom: "sucesso" | "info"; texto: string };

/**
 * O toast da REPETIÇÃO da alavanca (core/0050, C4). O status não muda, então só o desfecho da cobrança importa — e aqui
 * `inalterada` e `sem_cobranca` têm o que dizer, porque a pessoa pediu justamente para acertar a cobrança.
 */
const FRASE_REPETICAO: Record<ResultadoCobrancaSuspensao, FraseDoToast> = {
  pausada: { tom: "sucesso", texto: "Cobrança pausada no Stripe." },
  retomada: { tom: "sucesso", texto: "Cobrança retomada no Stripe." },
  inalterada: { tom: "info", texto: "O Stripe já estava certo; o registro daqui foi atualizado." },
  // R5 da 0050: há casos em que nada converge (sem cliente no Stripe, `incomplete`, aplicação recusada).
  sem_cobranca: {
    tom: "info",
    texto:
      "O Stripe não tem assinatura cobrando este estabelecimento; nada a acertar por aqui. Se o aviso continuar, fale com o suporte técnico."
  },
  pendente: {
    tom: "info",
    texto: "Não conseguimos falar com o Stripe agora; a cobrança será ajustada sozinha na próxima verificação."
  }
};

export function fraseDaRepeticao(cobranca: ResultadoCobrancaSuspensao): FraseDoToast {
  return FRASE_REPETICAO[cobranca];
}

// ── Atalho "/" ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface TeclaParaBusca {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  defaultPrevented: boolean;
  alvo: { tagName?: string; isContentEditable?: boolean } | null;
}

const CAMPOS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/** "/" leva à busca (C13), menos com modificador, com a tecla já usada, ou digitando num campo. */
export function deveFocarBusca(e: TeclaParaBusca): boolean {
  if (e.key !== "/" || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return false;
  if (!e.alvo) return true;
  if (e.alvo.isContentEditable) return false;
  return !CAMPOS.has((e.alvo.tagName ?? "").toUpperCase());
}

// ── Trilha por dia ────────────────────────────────────────────────────────────────────────────────────────────────

export interface GrupoDoDia<T> {
  chave: string;
  rotulo: string;
  itens: T[];
}

const doisDigitos = (n: number) => String(n).padStart(2, "0");
const chaveDoDia = (d: Date) => `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;
const diaMes = (d: Date) => `${doisDigitos(d.getDate())}/${doisDigitos(d.getMonth() + 1)}`;

function rotuloDoDia(d: Date, agora: Date): string {
  const hoje = chaveDoDia(agora);
  // "Ontem" é o dia de calendário anterior, não 24 h atrás: assim a virada do horário de verão não erra.
  const ontem = chaveDoDia(new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() - 1));
  const chave = chaveDoDia(d);
  if (chave === hoje) return `Hoje · ${diaMes(d)}`;
  if (chave === ontem) return `Ontem · ${diaMes(d)}`;
  if (d.getFullYear() !== agora.getFullYear()) return `${diaMes(d)}/${d.getFullYear()}`;
  const semana = d.toLocaleDateString("pt-BR", { weekday: "short" });
  return `${semana}, ${diaMes(d)}`;
}

/**
 * Agrupa a trilha pelo dia LOCAL do navegador (C16, R5), preservando a ordem de chegada (a api manda do mais novo ao
 * mais velho). Dois grupos do mesmo dia só existem se a ordem de chegada os separar.
 */
export function agruparPorDia<T extends { criadoEm: Date }>(itens: T[], agora: Date): GrupoDoDia<T>[] {
  const grupos: GrupoDoDia<T>[] = [];
  for (const item of itens) {
    const chave = chaveDoDia(item.criadoEm);
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.chave === chave) {
      ultimo.itens.push(item);
    } else {
      grupos.push({ chave, rotulo: rotuloDoDia(item.criadoEm, agora), itens: [item] });
    }
  }
  return grupos;
}

/** A hora da linha da trilha, `HH:mm` local. */
export function horaLocal(d: Date): string {
  return `${doisDigitos(d.getHours())}:${doisDigitos(d.getMinutes())}`;
}

// ── Desafio do login ──────────────────────────────────────────────────────────────────────────────────────────────

/** Folga para o anel nunca prometer tempo que o servidor não dá (C20, R7). */
const FOLGA_MS = 10_000;

/**
 * O prazo que o anel mostra, contado de quando a resposta da senha chegou (`recebidoEmMs`, relógio do aparelho) e
 * terminando 10 s antes do servidor. Só informa: quem decide se expirou é a api.
 */
export function prazoDoDesafio(recebidoEmMs: number): { expiraEm: string; totalMs: number } {
  const totalMs = MINUTOS_DESAFIO_ADMIN * 60_000 - FOLGA_MS;
  return { expiraEm: new Date(recebidoEmMs + totalMs).toISOString(), totalMs };
}

// ── Código em seis caixas ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * O valor das seis caixas: sempre 6 posições, a vazia é um espaço ("12 456"). Assim apagar uma caixa do meio não
 * desloca as outras (crítica 2).
 */
export const CODIGO_VAZIO = "      ";
const TAMANHO = 6;

export const codigoCompleto = (v: string): boolean => /^\d{6}$/.test(v);
export const codigoParaEnvio = (v: string): string => v.replace(/\s/g, "");

function normalizar(v: string): string[] {
  const casas = [...v.slice(0, TAMANHO)].map((c) => (/\d/.test(c) ? c : " "));
  while (casas.length < TAMANHO) casas.push(" ");
  return casas;
}

/**
 * O que acontece quando a caixa `indice` recebe `entrada` (o `value` novo do input, ou o texto colado).
 * - sem dígito ⇒ esvazia a posição (o foco fica);
 * - troca (só digitando, nunca colando): a caixa tinha `d` e chegaram dois dígitos com um igual a `d` ⇒ grava o outro;
 * - um dígito ⇒ grava e avança;
 * - vários (colar, preenchimento automático) ⇒ grava a partir da caixa até a 6ª e corta o resto.
 */
export function aplicarDigitos(
  atual: string,
  indice: number,
  entrada: string,
  colando = false
): { valor: string; foco: number } {
  const casas = normalizar(atual);
  const i = Math.min(Math.max(indice, 0), TAMANHO - 1);
  const digitos = [...entrada].filter((c) => /\d/.test(c));

  if (digitos.length === 0) {
    // Letra sozinha numa caixa cheia não apaga nada: só a entrada vazia (o usuário apagou) esvazia.
    if (entrada.length > 0) return { valor: casas.join(""), foco: i };
    casas[i] = " ";
    return { valor: casas.join(""), foco: i };
  }

  const antigo = casas[i]!;
  if (!colando && digitos.length === 2 && antigo !== " " && digitos.includes(antigo)) {
    const pos = digitos.indexOf(antigo);
    casas[i] = digitos[pos === 0 ? 1 : 0]!;
    return { valor: casas.join(""), foco: Math.min(i + 1, TAMANHO - 1) };
  }

  let j = i;
  for (const d of digitos) {
    if (j >= TAMANHO) break;
    casas[j] = d;
    j += 1;
  }
  return { valor: casas.join(""), foco: Math.min(j, TAMANHO - 1) };
}

/** Backspace: caixa cheia ⇒ esvazia ela; vazia ⇒ esvazia a anterior e vai para ela. */
export function apagarParaTras(atual: string, indice: number): { valor: string; foco: number } {
  const casas = normalizar(atual);
  const i = Math.min(Math.max(indice, 0), TAMANHO - 1);
  if (casas[i] !== " ") {
    casas[i] = " ";
    return { valor: casas.join(""), foco: i };
  }
  if (i === 0) return { valor: casas.join(""), foco: 0 };
  casas[i - 1] = " ";
  return { valor: casas.join(""), foco: i - 1 };
}
