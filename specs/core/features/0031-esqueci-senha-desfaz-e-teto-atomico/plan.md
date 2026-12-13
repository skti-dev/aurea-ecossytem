# Plano — [0031] Esqueci-senha: desfazer quando o envio não sai e teto por conta atômico

## Design técnico

Tudo dentro de `SolicitarRedefinicaoSenhaService.processar`. O `execute`, o construtor, a rota e o mecanismo ficam
como estão — o gate da 0029 continua valendo sem edição (E9).

- **D1. Leitura com o estado anterior.** O `findUnique` do token passa a selecionar `tokenHash` e `expiraEm` além de
  `envios` e `ultimoEnvioEm`. É o `antes` que o desfazer devolve (mesmo papel do `EstadoAnterior` do reenvio).
- **D2. Pré-checagem em JS mantida.** O teste de teto/intervalo sobre a leitura continua, como atalho: sob abuso, o
  pedido barrado não faz escrita nenhuma e nunca chega ao envio (E10). A **verdade** passa a ser a condição do D3.
- **D3. Rotação condicional (com linha) — #204.**
  ```ts
  updateMany({
    where: {
      userId: user.id,
      tokenHash: antes.tokenHash,
      envios: { lt: MAX_ENVIOS_REDEFINICAO },
      ultimoEnvioEm: { lte: new Date(agora.getTime() - SEGUNDOS_ENTRE_ENVIOS * 1000) }
    },
    data: { tokenHash: novo, expiraEm, envios: { increment: 1 }, ultimoEnvioEm: agora }
  })
  ```
  `count: 0` ⇒ `return` (sem envio, nada a desfazer). Erro do `updateMany` **sobe** ao `onErro` do `disparar`, sem
  `try` (mantém o log `[senha:redefinicao] falha` de hoje; diferente do `falha ao rotacionar` do reenvio). No Postgres (READ COMMITTED), o segundo `UPDATE` concorrente
  espera a trava da linha e **reavalia o `WHERE`** sobre a versão nova: o `tokenHash` já mudou ⇒ 0 linhas. As
  condições de teto e intervalo na mesma instrução fecham também o caso de a leitura estar velha por outro motivo.
- **D4. Criação separada (sem linha).** `create` com `tenantId` do `User`, `envios: 1` e `ultimoEnvioEm: agora`
  explícitos. `P2002` em `userId` (outro pedido criou entre a leitura e o `create`) ⇒ `return` silencioso. Detecção
  pelo código e pelo `meta.target` no padrão array-ou-string com `includes("userId")` de
  `AplicarAssinaturaStripeService.ts:180-194` (Prisma 5 + Postgres dá `["userId"]`; a string cobre o nome do índice
  `TokenRedefinicaoSenha_userId_key`), sem `instanceof`. `P2002` em `tokenHash` e qualquer outro erro sobem ao `onErro`
  do `disparar` (log `[senha:redefinicao] falha`, como hoje).
- **D5. Desfazer — #201, com a distinção gasto/não gasto (R4/G2).** No `acompanhar`, o encadeamento do reenvio
  (`ReenviarConfirmacaoService.ts:131-143`): `"throttle"` ⇒ `desfazer(…, { destinoGasto: false })`; erro ⇒ log
  `falha no envio` (sem destino) e `desfazer(…, { destinoGasto: !(e instanceof RedisIndisponivel) })`; o `.catch` final
  envolve o desfazer e loga `falha ao desfazer` uma vez. `RedisIndisponivel` é a classe que o `HoldStore` lança antes
  do `INCR` (`shared/infra/redis/conexaoRedis.ts:51`); erro desconhecido conta como gasto (E3b).
  - Com `antes`: `updateMany({ where: { userId, tokenHash: novo }, data: { tokenHash: antes.tokenHash, expiraEm:
    antes.expiraEm, ...(destinoGasto ? {} : { envios: { decrement: 1 } }) } })`. O `ultimoEnvioEm` **não** volta.
  - Sem `antes`: destino não gasto ⇒ `deleteMany({ where: { userId, tokenHash: novo } })`; gasto ⇒ nada.
  - O filtro pelo `tokenHash` novo é o E4: o token novo nunca foi consumido antes do desfazer (só existia no e-mail que
    falhou); se a linha mudou, foi outro pedido, e não é desfeita.
- **D6. Comentários.** O docblock ganha a seção "O e-mail não saiu ⇒ a linha volta ao que era" (espelho do reenvio) e
  o comentário do `upsert` (A1 da 0006, ordem teto → escrita → envio) migra para a rotação condicional, citando o #204.
- **D7. Gate estrutural novo** `apps/api/src/core/auth/redefinicaoTeto.gate.spec.ts` sobre a fonte sem comentários
  (mesmo `semComentarios` do gate da 0029):
  - nenhum `.upsert(` no serviço;
  - o `select` da leitura inclui `tokenHash: true` (sem ele, `tokenHash: undefined` some do `where` do Prisma e a
    guarda da rotação desaparece em silêncio);
  - o `updateMany` da rotação contém `tokenHash: antes.tokenHash`, `envios: { lt: MAX_ENVIOS_REDEFINICAO }` e
    `ultimoEnvioEm: { lte:`;
  - o `create` contém `tenantId: user.tenantId` (G3);
  - os dois desfazeres filtram por `userId` e pelo token novo (G3);
  - **G1:** dentro de `processar`, nenhum `await this.email.execute` nem `await this.desfazer`; `this.email.execute`
    só aparece dentro de `tarefasRedefinicao.acompanhar(`. Sem isso, a forma do `IniciarCadastroService.ts:217-232`
    (aguardar o envio para decidir o desfazer) prenderia a vaga pelo SMTP só quando a conta existe — o oráculo da 0029.
  A lista fechada do `posResposta.gate` não muda (mesmos dois serviços; arquivos `.spec.` ficam fora dela).
- **D8. Documentação (G4).** Docblock do serviço e comentário do `schema.prisma:634-635`: com o envio falhando, o link
  anterior volta a valer (R7). Comentário de schema não gera migration.

## Mudanças no contrato (@aurea/contracts)

Nenhuma.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | `tenantId` da criação vem do `User` resolvido pelo e-mail no servidor; rotação e desfazer filtram por `userId` dessa conta | `SolicitarRedefinicaoSenhaService.ts:81-84,117`; teste "INVARIANTE 1" adaptado ao `create` |
| Entitlement | Não se aplica (núcleo) | — |
| Superfície pública endurecida | Borda intocada; trabalho novo só depois da resposta (`disparar`/`acompanhar`); teto por conta atômico; resposta idêntica com desfazer, `P2002` e `count: 0` | `posResposta.gate.spec.ts` sem edição; teste de forma idêntica ganha os cenários novos; gate D7 |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| `EnviarEmailService.execute` devolve `"throttle"` ou lança (Redis fora/SMTP) | ✅ | `shared/infra/email/EnviarEmailService.ts:7,95-109`; teste "Redis fora" de `senha.http.spec.ts` |
| Postgres reavalia o `WHERE` do `UPDATE` concorrente (READ COMMITTED) | ✅ | Comportamento documentado do Postgres; o reenvio da 0026 se apoia no mesmo (`ReenviarConfirmacaoService.ts:105-117`) |
| `userId` e `tokenHash` são `@unique` | ✅ | `prisma/schema.prisma:636,641` |
| `envios @default(1)`, `ultimoEnvioEm @default(now())` | ✅ | `prisma/schema.prisma:652-653` |
| A linha existente nunca está vencida na leitura | ✅ | A limpeza `deleteMany({ expiraEm: { lt: agora } })` roda antes (`:72`) |
| O uso do link apaga a linha por `{ id, tokenHash }` | ✅ | `RedefinirSenhaService.ts:141-146` — um uso entre a rotação e o desfazer só acontece com o token novo, que não saiu |
| `posResposta.gate` não depende do corpo de `processar` | ✅ | O gate trava `execute`, construtor, rotas e mecanismo (`posResposta.gate.spec.ts:125-187`) |

## Arquivos por app (criar/alterar)

### api
- `src/core/auth/services/SolicitarRedefinicaoSenhaService.ts` — D1–D6.
- `src/core/auth/senha.http.spec.ts` — mock com `updateMany`/`create` no lugar de `upsert`; casos existentes
  adaptados; casos novos E1–E8.
- `src/core/auth/redefinicaoTeto.gate.spec.ts` (novo) — D7.
- `prisma/schema.prisma` — só o comentário do `userId` do `TokenRedefinicaoSenha` (D8); sem migration.

### contracts / painel / agendar
- Nada.

## Docs
- `specs/system/roadmap.md` — #201 e #204 ▶ (✅ no merge); **#208** novo: o desfazer do reenvio devolve `envios` também
  quando o destino foi gasto (R4 no reenvio); outros itens a partir do #209, se a implementação achar.
- `specs/system/invariantes.md` — linha da 0029 ganha: teto por conta atômico e desfazer (core/0031).

## Ordem de execução

1. Serviço (D1–D6). 2. Testes HTTP adaptados + novos. 3. Gate D7. 4. Suíte da api, typecheck, lint. 5. Docs.

## Riscos

- R1/R2 da spec.
- **R3. Mock não prova o banco.** A corrida real (E8) é do Postgres; os testes provam que a condição está no `WHERE` e
  que `count: 0` não envia. Sem teste com banco real (a suíte da api não sobe Postgres).
