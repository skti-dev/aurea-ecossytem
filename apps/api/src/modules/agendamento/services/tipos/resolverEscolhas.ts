import {
  MAX_DURACAO_MIN,
  MAX_VALOR_CENTAVOS,
  type Escolha,
  type ObservacaoEscolhida
} from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import type { VinculoLido } from "./selectTiposDoServico";

/** O serviço como o hold e o motor o leem: base + vínculos (`tiposDoServicoSelect`). */
export interface ServicoComTipos {
  duracaoMin: number;
  valorCentavos: number;
  tipos: VinculoLido[];
}

export interface EscolhaResolvida {
  /** Cópia congelada, na ordem do vínculo e, dentro dele, da opção. Só tipos com escolha. */
  escolhas: Escolha[];
  /** Duração do item: base + acréscimos. */
  duracaoMin: number;
  /** Valor do item: base + acréscimos. */
  valorCentavos: number;
}

const OPCAO_INVALIDA = "Uma das opções escolhidas não vale para este serviço.";
const OBSERVACAO_INVALIDA = "Uma das observações não vale para as opções escolhidas.";

/**
 * O que fazer com as observações (0025, C14). SEM padrão, de propósito (A-2/G-1 da validação): quem
 * chama diz. O hold confere (`conferir: true`, com o que veio — `[]` sem o campo); o motor não
 * confere, porque a observação não muda a duração e a consulta de horários não carrega texto.
 */
export type RegraObservacoes =
  | { conferir: true; observacoes: readonly ObservacaoEscolhida[] }
  | { conferir: false };

/**
 * Valida a escolha do consumidor e calcula duração e valor do item (0025). Função PURA — o hold e o
 * motor a chamam com o serviço que já leram, e as duas pontas chegam à mesma conta (a oferta de
 * horários e a revalidação no hold batem no mesmo instante de slot).
 *
 * ⚠️ Roda SEMPRE, inclusive com `opcaoIds` vazio: é aqui que o tipo OBRIGATÓRIO é garantido. Um
 * curto-circuito para "sem ids" deixava um `hold` sem `opcoes` reservar um serviço de tipo
 * obrigatório pelo preço e pela duração base (achado S1 do invariantes-guard da 0025).
 *
 * INVARIANTE 1: confere de novo `tipo.tenantId` e `opcao.tenantId`, por cima do `where` do select.
 * INVARIANTE 3: só ids chegam do cliente; preço e duração saem daqui. Id inexistente e id de outro
 * estabelecimento recebem a MESMA resposta (sem oráculo).
 */
export function resolverEscolhas(
  tenantId: string,
  servico: ServicoComTipos,
  opcaoIds: readonly string[],
  regraObservacoes: RegraObservacoes
): EscolhaResolvida {
  if (new Set(opcaoIds).size !== opcaoIds.length) {
    throw new AppError(OPCAO_INVALIDA, 400, "OPCAO_INVALIDA");
  }

  const vinculos = servico.tipos.filter((v) => v.tipo.tenantId === tenantId);

  // Pertença: cada id numa opção de um tipo vinculado a ESTE serviço, NESTE estabelecimento.
  const donoDaOpcao = new Map<string, number>();
  vinculos.forEach((v, i) => {
    for (const o of v.tipo.opcoes) {
      if (o.tenantId === tenantId) donoDaOpcao.set(o.id, i);
    }
  });
  for (const id of opcaoIds) {
    if (!donoDaOpcao.has(id)) {
      throw new AppError(OPCAO_INVALIDA, 400, "OPCAO_INVALIDA");
    }
  }

  const escolhidas = new Set(opcaoIds);

  // 0025 (C14) — observações, DEPOIS das regras de pertença (C7). Cada uma é de uma opção escolhida
  // NESTE item, sem repetir, e a opção tem o modo ligado.
  const textoDa = new Map<string, string>();
  if (regraObservacoes.conferir) {
    const modoDa = new Map<string, string>();
    for (const v of vinculos) for (const o of v.tipo.opcoes) modoDa.set(o.id, o.observacao);
    for (const { opcaoId, texto } of regraObservacoes.observacoes) {
      if (textoDa.has(opcaoId) || !escolhidas.has(opcaoId) || modoDa.get(opcaoId) === "desligada") {
        throw new AppError(OBSERVACAO_INVALIDA, 400, "OBSERVACAO_INVALIDA");
      }
      textoDa.set(opcaoId, texto);
    }
  }

  const escolhas: Escolha[] = [];
  let duracaoMin = servico.duracaoMin;
  let valorCentavos = servico.valorCentavos;

  for (const v of vinculos) {
    const doTipo = v.tipo.opcoes.filter((o) => o.tenantId === tenantId && escolhidas.has(o.id));

    if (!v.tipo.multipla && doTipo.length > 1) {
      throw new AppError(`Escolha só uma opção em ${v.tipo.nome}.`, 400, "OPCAO_UNICA");
    }
    if (v.obrigatorio && doTipo.length === 0) {
      throw new AppError(`Escolha ${v.tipo.nome}.`, 400, "OPCAO_OBRIGATORIA");
    }
    if (doTipo.length === 0) continue;

    if (regraObservacoes.conferir) {
      const semTexto = doTipo.find((o) => o.observacao === "obrigatoria" && !textoDa.has(o.id));
      if (semTexto) {
        throw new AppError(
          `Escreva a observação de ${semTexto.nome}.`,
          400,
          "OBSERVACAO_OBRIGATORIA"
        );
      }
    }

    escolhas.push({
      tipo: v.tipo.nome,
      opcoes: doTipo.map((o) => {
        const observacao = textoDa.get(o.id);
        return {
          nome: o.nome,
          acrescimoCentavos: o.acrescimoCentavos,
          acrescimoMin: o.acrescimoMin,
          ...(observacao ? { observacao } : {})
        };
      })
    });
    for (const o of doTipo) {
      duracaoMin += o.acrescimoMin;
      valorCentavos += o.acrescimoCentavos;
    }
  }

  // Tetos por item (guard A-S3): iguais no motor e no hold, para a oferta não mostrar horário que
  // o hold recusaria. Com eles, cinco itens cabem no `Int` de 32 bits (5 × 10⁸ < 2³¹).
  if (duracaoMin > MAX_DURACAO_MIN || valorCentavos > MAX_VALOR_CENTAVOS) {
    throw new AppError(
      "Com essas opções o serviço passa do tempo ou do valor máximo. Escolha menos opções.",
      422,
      "OPCOES_EXCEDEM_LIMITE"
    );
  }

  return { escolhas, duracaoMin, valorCentavos };
}
