# Tarefas — [0031] Esqueci-senha: desfazer quando o envio não sai e teto por conta atômico

> Branch `fix/0031-esqueci-senha-desfaz-e-teto-atomico` a partir de `staging` (não existe `sprint-NN`).

## api
- [x] **T1.** `SolicitarRedefinicaoSenhaService.processar`: leitura com `tokenHash`/`expiraEm` (D1); pré-checagem
  mantida (D2); `updateMany` condicional com `userId`, `tokenHash` lido, `envios < MAX`, `ultimoEnvioEm <= agora −
  60 s`, `count: 0` ⇒ `return`, erro sobe ao `onErro` (D3); `create` separado com `P2002` em `userId` (padrão
  array-ou-string) ⇒ `return` silencioso (D4) — invariante: tenant (tenantId do `User`), superfície — critério:
  typecheck verde.
- [x] **T2.** Desfazer no `acompanhar` (D5) com a distinção gasto/não gasto: `"throttle"` e `RedisIndisponivel` ⇒ não
  gasto; outro erro ⇒ gasto. Com `antes`: restaura `tokenHash` e `expiraEm`, e `envios − 1` só se não gasto. Sem
  `antes`: `deleteMany` pelo token novo só se não gasto. Filtro por `userId` + token novo. Falha do desfazer logada uma
  vez sem destino. Docblock e comentários (D6, D8) — critério: typecheck verde.
- [x] **T3.** `senha.http.spec.ts`: mock troca `upsert` por `updateMany`/`create`; **todo** mock de `findUnique` do
  token ganha `tokenHash` e `expiraEm` (`:299, :319, :357, :472, :481, :513, :518`). Casos existentes que mudam:
  teto e intervalo (`:298`, `:318`: nenhuma escrita); teto por destino (`:340`: `create` + `deleteMany` do desfazer);
  transporte quebrado (`:280`: desfaz como gasto, a linha criada fica); A1 (`:356`: `increment` na rotação); INVARIANTE
  1 (`:372`: no `create`); ordem (`:487`: rótulo `rotacao`/`criacao`); forma idêntica (`:533`: "upsert falhando" vira
  "rotação falhando" e "criação falhando"); "banco falhando" (`:555`) — critério: arquivo verde.
- [x] **T4.** Casos novos. Onde o `deleteMany` aparece, casar pelo **argumento** (`{ userId, tokenHash }` contra
  `{ expiraEm: { lt } }`), porque o mock é o mesmo da limpeza.
  - E1: throttle com linha ⇒ `updateMany` do desfazer com `tokenHash`/`expiraEm` de antes e `envios: { decrement: 1 }`,
    `where` pelo `userId` + token novo;
  - E1b: `RedisIndisponivel` com linha ⇒ igual ao E1;
  - E2: SMTP com linha ⇒ restaura token e prazo **sem** `envios`; log `falha no envio` sem destino;
  - E3: sem linha + throttle ⇒ `deleteMany` pelo token novo; sem linha + SMTP ⇒ nenhum `deleteMany` de desfazer;
  - E3b: erro desconhecido (não `RedisIndisponivel`) ⇒ tratado como gasto;
  - E4: o desfazer filtra pelo token novo; `count: 0` não faz mais nada;
  - E5: desfazer falhando ⇒ um log `falha ao desfazer`, sem destino;
  - E6: `where` da rotação com as quatro condições, `where.tokenHash` igual à string do mock; `count: 0` ⇒ nenhum
    envio, nenhum desfazer;
  - E7: `create` com `P2002` em `["userId"]` ⇒ sem envio, sem log `falha`; `P2002` em `tokenHash` e outro erro ⇒ log
    `falha`;
  - E8: dois pedidos simultâneos, o segundo `updateMany` dá `count: 0` ⇒ um e-mail;
  - G1: `canal.enviar` pendurado para sempre ⇒ a rotação acontece e `tarefasRedefinicao.estado().emAndamento` volta a 0;
  - R4: SMTP que entrega e lança, em pedidos espaçados com o banco simulado (`envios` real somando) ⇒ o canal é chamado
    no máximo `MAX_ENVIOS_REDEFINICAO` vezes;
  - forma idêntica com os cenários throttle, SMTP, `P2002` e `count: 0`.
  Invariante: superfície — critério: arquivo verde.
- [x] **T5.** Gate `core/auth/redefinicaoTeto.gate.spec.ts` (D7: sem `upsert`, `select` com `tokenHash`, condições da
  rotação, `tenantId` do `User`, filtros dos desfazeres, G1) — critério: verde; e vermelho se o `upsert` voltar ou se
  o envio virar `await` em `processar` (conferido trocando à mão, sem commitar).
- [x] **T6.** `core/posResposta.gate.spec.ts` verde **sem edição** (E9).
- [x] **T7.** Comentário do `schema.prisma` (D8), sem migration (`prisma format` sem diff além do comentário).

## docs
- [x] **T8.** Roadmap #201 e #204 ▶ (✅ no merge), **#208** novo (R4 no reenvio); `invariantes.md` — critério: diff.

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/api typecheck` e `lint` sem novos erros
- [x] `pnpm --filter @aurea/api test` verde (142 arquivos, 2468 testes); testes novos conferidos por mutação (o `envios` devolvido no SMTP, a condição de teto fora do `where`, o `tokenHash` fora do `select`, o `await` no envio, o `upsert` de volta)
- [ ] Fluxo manual (Augusto): esqueci-senha com o Redis fora ⇒ o link anterior ainda redefine; com tudo de pé ⇒ link
  novo chega
