import "reflect-metadata";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { Router } from "express";
import { describe, expect, it } from "vitest";
import { authRoutes } from "./routes";
import {
  ensureAuthenticated,
  ensureAuthenticatedSemSessaoEsperada
} from "../../shared/http/middlewares/ensureAuthenticated";
import { withTenant } from "../../shared/http/middlewares/withTenant";
import { trocarSenhaRateLimiter } from "./http/authRateLimiter";

/**
 * GUARDAS ESTRUTURAIS da troca de senha e do aviso (core/0021).
 *
 * - **G1 — lista FECHADA de quem menciona `senhaHash` em `src/`.** Todo arquivo que troca a senha de
 *   um `User` existente dispara o aviso "sua senha foi alterada" (#42). Um regex de escrita não
 *   basta (achados CR4 da crítica e A7 do guard): `upsert`, `data` montado numa variável, SQL cru
 *   escapariam. Então qualquer arquivo NOVO que mencione `senhaHash` quebra este teste e obriga a
 *   decidir de que lado ele fica. Fora de `src/`, e fora do escopo do aviso: `scripts/admin.ts`
 *   (senha do SUPER-ADMIN, `platformAdmin`) e `prisma/seed.ts` (contas de demonstração).
 * - **G2 — o render do aviso só é usado pelo serviço do aviso**, que é quem passa pelo
 *   `EnviarEmailService` com o orçamento próprio.
 * - **G3 — a cadeia da rota privada nova**, lida por IDENTIDADE da pilha real do router (como o
 *   `sessaoEsperada.gate.spec.ts`): `ensureAuthenticated` antes do `withTenant`, o limiter depois
 *   dos dois, e NENHUM portão de entitlement — gestão de conta funciona com a assinatura vencida.
 *   O G-api2 daquele arquivo não cobre o `authRoutes` (não pode: as rotas anônimas falhariam).
 */
const RAIZ_API = join(__dirname, "..", "..", "..");
const RAIZ_SRC = join(RAIZ_API, "src");

/** Quem TROCA a senha de um `User` existente — tem de avisar. */
const TROCAM_SENHA = [
  "src/core/auth/services/RedefinirSenhaService.ts",
  "src/core/auth/services/TrocarSenhaService.ts"
];

/** Quem menciona `senhaHash` sem trocar a senha de um `User` existente — e por quê. */
const NAO_TROCAM = [
  "src/core/admin/services/auth/AutenticarAdminService.ts", // lê o hash do SUPER-ADMIN
  // core/0044: gestão das contas de SUPER-ADMIN pela interface — não é `User`. Quem perde a senha aqui é avisado pela
  // própria tela (a senha gerada aparece a quem age) e as sessões caem pelo `senhaAlteradaEm`.
  "src/core/admin/services/contas/AlterarContaAdminService.ts",
  "src/core/admin/services/contas/CriarAdminService.ts",
  "src/core/auth/services/AutenticarAssinanteService.ts", // lê o hash no login
  "src/core/onboarding/services/ConfirmarCadastroService.ts", // cria a conta (não é troca)
  "src/core/onboarding/services/IniciarCadastroService.ts" // grava o cadastro PENDENTE
];

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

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

const relativo = (caminho: string) => relative(RAIZ_API, caminho).split("\\").join("/");
const TODOS = fontes(RAIZ_SRC);

describe("G1 — quem troca a senha de um User avisa (lista fechada)", () => {
  const mencionam = TODOS.filter(({ conteudo }) => /\bsenhaHash\b/.test(conteudo)).map(
    ({ caminho }) => relativo(caminho)
  );

  it("anti-vacuidade: o varredor enxerga o RedefinirSenhaService", () => {
    expect(mencionam).toContain("src/core/auth/services/RedefinirSenhaService.ts");
  });

  it("a lista de quem menciona `senhaHash` é EXATAMENTE a conhecida", () => {
    expect([...mencionam].sort()).toEqual([...TROCAM_SENHA, ...NAO_TROCAM].sort());
  });

  it.each(TROCAM_SENHA)("%s dispara o aviso", (arquivo) => {
    const fonte = TODOS.find(({ caminho }) => relativo(caminho) === arquivo)!.conteudo;
    expect(fonte).toMatch(/this\.aviso\.execute\(/);
    expect(fonte).toMatch(/AvisarSenhaAlteradaService/);
  });
});

describe("G2 — o render do aviso só passa pelo serviço do aviso", () => {
  it("só o AvisarSenhaAlteradaService importa montarEmailSenhaAlterada", () => {
    const importam = TODOS.filter(({ conteudo }) =>
      /from\s+["'][^"']*montarEmailSenhaAlterada["']/.test(conteudo)
    ).map(({ caminho }) => relativo(caminho));
    expect(importam).toEqual(["src/core/auth/services/AvisarSenhaAlteradaService.ts"]);
  });
});

interface Camada {
  handle: unknown;
  route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: unknown }> };
}

function cadeiaDe(router: Router, metodo: string, caminho: string): unknown[] | undefined {
  const herdada: unknown[] = [];
  for (const camada of router.stack as unknown as Camada[]) {
    if (camada.route) {
      if (camada.route.path === caminho && camada.route.methods[metodo]) {
        return [...herdada, ...camada.route.stack.map((m) => m.handle)];
      }
    } else {
      herdada.push(camada.handle);
    }
  }
  return undefined;
}

describe("G3 — a cadeia de POST /auth/senha/trocar", () => {
  const cadeia = cadeiaDe(authRoutes, "post", "/senha/trocar");

  it("a rota existe (anti-vacuidade)", () => {
    expect(cadeia).toBeDefined();
  });

  it("ensureAuthenticated → withTenant → limiter, nessa ordem", () => {
    const i = cadeia!.indexOf(ensureAuthenticated);
    const j = cadeia!.indexOf(withTenant);
    const k = cadeia!.indexOf(trocarSenhaRateLimiter);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(j).toBeGreaterThan(i);
    expect(k).toBeGreaterThan(j);
  });

  it("confere a sessão esperada (não usa a variante do /me)", () => {
    expect(cadeia).not.toContain(ensureAuthenticatedSemSessaoEsperada);
  });

  it("SEM portão de entitlement — gestão de conta funciona com a assinatura vencida", () => {
    const nomes = cadeia!.map((h) => (h as { name?: string }).name ?? "");
    expect(nomes).not.toContain("portaoEntitlement");
    expect(nomes).not.toContain("portaoCarveOut");
  });
});
