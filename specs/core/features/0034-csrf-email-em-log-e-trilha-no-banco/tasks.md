# Tarefas — [0034] Segurança da Trilha 1a — CSRF por cabeçalho próprio, e-mail em log recusado em produção e trilha imutável no banco

> T0: criar `fix/0034-csrf-email-em-log-e-trilha-no-banco` a partir de `staging` (não existe `sprint-NN` — memória
> "branch de integração"). Commits Conventional Commits em PT-BR, pequenos, um por tarefa.

## contracts (@aurea/contracts)
- [x] **T1** `src/core/requisicaoPropria.ts` com `HEADER_REQUISICAO_PROPRIA = "x-aurea-cliente"` e
  `CODIGO_REQUISICAO_SEM_CABECALHO = "REQUISICAO_SEM_CABECALHO"` (docblock: força preflight; nome único nos dois
  lados), exportados no índice; `pnpm --filter @aurea/contracts build`. — aceite: importável na api, painel e agendar.

## api — CSRF (#158)
- [x] **T2** `shared/http/middlewares/exigeCabecalhoProprio.ts` (função nomeada; método seguro ou sem `Cookie` ⇒
  segue; header presente ⇒ segue; senão `AppError` 403) e montagem no `app.ts` depois do webhook Connect e antes do
  `express.json()`, com comentário de posição. — aceite: typecheck — invariante: superfície (privada e pública com
  cookie); isolamento/entitlement intocados.
- [x] **T3** Gate de stack `shared/http/requisicaoPropria.gate.spec.ts` (uma ocorrência; ordem
  `corsPorOrigem` < webhooks < filtro < `jsonParser` < `cookieParser` < `routes` < `errorHandler`; lista fechada do
  que vem antes — as quatro camadas de webhook e a anônima do `desligando`, com o app montado com a opção; nenhum
  router remonta o filtro; o `errorHandler` é a única camada de 4 argumentos no app e nos routers). — aceite: verde; mover a
  linha no `app.ts` (para depois do json ou para dentro de um router) o quebra (conferido à mão e revertido).
- [x] **T4** `shared/http/requisicaoPropria.http.spec.ts` com a matriz do plano (403 sem header com cookie, sem
  chegar à autenticação/serviço; com header segue; sem cookie inalterado; `GET`/`OPTIONS` passam; `403` com
  `Access-Control-Allow-Origin`). — aceite: verde.
- [x] **T5** Ajustar os specs que mandam `Cookie` em mutação (helper `shared/testing/comCookie.ts` se for usado em
  mais de um arquivo): `trocaSenha`, `recebimentos`, `cobranca` (`postar`), `estabelecimento`, `consumidor` (incluindo o
  `415` de `text/plain`), `minhasReservas`, `sessaoEsperada.http`; conferir `assinatura` e `oportunista`. — aceite:
  `pnpm --filter @aurea/api test` verde **sem** mudar nenhum spec por bearer.

## painel
- [x] **T6** `src/lib/api.ts`: `headers: { [HEADER_REQUISICAO_PROPRIA]: "1" }` no `axios.create`; teste em
  `src/lib/` conferindo o default e que um `post` sem corpo e um com `FormData` saem com o header (adapter de
  teste); o interceptor do `x-aurea-sessao` não o remove. — aceite: `pnpm --filter painel test` e typecheck verdes.

## agendar
- [x] **T7** `src/lib/api.ts`: o mesmo header padrão; `src/lib/api.spec.ts` (novo) com o mesmo teste. — aceite:
  `pnpm --filter agendar test` e typecheck verdes — invariante: superfície pública (cookie do consumidor).

## api — e-mail em produção (#111)
- [x] **T8** `env.ts`: regra no `superRefine` (produção ⇒ `EMAIL_TRANSPORTE=ses`) e o comentário do `NODE_ENV`;
  `env.email.spec.ts` (produção × ausente/`log`/`ethereal` falha em `EMAIL_TRANSPORTE`; produção × `ses` ok;
  `development` × `log` ok; `test` × ausente ok). — aceite: verde.
- [x] **T9** `server.ts` sem o aviso (linha apontando para o `env.ts`); docblocks de `container.ts`, `LogCanal.ts`,
  `avisarConfiguracaoCobranca.ts/.spec.ts`; `.env.prod.example` com `NODE_ENV=production` e a frase do R-2. —
  aceite: `grep "EMAIL_TRANSPORTE=log EM PRODUÇÃO"` vazio; typecheck/lint.

## api — trilha no banco (#50)
- [x] **T10** Migration `<ts>_0034_trilhas_append_only` (`migrate dev --create-only --skip-generate`, SQL do plano)
  e aplicada no Postgres local seguindo a memória "migrations no dev". — aceite: `prisma migrate status` em dia;
  `migrate diff` do schema sem drift.
- [x] **T11** Prova no banco local, tudo em `BEGIN … ROLLBACK`: `INSERT` passa; `UPDATE`, `DELETE` e `TRUNCATE`
  recusados nas duas tabelas com a mensagem da função. — aceite: saída colada no fecho da spec.
- [x] **T12** Gate `core/trilhasAppendOnly.gate.spec.ts` (os quatro triggers no SQL; nenhuma migration posterior,
  sem diferenciar caixa, com `DROP`/`DISABLE`/`ENABLE REPLICA|ALWAYS TRIGGER`, menção à função ou `DROP TABLE`/
  `RENAME` das duas tabelas). — aceite: verde;
  apagar um `CREATE TRIGGER` do SQL o quebra (conferido e revertido).
- [x] **T13** Docblocks: `RegistrarAuditoriaService.ts`, comentário do `HistoricoNomeEstabelecimento` no
  `schema.prisma` (só comentário — sem mudar modelo), `routes.gate.spec.ts:74`. — aceite: nenhuma frase "garantia
  de código, não de banco" sem a ressalva do R-50.

## docs
- [x] **T14** `apps/api/CLAUDE.md` e docblock de `cors.ts:25-28` (filtro global, header obrigatório para cliente
  novo — R-5); `invariantes.md` (§3 "CSRF (core/0034)"; nota do append-only por trigger + R-50), roadmap (#158, #111,
  #50 ✅; 1a ✅ na tabela "Próximo passo"; nenhum item novo), fecho da spec (prova do banco, contagem de testes),
  `Status` da spec. — aceite: links e números conferidos.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em api, painel, agendar e contracts
- [x] `pnpm --filter @aurea/api test`, `pnpm --filter painel test` e `pnpm --filter agendar test` verdes
- [x] Fluxo manual no browser (Augusto): painel — cancelar reserva, excluir bloqueio, trocar imagem, sair; agendar
  — entrar por código e sair; nenhum `403 REQUISICAO_SEM_CABECALHO` no uso normal
