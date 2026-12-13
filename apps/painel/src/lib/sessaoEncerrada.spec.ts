import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AxiosError,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig
} from "axios";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type { UserPublic } from "@aurea/contracts";
import { api, ROTA_ME } from "./api";
import { codigoErro, mensagemErro, statusErro } from "./erros";
import {
  _desvincularParaTeste,
  _fecharCanalParaTeste,
  _limparOuvintesParaTeste,
  _reiniciarEpocaParaTeste,
  _reiniciarMotivoParaTeste,
  _reiniciarSessaoNaTelaParaTeste,
  aplicarSessao,
  AUTH_ME,
  buscarSessao,
  encerrarSessao,
  epocaAtual,
  esquecerMotivoDaSaida,
  motivoDaSaida,
  receberDeOutraAba,
  registrarSessaoNaTela,
  vincularAoServidor
} from "./sessao";
import { TEXTO_MOTIVO_SAIDA } from "./sessao401";

/**
 * A sessão encerrada explicada e o logout que falha (core/0038, #65 e #75).
 *
 * Mesmo arranjo do `sessaoEsperada.spec.ts`: o `api` REAL (interceptores de verdade, na ordem de
 * verdade), só o adapter é falso, e o `AUTH_ME` tem um `QueryObserver` inscrito com o `queryFn` de
 * produção (`buscarSessao`) — sem ele, o `refetchQueries` falharia em silêncio.
 */

const A: UserPublic = {
  id: "00000000-0000-4000-8000-00000000000a",
  nome: "Lojista A",
  email: "a@exemplo.com",
  role: "owner"
};
const B: UserPublic = { ...A, id: "00000000-0000-4000-8000-00000000000b", nome: "Lojista B" };

const SERVICOS = ["agendamento", "servicos"];

function resposta<T>(config: InternalAxiosRequestConfig, data: T, status = 200): AxiosResponse<T> {
  return { data, status, statusText: "", headers: {}, config };
}

/** Adapter que recusa como a api recusa (`AppError`). */
function adapterRecusa(status: number, code?: string): AxiosAdapter {
  return async (config) => {
    throw new AxiosError(
      "falhou",
      AxiosError.ERR_BAD_REQUEST,
      config,
      null,
      resposta(config, { status: "error", message: "Token inválido ou expirado.", code }, status)
    );
  };
}

/** Adapter de queda de rede: sem `response`. */
const adapterSemRede: AxiosAdapter = async (config) => {
  throw new AxiosError("Network Error", AxiosError.ERR_NETWORK, config, null, undefined);
};

/** Uma rota privada qualquer recusada com `401`. Devolve o erro (não rejeita). */
const recusar401 = (code: string | undefined) =>
  api
    .get("/modules/agendamento/servicos", { adapter: adapterRecusa(401, code) })
    .catch((e: unknown) => e);

/** O `me` de produção, pela `ROTA_ME`, respondendo o que o teste mandar. */
function mePelaApi(responder: () => AxiosAdapter) {
  return vi.fn(async () => {
    const { data } = await api.get<UserPublic>(ROTA_ME, { adapter: responder() });
    return data;
  });
}
const adapterUsuario =
  (u: UserPublic): AxiosAdapter =>
  async (config) =>
    resposta(config, u);

/** Um `me` controlado: cada chamada fica pendente até o teste resolver ou rejeitar. */
function meControlado() {
  const pendentes: Array<{ ok: (u: UserPublic) => void; falha: (e: unknown) => void }> = [];
  const me = vi.fn(
    () => new Promise<UserPublic>((ok, falha) => pendentes.push({ ok, falha }))
  );
  const proximo = async () => {
    await vi.waitFor(() => expect(pendentes.length).toBeGreaterThan(0));
    return pendentes.shift()!;
  };
  return {
    me,
    responder: async (u: UserPublic) => {
      (await proximo()).ok(u);
      await tique();
    },
    recusar401: async (code: string) => {
      const config = { headers: {} } as InternalAxiosRequestConfig;
      (await proximo()).falha(
        new AxiosError("falhou", AxiosError.ERR_BAD_REQUEST, config, null, resposta(config, { code }, 401))
      );
      await tique();
    }
  };
}

function observarSessao(qc: QueryClient, me: () => Promise<UserPublic>) {
  const observer = new QueryObserver(qc, {
    queryKey: AUTH_ME,
    queryFn: () => buscarSessao(qc, me),
    retry: false,
    staleTime: Infinity
  });
  return observer.subscribe(() => undefined);
}

const tique = () => new Promise((r) => setTimeout(r, 0));

let qc: QueryClient;
let cancelarObserver: (() => void) | undefined;

/** A no cache e na tela, com o `me` observado e o `QueryClient` vinculado — o painel logado. */
function logadoComo(u: UserPublic, me: () => Promise<UserPublic>) {
  qc.setQueryData(AUTH_ME, u);
  qc.setQueryData(SERVICOS, ["corte de A"]);
  registrarSessaoNaTela(u.id, epocaAtual());
  cancelarObserver = observarSessao(qc, me);
  vincularAoServidor(qc);
}

beforeEach(() => {
  _reiniciarEpocaParaTeste();
  _reiniciarSessaoNaTelaParaTeste();
  _reiniciarMotivoParaTeste();
  qc = new QueryClient();
});

afterEach(() => {
  cancelarObserver?.();
  cancelarObserver = undefined;
  _desvincularParaTeste();
  _fecharCanalParaTeste();
  _limparOuvintesParaTeste();
  vi.restoreAllMocks();
});

describe("o `401` de uma rota pede ao `me` (CA1, CA5, CA6, CA4)", () => {
  it("T6a: rota `401 SESSAO_REVOGADA` + `me` `401 SESSAO_REVOGADA` ⇒ sessão `null`, cache limpo, motivo `revogada`", async () => {
    const me = mePelaApi(() => adapterRecusa(401, "SESSAO_REVOGADA"));
    logadoComo(A, me);
    const antes = epocaAtual();

    const erro = await recusar401("SESSAO_REVOGADA");

    // O erro chega a quem chamou como sempre.
    expect(statusErro(erro)).toBe(401);
    expect(codigoErro(erro)).toBe("SESSAO_REVOGADA");
    await vi.waitFor(() => expect(qc.getQueryData(AUTH_ME)).toBeNull());
    expect(me).toHaveBeenCalledTimes(1);
    expect(epocaAtual()).toBe(antes + 1);
    expect(qc.getQueryData(SERVICOS)).toBeUndefined();
    expect(motivoDaSaida()).toBe("revogada");
  });

  it("T6b: rota `401` com o cookie velho, `me` volta o MESMO usuário (cookie regravado) ⇒ nada muda", async () => {
    const me = mePelaApi(() => adapterUsuario(A));
    logadoComo(A, me);
    const antes = epocaAtual();

    await recusar401("SESSAO_REVOGADA");
    await vi.waitFor(() => expect(me).toHaveBeenCalledTimes(1));
    await tique();

    expect(qc.getQueryData(AUTH_ME)).toEqual(A);
    expect(epocaAtual()).toBe(antes);
    expect(qc.getQueryData(SERVICOS)).toEqual(["corte de A"]);
    expect(motivoDaSaida()).toBeNull();
  });

  it("T6b': rota `401`, mas o cookie já é de B ⇒ troca para B pela porta de sempre, sem motivo", async () => {
    const me = mePelaApi(() => adapterUsuario(B));
    logadoComo(A, me);
    const antes = epocaAtual();

    await recusar401("UNAUTHENTICATED");
    await vi.waitFor(() => expect(qc.getQueryData(AUTH_ME)).toEqual(B));

    expect(epocaAtual()).toBe(antes + 1);
    expect(qc.getQueryData(SERVICOS)).toBeUndefined();
    expect(motivoDaSaida()).toBeNull();
  });

  it("T6c: o `401` do próprio `me` não dispara reconciliação — um `me` só, sem laço", async () => {
    // Disjuntor: sem a trava, o laço é infinito e TRAVARIA a suíte (verificado por mutação). A
    // partir da 3ª chamada o `me` responde A e o laço para — o teste falha em vez de pendurar.
    let chamadas = 0;
    const me = mePelaApi(() =>
      ++chamadas > 2 ? adapterUsuario(A) : adapterRecusa(401, "UNAUTHENTICATED")
    );
    logadoComo(A, me);

    await qc.refetchQueries({ queryKey: AUTH_ME, exact: true });
    await tique();
    await tique();

    expect(me).toHaveBeenCalledTimes(1);
    expect(qc.getQueryData(AUTH_ME)).toBeNull();
  });

  it("T6d: `401 INVALID_CREDENTIALS` (o login) ⇒ nenhum `me`", async () => {
    const me = mePelaApi(() => adapterUsuario(A));
    logadoComo(A, me);

    await recusar401("INVALID_CREDENTIALS");
    await recusar401(undefined); // sem code (o `500` genérico tem esse formato)
    await tique();

    expect(me).not.toHaveBeenCalled();
  });

  it("T6d: sem usuário na tela ⇒ nenhum `me`", async () => {
    const me = mePelaApi(() => adapterUsuario(A));
    logadoComo(A, me);
    registrarSessaoNaTela(null, epocaAtual());

    await recusar401("SESSAO_REVOGADA");
    await tique();

    expect(me).not.toHaveBeenCalled();
  });

  it("T6d: `401` que volta numa época nova não reconcilia (o interceptor de época o converteu)", async () => {
    const me = mePelaApi(() => adapterUsuario(B));
    logadoComo(A, me);
    const adapter: AxiosAdapter = async (config) => {
      aplicarSessao(qc, B); // outra troca no meio
      return adapterRecusa(401, "SESSAO_REVOGADA")(config);
    };

    const erro = await api.get("/estabelecimento", { adapter }).catch((e: unknown) => e);
    await tique();

    expect(statusErro(erro)).toBeUndefined();
    expect(me).not.toHaveBeenCalled();
  });

  it("T6e: rajada de `401` (a tela inteira) ⇒ no máximo dois `me`, e o `expirada` sobrevive ao extra (A1)", async () => {
    const servidor = meControlado();
    logadoComo(A, servidor.me);

    await recusar401("UNAUTHENTICATED"); // dispara o `me`
    await recusar401("UNAUTHENTICATED"); // `me` em voo: agenda UM extra
    await recusar401("UNAUTHENTICATED");
    await recusar401("UNAUTHENTICATED");
    expect(servidor.me).toHaveBeenCalledTimes(1);

    await servidor.recusar401("UNAUTHENTICATED");
    expect(qc.getQueryData(AUTH_ME)).toBeNull();
    expect(motivoDaSaida()).toBe("expirada");

    // O extra chega com `AUTH_ME` já `null`: não pode apagar o motivo.
    await vi.waitFor(() => expect(servidor.me).toHaveBeenCalledTimes(2));
    await servidor.recusar401("UNAUTHENTICATED");
    await tique();

    expect(servidor.me).toHaveBeenCalledTimes(2);
    expect(motivoDaSaida()).toBe("expirada");
  });
});

describe("o motivo da saída (CA2, CA3)", () => {
  async function meCom(code: string, atual: UserPublic | null | undefined) {
    if (atual !== undefined) qc.setQueryData(AUTH_ME, atual);
    const config = { headers: {} } as InternalAxiosRequestConfig;
    const erro = new AxiosError("x", "x", config, null, resposta(config, { code }, 401));
    return buscarSessao(qc, async () => {
      throw erro;
    });
  }

  it("T6f: `expirada` só se havia um usuário resolvido", async () => {
    await meCom("UNAUTHENTICATED", undefined); // primeira visita, sem cookie
    expect(motivoDaSaida()).toBeNull();

    await meCom("UNAUTHENTICATED", null); // já deslogado
    expect(motivoDaSaida()).toBeNull();

    await meCom("UNAUTHENTICATED", A);
    expect(motivoDaSaida()).toBe("expirada");
  });

  it("T6f: `revogada` também sem usuário resolvido (o F5 de quem trocou a senha no celular)", async () => {
    await meCom("SESSAO_REVOGADA", undefined);
    expect(motivoDaSaida()).toBe("revogada");
  });

  it("T6f: code fora da allowlist não grava nada", async () => {
    await meCom("CODIGO_FUTURO", A);
    expect(motivoDaSaida()).toBeNull();
  });

  it("T6f: entrar, o aviso de outra aba e `esquecerMotivoDaSaida` zeram", async () => {
    await meCom("SESSAO_REVOGADA", undefined);
    aplicarSessao(qc, A);
    expect(motivoDaSaida()).toBeNull();

    await meCom("SESSAO_REVOGADA", undefined);
    receberDeOutraAba(qc, { tipo: "sessao", user: B });
    expect(motivoDaSaida()).toBeNull();

    await meCom("SESSAO_REVOGADA", undefined);
    esquecerMotivoDaSaida();
    expect(motivoDaSaida()).toBeNull();
  });

  it("T6f: o `me` que volta um usuário zera", async () => {
    await meCom("SESSAO_REVOGADA", undefined);
    await buscarSessao(qc, async () => A);
    expect(motivoDaSaida()).toBeNull();
  });
});

describe("`encerrarSessao` — o `sair` (CA8, CA9, CA10)", () => {
  /** Espia o canal entre abas: o que esta aba transmitiria. */
  function espiarCanal() {
    const enviados: unknown[] = [];
    const ouvinte = new BroadcastChannel("aurea:painel:sessao");
    ouvinte.onmessage = (e) => enviados.push(e.data);
    return {
      enviados,
      fechar: () => ouvinte.close()
    };
  }

  const logout = (adapter: AxiosAdapter) => async () => {
    await api.post("/auth/logout", undefined, { adapter });
  };
  const adapter204: AxiosAdapter = async (config) => resposta(config, undefined, 204);

  it("T6g: logout `204` ⇒ `\"saiu\"`, sessão `null`, cache limpo, outras abas avisadas, motivo zerado", async () => {
    // Um motivo velho no módulo (cache ainda vazio: não sobe época).
    await buscarSessao(qc, async () => {
      const config = { headers: {} } as InternalAxiosRequestConfig;
      throw new AxiosError("x", "x", config, null, resposta(config, { code: "SESSAO_REVOGADA" }, 401));
    });
    expect(motivoDaSaida()).toBe("revogada");
    logadoComo(A, vi.fn(async () => A));
    const canal = espiarCanal();
    const antes = epocaAtual();

    const r = await encerrarSessao(qc, logout(adapter204));
    await vi.waitFor(() => expect(canal.enviados).toHaveLength(1));
    canal.fechar();

    expect(r).toBe("saiu");
    expect(qc.getQueryData(AUTH_ME)).toBeNull();
    expect(epocaAtual()).toBe(antes + 1);
    expect(qc.getQueryData(SERVICOS)).toBeUndefined();
    expect(canal.enviados[0]).toEqual({ tipo: "sessao", user: null });
    expect(motivoDaSaida()).toBeNull();
  });

  it.each([
    ["queda de rede", adapterSemRede],
    ["`500`", adapterRecusa(500)],
    ["`403` da guarda de requisição própria", adapterRecusa(403, "REQUISICAO_SEM_ORIGEM")]
  ])("T6g: logout com %s ⇒ `\"falhou\"` e NADA muda (sessão, época, cache, canal)", async (_, adapter) => {
    logadoComo(A, vi.fn(async () => A));
    const canal = espiarCanal();
    const antes = epocaAtual();

    const r = await encerrarSessao(qc, logout(adapter));
    await tique();
    canal.fechar();

    expect(r).toBe("falhou");
    expect(qc.getQueryData(AUTH_ME)).toEqual(A);
    expect(epocaAtual()).toBe(antes);
    expect(qc.getQueryData(SERVICOS)).toEqual(["corte de A"]);
    expect(canal.enviados).toHaveLength(0);
  });

  it.each([
    ["`204`", adapter204],
    ["queda de rede (guard)", adapterSemRede]
  ])(
    "T6g: resposta %s numa época nova ⇒ `\"outra-sessao\"`, sem `null` aplicado nem transmitido; o `me` decide",
    async (_, depois) => {
      const me = vi.fn(async () => B);
      logadoComo(A, me);
      const adapter: AxiosAdapter = async (config) => {
        receberDeOutraAba(qc, { tipo: "sessao", user: B }); // B entrou em outra aba no meio
        return depois(config);
      };
      const canal = espiarCanal();

      const r = await encerrarSessao(qc, logout(adapter));
      await vi.waitFor(() => expect(me).toHaveBeenCalledTimes(1));
      await tique();
      canal.fechar();

      expect(r).toBe("outra-sessao");
      expect(qc.getQueryData(AUTH_ME)).toEqual(B);
      expect(canal.enviados).toHaveLength(0);
    }
  );
});

describe("`mensagemErro` leigo para a sessão encerrada (CA7)", () => {
  it("T6h: os dois codes viram o texto do login; o resto, o de sempre", async () => {
    expect(mensagemErro(await recusar401("SESSAO_REVOGADA"))).toBe(TEXTO_MOTIVO_SAIDA.revogada);
    expect(mensagemErro(await recusar401("UNAUTHENTICATED"))).toBe(TEXTO_MOTIVO_SAIDA.expirada);
    expect(mensagemErro(await recusar401("INVALID_CREDENTIALS"))).toBe("Token inválido ou expirado.");
  });
});
