import { z } from "zod";
import { nomeExibivel, textoExibivel } from "../../texto.js";
import { MAX_VALOR_CENTAVOS } from "./limites.js";

/**
 * Tipos que complementam o serviço (agendamento/0025).
 *
 * - **Tipo** ("Cor"): uma pergunta cadastrada UMA vez no estabelecimento e vinculada a vários
 *   serviços. A forma de escolha (uma opção ou várias) é do tipo — é a natureza da pergunta.
 * - **Opção** ("Loiro"): uma resposta possível, com acréscimo de preço e de duração. Na tela é
 *   "opção", não "valor": no painel "valor" já quer dizer preço.
 * - **Vínculo** (serviço × tipo): carrega o `obrigatorio`, porque a mesma "Cor" pode ser
 *   obrigatória em "Pintar" e opcional em "Corte".
 * - **Escolha** ("Cor: Loiro"): a cópia CONGELADA na reserva, com nomes e acréscimos.
 *
 * ⚠️ Este arquivo importa só de `limites.ts` e de `texto.ts`, NUNCA do `index.ts` do módulo, que
 * o reexporta: um ciclo entre os dois, com `const` avaliada na carga, daria `ReferenceError`.
 *
 * Os nomes de tipo e de opção são texto do LOJISTA que vai para o corpo de e-mails em texto puro,
 * que podem ir a terceiros (#96). Por isso usam a regra dura de `nomeExibivel`: sem quebra de
 * linha, sem controle bidirecional, sem invisível.
 */

/** Tipos por estabelecimento. */
export const MAX_TIPOS = 50;
/** Opções por tipo. */
export const MAX_OPCOES_POR_TIPO = 20;
/** Tipos vinculados a um serviço. */
export const MAX_TIPOS_POR_SERVICO = 5;
/** Opções escolhidas num item da reserva (anti-abuso da superfície pública). */
export const MAX_OPCOES_POR_ITEM = 20;
/** Acréscimo de duração de uma opção: 8 h. A soma no item ainda passa pelo `MAX_DURACAO_MIN`. */
export const MAX_ACRESCIMO_MIN = 480;
/**
 * Teto da string `opcoes` na query de horários, conferido ANTES do `split`: 20 uuids (36 cada)
 * com 19 vírgulas dão 739 caracteres.
 */
export const MAX_OPCOES_QUERY_CARACTERES = 800;
/** Tamanho da observação que o cliente escreve numa opção (0025, C13). */
export const MAX_OBSERVACAO = 200;

/**
 * Modo da observação de uma opção (0025, C12): o estabelecimento libera um campo de texto para quem
 * escolhe a opção ("Colorido" → escreva as cores). Padrão: desligada.
 */
export const ModoObservacao = z.enum(["desligada", "opcional", "obrigatoria"]);
export type ModoObservacao = z.infer<typeof ModoObservacao>;

/**
 * O texto da observação: aparado, 1..200, com a regra de caracteres de `textoExibivel` (sem quebra
 * de linha, bidi ou invisível). Escrito por um ANÔNIMO — nunca vai para e-mail (C15).
 */
export const TextoObservacao = textoExibivel(1, MAX_OBSERVACAO);

const NomeTipoOuOpcao = nomeExibivel(1, 60);

const AcrescimoCentavos = z
  .number()
  .int()
  .min(0, "O acréscimo não pode ser negativo.")
  .max(MAX_VALOR_CENTAVOS, "O acréscimo vai até R$ 1.000.000,00.");

const AcrescimoMin = z
  .number()
  .int()
  .min(0, "O acréscimo não pode ser negativo.")
  .max(MAX_ACRESCIMO_MIN, `O acréscimo de tempo vai até ${MAX_ACRESCIMO_MIN} minutos.`);

/** Chave de comparação de nomes: sem diferenciar maiúsculas (o `trim` já vem do schema). */
function chaveNome(nome: string): string {
  return nome.toLocaleLowerCase("pt-BR");
}

// ---------------------------------------------------------------------------
// Entrada (painel)
// ---------------------------------------------------------------------------

/**
 * Uma opção na criação/edição do tipo. `id` presente = atualizar aquela opção; ausente = criar.
 * Na edição, a opção existente que não vier é REMOVIDA (substituição). Na criação, `id` é recusado
 * pela api.
 */
export const OpcaoTipoInput = z.object({
  id: z.string().uuid().optional(),
  nome: NomeTipoOuOpcao,
  acrescimoCentavos: AcrescimoCentavos.default(0),
  acrescimoMin: AcrescimoMin.default(0),
  observacao: ModoObservacao.default("desligada")
});
export type OpcaoTipoInput = z.infer<typeof OpcaoTipoInput>;

/** Criação/edição de um tipo com todas as suas opções. */
export const TipoInput = z
  .object({
    nome: NomeTipoOuOpcao,
    /** false = o cliente escolhe UMA opção; true = quantas quiser. */
    multipla: z.boolean(),
    opcoes: z
      .array(OpcaoTipoInput)
      .min(1, "Cadastre ao menos uma opção.")
      .max(MAX_OPCOES_POR_TIPO, `Um tipo tem no máximo ${MAX_OPCOES_POR_TIPO} opções.`)
  })
  .superRefine((t, ctx) => {
    const nomes = new Set<string>();
    const ids = new Set<string>();
    t.opcoes.forEach((o, i) => {
      const chave = chaveNome(o.nome);
      if (nomes.has(chave)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Duas opções com o mesmo nome.",
          path: ["opcoes", i, "nome"]
        });
      }
      nomes.add(chave);
      if (o.id) {
        if (ids.has(o.id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Opção repetida.",
            path: ["opcoes", i, "id"]
          });
        }
        ids.add(o.id);
      }
    });
  });
export type TipoInput = z.infer<typeof TipoInput>;
/** O que o formulário do painel monta (antes dos defaults). */
export type TipoInputEntrada = z.input<typeof TipoInput>;

/** Um tipo vinculado a um serviço, com a obrigatoriedade daquele vínculo. */
export const VinculoTipo = z.object({
  tipoId: z.string().uuid(),
  obrigatorio: z.boolean()
});
export type VinculoTipo = z.infer<typeof VinculoTipo>;

/** Define (substitui) os tipos de um serviço, na ordem em que vêm. */
export const DefinirTiposDoServicoInput = z
  .object({
    tipos: z
      .array(VinculoTipo)
      .max(MAX_TIPOS_POR_SERVICO, `Um serviço tem no máximo ${MAX_TIPOS_POR_SERVICO} tipos.`)
  })
  .refine((v) => new Set(v.tipos.map((t) => t.tipoId)).size === v.tipos.length, {
    message: "Tipo repetido.",
    path: ["tipos"]
  });
export type DefinirTiposDoServicoInput = z.infer<typeof DefinirTiposDoServicoInput>;

// ---------------------------------------------------------------------------
// Saída
// ---------------------------------------------------------------------------

/** Uma opção como devolvida pela api (painel e superfície pública). */
export const OpcaoTipo = z.object({
  id: z.string().uuid(),
  nome: z.string(),
  acrescimoCentavos: z.number().int().nonnegative(),
  acrescimoMin: z.number().int().nonnegative(),
  /** Se quem escolhe esta opção escreve uma observação (0025, C12). */
  observacao: ModoObservacao
});
export type OpcaoTipo = z.infer<typeof OpcaoTipo>;

/** Um tipo do estabelecimento (painel). */
export const Tipo = z.object({
  id: z.string().uuid(),
  nome: z.string(),
  multipla: z.boolean(),
  opcoes: z.array(OpcaoTipo)
});
export type Tipo = z.infer<typeof Tipo>;

/**
 * Um tipo como o consumidor-final o vê, já com a obrigatoriedade do vínculo com o serviço.
 * Exposição mínima (invariante 3): nada de `tenantId`, `ordem` ou datas.
 */
export const TipoPublico = z.object({
  id: z.string().uuid(),
  nome: z.string(),
  multipla: z.boolean(),
  obrigatorio: z.boolean(),
  opcoes: z.array(OpcaoTipo)
});
export type TipoPublico = z.infer<typeof TipoPublico>;

/** Uma opção congelada na reserva: nome e acréscimos do momento do agendamento. */
export const OpcaoEscolhida = z.object({
  nome: z.string(),
  acrescimoCentavos: z.number().int().nonnegative(),
  acrescimoMin: z.number().int().nonnegative(),
  /** O que o cliente escreveu nesta opção (0025, C13). Ausente = nada escrito. */
  observacao: z.string().optional()
});
export type OpcaoEscolhida = z.infer<typeof OpcaoEscolhida>;

/** A escolha de um tipo num item da reserva ("Cor: Loiro"), congelada. */
export const Escolha = z.object({
  tipo: z.string(),
  opcoes: z.array(OpcaoEscolhida).min(1)
});
export type Escolha = z.infer<typeof Escolha>;

/**
 * Validação da coluna `ReservaServico.escolhas` na LEITURA. Mais dura que o `Escolha` de saída:
 * os nomes passam de novo pelo `nomeExibivel`, para que um JSON gravado fora da aplicação, com
 * quebra de linha, não chegue ao e-mail em texto puro (guard A-S4 da 0025 — o mesmo cuidado da
 * `corSegura` da 0015).
 */
const EscolhasGravadas = z.array(
  z.object({
    tipo: NomeTipoOuOpcao,
    opcoes: z
      .array(
        z.object({
          nome: NomeTipoOuOpcao,
          acrescimoCentavos: AcrescimoCentavos,
          acrescimoMin: AcrescimoMin,
          // A-4: uma observação inválida some sozinha — não apaga a escolha inteira.
          observacao: TextoObservacao.optional().catch(undefined)
        })
      )
      .min(1)
      .max(MAX_OPCOES_POR_TIPO)
  })
);

/**
 * Lê a coluna `escolhas` de um item. **Leitura tolerante**: o que não passa vira `[]` — a reserva
 * continua abrindo, só sem a escolha. É a mesma assimetria "escrita estrita, leitura tolerante" do
 * e-mail (0016).
 */
export function lerEscolhas(json: unknown): Escolha[] {
  const r = EscolhasGravadas.safeParse(json);
  return r.success ? r.data : [];
}

// ---------------------------------------------------------------------------
// Escolha na superfície pública
// ---------------------------------------------------------------------------

/** Ids das opções escolhidas num item. O servidor confere pertença, forma e obrigatoriedade. */
export const OpcoesIds = z
  .array(z.string().uuid())
  .max(MAX_OPCOES_POR_ITEM, `Escolha no máximo ${MAX_OPCOES_POR_ITEM} opções por serviço.`);
export type OpcoesIds = z.infer<typeof OpcoesIds>;

/** A observação escrita numa opção escolhida de um item do hold (0025, C14). */
export const ObservacaoEscolhida = z.object({
  opcaoId: z.string().uuid(),
  texto: TextoObservacao
});
export type ObservacaoEscolhida = z.infer<typeof ObservacaoEscolhida>;

/** As observações de um item. Teto: uma por opção escolhida. */
export const ObservacoesDoItem = z
  .array(ObservacaoEscolhida)
  .max(MAX_OPCOES_POR_ITEM, `Escreva no máximo ${MAX_OPCOES_POR_ITEM} observações por serviço.`);

/**
 * `opcoes` na query string dos horários: `"id1,id2"`. O teto de caracteres vem ANTES do `split`,
 * para uma string enorme não virar um array enorme. Vazio ou ausente = nenhuma escolha.
 */
export const OpcoesQuery = z
  .string()
  .max(MAX_OPCOES_QUERY_CARACTERES)
  .optional()
  .transform((v) => (v ? v.split(",") : []))
  .pipe(OpcoesIds);

/**
 * "Pintar o cabelo (Cor: Loiro; Adicionais: Hidratação, Selagem)" — ou só o nome, sem escolhas.
 * Fonte ÚNICA do formato: e-mail (api), painel (detalhe, agenda, `wa.me`) e agendar.
 *
 * `comObservacao` (0025, C15) acrescenta o que o cliente escreveu: `Cor: Colorido — “azul”`, entre
 * aspas tipográficas para o texto não se passar por estrutura (A-6). **O padrão é SEM**: o texto é
 * de um anônimo e NÃO vai para o e-mail nem para o `wa.me`; esquecer a opção só o esconde.
 */
export function descreverServicoComEscolhas(
  nome: string,
  escolhas: readonly Escolha[] | null | undefined,
  { comObservacao = false }: { comObservacao?: boolean } = {}
): string {
  if (!escolhas || escolhas.length === 0) return nome;
  const opcao = (o: OpcaoEscolhida) =>
    comObservacao && o.observacao ? `${o.nome} — \u201C${o.observacao}\u201D` : o.nome;
  const partes = escolhas.map((e) => `${e.tipo}: ${e.opcoes.map(opcao).join(", ")}`);
  return `${nome} (${partes.join("; ")})`;
}
