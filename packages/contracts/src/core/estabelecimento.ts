import { z } from "zod";
import { nomeExibivel } from "../texto.js";

/**
 * O nome do estabelecimento (core/0016) — usado pelo cadastro (`OnboardingInput`) e pela
 * alteração (`PUT /estabelecimento/nome`).
 *
 * É exibido ao público anônimo (a tela do `agendar`), vai no assunto e no corpo dos e-mails e nas
 * mensagens de WhatsApp. A regra (trim, sem quebras/controles/bidi/invisíveis, com letra ou
 * dígito) e o PORQUÊ de cada faixa proibida moram em `texto.ts` desde a agendamento/0020, que a
 * estendeu ao nome do consumidor-final: é UMA regra, não duas cópias da regex.
 */
export const NOME_ESTABELECIMENTO_MIN = 2;
export const NOME_ESTABELECIMENTO_MAX = 120;

export const NomeEstabelecimento = nomeExibivel(NOME_ESTABELECIMENTO_MIN, NOME_ESTABELECIMENTO_MAX);
export type NomeEstabelecimento = z.infer<typeof NomeEstabelecimento>;

/**
 * Corpo do `PUT /estabelecimento/nome`. `.strict()` é invariante 1, não asseio: o tenant sai da
 * SESSÃO (`withTenant`), e um `tenantId` no corpo tem de ser recusado, não ignorado em silêncio.
 */
export const AlterarNomeEstabelecimentoInput = z.object({ nome: NomeEstabelecimento }).strict();
export type AlterarNomeEstabelecimentoInput = z.infer<typeof AlterarNomeEstabelecimentoInput>;

/** O que o painel lê do próprio estabelecimento. O `slug` é só leitura: é o link já divulgado. */
export const Estabelecimento = z.object({
  nome: z.string(),
  slug: z.string()
});
export type Estabelecimento = z.infer<typeof Estabelecimento>;

/**
 * Histórico do nome (core/0040, #77a) — a resposta do `GET /estabelecimento/nome/historico`, só do DONO.
 *
 * As alterações mais recentes primeiro, até `ALTERACOES_NOME_NO_HISTORICO` (o teto de escrita é 10 por dia, então
 * isto cobre muito mais do que o uso normal produz). `temMais` diz se ficaram alterações mais antigas de fora.
 *
 * Exposição mínima: sem id da linha, sem `alteradoPor` (o `User.id`) e sem `tenantId`. O autor sai pelo NOME, lido na
 * hora e só do próprio tenant; `null` quando o usuário não existe mais (a coluna é solta, sem FK) — o painel escolhe o
 * rótulo. O `.strict()` documenta a forma; quem garante em runtime é a projeção explícita do service.
 */
export const ALTERACOES_NOME_NO_HISTORICO = 50;

export const AlteracaoNomeEstabelecimento = z
  .object({
    nomeAnterior: z.string(),
    nomeNovo: z.string(),
    alteradoPorNome: z.string().nullable(),
    criadoEm: z.string().datetime()
  })
  .strict();
export type AlteracaoNomeEstabelecimento = z.infer<typeof AlteracaoNomeEstabelecimento>;

export const HistoricoNomeEstabelecimento = z
  .object({
    itens: z.array(AlteracaoNomeEstabelecimento),
    temMais: z.boolean()
  })
  .strict();
export type HistoricoNomeEstabelecimento = z.infer<typeof HistoricoNomeEstabelecimento>;
