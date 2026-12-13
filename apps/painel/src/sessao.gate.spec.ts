import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * TESTE ESTRUTURAL da troca de sessão do painel (core/0014), no padrão de
 * `apps/admin/src/guardas.gate.spec.ts`.
 *
 * Ele não exercita comportamento: lê o **próprio código-fonte** e afirma que a sessão só troca
 * por `lib/sessao.ts`. O comportamento está em `lib/sessao.spec.ts` e `lib/api.sessao.spec.ts` —
 * mas eles testam a porta que existe. Este aqui fecha a porta que ALGUÉM ABRIRIA depois: um fluxo
 * de `401` (#65) que grava `null` na sessão direto, um `qc.clear()` "mais simples", um interceptor
 * novo registrado antes da época. Cada um reabriria o vazamento entre tenants com a suíte verde.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ_SRC = __dirname;

/** Remove comentários antes de casar — os comentários desta feature CITAM o que ela proíbe. */
function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** Todos os fontes `.ts` E `.tsx` de `src/` (o `AuthContext` é `.tsx`), fora os de teste. */
function fontes(raiz: string): Array<{ caminho: string; conteudo: string }> {
  const saida: Array<{ caminho: string; conteudo: string }> = [];
  for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
    const caminho = join(raiz, entrada.name);
    if (entrada.isDirectory()) {
      saida.push(...fontes(caminho));
    } else if (
      (entrada.name.endsWith(".ts") || entrada.name.endsWith(".tsx")) &&
      !entrada.name.includes(".spec.")
    ) {
      saida.push({ caminho, conteudo: semComentarios(readFileSync(caminho, "utf8")) });
    }
  }
  return saida;
}

const curto = (caminho: string) => relative(RAIZ_SRC, caminho).replace(/\\/g, "/");
const TODOS = fontes(RAIZ_SRC);
const SESSAO = "lib/sessao.ts";
const AUTH_CONTEXT = "contexts/AuthContext.tsx";

function conteudo(arquivo: string): string {
  const achado = TODOS.find(({ caminho }) => curto(caminho) === arquivo);
  if (!achado) throw new Error(`${arquivo} não encontrado — o gate perdeu o alvo.`);
  return achado.conteudo;
}

function culpados(padrao: RegExp, excecoes: string[] = [SESSAO]): string[] {
  return TODOS.filter(({ caminho }) => !excecoes.includes(curto(caminho)))
    .filter(({ conteudo: c }) => padrao.test(c))
    .map(({ caminho }) => curto(caminho));
}

describe("o varredor", () => {
  it("enxerga `.tsx` e o próprio `AuthContext.tsx`", () => {
    expect(TODOS.some(({ caminho }) => curto(caminho) === AUTH_CONTEXT)).toBe(true);
  });

  it("ignora comentários, mas não código", () => {
    expect(semComentarios("// qc.clear()\nconst a = 1;")).not.toContain("clear");
    expect(semComentarios("qc.clear();")).toContain("clear");
    // URL não é comentário.
    expect(semComentarios('const u = "http://x";')).toContain("http://x");
  });
});

describe("G1 — só `lib/sessao.ts` toca a chave de sessão", () => {
  it("o literal `[\"auth\"…]` não aparece fora dela (qualquer aspa, qualquer espaço)", () => {
    expect(
      culpados(/\[\s*["'`]auth["'`]/),
      "A chave de sessão é `AUTH_ME`, e só `lib/sessao.ts` a escreve (core/0014, C7)."
    ).toEqual([]);
  });

  it("`AUTH_ME` só aparece fora dela no `AuthContext`, e lá só como import e `queryKey`", () => {
    expect(culpados(/\bAUTH_ME\b/, [SESSAO, AUTH_CONTEXT])).toEqual([]);

    const resto = conteudo(AUTH_CONTEXT)
      .replace(/import\s*\{[^}]*\}\s*from\s*["']\.\.\/lib\/sessao["'];?/, "")
      .replace(/queryKey:\s*AUTH_ME\b/, "");
    expect(
      resto,
      "O `AuthContext` só LÊ a sessão (`useQuery`). Escrever, invalidar ou refazer o `me` fora de " +
        "`lib/sessao.ts` troca a sessão sem limpar o cache do tenant anterior."
    ).not.toMatch(/\bAUTH_ME\b/);
  });
});

describe("G2 — ninguém mais esvazia o cache", () => {
  it.each([
    ["removeQueries(", /\bremoveQueries\s*\(/],
    ["resetQueries(", /\bresetQueries\s*\(/],
    ["setQueriesData(", /\bsetQueriesData\s*\(/],
    [".clear(", /\.clear\s*\(/]
  ])("`%s` só em `lib/sessao.ts`", (_nome, padrao) => {
    expect(
      culpados(padrao),
      "Esvaziar o cache por fora pode levar junto a chave de sessão e desligar o `meQuery` do " +
        "`AuthProvider` (D3) — ou limpar numa hora que não é troca de sessão. Use `aplicarSessao`."
    ).toEqual([]);
  });
});

describe("G3 — o `AuthContext` troca a sessão pela porta certa", () => {
  it("importa `aplicarSessao` e `buscarSessao`", () => {
    const fonte = conteudo(AUTH_CONTEXT);
    expect(fonte).toMatch(/\baplicarSessao\s*\(/);
    expect(fonte).toMatch(/queryFn:\s*\(\)\s*=>\s*buscarSessao\s*\(/);
  });

  it("não grava no cache diretamente", () => {
    expect(conteudo(AUTH_CONTEXT)).not.toMatch(/\bsetQueryData\s*\(/);
  });
});

describe("G4 — a época vem antes de tudo no `api.ts`", () => {
  it("o PRIMEIRO interceptor de resposta é o de época (antes do de 402/404)", () => {
    const fonte = conteudo("lib/api.ts");
    const blocos = fonte.split(/interceptors\.response\.use\s*\(/).slice(1);
    expect(blocos.length).toBeGreaterThanOrEqual(2);
    expect(
      blocos[0],
      "O axios roda os interceptores de resposta na ORDEM DE REGISTRO. Se o de 402/404 vier " +
        "antes, um 402 tardio de A desvia B para `/assinatura` antes de a época descartá-lo."
    ).toMatch(/respostaDeOutraSessao\s*\(/);
    expect(blocos[0]).not.toMatch(/ENTITLEMENT_REQUIRED|TENANT_NOT_FOUND/);
  });

  it("o carimbo sempre sobrescreve (nunca `??=`/`||=`)", () => {
    const fonte = conteudo("lib/api.ts");
    expect(fonte).toMatch(/config\.epocaSessao\s*=\s*epocaAtual\(\)/);
    expect(fonte).not.toMatch(/epocaSessao\s*(\?\?|\|\|)=/);
  });

  it("o `AuthContext` não revalida o `me` por fora", () => {
    expect(conteudo(AUTH_CONTEXT)).not.toMatch(
      /\b(invalidateQueries|refetchQueries)\s*\(|\.refetch\s*\(/
    );
  });
});

describe("G5 — a troca de sessão remonta a árvore (D7)", () => {
  it("o `AuthProvider` renderiza os filhos sob a `key` da geração", () => {
    // core/0018: o `<SessaoNaTela>` vem ANTES dos filhos, dentro da mesma `key` (G8d).
    expect(conteudo(AUTH_CONTEXT)).toMatch(
      /<Fragment\s+key=\{geracao\}>\s*<SessaoNaTela\b[^>]*\/>\s*\{children\}\s*<\/Fragment>/
    );
  });

  it("o `ConfirmProvider` está ABAIXO do `AuthProvider` — senão o confirm de A sobrevive", () => {
    const main = conteudo("main.tsx");
    const abreAuth = main.indexOf("<AuthProvider>");
    const abreConfirm = main.indexOf("<ConfirmProvider>");
    const fechaConfirm = main.indexOf("</ConfirmProvider>");
    const fechaAuth = main.indexOf("</AuthProvider>");
    expect(abreAuth).toBeGreaterThanOrEqual(0);
    expect(abreConfirm).toBeGreaterThan(abreAuth);
    expect(fechaAuth).toBeGreaterThan(fechaConfirm);
  });
});

describe("G6 — as travas do mecanismo", () => {
  it.each([
    "_reiniciarEpocaParaTeste",
    "_fecharCanalParaTeste",
    "_limparOuvintesParaTeste",
    "_reiniciarSessaoNaTelaParaTeste",
    "_desvincularParaTeste",
    "_reiniciarMotivoParaTeste"
  ])(
    "`%s` só existe para teste",
    (nome) => {
      expect(culpados(new RegExp(`\\b${nome}\\b`))).toEqual([]);
    }
  );

  it("`invalidateQueries()`/`refetchQueries()` SEM filtro são proibidos", () => {
    expect(
      culpados(/\b(invalidateQueries|refetchQueries)\s*\(\s*\)/, []),
      "Sem filtro, eles refazem também o `me` — uma porta de troca de sessão escondida."
    ).toEqual([]);
  });
});

describe("G7 — a troca entre abas (core/0017)", () => {
  it("G7a: `BroadcastChannel` só em `lib/sessao.ts`", () => {
    expect(
      culpados(/\bBroadcastChannel\b/),
      "Um segundo canal (ou um `postMessage` de sessão por fora) é uma porta de troca de sessão que " +
        "não passa pela época nem pelos ouvintes. O canal é de `lib/sessao.ts`."
    ).toEqual([]);
  });

  it("G7b: o `AuthContext` escuta as outras abas e as trocas de sessão", () => {
    const fonte = conteudo(AUTH_CONTEXT);
    expect(fonte).toMatch(/\bescutarOutrasAbas\s*\(\s*queryClient\s*\)/);
    expect(fonte).toMatch(/\bouvirTrocaDeSessao\s*\(/);
  });

  it("G7c: o `meQuery` revalida no foco SEMPRE (rede de segurança do aviso perdido)", () => {
    expect(
      conteudo(AUTH_CONTEXT),
      "Sem `\"always\"`, o `staleTime: Infinity` impede o refetch no foco, e uma aba que perdeu o " +
        "aviso fica com a sessão de A enquanto as buscas voltam com os dados de B."
    ).toMatch(/refetchOnWindowFocus:\s*["']always["']/);
  });

  it("G7d: `setGeracao(` aparece UMA vez, dentro do ouvinte de troca", () => {
    const fonte = conteudo(AUTH_CONTEXT);
    expect(
      fonte.match(/\bsetGeracao\s*\(/g),
      "Remontar \"à mão\" num caminho de troca deixa outro caminho sem remontar. Quem remonta é o " +
        "ouvinte de `ouvirTrocaDeSessao`, que recebe TODA subida de época (D4)."
    ).toHaveLength(1);
    expect(fonte).toMatch(/ouvirTrocaDeSessao\s*\(\s*\(\)\s*=>\s*\{[^}]*\bsetGeracao\s*\(/);
  });
});

describe("G8 — a sessão esperada, conferida no servidor (core/0018)", () => {
  const API = "lib/api.ts";

  it("G8a: o interceptor de requisição carimba o header com a sessão NA TELA e o remove sem ela", () => {
    const fonte = conteudo(API);
    const requisicao = fonte.split(/interceptors\.request\.use\s*\(/)[1] ?? "";
    expect(requisicao).toMatch(/sessaoNaTela\s*\(\s*\)/);
    expect(requisicao).toMatch(/headers\.set\s*\(\s*HEADER_SESSAO_ESPERADA/);
    expect(requisicao).toMatch(/headers\.delete\s*\(\s*HEADER_SESSAO_ESPERADA/);
    expect(
      fonte,
      "O header é o usuário da árvore MONTADA, não o do cache: o cache troca antes de a tela de A " +
        "sair, e um clique nesse intervalo sairia com o id de B (NO-GO da 0018)."
    ).not.toMatch(/AUTH_ME|getQueryData/);
  });

  it("G8b: o ramo do 409 exige o par status + `SESSAO_DIVERGENTE` e chama `sessaoDivergente`", () => {
    expect(conteudo(API)).toMatch(
      /status\s*===\s*409\s*&&\s*code\s*===\s*CODIGO_SESSAO_DIVERGENTE\s*\)\s*\{\s*void\s+sessaoDivergente\s*\(/
    );
  });

  it("G8c: só o `api.ts` manda o header — o `userId` não vai a outro cliente HTTP", () => {
    expect(culpados(/\bHEADER_SESSAO_ESPERADA\b/, [API])).toEqual([]);
  });

  it("G8d: a sessão na tela é registrada no commit, só pelo `AuthContext`, com a época da árvore", () => {
    expect(culpados(/\bregistrarSessaoNaTela\s*\(/, [SESSAO, AUTH_CONTEXT])).toEqual([]);
    const fonte = conteudo(AUTH_CONTEXT);
    expect(fonte).toMatch(
      /useLayoutEffect\s*\(\s*\(\)\s*=>\s*registrarSessaoNaTela\s*\(\s*id\s*,\s*epoca\s*\)/
    );
    expect(fonte).toMatch(/<SessaoNaTela\s+id=\{user\?\.id \?\? null\}\s+epoca=\{geracao\}\s*\/>/);
  });

  it("G8e: a geração É a época (a guarda de `registrarSessaoNaTela` depende disso)", () => {
    const fonte = conteudo(AUTH_CONTEXT);
    expect(fonte).toMatch(/useState\s*\(\s*epocaAtual\s*\)/);
    expect(fonte).toMatch(/setGeracao\s*\(\s*epocaAtual\s*\(\s*\)\s*\)/);
  });

  it("G8f: o `AuthContext` vincula o `QueryClient` para a reconciliação", () => {
    expect(conteudo(AUTH_CONTEXT)).toMatch(/\bvincularAoServidor\s*\(\s*queryClient\s*\)/);
  });
});

describe("G9 — a sessão encerrada e o sair (core/0038)", () => {
  it("G9a: o ramo do `401` no `api.ts` decide pela allowlist, exclui o `me` e só pede a reconciliação", () => {
    const fonte = conteudo("lib/api.ts");
    const ramo = fonte.match(/if\s*\(\s*motivoDo401\(status,\s*code\)\s*!==\s*null[\s\S]*?\}/)?.[0];
    expect(ramo, "o ramo do `401` sumiu ou deixou de usar `motivoDo401`").toBeDefined();
    expect(ramo).toMatch(/erro\?\.config\?\.url\s*!==\s*ROTA_ME/);
    expect(ramo).toMatch(/sessaoNaTela\(\)\s*!==\s*null/);
    expect(ramo).toMatch(/void\s+sessaoTalvezEncerrada\(\)/);
    expect(
      ramo,
      "O `401` de uma rota NÃO derruba a sessão: o cookie pode já ser outro, e `aplicarSessao(null)` " +
        "transmitiria `null` às outras abas. Quem derruba é o `buscarSessao`, depois do `me`."
    ).not.toMatch(/aplicarSessao|setQueryData|limparDadosDaSessao/);
  });

  it("G9a: nenhum ramo do `api.ts` decide o `401` só pelo status", () => {
    expect(conteudo("lib/api.ts")).not.toMatch(/status\s*===\s*401/);
  });

  it("G9b: o `me()` usa a `ROTA_ME` — a exclusão do laço depende da MESMA string", () => {
    const fonte = conteudo("lib/api/auth.ts");
    expect(fonte).toMatch(/api\.get<UserPublic>\(\s*ROTA_ME\s*\)/);
    expect(fonte).not.toMatch(/["'`]\/auth\/me["'`]/);
  });

  it("G9c: o `sair` do `AuthContext` passa por `encerrarSessao`, sem `finally`", () => {
    const fonte = conteudo(AUTH_CONTEXT);
    expect(fonte).toMatch(/encerrarSessao\(\s*queryClient\s*,\s*logoutRequest\s*\)/);
    expect(
      fonte,
      "Um `finally` que aplica `null` é o defeito do #75: a tela sai com o cookie de A vivo."
    ).not.toMatch(/\bfinally\b/);
  });

  it("G9d: o motivo só é escrito em `lib/sessao.ts` — a variável não sai do módulo", () => {
    const fonte = conteudo(SESSAO);
    expect(fonte).toMatch(/^let motivo\b/m);
    expect(
      fonte,
      "Exportar o estado deixaria qualquer tela escrever o motivo; só as funções saem do módulo."
    ).not.toMatch(/export\s+(let|var)\b|export\s*\{[^}]*\bmotivo\b/);
  });

  it("G9e: em `encerrarSessao`, `aplicarSessao` só depois do `logout` que voltou, fora de catch/finally", () => {
    const fonte = conteudo(SESSAO);
    const corpo = fonte.match(/export async function encerrarSessao[\s\S]*?\n\}/)?.[0] ?? "";
    expect(corpo).not.toBe("");
    expect(corpo).not.toMatch(/\bfinally\b/);
    const bloco = corpo.match(/catch\s*\([^)]*\)\s*\{[\s\S]*?\n {2}\}/)?.[0] ?? "";
    expect(bloco, "o `catch` de `encerrarSessao` sumiu — o gate perdeu o alvo").not.toBe("");
    expect(bloco).not.toMatch(/aplicarSessao/);
    expect(corpo.indexOf("aplicarSessao(")).toBeGreaterThan(corpo.indexOf("await logout()"));
  });
});
