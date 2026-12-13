/**
 * Link da Agenda vindo do aviso por e-mail ao estabelecimento (agendamento/0032, D11):
 * `/agendamento/agenda?dia=AAAA-MM-DD&reserva=<uuid>`. Funções PURAS — o painel não tem teste de componente, então
 * a lógica que decide o dia, a janela consultada e quando abrir o detalhe mora aqui, testada.
 *
 * Nada aqui escolhe tenant: o id só é procurado na lista que a api já filtrou pelo tenant da sessão. Um id de outro
 * tenant simplesmente não é achado.
 */

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Além disso o `dia` do link é ignorado: um link legítimo aponta para perto de hoje (a janela vai até 365 dias). */
const MAX_DIAS_DE_HOJE = 400;
const DIA_MS = 24 * 60 * 60 * 1000;

export interface LinkAgenda {
  /** Data civil do estabelecimento, já validada. */
  dia?: string;
  reservaId?: string;
}

/** Meia-noite local de uma data civil, ou `null` se ela não existe (ex.: 2026-02-30). */
function meiaNoite(dia: string): Date | null {
  const [y, m, d] = dia.split("-").map(Number);
  const data = new Date(y!, m! - 1, d!);
  return data.getFullYear() === y && data.getMonth() === m! - 1 && data.getDate() === d ? data : null;
}

/** Dias (inteiros, no calendário local) de `hoje` até `dia` — negativo no passado. */
export function diasDeHoje(dia: string, hoje: Date): number {
  const alvo = meiaNoite(dia)!;
  const base = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  return Math.round((alvo.getTime() - base.getTime()) / DIA_MS);
}

/** Lê e valida os parâmetros; o que não passa é ignorado (nunca quebra a tela). */
export function lerLinkAgenda(params: URLSearchParams, hoje: Date): LinkAgenda {
  const out: LinkAgenda = {};
  const dia = params.get("dia");
  if (dia && DIA.test(dia) && meiaNoite(dia) && Math.abs(diasDeHoje(dia, hoje)) <= MAX_DIAS_DE_HOJE) {
    out.dia = dia;
  }
  const reserva = params.get("reserva");
  if (reserva && UUID.test(reserva)) out.reservaId = reserva;
  return out;
}

/**
 * Janela de dias a consultar para que o `dia` do link caiba nela. Com **1 dia de folga** em cada ponta: a janela é
 * contada em meias-noites do NAVEGADOR e o `dia` é civil do ESTABELECIMENTO — com o navegador a leste do fuso do
 * estabelecimento, uma reserva no fim da noite do último dia cairia fora (crítica, painel A2).
 */
export function janelaParaDia(
  dia: string,
  hoje: Date,
  base: { diasAntes: number; diasDepois: number }
): { diasAntes: number; diasDepois: number } {
  const diff = diasDeHoje(dia, hoje);
  return {
    diasAntes: Math.max(base.diasAntes, -diff + 1),
    diasDepois: Math.max(base.diasDepois, diff + 1)
  };
}

/**
 * O que fazer com a reserva pedida pelo link, dada a lista da janela-alvo:
 * - `"esperar"` enquanto a primeira resposta não chegou;
 * - `"abrir"` se ela está na lista;
 * - `"descartar"` na PRIMEIRA resposta que não a traz — um refetch posterior (trocar o profissional, "carregar
 *   mais", invalidar depois de reagendar) que a contenha não pode abrir a gaveta do nada (crítica, painel A3).
 */
export function resolverPendente(
  pendenteId: string,
  dados: { id: string }[] | undefined,
  buscando: boolean
): "abrir" | "descartar" | "esperar" {
  if (!dados || buscando) return "esperar";
  return dados.some((r) => r.id === pendenteId) ? "abrir" : "descartar";
}
