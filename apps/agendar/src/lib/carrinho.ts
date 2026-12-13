import { atendimentosConflitam } from "@aurea/contracts";
import { diaLongo, horaLocalISO } from "./format";

/**
 * Um atendimento já escolhido no carrinho (0022). `inicio` e `fim` são os ISO do SLOT que o
 * servidor mandou, com o offset do fuso do tenant: o `fim` vem pronto do motor (calculado em
 * instante real), então nada aqui faz conta de hora local.
 */
export interface Atendimento {
  servico: { nome: string };
  /** 0049: o profissional do item — decide o conflito quando o estabelecimento permite atendimentos simultâneos. */
  profissional: { id: string };
  inicio: string;
  fim: string;
}

/**
 * O item do carrinho com que o horário `[inicio, fim)` do `profissional` colide, ou `undefined` (0022 + 0049).
 *
 * Sem a opção do estabelecimento, o carrinho é de UMA pessoa: colide com QUALQUER profissional (0022). Com ela
 * (`permiteSimultaneo`, 0049), só com o MESMO profissional. Encostar (fim === início) não é sobrepor. A comparação é
 * por instante (`Date.parse` do ISO com offset), então não depende do fuso do navegador. É a mesma função que o
 * servidor aplica no hold (`atendimentosConflitam`, do contrato), onde ela é a barreira real.
 */
export function itemQueColide<T extends Atendimento>(
  horario: { inicio: string; fim: string; profissional: { id: string } },
  itens: T[],
  permiteSimultaneo: boolean
): T | undefined {
  const novo = {
    inicioMs: Date.parse(horario.inicio),
    fimMs: Date.parse(horario.fim),
    profissionalId: horario.profissional.id
  };
  return itens.find((item) =>
    atendimentosConflitam(
      novo,
      { inicioMs: Date.parse(item.inicio), fimMs: Date.parse(item.fim), profissionalId: item.profissional.id },
      permiteSimultaneo
    )
  );
}

/**
 * "para sex., 10 de jul. - 14:00 às 14:30": o dia no formato do carrinho e as horas do próprio
 * slot. A tela põe "Você já tem **Corte**" antes.
 */
export function quandoDoItem(item: Atendimento): string {
  return `para ${diaLongo(item.inicio.slice(0, 10))} - ${horaLocalISO(item.inicio)} às ${horaLocalISO(
    item.fim
  )}`;
}
