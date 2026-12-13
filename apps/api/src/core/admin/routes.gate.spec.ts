import "reflect-metadata";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AdminConta, AuditoriaItem, TenantAdminDetalhe, TenantAdminResumo } from "@aurea/contracts";
import { adminRoutes } from "./routes";

/**
 * GUARDA ESTRUTURAL da área administrativa (0008).
 *
 * Este arquivo é o que transforma a exceção à invariante 1 de **declarada** em **provável**.
 * Sem ele, "a exceção é uma lista fechada de seis leituras" seria uma frase na spec que o
 * código pode desmentir em silêncio na próxima feature.
 *
 * Forma herdada de `modules/agendamento/publicRoutes.gate.spec.ts` e
 * `core/billing/webhookRoutes.gate.spec.ts`: allowlist nomeada + leitura do **stack real** do
 * router. Nome e padrão são os da casa de propósito — inventar um terceiro formato para o mesmo
 * problema é como padrões divergem (achado **A2** do `invariantes-guard`).
 *
 * ⚠️ **Se um teste daqui quebrou, a resposta quase nunca é atualizar a lista.** É voltar em
 * `specs/core/features/0008-area-administrativa/spec.md` §Invariantes e decidir, por escrito,
 * se a superfície mais sensível do sistema deve mesmo crescer.
 */

const RAIZ_ADMIN = join(__dirname);
const RAIZ_SRC = join(__dirname, "..", "..");
/**
 * ⚠️ `scripts/` entra na varredura de append-only junto com `src/`.
 *
 * O CLI de bootstrap escreve na trilha (`admin.criado`, `admin.senha_redefinida`,
 * `admin.desativado`), então ele é um chamador legítimo — e é exatamente por isso que precisa
 * ser vigiado: um script de "limpar auditoria antiga" é uma ideia plausível de operação, e ele
 * nasceria fora de `src/`, onde nenhuma asserção olharia.
 */
const RAIZ_SCRIPTS = join(__dirname, "..", "..", "..", "scripts");

/**
 * As SEIS leituras cross-tenant, e nada mais (core/0043: a sexta é a E2).
 *
 * Inclui as leituras das **escritas** (`AlterarStatusTenantService` e
 * `RessincronizarAssinaturaTenantService` leem um tenant pela PK vinda do path param). Travar só
 * `leitura/` deixaria de fora justamente o caminho que também escreve — achado **A2**.
 */
const SERVICOS_DE_LEITURA = [
  "DetalharTenantService.ts",
  "ListarAuditoriaService.ts",
  "ListarTenantsService.ts",
  "ResumoPlataformaService.ts"
];

const SERVICOS_DE_ESCRITA = [
  "AlterarStatusTenantService.ts",
  /** core/0043 (#72): pede ao Stripe o estado atual da assinatura (caminho único do billing). */
  "RessincronizarAssinaturaTenantService.ts"
];

/** As rotas da superfície, na ordem em que o router as monta. */
const ROTAS_ANONIMAS = [
  "post /login",
  "post /login/totp",
  "post /totp/ativar",
  "post /login/recuperacao"
];

const ROTAS_AUTENTICADAS = [
  "get /tenants",
  "get /tenants/:tenantId",
  "get /resumo",
  "get /auditoria",
  "post /tenants/:tenantId/suspender",
  "post /tenants/:tenantId/reativar",
  "post /tenants/:tenantId/ressincronizar",
  // core/0044 — gestão das contas de super-admin (G1–G5). Sem tenant: categoria separada da exceção.
  "get /admins",
  "post /admins",
  "post /admins/:adminId/senha",
  "post /admins/:adminId/desativar",
  "post /admins/:adminId/reativar"
];

/**
 * core/0044: os arquivos de `services/contas/`, e nada mais. Um arquivo novo aqui é uma escrita nova sobre as
 * credenciais que veem todos os tenants — decisão de spec.
 */
const ARQUIVOS_DE_CONTAS = [
  "AlterarContaAdminService.ts",
  "CriarAdminService.ts",
  "ListarAdminsService.ts",
  "reautenticarAdmin.ts",
  "senhaGerada.ts",
  "travarContas.ts"
];

/**
 * Remove comentários antes de procurar padrões proibidos.
 *
 * ⚠️ **Não é asseio — sem isto o guarda dá falso positivo em si mesmo.** Os docstrings desta
 * feature CITAM as chamadas proibidas para explicar por que são proibidas
 * (`RegistrarAuditoriaService` documenta `auditoriaAdmin.update|delete|…` no texto). Um guarda
 * que acusa a própria documentação seria desligado na primeira semana — e um guarda desligado
 * não guarda nada.
 */
function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

/** Lê todos os `.ts` de produção sob um diretório (recursivo), ignorando testes. */
function fontes(raiz: string): Array<{ caminho: string; conteudo: string }> {
  const saida: Array<{ caminho: string; conteudo: string }> = [];
  for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
    const caminho = join(raiz, entrada.name);
    if (entrada.isDirectory()) {
      if (entrada.name === "node_modules" || entrada.name === "dist") continue;
      saida.push(...fontes(caminho));
    } else if (entrada.name.endsWith(".ts") && !entrada.name.includes(".spec.")) {
      saida.push({ caminho, conteudo: semComentarios(readFileSync(caminho, "utf8")) });
    }
  }
  return saida;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const camadas = (adminRoutes as any).stack as Array<any>;

/** Nome das funções middleware de uma camada de rota. */
function portoesDa(camada: { route?: { stack: Array<{ name: string }> } }): string[] {
  return camada.route?.stack.map((s) => s.name) ?? [];
}

/** `"get /tenants"` para cada camada que é rota. */
function assinaturaDa(camada: {
  route?: { path: string; methods: Record<string, boolean> };
}): string | null {
  if (!camada.route) return null;
  const metodo = Object.keys(camada.route.methods)[0];
  return `${metodo} ${camada.route.path}`;
}

describe("[0008] guarda estrutural da área administrativa", () => {
  describe("a exceção à invariante 1 é uma lista fechada", () => {
    it("existem exatamente QUATRO serviços de leitura cross-tenant", () => {
      // Um quinto arquivo aqui é uma leitura cross-tenant nova na superfície mais sensível do
      // sistema. Isso é decisão de spec, não de implementação.
      const arquivos = readdirSync(join(RAIZ_ADMIN, "services", "leitura"))
        .filter((n) => n.endsWith(".ts") && !n.includes(".spec."))
        .sort();

      expect(arquivos).toEqual([...SERVICOS_DE_LEITURA].sort());
    });

    it("existem exatamente DOIS serviços de escrita — e os dois leem cross-tenant pela PK", () => {
      const arquivos = readdirSync(join(RAIZ_ADMIN, "services", "escrita"))
        .filter((n) => n.endsWith(".ts") && !n.includes(".spec."))
        .sort();

      expect(arquivos).toEqual([...SERVICOS_DE_ESCRITA].sort());
    });

    it("nenhum serviço de admin toca modelo de MÓDULO, exceto `reserva.count`", () => {
      // `reserva.count` (L3) é a única consulta do sistema sobre `Reserva` sem `tenantId`, e ela
      // passa porque CONTAR não é servir o módulo: não renderiza, não notifica, não devolve
      // linha. `reserva.findMany` ao lado dela seria outra coisa inteiramente — e nenhum teste
      // reclamaria, porque as asserções acima são sobre nomes de arquivo (achado A2).
      const proibidos =
        /\b(?:prisma|tx|this\.prisma)\.(reserva\.(?!count\b)\w+|reservaServico\.\w+|servico\.\w+|profissional\.\w+|disponibilidadeSemanal\.\w+|bloqueio\.\w+|agendamentoConfig\.\w+|personalizacaoAgendamento\.\w+|consumidor\.\w+|sessaoConsumidor\.\w+|codigoAcessoConsumidor\.\w+)/;

      const violacoes = fontes(RAIZ_ADMIN)
        .filter((f) => proibidos.test(f.conteudo))
        .map((f) => f.caminho);

      expect(violacoes).toEqual([]);
    });

    it("nenhum serviço de admin escreve em `Subscription` (invariante 2)", () => {
      // Conceder ou cortar entitlement pela área administrativa colidiria com a 0005: a
      // assinatura é espelho do Stripe, e o próximo webhook sobrescreveria a escrita. Está em
      // §Escopo/Fora da spec — este teste é o que impede a ideia de voltar por descuido.
      const proibido = /\b(?:prisma|tx|this\.prisma)\.subscription\.(update|create|upsert|delete)/;

      const violacoes = fontes(RAIZ_ADMIN)
        .filter((f) => proibido.test(f.conteudo))
        .map((f) => f.caminho);

      expect(violacoes).toEqual([]);
    });

    it("de `core/billing` e `infra/stripe`, o admin importa SÓ a convergência e a ressincronização (core/0035, core/0043)", () => {
      // A alavanca pede ao Stripe pela convergência, que aplica pelo caminho único. Importar o
      // aplicador, o cliente do Stripe ou outro serviço de billing daqui seria o atalho que o
      // teste acima não vê: escrever cobrança SEM passar por `subscription.update` no admin.
      const importsDeBilling = fontes(RAIZ_ADMIN)
        .filter((f) => !f.caminho.endsWith(".spec.ts"))
        .flatMap((f) =>
          [...f.conteudo.matchAll(/from\s+"([^"]*(?:billing|infra\/stripe)[^"]*)"/g)].map(
            (m) => `${f.caminho.replace(/\\/g, "/").split("/").pop()} → ${m[1]}`
          )
        );

      expect(importsDeBilling.sort()).toEqual(
        [
          "AlterarStatusTenantService.ts → ../../../billing/services/ConvergirCobrancaDoTenantService",
          "RessincronizarAssinaturaTenantService.ts → ../../../../shared/infra/stripe/StripeClient",
          "RessincronizarAssinaturaTenantService.ts → ../../../billing/services/RessincronizarAssinaturaService"
        ].sort()
      );
    });

    it("[core/0043] do `StripeClient`, a E2 importa SÓ `cobrancaConfigurada` — nunca o cliente", () => {
      // `obterStripe` daqui seria o atalho que contorna o caminho único: falar com o Stripe e escrever a
      // assinatura sem passar pelo `RessincronizarAssinaturaService` (que confere o customer do tenant).
      const fonte = fontes(RAIZ_ADMIN).find((f) =>
        f.caminho.replace(/\\/g, "/").endsWith("escrita/RessincronizarAssinaturaTenantService.ts")
      )!;
      const nomes = /import\s*\{([^}]*)\}\s*from\s*"[^"]*infra\/stripe\/StripeClient"/.exec(fonte.conteudo)?.[1];
      expect(nomes?.split(",").map((n) => n.trim()).filter(Boolean)).toEqual(["cobrancaConfigurada"]);
      expect(fonte.conteudo).not.toMatch(/obterStripe/);
    });

    it("[core/0043] a E2 importa de fora de `core/admin` SÓ a lista fechada (G3)", () => {
      const fonte = fontes(RAIZ_ADMIN).find((f) =>
        f.caminho.replace(/\\/g, "/").endsWith("escrita/RessincronizarAssinaturaTenantService.ts")
      )!;
      const externos = [...fonte.conteudo.matchAll(/from\s+"(\.\.\/\.\.\/\.\.\/[^"]+)"/g)].map((m) => m[1]);

      expect(externos.sort()).toEqual(
        [
          "../../../../shared/errors/AppError",
          "../../../../shared/infra/stripe/StripeClient",
          "../../../billing/services/RessincronizarAssinaturaService"
        ].sort()
      );
      expect(fonte.conteudo).not.toMatch(/from\s+"[^"]*modules\//);
    });

    it("a alavanca importa de fora de `core/admin` SÓ a lista fechada (agendamento/0041, G1 do guard)", () => {
      // A porta das sessões do consumidor entrega a transação do admin a código do módulo: a única
      // escrita em tabela de módulo da área administrativa. Ela entra pela porta (o fonte da
      // implementação é travado por `revogarSessoes.gate.spec.ts`), nunca por import direto de
      // `modules/` — e o regex acima proíbe tocar os modelos do consumidor daqui.
      const fonte = fontes(RAIZ_ADMIN).find((f) =>
        f.caminho.replace(/\\/g, "/").endsWith("escrita/AlterarStatusTenantService.ts")
      )!;
      const externos = [...fonte.conteudo.matchAll(/from\s+"(\.\.\/\.\.\/\.\.\/[^"]+)"/g)].map((m) => m[1]);

      expect(externos.sort()).toEqual(
        [
          "../../../../shared/errors/AppError",
          "../../../billing/services/ConvergirCobrancaDoTenantService",
          "../../../tenants/RevogarSessoesPublicasDoTenant",
          "../../../tenants/services/AvisarStatusTenantService"
        ].sort()
      );
      expect(fonte.conteudo).not.toMatch(/from\s+"[^"]*modules\//);
    });

    it("nenhuma rota de admin monta `withTenant` ou `ensureEntitlement`", () => {
      // `withTenant` aqui resolveria o tenant a partir de `req.user`, que o `ensureAdmin` NÃO
      // popula — e `ensureEntitlement` não faz sentido: não existe assinatura da SeabraTech
      // com a SeabraTech.
      const nomes = camadas.flatMap((c) => [c.name, ...portoesDa(c)]);

      expect(nomes).not.toContain("withTenant");
      expect(nomes.filter((n) => String(n).startsWith("portao"))).toEqual([]);
    });
  });

  describe("ordem das camadas — o 503 depende dela", () => {
    it("`exigeConfiguracaoAdmin` é a PRIMEIRA camada do router", () => {
      // ⚠️ Uma rota registrada acima dele furaria o 503 sem erro nenhum aparecer, e a rota
      // perigosa é justamente `/admin/login`, que é anônima. Mesmo cuidado que o `⚠️ ORDEM (C1)`
      // de `shared/http/routes.ts` documenta desde a 0003 (achado A4).
      expect(camadas[0].name).toBe("exigeConfiguracaoAdmin");
      expect(camadas[0].route).toBeUndefined();
    });

    it("`ensureAdmin` vem DEPOIS das 4 rotas anônimas e ANTES de todo o resto", () => {
      const indiceEnsure = camadas.findIndex((c) => c.name === "ensureAdmin");
      expect(indiceEnsure).toBeGreaterThan(0);

      const antes = camadas
        .slice(0, indiceEnsure)
        .map(assinaturaDa)
        .filter((a): a is string => a !== null);
      const depois = camadas
        .slice(indiceEnsure)
        .map(assinaturaDa)
        .filter((a): a is string => a !== null);

      expect(antes).toEqual(ROTAS_ANONIMAS);
      expect(depois).toEqual(ROTAS_AUTENTICADAS);
    });

    it("`registrarLeituraAdmin` vem depois do `ensureAdmin` — o log precisa saber QUEM leu", () => {
      const iEnsure = camadas.findIndex((c) => c.name === "ensureAdmin");
      const iLog = camadas.findIndex((c) => c.name === "registrarLeituraAdmin");

      expect(iLog).toBeGreaterThan(iEnsure);
    });

    it("a superfície tem exatamente 16 rotas — nem uma a mais sem passar pela spec", () => {
      const rotas = camadas.map(assinaturaDa).filter((a): a is string => a !== null);
      expect(rotas).toEqual([...ROTAS_ANONIMAS, ...ROTAS_AUTENTICADAS]);
    });
  });

  describe("[core/0043] as projeções são travadas por chave", () => {
    // Até a 0043 a "projeção fechada" era convenção do `select`: o gate olhava arquivo, import e escrita,
    // e um campo a mais num schema de saída passava calado. Agora alargar a projeção quebra AQUI (o
    // contrato) — e os testes HTTP de chaves exatas do `admin.http.spec.ts` são a mesma trava do lado da
    // api, que não passa a saída pelo zod (G1). Cada campo novo é uma decisão de spec sobre a exceção.
    const chaves = (o: { shape: Record<string, unknown> }) => Object.keys(o.shape).sort();

    it("[core/0044] G1 — `AdminConta`: só booleanos derivados, nunca hash/segredo/contador", () => {
      expect(chaves(AdminConta)).toEqual(
        ["ativo", "bloqueado", "criadoEm", "email", "id", "nome", "totpAtivado"].sort()
      );
    });

    it("L1 — `TenantAdminResumo`", () => {
      expect(chaves(TenantAdminResumo)).toEqual(
        ["assinatura", "criadoEm", "id", "nome", "slug", "status"].sort()
      );
    });

    it("L2 — `TenantAdminDetalhe`, a `cobranca` e o `recebimento`", () => {
      expect(chaves(TenantAdminDetalhe)).toEqual(
        [
          "assinatura",
          "cobranca",
          "criadoEm",
          "id",
          "nome",
          "owner",
          "recebimento",
          "slug",
          "status",
          "stripeCustomerId",
          "usuarios"
        ].sort()
      );
      expect(chaves(TenantAdminDetalhe.shape.cobranca.unwrap())).toEqual(
        [
          "cancelaNoFimDoPeriodo",
          "cobrancaPausada",
          // core/0050 (#230): booleano derivado — nunca o `stripeSubscriptionId` nem o status cru.
          "cobravelNoStripe",
          "fimDoPeriodo",
          "pagamentoPendente",
          "reconciliadoEm",
          "sincronizadoEm",
          "trialEndsAt"
        ].sort()
      );
      expect(chaves(TenantAdminDetalhe.shape.recebimento)).toEqual(
        ["estado", "origem", "podeCobrar", "sincronizadoEm", "stripeContaId"].sort()
      );
    });

    it("L4 — `AuditoriaItem`", () => {
      expect(chaves(AuditoriaItem)).toEqual(
        [
          "acao",
          "adminEmail",
          "adminId",
          "categoria",
          "criadoEm",
          "id",
          "ip",
          "motivo",
          "resultado",
          "tenantId",
          "tenantNome",
          "alvoAdminEmail"
        ].sort()
      );
    });

    it("L4 lê de `tenant` SÓ `id`/`nome`, e SÓ dos ids da página (G2)", () => {
      const fonte = fontes(RAIZ_ADMIN).find((f) =>
        f.caminho.replace(/\\/g, "/").endsWith("leitura/ListarAuditoriaService.ts")
      )!.conteudo;
      const consultas = [...fonte.matchAll(/this\.prisma\.(\w+)\.(\w+)\(/g)].map((m) => `${m[1]}.${m[2]}`);
      expect(consultas.sort()).toEqual(
        ["auditoriaAdmin.count", "auditoriaAdmin.findMany", "tenant.findMany"].sort()
      );
      const chamada = /this\.prisma\.tenant\.findMany\(\{([\s\S]*?)\}\)/.exec(fonte)?.[1] ?? "";
      expect(chamada).toMatch(/where:\s*\{\s*id:\s*\{\s*in:\s*ids\s*\}\s*\}/);
      expect(/select:\s*\{([^}]*)\}/.exec(chamada)?.[1]?.replace(/\s/g, "")).toBe("id:true,nome:true");
    });
  });

  describe("[core/0050] a L2 lê o id da assinatura só para derivar o booleano", () => {
    // O gate de chaves acima trava o CONTRATO; a api não passa a saída pelo zod, e um teste HTTP só pega o vazamento se
    // o mock trouxer o id. Esta trava é do lado da api, sobre o texto: o id aparece só no `select` e no `Boolean(...)`,
    // e o serviço não espalha nenhuma das linhas lidas (invariantes-guard 4).
    const fonte = () =>
      fontes(RAIZ_ADMIN).find((f) =>
        f.caminho.replace(/\\/g, "/").endsWith("leitura/DetalharTenantService.ts")
      )!.conteudo;

    it("`stripeSubscriptionId` aparece exatamente duas vezes: no `select` e no `Boolean(...)`", () => {
      const texto = fonte();
      expect([...texto.matchAll(/stripeSubscriptionId/g)]).toHaveLength(2);
      expect(texto).toMatch(/stripeSubscriptionId:\s*true/);
      expect(texto).toMatch(/Boolean\(sub\.stripeSubscriptionId\)\s*&&\s*sub\.status\s*===\s*"ativa"/);
    });

    it("nenhum spread das linhas lidas no retorno", () => {
      // `...(sub)` e `Object.assign` também (invariantes-guard A2). O teste HTTP com o id no mock fecha o resto.
      expect(fonte()).not.toMatch(/\.\.\.\s*\(?\s*(sub|situacao|conta|tenant|owner)\b|Object\.assign/);
    });
  });

  describe("[core/0044] gestão das contas de super-admin — fora da exceção cross-tenant", () => {
    const RAIZ_CONTAS = join(RAIZ_ADMIN, "services", "contas");
    const fontesContas = () => fontes(RAIZ_CONTAS);
    const nome = (caminho: string) => caminho.replace(/\\/g, "/").split("/").pop()!;

    it("`services/contas/` tem exatamente os arquivos previstos", () => {
      const arquivos = readdirSync(RAIZ_CONTAS)
        .filter((n) => n.endsWith(".ts") && !n.includes(".spec."))
        .sort();
      expect(arquivos).toEqual([...ARQUIVOS_DE_CONTAS].sort());
    });

    it("o único modelo que a pasta toca é `platformAdmin` — qualquer que seja o nome da variável (G2 do guard)", () => {
      // Pela OPERAÇÃO, não pelo receptor: `t.tenant.findMany`, `db.user.update` ou `tx["subscription"]` também casam.
      // A trilha entra pelo `RegistrarAuditoriaService` (fora da pasta), nunca por `auditoriaAdmin.` aqui.
      const OPERACOES =
        "findUnique|findUniqueOrThrow|findFirst|findFirstOrThrow|findMany|create|createMany|update|updateMany|upsert|delete|deleteMany|count|aggregate|groupBy";
      const porPonto = new RegExp(String.raw`\.(\w+)\.(?:${OPERACOES})\(`, "g");
      const acessos = fontesContas().flatMap((f) =>
        [...f.conteudo.matchAll(porPonto)].map((m) => `${nome(f.caminho)}: ${m[1]}`)
      );
      expect(acessos.length).toBeGreaterThan(0);
      expect(acessos.filter((a) => !a.endsWith(": platformAdmin"))).toEqual([]);
      // Acesso por colchete e desestruturação de cliente: proibidos de vez (o regex acima não os veria).
      for (const f of fontesContas()) {
        expect(f.conteudo, nome(f.caminho)).not.toMatch(/\]\s*\.\s*(?:\w+)\s*\(|\b(?:prisma|tx)\s*\[/);
        expect(f.conteudo, nome(f.caminho)).not.toMatch(/const\s*\{[^}]*\}\s*=\s*(?:this\.)?(?:prisma|tx)\b/);
      }
    });

    it("negativo do varredor: ele pega receptor com outro nome", () => {
      const porPonto = /\.(\w+)\.(?:findMany|update)\(/g;
      const amostra = "await t.tenant.findMany({}); await db.user.update({});";
      expect([...amostra.matchAll(porPonto)].map((m) => m[1])).toEqual(["tenant", "user"]);
    });

    it("nenhuma menção a `tenantId` na pasta — gestão de conta não tem alvo de tenant", () => {
      for (const f of fontesContas()) expect(f.conteudo, nome(f.caminho)).not.toMatch(/\btenantId\b/);
    });

    it("o único SQL cru é UMA trava `FOR UPDATE` em `platform_admins`, com texto exato (G3 do guard)", () => {
      const todas = fontesContas().flatMap((f) =>
        [...f.conteudo.matchAll(/\$(?:query|execute)Raw\w*/g)].map((m) => `${nome(f.caminho)}: ${m[0]}`)
      );
      expect(todas).toEqual(["travarContas.ts: $queryRaw"]);
      for (const f of fontesContas()) expect(f.conteudo, nome(f.caminho)).not.toMatch(/Prisma\.raw\b|Unsafe\b/);
      const fonte = fontesContas().find((f) => nome(f.caminho) === "travarContas.ts")!.conteudo;
      const sqls = [...fonte.matchAll(/Prisma\.sql`([^`]*)`/g)].map((m) => m[1]);
      expect(sqls).toEqual([
        "SELECT id, email, ativo FROM platform_admins WHERE id IN (${Prisma.join(unicos)}) ORDER BY id FOR UPDATE"
      ]);
    });

    it("os imports da pasta são uma allowlist FECHADA, sem import dinâmico (G1 do guard)", () => {
      const imports = fontesContas().flatMap((f) =>
        [...f.conteudo.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]!)
      );
      expect([...new Set(imports)].sort()).toEqual(
        [
          "tsyringe",
          "@prisma/client",
          "@aurea/contracts",
          "node:crypto",
          "../../../../shared/errors/AppError",
          "../../../../shared/infra/cripto/cifraSimetrica",
          "../../../../shared/infra/cripto/senha",
          "../../../../shared/infra/totp/totp",
          "../../http/exigeConfiguracaoAdmin",
          "../RegistrarAuditoriaService",
          "../auth/contaDoDesafio",
          "./ListarAdminsService",
          "./reautenticarAdmin",
          "./senhaGerada",
          "./travarContas"
        ].sort()
      );
      for (const f of fontesContas()) expect(f.conteudo, nome(f.caminho)).not.toMatch(/\bimport\s*\(|\brequire\s*\(/);
    });

    it("as escritas de conta passam pela reautenticação e gravam a trilha NA transação", () => {
      for (const arquivo of ["CriarAdminService.ts", "AlterarContaAdminService.ts"]) {
        const fonte = fontesContas().find((f) => nome(f.caminho) === arquivo)!.conteudo;
        expect(fonte, arquivo).toMatch(/reautenticarAdmin\(/);
        expect(fonte, arquivo).toMatch(/travarContas\(tx,/);
        expect(fonte, arquivo).toMatch(/registrarNa\(tx,/);
        // `registrarNa` só para o que foi APLICADO; recusa vai pelo `registrar` (fora da transação que desfaz).
        const naTx = [...fonte.matchAll(/registrarNa\(tx,\s*\{([\s\S]*?)\}\)/g)].map((m) => m[1]!);
        expect(naTx.every((c) => /resultado:\s*"aplicado"/.test(c)), arquivo).toBe(true);
      }
      // E a reautenticação consome o código (anti-replay, G6 do guard).
      const reaut = fontesContas().find((f) => nome(f.caminho) === "reautenticarAdmin.ts")!.conteudo;
      expect(reaut).toMatch(/reservarTentativaSegundoFator\(/);
      expect(reaut).toMatch(/totpUltimoPasso:\s*\{\s*lt:\s*passo\s*\}/);
    });

    it("as quatro escritas mandam `Cache-Control: no-store` (a resposta pode levar senha)", () => {
      const escritas = camadas.filter(
        (c) => c.route && assinaturaDa(c)?.startsWith("post /admins")
      );
      expect(escritas).toHaveLength(4);
      for (const c of escritas) expect(portoesDa(c)[0], assinaturaDa(c)!).toBe("semCache");
    });

    it("o `select` da conta é a projeção exata — nada de hash, segredo, contador ou passo", () => {
      const fonte = fontesContas().find((f) => nome(f.caminho) === "ListarAdminsService.ts")!.conteudo;
      const select = /SELECT_CONTA = \{([^}]*)\}/.exec(fonte)?.[1]?.replace(/\s/g, "");
      expect(select).toBe("id:true,nome:true,email:true,ativo:true,totpAtivadoEm:true,bloqueadoAte:true,criadoEm:true");
      for (const f of fontesContas()) {
        expect(f.conteudo, nome(f.caminho)).not.toMatch(/senhaHash:\s*true|totpSecretCifrado:\s*true/);
      }
    });

    it("redefinir/reativar NÃO toca o segundo fator de outra pessoa (D4)", () => {
      const fonte = fontesContas().find((f) => nome(f.caminho) === "AlterarContaAdminService.ts")!.conteudo;
      expect(fonte).not.toMatch(/totpSecretCifrado|totpAtivadoEm|codigoRecuperacaoAdmin/);
    });

    it("a lista fechada cross-tenant continua com seis — gestão de contas não entrou nela", () => {
      expect(SERVICOS_DE_LEITURA.length + SERVICOS_DE_ESCRITA.length).toBe(6);
    });
  });

  describe("a trilha é append-only", () => {
    it("nenhum código de produção atualiza ou apaga `auditoriaAdmin`", () => {
      const proibido =
        /\bauditoriaAdmin\.(update|updateMany|delete|deleteMany|upsert)\b/;

      const violacoes = [...fontes(RAIZ_SRC), ...fontes(RAIZ_SCRIPTS)]
        .filter((f) => proibido.test(f.conteudo))
        .map((f) => f.caminho);

      expect(violacoes).toEqual([]);
    });

    it("nenhum SQL cru toca `auditoria_admin`", () => {
      // ⚠️ O Prisma tem duas portas além dos métodos do model: `$executeRaw` e `$queryRaw`. Um
      // `DELETE FROM auditoria_admin` passaria reto pela asserção acima, e um tripwire com o vão
      // de um DELETE avisa menos do que parece (achado A6).
      const violacoes = [...fontes(RAIZ_SRC), ...fontes(RAIZ_SCRIPTS)]
        .filter((f) => /\$(?:execute|query)Raw/.test(f.conteudo))
        .filter((f) => /auditoria_admin/.test(f.conteudo))
        .map((f) => f.caminho);

      expect(violacoes).toEqual([]);
    });

    it("`RegistrarAuditoriaService` só expõe `registrar` e `registrarNa`", () => {
      // Não há `atualizar` nem `remover` a serem "completados" depois: corrigir uma linha da
      // trilha é reescrever história, e a resposta é gravar um evento novo.
      const fonte = semComentarios(
        readFileSync(join(RAIZ_ADMIN, "services", "RegistrarAuditoriaService.ts"), "utf8")
      );
      const metodos = [...fonte.matchAll(/^\s{2}(?:async\s+)?(\w+)\s*\(/gm)]
        .map((m) => m[1])
        .filter((n) => n !== "constructor");

      expect(metodos.sort()).toEqual(["registrar", "registrarNa"]);
    });
  });

  describe("a sessão do admin não é cookie", () => {
    it("nenhum arquivo de `core/admin` toca cookie de sessão", () => {
      // ⚠️ Decisão D1, e é a metade *bearer* — não a metade *app novo* — que fecha o raio do
      // XSS no painel: o navegador anexa cookie pelo DESTINO da requisição, mas não anexa
      // `Authorization` sozinho.
      const violacoes = fontes(RAIZ_ADMIN)
        .filter((f) => /setSessionCookie|clearSessionCookie|res\.cookie|req\.cookies/.test(f.conteudo))
        .map((f) => f.caminho);

      expect(violacoes).toEqual([]);
    });
  });
});
