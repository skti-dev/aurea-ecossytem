import type { Prisma } from "@prisma/client";
import {
  situacaoDaPromocao,
  type DescontoPromocao,
  type DiaSemana,
  type Promocao,
  type PromocaoInput,
  type RegraPromocao
} from "@aurea/contracts";

/**
 * Leitura e escrita de uma promoção (agendamento/0044) — só formas, nenhuma consulta. Quem toca as tabelas é o CRUD
 * desta pasta e o `PromocoesVigentesService` (lista fechada em `promocoes.gate.spec.ts`).
 *
 * INVARIANTE 1: o vínculo com os serviços é lido com `tenantId` também (padrão `tiposDoServicoSelect`).
 */
export function promocaoSelect(tenantId: string) {
  return {
    id: true,
    nome: true,
    tipoDesconto: true,
    desconto: true,
    todosServicos: true,
    dataInicio: true,
    dataFim: true,
    diasSemana: true,
    horaInicio: true,
    horaFim: true,
    ativa: true,
    createdAt: true,
    servicos: { where: { tenantId }, select: { servicoId: true } }
  } satisfies Prisma.PromocaoSelect;
}

export type PromocaoLida = Prisma.PromocaoGetPayload<{ select: ReturnType<typeof promocaoSelect> }>;

/** Campos da linha a partir da entrada validada (sem `tenantId` nem os vínculos). */
export function dadosDaPromocao(input: PromocaoInput) {
  return {
    nome: input.nome,
    tipoDesconto: input.desconto.tipo,
    desconto: input.desconto.tipo === "percentual" ? input.desconto.valor : input.desconto.centavos,
    todosServicos: input.servicos.todos,
    dataInicio: input.dataInicio,
    dataFim: input.dataFim,
    diasSemana: input.diasSemana,
    horaInicio: input.faixa?.inicio ?? null,
    horaFim: input.faixa?.fim ?? null
  };
}

/** Os ids de serviço da entrada (vazio quando vale para todos). */
export function servicoIdsDaEntrada(input: PromocaoInput): string[] {
  return input.servicos.todos ? [] : input.servicos.ids;
}

function descontoDaLinha(p: Pick<PromocaoLida, "tipoDesconto" | "desconto">): DescontoPromocao {
  return p.tipoDesconto === "percentual"
    ? { tipo: "percentual", valor: p.desconto }
    : { tipo: "valor", centavos: p.desconto };
}

/** A linha na forma que a regra pura (`melhorPromocao`, `promocaoValeNoPeriodo`) usa. */
export function regraDaLinha(p: PromocaoLida): RegraPromocao {
  return {
    id: p.id,
    nome: p.nome,
    desconto: descontoDaLinha(p),
    todosServicos: p.todosServicos,
    servicoIds: p.servicos.map((s) => s.servicoId),
    dataInicio: p.dataInicio,
    dataFim: p.dataFim,
    diasSemana: p.diasSemana as DiaSemana[],
    faixa: p.horaInicio && p.horaFim ? { inicio: p.horaInicio, fim: p.horaFim } : null,
    ativa: p.ativa,
    criadaEm: p.createdAt.toISOString()
  };
}

/**
 * A linha na visão do painel, com a situação pelo dia de hoje no fuso do tenant. Sem o plano do recurso
 * (`liberado = false`), a situação é `fora_do_plano`, qualquer que seja a data: a promoção está guardada e NÃO vale no
 * agendar — a tela não pode dizer "Valendo".
 */
export function mapPromocao(p: PromocaoLida, hoje: string, liberado = true): Promocao {
  const r = regraDaLinha(p);
  return {
    id: r.id,
    nome: r.nome,
    desconto: r.desconto,
    todosServicos: r.todosServicos,
    servicoIds: [...r.servicoIds],
    dataInicio: r.dataInicio,
    dataFim: r.dataFim,
    diasSemana: [...r.diasSemana],
    faixa: r.faixa,
    ativa: r.ativa,
    situacao: liberado ? situacaoDaPromocao(r, hoje) : "fora_do_plano",
    criadaEm: r.criadaEm
  };
}
