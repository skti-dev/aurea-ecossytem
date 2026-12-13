import { z } from "zod";
import { nomeExibivel } from "../../texto.js";
import { MAX_VALOR_CENTAVOS } from "./limites.js";
import { DataISO, DiaSemana, HoraMinuto } from "./primitivos.js";

/**
 * Promoções por serviço, data e hora (agendamento/0044, #212) — o primeiro recurso Premium (`RECURSOS_DE_PLANO.promocoes`,
 * core/0039).
 *
 * Uma promoção dá desconto (% ou valor fixo) nos itens cujo **início** cai no período de datas, num dos dias da semana
 * escolhidos e, se houver, na faixa de horário `[início, fim)` — tudo no fuso do estabelecimento. Promoções podem se
 * sobrepor: o item recebe a de **menor preço final** (empate: a mais antiga), nunca a soma.
 *
 * A regra é UMA função pura para os três usos (anotar os horários públicos, o selo do serviço e o desconto no hold), a
 * mesma garantia "oferta == revalidação" da 0025: o que o cliente vê no horário é o que o servidor recalcula ao
 * reservar.
 *
 * ⚠️ Este arquivo importa só de `primitivos.ts`, `limites.ts` e `texto.ts`, NUNCA do `index.ts` do módulo, que o
 * reexporta: um ciclo entre os dois, com `const` avaliada na carga, daria `ReferenceError`.
 */

/** Promoções por estabelecimento (as pausadas e as encerradas contam). */
export const LIMITE_PROMOCOES = 50;
/**
 * Piso do preço promocional: R$ 1,00 (ou o preço cheio, se for menor). Mantém o pagamento online possível — o Stripe
 * recusa cobrança abaixo de R$ 0,50.
 */
export const PISO_PRECO_PROMOCIONAL = 100;
export const MIN_PERCENTUAL_PROMOCAO = 1;
export const MAX_PERCENTUAL_PROMOCAO = 90;
/** Período máximo de uma promoção, contando o dia de início e o de fim. */
export const MAX_DIAS_PROMOCAO = 366;
/** Serviços escolhidos numa promoção (quem quer mais escolhe "todos"). */
export const MAX_SERVICOS_POR_PROMOCAO = 100;
export const MAX_NOME_PROMOCAO = 60;

export const TipoDesconto = z.enum(["percentual", "valor"]);
export type TipoDesconto = z.infer<typeof TipoDesconto>;

export const DescontoPromocao = z.discriminatedUnion("tipo", [
  z
    .object({
      tipo: z.literal("percentual"),
      valor: z
        .number()
        .int("Use um número inteiro de porcentagem.")
        .min(MIN_PERCENTUAL_PROMOCAO, "O desconto é de ao menos 1%.")
        .max(MAX_PERCENTUAL_PROMOCAO, "O desconto vai até 90%.")
    })
    .strict(),
  z
    .object({
      tipo: z.literal("valor"),
      centavos: z
        .number()
        .int()
        .min(100, "O desconto é de ao menos R$ 1,00.")
        .max(MAX_VALOR_CENTAVOS, "O desconto vai até R$ 1.000.000,00.")
    })
    .strict()
]);
export type DescontoPromocao = z.infer<typeof DescontoPromocao>;

export const ServicosDaPromocao = z.discriminatedUnion("todos", [
  z.object({ todos: z.literal(true) }).strict(),
  z
    .object({
      todos: z.literal(false),
      ids: z
        .array(z.string().uuid())
        .min(1, "Escolha ao menos um serviço.")
        .max(MAX_SERVICOS_POR_PROMOCAO, `No máximo ${MAX_SERVICOS_POR_PROMOCAO} serviços.`)
        .refine((ids) => new Set(ids).size === ids.length, "Serviço repetido.")
    })
    .strict()
]);
export type ServicosDaPromocao = z.infer<typeof ServicosDaPromocao>;

/** Faixa de horário local `[inicio, fim)`, no mesmo dia (não cruza a meia-noite). */
export const FaixaPromocao = z
  .object({ inicio: HoraMinuto, fim: HoraMinuto })
  .strict()
  .refine((f) => f.inicio < f.fim, {
    message: "O horário final precisa ser depois do inicial.",
    path: ["fim"]
  });
export type FaixaPromocao = z.infer<typeof FaixaPromocao>;

/** Dias entre dois dias civis válidos, contando os dois (`2026-11-01`..`2026-11-01` = 1). Aritmética UTC, sem fuso. */
export function diasNoPeriodo(de: string, ate: string): number {
  const ms = (d: string) => {
    const [a, m, dia] = d.split("-").map(Number);
    return Date.UTC(a!, m! - 1, dia!);
  };
  return Math.round((ms(ate) - ms(de)) / 86_400_000) + 1;
}

/** Entrada de criação/edição (painel). Estrita: um campo a mais é `400`. */
export const PromocaoInput = z
  .object({
    nome: nomeExibivel(1, MAX_NOME_PROMOCAO),
    desconto: DescontoPromocao,
    servicos: ServicosDaPromocao,
    dataInicio: DataISO,
    dataFim: DataISO,
    diasSemana: z
      .array(DiaSemana)
      .min(1, "Escolha ao menos um dia da semana.")
      .max(7)
      .refine((d) => new Set(d).size === d.length, "Dia da semana repetido."),
    faixa: FaixaPromocao.nullable()
  })
  .strict()
  .superRefine((p, ctx) => {
    // `DataISO` já garantiu o formato; só compara quando os dois são válidos.
    if (!DataISO.safeParse(p.dataInicio).success || !DataISO.safeParse(p.dataFim).success) return;
    if (p.dataFim < p.dataInicio) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "A data final precisa ser igual ou depois da inicial.",
        path: ["dataFim"]
      });
    } else if (diasNoPeriodo(p.dataInicio, p.dataFim) > MAX_DIAS_PROMOCAO) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `O período vai até ${MAX_DIAS_PROMOCAO} dias.`,
        path: ["dataFim"]
      });
    }
  });
export type PromocaoInput = z.infer<typeof PromocaoInput>;
export type PromocaoInputEntrada = z.input<typeof PromocaoInput>;

/**
 * `fora_do_plano` (agendamento/0044): o estabelecimento não tem mais o plano do recurso — a promoção fica guardada e NÃO
 * vale no agendar, qualquer que seja a data. Vem da api (só ela sabe o plano); a regra pura abaixo não a produz.
 */
export const SituacaoPromocao = z.enum(["agendada", "valendo", "encerrada", "pausada", "fora_do_plano"]);
export type SituacaoPromocao = z.infer<typeof SituacaoPromocao>;

/**
 * Uma promoção na visão do painel. `servicoIds` vem do vínculo (um serviço apagado some daqui pelo cascade);
 * `todosServicos` verdadeiro ignora a lista. Leitura tolerante: strings simples, sem revalidar as regras da escrita.
 */
export const Promocao = z.object({
  id: z.string().uuid(),
  nome: z.string(),
  desconto: DescontoPromocao,
  todosServicos: z.boolean(),
  servicoIds: z.array(z.string().uuid()),
  dataInicio: z.string(),
  dataFim: z.string(),
  diasSemana: z.array(DiaSemana),
  faixa: z.object({ inicio: z.string(), fim: z.string() }).nullable(),
  ativa: z.boolean(),
  situacao: SituacaoPromocao,
  criadaEm: z.string().datetime({ offset: true })
});
export type Promocao = z.infer<typeof Promocao>;

/**
 * Preço de um horário em promoção (0044), na resposta pública do `/slots`. Só valores: nunca o nome, o id, o desconto
 * nem as regras da promoção (exposição mínima).
 */
export const PrecoPromocional = z.object({
  valorCentavos: z.number().int().nonnegative(),
  valorCheioCentavos: z.number().int().nonnegative()
});
export type PrecoPromocional = z.infer<typeof PrecoPromocional>;

// ---------------------------------------------------------------------------
// A regra (pura)
// ---------------------------------------------------------------------------

/** O início de um item no fuso do estabelecimento. A api calcula do INSTANTE (nunca da string do cliente). */
export interface InicioLocal {
  /** Dia civil "YYYY-MM-DD". */
  dia: string;
  diaSemana: DiaSemana;
  /** "HH:mm". */
  hora: string;
}

/** O mínimo que a regra precisa de uma promoção (a api monta do banco; a tela, da resposta). */
export interface RegraPromocao {
  id: string;
  nome: string;
  desconto: DescontoPromocao;
  todosServicos: boolean;
  servicoIds: readonly string[];
  dataInicio: string;
  dataFim: string;
  diasSemana: readonly DiaSemana[];
  faixa: { inicio: string; fim: string } | null;
  ativa: boolean;
  /** ISO-8601 em UTC (`toISOString`): desempate pela mais antiga. */
  criadaEm: string;
}

function cobreServico(p: RegraPromocao, servicoId: string): boolean {
  return p.todosServicos || p.servicoIds.includes(servicoId);
}

/** A promoção vale para um item do serviço que começa em `inicio`? */
export function promocaoValeNoInicio(p: RegraPromocao, servicoId: string, inicio: InicioLocal): boolean {
  if (!p.ativa || !cobreServico(p, servicoId)) return false;
  if (inicio.dia < p.dataInicio || inicio.dia > p.dataFim) return false;
  if (!p.diasSemana.includes(inicio.diaSemana)) return false;
  if (p.faixa && (inicio.hora < p.faixa.inicio || inicio.hora >= p.faixa.fim)) return false;
  return true;
}

/**
 * Preço com o desconto, em centavos inteiros. Nunca abaixo de `min(valorCheio, PISO_PRECO_PROMOCIONAL)` nem acima do
 * cheio.
 */
export function aplicarDesconto(valorCheio: number, desconto: DescontoPromocao): number {
  const bruto =
    desconto.tipo === "percentual"
      ? Math.round((valorCheio * (100 - desconto.valor)) / 100)
      : valorCheio - desconto.centavos;
  const piso = Math.min(valorCheio, PISO_PRECO_PROMOCIONAL);
  return Math.min(valorCheio, Math.max(bruto, piso));
}

export interface PrecoComPromocao<P extends RegraPromocao = RegraPromocao> {
  valorCentavos: number;
  valorCheioCentavos: number;
  promocao: P;
}

/**
 * A promoção que dá o MENOR preço final ao item (D3), ou `null` se nenhuma vale ou se nenhuma muda o preço. Empate: a
 * mais antiga (`criadaEm`), depois o `id` — determinístico, para o horário e o hold escolherem a mesma.
 */
export function melhorPromocao<P extends RegraPromocao>(
  valorCheio: number,
  promocoes: readonly P[],
  servicoId: string,
  inicio: InicioLocal
): PrecoComPromocao<P> | null {
  let melhor: PrecoComPromocao<P> | null = null;
  for (const p of promocoes) {
    if (!promocaoValeNoInicio(p, servicoId, inicio)) continue;
    const valor = aplicarDesconto(valorCheio, p.desconto);
    if (valor >= valorCheio) continue;
    if (
      !melhor ||
      valor < melhor.valorCentavos ||
      (valor === melhor.valorCentavos &&
        (p.criadaEm < melhor.promocao.criadaEm ||
          (p.criadaEm === melhor.promocao.criadaEm && p.id < melhor.promocao.id)))
    ) {
      melhor = { valorCentavos: valor, valorCheioCentavos: valorCheio, promocao: p };
    }
  }
  return melhor;
}

const DIA_POR_INDICE: DiaSemana[] = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];

/** Dia da semana de um dia civil "YYYY-MM-DD" (âncora ao meio-dia UTC: sem fuso, sem DST). */
export function diaSemanaDoDia(dia: string): DiaSemana {
  const [a, m, d] = dia.split("-").map(Number);
  return DIA_POR_INDICE[new Date(Date.UTC(a!, m! - 1, d!, 12)).getUTCDay()]!;
}

function somarDias(dia: string, n: number): string {
  const [a, m, d] = dia.split("-").map(Number);
  return new Date(Date.UTC(a!, m! - 1, d! + n, 12)).toISOString().slice(0, 10);
}

/**
 * A promoção vale em ALGUM dia de `[de, ate]` para o serviço (ignora a faixa de horário)? É o selo "Promoção" da lista
 * de serviços: aproximação de vitrine — o preço de verdade é o do horário.
 */
export function promocaoValeNoPeriodo(p: RegraPromocao, servicoId: string, de: string, ate: string): boolean {
  if (!p.ativa || !cobreServico(p, servicoId) || p.diasSemana.length === 0) return false;
  const inicio = de > p.dataInicio ? de : p.dataInicio;
  const fim = ate < p.dataFim ? ate : p.dataFim;
  if (inicio > fim) return false;
  // Sete dias seguidos passam por todos os dias da semana.
  let dia = inicio;
  for (let i = 0; i < 7 && dia <= fim; i++, dia = somarDias(dia, 1)) {
    if (p.diasSemana.includes(diaSemanaDoDia(dia))) return true;
  }
  return false;
}

/** Situação para a tela, pelo dia civil de hoje no fuso do estabelecimento. */
export function situacaoDaPromocao(
  p: { ativa: boolean; dataInicio: string; dataFim: string },
  hoje: string
): SituacaoPromocao {
  if (!p.ativa) return "pausada";
  if (hoje < p.dataInicio) return "agendada";
  if (hoje > p.dataFim) return "encerrada";
  return "valendo";
}
