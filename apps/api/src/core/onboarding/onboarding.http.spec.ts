import "reflect-metadata";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import request from "supertest";
import { ServerResponse } from "node:http";
import bcrypt from "bcryptjs";
import { senhas } from "../../shared/infra/cripto/senha";
import {
  MAX_ENVIOS_CONFIRMACAO,
  MAX_FALHAS_CONFIRMACAO,
  PLANO_TRIAL,
  SEGUNDOS_ENTRE_ENVIOS
} from "@aurea/contracts";

/**
 * Teste HTTP da SUPERFÍCIE PÚBLICA do cadastro (0002 + 0006), exercendo a cadeia REAL
 * `rate-limit → zod → serviço`. Quatro rotas anônimas, e o que cada bloco trava:
 *
 * - `POST /onboarding` — **não cria nada** no domínio (a mudança central da 0006), mantém o
 *   `409 EMAIL_IN_USE` (decisão do Augusto, critério E27) e responde `202 { email }` igual em todo
 *   o resto, com o trabalho depois da resposta (core/0027, #188);
 * - `POST /onboarding/confirmar` — é onde o tenant nasce; exige a senha do cadastro (core/0027, #186); token de
 *   uso único; nenhum plano vindo do corpo anônimo entra na assinatura; e-mail tomado no intervalo não devolve sessão;
 * - `POST /onboarding/descartar` — apaga o pendente pelo link, sem senha (core/0027, D8);
 * - `POST /onboarding/reenviar` — resposta idêntica em todo desfecho, também com o Redis fora e o envio falhando ou
 *   pendurado (core/0026, #177), e o pendente volta ao que era quando o e-mail não sai; desde a core/0029 (#199), nada
 *   roda antes da resposta — nem a leitura do pendente, nem a rotação;
 * - e a superfície é **só de escrita** — não há leitura anônima aqui (emenda de 2026-08-18).
 */
const { prismaMock } = vi.hoisted(() => {
  const tx = {
    cadastroPendente: { deleteMany: vi.fn() },
    tenant: { findUnique: vi.fn(), create: vi.fn() },
    user: { create: vi.fn() },
    subscription: { create: vi.fn() }
  };
  return {
    prismaMock: {
      __tx: tx,
      user: { findUnique: vi.fn() },
      planoCatalog: { findUnique: vi.fn(), findMany: vi.fn() },
      cadastroPendente: {
        findUnique: vi.fn(),
        deleteMany: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn()
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      $transaction: vi.fn(async (cb: (t: typeof tx) => any) => cb(tx))
    }
  };
});

vi.mock("../../shared/infra/prisma/client", () => ({ prisma: prismaMock }));

import { container } from "../../container";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import type { CanalNotificacao, ConteudoNotificacao } from "../../shared/infra/email/CanalNotificacao";
import { EnviarEmailService } from "../../shared/infra/email/EnviarEmailService";
import { RedisIndisponivel } from "../../shared/infra/redis/conexaoRedis";
import { ADMISSOES_CADASTRO_POR_SEGUNDO, tarefasCadastro } from "./services/IniciarCadastroService";
import { tarefasReenvio } from "./services/ReenviarConfirmacaoService";
import { CONCORRENCIA_POS_RESPOSTA } from "../../shared/infra/posResposta/tarefasPosResposta";

/** Canal fake: guarda o que seria enviado, para o teste inspecionar destino e corpo. */
const enviados: Array<{ destino: string; conteudo: ConteudoNotificacao }> = [];
const canalFake: CanalNotificacao = {
  tipo: "email",
  enviar: async (destino, conteudo) => {
    enviados.push({ destino, conteudo });
  }
};
container.registerInstance("CanalNotificacao", canalFake);
container.registerInstance("HoldStore", new HoldStoreMemoria());

import { createApp } from "../../app";
import { reiniciarLimitadoresCadastroParaTestes } from "./http/onboardingRateLimiter";

const app = createApp();

const CADASTRO = {
  nomeEstabelecimento: "Barbearia do Zé",
  nome: "José da Silva",
  email: "ze@barbearia.com",
  senha: "cavalo bateria grampo",
  confirmacaoSenha: "cavalo bateria grampo"
};

const PENDENTE = {
  id: "cp1",
  email: "ze@barbearia.com",
  nomeEstabelecimento: "Barbearia do Zé",
  nome: "José da Silva",
  // Hash DE VERDADE da senha do `CADASTRO` (custo baixo: o `compare` aceita qualquer custo) — a confirmação confere.
  senhaHash: bcrypt.hashSync("cavalo bateria grampo", 4),
  tokenHash: "irrelevante-o-servico-recalcula",
  expiraEm: new Date(Date.now() + 60 * 60 * 1000),
  envios: 1,
  ultimoEnvioEm: new Date(Date.now() - 10 * 60 * 1000),
  criadoEm: new Date()
};

/** Extrai o token do link que foi para o e-mail — é o único lugar onde ele existe em claro. */
function tokenDoUltimoEmail(): string {
  const texto = enviados.at(-1)!.conteudo.texto;
  return decodeURIComponent(/token=([^\s&]+)/.exec(texto)![1]!);
}

function cadastroLivre() {
  prismaMock.user.findUnique.mockResolvedValue(null);
  prismaMock.planoCatalog.findUnique.mockResolvedValue({ ativo: true });
  prismaMock.cadastroPendente.deleteMany.mockResolvedValue({ count: 0 });
  prismaMock.cadastroPendente.findUnique.mockResolvedValue(null);
  prismaMock.cadastroPendente.create.mockResolvedValue({ id: PENDENTE.id });
  prismaMock.cadastroPendente.update.mockResolvedValue(PENDENTE);
  prismaMock.cadastroPendente.updateMany.mockResolvedValue({ count: 1 });
}

/**
 * O reenvio (core/0026) e o cadastro (core/0027) trabalham DEPOIS da resposta, cada um no seu `TarefasPosResposta`
 * (o cadastro desde a core/0033): quem olha o banco, o canal ou o desfazer espera a fila andar. Várias voltas porque o
 * cadastro encadeia hash (no pool de workers), banco e envio.
 */
async function esperarEnvio() {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  await tarefasCadastro.aguardarParaTestes();
  await tarefasReenvio.aguardarParaTestes();
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
}

/**
 * Roda `corpo` com o `Date` falso e devolve um `proximo()` que avança 1 s: a admissão do cadastro é por segundo e vale
 * `2 × TAMANHO_POOL_SENHA` (core/0033) — 2/s numa máquina de 1 vCPU. Caso com mais de dois cadastros cujo efeito
 * importa chama `proximo()` antes de cada um, para não depender dos núcleos da máquina.
 */
async function umPorSegundo(corpo: (proximo: () => void) => Promise<void>): Promise<void> {
  vi.useFakeTimers({ toFake: ["Date"] });
  let agora = Date.now();
  try {
    await corpo(() => vi.setSystemTime((agora += 1000)));
  } finally {
    vi.useRealTimers();
  }
}

/** Faz o `POST /onboarding` e espera o trabalho de depois da resposta terminar. */
async function cadastrar(extra: Record<string, unknown> = {}) {
  const res = await request(app)
    .post("/onboarding")
    .send({ ...CADASTRO, ...extra });
  await esperarEnvio();
  return res;
}

/** O que a escrita do pendente gravou (linha nova). */
const gravadoNoCreate = () => prismaMock.cadastroPendente.create.mock.calls[0]![0].data;

/**
 * Confere o `where` de uma escrita condicional do pendente (core/0032, #194): o token LIDO, o teto e o intervalo — e,
 * no reenvio, o prazo. O intervalo é conferido pelo valor (agora − 60 s, com folga do relógio do teste), não só pela
 * forma: um `lte: agora` passaria numa conferência de forma e não seguraria nada.
 */
function conferirWhereCondicional(where: Record<string, unknown>, { comPrazo }: { comPrazo: boolean }) {
  expect(where).toEqual({
    id: PENDENTE.id,
    tokenHash: PENDENTE.tokenHash,
    ...(comPrazo ? { expiraEm: { gt: expect.any(Date) } } : {}),
    envios: { lt: MAX_ENVIOS_CONFIRMACAO },
    ultimoEnvioEm: { lte: expect.any(Date) }
  });
  const limite = (where.ultimoEnvioEm as { lte: Date }).lte.getTime();
  const esperado = Date.now() - SEGUNDOS_ENTRE_ENVIOS * 1000;
  expect(Math.abs(limite - esperado)).toBeLessThan(5_000);
}

function confirmacaoFeliz() {
  prismaMock.__tx.cadastroPendente.deleteMany.mockResolvedValue({ count: 1 });
  prismaMock.__tx.tenant.findUnique.mockResolvedValue(null);
  prismaMock.__tx.tenant.create.mockResolvedValue({
    id: "t1",
    nome: "Barbearia do Zé",
    slug: "barbearia-do-ze",
    status: "ativo"
  });
  prismaMock.__tx.user.create.mockResolvedValue({
    id: "u1",
    nome: "José da Silva",
    email: "ze@barbearia.com",
    role: "owner"
  });
  prismaMock.__tx.subscription.create.mockResolvedValue({ id: "s1" });
}

/**
 * Os limitadores são singletons de módulo com contador em memória, e os tetos (5/h e 10/h)
 * são menores que o número de casos aqui. Sem zerar, os últimos receberiam 429 e o arquivo
 * viraria refém da ordem dos testes. Mesmo padrão do `cobranca.http.spec.ts`.
 */
async function zerarLimitadores() {
  // core/0026: a chave é o GRUPO do IP e cada limitador tem o agregado do /56 — zerar pelo endereço não basta.
  await reiniciarLimitadoresCadastroParaTestes();
}

/**
 * O teto POR DESTINO também precisa ser zerado entre os casos — e por um motivo que vale
 * registrar: quase todos os testes daqui mandam para o MESMO endereço, então a partir do 6º
 * envio o teto corta e nenhum e-mail sai. Isso é o mecanismo funcionando (é literalmente o
 * ajuste A1 em ação); num arquivo de teste, porém, ele só acoplaria os casos entre si.
 * Contador novo a cada caso = cada teste exercita o que se propõe a exercitar.
 */
function zerarTetoPorDestino() {
  container.registerInstance("HoldStore", new HoldStoreMemoria());
}

beforeEach(async () => {
  // O cadastro trabalha depois da resposta (core/0027): o trabalho de um caso que não esperou não pode cair nos mocks do
  // seguinte. Teto de tempo porque alguns casos penduram o envio de propósito.
  await Promise.race([
    Promise.all([tarefasCadastro.aguardarParaTestes(), tarefasReenvio.aguardarParaTestes()]),
    new Promise((r) => setTimeout(r, 1000))
  ]);
  vi.clearAllMocks();
  tarefasCadastro.reiniciarParaTestes();
  tarefasReenvio.reiniciarParaTestes();
  enviados.length = 0;
  cadastroLivre();
  confirmacaoFeliz();
  zerarTetoPorDestino();
  await zerarLimitadores();
});

describe("POST /onboarding — passo 1: pendente + e-mail, sem criar nada", () => {
  it("202 grava o cadastro pendente e envia o link, SEM criar tenant/user/assinatura", async () => {
    const res = await cadastrar();

    expect(res.status).toBe(202);
    expect(res.body).toEqual({ email: "ze@barbearia.com" });

    // A mudança central da 0006: nenhuma transação de domínio acontece neste passo.
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(prismaMock.__tx.tenant.create).not.toHaveBeenCalled();
    expect(prismaMock.__tx.user.create).not.toHaveBeenCalled();
    expect(prismaMock.__tx.subscription.create).not.toHaveBeenCalled();

    expect(prismaMock.cadastroPendente.create).toHaveBeenCalledTimes(1);
    expect(enviados).toHaveLength(1);
    expect(enviados[0]!.destino).toBe("ze@barbearia.com");
  });

  it("não devolve o token na resposta, e não devolve sessão", async () => {
    const res = await cadastrar();

    // O token é portador: quem o tem cria a conta. Ele existe no e-mail e em lugar nenhum mais.
    expect(JSON.stringify(res.body)).not.toContain(tokenDoUltimoEmail());
    expect(Object.keys(res.body)).toEqual(["email"]);
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("guarda a senha como HASH — nunca em claro, nem no cadastro pendente", async () => {
    await cadastrar();

    const dados = gravadoNoCreate();
    expect(dados.senhaHash).toBeTypeOf("string");
    expect(dados.senhaHash).not.toBe(CADASTRO.senha);
    expect(dados.senhaHash.startsWith("$2")).toBe(true);
    expect(JSON.stringify(dados)).not.toContain(CADASTRO.senha);
  });

  it("guarda o token HASHEADO — o valor em claro do e-mail não aparece no banco", async () => {
    await cadastrar();

    const dados = gravadoNoCreate();
    expect(dados.tokenHash).toMatch(/^[0-9a-f]{64}$/); // sha-256 hex
    expect(dados.tokenHash).not.toBe(tokenDoUltimoEmail());
  });

  it("409 EMAIL_IN_USE quando o e-mail já tem conta — e sem NENHUM efeito colateral", async () => {
    // Decisão do Augusto (critério E27): a mensagem clara fica. O que este teste trava é que
    // o preço dela é só a mensagem — nada é gravado e nenhum e-mail sai.
    prismaMock.user.findUnique.mockResolvedValue({ id: "existente" });

    const res = await cadastrar();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("EMAIL_IN_USE");
    expect(prismaMock.cadastroPendente.create).not.toHaveBeenCalled();
    expect(prismaMock.cadastroPendente.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.cadastroPendente.findUnique).not.toHaveBeenCalled();
    expect(enviados).toHaveLength(0);
  });

  it("400 quando o honeypot `website` vem preenchido (anti-bot)", async () => {
    const res = await request(app)
      .post("/onboarding")
      .send({ ...CADASTRO, website: "http://spam" });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(prismaMock.cadastroPendente.create).not.toHaveBeenCalled();
  });

  it("400 com senha fraca — o piso da 0006 vale na BORDA, antes de qualquer escrita", async () => {
    for (const senha of ["123", "12345678", "senha12345", "barbeariadoze"]) {
      const res = await request(app)
        .post("/onboarding")
        .send({ ...CADASTRO, senha, confirmacaoSenha: senha });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe("VALIDATION_ERROR");
    }
    expect(prismaMock.cadastroPendente.create).not.toHaveBeenCalled();
    expect(enviados).toHaveLength(0);
  });

  it("400 quando as senhas não conferem — a API não confia na conferência do navegador", async () => {
    const res = await request(app)
      .post("/onboarding")
      .send({ ...CADASTRO, confirmacaoSenha: "outra coisa bem longa" });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });

  it("o cadastro não consulta o catálogo de planos — ele não tem plano nenhum a validar", async () => {
    // Trava a emenda de 2026-08-18 pelo lado do banco: se alguém reintroduzir a escolha de
    // plano, esta consulta volta a aparecer e o teste cai. Vale mais que a ausência do campo
    // no corpo, porque pega também um default plantado no servidor.
    await cadastrar();

    expect(prismaMock.planoCatalog.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.planoCatalog.findMany).not.toHaveBeenCalled();
  });

  it("aceita cadastro num ambiente sem NADA de Stripe configurado", async () => {
    // Herdeiro do ajuste C1, que a emenda de 2026-08-18 resolveu por remoção: antes, um
    // catálogo sem `price_` (o estado do seed deste repositório) esvaziava a vitrine e
    // travava o formulário, que exigia escolha. Hoje o cadastro nem pergunta — mas o teste
    // fica, porque a propriedade que interessa é a mesma e é maior que o item 4:
    // configuração de dashboard não tranca a porta de entrada do produto.
    prismaMock.planoCatalog.findUnique.mockResolvedValue(null);
    prismaMock.planoCatalog.findMany.mockResolvedValue([]);

    const res = await request(app).post("/onboarding").send(CADASTRO);
    expect(res.status).toBe(202);
  });

  it("re-cadastro do mesmo e-mail INCREMENTA os envios em vez de zerar (ajuste A1)", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue({ ...PENDENTE, envios: 2 });

    await cadastrar();

    // Se isto virar um `create` com `envios: 1`, o teto volta a ser decorativo e o cenário
    // do A1 (bombardear repetindo o POST) reabre.
    expect(prismaMock.cadastroPendente.create).not.toHaveBeenCalled();
    const { where, data } = prismaMock.cadastroPendente.updateMany.mock.calls[0]![0];
    expect(data.envios).toEqual({ increment: 1 });
    // core/0027: condicional ao token LIDO — dois recadastros simultâneos não se atropelam (molde do reenvio).
    // core/0032 (#194): e ao teto e ao intervalo, que o desfazer de outro pedido não devolve.
    conferirWhereCondicional(where, { comPrazo: false });
  });

  it("teto de envios do cadastro: 202 IGUAL, sem gravar nem enviar (core/0027, #188 — era 429 LIMITE_DE_ENVIOS)", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue({ ...PENDENTE, envios: MAX_ENVIOS_CONFIRMACAO });

    const res = await cadastrar();

    expect(res.status).toBe(202);
    expect(res.body).toEqual({ email: "ze@barbearia.com" });
    expect(prismaMock.cadastroPendente.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.cadastroPendente.create).not.toHaveBeenCalled();
    expect(enviados).toHaveLength(0);
  });

  it("outro cadastro cedo demais: 202 IGUAL, sem gravar nem enviar (core/0027, #188 — era 429 AGUARDE_PARA_REENVIAR)", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue({ ...PENDENTE, ultimoEnvioEm: new Date() });

    const res = await cadastrar();

    expect(res.status).toBe(202);
    expect(res.body).toEqual({ email: "ze@barbearia.com" });
    expect(prismaMock.cadastroPendente.updateMany).not.toHaveBeenCalled();
    expect(enviados).toHaveLength(0);
  });

  it("limpa cadastros pendentes vencidos antes de gravar", async () => {
    await cadastrar();

    const where = prismaMock.cadastroPendente.deleteMany.mock.calls[0]![0].where;
    expect(where.expiraEm.lt).toBeInstanceOf(Date);
  });
});

describe("POST /onboarding/confirmar — passo 2: é aqui que o tenant nasce", () => {
  async function cadastrarEObterToken(extra: Record<string, unknown> = {}) {
    await cadastrar(extra);
    const token = tokenDoUltimoEmail();
    const tokenHash = gravadoNoCreate().tokenHash;
    prismaMock.cadastroPendente.findUnique.mockResolvedValue({ ...PENDENTE, tokenHash });
    return token;
  }

  it("200 cria tenant+owner+trial numa transação e devolve a sessão em cookie httpOnly", async () => {
    const token = await cadastrarEObterToken();

    const res = await request(app).post("/onboarding/confirmar").send({ token, senha: CADASTRO.senha });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      user: { id: "u1", nome: "José da Silva", email: "ze@barbearia.com", role: "owner" },
      tenant: { id: "t1", nome: "Barbearia do Zé", slug: "barbearia-do-ze", status: "ativo" }
    });
    expect(res.body).not.toHaveProperty("token");

    const cookie = res.headers["set-cookie"]?.[0] ?? "";
    expect(cookie).toContain("aurea.token=");
    expect(cookie.toLowerCase()).toContain("httponly");

    // INVARIANTE 1 — os três nascem na MESMA transação, amarrados ao tenant recém-criado.
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.__tx.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ tenantId: "t1", role: "owner" })
    });
  });

  it("INVARIANTE 2 — nenhum plano vindo do corpo anônimo entra na assinatura", async () => {
    // O teste mais importante do arquivo. A rota é ANÔNIMA: qualquer campo de plano que ela
    // aceitasse seria plano declarado por quem ainda não provou ser ninguém. Antes da emenda
    // de 2026-08-18 existia `planoPretendido` para isso, e a garantia era "ele não alimenta
    // `planoKey`"; agora a garantia é mais forte — não há campo nenhum, e este teste trava
    // que a assinatura nasce com o plano do TRIAL e mais nada.
    const token = await cadastrarEObterToken();
    await request(app).post("/onboarding/confirmar").send({ token, senha: CADASTRO.senha });

    const dados = prismaMock.__tx.subscription.create.mock.calls[0]![0].data;
    expect(dados.planoKey).toBe(PLANO_TRIAL);
    expect(dados.planoKey).toBe("basico");
    expect(dados.status).toBe("trial");
    expect(dados.trialEndsAt).toBeInstanceOf(Date);
    // Nenhum outro campo de plano na assinatura — se alguém reintroduzir um, este teste cai.
    expect(Object.keys(dados).filter((k) => /^plano/i.test(k))).toEqual(["planoKey"]);
  });

  it("um cliente desatualizado que ainda manda planoKey no cadastro é ignorado, não recusado", async () => {
    // Painel e api sobem em deploys separados: uma aba aberta desde antes da emenda continua
    // postando o campo. Ela tem que passar — e o valor tem que morrer no zod, sem chegar ao
    // banco nem virar plano.
    const token = await cadastrarEObterToken({ planoKey: "premium" });
    await request(app).post("/onboarding/confirmar").send({ token, senha: CADASTRO.senha });

    expect(gravadoNoCreate()).not.toHaveProperty("planoPretendido");
    expect(prismaMock.__tx.subscription.create.mock.calls[0]![0].data.planoKey).toBe(PLANO_TRIAL);
  });

  it("consome o token DENTRO da transação — não há janela entre gastar e criar", async () => {
    const token = await cadastrarEObterToken();
    await request(app).post("/onboarding/confirmar").send({ token, senha: CADASTRO.senha });

    expect(prismaMock.__tx.cadastroPendente.deleteMany).toHaveBeenCalledTimes(1);
  });

  it("uso único: se outra requisição venceu a corrida, responde token inválido", async () => {
    const token = await cadastrarEObterToken();
    // A linha já não estava lá quando a deleção condicional rodou.
    prismaMock.__tx.cadastroPendente.deleteMany.mockResolvedValue({ count: 0 });

    const res = await request(app).post("/onboarding/confirmar").send({ token, senha: CADASTRO.senha });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("TOKEN_INVALIDO");
    expect(prismaMock.__tx.tenant.create).not.toHaveBeenCalled();
  });

  it("token inexistente, expirado e já usado devolvem EXATAMENTE a mesma resposta", async () => {
    const token = "a".repeat(43);

    prismaMock.cadastroPendente.findUnique.mockResolvedValue(null);
    const inexistente = await request(app).post("/onboarding/confirmar").send({ token, senha: CADASTRO.senha });

    prismaMock.cadastroPendente.findUnique.mockResolvedValue({
      ...PENDENTE,
      expiraEm: new Date(Date.now() - 1000)
    });
    const expirado = await request(app).post("/onboarding/confirmar").send({ token, senha: CADASTRO.senha });

    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);
    prismaMock.__tx.cadastroPendente.deleteMany.mockResolvedValue({ count: 0 });
    const jaUsado = await request(app).post("/onboarding/confirmar").send({ token, senha: CADASTRO.senha });

    // Distinguir os três contaria a quem sonda se um token existiu, venceu ou acabou de ser
    // gasto. Em todos os casos a ação da pessoa é a mesma: pedir outro link.
    expect(inexistente.status).toBe(expirado.status);
    expect(expirado.status).toBe(jaUsado.status);
    expect(inexistente.body).toEqual(expirado.body);
    expect(expirado.body).toEqual(jaUsado.body);
  });

  // core/0016 (critique 8): um cadastro pendente de ANTES da regra endurecer não vira
  // `Tenant.nome` com quebra de linha ou bidi — o nome vai para a tela pública e para e-mails.
  it("pendente antigo com nome agora proibido ⇒ 400 NOME_INVALIDO, sem consumir o token nem criar nada", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue({
      ...PENDENTE,
      nomeEstabelecimento: `Barbearia${String.fromCharCode(10)}do Zé`
    });

    const res = await request(app)
      .post("/onboarding/confirmar")
      .send({ token: "a".repeat(43), senha: CADASTRO.senha });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("NOME_INVALIDO");
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("e-mail registrado no intervalo: 409 e NENHUMA sessão (ajuste A2)", async () => {
    const token = await cadastrarEObterToken();
    const { Prisma } = await import("@prisma/client");
    prismaMock.__tx.user.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("dup", {
        code: "P2002",
        clientVersion: "5.0.0",
        meta: { target: ["email"] }
      })
    );

    const res = await request(app).post("/onboarding/confirmar").send({ token, senha: CADASTRO.senha });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("EMAIL_IN_USE");
    // O atalho "já tem conta, então loga essa conta" criaria um login sem senha por rota
    // anônima, fora do rate-limit de login. Nenhum cookie pode sair daqui.
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("400 quando o token nem tem forma de token (validação de borda)", async () => {
    const res = await request(app).post("/onboarding/confirmar").send({ token: "curto", senha: CADASTRO.senha });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });
});

describe("POST /onboarding/confirmar — a senha do cadastro (core/0027, #186)", () => {
  const TOKEN = "a".repeat(43);

  function confirmar(senha: string, token = TOKEN) {
    return request(app).post("/onboarding/confirmar").send({ token, senha });
  }

  beforeEach(() => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("senha errada ⇒ 400 SENHA_CADASTRO_INCORRETA, sem transação, sem sessão — e o link NÃO é gasto", async () => {
    const res = await confirmar("não é a senha");

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("SENHA_CADASTRO_INCORRETA");
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(prismaMock.__tx.cadastroPendente.deleteMany).not.toHaveBeenCalled();
  });

  it("D2 — a transação consome a linha CONDICIONADA ao hash conferido, e o User nasce com ele", async () => {
    expect((await confirmar(CADASTRO.senha)).status).toBe(200);

    expect(prismaMock.__tx.cadastroPendente.deleteMany).toHaveBeenCalledWith({
      where: { id: PENDENTE.id, tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/), senhaHash: PENDENTE.senhaHash }
    });
    expect(prismaMock.__tx.user.create.mock.calls[0]![0].data.senhaHash).toBe(PENDENTE.senhaHash);
  });

  it("D2 — a linha mudou entre a conferência e a transação (count: 0) ⇒ TOKEN_INVALIDO, sem User", async () => {
    prismaMock.__tx.cadastroPendente.deleteMany.mockResolvedValue({ count: 0 });

    const res = await confirmar(CADASTRO.senha);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("TOKEN_INVALIDO");
    expect(prismaMock.__tx.user.create).not.toHaveBeenCalled();
  });

  it(`D3 — ${MAX_FALHAS_CONFIRMACAO} senhas erradas no mesmo link: a seguinte, mesmo CERTA, é 429`, async () => {
    for (let i = 0; i < MAX_FALHAS_CONFIRMACAO; i++) {
      expect((await confirmar("errada")).status).toBe(400);
    }
    const res = await confirmar(CADASTRO.senha);

    expect(res.status).toBe(429);
    expect(res.body.code).toBe("RATE_LIMITED");
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("D3 — o teto é por LINK: um link novo (recadastro) tem teto novo", async () => {
    for (let i = 0; i < MAX_FALHAS_CONFIRMACAO; i++) await confirmar("errada");
    expect((await confirmar(CADASTRO.senha)).status).toBe(429);

    expect((await confirmar(CADASTRO.senha, "b".repeat(43))).status).toBe(200);
  });

  it("D3 — o acerto não consome o teto (4 erradas + a certa ⇒ 200, e a reserva é devolvida)", async () => {
    const hold = new HoldStoreMemoria();
    const devolver = vi.spyOn(hold, "devolver");
    container.registerInstance("HoldStore", hold);

    for (let i = 0; i < MAX_FALHAS_CONFIRMACAO - 1; i++) await confirmar("errada");
    expect((await confirmar(CADASTRO.senha)).status).toBe(200);
    expect(devolver).toHaveBeenCalledTimes(1);
    expect(devolver.mock.calls[0]![0]).toMatch(/^cadastro:confirmar:falhas:[0-9a-f]{64}$/);
  });

  it("D3 — rajada paralela: a reserva vem ANTES do bcrypt, então no máximo o teto chega ao compare", async () => {
    const compare = vi.spyOn(senhas, "conferir");

    await Promise.all(Array.from({ length: 10 }, () => confirmar("errada")));

    expect(compare.mock.calls.length).toBeLessThanOrEqual(MAX_FALHAS_CONFIRMACAO);
  });

  it("D3 — Redis fora: 503 SÓ para quem tem token válido; token inválido dá o 400 de sempre sem tocar o Redis", async () => {
    const holdFora = new HoldStoreMemoria();
    const incrementar = vi
      .spyOn(holdFora, "incrementarPorIp")
      .mockRejectedValue(new RedisIndisponivel(new Error("Connection is closed.")));
    container.registerInstance("HoldStore", holdFora);

    expect((await confirmar(CADASTRO.senha)).status).toBe(503);

    prismaMock.cadastroPendente.findUnique.mockResolvedValue(null);
    incrementar.mockClear();
    const invalido = await confirmar(CADASTRO.senha);
    expect(invalido.status).toBe(400);
    expect(invalido.body.code).toBe("TOKEN_INVALIDO");
    expect(incrementar).not.toHaveBeenCalled();
  });

  it("400 de borda sem a senha — o link sozinho não passa nem do zod", async () => {
    const res = await request(app).post("/onboarding/confirmar").send({ token: TOKEN });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(prismaMock.cadastroPendente.findUnique).not.toHaveBeenCalled();
  });
});

describe("POST /onboarding/descartar — apaga o pendente pelo link (core/0027, D8)", () => {
  const TOKEN = "a".repeat(43);

  it("token válido ⇒ 204, e a deleção exige o token E o prazo vivo", async () => {
    prismaMock.cadastroPendente.deleteMany.mockResolvedValue({ count: 1 });

    const res = await request(app).post("/onboarding/descartar").send({ token: TOKEN });

    expect(res.status).toBe(204);
    expect(res.text).toBe("");
    expect(res.headers["set-cookie"]).toBeUndefined();
    const { where } = prismaMock.cadastroPendente.deleteMany.mock.calls[0]![0];
    expect(where.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(where.tokenHash).not.toBe(TOKEN);
    // Vencido com a linha ainda presente (a limpeza é oportunista) também é "inválido" — R2-1 do guard.
    expect(where.expiraEm.gt).toBeInstanceOf(Date);
    expect(enviados).toHaveLength(0);
  });

  it("token inválido, vencido ou já usado ⇒ EXATAMENTE o 400 da confirmação", async () => {
    prismaMock.cadastroPendente.deleteMany.mockResolvedValue({ count: 0 });
    const descarte = await request(app).post("/onboarding/descartar").send({ token: TOKEN });

    prismaMock.cadastroPendente.findUnique.mockResolvedValue(null);
    const confirmacao = await request(app)
      .post("/onboarding/confirmar")
      .send({ token: TOKEN, senha: CADASTRO.senha });

    expect(descarte.status).toBe(400);
    expect(descarte.status).toBe(confirmacao.status);
    expect(descarte.body).toEqual(confirmacao.body);
  });

  it("não pede senha, não compara senha, não dá sessão", async () => {
    const compare = vi.spyOn(senhas, "conferir");
    prismaMock.cadastroPendente.deleteMany.mockResolvedValue({ count: 1 });

    await request(app).post("/onboarding/descartar").send({ token: TOKEN });

    expect(compare).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("400 de borda com token sem forma de token", async () => {
    const res = await request(app).post("/onboarding/descartar").send({ token: "curto" });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });
});

/**
 * core/0027 (#188): com cadastro pendente, o `POST /onboarding` respondia `429` — e sem pendente, `202`. Agora a resposta
 * só depende do `409`, e o trabalho roda depois dela: nada do que muda com o pendente (limites, Redis, banco) chega lá.
 */
describe("POST /onboarding — resposta idêntica com e sem cadastro pendente (core/0027, #188)", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const DESFECHOS: Array<[string, unknown]> = [
    ["sem pendente", null],
    ["pendente que acabou de receber e-mail", { ...PENDENTE, ultimoEnvioEm: new Date() }],
    ["pendente no teto de envios", { ...PENDENTE, envios: MAX_ENVIOS_CONFIRMACAO }],
    ["pendente fora dos limites", PENDENTE]
  ];

  async function respostas() {
    const saida: Array<{ status: number; body: unknown; headers: string[] }> = [];
    for (const [, pendente] of DESFECHOS) {
      prismaMock.cadastroPendente.findUnique.mockResolvedValue(pendente);
      await zerarLimitadores();
      const res = await cadastrar();
      saida.push({ status: res.status, body: res.body, headers: Object.keys(res.headers).sort() });
    }
    return saida;
  }

  function todasIguais(saida: Awaited<ReturnType<typeof respostas>>) {
    for (const r of saida) {
      expect(r.status).toBe(202);
      expect(r.body).toEqual({ email: "ze@barbearia.com" });
      expect(r.headers).toEqual(saida[0]!.headers);
    }
  }

  it("Redis no ar: os quatro desfechos respondem igual (status, corpo e cabeçalhos)", async () => {
    todasIguais(await respostas());
  });

  it("Redis fora (teto por destino lançando): os quatro igual — não reabre o #177 por outra porta", async () => {
    const holdFora = new HoldStoreMemoria();
    vi.spyOn(holdFora, "incrementarPorIp").mockRejectedValue(new RedisIndisponivel(new Error("Connection is closed.")));
    container.registerInstance("HoldStore", holdFora);

    todasIguais(await respostas());
    expect(enviados).toHaveLength(0);
  });

  it("banco falhando na escrita, ou P2002 de dois cadastros simultâneos: 202 igual, log sem o endereço", async () => {
    const { Prisma } = await import("@prisma/client");
    prismaMock.cadastroPendente.create.mockRejectedValueOnce(new Error("conexão caiu em ze@barbearia.com"));
    const bancoFora = await cadastrar();

    await zerarLimitadores();
    prismaMock.cadastroPendente.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "5.0.0", meta: { target: ["email"] } })
    );
    const corrida = await cadastrar();

    await zerarLimitadores();
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);
    prismaMock.cadastroPendente.updateMany.mockRejectedValueOnce(new Error("deadlock"));
    const sobrescritaFalhou = await cadastrar();

    for (const res of [bancoFora, corrida, sobrescritaFalhou]) {
      expect(res.status).toBe(202);
      expect(res.body).toEqual({ email: "ze@barbearia.com" });
    }
    expect(warn).toHaveBeenCalledWith("[cadastro:inicio] falha", expect.stringContaining("<destino>"));
    for (const linha of warn.mock.calls.flat().map(String)) {
      expect(linha.toLowerCase()).not.toContain("barbearia");
    }
  });

  it("nada além da leitura do User roda antes da resposta; depois, o hash vem ANTES de qualquer banco (core/0033, E11)", async () => {
    const ordem: string[] = [];
    vi.spyOn(senhas, "gerarHash").mockImplementation((async () => {
      ordem.push("hash");
      return "$2a$10$fake";
    }) as never);
    prismaMock.cadastroPendente.deleteMany.mockImplementation(async () => {
      ordem.push("banco");
      return { count: 0 };
    });
    const fim = ServerResponse.prototype.end;
    vi.spyOn(ServerResponse.prototype, "end").mockImplementation(function (this: ServerResponse, ...args: unknown[]) {
      ordem.push("resposta");
      return (fim as (...a: unknown[]) => ServerResponse).apply(this, args);
    });

    const res = await cadastrar();

    expect(res.status).toBe(202);
    expect(ordem).toEqual(["resposta", "hash", "banco"]);
    expect(prismaMock.user.findUnique).toHaveBeenCalledTimes(1);
  });

  it("envio que nunca termina não segura a resposta", async () => {
    vi.spyOn(canalFake, "enviar").mockReturnValue(new Promise<void>(() => undefined));

    const res = await request(app).post("/onboarding").timeout(2000).send(CADASTRO);

    expect(res.status).toBe(202);
  });

  it(`freio só pelas CHEGADAS (core/0033, #205): ${ADMISSOES_CADASTRO_POR_SEGUNDO} no mesmo segundo entram mesmo com o hash pendurado; o seguinte sai 202 igual e sem trabalho; no segundo seguinte, entra`, async () => {
    // O `disparar` lê `Date.now` a cada pedido: só o `Date` é falso (os timers do supertest seguem reais).
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-10-10T12:00:00.100Z"));
      // Hash pendurado: as tarefas admitidas nunca terminam — e mesmo assim nenhuma é descartada pela ocupação.
      vi.spyOn(senhas, "gerarHash").mockReturnValue(new Promise(() => undefined) as never);
      const N = ADMISSOES_CADASTRO_POR_SEGUNDO;
      for (let i = 0; i < N; i++) {
        await zerarLimitadores();
        await request(app).post("/onboarding").send(CADASTRO);
      }
      for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
      expect(tarefasCadastro.estado()).toEqual({
        emAndamento: Math.min(CONCORRENCIA_POS_RESPOSTA, N),
        naFila: Math.max(0, N - CONCORRENCIA_POS_RESPOSTA),
        descartados: 0
      });

      await zerarLimitadores();
      const res = await request(app).post("/onboarding").send(CADASTRO);
      expect(res.status).toBe(202);
      expect(res.body).toEqual({ email: "ze@barbearia.com" });
      expect(tarefasCadastro.estado().descartados).toBe(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("freio cheio"));

      vi.setSystemTime(new Date("2026-10-10T12:00:01.100Z"));
      await zerarLimitadores();
      await request(app).post("/onboarding").send(CADASTRO);
      const e = tarefasCadastro.estado();
      expect(e.descartados).toBe(1);
      expect(e.emAndamento + e.naFila).toBe(N + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("o hash roda em TODO ramo — sem pendente, nos limites e fora deles — com prioridade de fundo (core/0033, E11)", async () => {
    const gerar = vi.spyOn(senhas, "gerarHash");

    await umPorSegundo(async (proximo) => {
      // Sem pendente.
      proximo();
      await cadastrar();
      // Nos limites: pendente com o último envio agora (intervalo).
      proximo();
      await zerarLimitadores();
      prismaMock.cadastroPendente.findUnique.mockResolvedValue({ ...PENDENTE, ultimoEnvioEm: new Date() });
      await cadastrar();
      // Fora dos limites por teto de envios.
      proximo();
      await zerarLimitadores();
      prismaMock.cadastroPendente.findUnique.mockResolvedValue({ ...PENDENTE, envios: MAX_ENVIOS_CONFIRMACAO });
      await cadastrar();
    });

    expect(gerar).toHaveBeenCalledTimes(3);
    for (const chamada of gerar.mock.calls) expect(chamada).toEqual([CADASTRO.senha, "fundo"]);
    // Só o primeiro gravou; os outros dois saíram em silêncio depois do hash.
    expect(prismaMock.cadastroPendente.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.cadastroPendente.updateMany).not.toHaveBeenCalled();
  });

  it(`envio pendurado NÃO segura a vaga (core/0033, E12): com ${CONCORRENCIA_POS_RESPOSTA} envios presos, o cadastro seguinte roda`, async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      let segundo = Date.parse("2026-10-10T12:00:00.100Z");
      const enviar = vi.spyOn(canalFake, "enviar").mockReturnValue(new Promise<void>(() => undefined));
      for (let i = 0; i <= CONCORRENCIA_POS_RESPOSTA; i++) {
        // Um segundo por pedido (a admissão é por segundo) e um endereço por pedido (o teto por destino é por endereço).
        vi.setSystemTime(new Date((segundo += 1000)));
        await zerarLimitadores();
        await request(app)
          .post("/onboarding")
          .send({ ...CADASTRO, email: `ze${i}@barbearia.com` });
        for (let k = 0; k < 3; k++) await new Promise((r) => setImmediate(r));
      }
      vi.useRealTimers();
      // As tarefas contadas terminam (hash + banco); os envios seguem pendurados, fora delas.
      for (let k = 0; k < 50 && tarefasCadastro.estado().emAndamento + tarefasCadastro.estado().naFila > 0; k++) {
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(tarefasCadastro.estado()).toEqual({ emAndamento: 0, naFila: 0, descartados: 0 });
      expect(enviar).toHaveBeenCalledTimes(CONCORRENCIA_POS_RESPOSTA + 1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("POST /onboarding — o e-mail não saiu ⇒ o pendente volta ao que era (core/0027, D5)", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("linha CRIADA por este pedido e envio segurado pelo teto por destino ⇒ a linha é apagada", async () => {
    vi.spyOn(EnviarEmailService.prototype, "execute").mockResolvedValue("throttle");

    await cadastrar();

    const tokenHashNovo = gravadoNoCreate().tokenHash;
    expect(prismaMock.cadastroPendente.deleteMany).toHaveBeenLastCalledWith({
      where: { id: PENDENTE.id, tokenHash: tokenHashNovo }
    });
  });

  it("linha SOBRESCRITA e SMTP recusando ⇒ volta senha, nome, estabelecimento, token e prazo de antes — o `envios` fica (destino gasto, core/0032)", async () => {
    vi.spyOn(canalFake, "enviar").mockRejectedValue(new Error("550 <ze@barbearia.com> rejeitado"));
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);

    await cadastrar({ nome: "Outro Nome", nomeEstabelecimento: "Outro Lugar" });

    const tokenHashNovo = prismaMock.cadastroPendente.updateMany.mock.calls[0]![0].data.tokenHash;
    expect(prismaMock.cadastroPendente.updateMany).toHaveBeenLastCalledWith({
      // Pelo `id` E pelo token deste pedido (A5 do critique): um recadastro posterior não é desfeito.
      where: { id: PENDENTE.id, tokenHash: tokenHashNovo },
      data: {
        nomeEstabelecimento: PENDENTE.nomeEstabelecimento,
        nome: PENDENTE.nome,
        senhaHash: PENDENTE.senhaHash,
        tokenHash: PENDENTE.tokenHash,
        expiraEm: PENDENTE.expiraEm
      }
    });
  });

  it("o pendente sumiu (ou o token mudou) antes da escrita ⇒ nada é escrito, enviado nem desfeito", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);
    prismaMock.cadastroPendente.updateMany.mockResolvedValue({ count: 0 });

    await cadastrar();

    expect(prismaMock.cadastroPendente.updateMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.cadastroPendente.create).not.toHaveBeenCalled();
    expect(enviados).toHaveLength(0);
  });

  it("o e-mail saiu ⇒ nada é desfeito", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);

    await cadastrar();

    expect(enviados).toHaveLength(1);
    expect(prismaMock.cadastroPendente.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe("POST /onboarding/reenviar — nunca diferencia desfechos", () => {
  it("202 idêntico com pendente, sem pendente e com e-mail já cadastrado", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);
    const comPendente = await request(app)
      .post("/onboarding/reenviar")
      .send({ email: "ze@barbearia.com" });
    // core/0029: a tarefa lê o mock depois da resposta — termina antes de o mock mudar.
    await esperarEnvio();

    prismaMock.cadastroPendente.findUnique.mockResolvedValue(null);
    const semPendente = await request(app)
      .post("/onboarding/reenviar")
      .send({ email: "ninguem@lugar.com" });
    await esperarEnvio();

    prismaMock.cadastroPendente.findUnique.mockResolvedValue(null);
    prismaMock.user.findUnique.mockResolvedValue({ id: "existente" });
    const jaCadastrado = await request(app)
      .post("/onboarding/reenviar")
      .send({ email: "outro@lugar.com" });

    expect(comPendente.status).toBe(202);
    expect(semPendente.status).toBe(202);
    expect(jaCadastrado.status).toBe(202);
    expect(comPendente.body).toEqual(semPendente.body);
    expect(semPendente.body).toEqual(jaCadastrado.body);
  });

  it("reenvia com token NOVO, invalidando o anterior", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);

    await request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" });
    await esperarEnvio();

    expect(enviados).toHaveLength(1);
    const { where, data: dados } = prismaMock.cadastroPendente.updateMany.mock.calls[0]![0];
    // core/0026: a rotação é condicional ao token lido — dois reenvios simultâneos não rotacionam duas vezes.
    // core/0032 (#194): e ao prazo, ao teto e ao intervalo.
    conferirWhereCondicional(where, { comPrazo: true });
    expect(dados.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(dados.tokenHash).not.toBe(PENDENTE.tokenHash);
    expect(dados.envios).toEqual({ increment: 1 });
    // O e-mail saiu: nada é desfeito.
    expect(prismaMock.cadastroPendente.updateMany).toHaveBeenCalledTimes(1);
  });

  it("silêncio (sem enviar) quando estoura o teto ou pede cedo demais", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue({
      ...PENDENTE,
      envios: MAX_ENVIOS_CONFIRMACAO
    });
    const noTeto = await request(app)
      .post("/onboarding/reenviar")
      .send({ email: "ze@barbearia.com" });

    prismaMock.cadastroPendente.findUnique.mockResolvedValue({
      ...PENDENTE,
      ultimoEnvioEm: new Date()
    });
    const cedoDemais = await request(app)
      .post("/onboarding/reenviar")
      .send({ email: "ze@barbearia.com" });

    // 429 aqui seria a diferença que a rota existe para não ter.
    await esperarEnvio();
    expect(noTeto.status).toBe(202);
    expect(cedoDemais.status).toBe(202);
    expect(enviados).toHaveLength(0);
  });

  it("400 no honeypot", async () => {
    const res = await request(app)
      .post("/onboarding/reenviar")
      .send({ email: "ze@barbearia.com", website: "bot" });

    expect(res.status).toBe(400);
  });
});

/**
 * core/0026 (#177): com o envio aguardado, o Redis fora (teto por destino do `EnviarEmailService`) dava `503` só para quem
 * tinha cadastro pendente — contra `202` sem —, e uma falha do SMTP dava `500` só ali. Agora o envio sai depois da
 * resposta, e a resposta é a mesma em todo desfecho.
 */
describe("POST /onboarding/reenviar — sem oráculo quando o envio falha (core/0026)", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Nenhum argumento de nenhum `console.warn` cita o endereço, em caixa nenhuma. */
  function logSemEndereco() {
    const tudo = warn.mock.calls.flat().map((a) => (typeof a === "string" ? a : JSON.stringify(a) ?? String(a)));
    for (const linha of tudo) expect(linha.toLowerCase()).not.toContain("barbearia");
  }

  /**
   * O desfazer pegou a linha pelo token novo e devolveu token e prazo. O `envios` volta só com o destino NÃO gasto
   * (`"throttle"`, `RedisIndisponivel`); gasto, fica somado (core/0032, #208).
   */
  function desfezPara(tokenHashNovo: string, { destinoGasto }: { destinoGasto: boolean }) {
    expect(prismaMock.cadastroPendente.updateMany).toHaveBeenLastCalledWith({
      where: { id: PENDENTE.id, tokenHash: tokenHashNovo },
      data: {
        tokenHash: PENDENTE.tokenHash,
        expiraEm: PENDENTE.expiraEm,
        ...(destinoGasto ? {} : { envios: { decrement: 1 } })
      }
    });
  }

  const tokenHashDaRotacao = () => prismaMock.cadastroPendente.updateMany.mock.calls[0]![0].data.tokenHash as string;

  it("Redis fora: 202 idêntico com pendente elegível e sem pendente, e o pendente volta ao que era", async () => {
    const holdFora = new HoldStoreMemoria();
    vi.spyOn(holdFora, "incrementarPorIp").mockRejectedValue(
      new RedisIndisponivel(
        Object.assign(new Error("Connection is closed."), {
          command: { name: "eval", args: ["...", 1, "email:core:destino:ze@barbearia.com"] }
        })
      )
    );
    container.registerInstance("HoldStore", holdFora);

    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);
    const comPendente = await request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" });
    await esperarEnvio();
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(null);
    const semPendente = await request(app).post("/onboarding/reenviar").send({ email: "ninguem@lugar.com" });

    expect(comPendente.status).toBe(202);
    expect(semPendente.status).toBe(202);
    expect(comPendente.body).toEqual({});
    expect(comPendente.body).toEqual(semPendente.body);
    expect(Object.keys(comPendente.headers).sort()).toEqual(Object.keys(semPendente.headers).sort());

    await esperarEnvio();
    expect(enviados).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith("[cadastro:reenvio] falha no envio", expect.stringContaining("RedisIndisponivel"));
    logSemEndereco();
    desfezPara(tokenHashDaRotacao(), { destinoGasto: false });
  });

  it("SMTP recusando com o endereço na mensagem: 202 {}, log sem o endereço, e o pendente volta ao que era", async () => {
    vi.spyOn(canalFake, "enviar").mockRejectedValue(new Error("550 5.1.1 <ZE@BARBEARIA.COM>: Recipient address rejected"));
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);

    const res = await request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({});

    await esperarEnvio();
    expect(warn).toHaveBeenCalledWith("[cadastro:reenvio] falha no envio", expect.stringContaining("<destino>"));
    logSemEndereco();
    // core/0032 (#208): o canal foi chamado — destino gasto, o `envios` fica somado.
    desfezPara(tokenHashDaRotacao(), { destinoGasto: true });
  });

  it("teto por destino segurando o envio (`throttle`): o pendente volta ao que era", async () => {
    vi.spyOn(EnviarEmailService.prototype, "execute").mockResolvedValue("throttle");
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);

    expect((await request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" })).status).toBe(202);
    await esperarEnvio();

    expect(enviados).toHaveLength(0);
    desfezPara(tokenHashDaRotacao(), { destinoGasto: false });
  });

  /**
   * Até a core/0029 este caso afirmava "com a rotação já gravada" quando a resposta chegava — e era exatamente o
   * oráculo do #199: a rotação aguardada só existia com pendente elegível. Agora a resposta sai antes dela.
   */
  it("envio que nunca termina: a resposta sai antes da rotação, e a rotação acontece depois", async () => {
    vi.spyOn(canalFake, "enviar").mockReturnValue(new Promise<void>(() => undefined));
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);

    const res = await request(app).post("/onboarding/reenviar").timeout(2000).send({ email: "ze@barbearia.com" });

    expect(res.status).toBe(202);
    // NÃO `esperarEnvio`: a cadeia do envio fica pendurada para sempre (C6 da crítica).
    await vi.waitFor(() => expect(prismaMock.cadastroPendente.updateMany).toHaveBeenCalledTimes(1));
    // E o envio pendurado não segura a vaga do freio: a tarefa já terminou.
    expect(tarefasReenvio.estado().emAndamento).toBe(0);
  });

  it("a resposta sai ANTES de qualquer consulta: leitura, rotação e envio só depois do 202 (core/0029, #199)", async () => {
    const ordem: string[] = [];
    vi.spyOn(EnviarEmailService.prototype, "execute").mockImplementation(async () => {
      ordem.push("envio");
      return "enviada";
    });
    prismaMock.cadastroPendente.findUnique.mockImplementation(async () => {
      ordem.push("leitura");
      return PENDENTE;
    });
    prismaMock.cadastroPendente.updateMany.mockImplementation(async () => {
      ordem.push("rotação");
      return { count: 1 };
    });

    // Medido no SERVIDOR: o `end` da resposta contra o início do envio. Com o envio numa microtarefa (sem o
    // `setImmediate`), a parte síncrona dele rodaria antes da continuação do `await` no controller.
    const fim = ServerResponse.prototype.end;
    vi.spyOn(ServerResponse.prototype, "end").mockImplementation(function (this: ServerResponse, ...args: unknown[]) {
      ordem.push("resposta");
      return (fim as (...a: unknown[]) => ServerResponse).apply(this, args);
    });

    const res = await request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" });
    await esperarEnvio();

    expect(res.status).toBe(202);
    expect(ordem).toEqual(["resposta", "leitura", "rotação", "envio"]);
  });

  it("sem pendente: a resposta sai antes da leitura, e nada mais acontece", async () => {
    const ordem: string[] = [];
    prismaMock.cadastroPendente.findUnique.mockImplementation(async () => {
      ordem.push("leitura");
      return null;
    });
    const fim = ServerResponse.prototype.end;
    vi.spyOn(ServerResponse.prototype, "end").mockImplementation(function (this: ServerResponse, ...args: unknown[]) {
      ordem.push("resposta");
      return (fim as (...a: unknown[]) => ServerResponse).apply(this, args);
    });

    const res = await request(app).post("/onboarding/reenviar").send({ email: "ninguem@lugar.com" });
    await esperarEnvio();

    expect(res.status).toBe(202);
    expect(ordem).toEqual(["resposta", "leitura"]);
    expect(prismaMock.cadastroPendente.updateMany).not.toHaveBeenCalled();
  });

  it("resposta idêntica (status, corpo, cabeçalhos) com pendente elegível, sem pendente, no intervalo, no teto e com o banco falhando", async () => {
    const cenarios: Array<() => void> = [
      () => prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE),
      () => prismaMock.cadastroPendente.findUnique.mockResolvedValue(null),
      () => prismaMock.cadastroPendente.findUnique.mockResolvedValue({ ...PENDENTE, ultimoEnvioEm: new Date() }),
      () => prismaMock.cadastroPendente.findUnique.mockResolvedValue({ ...PENDENTE, envios: MAX_ENVIOS_CONFIRMACAO }),
      () => {
        prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);
        prismaMock.cadastroPendente.updateMany.mockRejectedValue(new Error("deadlock"));
      },
      () => prismaMock.cadastroPendente.findUnique.mockRejectedValue(new Error("banco fora"))
    ];
    const formas: unknown[] = [];
    for (const preparar of cenarios) {
      vi.clearAllMocks();
      prismaMock.cadastroPendente.updateMany.mockResolvedValue({ count: 1 });
      await zerarLimitadores();
      preparar();
      const res = await request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" });
      formas.push({ status: res.status, corpo: res.body, cabecalhos: Object.keys(res.headers).sort() });
      await esperarEnvio();
    }
    for (const f of formas) expect(f).toEqual(formas[0]);
    expect(formas[0]).toEqual(expect.objectContaining({ status: 202, corpo: {} }));
    logSemEndereco();
  });

  it("banco falhando na leitura: 202 {}, log sem o endereço", async () => {
    prismaMock.cadastroPendente.findUnique.mockRejectedValue(new Error("conexão perdida para ze@barbearia.com"));

    const res = await request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" });
    await esperarEnvio();

    expect(res.status).toBe(202);
    expect(res.body).toEqual({});
    expect(warn).toHaveBeenCalledWith("[cadastro:reenvio] falha", "Error: conexão perdida para <destino>");
    logSemEndereco();
  });

  it("dois reenvios simultâneos para o mesmo pendente: um rotaciona, o outro casa 0 linha — um envio só (E5)", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);
    prismaMock.cadastroPendente.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

    const [a, b] = await Promise.all([
      request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" }),
      request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" })
    ]);
    await esperarEnvio();

    expect(a.status).toBe(202);
    expect(b.status).toBe(202);
    expect(enviados).toHaveLength(1);
    // Os `where` são a prova real (o banco aplica a condição): os dois condicionados ao token LIDO.
    for (const [arg] of prismaMock.cadastroPendente.updateMany.mock.calls) {
      conferirWhereCondicional(arg.where, { comPrazo: true });
    }
  });

  it(`freio: com ${CONCORRENCIA_POS_RESPOSTA} tarefas presas, o reenvio seguinte responde 202 igual e espera sem ler nada`, async () => {
    const presas: Array<() => void> = [];
    prismaMock.cadastroPendente.findUnique.mockImplementation(
      () => new Promise((r) => presas.push(() => r(null)))
    );
    for (let i = 0; i < CONCORRENCIA_POS_RESPOSTA; i++) {
      await zerarLimitadores();
      await request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" });
    }
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    expect(presas).toHaveLength(CONCORRENCIA_POS_RESPOSTA);

    await zerarLimitadores();
    const res = await request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" });
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));

    expect(res.status).toBe(202);
    expect(res.body).toEqual({});
    expect(prismaMock.cadastroPendente.findUnique).toHaveBeenCalledTimes(CONCORRENCIA_POS_RESPOSTA);
    expect(tarefasReenvio.estado()).toEqual(expect.objectContaining({ naFila: 1, descartados: 0 }));

    presas[0]!();
    await vi.waitFor(() =>
      expect(prismaMock.cadastroPendente.findUnique).toHaveBeenCalledTimes(CONCORRENCIA_POS_RESPOSTA + 1)
    );
    presas.forEach((soltar) => soltar());
    await esperarEnvio();
  });

  it("rotação concorrente (o token já mudou ou o pendente sumiu): 202, nenhum envio, nada a desfazer", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);
    prismaMock.cadastroPendente.updateMany.mockResolvedValue({ count: 0 });

    expect((await request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" })).status).toBe(202);
    await esperarEnvio();

    expect(enviados).toHaveLength(0);
    expect(prismaMock.cadastroPendente.updateMany).toHaveBeenCalledTimes(1);
  });

  it("falha do banco na rotação: 202 igual, log sem o endereço", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);
    prismaMock.cadastroPendente.updateMany.mockRejectedValue(new Error("deadlock em ze@barbearia.com"));

    const res = await request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" });
    await esperarEnvio();

    expect(res.status).toBe(202);
    expect(res.body).toEqual({});
    expect(warn).toHaveBeenCalledWith("[cadastro:reenvio] falha ao rotacionar", "Error: deadlock em <destino>");
    logSemEndereco();
  });
});

describe("a superfície do cadastro é só de ESCRITA (emenda de 2026-08-18)", () => {
  it("GET /onboarding/planos não existe mais", async () => {
    // A rota servia a vitrine para o seletor de plano do formulário e saiu com o item 4.
    // O que este teste protege não é a ausência do endpoint em si — é a propriedade: nenhuma
    // LEITURA anônima no cadastro. Uma rota de leitura aqui devolve dado nosso para quem não
    // se identificou, e vale ter que justificar de novo antes de reintroduzir.
    const res = await request(app).get("/onboarding/planos");

    expect(res.status).toBe(404);
  });

  it("nenhuma rota do cadastro toca o catálogo de planos", async () => {
    await cadastrar();
    await request(app).post("/onboarding/reenviar").send({ email: CADASTRO.email });

    expect(prismaMock.planoCatalog.findMany).not.toHaveBeenCalled();
    expect(prismaMock.planoCatalog.findUnique).not.toHaveBeenCalled();
  });
});
describe("INVARIANTE 3 — teto por IP nas rotas anônimas", () => {
  it("429 quando estoura o teto de cadastros por IP", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) {
      statuses.push((await request(app).post("/onboarding").send(CADASTRO)).status);
    }
    expect(statuses).toContain(429);
  });

  it("429 quando estoura o teto de reenvios por IP", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(null);
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) {
      statuses.push(
        (await request(app).post("/onboarding/reenviar").send({ email: "a@b.com" })).status
      );
    }
    expect(statuses).toContain(429);
  });
});

/**
 * Pendente simulado COM ESTADO para as provas de concorrência e de teto (core/0032): o `updateMany` aplica o `where`
 * como o banco aplicaria — inclusive `lt`/`lte`/`gt` de número e de data — e o `data` com `increment`/`decrement`.
 * Recusa `undefined` no `where` (o Prisma real ignoraria a condição) e operador desconhecido.
 */
function pendenteSimulado(inicial: Record<string, unknown>) {
  const linha: Record<string, unknown> = { ...inicial };
  const n = (v: unknown) => (v instanceof Date ? v.getTime() : (v as number));
  const casa = (where: Record<string, unknown>) =>
    Object.entries(where).every(([campo, esperado]) => {
      if (esperado === undefined) throw new Error(`simulado: \`${campo}: undefined\` no where`);
      const valor = linha[campo];
      if (esperado !== null && typeof esperado === "object" && !(esperado instanceof Date)) {
        return Object.entries(esperado as Record<string, unknown>).every(([op, limite]) => {
          if (op === "lt") return n(valor) < n(limite);
          if (op === "lte") return n(valor) <= n(limite);
          if (op === "gt") return n(valor) > n(limite);
          throw new Error(`simulado: operador ${op}`);
        });
      }
      return esperado instanceof Date ? n(valor) === esperado.getTime() : valor === esperado;
    });
  prismaMock.cadastroPendente.updateMany.mockImplementation(
    async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      if (!casa(where)) return { count: 0 };
      for (const [campo, v] of Object.entries(data)) {
        if (v !== null && typeof v === "object" && !(v instanceof Date)) {
          const op = v as { increment?: number; decrement?: number };
          if (op.increment !== undefined) linha[campo] = (linha[campo] as number) + op.increment;
          if (op.decrement !== undefined) linha[campo] = (linha[campo] as number) - op.decrement;
        } else linha[campo] = v;
      }
      return { count: 1 };
    }
  );
  prismaMock.cadastroPendente.findUnique.mockImplementation(async () => ({ ...linha }));
  return linha;
}

/**
 * Prende a SEGUNDA leitura do pendente até `soltar()`, com o retrato tirado na hora da leitura: é o pedido B que leu
 * antes da escrita de A e só escreve depois do desfazer de A (o ABA do #194).
 */
function segundaLeituraPresa(linha: Record<string, unknown>) {
  let soltar!: () => void;
  const solta = new Promise<void>((r) => (soltar = r));
  let leituras = 0;
  // As duas leituras veem o estado de ANTES de qualquer escrita (leram no mesmo instante); a segunda só volta depois.
  const retrato = { ...linha };
  prismaMock.cadastroPendente.findUnique.mockImplementation(async () => {
    if (++leituras === 2) await solta;
    return { ...retrato };
  });
  return { soltar: () => soltar() };
}

/** `ReplyError` do Redis que NÃO é indisponibilidade (`OOM`): sobe cru do `HoldStore`, sem `INCR` aplicado. */
function holdComOom() {
  const hold = new HoldStoreMemoria();
  vi.spyOn(hold, "incrementarPorIp").mockRejectedValue(
    Object.assign(new Error("OOM command not allowed when used memory > 'maxmemory'."), { name: "ReplyError" })
  );
  container.registerInstance("HoldStore", hold);
}

/** O `deleteMany` do desfazer (pelo `id` e pelo token) — o mesmo mock serve à limpeza dos vencidos (`expiraEm`). */
const desfazeresPorDelete = () =>
  prismaMock.cadastroPendente.deleteMany.mock.calls.filter(([arg]) => "tokenHash" in (arg as { where: object }).where);

describe("POST /onboarding/reenviar — desfazer gasto/não gasto e limites na escrita (core/0032, #208, #194)", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const reenviar = async () => {
    const res = await request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" });
    await esperarEnvio();
    return res;
  };
  const tokenHashDaRotacao = () => prismaMock.cadastroPendente.updateMany.mock.calls[0]![0].data.tokenHash as string;
  const ultimaEscrita = () => prismaMock.cadastroPendente.updateMany.mock.calls.at(-1)![0];

  it("E3b/R5 — `ReplyError` (OOM) no teto por destino conta como GASTO: token e prazo voltam, o `envios` não", async () => {
    holdComOom();
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);

    expect((await reenviar()).status).toBe(202);

    expect(enviados).toHaveLength(0);
    expect(ultimaEscrita()).toEqual({
      where: { id: PENDENTE.id, tokenHash: tokenHashDaRotacao() },
      data: { tokenHash: PENDENTE.tokenHash, expiraEm: PENDENTE.expiraEm }
    });
  });

  it("E3b — erro desconhecido no canal conta como gasto", async () => {
    vi.spyOn(canalFake, "enviar").mockRejectedValue(new TypeError("algo inesperado"));
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);

    await reenviar();

    expect(prismaMock.cadastroPendente.updateMany).toHaveBeenCalledTimes(2);
    expect(ultimaEscrita().data).not.toHaveProperty("envios");
  });

  it("E10 — `count: 0` na rotação (limites no `where`) ⇒ nenhum envio, nenhum desfazer", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);
    prismaMock.cadastroPendente.updateMany.mockResolvedValue({ count: 0 });

    await reenviar();

    expect(enviados).toHaveLength(0);
    expect(prismaMock.cadastroPendente.updateMany).toHaveBeenCalledTimes(1);
  });

  it(`E4 — SMTP que entrega e lança, reenvios espaçados: o canal é chamado no máximo ${MAX_ENVIOS_CONFIRMACAO - 1} vezes`, async () => {
    // Até a 0032 o desfazer devolvia o `envios` em toda falha: o teto do pendente nunca subia e só o teto por destino
    // (5/h) parava o laço — 5 chamadas ao canal por hora, a cada hora. Agora o teto do pendente conta.
    let chamadas = 0;
    vi.spyOn(canalFake, "enviar").mockImplementation(async () => {
      chamadas++;
      throw new Error("timeout depois do DATA");
    });
    const linha = pendenteSimulado(PENDENTE);

    for (let i = 0; i < MAX_ENVIOS_CONFIRMACAO + 3; i++) {
      linha.ultimoEnvioEm = new Date(Date.now() - (SEGUNDOS_ENTRE_ENVIOS + 1) * 1000);
      await zerarLimitadores();
      expect((await reenviar()).status).toBe(202);
    }

    expect(chamadas).toBe(MAX_ENVIOS_CONFIRMACAO - 1);
    expect(linha.envios).toBe(MAX_ENVIOS_CONFIRMACAO);
    // O link que estava na caixa continua valendo.
    expect(linha.tokenHash).toBe(PENDENTE.tokenHash);
  });

  it("E12 — ABA: A rotaciona e desfaz (throttle); B, que leu antes, acha o token antigo de volta e NÃO passa", async () => {
    const execute = vi.spyOn(EnviarEmailService.prototype, "execute").mockResolvedValue("throttle");
    const linha = pendenteSimulado(PENDENTE);
    const { soltar } = segundaLeituraPresa(linha);

    const pedidos = Promise.all([
      request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" }),
      request(app).post("/onboarding/reenviar").send({ email: "ze@barbearia.com" })
    ]);
    // Espera a rotação e o desfazer de A (duas escritas), e só então solta a leitura velha de B.
    await vi.waitFor(() => expect(prismaMock.cadastroPendente.updateMany).toHaveBeenCalledTimes(2), { timeout: 5_000 });
    expect(linha.tokenHash).toBe(PENDENTE.tokenHash); // o token antigo voltou: B acharia o mesmo `tokenHash`
    soltar();
    const [a, b] = await pedidos;
    await esperarEnvio();

    expect([a.status, b.status]).toEqual([202, 202]);
    expect(prismaMock.cadastroPendente.updateMany).toHaveBeenCalledTimes(3);
    await expect(prismaMock.cadastroPendente.updateMany.mock.results[2]!.value).resolves.toEqual({ count: 0 });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(linha.envios).toBe(PENDENTE.envios);
  });

  it("E16 — resposta idêntica (status, corpo, cabeçalhos) com destino gasto, não gasto e `count: 0`", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);
    const respostas = [];

    vi.spyOn(canalFake, "enviar").mockRejectedValueOnce(new Error("550 recusado"));
    respostas.push(await reenviar());
    await zerarLimitadores();
    vi.spyOn(EnviarEmailService.prototype, "execute").mockResolvedValueOnce("throttle");
    respostas.push(await reenviar());
    await zerarLimitadores();
    prismaMock.cadastroPendente.updateMany.mockResolvedValueOnce({ count: 0 });
    respostas.push(await reenviar());

    for (const res of respostas) {
      expect(res.status).toBe(202);
      expect(res.body).toEqual({});
      expect(Object.keys(res.headers).sort()).toEqual(Object.keys(respostas[0]!.headers).sort());
    }
    for (const linha of warn.mock.calls.flat().map(String)) expect(linha.toLowerCase()).not.toContain("barbearia");
  });
});

describe("POST /onboarding — desfazer gasto/não gasto e limites na escrita (core/0032, #194, #208)", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const tokenHashDaSobrescrita = () =>
    prismaMock.cadastroPendente.updateMany.mock.calls[0]![0].data.tokenHash as string;
  const restaurado = {
    nomeEstabelecimento: PENDENTE.nomeEstabelecimento,
    nome: PENDENTE.nome,
    senhaHash: PENDENTE.senhaHash,
    tokenHash: PENDENTE.tokenHash,
    expiraEm: PENDENTE.expiraEm
  };

  it("E5 — sobrescrita + throttle (não gasto) ⇒ volta tudo, inclusive o `envios`", async () => {
    vi.spyOn(EnviarEmailService.prototype, "execute").mockResolvedValue("throttle");
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);

    await cadastrar();

    expect(prismaMock.cadastroPendente.updateMany).toHaveBeenLastCalledWith({
      where: { id: PENDENTE.id, tokenHash: tokenHashDaSobrescrita() },
      data: { ...restaurado, envios: { decrement: 1 } }
    });
  });

  it("E5 — sobrescrita + Redis fora (não gasto) ⇒ volta o `envios`", async () => {
    const hold = new HoldStoreMemoria();
    vi.spyOn(hold, "incrementarPorIp").mockRejectedValue(new RedisIndisponivel(new Error("Connection is closed.")));
    container.registerInstance("HoldStore", hold);
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);

    await cadastrar();

    expect(prismaMock.cadastroPendente.updateMany).toHaveBeenCalledTimes(2);
    expect(prismaMock.cadastroPendente.updateMany.mock.calls.at(-1)![0].data).toEqual({
      ...restaurado,
      envios: { decrement: 1 }
    });
  });

  it("R5 — sobrescrita + `ReplyError` (OOM) ⇒ gasto: senha e token voltam juntos, o `envios` não", async () => {
    holdComOom();
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);

    await cadastrar();

    expect(prismaMock.cadastroPendente.updateMany).toHaveBeenCalledTimes(2);
    expect(prismaMock.cadastroPendente.updateMany.mock.calls.at(-1)![0].data).toEqual(restaurado);
  });

  it.each([
    ["SMTP recusando (gasto)", () => void vi.spyOn(canalFake, "enviar").mockRejectedValue(new Error("550 recusado"))],
    ["throttle (não gasto)", () => void vi.spyOn(EnviarEmailService.prototype, "execute").mockResolvedValue("throttle")],
    ["OOM (gasto)", holdComOom]
  ])("E7/E8 — linha CRIADA e %s ⇒ apagada SEMPRE, pelo id e pelo token novo (C1 do guard)", async (_, preparar) => {
    preparar();

    await cadastrar();

    expect(desfazeresPorDelete()).toEqual([[{ where: { id: PENDENTE.id, tokenHash: gravadoNoCreate().tokenHash } }]]);
  });

  it("E8b — a criação grava `ultimoEnvioEm` do relógio da api (o mesmo que o `where` da sobrescrita compara)", async () => {
    const antes = Date.now();

    await cadastrar();

    const { ultimoEnvioEm, envios } = gravadoNoCreate();
    expect(ultimoEnvioEm).toBeInstanceOf(Date);
    expect((ultimoEnvioEm as Date).getTime()).toBeGreaterThanOrEqual(antes);
    expect((ultimoEnvioEm as Date).getTime()).toBeLessThanOrEqual(Date.now());
    expect(envios).toBeUndefined(); // o `@default(1)` do banco
  });

  it("E9 — `where` da sobrescrita com teto e intervalo; `count: 0` ⇒ sem envio, sem desfazer", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);
    prismaMock.cadastroPendente.updateMany.mockResolvedValue({ count: 0 });

    await cadastrar();

    conferirWhereCondicional(prismaMock.cadastroPendente.updateMany.mock.calls[0]![0].where, { comPrazo: false });
    expect(prismaMock.cadastroPendente.updateMany).toHaveBeenCalledTimes(1);
    expect(desfazeresPorDelete()).toHaveLength(0);
    expect(enviados).toHaveLength(0);
  });

  it("E11 — `P2002` no `email` sai em silêncio; `P2002` no `tokenHash` vai ao log `falha`", async () => {
    // Sem a classe do Prisma de propósito: o serviço reconhece pelo código e pelo alvo, sem `instanceof`.
    const p2002 = (alvo: string) => Object.assign(new Error("dup"), { code: "P2002", meta: { target: [alvo] } });

    prismaMock.cadastroPendente.create.mockRejectedValueOnce(p2002("email"));
    expect((await cadastrar()).status).toBe(202);
    expect(warn).not.toHaveBeenCalledWith("[cadastro:inicio] falha", expect.anything());

    await zerarLimitadores();
    prismaMock.cadastroPendente.create.mockRejectedValueOnce(p2002("tokenHash"));
    expect((await cadastrar()).status).toBe(202);
    expect(warn).toHaveBeenCalledWith("[cadastro:inicio] falha", expect.stringContaining("dup"));
    expect(enviados).toHaveLength(0);
  });

  it("E12 — ABA: A sobrescreve e desfaz (throttle); B, que leu antes, acha o token antigo de volta e NÃO passa", async () => {
    const execute = vi.spyOn(EnviarEmailService.prototype, "execute").mockResolvedValue("throttle");
    const linha = pendenteSimulado(PENDENTE);
    const { soltar } = segundaLeituraPresa(linha);

    const pedidos = Promise.all([
      request(app).post("/onboarding").send(CADASTRO),
      request(app).post("/onboarding").send(CADASTRO)
    ]);
    await vi.waitFor(() => expect(prismaMock.cadastroPendente.updateMany).toHaveBeenCalledTimes(2), { timeout: 5_000 });
    expect(linha.tokenHash).toBe(PENDENTE.tokenHash);
    soltar();
    const [a, b] = await pedidos;
    await esperarEnvio();

    expect([a.status, b.status]).toEqual([202, 202]);
    expect(prismaMock.cadastroPendente.updateMany).toHaveBeenCalledTimes(3);
    await expect(prismaMock.cadastroPendente.updateMany.mock.results[2]!.value).resolves.toEqual({ count: 0 });
    expect(execute).toHaveBeenCalledTimes(1);
    // A senha de B não ficou: a linha é a de antes.
    expect(linha.senhaHash).toBe(PENDENTE.senhaHash);
    expect(linha.envios).toBe(PENDENTE.envios);
  });

  it("E16 — resposta idêntica com destino gasto, não gasto e `count: 0`", async () => {
    prismaMock.cadastroPendente.findUnique.mockResolvedValue(PENDENTE);
    const respostas: Array<Awaited<ReturnType<typeof cadastrar>>> = [];

    // Um segundo por cadastro (core/0033): um descartado pela admissão deixaria o `…Once` para o caso seguinte.
    await umPorSegundo(async (proximo) => {
      proximo();
      vi.spyOn(canalFake, "enviar").mockRejectedValueOnce(new Error("550 recusado"));
      respostas.push(await cadastrar());
      proximo();
      await zerarLimitadores();
      vi.spyOn(EnviarEmailService.prototype, "execute").mockResolvedValueOnce("throttle");
      respostas.push(await cadastrar());
      proximo();
      await zerarLimitadores();
      prismaMock.cadastroPendente.updateMany.mockResolvedValueOnce({ count: 0 });
      respostas.push(await cadastrar());
    });

    for (const res of respostas) {
      expect(res.status).toBe(202);
      expect(res.body).toEqual({ email: "ze@barbearia.com" });
      expect(Object.keys(res.headers).sort()).toEqual(Object.keys(respostas[0]!.headers).sort());
    }
    for (const linha of warn.mock.calls.flat().map(String)) expect(linha.toLowerCase()).not.toContain("barbearia");
  });
});
