import "dotenv/config";
import { z } from "zod";

/** `""` vira `undefined` ANTES da validação — ver o comentário nas envs de admin. */
function vazioComoAusente(schema: z.ZodType<string | undefined>) {
  return z.preprocess((v) => (v === "" ? undefined : v), schema);
}

/** Lista de origens separada por vírgula. Entradas vazias são descartadas (`""` vira `[]`). */
function listaDeOrigens(padrao: string) {
  return z
    .string()
    .default(padrao)
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
    );
}

/**
 * A origem está na forma EXATA que o navegador manda no header `Origin`?
 *
 * A whitelist compara por string. `https://x.dev/` (barra final), `HTTPS://x.dev` ou
 * `https://x.dev:443` nunca casariam com o header — e, pior, escapariam da checagem de
 * sobreposição entre as duas listas (achado A2 da 0022). `*` e `null` não são URL de origem.
 */
function origemCanonica(origem: string): boolean {
  try {
    const url = new URL(origem);
    return (url.protocol === "http:" || url.protocol === "https:") && url.origin === origem;
  } catch {
    return false;
  }
}

const objetoEnv = z.object({
  // Ambiente de execução. Usado só para RECUSAR no boot configuração insegura em produção (core/0034:
  // e-mail só por `ses` — antes, desde a 0006, era um aviso) — nunca para mudar regra de negócio, que
  // deve valer igual em todo lugar.
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(1),
  JWT_EXPIRES_IN: z.string().default("7d"),
  API_PORT: z.coerce.number().default(3333),
  // Liga o atributo Secure do cookie de sessão (exige HTTPS). Deixe false em dev
  // 100% local (http://localhost); ligue em produção/tunnel HTTPS.
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  // Confiança em proxy reverso (Cloudflare tunnel/CDN) para resolver o IP real do
  // cliente a partir do X-Forwarded-For — base do rate-limit por IP (INVARIANTE 3).
  // Valor = nº de saltos de proxy (1 = um túnel). "false" (default) em dev 100% local;
  // NUNCA use "true" (confia em qualquer XFF → spoofável e recusado pelo rate-limit).
  TRUST_PROXY: z
    .string()
    .default("false")
    .transform((v) => {
      if (v === "false") return false;
      if (v === "true") return true;
      const n = Number(v);
      return Number.isInteger(n) && n >= 0 ? n : v;
    }),
  // CORS em DUAS listas (core/0022), e a diferença entre elas é o cookie:
  // - `CORS_ORIGINS`: origens COM credenciais (painel + agendar — quem usa o cookie de sessão).
  //   Recebem CORS em tudo, MENOS em `/admin`.
  // - `CORS_ORIGINS_ADMIN`: origens do app administrativo. SEM credenciais (a sessão do admin é
  //   bearer em memória, decisão D1 da 0008) e SÓ em `/admin`. Default vazio: produção sem admin
  //   não abre origem nenhuma.
  // ⚠️ A origem do admin NUNCA vai em `CORS_ORIGINS`: ali ela herdaria o direito de mandar o cookie
  // do LOJISTA à api. O `superRefine` abaixo derruba o boot se uma origem estiver nas duas.
  CORS_ORIGINS: listaDeOrigens("http://localhost:5173,http://localhost:5174"),
  CORS_ORIGINS_ADMIN: listaDeOrigens(""),
  // Redis para o hold de reserva (0003). Default local; a conexão é preguiçosa
  // (lazyConnect), então a api sobe sem Redis — o hold é fail-closed se ele faltar.
  REDIS_URL: z.string().url().default("redis://localhost:6380"),
  /**
   * Desligamento gracioso (core/0024): quanto o processo espera, depois de um SIGTERM/SIGINT (ou do pedido do runner
   * de dev), o HTTP e os jobs ativos terminarem antes de sair assim mesmo. O padrão de 8 s cabe nos 10 s do
   * `docker stop`; quando houver deploy, a carência do orquestrador tem de ser ≥ prazo + 2 s. Estourado, o job em
   * andamento vira stall (volta pela trava, até 150 s) — como antes desta spec.
   */
  DESLIGAMENTO_PRAZO_MS: z.coerce.number().int().min(1_000).max(60_000).default(8_000),
  // Storage R2 (Cloudflare) para imagens de marca — logo/ícone (0008). TODAS opcionais:
  // sem elas a api sobe normal e o upload é fail-closed (erro claro, nada quebra). Bucket
  // é PÚBLICO (só imagem de marca) servido por URL direta (R2_PUBLIC_URL). Provisionar o
  // bucket com GetObject anônimo e ListBucket NEGADO (senão dá pra enumerar tenants).
  R2_ACCOUNT_ID: z.string().min(1).optional(),
  R2_ACCESS_KEY_ID: z.string().min(1).optional(),
  R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  R2_BUCKET: z.string().min(1).optional(),
  R2_PUBLIC_URL: z.string().url().optional(),
  // Notificações (0006). Transporte de e-mail: "log" (default, offline — só registra),
  // "ethereal" (conta de teste do nodemailer; loga a URL de preview) ou "ses" (produção,
  // AWS SES via @aws-sdk/client-ses; credenciais pelo ambiente/role, nunca no repo).
  EMAIL_TRANSPORTE: z.enum(["log", "ethereal", "ses"]).default("log"),
  EMAIL_FROM: z.string().min(1).default("Aurea <nao-responda@aurea.app>"),
  // Região do SES (só usada quando EMAIL_TRANSPORTE=ses).
  AWS_REGION: z.string().min(1).default("us-east-1"),
  // Contato de suporte que o LOJISTA lê (core/0035, D5): o `Reply-To` e o endereço escrito nos avisos de
  // suspensão e reativação — o remetente é `nao-responda@`, e sem isto "responda este e-mail" seria mentira.
  // Obrigatório em produção (abaixo); fora dela, o aviso usa `suporte@aurea.app` como marcador.
  SUPORTE_EMAIL: vazioComoAusente(z.string().email().optional()),
  // Para onde vão os ALERTAS À OPERAÇÃO (core/0035, D7, #73): contestação, pausa que não convergiu, webhook
  // recusado, silêncio do webhook. É a SeabraTech, nunca o lojista. Obrigatório em produção; fora dela,
  // ausente ⇒ o alerta vai só para o log (`[alerta-operacao]`).
  ALERTA_OPERACAO_EMAIL: vazioComoAusente(z.string().email().optional()),
  // Acesso do consumidor por código (agendamento/0023). Três tetos que valem com rotação de IP:
  // - DESTINO: códigos por e-mail na janela de notificação (1 h), num orçamento PRÓPRIO, separado
  //   do `NOTIF_DESTINO_LIMITE` do core — senão pedir códigos para o e-mail de um lojista calava a
  //   redefinição de senha dele (S2 do invariantes-guard);
  // - GLOBAL de e-mails NOVOS (sem cadastro em lugar nenhum daquele tenant), por hora: o cadastro
  //   self-service multiplica o teto por estabelecimento, e o remetente é o de toda a plataforma;
  // - GLOBAL de CONHECIDOS (já consumidores), por hora, num balde separado: esgotar o dos novos com
  //   endereços aleatórios não pode tirar o acesso de quem já é cliente (N1 da 2ª passada).
  CONSUMIDOR_CODIGO_DESTINO_LIMITE: z.coerce.number().int().min(1).default(3),
  CONSUMIDOR_CODIGO_GLOBAL_LIMITE: z.coerce.number().int().min(1).default(1000),
  CONSUMIDOR_CODIGO_CONHECIDOS_LIMITE: z.coerce.number().int().min(1).default(5000),
  // Base pública da tela de agendar — monta o link self-service no e-mail (slug + token).
  APP_AGENDAR_URL: z.string().url().default("http://localhost:5174"),
  // Fila de notificações (BullMQ sobre o REDIS_URL). Retentativas do job e teto anti-abuso
  // por destino (e-mail) numa janela — fecha e-mail-bombing da mesma vítima across tenants.
  NOTIF_MAX_TENTATIVAS: z.coerce.number().int().min(1).default(3),
  NOTIF_DESTINO_LIMITE: z.coerce.number().int().min(1).default(5),
  NOTIF_TENANT_LIMITE: z.coerce.number().int().min(1).default(200),
  NOTIF_DESTINO_JANELA_MS: z.coerce.number().int().min(1000).default(3600000),
  // Avisos ao DONO do estabelecimento (agendamento/0032), fora dos tetos do cliente (`notif:destino`/`notif:tenant`):
  // - TENANT: o destino é fixo e o e-mail do dono é único na plataforma, então o teto por tenant É o teto por
  //   destino — calibrado no movimento real (cada reserva gera no máximo 2 avisos), não nos 200 do cliente: o
  //   ciclo anônimo hold → confirmar → cancelar se repete. Estourado, sai UM e-mail de pausa por janela;
  // - GLOBAL: o remetente é o de toda a plataforma. Só é incrementado DEPOIS do teto do tenant e só além do
  //   10º aviso de cada tenant — estabelecimento de movimento normal nunca é cortado por outro.
  NOTIF_AVISO_TENANT_LIMITE: z.coerce.number().int().min(1).default(40),
  NOTIF_AVISO_GLOBAL_LIMITE: z.coerce.number().int().min(1).default(3000),
  // Stripe Billing (0005) — assinatura do lojista. TODAS opcionais: sem elas a api sobe
  // normal e só a cobrança fica indisponível (fail-closed com erro claro), mesmo padrão do R2.
  // Chave secreta: Dashboard → Developers → API keys (`sk_test_…` / `sk_live_…`).
  STRIPE_SECRET_KEY: z.string().min(1).optional(),
  // Segredo de assinatura do webhook: Dashboard → Developers → Webhooks → o endpoint →
  // "Signing secret" (`whsec_…`). ⚠️ O `stripe listen` da CLI emite um whsec DIFERENTE.
  // Sem esta env o webhook RECUSA tudo (503): jamais aceitar evento sem verificar.
  STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
  // Stripe CONNECT (core/0020) — segredo do endpoint de "Events on Connected accounts"
  // (`/webhooks/stripe-connect`). É OUTRO endpoint, com OUTRO segredo: o do Billing não valida
  // evento Connect, nem o contrário. Sem esta env o webhook Connect recusa tudo (503) e a tela de
  // Recebimentos segue pela releitura sob demanda. Checklist completo no `.env.example`.
  STRIPE_CONNECT_WEBHOOK_SECRET: z.string().min(1).optional(),
  // Stripe CONNECT — OAuth (core/0041, #132): o `client_id` (`ca_…`) da plataforma, para o lojista VINCULAR a conta
  // Stripe que já tem. Dashboard → Settings → Connect → Onboarding options → OAuth (um por modo: teste e produção).
  // Lá também se cadastra o redirect URI `<APP_PAINEL_URL>/recebimentos/vinculo`. Sem esta env, o botão "Já tenho conta
  // no Stripe" não aparece e as rotas de vínculo respondem 503; criar conta (0020) continua igual.
  STRIPE_CONNECT_CLIENT_ID: z
    .string()
    .regex(/^ca_[A-Za-z0-9]+$/, "STRIPE_CONNECT_CLIENT_ID deve começar com ca_")
    .optional(),
  // Price de cada PLANO (`price_…`). REDE do catálogo: quem manda é `PlanoCatalog.stripePriceId`
  // no banco; estas envs cobrem o bootstrap de um ambiente novo, para não exigir UPDATE no
  // banco antes do 1º checkout. Plano sem preço (nem no catálogo, nem aqui) simplesmente NÃO
  // é oferecido no paywall — degrada, não quebra.
  STRIPE_PRICE_BASICO: z.string().min(1).optional(),
  STRIPE_PRICE_STANDARD: z.string().min(1).optional(),
  STRIPE_PRICE_PREMIUM: z.string().min(1).optional(),
  // Base do painel — monta success_url/cancel_url do checkout e o retorno do portal.
  APP_PAINEL_URL: z.string().url().default("http://localhost:5173"),
  // --- Reconciliação com o Stripe (0013). Todas com default: a api sobe sem nenhuma delas.
  //
  // O contexto: a 0005 depende só do webhook para saber o que aconteceu com uma assinatura, e
  // em 2026-09-24 descobrimos que webhook perdido é um estado alcançável e PERMANENTE (sem
  // endpoint cadastrado, o Stripe nem enfileira). O `fimDoPeriodo` congela, o teto do período
  // pago dispara, e um assinante pagante é cortado sem que nada acuse.
  //
  // De quanto em quanto tempo a varredura roda. Cada rodada visita no máximo
  // RECONCILIACAO_TETO linhas, em RODÍZIO (as menos recentemente perguntadas primeiro) — então
  // o intervalo máximo entre duas visitas da MESMA linha é
  // `linhas / TETO × INTERVALO`, e é esse número que a rodada loga.
  RECONCILIACAO_INTERVALO_MIN: z.coerce.number().int().min(1).default(60),
  RECONCILIACAO_TETO: z.coerce.number().int().min(1).default(50),
  // Quanto tempo uma linha fica sem ser perguntada de novo. Vale para a varredura E para a
  // disparada oportunista — é o que impede um F5 em laço de virar uma chamada ao Stripe por
  // request. ⚠️ O carimbo é gravado ANTES da chamada, inclusive quando ela falha: cooldown que
  // só conta acerto não é cooldown, é convite a martelar o gateway quando ele já está recusando.
  RECONCILIACAO_COOLDOWN_MIN: z.coerce.number().int().min(1).default(30),
  // Ramo C do predicado de suspeita: assinatura `ativa` que não é perguntada há tantos dias.
  // ⚠️ É o ramo que enxerga os eventos que CORTAM acesso (cancelamento no portal, downgrade,
  // cancelamento agendado). Sem ele, a reconciliação só corrigiria o que devolve acesso — o
  // lado barulhento, de que o lojista reclama — e deixaria o silencioso exatamente onde estava.
  RECONCILIACAO_DIAS_C: z.coerce.number().int().min(1).default(3),
  // A partir de quantos dias sem NENHUM webhook o sistema passa a gritar. O sinal existe desde
  // a 0005 (o ledger `stripe_webhook_events`), só não era olhado por ninguém: foi ele que
  // diagnosticou o incidente, 36 dias depois.
  WEBHOOK_SILENCIO_DIAS: z.coerce.number().int().min(1).default(3),
  // Desliga a disparada oportunista (a que roda dentro do GET /assinatura) sem mexer na
  // varredura. ⚠️ Exige REINICIAR o processo: `env` é `schemaEnv.parse` na importação, e o deploy
  // aqui é manual. Não é kill-switch em tempo real, e chamá-lo assim seria mentira.
  // --- Pagamento online na reserva (agendamento/0029). Job que fecha o que o webhook não avisou:
  // pagamento feito e não confirmado, sessão vencida, Pix não pago, reembolso pendente. Só sobe com o
  // Stripe configurado. Cada rodada visita no máximo 50 linhas de cada tipo, em rodízio.
  PAGAMENTOS_RECONCILIACAO_MIN: z.coerce.number().int().min(1).default(5),
  // --- Cancelamento de reserva PAGA pelo cliente (agendamento/0030). Freio de operação: "false" devolve o
  // comportamento da 0029 (409 RESERVA_PAGA, "fale com o estabelecimento"). DEFAULT false de propósito: o roteiro
  // de deploy sobe a instância nova desligada, derruba a antiga (cujo job reembolsaria INTEGRAL um pedido parcial)
  // e só então liga. Molde enum (um z.coerce.boolean leria "false" como verdadeiro). Exige reiniciar.
  CANCELAMENTO_PAGO_CLIENTE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  RECONCILIACAO_OPORTUNISTA: z
    .enum(["ligada", "desligada"])
    .default("ligada")
    .transform((v) => v === "ligada"),
  // --- Área administrativa da plataforma (0008). TODAS opcionais, mesmo padrão do Stripe/R2:
  // a api sobe sem elas e só a superfície `/admin/*` fica indisponível (503, fail-closed).
  //
  // ⚠️ `ADMIN_JWT_SECRET` NUNCA cai de volta no `JWT_SECRET`, e não pode ser IGUAL a ele. A
  // separação entre a sessão do assinante e a do super-admin é CRIPTOGRÁFICA de propósito
  // (decisão D8): com segredos distintos, um token do painel não passa nem no `jwt.verify` do
  // `ensureAdmin`. Com os dois iguais, a defesa vira uma comparação de claim — que é exatamente
  // o que ela existe para não ser. O `exigeConfiguracaoAdmin` recusa a superfície inteira nesse
  // caso (achado A3 do `invariantes-guard`).
  //
  // ⚠️ O `.transform` que troca string VAZIA por `undefined` não é asseio. `.min(1).optional()`
  // sozinho aceita ausência mas RECUSA `""` — e `ADMIN_JWT_SECRET=` no `.env` é exatamente como
  // alguém expressa "quero desligar a área administrativa". Sem o transform, esse gesto derruba
  // a **api inteira** no boot (o `env.ts` valida na importação) em vez de desligar só a
  // superfície que se queria desligar. O modo de falha certo aqui é 503 em `/admin`, não a
  // plataforma fora do ar.
  ADMIN_JWT_SECRET: vazioComoAusente(z.string().min(1).optional()),
  ADMIN_JWT_EXPIRES_IN: z.string().default("8h"),
  // Chave de cifra do segredo TOTP em repouso: 32 bytes em base64
  // (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`).
  // Sem ela o segundo fator ficaria em claro no banco, e um dump entregaria o 2FA inteiro.
  ADMIN_TOTP_KEY: vazioComoAusente(z.string().min(1).optional())
});

/**
 * Schema completo, com as regras que cruzam variáveis. Exportado para o teste da validação
 * (`env.cors.spec.ts`) exercitá-lo sem reimportar este módulo.
 */
export const schemaEnv = objetoEnv.superRefine((v, ctx) => {
  for (const [nome, lista] of [
    ["CORS_ORIGINS", v.CORS_ORIGINS],
    ["CORS_ORIGINS_ADMIN", v.CORS_ORIGINS_ADMIN]
  ] as const) {
    for (const origem of lista) {
      if (!origemCanonica(origem)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [nome],
          message: `Origem "${origem}" em ${nome} não está na forma exata do header Origin (ex.: "https://painel.exemplo.com" — http/https, minúsculas, sem barra final, sem caminho, sem porta padrão).`
        });
      }
    }
  }

  for (const origem of v.CORS_ORIGINS_ADMIN) {
    if (v.CORS_ORIGINS.includes(origem)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["CORS_ORIGINS"],
        message: `Origem "${origem}" está em CORS_ORIGINS e em CORS_ORIGINS_ADMIN. Credenciais são só para painel/agendar: tire a origem do admin de CORS_ORIGINS.`
      });
    }
  }

  /**
   * E-mail em produção só pelo `ses` (core/0034, #111). O `log` (o padrão, quando a env falta) escreve o
   * corpo do e-mail no log — código de acesso do consumidor, link de redefinição de senha, link de
   * confirmação de cadastro —, e o `ethereal` loga a URL de preview, que abre o e-mail inteiro (e não
   * entrega nada a ninguém). Em produção isso faz do log uma credencial: a api não sobe. Até a 0034 era só
   * um aviso no `server.ts`. ⚠️ Vale só com `NODE_ENV=production` declarado (R-2 da spec).
   */
  if (v.NODE_ENV === "production" && v.EMAIL_TRANSPORTE !== "ses") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["EMAIL_TRANSPORTE"],
      message: `EMAIL_TRANSPORTE=${v.EMAIL_TRANSPORTE} em produção: o "log" escreve códigos de acesso e links de redefinição de senha no log, e o "ethereal" loga a URL que abre o e-mail. Configure EMAIL_TRANSPORTE=ses.`
    });
  }

  /**
   * Os dois endereços da core/0035 em produção (D9). Um alerta que cai em silêncio por env esquecida é o
   * defeito do #73 um nível acima; um aviso de suspensão sem contato deixa o lojista sem caminho de volta.
   */
  if (v.NODE_ENV === "production" && !v.SUPORTE_EMAIL) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["SUPORTE_EMAIL"],
      message:
        "SUPORTE_EMAIL ausente em produção: é o contato que o lojista lê (e o Reply-To) nos avisos de suspensão e reativação."
    });
  }
  if (v.NODE_ENV === "production" && !v.ALERTA_OPERACAO_EMAIL) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["ALERTA_OPERACAO_EMAIL"],
      message:
        "ALERTA_OPERACAO_EMAIL ausente em produção: sem ele, contestação, pausa que não convergiu e silêncio do webhook só vão para o log."
    });
  }
});

/** Variáveis de ambiente validadas. Falha cedo se algo essencial faltar. */
export const env = schemaEnv.parse(process.env);
