import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AxiosError,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig
} from "axios";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import {
  CODIGO_SESSAO_DIVERGENTE,
  HEADER_SESSAO_ESPERADA,
  type UserPublic
} from "@aurea/contracts";
import { api } from "./api";
import { codigoErro, statusErro } from "./erros";
import {
  _desvincularParaTeste,
  _fecharCanalParaTeste,
  _limparOuvintesParaTeste,
  _reiniciarEpocaParaTeste,
  _reiniciarSessaoNaTelaParaTeste,
  aplicarSessao,
  AUTH_ME,
  buscarSessao,
  epocaAtual,
  receberDeOutraAba,
  registrarSessaoNaTela,
  vincularAoServidor
} from "./sessao";

/**
 * A sessão esperada no cliente (core/0018): o header que a aba manda e a reação ao `409`.
 *
 * Tudo passa pelo `api` REAL (interceptores de verdade, na ordem de verdade); só o adapter é falso.
 * A reconciliação é exercida com um `QueryObserver` INSCRITO no `AUTH_ME` com o `queryFn` de
 * produção (`buscarSessao`): uma query criada só por `setQueryData` não tem `queryFn`, e o
 * `refetchQueries` falharia em silêncio ("Missing queryFn", engolido) — um teste de contagem
 * passaria sem testar nada (F5 da crítica).
 */

const A: UserPublic = {
  id: "00000000-0000-4000-8000-00000000000a",
  nome: "Lojista A",
  email: "a@exemplo.com",
  role: "owner"
};
const B: UserPublic = { ...A, id: "00000000-0000-4000-8000-00000000000b", nome: "Lojista B" };

function resposta<T>(config: InternalAxiosRequestConfig, data: T, status = 200): AxiosResponse<T> {
  return { data, status, statusText: "", headers: {}, config };
}

/** Adapter que responde `200` e guarda o header que saiu. */
function adapterEspiao() {
  const vistos: Array<string | undefined> = [];
  const adapter: AxiosAdapter = async (config) => {
    const valor = config.headers.get(HEADER_SESSAO_ESPERADA);
    vistos.push(typeof valor === "string" ? valor : undefined);
    return resposta(config, {});
  };
  return { adapter, vistos };
}

/** Adapter que recusa como a api recusa. */
function adapterRecusa(status: number, code: string): AxiosAdapter {
  return async (config) => {
    throw new AxiosError(
      "falhou",
      AxiosError.ERR_BAD_REQUEST,
      config,
      null,
      resposta(config, { status: "error", message: "A conta conectada mudou.", code }, status)
    );
  };
}

const recusar409 = (code = CODIGO_SESSAO_DIVERGENTE) =>
  api.put("/modules/agendamento/config", {}, { adapter: adapterRecusa(409, code) }).catch(
    (e: unknown) => e
  );

/** O header que uma requisição levaria agora. */
async function headerAgora(extra?: Record<string, string>): Promise<string | undefined> {
  const espiao = adapterEspiao();
  await api.get("/estabelecimento", { adapter: espiao.adapter, headers: extra });
  return espiao.vistos[0];
}

/** Um `me` controlado pelo teste: cada chamada fica pendente até `responder`. */
function meControlado() {
  const pendentes: Array<(u: UserPublic) => void> = [];
  const me = vi.fn(() => new Promise<UserPublic>((r) => pendentes.push(r)));
  return {
    me,
    responder: async (u: UserPublic) => {
      await vi.waitFor(() => expect(pendentes.length).toBeGreaterThan(0));
      pendentes.shift()!(u);
      await tique();
    }
  };
}

/** O `useQuery` do `AuthProvider`: observer inscrito, `queryFn` de produção. */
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

beforeEach(() => {
  _reiniciarEpocaParaTeste();
  _reiniciarSessaoNaTelaParaTeste();
  qc = new QueryClient();
});

afterEach(() => {
  cancelarObserver?.();
  cancelarObserver = undefined;
  _desvincularParaTeste();
  _fecharCanalParaTeste();
  _limparOuvintesParaTeste();
});

describe("o header — o usuário da árvore montada na tela (D4)", () => {
  it("P1: com A na tela, a requisição declara A", async () => {
    registrarSessaoNaTela(A.id, epocaAtual());
    expect(await headerAgora()).toBe(A.id);
  });

  it("P2: sem ninguém na tela (estado inicial, ou deslogado), o header não vai", async () => {
    expect(await headerAgora()).toBeUndefined();

    registrarSessaoNaTela(null, epocaAtual());
    expect(await headerAgora()).toBeUndefined();
  });

  it("P3: um header posto à mão é sobrescrito — e removido quando não há ninguém na tela", async () => {
    registrarSessaoNaTela(A.id, epocaAtual());
    expect(await headerAgora({ [HEADER_SESSAO_ESPERADA]: B.id })).toBe(A.id);

    registrarSessaoNaTela(null, epocaAtual());
    expect(await headerAgora({ [HEADER_SESSAO_ESPERADA]: B.id })).toBeUndefined();
  });

  /**
   * O NO-GO da 0018: a troca grava B no cache de forma síncrona, mas a árvore de A só sai no
   * commit seguinte. Um clique nesse intervalo é uma decisão sobre a tela de A — o header tem de
   * dizer A (e a api recusa, porque o cookie já é de B). Lendo o cache, diria B e passaria.
   */
  it("P4: trocada a sessão no cache, o header continua A até o commit da tela nova", async () => {
    qc.setQueryData(AUTH_ME, A);
    registrarSessaoNaTela(A.id, epocaAtual());

    aplicarSessao(qc, B);
    expect(qc.getQueryData(AUTH_ME)).toEqual(B);
    expect(await headerAgora()).toBe(A.id);

    receberDeOutraAba(qc, { tipo: "sessao", user: { ...B, id: "00000000-0000-4000-8000-00000000000c" } });
    expect(await headerAgora()).toBe(A.id);

    // O commit do remonte (época atual) registra.
    registrarSessaoNaTela(B.id, epocaAtual());
    expect(await headerAgora()).toBe(B.id);
  });

  /**
   * A reverificação: o `user` e o remonte podem cair em commits SEPARADOS. No intermediário, a
   * árvore de A (época velha) re-renderiza com o `id` novo — e esse registro tem de ser ignorado.
   */
  it("P4b: o registro de uma árvore de época velha é ignorado (B ou `null`)", async () => {
    qc.setQueryData(AUTH_ME, A);
    registrarSessaoNaTela(A.id, epocaAtual());
    const epocaDaArvoreDeA = epocaAtual();

    aplicarSessao(qc, B);

    registrarSessaoNaTela(B.id, epocaDaArvoreDeA);
    expect(await headerAgora()).toBe(A.id);

    // Com `null`, o header sumiria e a api não conferiria nada (C3): também ignorado.
    registrarSessaoNaTela(null, epocaDaArvoreDeA);
    expect(await headerAgora()).toBe(A.id);
  });

  it("P5: o carimbo não depende do vínculo do `QueryClient`", async () => {
    registrarSessaoNaTela(A.id, epocaAtual());
    const desvincular = vincularAoServidor(qc);
    desvincular();

    expect(await headerAgora()).toBe(A.id);
  });
});

describe("o `409 SESSAO_DIVERGENTE` — a aba se reconcilia pelo `me` (D5)", () => {
  it("P6: revalida o `me`, e o erro chega a quem chamou com o status e o code", async () => {
    qc.setQueryData(AUTH_ME, A);
    const me = vi.fn(async () => A);
    cancelarObserver = observarSessao(qc, me);
    vincularAoServidor(qc);

    const erro = await recusar409();

    expect(statusErro(erro)).toBe(409);
    expect(codigoErro(erro)).toBe(CODIGO_SESSAO_DIVERGENTE);
    await vi.waitFor(() => expect(me).toHaveBeenCalledTimes(1));
  });

  it("P7: um `409` com outro code é da tela, não da sessão — o `me` não é revalidado", async () => {
    qc.setQueryData(AUTH_ME, A);
    const me = vi.fn(async () => A);
    cancelarObserver = observarSessao(qc, me);
    vincularAoServidor(qc);

    await recusar409("ITEM_CONFLITA_NA_RESERVA");
    await tique();

    expect(me).not.toHaveBeenCalled();
  });

  it("P8: vários `409` com o `me` em voo ⇒ no máximo um `me` extra", async () => {
    qc.setQueryData(AUTH_ME, A);
    const servidor = meControlado();
    cancelarObserver = observarSessao(qc, servidor.me);
    vincularAoServidor(qc);

    await recusar409(); // 1º: dispara o `me`
    await recusar409(); // chega com o `me` em voo: agenda UM extra
    await recusar409(); // junta-se ao extra já agendado
    expect(servidor.me).toHaveBeenCalledTimes(1);

    await servidor.responder(A);
    await vi.waitFor(() => expect(servidor.me).toHaveBeenCalledTimes(2));
    await servidor.responder(A);
    await tique();

    expect(servidor.me).toHaveBeenCalledTimes(2);
  });

  /**
   * F3 da crítica: o `me` em voo pode ter saído com o cookie ANTIGO (o do foco) e voltar A. O
   * `409` que se juntasse a ele não trocaria nada — a tela ficaria em erro dizendo "vai ser
   * atualizada" sem ser. O `me` extra sai depois do `409`, com o cookie novo.
   */
  it("P9: `me` velho em voo volta A ⇒ o extra, que sai depois do `409`, traz B e troca", async () => {
    qc.setQueryData(AUTH_ME, A);
    const servidor = meControlado();
    cancelarObserver = observarSessao(qc, servidor.me);
    vincularAoServidor(qc);
    const antes = epocaAtual();

    // O `me` do foco sai ANTES de o cookie virar B.
    void qc.refetchQueries({ queryKey: AUTH_ME, exact: true });
    await tique();
    expect(servidor.me).toHaveBeenCalledTimes(1);

    await recusar409(); // o cookie já é B

    await servidor.responder(A); // o velho
    expect(qc.getQueryData(AUTH_ME)).toEqual(A);
    await servidor.responder(B); // o extra
    await vi.waitFor(() => expect(qc.getQueryData(AUTH_ME)).toEqual(B));

    expect(epocaAtual()).toBe(antes + 1);
  });

  it("P10: ponta a ponta — `409`, o `me` volta B ⇒ época sobe, o cache de A sai, a sessão é B", async () => {
    const SERVICOS = ["agendamento", "servicos"] as const;
    qc.setQueryData(AUTH_ME, A);
    qc.setQueryData(SERVICOS, ["Corte de A"]);
    const me = vi.fn(async () => B);
    cancelarObserver = observarSessao(qc, me);
    vincularAoServidor(qc);
    const antes = epocaAtual();

    await recusar409();

    await vi.waitFor(() => expect(qc.getQueryData(AUTH_ME)).toEqual(B));
    expect(epocaAtual()).toBe(antes + 1);
    expect(qc.getQueryData(SERVICOS)).toBeUndefined();
  });

  it("P10b: o `me` volta `401` (saiu em outra aba) ⇒ a sessão vira `null`", async () => {
    qc.setQueryData(AUTH_ME, A);
    const me = vi.fn(async () => {
      throw Object.assign(new Error("401"), { response: { status: 401, data: {} } });
    });
    cancelarObserver = observarSessao(qc, me);
    vincularAoServidor(qc);

    await recusar409();

    await vi.waitFor(() => expect(qc.getQueryData(AUTH_ME)).toBeNull());
  });

  it("P11: a limpeza de um vínculo velho não apaga o novo (StrictMode, HMR)", async () => {
    const qc2 = new QueryClient();
    qc2.setQueryData(AUTH_ME, A);
    const me2 = vi.fn(async () => A);
    const cancelar2 = observarSessao(qc2, me2);

    const desvincularVelho = vincularAoServidor(qc);
    vincularAoServidor(qc2);
    desvincularVelho();

    await recusar409();
    await vi.waitFor(() => expect(me2).toHaveBeenCalledTimes(1));
    cancelar2();
  });

  it("P12: sem vínculo, o `409` não lança nada além do próprio erro (só não reconcilia)", async () => {
    const erro = await recusar409();
    await tique();

    expect(statusErro(erro)).toBe(409);
  });
});
