import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RECURSOS_DE_PLANO } from "@aurea/contracts";

/**
 * Gate dos lembretes no Premium (agendamento/0054).
 *
 * O lembrete é recurso de plano, mas NÃO tem rota própria: a escrita vai pelo `PUT /config` (compartilhado com as
 * configurações gratuitas) e o uso efetivo é o worker. Então o `recursos.gate.spec.ts` (que olha `portaoRecurso` nas
 * rotas) não o enxerga — este gate trava as duas checagens no código.
 */

const AQUI = __dirname;
const WORKER = join(AQUI, "services", "notificacoes", "ProcessarNotificacaoService.ts");
const CONFIG = join(AQUI, "services", "config", "AtualizarConfigService.ts");

const semComentarios = (fonte: string) => fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const fonte = (arquivo: string) => semComentarios(readFileSync(arquivo, "utf8"));

describe("gate dos lembretes no Premium (agendamento/0054)", () => {
  it("o recurso é do agendamento e exige o Premium (o worker lê a situação de 'agendamento')", () => {
    expect(RECURSOS_DE_PLANO.lembretes).toMatchObject({ moduleKey: "agendamento", planoMinimo: "premium" });
    expect(fonte(WORKER)).toMatch(/this\.entitlements\.situacao\(\s*job\.tenantId\s*,\s*"agendamento"\s*\)/);
  });

  it("o worker confere o plano do lembrete ANTES de renderizar, marcar e gastar teto", () => {
    const codigo = fonte(WORKER);
    const checagem = /job\.tipo\s*===\s*"lembrete"\s*&&\s*!\(\s*situacao\s*&&\s*recursoLiberado\(\s*situacao\s*,\s*"lembretes"\s*\)\s*\)/;
    const iPlano = codigo.search(checagem);
    expect(iPlano).toBeGreaterThan(-1);
    // O render do CLIENTE (o do aviso ao dono vem antes e retorna antes).
    const iRender = codigo.search(/this\.render\.execute\(/);
    expect(iRender).toBeGreaterThan(iPlano);
    // A última `comMarca` (a do cliente) e os tetos vêm depois.
    expect(codigo.lastIndexOf("this.comMarca(")).toBeGreaterThan(iPlano);
    expect(codigo.lastIndexOf("incrementarPorIp(")).toBeGreaterThan(iPlano);
  });

  it("a escrita confere o plano quando a lista muda, ANTES de gravar", () => {
    const codigo = fonte(CONFIG);
    const iPlano = codigo.search(/this\.entitlements\.assertRecurso\(\s*tenantId\s*,\s*"lembretes"\s*\)/);
    const iGrava = codigo.search(/\.upsert\(/);
    expect(iPlano).toBeGreaterThan(-1);
    expect(iGrava).toBeGreaterThan(iPlano);
    // A lista atual é a do tenant da sessão.
    expect(codigo).toMatch(/findUnique\(\{\s*where:\s*\{\s*tenantId\s*\}/);
  });
});
