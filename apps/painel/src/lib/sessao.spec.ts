import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CancelledError, QueryClient, QueryObserver } from "@tanstack/react-query";
import type { UserPublic } from "@aurea/contracts";
import {
  _fecharCanalParaTeste,
  _limparOuvintesParaTeste,
  _reiniciarEpocaParaTeste,
  aplicarSessao,
  AUTH_ME,
  buscarSessao,
  epocaAtual,
  escutarOutrasAbas,
  limparDadosDaSessao,
  ouvirTrocaDeSessao,
  receberDeOutraAba
} from "./sessao";

/**
 * A troca de sessão do painel (core/0014), com um `QueryClient` REAL — o comportamento que
 * importa mora na query-core, e é ele que um upgrade da lib poderia mudar em silêncio.
 */

const A: UserPublic = {
  id: "00000000-0000-4000-8000-00000000000a",
  nome: "Lojista A",
  email: "a@exemplo.com",
  role: "owner"
};
const B: UserPublic = {
  id: "00000000-0000-4000-8000-00000000000b",
  nome: "Lojista B",
  email: "b@exemplo.com",
  role: "owner"
};

const SERVICOS = ["agendamento", "servicos"] as const;

function novoCliente() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

/** Cache como ele fica depois de A usar o painel um pouco. */
function cacheDeA(qc: QueryClient) {
  qc.setQueryData(AUTH_ME, A);
  qc.setQueryData(SERVICOS, [{ nome: "Corte de A" }]);
  qc.setQueryData(["agendamento", "reservas", "2026-09-24", null], [{ consumidor: "Cliente de A" }]);
  qc.setQueryData(["assinatura"], { estado: "ativa" });
  qc.setQueryData(["agendamento", "personalizacao"], { corPrimaria: "#FF0000" });
}

function chavesNoCache(qc: QueryClient) {
  return qc.getQueryCache().getAll().map((q) => q.queryKey);
}

/** Promessa controlada à mão — a "resposta do servidor" que chega quando o teste mandar. */
function adiada<T>() {
  let resolver!: (v: T) => void;
  const promessa = new Promise<T>((r) => (resolver = r));
  return { promessa, resolver };
}

beforeEach(() => {
  _reiniciarEpocaParaTeste();
});

afterEach(() => {
  _fecharCanalParaTeste();
  _limparOuvintesParaTeste();
  for (const c of abasAbertas.splice(0)) c.close();
});

// ─── Outras abas (core/0017) ─────────────────────────────────────────────────────────────────

/** O nome do canal é contrato entre abas de versões diferentes do painel — fica literal aqui. */
const NOME_CANAL = "aurea:painel:sessao";

const C: UserPublic = {
  id: "00000000-0000-4000-8000-00000000000c",
  nome: "Lojista C",
  email: "c@exemplo.com",
  role: "owner"
};

const abasAbertas: BroadcastChannel[] = [];

/** Outra aba do painel: um `BroadcastChannel` REAL (o do Node 22), que anota tudo o que ouve. */
function outraAba() {
  const canal = new BroadcastChannel(NOME_CANAL);
  abasAbertas.push(canal);
  const recebidas: unknown[] = [];
  canal.addEventListener("message", (e) => recebidas.push((e as MessageEvent).data));
  return { canal, recebidas };
}

/** Espera `recebidas` ter uma mensagem que satisfaça o predicado. */
function chegar(recebidas: unknown[], pred: (m: unknown) => boolean) {
  return vi.waitFor(() => expect(recebidas.some(pred)).toBe(true));
}

/** A mensagem que sai quando `user` entra — a forma do contrato entre abas. */
const avisoDe = (user: UserPublic | null) => ({ tipo: "sessao", user });

describe("aplicarSessao — a troca", () => {
  it("T1: B entra ⇒ só sobra a sessão, e ela é B", () => {
    const qc = novoCliente();
    cacheDeA(qc);

    aplicarSessao(qc, B);

    expect(chavesNoCache(qc)).toEqual([AUTH_ME]);
    expect(qc.getQueryData(AUTH_ME)).toEqual(B);
  });

  it("T2: sair ⇒ só sobra a sessão, e ela é `null`", () => {
    const qc = novoCliente();
    cacheDeA(qc);

    aplicarSessao(qc, null);

    expect(chavesNoCache(qc)).toEqual([AUTH_ME]);
    expect(qc.getQueryData(AUTH_ME)).toBeNull();
  });

  // C4/D2: a regra é "tudo menos a sessão". Se alguém trocar por uma lista de chaves "de
  // tenant", este teste quebra — e é para quebrar: a próxima chave criada ficaria de fora.
  it("T3: chave global (feriados) também sai — não há lista de exceções", () => {
    const qc = novoCliente();
    qc.setQueryData(AUTH_ME, A);
    qc.setQueryData(["feriados", 2026], [{ nome: "Natal" }]);

    aplicarSessao(qc, null);

    expect(qc.getQueryData(["feriados", 2026])).toBeUndefined();
  });

  it("T6: o cache de mutações fica vazio (as variáveis de A não sobrevivem)", () => {
    const qc = novoCliente();
    qc.getMutationCache().build(qc, { mutationFn: async () => "ok" });
    expect(qc.getMutationCache().getAll()).toHaveLength(1);

    aplicarSessao(qc, B);

    expect(qc.getMutationCache().getAll()).toHaveLength(0);
  });

  it("T7: a sessão é reconhecida pelo HASH, não pela referência do array", () => {
    const qc = novoCliente();
    // Outra referência, mesmo conteúdo — como alguém escreveria à mão.
    qc.setQueryData(["auth", "me"], A);
    qc.setQueryData(SERVICOS, []);

    limparDadosDaSessao(qc);

    expect(qc.getQueryData(AUTH_ME)).toEqual(A);
    expect(qc.getQueryData(SERVICOS)).toBeUndefined();
  });

  it("T8: a época sobe, e sobe ANTES da limpeza", () => {
    const qc = novoCliente();
    cacheDeA(qc);
    const antes = epocaAtual();
    let epocaVistaNaLimpeza: number | undefined;
    const cancelar = qc.getQueryCache().subscribe((evento) => {
      if (evento.type === "removed" && epocaVistaNaLimpeza === undefined) {
        epocaVistaNaLimpeza = epocaAtual();
      }
    });

    aplicarSessao(qc, B);
    cancelar();

    expect(epocaAtual()).toBe(antes + 1);
    expect(epocaVistaNaLimpeza).toBe(antes + 1);
  });
});

describe("query de A em voo durante a troca (D4)", () => {
  it("T4: é cancelada, e a resposta tardia NÃO entra no cache", async () => {
    const qc = novoCliente();
    qc.setQueryData(AUTH_ME, A);
    const servidor = adiada<string[]>();
    const busca = qc.fetchQuery({ queryKey: SERVICOS, queryFn: () => servidor.promessa });

    aplicarSessao(qc, B);
    servidor.resolver(["Corte de A"]);

    await expect(busca).rejects.toBeInstanceOf(CancelledError);
    expect(qc.getQueryData(SERVICOS)).toBeUndefined();
  });

  it("T4b: nem se B recriar a MESMA chave antes de a resposta de A chegar", async () => {
    const qc = novoCliente();
    qc.setQueryData(AUTH_ME, A);
    const servidor = adiada<string[]>();
    const busca = qc.fetchQuery({ queryKey: SERVICOS, queryFn: () => servidor.promessa });

    aplicarSessao(qc, B);
    qc.setQueryData(SERVICOS, ["Corte de B"]);
    servidor.resolver(["Corte de A"]);
    await busca.catch(() => undefined);

    expect(qc.getQueryData(SERVICOS)).toEqual(["Corte de B"]);
  });
});

describe("o `meQuery` continua ligado (D3)", () => {
  // ⚠️ A asserção é NO OBSERVER, não no cache. Com `qc.clear()` + `setQueryData(AUTH_ME, null)`,
  // `qc.getQueryData(AUTH_ME)` também daria `null` — o que quebra é o observer do `AuthProvider`,
  // preso ao objeto removido. Conferir no cache deixaria passar exatamente o erro que D3 proíbe.
  it("T5: depois do sair, o observer da sessão enxerga `null` e é notificado", () => {
    const qc = novoCliente();
    cacheDeA(qc);
    const observer = new QueryObserver(qc, {
      queryKey: AUTH_ME,
      queryFn: async () => A,
      staleTime: Infinity
    });
    const vistos: unknown[] = [];
    const cancelar = observer.subscribe((r) => vistos.push(r.data));

    aplicarSessao(qc, null);
    cancelar();

    expect(observer.getCurrentResult().data).toBeNull();
    expect(vistos).toContain(null);
  });
});

describe("buscarSessao — revalidar o `me` (D8)", () => {
  it("T13: o servidor devolve OUTRO usuário ⇒ é troca: época sobe e o cache de A sai", async () => {
    const qc = novoCliente();
    cacheDeA(qc);
    const antes = epocaAtual();

    const user = await buscarSessao(qc, async () => B);

    expect(user).toEqual(B);
    expect(epocaAtual()).toBe(antes + 1);
    expect(qc.getQueryData(SERVICOS)).toBeUndefined();
    expect(qc.getQueryData(["agendamento", "personalizacao"])).toBeUndefined();
  });

  it("T13b: o MESMO usuário ⇒ refetch comum, o cache fica intacto", async () => {
    const qc = novoCliente();
    cacheDeA(qc);
    const antes = epocaAtual();

    await buscarSessao(qc, async () => ({ ...A, nome: "A renomeado" }));

    expect(epocaAtual()).toBe(antes);
    expect(qc.getQueryData(SERVICOS)).toEqual([{ nome: "Corte de A" }]);
  });

  it("T13c: primeira carga (sem sessão em cache) não limpa nada", async () => {
    const qc = novoCliente();
    qc.setQueryData(["feriados", 2026], []);

    await buscarSessao(qc, async () => A);

    expect(epocaAtual()).toBe(0);
    expect(qc.getQueryData(["feriados", 2026])).toEqual([]);
  });

  // core/0017, D5b (AJ-1 do guard): sem isto, o `401` virava erro da query e o react-query MANTINHA
  // o `data` A — com o aviso de saída perdido, a aba seguia com a tela de A depois do foco.
  it("T26: `401` com A em cache ⇒ troca para `null`: época sobe, cache sai, ouvintes avisados", async () => {
    const qc = novoCliente();
    cacheDeA(qc);
    const ouvinte = vi.fn();
    ouvirTrocaDeSessao(ouvinte);

    const user = await buscarSessao(qc, () => Promise.reject({ response: { status: 401 } }));

    expect(user).toBeNull();
    expect(epocaAtual()).toBe(1);
    expect(qc.getQueryData(SERVICOS)).toBeUndefined();
    expect(ouvinte).toHaveBeenCalledTimes(1);
  });

  it("T26: `401` sem sessão em cache (primeira carga sem cookie) ⇒ `null`, e a época fica", async () => {
    const qc = novoCliente();

    await expect(
      buscarSessao(qc, () =>
        Promise.reject({ response: { status: 401, data: { code: "SESSAO_REVOGADA" } } })
      )
    ).resolves.toBeNull();
    expect(epocaAtual()).toBe(0);
  });

  it.each([
    ["rede (sem `response`)", new Error("Network Error")],
    ["`500`", { response: { status: 500 } }],
    ["`403`", { response: { status: 403 } }]
  ])("T26b: %s NÃO desloga — relança, e a época e o cache ficam", async (_nome, erro) => {
    const qc = novoCliente();
    cacheDeA(qc);

    await expect(buscarSessao(qc, () => Promise.reject(erro))).rejects.toBe(erro);
    expect(epocaAtual()).toBe(0);
    expect(qc.getQueryData(SERVICOS)).toEqual([{ nome: "Corte de A" }]);
  });
});

describe("aplicarSessao — avisa as outras abas (core/0017, D2)", () => {
  it("T14: B entra ⇒ a outra aba ouve `{ tipo: \"sessao\", user: B }`", async () => {
    const aba2 = outraAba();

    aplicarSessao(novoCliente(), B);

    await chegar(aba2.recebidas, () => true);
    expect(aba2.recebidas).toEqual([avisoDe(B)]);
  });

  it("T15: sair ⇒ a outra aba ouve `user: null`", async () => {
    const aba2 = outraAba();

    aplicarSessao(novoCliente(), null);

    await chegar(aba2.recebidas, () => true);
    expect(aba2.recebidas).toEqual([avisoDe(null)]);
  });
});

describe("receberDeOutraAba — a troca que veio de fora (D3)", () => {
  it("T16: B entrou lá ⇒ aqui a época sobe, o cache de A sai e a sessão é B", () => {
    const qc = novoCliente();
    cacheDeA(qc);

    receberDeOutraAba(qc, avisoDe(B));

    expect(epocaAtual()).toBe(1);
    expect(chavesNoCache(qc)).toEqual([AUTH_ME]);
    expect(qc.getQueryData(AUTH_ME)).toEqual(B);
  });

  it("T17: saíram lá ⇒ aqui também: época sobe, cache sai, sessão `null`", () => {
    const qc = novoCliente();
    cacheDeA(qc);

    receberDeOutraAba(qc, avisoDe(null));

    expect(epocaAtual()).toBe(1);
    expect(chavesNoCache(qc)).toEqual([AUTH_ME]);
    expect(qc.getQueryData(AUTH_ME)).toBeNull();
  });

  it("T18: A entrou de novo lá ⇒ aqui nada muda (o que a tela mostra continua certo)", () => {
    const qc = novoCliente();
    cacheDeA(qc);

    receberDeOutraAba(qc, avisoDe({ ...A, nome: "A de novo" }));

    expect(epocaAtual()).toBe(0);
    expect(qc.getQueryData(SERVICOS)).toEqual([{ nome: "Corte de A" }]);
    expect(qc.getQueryData(AUTH_ME)).toEqual(A);
  });

  it("T19: saíram lá, e aqui já estava deslogado ⇒ nada muda", () => {
    const qc = novoCliente();
    qc.setQueryData(AUTH_ME, null);
    qc.setQueryData(["feriados", 2026], []);

    receberDeOutraAba(qc, avisoDe(null));

    expect(epocaAtual()).toBe(0);
    expect(qc.getQueryData(["feriados", 2026])).toEqual([]);
  });

  it("T25: o `me` ainda carregando (sem dado) ⇒ QUALQUER aviso troca, inclusive o de `null`", () => {
    const qc = novoCliente();

    receberDeOutraAba(qc, avisoDe(null));

    expect(epocaAtual()).toBe(1);
    expect(qc.getQueryData(AUTH_ME)).toBeNull();
  });

  it.each([
    ["objeto vazio", {}],
    ["texto", "sessao"],
    ["null", null],
    ["tipo errado", { tipo: "outra", user: B }],
    ["user sem os campos", { tipo: "sessao", user: { id: "x" } }],
    ["id que não é uuid", { tipo: "sessao", user: { ...B, id: "1" } }],
    ["sem `user`", { tipo: "sessao" }]
  ])("T20: mensagem inválida (%s) ⇒ ignorada", (_nome, dado) => {
    const qc = novoCliente();
    cacheDeA(qc);

    receberDeOutraAba(qc, dado);

    expect(epocaAtual()).toBe(0);
    expect(qc.getQueryData(AUTH_ME)).toEqual(A);
    expect(qc.getQueryData(SERVICOS)).toEqual([{ nome: "Corte de A" }]);
  });

  it("T20: campo extra ⇒ troca, mas o que entra no cache é a SAÍDA do zod (sem o extra)", () => {
    const qc = novoCliente();
    cacheDeA(qc);

    receberDeOutraAba(qc, { tipo: "sessao", user: { ...B, senha: "segredo" } });

    expect(qc.getQueryData(AUTH_ME)).toEqual(B);
    expect(qc.getQueryData(AUTH_ME)).not.toHaveProperty("senha");
  });

  // C4: a aba que recebe NÃO retransmite. "Nada chegou" só vale depois de esperar — a sentinela
  // sai pelo MESMO canal do módulo, então, se a mensagem proibida existisse, chegaria antes dela.
  it("T21: receber NÃO retransmite (sem pingue-pongue)", async () => {
    const aba2 = outraAba();
    const qc = novoCliente();
    cacheDeA(qc);

    receberDeOutraAba(qc, avisoDe(B));
    aplicarSessao(novoCliente(), C); // sentinela

    await chegar(aba2.recebidas, (m) => (m as { user?: UserPublic }).user?.id === C.id);
    expect(aba2.recebidas).toEqual([avisoDe(C)]);
  });
});

describe("ouvirTrocaDeSessao — toda subida de época avisa (D4/C6)", () => {
  it("T22: avisa na troca local, na de outra aba e na detectada pelo `me`; e só nelas", async () => {
    const ouvinte = vi.fn();
    const parar = ouvirTrocaDeSessao(ouvinte);

    const local = novoCliente();
    aplicarSessao(local, B);
    expect(ouvinte).toHaveBeenCalledTimes(1);

    const deFora = novoCliente();
    cacheDeA(deFora);
    receberDeOutraAba(deFora, avisoDe(A)); // mesmo usuário (T18)
    expect(ouvinte).toHaveBeenCalledTimes(1);
    receberDeOutraAba(deFora, avisoDe(B));
    expect(ouvinte).toHaveBeenCalledTimes(2);

    const peloMe = novoCliente();
    cacheDeA(peloMe);
    await buscarSessao(peloMe, async () => A); // mesmo `id` (T13b)
    expect(ouvinte).toHaveBeenCalledTimes(2);
    await buscarSessao(peloMe, async () => B);
    expect(ouvinte).toHaveBeenCalledTimes(3);

    await buscarSessao(novoCliente(), async () => A); // deslogado → logado (T13c)
    expect(ouvinte).toHaveBeenCalledTimes(3);

    const vazio = novoCliente();
    vazio.setQueryData(AUTH_ME, null);
    receberDeOutraAba(vazio, avisoDe(null)); // já estava deslogado (T19)
    expect(ouvinte).toHaveBeenCalledTimes(3);

    parar();
    aplicarSessao(novoCliente(), C);
    expect(ouvinte).toHaveBeenCalledTimes(3);
  });

  it("T22: o ouvinte roda DEPOIS da limpeza (o remonte já encontra o cache vazio)", () => {
    const qc = novoCliente();
    cacheDeA(qc);
    let servicosNoAviso: unknown = "não avisado";
    ouvirTrocaDeSessao(() => {
      servicosNoAviso = qc.getQueryData(SERVICOS);
    });

    receberDeOutraAba(qc, avisoDe(B));

    expect(servicosNoAviso).toBeUndefined();
  });
});

describe("escutarOutrasAbas — ponta a ponta com o canal (D6)", () => {
  it("T23: a mensagem de outra aba troca a sessão aqui; depois de parar de escutar, não troca", async () => {
    const qc = novoCliente();
    cacheDeA(qc);
    const parar = escutarOutrasAbas(qc);
    const aba2 = outraAba();

    aba2.canal.postMessage(avisoDe(B));
    await vi.waitFor(() => expect(qc.getQueryData(AUTH_ME)).toEqual(B));
    expect(qc.getQueryData(SERVICOS)).toBeUndefined();

    parar();
    const testemunha = outraAba();
    aba2.canal.postMessage(avisoDe(C));
    aba2.canal.postMessage("sentinela");
    await chegar(testemunha.recebidas, (m) => m === "sentinela");

    expect(qc.getQueryData(AUTH_ME)).toEqual(B);
  });
});
