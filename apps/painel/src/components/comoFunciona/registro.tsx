import type { ComponentType } from "react";
import type { RecursoPlano } from "@aurea/contracts";
import { MiniaturaCriarPromocao, MiniaturaPrecoNoLink, MiniaturaTardeCheia } from "./MiniaturasPromocoes";
import { MiniaturaEmailDoLembrete, MiniaturaEscolherLembretes, MiniaturaMenosFaltas } from "./MiniaturasLembretes";

/**
 * Demos do "Como funciona" por recurso de plano (core/0053, D2). Cada passo é uma miniatura desenhada + uma frase
 * curta em linguagem leiga. O título do passo vai para o `ProgressoPassos`, que usa o título como `key`: precisam ser
 * ÚNICOS dentro do recurso (teste trava).
 *
 * ⚠️ O demo descreve a função. Quem muda o recurso revisa o demo dele, senão ele vira promessa falsa.
 */
export interface PassoDemo {
  titulo: string;
  texto: string;
  Miniatura: ComponentType;
}

export const DEMOS_DE_RECURSO: Partial<Record<RecursoPlano, PassoDemo[]>> = {
  promocoes: [
    {
      titulo: "Crie a promoção",
      texto: "Escolha o desconto, os serviços, os dias da semana e o horário em que ele vale.",
      Miniatura: MiniaturaCriarPromocao
    },
    {
      titulo: "O cliente vê no link",
      texto: "No seu link de agendamento, o horário em promoção mostra o preço com desconto ao lado do preço cheio.",
      Miniatura: MiniaturaPrecoNoLink
    },
    {
      titulo: "A agenda enche",
      texto: "Use nos horários que costumam ficar vazios e traga clientes para eles.",
      Miniatura: MiniaturaTardeCheia
    }
  ],
  // agendamento/0054: só e-mail (o WhatsApp ainda não existe).
  lembretes: [
    {
      titulo: "Escolha quando avisar",
      texto: "Até 3 lembretes, em horas ou minutos antes do horário — por exemplo, um dia antes e duas horas antes.",
      Miniatura: MiniaturaEscolherLembretes
    },
    {
      titulo: "O cliente recebe o e-mail",
      texto: "Na hora certa, o cliente recebe um e-mail com o serviço, o dia e o horário marcados.",
      Miniatura: MiniaturaEmailDoLembrete
    },
    {
      titulo: "Menos faltas",
      texto: "Quem é lembrado não esquece: menos horário vazio por esquecimento na sua agenda.",
      Miniatura: MiniaturaMenosFaltas
    }
  ]
};

/** O recurso tem demo cadastrado? Sem demo, o convite segue sem o botão "Como funciona" (C3). */
export function temDemo(recurso: RecursoPlano): boolean {
  return (DEMOS_DE_RECURSO[recurso]?.length ?? 0) > 0;
}

/** Navegação do demo, presa aos limites: nunca antes do primeiro nem depois do último passo. */
export function passoSeguinte(atual: number, total: number): number {
  return Math.min(atual + 1, Math.max(total - 1, 0));
}

export function passoAnterior(atual: number): number {
  return Math.max(atual - 1, 0);
}
