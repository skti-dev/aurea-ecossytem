# Tarefas — [0026] Limitadores anônimos do núcleo por rede e reenvio sem oráculo

> Branch `feat/0026-limitadores-do-nucleo-por-rede-e-reenvio-sem-oraculo` a partir de `staging` (não há `sprint-NN`).
> Worktree: `pnpm install` e rebuild de `contracts`/`ui` antes dos testes (memória: worktree sem `.env`).
> Rodada 2: incorpora o `critique.md` e o `invariantes-guard.md` desta pasta.

## contracts (@aurea/contracts)
- Nada.

## api

- [x] **T0** — Criar a branch a partir de `staging`. — critério: `git log -1` = topo de `staging`.
- [x] **T1 — Referência dos hashes (antes de mover).** Rodar o `hashIpAgrupado` de `staging` para `"203.0.113.9"`,
  `"2001:db8:abcd:12::1"` e `("2001:db8:abcd:12::1", 56)` e anotar os três hexadecimais. — critério: valores no commit
  do T2 vindos do código antigo, não do novo. — invariante: superfície (contadores do hold não zeram no deploy).
- [x] **T2 — Mover `ipAnonimo` para `shared/http/` (D1).** `git mv` do arquivo e do spec; `FATOR_AGREGADO_56` passa
  para lá e `rateLimitPublico.ts` reexporta; imports de `rateLimitPublico.ts`, `publicRoutes.ts` e
  `pagamento.http.spec.ts` atualizados; o spec ganha o caso de referência com os literais do T1; docstring do arquivo
  cita 0036 e 0026. — critério: `ipAnonimo.spec.ts`, `rateLimitPublico.http.spec.ts`, `publicRoutes.gate.spec.ts` e
  `pagamento.http.spec.ts` verdes **sem mudar nenhuma asserção**; `grep -r "agendamento/http/ipAnonimo" apps/api/src`
  vazio (as specs históricas citam o caminho antigo e ficam como estão).
- [x] **T3 — Aviso do proxy na chave (D4).** `conferirProxy` interno chamado por `chaveDoIp`/`chaveDoIp56`; um aviso
  por processo para cada condição, com o código `ERR_ERL_…` no texto; "desligado" = `!confia` (`false` **ou** `0`);
  `reiniciarAvisosDoProxyParaTestes()`. Corrigir o comentário de `rateLimitPublico.ts:12-14` **sem** escrever o literal
  `rateLimit({` (o `publicRoutes.gate.spec.ts:252-253` conta 9 sem tirar comentários). — critério: unidade — XFF +
  `trust proxy` `false` ⇒ 1 `console.warn` em duas chamadas; XFF + `0` ⇒ o mesmo aviso; `true` ⇒ o outro; `1` com XFF ⇒
  nenhum; `{ ip }` sem `app`/`headers` ⇒ nenhum, sem lançar; nenhum aviso contém o IP. — invariante: superfície.
- [x] **T4 — Par /64 + /56 nos oito limitadores e nas dez rotas (D2).** `keyGenerator: chaveDoIp` nos oito; oito
  `…Agregado` com `chaveDoIp56` e `max: <n> * FATOR_AGREGADO_56` (o `<n>` literal igual ao do de rede); mesmas janelas
  e mensagens; `reiniciar…ParaTestes(ips)` por arquivo (`reiniciarLimitadoresAuthParaTestes`,
  `reiniciarLimitadoresCadastroParaTestes`, `reiniciarLimitadoresAdminParaTestes`), zerando rede e bloco pela chave;
  montagem nas rotas (tabela do plano §3), na **rota** e nunca por `use`; comentários de cabeçalho atualizados.
  — critério: typecheck; `routes.gate.spec.ts` do admin e `senhaAlterada.gate.spec.ts` verdes sem alteração.
  — invariante: superfície (nenhum teto de rede muda de número).
- [x] **T5 — Testes que zeram.** `onboarding.http.spec.ts`, `senha.http.spec.ts` e `segundoFator.http.spec.ts` passam
  a usar os `reiniciar…ParaTestes` (os dois primeiros já zeravam a chave de rede, mas não os agregados — 26 posts a
  `/onboarding*` contra 20/h; o terceiro só zerava `"::ffff:127.0.0.1"`). — critério: as três suítes verdes; nenhum caso
  removido ou com asserção afrouxada.
- [x] **T6 — HTTP das dez rotas reais (E1–E3).** `core/limitadoresAnonimos.http.spec.ts`: `TRUST_PROXY=true` antes de
  importar o `createApp` (como `pagamento.http.spec.ts:26`), Prisma mockado, corpo vazio (o limitador conta o `400`;
  `vitest.config.ts` já define as envs do admin). `describe.each` com as rotas (as três do desafio do admin dividem o
  par — um caso cobre o par, e um caso extra mostra que `/login/totp` e `/login/recuperacao` gastam o mesmo balde,
  como hoje), cada uma num /56 próprio:
  (a) `max` endereços da mesma /64 ⇒ não `429`; o próximo, ainda na /64 ⇒ `429 RATE_LIMITED`; outra /64 ⇒ não `429`;
  (b) outras /64 do mesmo /56 até `4 × max` ⇒ não `429`; a seguinte ⇒ `429`; outro /56 ⇒ não `429`;
  (c) IPv4: `max` ⇒ não `429`, o próximo ⇒ `429`, o `::ffff:` do mesmo ⇒ `429`, outro IPv4 ⇒ não `429`.
  — critério: verde; e **vermelho** se o T4 for revertido (rodar uma vez com o `keyGenerator` removido de um
  limitador e com um agregado desmontado, e anotar). — invariante: superfície.
- [x] **T7a — `semDestino` (D6a, E7).** `shared/infra/email/semDestino.ts` (+ spec): `name: message`, endereço trocado
  por `<destino>` com regex escapada e `gi`, nunca `cause`/propriedades. Aplicar no `.catch` de
  `SolicitarRedefinicaoSenhaService.ts:122` e `AvisarSenhaAlteradaService.ts:58`. — critério: unidade — erro com o
  endereço em caixa alta na mensagem ⇒ trocado; `RedisIndisponivel` com `cause` que tem `command.args` com o endereço
  ⇒ saída sem o endereço; não-`Error` ⇒ `String(e)` filtrado. `senha.http.spec.ts` verde (ajustar só a asserção que
  olhe o segundo argumento do `console.warn`, se houver).
- [x] **T7 — Reenvio (D6, E6, E6a).** `ReenviarConfirmacaoService`: rotação por `updateMany` condicional
  (`tokenHash` lido), `count 0` ou erro ⇒ retorna calado (erro logado por `semDestino`); envio em `setImmediate` +
  `Promise.resolve().then`; `"throttle"` ou falha ⇒ `desfazer` (`updateMany` pelo token novo: token, prazo e
  `envios - 1` de antes); docstring com o ⚠️ do `await` e o desfazer. Testes em `onboarding.http.spec.ts` (restaurar
  o canal e o `HoldStore` compartilhados no `afterEach`):
  (a) `HoldStore` (`vi.spyOn` na instância registrada) rejeitando com `RedisIndisponivel` ⇒ `202 {}` com pendente
  elegível e sem pendente, `status`, `body` e cabeçalhos `RateLimit-*` comparados entre as duas;
  (b) canal que rejeita com erro que cita o e-mail ⇒ `202 {}`; depois do envio, `console.warn` sem o endereço em nenhum
  argumento; e o `updateMany` do desfazer chamado com `where: { id, tokenHash: <novo> }` e `data` com o token e o
  prazo antigos e `envios: { decrement: 1 }`;
  (c) `EnviarEmailService` devolvendo `"throttle"` ⇒ o mesmo desfazer;
  (d) canal que nunca resolve ⇒ a rota responde `202` (supertest com `timeout` curto) e a rotação já foi gravada;
  (e) a rotação concorrente (`updateMany` com `count: 0`) ⇒ `202`, nenhum envio;
  (f) os casos atuais do reenvio seguem verdes — os que olham o canal esperam o envio (`await new Promise(setImmediate)`
  duas vezes ou `vi.waitFor`): ajuste de espera, não de asserção; os mocks de `cadastroPendente.update` viram
  `updateMany`.
  — critério: (a) falha no código antigo (`503`); (b)/(c) falham sem o desfazer. — invariante: superfície.
- [x] **T8 — Gate (D5, E8).** `core/limitadoresAnonimos.gate.spec.ts`, conforme o plano §5:
  (a) três arquivos sem comentários, `/export const (\w+) = rateLimit\(\{([\s\S]*?)\n\}\);/g`, 17 casamentos =
  contagem de `\brateLimit\(`; `…Agregado` ⇒ `chaveDoIp56` + `max: <n> * FATOR_AGREGADO_56` + mesma `windowMs` do de
  rede; demais ⇒ `keyGenerator: chaveDoIp\b`; `trocarSenhaRateLimiter` nomeado;
  (b) `src/core/**` (sem `.spec.`): contagem de `\brateLimit\(` = de `export const X = rateLimit({`, e cada um tem
  `keyGenerator` ou está em `["rateLimitWebhook", "rateLimitWebhookConnect", "rateLimitCobranca"]`;
  (c) toda rota anônima de `authRoutes`, `onboardingRoutes` e `adminRoutes` (antes do `ensureAdmin`) está na lista
  fechada de 11 (10 + `post /logout`); nas 10, rede seguido do agregado por identidade; todo handle com `resetKey` é um
  dos 16.
  — critério: verde; vermelho (testar uma vez cada e anotar) ao: remover um agregado de uma rota; trocar a chave de um
  agregado para `chaveDoIp`; mudar o `max` de um agregado; criar um `const` não exportado com `rateLimit(`; registrar
  uma rota anônima nova em `authRoutes`.
- [x] **T9 — Documentação.** `specs/system/invariantes.md` §3: linha "Limitadores anônimos do núcleo (core/0026)";
  roadmap: #176/#177 ▶ com a spec; seção **AV** (levantado em 2026-10-06, spec `core/0026`, numeração a partir do
  **186**) com #186 (tomada de conta pelo cadastro pendente — **prioritário**), #187 (oráculo de tempo no login do
  assinante e do admin), #188 (`POST /onboarding` revela pendente pelo `429`), #189 (`rateLimitCobranca` antes do
  `ensureAuthenticated`, por `req.ip` cru); `notas-implementacao.md` com o que foi medido (vermelhos do T6/T7/T8) e
  desvios. — critério: links e números conferidos contra as branches abertas.

## painel
- Nada.

## agendar
- Nada.

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/api typecheck` e `lint` sem novos erros
- [ ] `pnpm --filter @aurea/api test` verde (com Postgres/Redis locais se a suíte exigir)
- [x] Gates existentes verdes sem alteração de asserção (travas, ocupação, publicRoutes, pagamentoWriters, workers,
      desligamento, commandTimeout, notificacoesPosCommit, senhaAlterada, admin routes)
- [x] Fluxo manual (Augusto, no browser): login, esqueci-senha, cadastro e reenvio seguem funcionando; reenvio com o
      Redis parado (`docker stop` do redis) responde 202, a tela mostra a mensagem de sempre, e o link do e-mail
      anterior continua confirmando o cadastro
