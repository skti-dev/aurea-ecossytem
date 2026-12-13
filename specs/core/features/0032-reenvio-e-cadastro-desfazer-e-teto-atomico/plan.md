# Plano — [0032] Reenvio e cadastro: desfazer que distingue destino gasto e limites dentro da escrita

## Design técnico

Molde: `SolicitarRedefinicaoSenhaService` (0031). O `execute`, o construtor e a rota do reenvio não mudam; no cadastro,
o `execute` (409 + freio + `setImmediate`) não muda — só o `processar`.

### Reenvio — `ReenviarConfirmacaoService`

- **D1. Leitura com `select`.** O `findUnique` do pendente passa a selecionar `{ id, tokenHash, expiraEm, envios,
  ultimoEnvioEm }` (hoje lê a linha inteira). `tokenHash` é obrigatório no `select` (gate D9).
- **D2. Pré-checagem em JS mantida** como atalho (sem escrita sob abuso). A verdade é a condição do D3.
- **D3. Rotação condicional (#194, E10).**
  ```ts
  updateMany({
    where: {
      id: pendente.id,
      tokenHash: antes.tokenHash,
      expiraEm: { gt: agora },
      envios: { lt: MAX_ENVIOS_CONFIRMACAO },
      ultimoEnvioEm: { lte: new Date(agora.getTime() - SEGUNDOS_ENTRE_ENVIOS * 1000) }
    },
    data: { tokenHash: novo, expiraEm: …, envios: { increment: 1 }, ultimoEnvioEm: agora }
  })
  ```
  O `try`/`catch` com log `falha ao rotacionar` e o `count === 0 ⇒ return` ficam como estão.
- **D4. Desfazer com a distinção (#208, E1–E3).** `desfazer(id, tokenHashNovo, antes, destinoGasto)`:
  `updateMany({ where: { id, tokenHash: tokenHashNovo }, data: { tokenHash: antes.tokenHash, expiraEm: antes.expiraEm,
  ...(destinoGasto ? {} : { envios: { decrement: 1 } }) } })`. No `acompanhar`, o encadeamento da 0031:
  `"throttle"` ⇒ `desfazer(…, false)`; rejeição ⇒ log `falha no envio` e `desfazer(…, !(e instanceof
  RedisIndisponivel))`; `.catch` final ⇒ `falha ao desfazer`. Continua só dentro do `acompanhar`.

### Cadastro — `IniciarCadastroService`

- **D5. Sobrescrita condicional (#194, E9).** O `updateMany` (`:196-199`) ganha `envios: { lt: MAX_ENVIOS_CONFIRMACAO }`
  e `ultimoEnvioEm: { lte: agora − 60 s }` no `where`, ao lado de `id` e `tokenHash: existente.tokenHash`. Sem
  `expiraEm` no `where`: a limpeza dos vencidos roda antes da leitura (`:139`) e o `create` cobre o resto.
- **D6. Criação com `P2002` pelo alvo (E11).** Troca o `instanceof Prisma.PrismaClientKnownRequestError` por
  `ehPendenteJaCriado(e)`: `code === "P2002"` e alvo (array ou string) com `"email"` — o padrão do `ehLinhaJaCriada` da
  0031 (`SolicitarRedefinicaoSenhaService.ts:243-249`). `P2002` em `tokenHash` e outro erro sobem ao log `falha`. O
  import de `Prisma` sai.
- **D6b. `ultimoEnvioEm: agora` explícito no `create`** (E8b, G4 do guard).
- **D7. Desfazer em método, com a distinção (E5–E8).** Os dois `desfazer = () => …` viram
  `private async desfazer(id, tokenHashNovo, antes: EstadoAnterior | null, destinoGasto)`:
  - `antes` (sobrescrita): `updateMany({ where: { id, tokenHash: tokenHashNovo }, data: { nomeEstabelecimento, nome,
    senhaHash, tokenHash, expiraEm de antes, ...(destinoGasto ? {} : { envios: { decrement: 1 } }) } })`;
  - sem `antes` (criação): `deleteMany({ where: { id, tokenHash: tokenHashNovo } })` **sempre**, sem olhar o
    `destinoGasto` (E8, G1 do guard).
  `EstadoAnterior` = `{ nomeEstabelecimento, nome, senhaHash, tokenHash, expiraEm }`. O envio continua **aguardado** no
  `processar` (forma do cadastro, #205 fora): `"throttle"` ⇒ `await this.desfazer(…, false)`; `catch` ⇒ log `falha no
  envio` e `await this.desfazer(…, !(e instanceof RedisIndisponivel))`. Um desfazer que falha sobe ao log `falha` do
  `setImmediate` (como hoje).
- **D8. Docblocks.** As seções "O e-mail não saiu ⇒ o pendente volta ao que era" dos dois serviços passam a dizer o que
  volta em cada caso e por quê (o `envios` só volta com o destino não gasto); o comentário da sobrescrita/rotação cita o
  #194 (ABA pelo desfazer). Comentário do `schema.prisma:610-613` (`envios`): o desfazer só devolve quando o destino
  não foi gasto. Comentário não gera migration.

### Gate

- **D9. Gate estrutural novo `core/onboarding/pendenteTeto.gate.spec.ts`**, irmão do `redefinicaoTeto`, sobre a fonte
  sem comentários (mesmos `semComentarios`/`bloco`/`chamadas`), para os dois serviços:
  - nenhum `.upsert(`;
  - exatamente um `cadastroPendente.findUnique(` no `processar`, com `select` que inclui `tokenHash: true`;
  - anti-vacuidade: os corpos de `processar` e `desfazer` dos dois arquivos foram achados;
  - a escrita condicional do `processar`: reenvio com `id: pendente.id`, `tokenHash: antes.tokenHash`,
    `expiraEm: { gt: agora }`, `envios: { lt: MAX_ENVIOS_CONFIRMACAO }` e `ultimoEnvioEm: { lte: … }` com
    `SEGUNDOS_ENTRE_ENVIOS` na expressão (A5c); cadastro com `id: existente.id`, `tokenHash: existente.tokenHash`, o
    mesmo teto e o mesmo intervalo; os dois seguidos de `count === 0` ⇒ `return`;
  - o `create` do cadastro com `ultimoEnvioEm: agora`;
  - o desfazer: toda escrita filtra `{ id, tokenHash: tokenHashNovo }`; o `envios: { decrement: 1 }` só aparece em
    `...(destinoGasto ? {} : { envios: { decrement: 1 } })`; nenhuma escrita fora de `updateMany`/`deleteMany`;
    no cadastro, o `updateMany` do desfazer devolve `senhaHash: antes.senhaHash` **e** `tokenHash: antes.tokenHash`
    juntos (0027, A5b), e o `deleteMany` não está sob condição de `destinoGasto` (A5a);
  - a classificação, com um matcher por forma (A5d): no reenvio (`.then(ok, erro)`), `"throttle"` ⇒
    `this.desfazer(…, false)` e o handler da rejeição ⇒ `this.desfazer(…, !(e instanceof RedisIndisponivel))`; no
    cadastro (`try`/`catch`), o mesmo par — e nenhum `this.desfazer(…, true)`;
  - reenvio, **G1** da 0031: `this.email.execute(` e `this.desfazer(` só dentro de `tarefasReenvio.acompanhar(`;
    nenhum `await this.email`/`await tarefasReenvio` no `processar`.
  - cadastro: `create` sem `instanceof Prisma`; `P2002` pelo `ehPendenteJaCriado`.
  Os gates `posResposta`, `cadastroPendente` e `redefinicaoTeto` **não** são editados (E14, E15).

## Mudanças no contrato (@aurea/contracts)

Nenhuma.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | `CadastroPendente` é anterior ao tenant e não tem `tenantId` (0027); escrita e desfazer filtram pelo `id` da linha lida no servidor pelo e-mail normalizado; o tenant só nasce na confirmação, intocada | `schema.prisma:596-620`; `ConfirmarCadastroService` fora do diff; `cadastroPendente.gate` G1/G2 sem edição |
| Entitlement | Não se aplica (núcleo) | — |
| Superfície pública endurecida | Borda intocada; trabalho novo só depois da resposta (reenvio: tarefa + `acompanhar`; cadastro: `setImmediate`); limites no `where`; `envios` só volta com destino não gasto; resposta idêntica nos desfechos novos | `posResposta.gate` sem edição; gate D9; testes de forma idêntica |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| `EnviarEmailService` faz o `INCR` antes do canal; `"throttle"` não chama o canal | ✅ | `shared/infra/email/EnviarEmailService.ts:104-112` |
| `RedisIndisponivel` vem do `HoldStore` antes/no `INCR` | ✅ com ressalva: `ReplyError` do `INCR` sobe cru e conta como gasto (R5) | `shared/infra/redis/conexaoRedis.ts`; usado igual na 0031 (`SolicitarRedefinicaoSenhaService.ts:195`) |
| A escrita do cadastro e a do reenvio já condicionam `{ id, tokenHash }` lido | ✅ | `IniciarCadastroService.ts:196-199`; `ReenviarConfirmacaoService.ts:109-117` — o #194 que sobra é o ABA pelo desfazer |
| O desfazer do cadastro decrementa em toda falha e apaga a linha criada em toda falha | ✅ | `IniciarCadastroService.ts:188-189,201-212,225-230` — mesmo problema do #208 |
| `email` e `tokenHash` do pendente são `@unique`; `envios @default(1)` | ✅ | `prisma/schema.prisma:600,608,614` |
| O teste de `P2002` do cadastro já manda `meta.target: ["email"]` | ✅ | `onboarding.http.spec.ts:719-721` |
| `posResposta.gate` não depende do corpo do `processar` | ✅ | trava `execute`, construtor, rotas e mecanismo (`posResposta.gate.spec.ts:125-187`) |
| `cadastroPendente.gate` não muda: mesma lista de arquivos; reenvio sem `senhaHash`; e-mail só com o link | ✅ | `cadastroPendente.gate.spec.ts:29-38,111-139` |
| Postgres reavalia o `WHERE` do `UPDATE` concorrente | ✅ | `READ COMMITTED`; a 0026/0031 se apoiam no mesmo |

## Arquivos por app (criar/alterar)

### api
- `src/core/onboarding/services/ReenviarConfirmacaoService.ts` — D1–D4, D8.
- `src/core/onboarding/services/IniciarCadastroService.ts` — D5–D8.
- `src/core/onboarding/onboarding.http.spec.ts` — casos existentes do desfazer adaptados (SMTP ⇒ sem decremento,
  `desfezPara` parametrizável; `where` da rotação em `:882` e `:1123`); casos novos (E1–E13, E16).
- `src/core/onboarding/cadastroPendente.tomada.http.spec.ts` — o fake com estado (`casa`, `:51-54`) passa a entender
  `lt`/`lte`/`gt` com número e com `Date` (A2); o caso de `:349-363` espera `envios` 2 (gasto, A3); comentário de
  `:41` sobre `instanceof` atualizado (A8).
- `src/core/onboarding/pendenteTeto.gate.spec.ts` (novo) — D9.
- `prisma/schema.prisma` — só comentário do `envios` do `CadastroPendente` (D8).

### contracts / painel / agendar
- Nada.

## Docs
- `specs/system/roadmap.md` — #208 e #194 ▶ (✅ no merge); itens novos a partir do **#209**, se a implementação ou as
  críticas acharem.
- `specs/system/invariantes.md` — o parágrafo da 0029/0031 ganha o reenvio e o cadastro (limites no `where`, desfazer
  gasto/não gasto, gate `pendenteTeto`).

## Ordem de execução

1. Reenvio (D1–D4). 2. Cadastro (D5–D7). 3. Testes adaptados + novos. 4. Gate D9 (com mutação à mão). 5. Suíte da api,
typecheck, lint. 6. Comentários (D8) e docs.

## Riscos

- R1–R4 da spec.
- **R5. Teste do ABA é simulado.** O mock do `updateMany` precisa casar o `where` contra um estado em memória (como o
  E8 da 0031) para provar que o B dá `count: 0`.
