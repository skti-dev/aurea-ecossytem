import { z } from "zod";

/**
 * CONTA DE RECEBIMENTO (core/0020) — a conta Stripe Connect em que o estabelecimento recebe dos
 * clientes dele (fatia 18a do épico #18). Não confundir com a assinatura (0005): lá a SeabraTech
 * COBRA o lojista; aqui o lojista RECEBE, e a SeabraTech fica com uma fração (na 18b).
 *
 * Mesmo desenho de `assinatura.ts`: a tradução "campos do Stripe → estado" é UMA função pura,
 * usada pela api e pelo painel. Nenhuma máquina de estados paralela.
 */

/**
 * Os sete estados que o lojista vê.
 *
 * - `nao_conectada` — nunca começou o cadastro;
 * - `cadastro_pendente` — a conta existe, mas o formulário do Stripe não foi enviado;
 * - `em_analise` — enviado, o Stripe ainda não liberou, e não pediu nada;
 * - `ativa` — pode cobrar (`charges_enabled`);
 * - `com_pendencias` — o Stripe pediu algo e a conta está limitada até resolver;
 * - `recusada` — o Stripe recusou a conta: não há o que preencher, só falar com o suporte dele;
 * - `desconectada` — a plataforma perdeu o acesso (o lojista desconectou, ou a releitura provou a
 *   perda). É preciso conectar de novo.
 */
export const EstadoContaRecebimento = z.enum([
  "nao_conectada",
  "cadastro_pendente",
  "em_analise",
  "ativa",
  "com_pendencias",
  "recusada",
  "desconectada"
]);
export type EstadoContaRecebimento = z.infer<typeof EstadoContaRecebimento>;

/** O que a função precisa saber da linha. `desconectada` já junta as duas marcas (plan T3). */
export interface EntradaEstadoContaRecebimento {
  desconectada: boolean;
  recusada: boolean;
  cadastroEnviado: boolean;
  cobrancasHabilitadas: boolean;
  pendenciasAbertas: number;
}

/**
 * Pura. `null` = não existe conta. **A ORDEM dos ramos é a regra** (há teste de precedência):
 *
 * - desconectada vence tudo: sem acesso, nenhum outro campo é confiável;
 * - cobranças habilitadas vencem pendência: uma pendência com prazo FUTURO não impede cobrar hoje,
 *   então ela é AVISO na tela, não estado;
 * - recusada vence cadastro pendente: uma conta recusada não tem o que preencher.
 */
export function derivarEstadoContaRecebimento(
  e: EntradaEstadoContaRecebimento | null
): EstadoContaRecebimento {
  if (!e) return "nao_conectada";
  if (e.desconectada) return "desconectada";
  if (e.cobrancasHabilitadas) return "ativa";
  if (e.recusada) return "recusada";
  if (!e.cadastroEnviado) return "cadastro_pendente";
  if (e.pendenciasAbertas > 0) return "com_pendencias";
  return "em_analise";
}

/**
 * O predicado que a 18b consome para LIGAR a cobrança na reserva. Um só, como `liberado` na 0004.
 *
 * ⚠️ **NÃO é entitlement e não o substitui.** A rota de cobrança passa por
 * `ensureEntitlement("agendamento")` **E** por isto — dois portões. Uma conta ativa num
 * estabelecimento com a assinatura vencida continua sem poder cobrar (spec 0020, critério 7).
 */
export function podeCobrar(estado: EstadoContaRecebimento): boolean {
  return estado === "ativa";
}

/**
 * De onde veio a conta de recebimento (core/0041). `criada`: o Aurea criou pelo cadastro hospedado (0020) e o link de
 * cadastro serve para ela. `vinculada`: a conta que o lojista já tinha, ligada pelo OAuth do Stripe; pendências se
 * resolvem no Stripe dele.
 */
export const OrigemContaRecebimento = z.enum(["criada", "vinculada"]);
export type OrigemContaRecebimento = z.infer<typeof OrigemContaRecebimento>;

/**
 * O estado de verificação financeira do titular. Sai **só para o dono** (exposição mínima): o
 * operador precisa saber se dá para cobrar, não quantas pendências de cadastro o dono tem.
 *
 * Datas como string ISO, nunca `z.coerce.date()` (lição da 0010: data que atravessa a borda como
 * `string` tipada como `Date` quebra em runtime com o build verde).
 */
export const DetalhesContaRecebimento = z
  .object({
    repassesHabilitados: z.boolean(),
    pixAtivo: z.boolean(),
    pendenciasAbertas: z.number().int().min(0),
    prazoPendencias: z.string().datetime().nullable(),
    sincronizadoEm: z.string().datetime().nullable()
  })
  .strict();
export type DetalhesContaRecebimento = z.infer<typeof DetalhesContaRecebimento>;

/**
 * `GET /recebimentos`. Nenhum `acct_…` sai daqui: o painel não precisa dele ("Abrir meu Stripe" é
 * o `dashboard.stripe.com`, que o titular acessa com o próprio login).
 */
export const ContaRecebimentoPainel = z
  .object({
    estado: EstadoContaRecebimento,
    podeCobrar: z.boolean(),
    /** `null` para `admin`/`operador`. */
    detalhes: DetalhesContaRecebimento.nullable(),
    /**
     * De onde veio a conta (core/0041): criada pelo Aurea (cadastro hospedado, 0020) ou a que o lojista já tinha
     * no Stripe (vínculo). `null` = sem conta. Não é dado financeiro: sai para todos os papéis.
     */
    origem: OrigemContaRecebimento.nullable(),
    /**
     * A api decide se o botão "Já tenho conta no Stripe" aparece (core/0041, C9). Sempre `false` para quem não é dono
     * e quando o vínculo não está configurado.
     */
    podeVincular: z.boolean()
  })
  .strict();
export type ContaRecebimentoPainel = z.infer<typeof ContaRecebimentoPainel>;

/**
 * Corpo do `POST /recebimentos/cadastro`: VAZIO e `.strict()`. É invariante 1: o tenant e a conta
 * saem do servidor, e um `tenantId` ou `account` no corpo tem de ser recusado, não ignorado.
 */
export const IniciarCadastroRecebimentoInput = z.object({}).strict();
export type IniciarCadastroRecebimentoInput = z.infer<typeof IniciarCadastroRecebimentoInput>;

/** O link do cadastro hospedado pelo Stripe. Gerado na hora e NUNCA guardado (expira em minutos). */
export const SessaoCadastroRecebimento = z.object({ url: z.string().url() }).strict();
export type SessaoCadastroRecebimento = z.infer<typeof SessaoCadastroRecebimento>;

/**
 * VÍNCULO de uma conta Stripe que o lojista já tem (core/0041, #132), pelo OAuth do Connect.
 *
 * `POST /recebimentos/vinculo`: corpo VAZIO e `.strict()`; devolve a URL de autorização do Stripe (montada no servidor,
 * só com dado de env e um `state` novo).
 */
export const IniciarVinculoRecebimentoInput = z.object({}).strict();
export type IniciarVinculoRecebimentoInput = z.infer<typeof IniciarVinculoRecebimentoInput>;

export const SessaoVinculoRecebimento = SessaoCadastroRecebimento;
export type SessaoVinculoRecebimento = z.infer<typeof SessaoVinculoRecebimento>;

/** Alfabeto do `code` do Stripe (`ac_…`) e do `state` (base64url de `gerarToken`). Nada além disso entra. */
const TOKEN_URL = /^[A-Za-z0-9_-]+$/;

/**
 * `POST /recebimentos/vinculo/confirmar`: o que o Stripe devolveu na URL de retorno. SÓ `code` e `state`, `.strict()`:
 * o id da conta (`acct_…`) nunca vem do cliente — sai da resposta do Stripe à troca do código, feita pela api.
 */
export const ConfirmarVinculoRecebimentoInput = z
  .object({
    code: z.string().min(1).max(256).regex(TOKEN_URL),
    state: z.string().min(1).max(128).regex(TOKEN_URL)
  })
  .strict();
export type ConfirmarVinculoRecebimentoInput = z.infer<typeof ConfirmarVinculoRecebimentoInput>;
