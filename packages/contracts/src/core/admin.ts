import { z } from "zod";
import { EstadoAssinatura, PlanoKey } from "./assinatura.js";
import { EstadoContaRecebimento, OrigemContaRecebimento } from "./recebimentos.js";
import { TenantStatus } from "./tenantStatus.js";

/**
 * Área administrativa da plataforma (0008) — a superfície do **super-admin cross-tenant**.
 *
 * ⚠️ **Esta é a única superfície do Aurea que quebra a invariante 1 de propósito.** Todas as
 * outras derivam o tenant da sessão (privada) ou do slug do link (pública); esta cruza tenants
 * por definição, porque a pergunta que ela responde é sobre a plataforma, não sobre um
 * estabelecimento.
 *
 * A exceção **não** é "o admin vê tudo" — isso seria largo demais para auditar. Ela é uma
 * **lista fechada**, e este arquivo é onde ela fica legível de fora: os schemas de saída abaixo
 * SÃO a projeção. O que não está declarado num deles não sai da api.
 *
 * ⚠️ A api **não** passa a saída das leituras pelo zod: o JSON é o objeto que o serviço monta. Quem
 * fecha a projeção do lado da api é o `select` explícito + o objeto literal campo a campo (sem
 * spread), e os testes HTTP afirmam as chaves exatas do JSON (core/0043, G1). Estes schemas travam
 * o **contrato** — o `routes.gate.spec.ts` compara as chaves deles com listas literais.
 *
 * ## As seis leituras cross-tenant
 *
 * | | Serviço | Escopo | `tenantId` nas consultas derivadas |
 * |---|---|---|---|
 * | **L1** | `ListarTenantsService` | todos, paginado | junção por `tenantId in [ids da página]` |
 * | **L2** | `DetalharTenantService` | **exatamente um** | **obrigatório em todas** (a conta de recebimento pela PK `tenantId`, core/0043) |
 * | **L3** | `ResumoPlataformaService` | agregado | não se aplica (`count`/`groupBy`) |
 * | **L4** | `ListarAuditoriaService` | a trilha | é **filtro de alvo**; o nome dos alvos por `id in [ids da página]` (core/0043) |
 * | **E1** | `AlterarStatusTenantService` | um, pela PK do param | `findUnique` pela PK |
 * | **E2** | `RessincronizarAssinaturaTenantService` | um, pela PK do param | `findUnique` pela PK; o billing confere o customer (core/0043) |
 *
 * ⚠️ **Cruzar tenants é a exceção; consultar sem `tenantId` nunca foi — nem aqui.** Autorizar
 * estes serviços a cruzar tenants é fácil de ler como "aqui não precisa de `tenantId`", e a
 * leitura errada vaza dado de terceiro **dentro** da área administrativa: um `findFirst` de
 * owner sem escopo mostra o dono de outro estabelecimento na tela deste. Achado **A1** do
 * `invariantes-guard`.
 *
 * ## O que NUNCA sai por aqui
 *
 * Consumidor-final (nome, telefone, e-mail de quem agendou), conteúdo de reserva, configuração
 * ou personalização de módulo, `senhaHash`, `tokenHash`. O único contato com dado de módulo é
 * a **contagem** de reservas em `ResumoPlataforma` — e contar não é servir o módulo, que é o
 * que mantém a invariante 2 fora desta superfície.
 */

// ---------------------------------------------------------------------------
// Paginação (a primeira do sistema)
// ---------------------------------------------------------------------------

/**
 * Teto de itens por página.
 *
 * Não é ergonomia: é o que impede a paginação de virar dump. Sem teto, `?porPagina=999999`
 * transforma a leitura cross-tenant mais barata da API na exportação da base inteira — numa
 * superfície que, por desenho, não filtra por tenant.
 */
export const MAX_POR_PAGINA = 100;

/**
 * Teto do número da página (0019, #97).
 *
 * `pagina` vira `skip: (pagina - 1) * porPagina` no Prisma. Sem teto, `?pagina=1e20` passa no
 * `.int()` (`Number.isInteger(1e20)` é `true`) e chega ao banco como um `skip` que o Prisma
 * recusa — `500` em vez de `400` —, e bem antes disso um `OFFSET` gigante já é custo sem limite.
 *
 * 10 000 cobre 200 mil linhas no padrão da tela (20 por página) e mantém o maior `skip` possível
 * (`9 999 × MAX_POR_PAGINA`) muito abaixo de 2³¹ − 1. Não é derivado de um teto de leitura, como o
 * `MAX_PAGINA_MINHAS_RESERVAS` da 0024: aqui a leitura é `skip/take` no banco, não em memória.
 */
export const MAX_PAGINA_ADMIN = 10_000;

/**
 * Página de resultados.
 *
 * ⚠️ **Tipo TS, não schema zod, e isso é deliberado** (achado **CR5** do `critique.md`). Zod
 * não tem schema genérico: `Pagina<T>` como schema exigiria uma factory, e pedir "genérico"
 * de forma solta leva a `itens: z.array(z.any())` — momento em que o contrato para de
 * contratar. Quem precisar validar a **saída** compõe com `paginaDe(schema)` abaixo; o resto
 * do sistema consome o tipo.
 */
export interface Pagina<T> {
  itens: T[];
  total: number;
  pagina: number;
  porPagina: number;
}

/** Factory para quando a validação de saída for exercida de fato. */
export function paginaDe<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    itens: z.array(item),
    total: z.number().int().nonnegative(),
    pagina: z.number().int().positive(),
    porPagina: z.number().int().positive()
  });
}

/** Query de paginação. Os dois tetos vivem aqui — na **entrada**, que é onde eles têm efeito. */
export const PaginacaoQuery = z.object({
  pagina: z.coerce.number().int().positive().max(MAX_PAGINA_ADMIN).default(1),
  porPagina: z.coerce.number().int().positive().max(MAX_POR_PAGINA).default(20)
});
export type PaginacaoQuery = z.infer<typeof PaginacaoQuery>;

// ---------------------------------------------------------------------------
// Autenticação do admin
// ---------------------------------------------------------------------------

/**
 * Entrada do login do admin.
 *
 * ⚠️ **`senha` é `min(1)` e NÃO a `SenhaForte` da 0006.** É schema de *entrada de login*:
 * exigir política aqui trancaria para fora quem já tem senha antiga no dia de um deploy. A
 * política vale onde a senha é **criada** — no CLI de bootstrap. Mesma decisão que
 * `LoginInput.senha` já carrega desde a 0006.
 */
export const AdminLoginInput = z.object({
  email: z.string().email().max(160),
  senha: z.string().min(1)
});
export type AdminLoginInput = z.infer<typeof AdminLoginInput>;

/**
 * O que o `POST /admin/login` devolve quando a senha confere: **um desafio, nunca uma sessão**.
 *
 * - `totp` — a conta já ativou o segundo fator; falta o código.
 * - `totp_cadastro` — primeiro acesso: a conta precisa ativar o TOTP antes de existir sessão.
 *   Só neste ramo vêm `otpauthUri` e `qrCodeDataUrl`.
 *
 * ⚠️ Os dois ramos só são alcançáveis **depois** do `bcrypt.compare` passar. A distinção não é
 * um oráculo: quem não sabe a senha não vê nem um nem outro.
 */
export const AdminDesafio = z.object({
  desafio: z.enum(["totp", "totp_cadastro"]),
  desafioToken: z.string(),
  otpauthUri: z.string().optional(),
  qrCodeDataUrl: z.string().optional()
});
export type AdminDesafio = z.infer<typeof AdminDesafio>;

/**
 * Validade do desafio de segundo fator, em minutos (core/0049). A api emite o `desafioToken` com ela
 * (`tokenAdmin.ts`), e o admin mostra quanto falta a partir dela (o anel do login).
 *
 * ⚠️ É um número de **segurança**, não de interface: é a janela entre a senha conferida e o segundo fator. Mora aqui
 * para não existir uma segunda cópia no front, não para o front poder ajustá-la. Um teste da api fixa o `exp` do
 * desafio em 300 s com o número literal, para que mexer aqui quebre a suíte da api também.
 */
export const MINUTOS_DESAFIO_ADMIN = 5;

/** Código do app autenticador: 6 dígitos, exatamente. */
export const AdminCodigoInput = z.object({
  desafioToken: z.string().min(20).max(500),
  codigo: z.string().regex(/^\d{6}$/, "O código tem 6 dígitos.")
});
export type AdminCodigoInput = z.infer<typeof AdminCodigoInput>;

/**
 * Código de recuperação — o quebra-vidro de quem perdeu o telefone.
 *
 * Formato próprio (mais longo que o TOTP) porque a entropia é outra: 128 bits contra 20 dos
 * seis dígitos. Por isso ele não precisa de janela de tempo nem de contador — adivinhar não é
 * um ataque viável, e o bloqueio por conta que vale para ele é **custo, não defesa**.
 */
export const AdminRecuperacaoInput = z.object({
  desafioToken: z.string().min(20).max(500),
  codigo: z.string().min(16).max(64)
});
export type AdminRecuperacaoInput = z.infer<typeof AdminRecuperacaoInput>;

/** Identidade do admin exposta ao cliente. Sem `senhaHash`, sem segredo de TOTP, sem tenant. */
export const AdminPublic = z.object({
  id: z.string().uuid(),
  nome: z.string(),
  email: z.string().email()
});
export type AdminPublic = z.infer<typeof AdminPublic>;

/**
 * Sessão do admin.
 *
 * ⚠️ **O token vem no CORPO, não em cookie**, e é a decisão **D1** da spec: o cookie do
 * assinante é gravado pela api e o navegador o anexa pelo DESTINO da requisição, então um XSS
 * no painel conseguiria chamar `/admin/*` com ele junto. Um bearer guardado em memória do app
 * administrativo não é alcançável de outra origem. Custo aceito: recarregar a página desloga.
 *
 * `codigosRecuperacao` só vem na **ativação do TOTP**, uma única vez. Não há rota que os liste
 * de novo — o servidor guarda apenas o hash.
 */
export const AdminSessao = z.object({
  token: z.string(),
  admin: AdminPublic,
  codigosRecuperacao: z.array(z.string()).optional()
});
export type AdminSessao = z.infer<typeof AdminSessao>;

// ---------------------------------------------------------------------------
// L1 / L2 — as projeções fechadas
// ---------------------------------------------------------------------------

/**
 * **L1** — um estabelecimento na lista da plataforma.
 *
 * O estado da assinatura vem de `derivarEstadoAssinatura`, a MESMA função que o
 * `EntitlementsService` usa para decidir o 402 e que o painel usa para rotular a tela. Não
 * existe segunda implementação da regra — se existisse, o admin veria "ativa" onde o gate diz
 * "vencida", e agiria sobre uma verdade que não é a do sistema.
 */
export const TenantAdminResumo = z.object({
  id: z.string().uuid(),
  nome: z.string(),
  slug: z.string(),
  status: TenantStatus,
  criadoEm: z.coerce.date(),
  /** `null` quando o tenant não tem assinatura do módulo (nunca deveria, mas o dado manda). */
  assinatura: z
    .object({ estado: EstadoAssinatura, plano: PlanoKey, liberado: z.boolean() })
    .nullable()
});
export type TenantAdminResumo = z.infer<typeof TenantAdminResumo>;

/**
 * **L2** — um estabelecimento, em detalhe.
 *
 * Acrescenta ao L1 o que atendimento precisa e **nada além**: com quem falar (o `owner`),
 * quantas contas existem, as datas da cobrança e o ponteiro do Stripe para achar o cliente no
 * dashboard.
 *
 * ⚠️ **O `owner` é lido com `where: { tenantId, role: "owner" }`.** Sem o `tenantId`, o
 * `findFirst` devolve o primeiro owner da tabela inteira — o dono de OUTRO estabelecimento,
 * rotulado como o deste, e o admin liga para a pessoa errada. Achado **A1**.
 */
export const TenantAdminDetalhe = TenantAdminResumo.extend({
  stripeCustomerId: z.string().nullable(),
  usuarios: z.number().int().nonnegative(),
  owner: z.object({ nome: z.string(), email: z.string().email() }).nullable(),
  cobranca: z
    .object({
      trialEndsAt: z.coerce.date().nullable(),
      fimDoPeriodo: z.coerce.date().nullable(),
      cancelaNoFimDoPeriodo: z.boolean(),
      pagamentoPendente: z.boolean(),
      /**
       * A cobrança está pausada no Stripe (`pause_collection`, core/0035). Espelho, como os outros
       * campos daqui: quem escreve é o `AplicarAssinaturaStripeService`. Suspenso ⇒ deveria ser
       * `true`; ativo ⇒ `false`. Divergência é o que a convergência da reconciliação conserta.
       */
      cobrancaPausada: z.boolean(),
      /**
       * A assinatura tem cobrança viva no Stripe que a pausa alcança (core/0050, #230): id da assinatura gravado E
       * espelho `status = "ativa"` (`active`/`trialing`/`past_due`). É o MESMO filtro da varredura da reconciliação
       * (`convergirCobrancas`), e por isso decide o destaque "cobrança fora do status" no admin.
       *
       * ⚠️ Alargamento da L2 por um BOOLEANO derivado: nem o `stripeSubscriptionId` nem o `status` cru saem daqui.
       */
      cobravelNoStripe: z.boolean(),
      /**
       * Última vez que um estado do Stripe foi **aplicado** à assinatura (core/0043, #72) — por webhook,
       * pela reconciliação, pela releitura oportunista ou pela ressincronização do admin. É o carimbo
       * de ORDEM (`Subscription.sincronizadoEm`). ⚠️ Não diz "o webhook está mudo": o rodízio da
       * reconciliação o mantém fresco mesmo sem webhook. Esse sinal é a idade do ledger
       * (`ressincronizar diagnostico`).
       */
      sincronizadoEm: z.coerce.date().nullable(),
      /**
       * Última vez que a reconciliação **perguntou** ao Stripe (`Subscription.reconciliadoEm`, 0013),
       * mesmo sem mudança e mesmo com erro. É cooldown, não registro de sucesso.
       */
      reconciliadoEm: z.coerce.date().nullable()
    })
    .nullable(),
  /**
   * A conta de recebimento (Connect) do estabelecimento (core/0043, #133). Sem conta,
   * `estado: "nao_conectada"` e o resto nulo/false.
   *
   * ⚠️ `podeCobrar` é o da **conta** (`podeCobrar` de `recebimentos.ts`) — não substitui entitlement
   * nem o status do estabelecimento. E **nunca** sai daqui a contagem ou o prazo de pendências, Pix ou
   * repasses: é a verificação financeira do titular, que o painel não mostra nem ao operador do lojista.
   */
  recebimento: z.object({
    estado: EstadoContaRecebimento,
    podeCobrar: z.boolean(),
    origem: OrigemContaRecebimento.nullable(),
    /** O `acct_…` — ponteiro para o dashboard do Stripe, como o `stripeCustomerId` acima. */
    stripeContaId: z.string().nullable(),
    sincronizadoEm: z.coerce.date().nullable()
  })
});
export type TenantAdminDetalhe = z.infer<typeof TenantAdminDetalhe>;

/** Filtro da lista. `busca` casa com nome ou slug; `status` é opcional. */
export const ListarTenantsQuery = PaginacaoQuery.extend({
  busca: z.string().trim().max(120).optional(),
  status: TenantStatus.optional()
});
export type ListarTenantsQuery = z.infer<typeof ListarTenantsQuery>;

// ---------------------------------------------------------------------------
// L3 — o agregado
// ---------------------------------------------------------------------------

/** Janela da contagem de reservas do resumo. Ver a premissa **P3** do `plan.md`. */
export const DIAS_RESUMO_RESERVAS = 30;

/**
 * **L3** — a plataforma em números.
 *
 * ⚠️ **Só números, e isso é a garantia, não o estilo.** Nenhum campo aqui é `string` de dado:
 * um agregado não tem como vazar linha de tenant nenhum. `reservas30d` é o único contato desta
 * superfície com um modelo de módulo, e é `count` — não renderiza, não notifica, não devolve
 * reserva. É o que mantém a invariante 2 sem exceção aqui.
 */
export const ResumoPlataforma = z.object({
  tenantsAtivos: z.number().int().nonnegative(),
  tenantsSuspensos: z.number().int().nonnegative(),
  /**
   * Os **cinco** estados, sempre — inclusive os zerados.
   *
   * ⚠️ **Era `z.record(EstadoAssinatura, …)` e virou `z.object` na 0010, e a diferença é de
   * tipo, não de runtime.** Com chave de enum, o zod infere `Partial<Record<…>>`: cada estado
   * chega ao front como `number | undefined`. Aí `{resumo.assinaturasPorEstado.encerrada}`
   * compila e renderiza **vazio** onde deveria aparecer `0`, e `.toLocaleString()` nem compila
   * — momento em que alguém "conserta" com `!`.
   *
   * O `ResumoPlataformaService` já constrói os cinco em zero de propósito ("uma chave ausente
   * faria a tela distinguir 'nenhum' de 'não sei'"). Esta forma transforma aquela convenção do
   * serviço em **garantia do contrato**, que é onde ela deveria estar desde o começo.
   */
  assinaturasPorEstado: z.object({
    ativa: z.number().int().nonnegative(),
    em_teste: z.number().int().nonnegative(),
    em_graca: z.number().int().nonnegative(),
    vencida: z.number().int().nonnegative(),
    encerrada: z.number().int().nonnegative()
  }),
  reservas30d: z.number().int().nonnegative()
});
export type ResumoPlataforma = z.infer<typeof ResumoPlataforma>;

// ---------------------------------------------------------------------------
// Escrita — a alavanca
// ---------------------------------------------------------------------------

/**
 * Entrada de suspender/reativar.
 *
 * **Motivo é obrigatório**, e não é burocracia: a trilha existe para responder "por que este
 * estabelecimento foi cortado", e uma trilha que registra a ação sem a razão responde metade.
 */
export const AlterarStatusTenantInput = z
  .object({
    motivo: z.string().trim().min(3).max(500),
    /**
     * A tela pede para REPETIR a ação no status atual (core/0050, C5): a api responde `409 STATUS_MUDOU`, sem
     * escrever, se o status já não é o pedido. É o que impede uma tela velha de transformar "de novo" na ação oposta
     * (reativar quem outro admin acabou de suspender, com e-mail ao dono).
     */
    repeticao: z.literal(true).optional()
  })
  .strict();
export type AlterarStatusTenantInput = z.infer<typeof AlterarStatusTenantInput>;

/**
 * Categoria PÚBLICA da suspensão (core/0035, D6) — a que o lojista lê no e-mail.
 *
 * Existe porque o `motivo` é escrito para a SeabraTech ("fraude confirmada") e não pode ir ao
 * lojista. A frase do e-mail mora na api e o rótulo do operador mora no admin: são públicos
 * diferentes, e um mapa único convidaria a mostrar ao lojista o texto do operador.
 */
export const CategoriaSuspensao = z.enum(["a_pedido", "pendencia", "termos"]);
export type CategoriaSuspensao = z.infer<typeof CategoriaSuspensao>;

/** Entrada de SUSPENDER: o motivo da trilha + a categoria do e-mail. Reativar não leva categoria. */
export const SuspenderTenantInput = AlterarStatusTenantInput.extend({
  categoria: CategoriaSuspensao
}).strict();
export type SuspenderTenantInput = z.infer<typeof SuspenderTenantInput>;

/**
 * O que aconteceu com a cobrança no Stripe depois de suspender/reativar (core/0035, D3).
 *
 * - `pausada` / `retomada` — a alavanca mudou a pausa agora;
 * - `inalterada` — a pausa já estava como deveria;
 * - `sem_cobranca` — não há assinatura viva no Stripe (teste puro, cancelada);
 * - `pendente` — o Stripe não respondeu; a reconciliação converge na próxima rodada. A
 *   suspensão em si já valeu.
 */
export const ResultadoCobrancaSuspensao = z.enum([
  "pausada",
  "retomada",
  "inalterada",
  "sem_cobranca",
  "pendente"
]);
export type ResultadoCobrancaSuspensao = z.infer<typeof ResultadoCobrancaSuspensao>;

/**
 * Saída de suspender/reativar.
 *
 * ⚠️ **`semEfeito: true` não é erro.** Suspender quem já está suspenso responde `200` e grava
 * auditoria com `resultado: "sem_efeito"`, porque a tentativa repetida é um fato que a trilha
 * guarda. A tela precisa do campo para dizer "nada mudou" em vez de "suspenso com sucesso" —
 * são coisas diferentes para quem clicou.
 *
 * Contratada na **0010**: a 0008 contratou a *entrada* e deixou a saída numa interface local da
 * api. O front não pode redeclarar o formato de uma resposta — seria a segunda definição, e ela
 * diverge na primeira mudança.
 */
export const AlterarStatusTenantSaida = z.object({
  tenantId: z.string().uuid(),
  status: TenantStatus,
  semEfeito: z.boolean(),
  cobranca: ResultadoCobrancaSuspensao
});
export type AlterarStatusTenantSaida = z.infer<typeof AlterarStatusTenantSaida>;

// ---------------------------------------------------------------------------
// Escrita — ressincronizar a assinatura (E2, core/0043, #72)
// ---------------------------------------------------------------------------

/**
 * Desfecho da ressincronização pedida pelo admin.
 *
 * São os resultados do `RessincronizarAssinaturaService` (0013) — o da aplicação (`aplicado`,
 * `fora_de_ordem`, `sub_de_outra_linha`) e os do próprio serviço — mais o freio de plataforma
 * `tenant_suspenso` (o mesmo do script: tenant suspenso não tem a assinatura mexida por nós). A
 * cobertura é travada **por tipo** dentro da E2, na api: o serviço ganhar um resultado quebra o
 * typecheck lá.
 *
 * ⚠️ `aplicado` sai mesmo quando nada mudou: o aplicador grava o que o Stripe disse, igual ou não.
 */
export const ResultadoRessincronizacaoAdmin = z.enum([
  "aplicado",
  "fora_de_ordem",
  "sub_de_outra_linha",
  "sem_linha",
  "sem_cobranca",
  "sem_assinatura",
  "customer_divergente",
  "tenant_suspenso"
]);
export type ResultadoRessincronizacaoAdmin = z.infer<typeof ResultadoRessincronizacaoAdmin>;

/**
 * Saída de `POST /admin/tenants/:tenantId/ressincronizar`. A entrada é `AlterarStatusTenantInput`
 * (`{ motivo }`, estrito): a trilha responde "por que".
 */
export const RessincronizarAssinaturaSaida = z.object({
  tenantId: z.string().uuid(),
  resultado: ResultadoRessincronizacaoAdmin,
  /** O `status` da assinatura no Stripe, quando houve resposta dele. */
  statusStripe: z.string().nullable(),
  fimDoPeriodo: z.coerce.date().nullable()
});
export type RessincronizarAssinaturaSaida = z.infer<typeof RessincronizarAssinaturaSaida>;

// ---------------------------------------------------------------------------
// L4 — a trilha
// ---------------------------------------------------------------------------

/**
 * Ações registradas na trilha.
 *
 * São os dois grupos que a decisão **D4** manda registrar: **toda escrita** e **todo evento de
 * autenticação**. Leitura cross-tenant NÃO entra aqui — ela vai para log estruturado da
 * aplicação, declarado como não-fonte-de-verdade. A tabela só cresce com ação real; se a
 * leitura entrasse, ela cresceria com navegação.
 */
export const AcaoAuditoria = z.enum([
  "admin.criado",
  "admin.senha_redefinida",
  "admin.desativado",
  /** core/0044 (G5): uma conta desativada voltou, com senha nova gerada (D6). */
  "admin.reativado",
  "admin.login",
  "admin.login.totp",
  "admin.login.recuperacao",
  "admin.totp.ativado",
  "admin.bloqueado",
  "tenant.suspenso",
  "tenant.reativado",
  /** core/0043 (#72): o admin pediu ao Stripe o estado atual da assinatura (E2). */
  "tenant.assinatura_ressincronizada"
]);
export type AcaoAuditoria = z.infer<typeof AcaoAuditoria>;

/**
 * Desfecho da ação. A forma vem do `StripeWebhookEvent` da 0005
 * (`aplicado | ignorado | fora_de_ordem | …`) — o precedente da casa para "a ação chegou, e
 * este foi o resultado".
 *
 * `sem_efeito` existe porque suspender um tenant já suspenso **não é erro** e ainda assim é um
 * fato que a trilha guarda: a tentativa repetida diz algo sobre quem a fez.
 */
export const ResultadoAuditoria = z.enum(["aplicado", "sem_efeito", "recusado"]);
export type ResultadoAuditoria = z.infer<typeof ResultadoAuditoria>;

/**
 * Uma linha da trilha.
 *
 * ⚠️ **`adminId` é anulável e `adminEmail` é o e-mail TENTADO**, não o do admin (achado
 * **CR1**). "Credenciais erradas" tem dois ramos, e o segundo — e-mail que **não existe** — é
 * a assinatura de alguém sondando o login da plataforma, ou seja, exatamente o evento que uma
 * trilha de admin existe para mostrar. Com `adminId` obrigatório ele não teria onde ser
 * gravado.
 *
 * Nos eventos com conta os dois campos coincidem; nos de sondagem só o e-mail existe.
 */
export const AuditoriaItem = z.object({
  id: z.string().uuid(),
  adminId: z.string().uuid().nullable(),
  adminEmail: z.string(),
  acao: AcaoAuditoria,
  tenantId: z.string().uuid().nullable(),
  /**
   * Nome **atual** do estabelecimento-alvo (core/0043, #56, D1) — não o da época do evento. `null` sem
   * alvo, com alvo que não existe mais, ou quando a consulta foi filtrada por `tenantId` (a tela já
   * está dentro do estabelecimento e não mostra a coluna). O nome de todo tenant já sai na L1; o que
   * a L4 lê a mais é só `id`/`nome` dos alvos da própria página.
   */
  tenantNome: z.string().nullable(),
  /**
   * E-mail da CONTA DE ADMIN que a ação afetou (core/0044) — o alvo das ações `admin.*` feitas pela
   * interface ou pelo CLI. `adminEmail` continua sendo quem agiu (ou o e-mail tentado no login). `null`
   * em tudo que não é gestão de conta, e nas linhas anteriores à 0044.
   */
  alvoAdminEmail: z.string().nullable(),
  motivo: z.string().nullable(),
  /** Categoria pública da suspensão (core/0035). `null` em tudo que não é suspensão. */
  categoria: CategoriaSuspensao.nullable(),
  resultado: ResultadoAuditoria,
  ip: z.string().nullable(),
  criadoEm: z.coerce.date()
});
export type AuditoriaItem = z.infer<typeof AuditoriaItem>;

/** Filtro da trilha. `tenantId` aqui é **filtro de alvo** — não escopa dado de tenant nenhum. */
export const ListarAuditoriaQuery = PaginacaoQuery.extend({
  tenantId: z.string().uuid().optional(),
  acao: AcaoAuditoria.optional()
});
export type ListarAuditoriaQuery = z.infer<typeof ListarAuditoriaQuery>;

// ---------------------------------------------------------------------------
// Gestão das contas de super-admin (core/0044, #49/#59) — G1 a G5
// ---------------------------------------------------------------------------

/**
 * Código atual do autenticador de QUEM AGE, pedido em toda escrita de gestão de contas (core/0044, D2).
 *
 * ⚠️ Não é decoração: o bearer sozinho (um XSS no app, um token esquecido num log) não pode criar credencial nova
 * nem derrubar ninguém. Conta no mesmo bloqueio por conta do login (`reservarTentativaSegundoFator`), então a rota
 * não vira oráculo de TOTP.
 */
export const CodigoTotpReautenticacao = z.string().regex(/^\d{6}$/, "O código tem 6 dígitos.");

/**
 * Uma conta de super-admin, como a tela "Administradores" a vê (G1).
 *
 * ⚠️ **Projeção fechada, travada por teste de chaves** (`routes.gate.spec.ts`). Nunca `senhaHash`,
 * `totpSecretCifrado`, `falhasTotp` nem códigos de recuperação — só os booleanos derivados.
 *
 * Gestão de contas **não** é leitura cross-tenant: `PlatformAdmin` não tem `tenantId`. É uma categoria separada da
 * lista fechada L1–L4/E1/E2, com pasta e trava próprias.
 */
export const AdminConta = z.object({
  id: z.string().uuid(),
  nome: z.string(),
  email: z.string(),
  ativo: z.boolean(),
  /** O segundo fator foi ativado (`false` = a conta ainda não fez o primeiro acesso). */
  totpAtivado: z.boolean(),
  /** Bloqueio vigente por excesso de códigos errados (15 min). */
  bloqueado: z.boolean(),
  criadoEm: z.coerce.date()
});
export type AdminConta = z.infer<typeof AdminConta>;

/**
 * Corpo das escritas sobre uma conta existente (redefinir senha, desativar, reativar). **Estrito.**
 * O motivo vai para a trilha, como na alavanca dos estabelecimentos.
 */
export const GerirAdminInput = z
  .object({
    motivo: z.string().trim().min(3).max(500),
    codigoTotp: CodigoTotpReautenticacao
  })
  .strict();
export type GerirAdminInput = z.infer<typeof GerirAdminInput>;

/**
 * Corpo do `POST /admin/admins`. **Sem senha**: ela é gerada pelo servidor e mostrada uma vez (D7) — nenhuma senha
 * escolhida por gente na conta mais poderosa do sistema.
 */
export const CriarAdminInput = GerirAdminInput.extend({
  nome: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email().max(160)
}).strict();
export type CriarAdminInput = z.infer<typeof CriarAdminInput>;

/**
 * Saída de criar, redefinir senha e reativar: a conta e a **senha gerada**.
 *
 * ⚠️ A única vez que a senha existe fora do hash. O app a mostra num modal e a esquece ao fechar — nada de cache de
 * query, storage ou log.
 */
export const SenhaGeradaAdminSaida = z.object({
  admin: AdminConta,
  senha: z.string()
});
export type SenhaGeradaAdminSaida = z.infer<typeof SenhaGeradaAdminSaida>;

/** Saída de desativar. */
export const AdminContaSaida = z.object({ admin: AdminConta });
export type AdminContaSaida = z.infer<typeof AdminContaSaida>;
