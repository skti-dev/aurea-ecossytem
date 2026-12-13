import { Router, type Request, type Response } from "express";
import { z } from "zod";
import {
  AdminCodigoInput,
  AdminLoginInput,
  AdminRecuperacaoInput,
  AlterarStatusTenantInput,
  CriarAdminInput,
  GerirAdminInput,
  ListarAuditoriaQuery,
  ListarTenantsQuery,
  SuspenderTenantInput
} from "@aurea/contracts";
import { container } from "../../container";
import {
  adminDesafioRateLimiter,
  adminDesafioRateLimiterAgregado,
  adminLoginRateLimiter,
  adminLoginRateLimiterAgregado
} from "./http/adminRateLimiter";
import { ensureAdmin } from "./http/ensureAdmin";
import { exigeConfiguracaoAdmin } from "./http/exigeConfiguracaoAdmin";
import { registrarLeituraAdmin } from "./http/registrarLeituraAdmin";
import { AtivarTotpAdminService } from "./services/auth/AtivarTotpAdminService";
import { AutenticarAdminService } from "./services/auth/AutenticarAdminService";
import { ConcluirLoginAdminService } from "./services/auth/ConcluirLoginAdminService";
import { UsarCodigoRecuperacaoService } from "./services/auth/UsarCodigoRecuperacaoService";
import { AlterarContaAdminService, type OperacaoConta } from "./services/contas/AlterarContaAdminService";
import { CriarAdminService } from "./services/contas/CriarAdminService";
import { ListarAdminsService } from "./services/contas/ListarAdminsService";
import { AlterarStatusTenantService } from "./services/escrita/AlterarStatusTenantService";
import { RessincronizarAssinaturaTenantService } from "./services/escrita/RessincronizarAssinaturaTenantService";
import { DetalharTenantService } from "./services/leitura/DetalharTenantService";
import { ListarAuditoriaService } from "./services/leitura/ListarAuditoriaService";
import { ListarTenantsService } from "./services/leitura/ListarTenantsService";
import { ResumoPlataformaService } from "./services/leitura/ResumoPlataformaService";

/**
 * ÁREA ADMINISTRATIVA DA PLATAFORMA (0008) — a superfície do super-admin cross-tenant.
 *
 * ⚠️ **A ÚNICA superfície do Aurea que quebra a invariante 1 de propósito.** Todas as outras
 * derivam o tenant da sessão (privada) ou do slug do link (pública); esta cruza tenants por
 * definição, porque a pergunta que ela responde é sobre a plataforma.
 *
 * A exceção **não** é "o admin vê tudo" — isso seria largo demais para auditar. Ela é uma lista
 * fechada de **seis leituras nomeadas** (L1–L4, E1 e, desde a core/0043, E2), declarada em `spec.md`
 * §Invariantes, com projeção fechada em cada uma e travada pelo `routes.gate.spec.ts`. Acrescentar a
 * sétima quebra a suíte.
 *
 * INVARIANTES:
 * 1) Isolamento — **exceção declarada** (acima). ⚠️ Cruzar tenants é a exceção; consultar sem
 *    `tenantId` nunca foi: `DetalharTenantService` é escopado a UM tenant e filtra em todas as
 *    consultas derivadas. E `ensureAdmin` popula `req.admin`, **nunca** `req.user` — senão uma
 *    rota daqui que ganhasse `withTenant` resolveria um tenant em silêncio.
 * 2) Entitlement — **nenhuma exceção nova e nenhuma usada.** `ensureEntitlement` não aparece em
 *    rota nenhuma daqui, e não deve aparecer: não existe assinatura da SeabraTech com a
 *    SeabraTech. O admin não escreve **direto** em `Subscription` (o gate proíbe). As duas escritas
 *    alcançam a assinatura só **transitivamente**, pelo caminho único do billing, que aplica o que o
 *    Stripe disser: a E1 pede a pausa da cobrança (core/0035), a E2 pede o estado atual (core/0043).
 *    Nenhuma concede acesso por conta própria.
 * 3) Endurecimento — o login é anônimo e é o alvo mais valioso do sistema: rate-limit por IP,
 *    bloqueio POR CONTA no segundo fator (o que realmente fecha), zod forte, resposta genérica
 *    e **zero `Set-Cookie`** em desfecho nenhum.
 *
 * ## Gestão das contas de super-admin (core/0044) — G1 a G5, FORA da exceção
 *
 * As cinco rotas de `/admins` não cruzam tenant nenhum: `PlatformAdmin` e `AuditoriaAdmin` são da plataforma, sem
 * `tenantId`. Elas não entram na lista fechada acima (que segue com seis) — são uma categoria separada, com pasta
 * própria (`services/contas/`) que o gate trava a tocar só `platformAdmin` (e a trilha pelo serviço dela). Toda
 * escrita pede o código atual do autenticador de quem age (D2): o bearer sozinho não cria credencial nem derruba
 * ninguém. A senha gerada sai SÓ no corpo da resposta.
 *
 * ⚠️ **ORDEM DAS CAMADAS — é parte da garantia, não organização.**
 *
 * `exigeConfiguracaoAdmin` é a PRIMEIRA camada e vale para tudo, inclusive `/login`. Uma rota
 * registrada acima dele furaria o `503` sem erro nenhum aparecer, e a rota perigosa é justamente
 * a anônima. Mesmo cuidado que o `⚠️ ORDEM (C1)` de `shared/http/routes.ts` documenta desde a
 * 0003 — e aqui ele é afirmado por teste (`routes.gate.spec.ts` lê o stack real).
 */
const adminRoutes = Router();

// CAMADA 1, antes de tudo: sem segredo próprio, a superfície inteira é 503.
adminRoutes.use(exigeConfiguracaoAdmin);

/** IP para a trilha. `req.ip` já respeita o `trust proxy` do `app.ts`. */
const ipDe = (ip?: string) => ip ?? undefined;

// ---------------------------------------------------------------------------
// Autenticação (anônima) — 4 rotas, e NENHUMA delas emite sessão sem o 2º fator
// ---------------------------------------------------------------------------

/**
 * Passo 1: senha ⇒ **desafio**, nunca sessão.
 *
 * ⚠️ Nenhum `Set-Cookie` sai daqui nem de nenhuma rota deste arquivo. O token da sessão vai no
 * CORPO, e é o que faz um XSS no painel não alcançar `/admin` (decisão **D1**).
 */
adminRoutes.post("/login", adminLoginRateLimiter, adminLoginRateLimiterAgregado, async (req, res) => {
  const input = AdminLoginInput.parse(req.body);
  const desafio = await container
    .resolve(AutenticarAdminService)
    .execute({ ...input, ip: ipDe(req.ip) });
  res.json(desafio);
});

/** Passo 2: código do TOTP ⇒ sessão. */
adminRoutes.post("/login/totp", adminDesafioRateLimiter, adminDesafioRateLimiterAgregado, async (req, res) => {
  const input = AdminCodigoInput.parse(req.body);
  const sessao = await container
    .resolve(ConcluirLoginAdminService)
    .execute({ ...input, ip: ipDe(req.ip) });
  res.json(sessao);
});

/** Primeiro acesso: ativa o TOTP e devolve os códigos de recuperação — **uma única vez**. */
adminRoutes.post("/totp/ativar", adminDesafioRateLimiter, adminDesafioRateLimiterAgregado, async (req, res) => {
  const input = AdminCodigoInput.parse(req.body);
  const sessao = await container
    .resolve(AtivarTotpAdminService)
    .execute({ ...input, ip: ipDe(req.ip) });
  res.json(sessao);
});

/** Quebra-vidro: código de recuperação ⇒ sessão. **Ainda exige a senha** (via desafio). */
adminRoutes.post("/login/recuperacao", adminDesafioRateLimiter, adminDesafioRateLimiterAgregado, async (req, res) => {
  const input = AdminRecuperacaoInput.parse(req.body);
  const sessao = await container
    .resolve(UsarCodigoRecuperacaoService)
    .execute({ ...input, ip: ipDe(req.ip) });
  res.json(sessao);
});

// ---------------------------------------------------------------------------
// Daqui para baixo: tudo exige sessão de admin
// ---------------------------------------------------------------------------
adminRoutes.use(ensureAdmin);

// Leitura cross-tenant: registrada em LOG estruturado, nunca na tabela (decisão D4).
// Middleware e não chamada no handler — handler é fácil de esquecer quando a próxima rota nascer.
adminRoutes.use(registrarLeituraAdmin);

const UuidParam = z.string().uuid();

/** **L1** — lista de estabelecimentos. */
adminRoutes.get("/tenants", async (req, res) => {
  const query = ListarTenantsQuery.parse(req.query);
  res.json(await container.resolve(ListarTenantsService).execute(query));
});

/** **L2** — um estabelecimento. */
adminRoutes.get("/tenants/:tenantId", async (req, res) => {
  const tenantId = UuidParam.parse(req.params.tenantId);
  res.json(await container.resolve(DetalharTenantService).execute(tenantId));
});

/** **L3** — a plataforma em números (só agregados). */
adminRoutes.get("/resumo", async (_req, res) => {
  res.json(await container.resolve(ResumoPlataformaService).execute());
});

/** **L4** — a trilha. `tenantId` aqui é filtro de ALVO. */
adminRoutes.get("/auditoria", async (req, res) => {
  const query = ListarAuditoriaQuery.parse(req.query);
  res.json(await container.resolve(ListarAuditoriaService).execute(query));
});

/**
 * A alavanca — suspender.
 *
 * Desde a core/0035 serve a abuso, fraude **e** ao pedido do próprio lojista: a cobrança no Stripe é
 * pausada junto (`ConvergirCobrancaDoTenantService`), e o dono recebe um e-mail com a **categoria
 * pública** (`SuspenderTenantInput`, estrito). O `motivo` continua só na trilha.
 */
adminRoutes.post("/tenants/:tenantId/suspender", async (req, res) => {
  const tenantId = UuidParam.parse(req.params.tenantId);
  const { motivo, categoria, repeticao } = SuspenderTenantInput.parse(req.body);
  res.json(
    await container.resolve(AlterarStatusTenantService).execute({
      tenantId,
      novoStatus: "suspenso",
      motivo,
      categoria,
      // core/0050: "suspender de novo" — 409 se o status já não é `suspenso`.
      repeticao,
      admin: req.admin!,
      ip: ipDe(req.ip)
    })
  );
});

/** A alavanca — reativar. Retoma a cobrança pausada (core/0035). O corpo é estrito: sem categoria. */
adminRoutes.post("/tenants/:tenantId/reativar", async (req, res) => {
  const tenantId = UuidParam.parse(req.params.tenantId);
  const { motivo, repeticao } = AlterarStatusTenantInput.parse(req.body);
  res.json(
    await container.resolve(AlterarStatusTenantService).execute({
      tenantId,
      novoStatus: "ativo",
      motivo,
      // core/0050: "reativar de novo" — 409 se o status já não é `ativo`.
      repeticao,
      admin: req.admin!,
      ip: ipDe(req.ip)
    })
  );
});

/**
 * **E2** — ressincronizar a assinatura com o Stripe (core/0043, #72). O motivo é obrigatório, como na
 * alavanca: a trilha responde "por que". `POST`, então o `registrarLeituraAdmin` não a rotula de leitura.
 */
adminRoutes.post("/tenants/:tenantId/ressincronizar", async (req, res) => {
  const tenantId = UuidParam.parse(req.params.tenantId);
  const { motivo } = AlterarStatusTenantInput.parse(req.body);
  res.json(
    await container.resolve(RessincronizarAssinaturaTenantService).execute({
      tenantId,
      motivo,
      admin: req.admin!,
      ip: ipDe(req.ip)
    })
  );
});

// ---------------------------------------------------------------------------
// Gestão das contas de super-admin (core/0044, #49/#59) — sem tenant; ver o docstring do topo
// ---------------------------------------------------------------------------

/** **G1** — quem tem acesso. Leitura sem código: ver não muda nada. */
adminRoutes.get("/admins", async (_req, res) => {
  res.json(await container.resolve(ListarAdminsService).execute());
});

/**
 * A resposta leva uma senha em claro: nenhum cache (navegador, proxy) guarda (G9 do guard / CR4 da crítica).
 * Vale também para as respostas de erro — o header sai antes do handler.
 */
function semCache(_req: Request, res: Response, next: () => void) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/** **G2** — criar. A senha é gerada e devolvida uma vez (D7). */
adminRoutes.post("/admins", semCache, async (req, res) => {
  const input = CriarAdminInput.parse(req.body);
  res.json(
    await container.resolve(CriarAdminService).execute({ ...input, admin: req.admin!, ip: ipDe(req.ip) })
  );
});

/** **G3/G4/G5** — um handler por operação, um serviço para as três. */
function alterarConta(operacao: OperacaoConta) {
  return async (req: Request, res: Response) => {
    const alvoId = UuidParam.parse(req.params.adminId);
    const { motivo, codigoTotp } = GerirAdminInput.parse(req.body);
    res.json(
      await container.resolve(AlterarContaAdminService).execute({
        operacao,
        alvoId,
        motivo,
        codigoTotp,
        admin: req.admin!,
        ip: ipDe(req.ip)
      })
    );
  };
}

adminRoutes.post("/admins/:adminId/senha", semCache, alterarConta("senha"));
adminRoutes.post("/admins/:adminId/desativar", semCache, alterarConta("desativar"));
adminRoutes.post("/admins/:adminId/reativar", semCache, alterarConta("reativar"));

export { adminRoutes };
