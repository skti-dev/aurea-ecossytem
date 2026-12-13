import "reflect-metadata";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { Router } from "express";
import { describe, expect, it } from "vitest";
import { estabelecimentoRoutes } from "./routes";
import { ensureAuthenticated } from "../../shared/http/middlewares/ensureAuthenticated";
import { withTenant } from "../../shared/http/middlewares/withTenant";
import { rateLimitNome } from "./http/rateLimitNome";

/**
 * Guardas ESTRUTURAIS do nome do estabelecimento (core/0016) — no padrão de
 * `core/admin/routes.gate.spec.ts` e `core/billing/webhookRoutes.gate.spec.ts`.
 *
 * 1. **Ordem dos middlewares**, lida do stack REAL do router: o teste HTTP prova o
 *    comportamento de hoje; este impede que uma refatoração troque a ordem (ex.: o limiter antes
 *    do `withTenant` passaria a contar por IP) sem ninguém notar.
 * 2. **O histórico é append-only.** Garantia de código e, desde a core/0034, de banco (triggers) —
 *    com a mesma ressalva da `AuditoriaAdmin`: não contra a credencial de dono (R-50). O model não tem relação Prisma com `Tenant` justamente
 *    para não existir a escrita aninhada `tenant.update({ data: { historico: { deleteMany } } })`,
 *    que um varredor de texto não enxergaria.
 * 3. **Quem LÊ o histórico (core/0040).** Um leitor só, com o `tenantId` no `where`; nada da área administrativa nem
 *    dos módulos o menciona (a leitura cross-tenant da opção b do #77 é decisão de spec, não de passagem).
 */

const RAIZ_SRC = join(__dirname, "..", "..");
const RAIZ_SCRIPTS = join(RAIZ_SRC, "..", "scripts");

/** Tira comentários — os docstrings desta feature CITAM as chamadas que ela proíbe. */
function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

/** Todos os `.ts` de produção sob `raiz` (cópia local do helper da admin, que é privado de lá). */
function fontes(raiz: string): Array<{ caminho: string; conteudo: string }> {
  const saida: Array<{ caminho: string; conteudo: string }> = [];
  let entradas;
  try {
    entradas = readdirSync(raiz, { withFileTypes: true });
  } catch {
    return saida;
  }
  for (const entrada of entradas) {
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

interface CamadaRota {
  route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: unknown; name: string }> };
}

function rota(router: Router, metodo: string, caminho: string) {
  const camada = (router.stack as unknown as CamadaRota[]).find(
    (c) => c.route?.path === caminho && c.route.methods[metodo]
  );
  if (!camada?.route) throw new Error(`${metodo.toUpperCase()} ${caminho} não encontrada`);
  return camada.route.stack;
}

describe("ordem dos middlewares", () => {
  it("PUT /nome: autenticar → tenant → papel (owner) → limite → handler", () => {
    const pilha = rota(estabelecimentoRoutes, "put", "/nome");
    const handles = pilha.map((m) => m.handle);
    const nomes = pilha.map((m) => m.name);

    const iAuth = handles.indexOf(ensureAuthenticated);
    const iTenant = handles.indexOf(withTenant);
    const iPapel = nomes.indexOf("exigirPapel");
    const iLimite = handles.indexOf(rateLimitNome);

    expect([iAuth, iTenant, iPapel, iLimite].every((i) => i >= 0)).toBe(true);
    expect(iAuth).toBeLessThan(iTenant);
    // Papel DEPOIS do tenant: suspenso responde o 404 de sempre, não um 403 que revela a sessão.
    expect(iTenant).toBeLessThan(iPapel);
    // Limite DEPOIS do tenant (a chave é por tenant) e do papel (operador não gasta a cota do dono).
    expect(iPapel).toBeLessThan(iLimite);
    expect(iLimite).toBe(pilha.length - 2);
  });

  it("GET /nome/historico: pilha EXATA autenticar → tenant → papel (owner) → handler (core/0040)", () => {
    const pilha = rota(estabelecimentoRoutes, "get", "/nome/historico");
    const handles = pilha.map((m) => m.handle);
    // Exata: nenhum middleware que leia `req.query` entra entre o papel e o handler sem alguém notar.
    expect(pilha).toHaveLength(4);
    expect(handles[0]).toBe(ensureAuthenticated);
    expect(handles[1]).toBe(withTenant);
    expect(pilha[2]!.name).toBe("exigirPapel");
  });

  it("GET /: autenticar → tenant (a leitura também é do tenant da sessão)", () => {
    const handles = rota(estabelecimentoRoutes, "get", "/").map((m) => m.handle);
    expect(handles.indexOf(ensureAuthenticated)).toBe(0);
    expect(handles.indexOf(withTenant)).toBe(1);
  });
});

describe("o histórico do nome é append-only", () => {
  const todas = () => [...fontes(RAIZ_SRC), ...fontes(RAIZ_SCRIPTS)];

  it("o varredor enxerga o próprio service (não passa por vacuidade)", () => {
    expect(todas().some((f) => /historicoNomeEstabelecimento\.create\b/.test(f.conteudo))).toBe(
      true
    );
  });

  it("nenhum código de produção atualiza ou apaga `historicoNomeEstabelecimento`", () => {
    const proibido = /\bhistoricoNomeEstabelecimento\.(update|updateMany|delete|deleteMany|upsert)\b/;
    expect(todas().filter((f) => proibido.test(f.conteudo)).map((f) => f.caminho)).toEqual([]);
  });

  it("nenhum SQL cru toca `historico_nome_estabelecimento`", () => {
    const violacoes = todas()
      .filter((f) => /\$(?:execute|query)Raw/.test(f.conteudo))
      .filter((f) => /historico_nome_estabelecimento/.test(f.conteudo))
      .map((f) => f.caminho);
    expect(violacoes).toEqual([]);
  });

  it("o model não tem relação com `Tenant` (sem escrita aninhada, sem cascata)", () => {
    const schema = readFileSync(join(RAIZ_SRC, "..", "prisma", "schema.prisma"), "utf8");
    // Sem os `///` — a documentação do model CITA `User.id` para explicar a coluna solta.
    const bloco = (schema.match(/model HistoricoNomeEstabelecimento \{[\s\S]*?\n\}/)?.[0] ?? "")
      .replace(/\/\/\/.*$/gm, "");
    expect(bloco).not.toBe("");
    expect(bloco).not.toMatch(/@relation|\bTenant\b|\bUser\b|onDelete/);
    const tenant = schema.match(/model Tenant \{[\s\S]*?\n\}/)?.[0] ?? "";
    expect(tenant).not.toMatch(/HistoricoNomeEstabelecimento/);
  });
});

describe("quem lê o histórico do nome (core/0040)", () => {
  const todas = () => [...fontes(RAIZ_SRC), ...fontes(RAIZ_SCRIPTS)];
  const curto = (caminho: string) => relative(RAIZ_SRC, caminho).split("\\").join("/");
  const LEITOR = "core/tenants/services/ObterHistoricoNomeService.ts";
  const leitura =
    /\bhistoricoNomeEstabelecimento\.(findMany|findFirst|findUnique|count|groupBy|aggregate)\b/;

  it("só o service do histórico lê a tabela (e o varredor o enxerga)", () => {
    const leitores = todas().filter((f) => leitura.test(f.conteudo)).map((f) => curto(f.caminho));
    expect(leitores).toEqual([LEITOR]);
  });

  it("a leitura do histórico e a dos autores levam o `tenantId` no `where`", () => {
    const fonte = todas().find((f) => curto(f.caminho) === LEITOR)!.conteudo;
    expect(fonte).toMatch(/historicoNomeEstabelecimento\.findMany\(\{\s*where:\s*\{\s*tenantId\s*\}/);
    expect(fonte).toMatch(/user\.findMany\(\{\s*where:\s*\{\s*id:\s*\{\s*in:\s*ids\s*\},\s*tenantId\s*\}/);
  });

  it("ninguém alcança o delegate por colchete (o regex acima não veria)", () => {
    const porColchete = /\[\s*["'`]historicoNomeEstabelecimento["'`]\s*\]/;
    expect(todas().filter((f) => porColchete.test(f.conteudo)).map((f) => curto(f.caminho))).toEqual([]);
  });

  it("nada em `core/admin/` nem em `modules/` menciona o histórico", () => {
    const fora = todas()
      .map((f) => ({ ...f, c: curto(f.caminho) }))
      .filter((f) => f.c.startsWith("core/admin/") || f.c.startsWith("modules/"));
    // Não passa por vacuidade: as duas pastas existem e têm fonte.
    expect(fora.some((f) => f.c.startsWith("core/admin/"))).toBe(true);
    expect(fora.some((f) => f.c.startsWith("modules/"))).toBe(true);
    expect(
      fora.filter((f) => /historicoNomeEstabelecimento|historico_nome_estabelecimento/.test(f.conteudo)).map((f) => f.c)
    ).toEqual([]);
  });
});
