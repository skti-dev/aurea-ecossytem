import { hashKey, type QueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { UserPublic } from "@aurea/contracts";
import { codigoErro, statusErro } from "./erros";
import { motivoDo401, type MotivoSaida } from "./sessao401";

/**
 * A troca de sessão do painel (core/0014) — o ÚNICO lugar que escreve a sessão no cache.
 *
 * ## O defeito que este arquivo existe para matar
 *
 * O cache do TanStack Query não sabe de quem é o dado: nenhuma `queryKey` leva o tenant, e as
 * queries desmontadas ficam 5 minutos no cache. Sem limpeza, o lojista B que entra logo depois
 * de A **vê o catálogo, a agenda e a cor de A** até o refetch voltar — invariante 1 do lado da UI.
 *
 * ## As cinco defesas, e por que são cinco
 *
 * 1. **Limpar na fronteira** (`limparDadosDaSessao`): tudo menos a própria sessão. Não é lista de
 *    chaves "de tenant" — a próxima chave criada nasce coberta (D1/D2).
 * 2. **Época** (`epocaAtual`): o `api.ts` carimba cada requisição e descarta a resposta que volta
 *    numa época diferente. Limpar o cache NÃO basta para mutações: `MutationCache.clear()` só
 *    esquece a mutação, e o `onSuccess` do hook roda mesmo assim (`mutation.js:115-128`) — o upload
 *    de logo de A gravaria a personalização de A no cache de B (D5, NO-GO da 1ª rodada).
 * 3. **Revalidação do `me`** (`buscarSessao`): se o servidor devolver outro usuário, é troca de
 *    sessão — e passa por aqui por construção, não por disciplina (D8).
 * 4. **Outras abas** (core/0017): o cookie é do NAVEGADOR, e as três defesas acima são da ABA. Sem
 *    aviso, a aba 1 de A continuava com a tela de A enquanto toda busca nova voltava com os dados
 *    de B, que entrou na aba 2 — e as mutações da aba 1 gravavam no tenant de B. Toda troca local
 *    (`aplicarSessao`) é transmitida num `BroadcastChannel`; a aba que recebe troca também, sem
 *    retransmitir. No foco, o `me` é revalidado (`refetchOnWindowFocus: "always"`) como rede de
 *    segurança para o aviso perdido (aba congelada, navegador sem o canal).
 * 5. **O servidor confere a sessão** (core/0018): as quatro acima são do CLIENTE, e o cookie muda
 *    por baixo delas sem avisar. Toda requisição declara no header `x-aurea-sessao` o usuário da
 *    árvore MONTADA na tela (`registrarSessaoNaTela`, gravado no commit), e a api recusa com `409
 *    SESSAO_DIVERGENTE` quando ele não é o dono do cookie. O `409` revalida o `me`
 *    (`sessaoDivergente`), e a troca segue pela porta de sempre (`buscarSessao`).
 *
 * Toda subida de época passa por `subirEpoca`, que avisa os ouvintes (`ouvirTrocaDeSessao`): é
 * assim que o `AuthProvider` remonta a árvore em QUALQUER troca, não só nas que ele mesmo fez.
 *
 * ⚠️ **Premissa da época:** os `onSuccess` do painel são síncronos até o `setQueryData`. A resposta
 * que passou pelo interceptor roda o `onSuccess` nos microtasks seguintes, e a troca de sessão
 * só acontece em outro task — então não há intercalação. Um `onSuccess` que faça `await` ANTES de
 * gravar no cache atravessaria uma troca. Não escreva um.
 *
 * ⚠️ **O que nenhuma defesa do cliente fecha** (core/0017, R4–R6): entre o cookie mudar numa aba e
 * o aviso chegar na outra passam milissegundos, e uma mutação disparada nesse intervalo sai com o
 * cookie novo. Quem fecha é o servidor (a quinta defesa, core/0018).
 */

/** Chave de cache da sessão atual. Só este arquivo a escreve (travado por `sessao.gate.spec.ts`). */
export const AUTH_ME = ["auth", "me"] as const;

const HASH_AUTH_ME = hashKey(AUTH_ME);

/** Texto neutro: não diz nada da sessão anterior, só a verdade sobre o que aconteceu (D6). */
export const MENSAGEM_OUTRA_SESSAO = "A sessão foi trocada. A ação anterior não foi exibida.";

/**
 * Rejeição de uma resposta que saiu numa sessão e voltou em outra (D5).
 *
 * ⚠️ **Não carrega NADA do erro original** — sem `response`, sem `cause`. `mensagemErro`,
 * `statusErro` e `codigoErro` leem `response`: levá-la junto devolveria à sessão de B a mensagem,
 * o status e o `code` do servidor de A.
 */
export class RespostaDeOutraSessao extends Error {
  constructor() {
    super(MENSAGEM_OUTRA_SESSAO);
    this.name = "RespostaDeOutraSessao";
  }
}

export function ehRespostaDeOutraSessao(e: unknown): e is RespostaDeOutraSessao {
  return e instanceof RespostaDeOutraSessao;
}

/**
 * Época da sessão. Variável de módulo porque o painel tem um `QueryClient` e um `api` só; sobe a
 * cada troca, e nunca desce.
 */
let epoca = 0;

export function epocaAtual(): number {
  return epoca;
}

/** Uso EXCLUSIVO de teste (o gate proíbe fora de `*.spec.ts`). */
export function _reiniciarEpocaParaTeste(): void {
  epoca = 0;
}

/** Quem precisa saber que a sessão trocou — hoje, o `AuthProvider` (remonta a árvore). */
const ouvintes = new Set<() => void>();

/**
 * Assina as trocas de sessão, venham de onde vierem (ação local, outra aba, `buscarSessao`).
 * Devolve a remoção — o formato que o `useEffect` espera.
 */
export function ouvirTrocaDeSessao(fn: () => void): () => void {
  ouvintes.add(fn);
  return () => {
    ouvintes.delete(fn);
  };
}

/** Uso EXCLUSIVO de teste (o gate proíbe fora de `*.spec.ts`). */
export function _limparOuvintesParaTeste(): void {
  ouvintes.clear();
}

/**
 * Descarta todo dado do servidor em cache, exceto a chave de sessão.
 *
 * ## Por que `removeQueries` com predicado, e não `qc.clear()` (D3)
 *
 * `clear()` removeria também `AUTH_ME`, e o `useQuery` do `AuthProvider` ficaria preso ao objeto
 * removido até a próxima renderização — que, depois de um F5 (com `tenant` já `null`), o `sair`
 * nunca provoca: o usuário continuaria "logado" na tela.
 *
 * A comparação é pelo **hash**, não pela referência: um `["auth","me"]` escrito à mão em outro
 * lugar é outro array com o mesmo hash.
 *
 * A remoção também **cancela** as queries em voo (`QueryCache.remove` → `query.destroy()` →
 * `cancel({ silent: true })`): a resposta tardia vai para um objeto fora do cache (D4). Para
 * mutações isso não vale — daí a época.
 */
export function limparDadosDaSessao(qc: QueryClient): void {
  qc.removeQueries({ predicate: (q) => q.queryHash !== HASH_AUTH_ME });
  // Carrega as variáveis enviadas (o payload de um serviço de A). Esquecer não cancela — ver acima.
  qc.getMutationCache().clear();
}

/**
 * A ÚNICA subida de época: época++ → limpa → avisa. Avisar depois de limpar garante que o
 * remonte provocado pelo ouvinte já encontra o cache vazio.
 */
function subirEpoca(qc: QueryClient): void {
  epoca += 1;
  limparDadosDaSessao(qc);
  ouvintes.forEach((fn) => fn());
}

/**
 * Troca a sessão NESTA aba: **época++ → limpa → avisa → grava**. A época sobe primeiro para que
 * nenhuma resposta que chegue no meio escape; tudo é síncrono, então a ordem é garantia, não
 * detalhe. Não transmite — é o que a aba que RECEBE usa (sem pingue-pongue).
 */
function trocarSessao(qc: QueryClient, user: UserPublic | null): void {
  // Uma troca local ou de outra aba (entrar, sair, aviso do canal) supera o motivo da última saída
  // forçada (core/0038, CA3). `buscarSessao` não passa por aqui: o motivo que ele grava sobrevive.
  motivo = null;
  subirEpoca(qc);
  qc.setQueryData(AUTH_ME, user);
}

/**
 * Troca a sessão por uma ação LOCAL (login, confirmação de cadastro, sair) e avisa as outras
 * abas. `user = null` é o `sair`.
 */
export function aplicarSessao(qc: QueryClient, user: UserPublic | null): void {
  trocarSessao(qc, user);
  transmitir(user);
}

// ─── Outras abas (core/0017) ─────────────────────────────────────────────────────────────────

const NOME_CANAL = "aurea:painel:sessao";

/**
 * A forma da mensagem. Não é contrato de API (não cruza a borda do servidor), por isso mora
 * aqui e não em `@aurea/contracts`. O canal é same-origin, mas nada entra no cache sem passar
 * por zod — e só a SAÍDA do `safeParse` é usada: ela é o que foi validado (sem campo extra).
 */
const MensagemSessao = z.object({
  tipo: z.literal("sessao"),
  user: UserPublic.nullable()
});

/**
 * Um canal por aba, criado sob demanda — o mesmo objeto transmite e escuta, e o
 * `BroadcastChannel` não entrega a mensagem ao objeto que a enviou: a aba não ouve a si mesma.
 * `null` onde o navegador não tem o canal (Safari < 15.4): aí só o foco sincroniza.
 */
let canal: BroadcastChannel | null | undefined;

function canalDeSessao(): BroadcastChannel | null {
  if (canal === undefined) {
    canal = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(NOME_CANAL);
  }
  return canal;
}

/** Uso EXCLUSIVO de teste (o gate proíbe fora de `*.spec.ts`). */
export function _fecharCanalParaTeste(): void {
  canal?.close();
  canal = undefined;
}

/**
 * ⚠️ Uma falha ao transmitir NÃO pode quebrar quem chamou — o `sair` é o caminho que mais
 * importa. As outras abas se acertam no foco.
 */
function transmitir(user: UserPublic | null): void {
  try {
    canalDeSessao()?.postMessage({ tipo: "sessao", user });
  } catch {
    // Sem aviso, o foco (`refetchOnWindowFocus: "always"` no `me`) reconcilia.
  }
}

/**
 * Outra aba trocou a sessão (o cookie já é outro). Troca aqui também, SEM retransmitir.
 *
 * ## Por que gravar o `user` da mensagem, e não refazer o `me` (D3)
 *
 * No caso mais comum, sair, o `me` voltaria `401` e o react-query MANTÉM o `data` anterior em
 * erro. E refazer deixaria uma ida e volta com o cabeçalho de A sobre um cache já vazio, que o
 * remonte encheria com dados de B. O canal é same-origin; confiar nele é confiar no próprio código
 * do painel. O foco reconcilia com o servidor na volta.
 *
 * ## O mesmo usuário não mexe em nada; o `me` carregando sempre troca
 *
 * Comparação por `id` (`null` = deslogado). Mas sem dado resolvido em `AUTH_ME` (F5 com o `me`
 * em voo) QUALQUER mensagem troca, inclusive a de `null`: a época sobe e descarta o `me` em voo,
 * que senão voltaria com A numa época válida e mostraria A sem cookie (AJ-2 do guard).
 */
export function receberDeOutraAba(qc: QueryClient, dado: unknown): void {
  const r = MensagemSessao.safeParse(dado);
  if (!r.success) return;

  const novo = r.data.user;
  const atual = qc.getQueryData<UserPublic | null>(AUTH_ME);
  if (atual !== undefined && (atual?.id ?? null) === (novo?.id ?? null)) return;

  trocarSessao(qc, novo);
}

/** Escuta as outras abas. Devolve a remoção (o canal fica: é o mesmo que transmite). */
export function escutarOutrasAbas(qc: QueryClient): () => void {
  const c = canalDeSessao();
  if (!c) return () => {};
  const aoReceber = (e: MessageEvent) => receberDeOutraAba(qc, e.data);
  c.addEventListener("message", aoReceber);
  return () => c.removeEventListener("message", aoReceber);
}

/**
 * `queryFn` do `meQuery` (D8). Qualquer caminho que refaça o `me` — opção do `useQuery` (o foco,
 * core/0017), `invalidateQueries` — chega aqui. Se o servidor responder com OUTRO usuário, a
 * sessão mudou por baixo (o cookie é compartilhado entre abas): sobe a época, limpa e remonta
 * antes de devolver. Com o mesmo `id` é refetch comum, e o cache fica intacto.
 *
 * ⚠️ De deslogado para logado NÃO sobe a época: não há cache de ninguém a descartar (T13c). O
 * canal (`receberDeOutraAba`) sobe nesse caso — remonta uma árvore vazia, o que é inofensivo.
 *
 * ## `401` é "não há sessão" (core/0017, D5b)
 *
 * Sem isto, o `401` virava erro da query e o react-query MANTINHA o `data` anterior: com o aviso
 * de saída perdido, a aba seguia com a tela de A depois do foco. Qualquer `code` conta
 * (`UNAUTHENTICATED` ou `SESSAO_REVOGADA`). Qualquer OUTRO erro é relançado: uma queda de rede
 * não desloga ninguém.
 *
 * ## O motivo da saída (core/0038, #65)
 *
 * É aqui, no `401` **do `me`**, que o painel sabe por que a sessão acabou — o `401` de uma rota
 * qualquer só pede a revalidação (`sessaoTalvezEncerrada`). O motivo é gravado ANTES de
 * `subirEpoca`, para o remonte já encontrá-lo:
 * - `SESSAO_REVOGADA` → `revogada`, sempre: o code só existe com um cookie presente, então o F5 de
 *   quem trocou a senha no celular também é explicado.
 * - `UNAUTHENTICATED` → `expirada`, **só se havia um usuário resolvido**: quem abre o painel sem
 *   cookie não "teve a sessão expirada".
 * - ⚠️ Fora disso, **não toca** no motivo. O `me` extra da coalescência (`reconciliarComServidor`)
 *   chega com `AUTH_ME` já `null` e apagaria o `expirada` gravado pelo anterior (A1 da crítica).
 *
 * Recebe a busca por parâmetro para não criar o ciclo `sessao → api/auth → api → sessao`.
 */
export async function buscarSessao(
  qc: QueryClient,
  buscar: () => Promise<UserPublic>
): Promise<UserPublic | null> {
  let user: UserPublic | null;
  let codigoDoMe: string | undefined;
  try {
    user = await buscar();
  } catch (e) {
    if (statusErro(e) !== 401) throw e;
    user = null;
    codigoDoMe = codigoErro(e);
  }
  const atual = qc.getQueryData<UserPublic | null>(AUTH_ME);
  if (user) {
    motivo = null;
  } else {
    gravarMotivo(motivoDo401(401, codigoDoMe), atual);
  }
  if (atual && atual.id !== user?.id) {
    subirEpoca(qc);
  }
  return user;
}

// ─── O motivo da última saída forçada (core/0038) ────────────────────────────────────────────

/**
 * Só um enum — nenhum dado de ninguém. Variável de módulo pela mesma premissa da época (um
 * `QueryClient`, um `api`). O `LoginPage` o captura uma vez, no mount.
 */
let motivo: MotivoSaida | null = null;

function gravarMotivo(m: MotivoSaida | null, atual: UserPublic | null | undefined): void {
  if (m === "revogada") motivo = m;
  else if (m === "expirada" && atual) motivo = m;
}

export function motivoDaSaida(): MotivoSaida | null {
  return motivo;
}

/**
 * Esquece o motivo. Uso: a redefinição de senha pelo link (0007) leva ao login com o toast
 * próprio; o cookie revogado que ficou no navegador não pode fazer o aviso "alterada em outro
 * aparelho" aparecer por cima.
 */
export function esquecerMotivoDaSaida(): void {
  motivo = null;
}

/** Uso EXCLUSIVO de teste (o gate proíbe fora de `*.spec.ts`). */
export function _reiniciarMotivoParaTeste(): void {
  motivo = null;
}

// ─── A sessão esperada, conferida no servidor (core/0018) ────────────────────────────────────

/**
 * O usuário da árvore que está MONTADA na tela — é o que vai no header `x-aurea-sessao`.
 *
 * ## Por que não ler `AUTH_ME` (NO-GO do `invariantes-guard` da 0018)
 *
 * `trocarSessao` grava B no cache de forma síncrona, mas a árvore de A só sai no commit seguinte:
 * o `setGeracao` chamado fora de evento do React renderiza numa task do Scheduler. Um clique já na
 * fila roda ANTES, nos handlers de A — e sairia com header B e cookie B: aceito, valores de A no
 * tenant de B. Lendo a árvore montada, nesse intervalo o header ainda é A, e a api recusa.
 *
 * `null` = nenhum usuário na tela (deslogado, ou o primeiro `me` em voo): o header não vai. Não há
 * tela de ninguém sobre a qual uma decisão tenha sido tomada.
 */
let idNaTela: string | null = null;

/**
 * Registrado no COMMIT (`useLayoutEffect` de `<SessaoNaTela>`, no `AuthContext`), antes de o
 * navegador pintar e de qualquer evento chegar à árvore nova.
 *
 * ⚠️ **Só vale se a árvore for da época atual** (reverificação da 0018). O `user` (via
 * `useSyncExternalStore`, avisado por `setTimeout(0)`) e a `geracao` (task do Scheduler) podem cair
 * em commits SEPARADOS: no intermediário, a árvore de A continua montada com `id` = B. Registrar
 * ali reabriria a janela. Com a guarda, o header continua A até o commit do remonte.
 */
export function registrarSessaoNaTela(id: string | null, epocaDaArvore: number): void {
  if (epocaDaArvore !== epoca) return;
  idNaTela = id;
}

export function sessaoNaTela(): string | null {
  return idNaTela;
}

/** Uso EXCLUSIVO de teste (o gate proíbe fora de `*.spec.ts`). */
export function _reiniciarSessaoNaTelaParaTeste(): void {
  idNaTela = null;
}

/**
 * O `QueryClient` que `sessaoDivergente` revalida. O painel tem um só (a mesma premissa da época).
 * O CARIMBO não depende dele: sem vínculo, só a reconciliação deixa de acontecer.
 */
let vinculado: QueryClient | null = null;

/**
 * Vincula o `QueryClient` (um `useEffect` do `AuthProvider`). A desvinculação é CONDICIONAL: a
 * limpeza de um efeito velho (StrictMode, HMR) não pode apagar um vínculo mais novo.
 */
export function vincularAoServidor(qc: QueryClient): () => void {
  vinculado = qc;
  return () => {
    if (vinculado === qc) vinculado = null;
  };
}

/** Uso EXCLUSIVO de teste (o gate proíbe fora de `*.spec.ts`). */
export function _desvincularParaTeste(): void {
  vinculado = null;
  reconciliacaoAgendada = false;
}

/** Já há um `me` extra esperando o que está em voo terminar — os `409` seguintes se juntam a ele. */
let reconciliacaoAgendada = false;

function revalidarMe(qc: QueryClient): Promise<void> {
  // `cancelRefetch: false`: junta-se ao `me` em voo em vez de cancelá-lo. Cancelar não aborta o
  // axios, e o `buscarSessao` cancelado ainda subiria a época, descartando o `me` novo (carimbado
  // na época velha) como `RespostaDeOutraSessao`, com `AUTH_ME` preso em A.
  return qc.refetchQueries({ queryKey: AUTH_ME, exact: true }, { cancelRefetch: false });
}

/**
 * A api disse que a sessão desta tela não é a do cookie (`409 SESSAO_DIVERGENTE`). Revalida o
 * `me`, que é isento da conferência, pelo `queryFn` de sempre (`buscarSessao`): outro usuário →
 * troca (época, limpeza, remonte); `401` → `/login`; o mesmo usuário → nada.
 *
 * ⚠️ **Um `me` em voo pode ser VELHO** (F3 da crítica): o do foco pode ter saído com o cookie A e
 * voltar A, e o `409` que se juntasse a ele não trocaria nada. Então, havendo um em voo, espera ele
 * terminar e dispara MAIS UM — que sai certamente depois deste `409`, logo depois de o cookie
 * mudar. No máximo um extra por ida e volta.
 *
 * Nunca rejeita: `refetchQueries` já engole a falha de cada query (uma queda de rede no `me` não
 * desloga ninguém e não vira rejeição sem tratamento).
 */
export function sessaoDivergente(): Promise<void> {
  return reconciliarComServidor();
}

/**
 * Uma rota privada respondeu `401` de sessão encerrada (core/0038, #65). **Não derruba nada
 * aqui**: pergunta ao `me`, pela mesma reconciliação coalescida do `409`.
 *
 * Por que não aplicar `null` direto (como o admin): o cookie é do navegador, e a requisição pode
 * ter saído com um cookie que outra aba já regravou (a core/0021 troca a senha e emite outro; a
 * core/0017 deixa B entrar). O `me` responde com o cookie ATUAL. E `aplicarSessao(null)`
 * transmitiria `null` às outras abas, derrubando uma sessão B recém-aberta. Quem derruba, se for o
 * caso, é `buscarSessao` (época, limpeza, remonte, motivo), sem transmitir.
 */
export function sessaoTalvezEncerrada(): Promise<void> {
  return reconciliarComServidor();
}

/** O corpo comum do `409` e do `401`: revalida o `me` sem empilhar (ver `sessaoDivergente`). */
async function reconciliarComServidor(): Promise<void> {
  const qc = vinculado;
  if (!qc) return;
  if (qc.getQueryState(AUTH_ME)?.fetchStatus !== "fetching") {
    await revalidarMe(qc);
    return;
  }
  if (reconciliacaoAgendada) return;
  reconciliacaoAgendada = true;
  try {
    await revalidarMe(qc); // o que já estava em voo
  } finally {
    reconciliacaoAgendada = false;
  }
  await revalidarMe(qc);
}

// ─── Sair (core/0038, #75) ───────────────────────────────────────────────────────────────────

/** O que aconteceu com o pedido de saída — o `AppLayout` decide o aviso a partir daqui. */
export type ResultadoSair = "saiu" | "falhou" | "outra-sessao";

/**
 * Sai da sessão: `POST /auth/logout` e, **só se ele voltou**, a troca local de sempre (época,
 * limpeza, aviso às outras abas).
 *
 * ## Por que não há `finally` (o defeito do #75)
 *
 * O cookie é `httpOnly`: só o servidor o apaga. O `sair` antigo limpava a tela no `finally` mesmo
 * com o logout caído — a pessoa achava que tinha saído, e o próximo F5 abria o painel inteiro de A.
 * Agora, se o logout falha, **nada muda** (`"falhou"`): a sessão continua de A, com o cookie de A, e
 * a tela diz isso (D-P2). Tocar em Sair de novo tenta de novo.
 *
 * ## `"outra-sessao"`
 *
 * A resposta (de sucesso OU de erro — o interceptor de época converte as duas) voltou numa época
 * nova: outra aba trocou a sessão no meio. Aplicar `null` aqui transmitiria `null` e derrubaria a
 * sessão nova nas outras abas; a verdade vem do `me`, pela reconciliação de sempre.
 *
 * Recebe o `logout` por parâmetro pelo mesmo motivo de `buscarSessao` (sem ciclo de import).
 */
export async function encerrarSessao(
  qc: QueryClient,
  logout: () => Promise<void>
): Promise<ResultadoSair> {
  try {
    await logout();
  } catch (e) {
    if (ehRespostaDeOutraSessao(e)) {
      void reconciliarComServidor();
      return "outra-sessao";
    }
    return "falhou";
  }
  aplicarSessao(qc, null);
  return "saiu";
}
