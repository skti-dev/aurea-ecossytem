import type { ContaRecebimento } from "@prisma/client";
import {
  derivarEstadoContaRecebimento,
  podeCobrar,
  type ContaRecebimentoPainel,
  type EntradaEstadoContaRecebimento,
  type EstadoContaRecebimento
} from "@aurea/contracts";

/**
 * A entrada da função pura a partir da linha (plan T3). `desconectada` junta as duas marcas: para
 * o lojista, perder o acesso por evento ou por releitura é o mesmo estado (não dá para cobrar, é
 * preciso reconectar); para o sistema, só `desconectadaEm` é terminal.
 */
/**
 * Os campos da linha que decidem o estado (core/0043): quem só precisa do estado — a área administrativa —
 * lê estes com `select` explícito, sem trazer a verificação financeira do titular para a memória.
 */
export type LinhaDoEstado = Pick<
  ContaRecebimento,
  | "desconectadaEm"
  | "semAcessoDesde"
  | "recusada"
  | "cadastroEnviado"
  | "cobrancasHabilitadas"
  | "pendenciasAbertas"
>;

export function entradaDaLinha(linha: LinhaDoEstado): EntradaEstadoContaRecebimento {
  return {
    desconectada: linha.desconectadaEm !== null || linha.semAcessoDesde !== null,
    recusada: linha.recusada,
    cadastroEnviado: linha.cadastroEnviado,
    cobrancasHabilitadas: linha.cobrancasHabilitadas,
    pendenciasAbertas: linha.pendenciasAbertas
  };
}

export function estadoDaLinha(linha: LinhaDoEstado | null): EstadoContaRecebimento {
  return derivarEstadoContaRecebimento(linha ? entradaDaLinha(linha) : null);
}

/**
 * O que atravessa a borda em `GET /recebimentos`. Exposição mínima, em duas camadas:
 *
 * - nunca sai `acct_…`, código de pendência ou qualquer id;
 * - os `detalhes` (repasses, Pix, pendências, prazo) são o estado de verificação financeira do
 *   TITULAR e saem **só para o dono**. O operador precisa saber se dá para cobrar, não quantas
 *   pendências de cadastro o dono tem (ajuste 4 da superfície no `invariantes-guard`).
 */
export function projetarContaRecebimento(
  linha: ContaRecebimento | null,
  dono: boolean,
  /** core/0041: já decidido pelo chamador (dono, vínculo configurado, regra com a porta). */
  podeVincular = false
): ContaRecebimentoPainel {
  const estado = estadoDaLinha(linha);

  return {
    estado,
    podeCobrar: podeCobrar(estado),
    detalhes:
      dono && linha
        ? {
            repassesHabilitados: linha.repassesHabilitados,
            pixAtivo: linha.pixAtivo,
            pendenciasAbertas: linha.pendenciasAbertas,
            prazoPendencias: linha.prazoPendencias?.toISOString() ?? null,
            sincronizadoEm: linha.sincronizadoEm?.toISOString() ?? null
          }
        : null,
    // core/0041: de onde veio a conta. Não é dado financeiro; sai para todos os papéis.
    origem: linha?.origem ?? null,
    podeVincular: dono && podeVincular
  };
}
