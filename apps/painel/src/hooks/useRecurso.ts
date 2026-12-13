import {
  estadoLiberado,
  NOME_PLANO,
  RECURSOS_DE_PLANO,
  recursoLiberado,
  type AssinaturaPainel,
  type PlanoKey,
  type RecursoPlano
} from "@aurea/contracts";
import { useAssinatura, usePlanos } from "./useAssinatura";

export interface SituacaoRecurso {
  /** O recurso vale agora. Carregando ou com erro ⇒ `false` (o portão da api é a verdade). */
  liberado: boolean;
  /** O módulo está liberado (a assinatura vale). Sem isso a conversa é a do bloqueio, não a de plano. */
  moduloLiberado: boolean;
  carregando: boolean;
  planoMinimo: PlanoKey;
  /** Nome do plano mínimo como o catálogo o chama; sem catálogo, o nome padrão. */
  nomePlanoMinimo: string;
  assinatura: AssinaturaPainel | undefined;
}

/**
 * O recurso de plano vale para este estabelecimento? (core/0039)
 *
 * Mesma regra da api (`recursoLiberado` em `@aurea/contracts`), sobre o `GET /assinatura` que já
 * traz `estado` e `planoKey`. O painel só decide que PORTA mostrar; quem barra é o `portaoRecurso`.
 */
export function useRecurso(recurso: RecursoPlano): SituacaoRecurso {
  const { data: assinatura, isLoading } = useAssinatura();
  const { data: planos } = usePlanos();
  const { planoMinimo } = RECURSOS_DE_PLANO[recurso];

  const nomePlanoMinimo =
    planos?.find((p) => p.key === planoMinimo)?.nome ?? NOME_PLANO[planoMinimo];

  return {
    liberado: assinatura ? recursoLiberado(assinatura, recurso) : false,
    moduloLiberado: assinatura ? estadoLiberado(assinatura.estado) : false,
    carregando: isLoading,
    planoMinimo,
    nomePlanoMinimo,
    assinatura
  };
}
