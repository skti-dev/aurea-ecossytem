import type { DiaSemana, Promocao, PromocaoInputEntrada, SituacaoPromocao } from "@aurea/contracts";
import type { Mudanca } from "../components/ConfirmarAlteracoesModal";
import { reaisParaTexto, textoParaCentavos } from "./dinheiro";

/**
 * Promoções no painel (agendamento/0044) — a lógica pura da tela: o formulário, a descrição leiga de cada promoção e o
 * diff de edição. Sem React, para a spec rodar em node.
 */

/** Ordem da semana na tela (segunda primeiro, como o lojista pensa) e o rótulo curto. */
export const DIAS_NA_TELA: { dia: DiaSemana; curto: string }[] = [
  { dia: "segunda", curto: "seg" },
  { dia: "terca", curto: "ter" },
  { dia: "quarta", curto: "qua" },
  { dia: "quinta", curto: "qui" },
  { dia: "sexta", curto: "sex" },
  { dia: "sabado", curto: "sáb" },
  { dia: "domingo", curto: "dom" }
];
export const DIAS_UTEIS: DiaSemana[] = ["segunda", "terca", "quarta", "quinta", "sexta"];
export const TODOS_OS_DIAS: DiaSemana[] = DIAS_NA_TELA.map((d) => d.dia);

export const ROTULO_SITUACAO: Record<SituacaoPromocao, string> = {
  agendada: "Agendada",
  valendo: "Valendo",
  encerrada: "Encerrada",
  pausada: "Pausada",
  // Sem o plano: guardada, não vale no agendar até voltar ao Premium.
  fora_do_plano: "Parada: fora do plano"
};

/** O que a tela coleta. Números como texto (o que o lojista digita); o servidor recebe centavos e inteiros. */
export interface FormPromocao {
  nome: string;
  tipo: "percentual" | "valor";
  percentual: string;
  valorReais: string;
  todos: boolean;
  servicoIds: string[];
  dataInicio: string;
  dataFim: string;
  diasSemana: DiaSemana[];
  comFaixa: boolean;
  horaInicio: string;
  horaFim: string;
}

export function formVazio(hoje: string): FormPromocao {
  return {
    nome: "",
    tipo: "percentual",
    percentual: "",
    valorReais: "",
    todos: true,
    servicoIds: [],
    dataInicio: hoje,
    dataFim: hoje,
    diasSemana: [...TODOS_OS_DIAS],
    comFaixa: false,
    horaInicio: "14:00",
    horaFim: "18:00"
  };
}

export function formDaPromocao(p: Promocao): FormPromocao {
  return {
    nome: p.nome,
    tipo: p.desconto.tipo,
    percentual: p.desconto.tipo === "percentual" ? String(p.desconto.valor) : "",
    valorReais: p.desconto.tipo === "valor" ? reaisParaTexto(p.desconto.centavos) : "",
    todos: p.todosServicos,
    servicoIds: [...p.servicoIds],
    dataInicio: p.dataInicio,
    dataFim: p.dataFim,
    diasSemana: [...p.diasSemana],
    comFaixa: p.faixa !== null,
    horaInicio: p.faixa?.inicio ?? "14:00",
    horaFim: p.faixa?.fim ?? "18:00"
  };
}

// 0050: a conversão de reais mora em `lib/dinheiro.ts` (a cortesia também usa); reexportada para quem já importa daqui.
export { textoParaCentavos };

/** O corpo do `POST`/`PUT`, na ordem da semana. A validação é do contrato (`erroDaPromocao`). */
export function inputDoForm(f: FormPromocao): PromocaoInputEntrada {
  return {
    nome: f.nome,
    desconto:
      f.tipo === "percentual"
        ? { tipo: "percentual", valor: f.percentual.trim() === "" ? Number.NaN : Number(f.percentual) }
        : { tipo: "valor", centavos: textoParaCentavos(f.valorReais) },
    servicos: f.todos ? { todos: true } : { todos: false, ids: [...f.servicoIds] },
    dataInicio: f.dataInicio,
    dataFim: f.dataFim,
    diasSemana: TODOS_OS_DIAS.filter((d) => f.diasSemana.includes(d)),
    faixa: f.comFaixa ? { inicio: f.horaInicio, fim: f.horaFim } : null
  };
}

export function emReais(centavos: number): string {
  return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function textoDesconto(d: Promocao["desconto"]): string {
  return d.tipo === "percentual" ? `${d.valor}% de desconto` : `${emReais(d.centavos)} de desconto`;
}

/** "2026-11-01" → "01/11/2026". */
export function dataBR(dia: string): string {
  const [a, m, d] = dia.split("-");
  return `${d}/${m}/${a}`;
}

export function textoPeriodo(p: Pick<Promocao, "dataInicio" | "dataFim">): string {
  return p.dataInicio === p.dataFim ? dataBR(p.dataInicio) : `${dataBR(p.dataInicio)} a ${dataBR(p.dataFim)}`;
}

export function textoDias(dias: readonly DiaSemana[]): string {
  const set = new Set(dias);
  if (TODOS_OS_DIAS.every((d) => set.has(d))) return "todos os dias";
  if (set.size === DIAS_UTEIS.length && DIAS_UTEIS.every((d) => set.has(d))) return "dias úteis";
  return DIAS_NA_TELA.filter((d) => set.has(d.dia))
    .map((d) => d.curto)
    .join(", ");
}

export function textoFaixa(faixa: Promocao["faixa"]): string {
  return faixa ? `das ${faixa.inicio} às ${faixa.fim}` : "o dia todo";
}

export function textoServicos(p: Pick<Promocao, "todosServicos" | "servicoIds">, nomes: Map<string, string>): string {
  if (p.todosServicos) return "Todos os serviços";
  const lista = p.servicoIds.map((id) => nomes.get(id)).filter((n): n is string => !!n);
  return lista.length ? lista.join(", ") : "Nenhum serviço";
}

/** A promoção numa linha leiga: "20% de desconto · Corte, Barba · 01/11/2026 a 30/11/2026 · ter, qua · das 14:00 às 16:00". */
export function descreverPromocao(p: Promocao, nomes: Map<string, string>): string {
  return [textoDesconto(p.desconto), textoServicos(p, nomes), textoPeriodo(p), textoDias(p.diasSemana), textoFaixa(p.faixa)].join(
    " · "
  );
}

/** O que muda entre a promoção salva e o formulário (para o modal de confirmação). */
export function diffPromocao(base: Promocao, f: FormPromocao, nomes: Map<string, string>): Mudanca[] {
  const out: Mudanca[] = [];
  const novo = inputDoForm(f);
  if (f.nome.trim() !== base.nome) out.push({ rotulo: "Nome", de: base.nome, para: f.nome.trim() });

  const descontoNovo =
    novo.desconto.tipo === "percentual"
      ? { tipo: "percentual" as const, valor: novo.desconto.valor }
      : { tipo: "valor" as const, centavos: novo.desconto.centavos };
  const de = textoDesconto(base.desconto);
  const para = textoDesconto(descontoNovo);
  if (de !== para) out.push({ rotulo: "Desconto", de, para });

  const servNovo = { todosServicos: f.todos, servicoIds: f.servicoIds };
  const sDe = textoServicos(base, nomes);
  const sPara = textoServicos(servNovo, nomes);
  if (sDe !== sPara) out.push({ rotulo: "Serviços", de: sDe, para: sPara });

  const pDe = textoPeriodo(base);
  const pPara = textoPeriodo({ dataInicio: f.dataInicio, dataFim: f.dataFim });
  if (pDe !== pPara) out.push({ rotulo: "Período", de: pDe, para: pPara });

  const dDe = textoDias(base.diasSemana);
  const dPara = textoDias(novo.diasSemana as DiaSemana[]);
  if (dDe !== dPara) out.push({ rotulo: "Dias", de: dDe, para: dPara });

  const fDe = textoFaixa(base.faixa);
  const fPara = textoFaixa(novo.faixa ?? null);
  if (fDe !== fPara) out.push({ rotulo: "Horário", de: fDe, para: fPara });
  return out;
}
