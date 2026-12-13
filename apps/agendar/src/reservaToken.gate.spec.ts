import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * TESTE ESTRUTURAL da página de reserva por token (0021), no padrão de `submissoes.gate.spec.ts`.
 *
 * O comportamento do formato está em `lib/token.spec.ts`. Este gate trava as DUAS pontas que o
 * usam: a query só dispara com token válido, e a página responde antes de olhar o carregamento.
 * Sem a segunda, a query desligada cairia no ramo de erro e diria "Algo deu errado".
 */

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Remove comentários antes de casar — os comentários desta feature CITAM o que ela exige. */
function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const ler = (caminho: string) => semComentarios(readFileSync(join(__dirname, caminho), "utf8"));

describe("reserva por token — o formato é conferido antes da busca (0021)", () => {
  it("useReservaPorToken só habilita a query com token válido", () => {
    const hook = ler("hooks/useAgendamento.ts");
    const corpo = hook.slice(hook.indexOf("export function useReservaPorToken"));
    const funcao = corpo.slice(0, corpo.indexOf("\nexport function", 1));
    expect(funcao).toMatch(/enabled:\s*tokenReservaValido\(token\)/);
  });

  it("a página responde ao token inválido ANTES do estado de carregamento", () => {
    const pagina = ler("pages/ReservaTokenPage.tsx");
    const checagem = pagina.indexOf("!tokenReservaValido(token)");
    const carregando = pagina.indexOf("reserva.isLoading");
    expect(checagem).toBeGreaterThan(-1);
    expect(carregando).toBeGreaterThan(-1);
    expect(checagem).toBeLessThan(carregando);
  });

  it("o texto do token inválido é o mesmo do 404, de uma fonte só", () => {
    const pagina = ler("pages/ReservaTokenPage.tsx");
    expect(pagina).toContain("MENSAGEM_RESERVA_NAO_ENCONTRADA");
    expect(pagina).not.toContain('"Reserva não encontrada."');
    expect(ler("lib/format.ts")).toMatch(/RESERVA_NOT_FOUND:\s*MENSAGEM_RESERVA_NAO_ENCONTRADA/);
  });
});

/**
 * 0031 (#153): a tela da reserva ganhou atalhos para agendar de novo e para "Minhas reservas". Esta
 * rota vive pela carve-out depois de a assinatura vencer, e as duas telas de destino, não: elas
 * mostrariam "agendamento indisponível". O gate trava a condição e a regra dos hooks.
 */
describe("reserva por token — atalhos só com a agenda aberta (0031)", () => {
  const pagina = ler("pages/ReservaTokenPage.tsx");

  it("a agenda aberta vem do SUCESSO da personalização, não da ausência de erro", () => {
    expect(pagina).toMatch(/const agendaAberta = usePersonalizacao\(tenantSlug\)\.isSuccess;/);
  });

  it("os hooks novos ficam antes do primeiro return antecipado (regra dos hooks)", () => {
    const primeiroReturn = pagina.indexOf("!tokenReservaValido(token)");
    expect(pagina.indexOf("const agendaAberta =")).toBeLessThan(primeiroReturn);
    expect(pagina.indexOf("usePersonalizacaoTenant()")).toBeLessThan(primeiroReturn);
  });

  it("cada destino só é alcançável por um atalho derivado de agendaAberta", () => {
    expect(pagina).toMatch(/const atalhoAgendar = agendaAberta && r\.status !== "hold";/);
    expect(pagina).toMatch(/const atalhoMinhasReservas = agendaAberta && !deMinhasReservas;/);
    const agendar = pagina.indexOf("to={`/${slug}`}");
    const minhas = pagina.indexOf("to={`/${slug}/minhas-reservas`}");
    expect(agendar).toBeGreaterThan(pagina.indexOf("{atalhoAgendar && ("));
    expect(minhas).toBeGreaterThan(pagina.indexOf("{atalhoMinhasReservas && ("));
    // Um link de cada, nenhum fora dos atalhos.
    expect(pagina.split("to={`/${slug}`}").length).toBe(2);
    expect(pagina.split("to={`/${slug}/minhas-reservas`}").length).toBe(2);
  });

  it("identidade e atalhos só no return de sucesso (depois dos estados de carregamento e erro)", () => {
    const sucesso = pagina.indexOf("reserva.isError || !reserva.data");
    expect(sucesso).toBeGreaterThan(-1);
    expect(pagina.indexOf("{(logoUrl || nome) && (")).toBeGreaterThan(sucesso);
    expect(pagina.indexOf("{(atalhoAgendar || atalhoMinhasReservas) && (")).toBeGreaterThan(sucesso);
  });
});
