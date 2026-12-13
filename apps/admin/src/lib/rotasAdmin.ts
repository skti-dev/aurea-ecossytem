/**
 * As **dezesseis** rotas da área administrativa — e o app não conhece uma décima sétima.
 *
 * ⚠️ **Isto é uma allowlist, não uma conveniência de refactor.** A área administrativa é a
 * única superfície do Aurea que quebra a invariante 1 de propósito, e a exceção é uma **lista
 * fechada** (ver `packages/contracts/src/core/admin.ts:15`). Do lado da api ela é travada pelo
 * `core/admin/routes.gate.spec.ts`; deste lado, por `guardas.gate.spec.ts`, que afirma duas
 * coisas:
 *
 * 1. nenhum caminho `/admin/...` literal existe em `src/` fora deste arquivo;
 * 2. todo call-site do cliente HTTP recebe um identificador daqui — nunca um literal, nunca
 *    uma expressão montada (`api.get("/admin" + x)` escaparia da regra 1).
 *
 * Acrescentar uma rota aqui quebra a contagem e a suíte. **É para quebrar**: rota nova na área
 * administrativa é decisão de spec, não de tela.
 *
 * As quatro primeiras são anônimas (o login); as outras exigem sessão de admin. A décima
 * primeira (`ressincronizar`) nasceu na core/0043 (#72), por decisão do gate; as cinco últimas, de gestão das contas
 * de super-admin, na core/0044 (#49/#59). ⚠️ `admins` e `criarAdmin` são o MESMO caminho com verbos diferentes, e
 * são duas chaves de propósito: o teste conta chaves **e** call-sites contra o mesmo total — uma chave por chamada.
 */
export const ROTAS_ADMIN = {
  // --- anônimas ---------------------------------------------------------
  login: "/admin/login",
  loginTotp: "/admin/login/totp",
  totpAtivar: "/admin/totp/ativar",
  loginRecuperacao: "/admin/login/recuperacao",

  // --- com sessão -------------------------------------------------------
  tenants: "/admin/tenants",
  tenant: (tenantId: string) => `/admin/tenants/${tenantId}`,
  resumo: "/admin/resumo",
  auditoria: "/admin/auditoria",
  suspender: (tenantId: string) => `/admin/tenants/${tenantId}/suspender`,
  reativar: (tenantId: string) => `/admin/tenants/${tenantId}/reativar`,
  /** core/0043 (#72): pede ao Stripe o estado atual da assinatura (E2). */
  ressincronizar: (tenantId: string) => `/admin/tenants/${tenantId}/ressincronizar`,

  // --- gestão das contas de super-admin (core/0044) — sem tenant ---------
  /** G1 — `GET`: quem tem acesso. */
  admins: "/admin/admins",
  /** G2 — `POST`: criar (mesmo caminho do `admins`, outro verbo). */
  criarAdmin: "/admin/admins",
  /** G3 */
  redefinirSenhaAdmin: (adminId: string) => `/admin/admins/${adminId}/senha`,
  /** G4 */
  desativarAdmin: (adminId: string) => `/admin/admins/${adminId}/desativar`,
  /** G5 */
  reativarAdmin: (adminId: string) => `/admin/admins/${adminId}/reativar`
} as const;

/** Quantas rotas a superfície tem. O teste estrutural compara com este número. */
export const TOTAL_ROTAS_ADMIN = 16;
