import { z } from "zod";

/**
 * Contratos do NÚCLEO da plataforma Aurea (tenants, catálogo de módulos,
 * assinaturas/entitlements, usuários do assinante). Módulos de negócio
 * (ex.: agendamento) declaram seus próprios contratos em `../modules/<key>`.
 */

// Utilitário de slug do estabelecimento (puro, compartilhado painel/API).
export * from "./slug.js";

// Primitivo de cor da plataforma (formato, padrão da casa e contraste WCAG).
export * from "./cor.js";

// Política de senha do assinante (0006): o PISO que a API recusa e o INDICADOR que a tela
// mostra, na mesma função pura — duas implementações divergiriam, e a divergência a favor do
// atacante seria a do servidor.
export * from "./senha.js";

// Confirmação de e-mail do cadastro (0006): prazos, tetos e os schemas das rotas anônimas.
export * from "./cadastro.js";

// Recuperação de senha (0007): prazo de 1h, teto por conta e os schemas das duas rotas
// anônimas. ⚠️ A decisão de enumeração aqui é a OPOSTA da do cadastro (202 sempre, contra o
// `409 EMAIL_IN_USE`), e o arquivo explica por que isso não é incoerência.
export * from "./redefinicaoSenha.js";

// Trocar a senha estando logado (0021): schemas do formulário e da rota privada, teto de falhas
// da senha atual e os códigos de erro que o painel mapeia para os campos.
export * from "./trocaSenha.js";

// Ciclo de vida da assinatura (0004): `SubscriptionStatus`, prazos e as regras puras que
// traduzem status+data em "pode ou não pode". Mora em arquivo próprio porque é regra, não
// só shape — e porque api e painel precisam da MESMA função.
export * from "./assinatura.js";

// Freio da PLATAFORMA (`ativo | suspenso`), distinto do freio de COBRANÇA. Saiu daqui para
// arquivo próprio na 0008: `core/admin.ts` precisa dele, e importar de `index.js` a partir de
// um arquivo que o `index.js` reexporta criaria ciclo — com zod, ciclo entrega `undefined` ao
// `z.object` do lado errado da aresta.
export * from "./tenantStatus.js";

// Área administrativa da plataforma (0008): a ÚNICA superfície que cruza tenants de propósito.
// Os schemas de saída de lá SÃO a projeção — é neles que a exceção à invariante 1 fica legível
// de fora, item a item, em vez de "o admin vê tudo".
export * from "./admin.js";
// Nome do estabelecimento (core/0016): a regra ÚNICA do cadastro e da alteração.
export * from "./estabelecimento.js";
// Sessão esperada (core/0018): o header com que a aba declara em quem acredita, e o `409`.
export * from "./sessaoEsperada.js";
// CSRF de requisição simples (core/0034): o header próprio que força preflight, e o `403`.
export * from "./requisicaoPropria.js";
// Conta de recebimento (core/0020): a conta Stripe Connect em que o lojista RECEBE dos clientes.
// O estado é UMA função pura, e `podeCobrar` é o predicado que a 18b consome (não é entitlement).
export * from "./recebimentos.js";
// `export *` reexporta mas não traz ao escopo local — os schemas abaixo compõem com estes.
import {
  EstadoAssinatura,
  estadoLiberado,
  OrigemDoPrazo,
  planoAtendeMinimo,
  PlanoKey,
  SubscriptionStatus
} from "./assinatura.js";
import { problemasDaSenha, SenhaForte } from "./senha.js";
import { NomeEstabelecimento } from "./estabelecimento.js";
import { nomeExibivel } from "../texto.js";
import { TenantStatus } from "./tenantStatus.js";

/** Chaves canônicas dos módulos do catálogo. Cresce a cada módulo novo. */
export const ModuleKey = z.enum(["agendamento"]);
export type ModuleKey = z.infer<typeof ModuleKey>;

/**
 * Recurso por plano (core/0039) — o que um módulo só libera a partir de um plano.
 *
 * O entitlement continua por MÓDULO (assinar = habilitar o módulo); o recurso de plano é um
 * SEGUNDO portão, dentro do módulo, nunca um substituto. Mora aqui, ao lado do `ModuleKey`, para o
 * `moduleKey` de cada recurso ser conferido pelo compilador (em `assinatura.ts` daria import
 * circular).
 *
 * Descer de plano GUARDA E PAUSA (D2): nada é apagado; abaixo do mínimo o recurso só deixa de
 * valer, e volta como estava quando o plano volta.
 */
export interface DefinicaoRecurso {
  moduleKey: ModuleKey;
  planoMinimo: PlanoKey;
  /** Nome leigo, para a tela. */
  nome: string;
  /** Uma frase leiga do que o recurso faz. */
  descricao: string;
}

/**
 * A lista FECHADA dos recursos de plano. Recurso novo entra aqui (e em nenhum outro lugar).
 * `promocoes` é o #212 — registrado na 0039, consumido na spec dele. `lembretes` é a agendamento/0054: os e-mails de
 * lembrete ao cliente só saem no Premium (a configuração fica guardada e volta a valer ao assinar).
 */
export const RECURSOS_DE_PLANO = {
  promocoes: {
    moduleKey: "agendamento",
    planoMinimo: "premium",
    nome: "Promoções",
    descricao: "Descontos em serviços, em dias e horários que você escolhe."
  },
  lembretes: {
    moduleKey: "agendamento",
    planoMinimo: "premium",
    nome: "Lembretes antes do atendimento",
    descricao: "Um e-mail para o cliente antes do horário, para ele não esquecer."
  }
} as const satisfies Record<string, DefinicaoRecurso>;

type ChaveRecurso = keyof typeof RECURSOS_DE_PLANO;
export const RecursoPlano = z.enum(
  Object.keys(RECURSOS_DE_PLANO) as [ChaveRecurso, ...ChaveRecurso[]]
);
export type RecursoPlano = z.infer<typeof RecursoPlano>;

/**
 * O recurso vale para esta assinatura? A regra ÚNICA, usada pela api (portão e checagem no uso)
 * e pelo painel (`useRecurso`).
 *
 * Verdadeiro só com o módulo liberado (`estado`) E o plano alcançando o mínimo. A carve-out de 90
 * dias (módulo vencido) nunca concede recurso de plano.
 *
 * Recebe `estado`, e não `liberado`, porque é o que o painel tem (`AssinaturaPainel`); a
 * equivalência com `liberado` é travada por teste. A situação passada TEM de ser a do módulo do
 * recurso — na api, o `moduleKey` sai daqui do catálogo, nunca de entrada.
 *
 * ⚠️ Trava na dúvida: recurso fora da lista (`"__proto__"`, `"constructor"`, chave velha) ⇒ falso,
 * antes de indexar o catálogo.
 */
export function recursoLiberado(
  situacao: { estado: EstadoAssinatura; planoKey: PlanoKey },
  recurso: string
): boolean {
  const chave = RecursoPlano.safeParse(recurso);
  if (!chave.success) {
    return false;
  }
  const definicao: DefinicaoRecurso = RECURSOS_DE_PLANO[chave.data];
  return (
    estadoLiberado(situacao.estado) &&
    planoAtendeMinimo(situacao.planoKey, definicao.planoMinimo)
  );
}

/**
 * Código do `402` de quem tem o módulo mas não o plano do recurso (core/0039). Diferente de
 * `ENTITLEMENT_REQUIRED` de propósito: o painel NÃO leva à tela de bloqueio, só mostra o recurso
 * travado. Nunca sai numa rota pública (revelaria o plano do estabelecimento pelo slug).
 */
export const CODIGO_PLANO_INSUFICIENTE = "PLANO_INSUFICIENTE";


/**
 * Papéis do usuário do lado do assinante (painel privado).
 * `owner` = dono do tenant; `admin` = gestão; `operador` = uso operacional.
 */
export const UserRole = z.enum(["owner", "admin", "operador"]);
export type UserRole = z.infer<typeof UserRole>;

/** Representação enxuta do tenant exposta ao front. */
export const TenantPublic = z.object({
  id: z.string().uuid(),
  nome: z.string(),
  slug: z.string(),
  status: TenantStatus
});
export type TenantPublic = z.infer<typeof TenantPublic>;

/** Entitlement = direito de um tenant a um módulo, com sua situação. */
export const Entitlement = z.object({
  moduleKey: ModuleKey,
  status: SubscriptionStatus
});
export type Entitlement = z.infer<typeof Entitlement>;

/**
 * Assinatura como o PAINEL a enxerga (0004). Mora aqui, e não em `assinatura.ts`, só
 * porque precisa do `ModuleKey` — a regra continua toda lá.
 *
 * Exposição mínima: nem `id`, nem `tenantId`, nem `createdAt`. O painel não precisa, então
 * não atravessa a borda.
 *
 * Não há `diasRestantes` de propósito: quantos dias faltam depende do fuso de quem olha, e
 * quem sabe disso é o navegador do lojista — não o servidor. O front deriva com `diasAte`.
 */
export const AssinaturaPainel = z.object({
  moduleKey: ModuleKey,
  status: SubscriptionStatus,
  estado: EstadoAssinatura,
  /** ISO-8601. `null` quando a assinatura nunca teve teste. */
  trialEndsAt: z.string().datetime().nullable(),
  /** ISO-8601 — fim do prazo + graça. `null` quando não há prazo. */
  fimDoAcesso: z.string().datetime().nullable(),
  /**
   * Qual prazo está correndo: o do TESTE ou o do período PAGO (0013). Existe porque a regra de
   * graça é a mesma nos dois casos (decisão da 0005) e a história contada ao lojista não é —
   * sem isto a tela diz "seu teste terminou" para quem pagou.
   *
   * ⚠️ A tela **poderia** comparar `fimDoAcesso` com `trialEndsAt` e `fimDoPeriodo`, que ela já
   * recebe. Não deve: isso duplicaria `graca()` no app mais distante da fonte, e duas
   * implementações da mesma regra divergem. Mesma razão que criou `situacaoDaLinha` na 0008.
   * (E o atalho ingênuo `trialEndsAt !== null` está simplesmente errado: um tenant pode estar
   * `ativa` COM `trialEndsAt` preenchido — testou e depois assinou.)
   */
  origemDoPrazo: OrigemDoPrazo.nullable(),

  // --- 0005 (Stripe Billing) ---
  /**
   * A cobrança falhou e o Stripe está retentando. É **aviso, não corte**: não entra na
   * decisão de `liberado` em ponto nenhum — quem tem calendário de retentativa é o Stripe.
   */
  pagamentoPendente: z.boolean(),
  /** Cancelou, mas o período pago ainda corre: o acesso cai no fim dele, não agora. */
  cancelaNoFimDoPeriodo: z.boolean(),
  /** ISO-8601 — fim do período pago: a próxima cobrança, ou a data do corte se vai cancelar. */
  fimDoPeriodo: z.string().datetime().nullable(),
  /** Já existe cobrança criada ⇒ dá para abrir o portal (trocar cartão, faturas, cancelar). */
  podeGerenciarCobranca: z.boolean(),
  /**
   * Plano em vigor. Durante o teste é `PLANO_TRIAL`; depois, o que o Stripe confirmou.
   * Sempre presente — não existe assinatura sem degrau, e um `null` aqui obrigaria toda trava
   * futura a decidir por conta própria o que fazer com "sem plano".
   */
  planoKey: PlanoKey
});
export type AssinaturaPainel = z.infer<typeof AssinaturaPainel>;

/**
 * Resposta de checkout e portal (0005): só a URL hospedada do Stripe para onde redirecionar.
 *
 * Exposição mínima levada a sério: nenhum identificador do Stripe (`cus_…`, `sub_…`) atravessa
 * a borda em lugar nenhum do contrato. O painel não precisa deles para nada — ele pede a URL,
 * e a API a monta com o identificador que já tem. Isso também mantém a chave que o webhook usa
 * para resolver o tenant fora do alcance do front.
 */
export const SessaoCobranca = z.object({ url: z.string().url() });
export type SessaoCobranca = z.infer<typeof SessaoCobranca>;

/**
 * Para onde o portal do Stripe abre (core/0039). `trocar_plano` vai direto à troca de plano
 * (`flow_data.subscription_update`) — o convite "Mudar para o Premium" do recurso travado.
 */
export const FluxoPortal = z.enum(["trocar_plano"]);
export type FluxoPortal = z.infer<typeof FluxoPortal>;

/**
 * Para onde o Stripe devolve o lojista ao sair do portal (agendamento/0044): a tela de onde ele saiu. LISTA FECHADA de
 * telas do painel — nunca um caminho ou URL vindo do cliente (redirecionamento aberto). Ausente = a Assinatura.
 */
export const RetornoPortal = z.enum(["assinatura", "promocoes"]);
export type RetornoPortal = z.infer<typeof RetornoPortal>;
export const CAMINHO_DO_RETORNO_PORTAL: Record<RetornoPortal, string> = {
  assinatura: "/assinatura",
  promocoes: "/agendamento/promocoes"
};
/** Marca na URL de volta do portal: o painel relê a assinatura (o webhook pode chegar depois do redirect). */
export const MARCA_RETORNO_PORTAL = "portal=voltou";

/**
 * Corpo do `POST /assinatura/portal` (core/0039). Opcional e estrito: sem corpo, o portal comum
 * de sempre. O corpo só ESCOLHE o fluxo — customer e assinatura vêm do tenant da sessão.
 */
export const PortalInput = z
  .object({ fluxo: FluxoPortal.optional(), retorno: RetornoPortal.optional() })
  .strict();
export type PortalInput = z.infer<typeof PortalInput>;

/** Preço de um plano, como o Stripe o informa. Sempre em centavos — nunca float em dinheiro. */
export const PrecoPlano = z.object({
  centavos: z.number().int().nonnegative(),
  /** ISO-4217 minúsculo, como o Stripe devolve (`brl`). */
  moeda: z.string(),
  intervalo: z.enum(["mes", "ano"])
});
export type PrecoPlano = z.infer<typeof PrecoPlano>;

/**
 * Plano oferecido no paywall (0005).
 *
 * ⚠️ `preco` é **anulável de propósito**. O valor é lido do Stripe a cada consulta, e não
 * copiado para o nosso banco: copiar criaria um segundo lugar para o número existir, e dois
 * lugares divergem — o lojista veria um preço na tela e outro no checkout. O custo dessa
 * escolha é que uma indisponibilidade do Stripe deixa a tela sem valor; nesse caso mostramos o
 * plano sem preço em vez de esconder a opção, e o checkout informa o valor antes de cobrar.
 */
export const PlanoDisponivel = z.object({
  key: PlanoKey,
  nome: z.string(),
  descricao: z.string().nullable(),
  preco: PrecoPlano.nullable(),
  /** O plano sugerido na tela. Um só entre os disponíveis. */
  destaque: z.boolean()
});
export type PlanoDisponivel = z.infer<typeof PlanoDisponivel>;

/** Escolha do plano ao iniciar o checkout. */
export const CheckoutInput = z.object({ planoKey: PlanoKey });
export type CheckoutInput = z.infer<typeof CheckoutInput>;

/** Envelope padrão de erro da API (mensagens em PT-BR). */
export const ApiError = z.object({
  status: z.literal("error"),
  message: z.string(),
  code: z.string().optional()
});
export type ApiError = z.infer<typeof ApiError>;

/** Dados públicos do usuário do assinante (nunca inclui hash de senha). */
export const UserPublic = z.object({
  id: z.string().uuid(),
  nome: z.string(),
  email: z.string().email(),
  role: UserRole
});
export type UserPublic = z.infer<typeof UserPublic>;

/**
 * Entrada do login do assinante. O e-mail é único globalmente (identifica a conta
 * e, por ela, o tenant) — não é preciso informar o estabelecimento.
 *
 * O e-mail chega normalizado (`trim` + minúsculas, core/0030): toda conta é gravada assim pelo cadastro, e sem isso
 * "Fulano@Email.com" dava "Credenciais inválidas". O painel herda pelo `zodResolver`. O `toLowerCase` roda antes do
 * `email()`, então o sinal Kelvin (U+212A) vira "k" e passa — cai na mesma conta e ainda exige a senha.
 */
export const LoginInput = z.object({
  email: z.string().trim().toLowerCase().email(),
  senha: z.string().min(1)
});
export type LoginInput = z.infer<typeof LoginInput>;

/**
 * Resposta do login: dados públicos do usuário e do tenant. O token de sessão NÃO
 * volta no corpo — é gravado num cookie httpOnly pela API.
 */
export const LoginResponse = z.object({
  user: UserPublic,
  tenant: TenantPublic
});
export type LoginResponse = z.infer<typeof LoginResponse>;

/**
 * Entrada do onboarding self-serve (rota PÚBLICA/anônima).
 *
 * ⚠️ **O que esta rota faz mudou na 0006.** Ela não cria mais nada: grava um cadastro
 * pendente e manda um link de confirmação. Quem executa a transação da 0002 (tenant + owner
 * + trial) é `POST /onboarding/confirmar`, e é ela que devolve `OnboardingResponse`.
 *
 * `website` é honeypot anti-bot (padrão da casa): deve chegar vazio (preenchido = rejeitado).
 * Senha até 72 (teto do bcrypt, `SENHA_MAX`) — inalterado desde a 0002.
 *
 * ⚠️ **Não existe campo de plano aqui, e a ausência é a decisão** (2026-08-18). A 0006 chegou a
 * pedir `planoKey` no cadastro e o campo foi removido antes do merge: o teste grátis roda
 * sempre em `PLANO_TRIAL`, então escolher um degrau aqui não mudava nada durante os 14 dias.
 * Ver `specs/core/features/0006-cadastro-endurecido/spec.md` §Mudança de escopo. Se alguém for
 * trazer o campo de volta, note que ele seria escrito por uma rota **anônima** e ficaria
 * vizinho de `Subscription.planoKey` — a confusão entre os dois concederia plano pago a quem
 * digitasse o nome dele num formulário público.
 *
 * ⚠️ **Isto é um `ZodEffects`, não um `ZodObject`**, por causa do `superRefine` abaixo: não dá
 * para `.extend()`/`.pick()`/`.omit()` nele. Nenhum consumidor precisa disso hoje
 * (`zodResolver` aceita `ZodEffects` e a API usa `.parse`). Quem for estender: exporte o
 * objeto base separado e refine de novo.
 */
export const OnboardingInput = z
  .object({
    /** Mesma regra da alteração (core/0016): trim, 2–120, sem controle/invisível. */
    nomeEstabelecimento: NomeEstabelecimento,
    /**
     * Mesma regra de texto exibível (core/0027, D9): vira `User.nome`. Ele saiu do e-mail de
     * confirmação — era o lugar onde um atacante escrevia "sua senha provisória é X" —, mas segue
     * aparecendo no painel, e quebra de linha ou bidi não têm por que entrar.
     */
    nome: nomeExibivel(2, 120),
    email: z.string().email().max(160),
    /** Piso de senha nova (0006). O login continua aceitando as senhas antigas de 8. */
    senha: SenhaForte,
    /**
     * Confirmação de digitação. Atravessa a borda **de propósito**: a validação cruzada mora
     * no contrato, então a API recusa o par divergente em vez de confiar que o navegador
     * conferiu. O segredo já está no corpo — mandá-lo duas vezes não cria exposição nova, e
     * um typo aqui custaria uma conta que o próprio dono não abre (não há recuperação de
     * senha no sistema).
     */
    confirmacaoSenha: z.string(),
    website: z.string().max(0).optional()
  })
  .superRefine((valor, ctx) => {
    if (valor.senha !== valor.confirmacaoSenha) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["confirmacaoSenha"],
        message: "As senhas não conferem."
      });
    }

    // A regra de CONTEXTO só é aplicável aqui: um schema de string não enxerga os campos
    // vizinhos. Sem este bloco, `barbeariadoze1` passaria por ter 14 caracteres.
    for (const message of problemasDaSenha(valor.senha, [
      valor.email,
      valor.nome,
      valor.nomeEstabelecimento
    ])) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["senha"], message });
    }
  });
export type OnboardingInput = z.infer<typeof OnboardingInput>;

/**
 * Resposta da CONFIRMAÇÃO do cadastro (0006): mesmo shape do login (user + tenant). O
 * assinante termina logado — o token de sessão vai num cookie httpOnly, não no corpo.
 *
 * Continua com este nome porque continua sendo o desfecho do onboarding; o que mudou foi em
 * qual passo ele acontece.
 */
export const OnboardingResponse = z.object({
  user: UserPublic,
  tenant: TenantPublic
});
export type OnboardingResponse = z.infer<typeof OnboardingResponse>;
