import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AxiosError,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig
} from "axios";
import { QueryClient } from "@tanstack/react-query";
import type { UserPublic } from "@aurea/contracts";
import { api, respostaDeOutraSessao } from "./api";
import { codigoErro, mensagemErro, statusErro } from "./erros";
import {
  _fecharCanalParaTeste,
  _limparOuvintesParaTeste,
  _reiniciarEpocaParaTeste,
  aplicarSessao,
  AUTH_ME,
  buscarSessao,
  MENSAGEM_OUTRA_SESSAO,
  receberDeOutraAba,
  RespostaDeOutraSessao
} from "./sessao";

/**
 * A época de sessão no cliente HTTP (core/0014, D5) — o conserto do NO-GO da 1ª rodada.
 *
 * Tudo passa pelo `api` REAL (com os interceptores de verdade, na ordem de verdade); só o adapter
 * é falso, para não haver rede.
 *
 * ⚠️ O adapter falso devolve o PRÓPRIO `config` que recebeu: é ele que carrega o carimbo da época.
 * Um adapter que montasse um config novo faria toda resposta parecer de outra sessão, e os testes
 * passariam pelo motivo errado.
 */

const B: UserPublic = {
  id: "00000000-0000-4000-8000-00000000000b",
  nome: "Lojista B",
  email: "b@exemplo.com",
  role: "owner"
};

function resposta<T>(config: InternalAxiosRequestConfig, data: T, status = 200): AxiosResponse<T> {
  return { data, status, statusText: "", headers: {}, config };
}

/** Adapter cuja resposta chega quando o teste mandar — a requisição "em voo". */
function adapterAdiado() {
  let entregar!: (fn: (config: InternalAxiosRequestConfig) => unknown) => void;
  const chegou = new Promise<(config: InternalAxiosRequestConfig) => unknown>((r) => (entregar = r));
  const adapter: AxiosAdapter = async (config) => {
    const produzir = await chegou;
    return produzir(config) as Promise<AxiosResponse>;
  };
  return {
    adapter,
    responder: <T>(data: T) =>
      entregar((config) => Promise.resolve(resposta(config, data))),
    falhar: (status: number, code: string) =>
      entregar((config) =>
        Promise.reject(
          new AxiosError(
            "falhou",
            AxiosError.ERR_BAD_REQUEST,
            config,
            null,
            resposta(config, { code, message: `mensagem do servidor de A (${code})` }, status)
          )
        )
      )
  };
}

/** Um tick para o axios passar dos interceptores de request até o adapter. */
const tique = () => new Promise((r) => setTimeout(r, 0));

let qc: QueryClient;

beforeEach(() => {
  _reiniciarEpocaParaTeste();
  qc = new QueryClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  // `aplicarSessao` abre o canal entre abas (core/0017): cada teste começa sem canal e sem ouvinte.
  _fecharCanalParaTeste();
  _limparOuvintesParaTeste();
});

describe("respostaDeOutraSessao — a decisão pura", () => {
  it("T9: carimbo diferente ⇒ outra sessão; igual ⇒ mesma", () => {
    expect(respostaDeOutraSessao({ epocaSessao: 0 }, 1)).toBe(true);
    expect(respostaDeOutraSessao({ epocaSessao: 1 }, 1)).toBe(false);
  });

  it("T9: sem carimbo nenhum ⇒ outra sessão (não passa por omissão)", () => {
    expect(respostaDeOutraSessao({}, 0)).toBe(true);
  });

  it("T9: sem config (erro que nem saiu) ⇒ fica com o tratamento de sempre", () => {
    expect(respostaDeOutraSessao(undefined, 3)).toBe(false);
  });
});

describe("o `api` real, com a sessão trocada no meio", () => {
  it("T10: sem troca, a resposta passa", async () => {
    const servidor = adapterAdiado();
    const req = api.get("/agendamento/servicos", { adapter: servidor.adapter });
    await tique();
    servidor.responder(["Corte de A"]);

    await expect(req).resolves.toMatchObject({ data: ["Corte de A"] });
  });

  it("T10: a sessão troca com a requisição em voo ⇒ o `200` é rejeitado", async () => {
    const servidor = adapterAdiado();
    const req = api.get("/agendamento/servicos", { adapter: servidor.adapter });
    await tique();

    aplicarSessao(qc, B);
    servidor.responder(["Corte de A"]);

    await expect(req).rejects.toBeInstanceOf(RespostaDeOutraSessao);
  });

  // core/0017: a troca que vem de OUTRA aba descarta o que estava em voo, igual à troca local.
  it("T24: B entra em outra aba com a requisição de A em voo ⇒ o `200` é rejeitado", async () => {
    qc.setQueryData(AUTH_ME, { ...B, id: "00000000-0000-4000-8000-00000000000a" });
    const servidor = adapterAdiado();
    const req = api.get("/agendamento/servicos", { adapter: servidor.adapter });
    await tique();

    receberDeOutraAba(qc, { tipo: "sessao", user: B });
    servidor.responder(["Corte de A"]);

    await expect(req).rejects.toBeInstanceOf(RespostaDeOutraSessao);
  });

  // AJ-2 do guard: F5 na aba 1 (o `me` em voo, sem dado ainda) enquanto a aba 2 sai. Se o `null`
  // recebido fosse ignorado, o `me` voltaria com A numa época válida — e a aba mostraria A sem cookie.
  it("T25: `me` em voo + aviso de saída ⇒ a sessão fica `null`, e o A tardio é descartado", async () => {
    const A = { ...B, id: "00000000-0000-4000-8000-00000000000a" };
    const servidor = adapterAdiado();
    const me = qc
      .fetchQuery({
        queryKey: AUTH_ME,
        queryFn: () =>
          buscarSessao(qc, async () => (await api.get("/auth/me", { adapter: servidor.adapter })).data),
        retry: false
      })
      .catch((e: unknown) => e);
    await tique();

    receberDeOutraAba(qc, { tipo: "sessao", user: null });
    servidor.responder(A);

    expect(await me).toBeInstanceOf(RespostaDeOutraSessao);
    expect(qc.getQueryData(AUTH_ME)).toBeNull();
  });

  // R2-1 da crítica: se o erro novo carregasse a `response` do original, a mensagem, o status e o
  // `code` do servidor de A voltariam a aparecer na sessão de B por `mensagemErro` & cia.
  it("T9: o erro de outra sessão não carrega NADA da resposta de A", async () => {
    const servidor = adapterAdiado();
    const req = api.post("/agendamento/servicos", {}, { adapter: servidor.adapter });
    await tique();

    aplicarSessao(qc, B);
    servidor.falhar(422, "AGENDAMENTO_AFETADO");

    const erro = await req.catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(RespostaDeOutraSessao);
    expect(statusErro(erro)).toBeUndefined();
    expect(codigoErro(erro)).toBeUndefined();
    expect(mensagemErro(erro)).toBe(MENSAGEM_OUTRA_SESSAO);
  });

  // Prova a ORDEM dos interceptores: o de época roda antes do de 402/404 e entrega a ele um erro
  // sem `response` — senão um 402 tardio de A desviaria B para `/assinatura`.
  it("T11: `402 ENTITLEMENT_REQUIRED` de A, chegando depois da troca, NÃO desvia B", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { pathname: "/agendamento/agenda", assign } });
    const servidor = adapterAdiado();
    const req = api.get("/agendamento/servicos", { adapter: servidor.adapter });
    await tique();

    aplicarSessao(qc, B);
    servidor.falhar(402, "ENTITLEMENT_REQUIRED");

    await expect(req).rejects.toBeInstanceOf(RespostaDeOutraSessao);
    expect(assign).not.toHaveBeenCalled();
  });

  it("T11 (controle): o mesmo `402` SEM troca continua desviando — a guarda não engoliu o ramo", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { pathname: "/agendamento/agenda", assign } });
    const servidor = adapterAdiado();
    const req = api.get("/agendamento/servicos", { adapter: servidor.adapter });
    await tique();

    servidor.falhar(402, "ENTITLEMENT_REQUIRED");

    await expect(req).rejects.toBeInstanceOf(AxiosError);
    expect(assign).toHaveBeenCalledWith("/assinatura");
  });

  // core/0039: o 402 do recurso de plano NÃO é o paywall — o lojista tem o módulo, só não o plano.
  it("core/0039: `402 PLANO_INSUFICIENTE` NÃO desvia para `/assinatura`", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { pathname: "/agendamento/agenda", assign } });
    const servidor = adapterAdiado();
    const req = api.post("/agendamento/promocoes", {}, { adapter: servidor.adapter });
    await tique();

    servidor.falhar(402, "PLANO_INSUFICIENTE");

    await expect(req).rejects.toBeInstanceOf(AxiosError);
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("a mutação de A de ponta a ponta (o V1 do guard / A1 da crítica)", () => {
  // O cenário que derrubou a 1ª rodada: A sobe um logo, sai, B entra, e SÓ ENTÃO o upload volta.
  // O `onSuccess` do hook (`usePersonalizacao.ts`) faria `setQueryData` com a personalização de A
  // no cache de B. Limpar o `MutationCache` não impede — só a época impede.
  it("T12: a sessão troca com a mutação em voo ⇒ `onSuccess` não roda e o cache de B fica limpo", async () => {
    const PERSONALIZACAO = ["agendamento", "personalizacao"] as const;
    const servidor = adapterAdiado();
    const onSuccess = vi.fn((data: unknown) => qc.setQueryData(PERSONALIZACAO, data));
    const mutacao = qc.getMutationCache().build(qc, {
      mutationFn: () =>
        api
          .post("/agendamento/personalizacao/logo", {}, { adapter: servidor.adapter })
          .then((r) => r.data),
      onSuccess
    });

    const execucao = mutacao.execute(undefined);
    await tique();

    aplicarSessao(qc, B);
    servidor.responder({ corPrimaria: "#FF0000", nome: "Estabelecimento de A" });

    await expect(execucao).rejects.toBeInstanceOf(RespostaDeOutraSessao);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(qc.getQueryData(PERSONALIZACAO)).toBeUndefined();
  });
});
