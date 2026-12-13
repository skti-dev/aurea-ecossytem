import "reflect-metadata";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { authRoutes } from "./auth/routes";
import { onboardingRoutes } from "./onboarding/routes";
import { adminRoutes } from "./admin/routes";
import * as limitadoresAuth from "./auth/http/authRateLimiter";
import * as limitadoresCadastro from "./onboarding/http/onboardingRateLimiter";
import * as limitadoresAdmin from "./admin/http/adminRateLimiter";
import { ensureAdmin } from "./admin/http/ensureAdmin";
import {
  ensureAuthenticated,
  ensureAuthenticatedSemSessaoEsperada
} from "../shared/http/middlewares/ensureAuthenticated";

/**
 * GUARDA ESTRUTURAL da superfície anônima do núcleo (core/0026, #176, D5).
 *
 * Toda rota anônima do núcleo conta pelo GRUPO do IP — a rede /64 com o teto de sempre e, logo depois, o agregado do
 * bloco /56 com `FATOR_AGREGADO_56`× — como a superfície pública do agendamento (0036, `publicRoutes.gate.spec.ts`).
 * Um limitador que volte à chave padrão (`req.ip`, por endereço: o /64 escapa), um agregado com a chave da rede (nunca
 * dispararia: a rede barra antes) ou outro teto, ou uma rota anônima nova sem o par, quebram este teste.
 *
 * ⚠️ Se um teste daqui quebrou, a resposta quase nunca é atualizar a lista: é decidir, na spec, se a superfície anônima
 * deve crescer ou um teto deve afrouxar.
 */

const RAIZ_CORE = __dirname;

/** Sem comentários: um limitador citado num comentário não conta, e um comentado não engana. */
function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

interface Limitador {
  nome: string;
  corpo: string;
}

function limitadoresDe(fonte: string): Limitador[] {
  return [...fonte.matchAll(/export const (\w+) = rateLimit\(\{([\s\S]*?)\n\}\);/g)].map((m) => ({
    nome: m[1]!,
    corpo: m[2]!
  }));
}

const contarRateLimit = (fonte: string) => (fonte.match(/\brateLimit\(/g) ?? []).length;

const ARQUIVOS_ANONIMOS = [
  "auth/http/authRateLimiter.ts",
  "onboarding/http/onboardingRateLimiter.ts",
  "admin/http/adminRateLimiter.ts"
];

/** O único limitador desses arquivos que NÃO é anônimo: por usuário, depois do `ensureAuthenticated` (core/0021). */
const POR_USUARIO = "trocarSenhaRateLimiter";

/** Os que contam pela chave padrão de propósito: os webhooks (o remetente é o Stripe) e a cobrança (#189). */
const CHAVE_PADRAO = ["rateLimitWebhook", "rateLimitWebhookConnect", "rateLimitCobranca"];

describe("[core/0026] limitadores anônimos do núcleo: fonte", () => {
  const porArquivo = ARQUIVOS_ANONIMOS.map((arq) => {
    const fonte = semComentarios(readFileSync(join(RAIZ_CORE, arq), "utf8"));
    return { arq, fonte, limitadores: limitadoresDe(fonte) };
  });
  const todos = porArquivo.flatMap((a) => a.limitadores);
  const porNome = new Map(todos.map((l) => [l.nome, l]));

  it("17 limitadores declarados como `export const X = rateLimit({…})` — nenhum por outra forma", () => {
    for (const { arq, fonte, limitadores } of porArquivo) {
      expect(contarRateLimit(fonte), arq).toBe(limitadores.length);
    }
    expect(todos).toHaveLength(17);
  });

  it("cada limitador de rede conta pela rede /64 (`chaveDoIp`) e tem o seu agregado", () => {
    const daRede = todos.filter((l) => !l.nome.endsWith("Agregado") && l.nome !== POR_USUARIO);
    expect(daRede).toHaveLength(8);
    for (const l of daRede) {
      expect(l.corpo, l.nome).toMatch(/keyGenerator: chaveDoIp\b(?!56)/);
      expect(porNome.has(`${l.nome}Agregado`), `${l.nome}Agregado`).toBe(true);
    }
  });

  it("cada agregado conta pelo bloco /56, com o teto da rede × FATOR_AGREGADO_56 e a mesma janela", () => {
    const agregados = todos.filter((l) => l.nome.endsWith("Agregado"));
    expect(agregados).toHaveLength(8);
    for (const ag of agregados) {
      const rede = porNome.get(ag.nome.replace(/Agregado$/, ""));
      expect(rede, ag.nome).toBeDefined();
      expect(ag.corpo, ag.nome).toMatch(/keyGenerator: chaveDoIp56\b/);
      const maxRede = /\bmax: (\d+),/.exec(rede!.corpo)?.[1];
      const maxAgregado = /\bmax: (\d+) \* FATOR_AGREGADO_56,/.exec(ag.corpo)?.[1];
      expect(maxRede, rede!.nome).toBeDefined();
      expect(maxAgregado, ag.nome).toBe(maxRede);
      const janela = (c: string) => /windowMs: ([^,\n]+),/.exec(c)?.[1];
      expect(janela(ag.corpo), ag.nome).toBe(janela(rede!.corpo));
    }
  });

  it("[core/0043] só os quatro limitadores do admin pulam o acerto — e nenhum limitador pula o erro", () => {
    // D3 da core/0043 (#57): no admin, recarregar a página exige um login inteiro, e contar o acerto trancava o
    // operador fora. Em qualquer outro limitador anônimo, pular o acerto (ou o erro) é afrouxar um teto: é
    // decisão de spec, e este teste quebra para que ela seja tomada.
    const pulamAcerto = todos.filter((l) => /\bskipSuccessfulRequests:/.test(l.corpo)).map((l) => l.nome);
    expect(pulamAcerto.sort()).toEqual(
      [
        "adminDesafioRateLimiter",
        "adminDesafioRateLimiterAgregado",
        "adminLoginRateLimiter",
        "adminLoginRateLimiterAgregado"
      ].sort()
    );
    expect(todos.filter((l) => /\bskipFailedRequests:|\bskip:/.test(l.corpo)).map((l) => l.nome)).toEqual([]);
  });

  it("o por usuário segue por usuário (fora deste par, de propósito)", () => {
    expect(porNome.get(POR_USUARIO)?.corpo).toMatch(/keyGenerator: \(req: Request\) => req\.user\?\.id/);
  });
});

describe("[core/0026] nenhum limitador do núcleo nasce com a chave padrão sem estar na lista", () => {
  function fontes(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const caminho = join(dir, e.name);
      if (e.isDirectory()) return fontes(caminho);
      return e.name.endsWith(".ts") && !e.name.includes(".spec.") ? [caminho] : [];
    });
  }

  it("todo `rateLimit(` sob src/core é um `export const` com `keyGenerator`, ou está na lista fechada", () => {
    const semChave: string[] = [];
    for (const caminho of fontes(RAIZ_CORE)) {
      const fonte = semComentarios(readFileSync(caminho, "utf8"));
      const n = contarRateLimit(fonte);
      if (n === 0) continue;
      const limitadores = limitadoresDe(fonte);
      expect(limitadores.length, relative(RAIZ_CORE, caminho)).toBe(n);
      for (const l of limitadores) if (!/\bkeyGenerator:/.test(l.corpo)) semChave.push(l.nome);
    }
    expect(semChave.sort()).toEqual([...CHAVE_PADRAO].sort());
  });
});

describe("[core/0026] montagem: toda rota anônima do núcleo tem o par rede + bloco", () => {
  const L = { ...limitadoresAuth, ...limitadoresCadastro, ...limitadoresAdmin } as Record<string, unknown>;

  /** Rota anônima → o limitador de rede que ela monta (o agregado é o `…Agregado` dele). */
  const ESPERADO: Record<string, string | null> = {
    "post /auth/login": "authRateLimiter",
    "post /auth/senha/esquecida": "esqueciSenhaRateLimiter",
    "post /auth/senha/redefinir": "redefinirSenhaRateLimiter",
    // Só apaga o cookie: não lê credencial, não toca banco. Sem limitador, nomeada.
    "post /auth/logout": null,
    "post /onboarding/": "onboardingRateLimiter",
    "post /onboarding/confirmar": "confirmacaoRateLimiter",
    // core/0027 (D8): o descarte pelo link usa o MESMO par da confirmação — é o mesmo token sendo usado.
    "post /onboarding/descartar": "confirmacaoRateLimiter",
    "post /onboarding/reenviar": "reenvioRateLimiter",
    "post /admin/login": "adminLoginRateLimiter",
    "post /admin/login/totp": "adminDesafioRateLimiter",
    "post /admin/totp/ativar": "adminDesafioRateLimiter",
    "post /admin/login/recuperacao": "adminDesafioRateLimiter"
  };

  /** Os 16 limitadores anônimos, por identidade. */
  const CONHECIDOS = new Set(
    Object.values(ESPERADO)
      .filter((n): n is string => n !== null)
      .flatMap((n) => [L[n], L[`${n}Agregado`]])
  );

  const AUTENTICA = new Set<unknown>([ensureAuthenticated, ensureAuthenticatedSemSessaoEsperada, ensureAdmin]);

  interface Camada {
    handle: unknown;
    route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: unknown }> };
  }

  /** As rotas sem nenhum portão de sessão antes delas (nem `use`, nem no próprio `route.stack`). */
  function anonimas(prefixo: string, router: unknown): Array<{ assinatura: string; handles: unknown[] }> {
    const saida: Array<{ assinatura: string; handles: unknown[] }> = [];
    let autenticado = false;
    for (const c of (router as { stack: Camada[] }).stack) {
      if (!c.route) {
        if (AUTENTICA.has(c.handle)) autenticado = true;
        continue;
      }
      const handles = c.route.stack.map((s) => s.handle);
      if (autenticado || handles.some((h) => AUTENTICA.has(h))) continue;
      for (const metodo of Object.keys(c.route.methods)) {
        saida.push({ assinatura: `${metodo} ${prefixo}${c.route.path}`, handles });
      }
    }
    return saida;
  }

  const rotas = [
    ...anonimas("/auth", authRoutes),
    ...anonimas("/onboarding", onboardingRoutes),
    ...anonimas("/admin", adminRoutes)
  ];

  it("as rotas anônimas são exatamente as 12 conhecidas", () => {
    expect(rotas.map((r) => r.assinatura).sort()).toEqual(Object.keys(ESPERADO).sort());
  });

  it("cada uma monta o limitador de rede seguido IMEDIATAMENTE do seu agregado", () => {
    for (const { assinatura, handles } of rotas) {
      const nome = ESPERADO[assinatura];
      if (!nome) continue;
      const i = handles.indexOf(L[nome]);
      expect(i, `${assinatura}: ${nome}`).toBeGreaterThanOrEqual(0);
      expect(handles[i + 1], `${assinatura}: ${nome}Agregado`).toBe(L[`${nome}Agregado`]);
    }
  });

  it("nenhum limitador de fora entra numa rota anônima", () => {
    for (const { assinatura, handles } of rotas) {
      const limitadores = handles.filter(
        (h) => typeof (h as { resetKey?: unknown }).resetKey === "function"
      );
      for (const h of limitadores) expect(CONHECIDOS.has(h), assinatura).toBe(true);
      expect(limitadores).toHaveLength(ESPERADO[assinatura] ? 2 : 0);
    }
    expect(CONHECIDOS.size).toBe(16);
  });
});
