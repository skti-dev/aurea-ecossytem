import { atendimentosConflitam, type ItemReservaPainel } from "@aurea/contracts";
import type { HorarioSelecionavel } from "@aurea/ui";
import { minutosDoISO } from "./horario";

/**
 * O OUTRO item da reserva com que o horário `inicio` colide quando `item` é movido para lá, ou
 * `undefined` (0026 + 0049).
 *
 * É a regra do servidor (`ReagendarItemService`, 0022/0049), pela mesma função do contrato
 * (`atendimentosConflitam`): o fim é o início mais a duração CONGELADA do item (`servico.duracaoMin`
 * já é a do item, com os acréscimos da 0025), o intervalo é semiaberto (encostar não é sobrepor) e o
 * próprio item fica de fora — movê-lo dentro do horário atual vale. Sem a opção do estabelecimento,
 * conta qualquer profissional (o cliente é uma pessoa só); com ela (`permiteSimultaneo`, 0049), só o
 * MESMO profissional. `permiteSimultaneo` é obrigatório de propósito (AJ-6): quem chama decide, e
 * enquanto a config carrega passa `false`. A comparação é por instante (`Date.parse` do ISO com
 * offset), sem depender do fuso do navegador.
 *
 * Aqui é conveniência; a barreira continua sendo o `409 ITEM_CONFLITA_NA_RESERVA`.
 */
export function outroItemQueColide<
  T extends { id: string; inicio: string; fim: string; profissional: { id: string } }
>(
  inicio: string,
  item: { id: string; servico: { duracaoMin: number }; profissional: { id: string } },
  itens: T[],
  permiteSimultaneo: boolean
): T | undefined {
  const ini = Date.parse(inicio);
  const movido = {
    inicioMs: ini,
    fimMs: ini + item.servico.duracaoMin * 60_000,
    profissionalId: item.profissional.id
  };
  return itens.find(
    (outro) =>
      outro.id !== item.id &&
      atendimentosConflitam(
        movido,
        {
          inicioMs: Date.parse(outro.inicio),
          fimMs: Date.parse(outro.fim),
          profissionalId: outro.profissional.id
        },
        permiteSimultaneo
      )
  );
}

/** "Este cliente já tem Corte nesse horário". Serviço excluído chega sem nome (C9). */
export function textoColisao(outro: { servico: { nome: string } }): string {
  const nome = outro.servico.nome.trim() || "outro serviço";
  return `Este cliente já tem ${nome} nesse horário`;
}

/**
 * Os horários de um dia do reagendar, decorados (0004 + 0026):
 *
 * 1. no dia do item, o horário atual fica desabilitado e os anteriores viram "adiantar";
 * 2. por ÚLTIMO, o que colide com outro item da reserva fica apagado, sem destaque — a colisão
 *    prevalece sobre o "adiantar".
 *
 * ⚠️ `algumApagado` vem da COLISÃO, nunca de `desabilitado`: o horário atual também é
 * desabilitado, e o picker ainda trava tudo durante o envio. Derivar do `desabilitado` acenderia
 * o aviso "coincidem com outro serviço" num dia sem colisão nenhuma.
 */
export function decorarHorariosReagendar({
  horarios,
  item,
  itens,
  mesmoDiaDoAtual,
  inicioAtualMin,
  permiteSimultaneo
}: {
  horarios: HorarioSelecionavel[];
  item: ItemReservaPainel;
  itens: ItemReservaPainel[];
  mesmoDiaDoAtual: boolean;
  inicioAtualMin: number;
  /** 0049: a opção do estabelecimento (obrigatória; `false` enquanto a config carrega). */
  permiteSimultaneo: boolean;
}): { horarios: HorarioSelecionavel[]; algumApagado: boolean; algumDestacado: boolean } {
  let algumApagado = false;
  const decorados = horarios.map((h) => {
    let decorado = h;
    if (mesmoDiaDoAtual) {
      const min = minutosDoISO(h.chave);
      if (min === inicioAtualMin) decorado = { ...h, desabilitado: true };
      else if (min < inicioAtualMin)
        decorado = { ...h, destacado: true, titulo: "Adiantar para este horário" };
    }
    const colide = outroItemQueColide(h.chave, item, itens, permiteSimultaneo);
    if (colide) {
      algumApagado = true;
      decorado = { ...decorado, desabilitado: true, destacado: false, titulo: textoColisao(colide) };
    }
    return decorado;
  });
  return {
    horarios: decorados,
    algumApagado,
    algumDestacado: decorados.some((h) => h.destacado)
  };
}
