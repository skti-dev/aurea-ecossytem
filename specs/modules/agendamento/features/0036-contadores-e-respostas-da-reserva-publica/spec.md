# [0036] Contadores e respostas da reserva pública: IP agrupado, teto do hold devolvido e Redis fora com 503

- Status: concluída (mergeada em `staging` em 2026-10-06; testada no browser em 2026-10-07)
- Tipo: correção
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui
- Roadmap: itens **#170**, **#171** (seção AQ, levantados na `agendamento/0034`) e **#173** (seção AR, levantado na
  `agendamento/0035`). Branch `fix/0036-contadores-e-respostas-da-reserva-publica`, a partir de `staging`.

> **Rodada 2** — incorpora `critique.md` (GO com ajustes, CR1–CR11) e `invariantes-guard.md` (NO-GO na invariante 3 pelo
> A1; A2–A7 incorporados). **A1 decidido pelo Augusto em 2026-10-05: opção (a)** — /64 + agregado /56 (D1).

## Problema / motivação

Três sobras da superfície pública do hold e do pagamento. Nenhuma gera overbooking (a ocupação é decidida no banco, sob
a trava do profissional — 0034); cada uma deixa um contador contar a coisa errada ou uma resposta dizer a coisa errada.

### #170 — os limitadores contam por endereço, e o IPv6 tem um /64 inteiro

Inventário da chave de cada limitador público do agendamento, hoje:

| Limitador | Onde | Janela / teto | Chave hoje | Armazém |
|-----------|------|---------------|------------|---------|
| `rateLimitPublicoLeitura` (router inteiro) | `http/rateLimitPublico.ts:11` | 60/min | `req.ip` (default do `express-rate-limit` 7.5.1) | memória do processo |
| `rateLimitPublicoCriacao` (hold, confirmar, pagamento, no-local, cancelar, sair) | `:24` | 10/min | `req.ip` | memória |
| `rateLimitConsumidorCodigo` | `:40` | 5/15 min | `req.ip` | memória |
| `rateLimitConsumidorEntrar` | `:53` | 10/15 min | `req.ip` | memória |
| `rateLimitSituacaoPagamento` | `:74` | 30/min | `grupoDoIp(req.ip)` + reserva (0029) | memória |
| Teto de slots do hold `holdsip:<tenant>:<hash>` | `CriarHoldService.ts:213-222`, hash de `publicRoutes.ts:152` | 15 slots / 10 min | `hashIp(req.ip)` (endereço) | Redis |
| Teto de horários do pagamento `pagamentoip:<tenant>:<hash>` | `IniciarPagamentoService.ts:225`, hash de `publicRoutes.ts:202` | (0029) | `hashIpAgrupado(req.ip)` (/64) | Redis |

Um cliente IPv6 recebe um /64 inteiro (2⁶⁴ endereços) e roda por eles à vontade: os quatro limitadores por `req.ip` e o
teto do hold viram enfeite contra ele. O pagamento (0029) e a situação já agrupam; o resto ficou para trás (achado A2 do
guard da 0034).

### #171 — o hold que cai na releitura gasta o teto por IP

`CriarHoldService.execute` incrementa `holdsip` (`:214`, por item) **antes** da transação de ocupação (`:231`). Um `409`
da releitura (`OcupacaoIndisponivel` ⇒ `SLOT_INDISPONIVEL`, `OcupacaoEmDisputa` ⇒ `SLOT_EM_HOLD`) solta as chaves NX
mas não devolve o teto: nada foi segurado e os slots continuam contados por 10 min. Sob disputa repetida (o horário que
todo mundo quer), um cliente legítimo bate no `429 MUITOS_HOLDS` sem ter segurado nada. O mesmo vale para o `429` do
próprio teto (`:219-221`): um carrinho de 3 que estoura com o contador em 13 deixa 16 contados, e um carrinho de 2 que
caberia passa a ser recusado.

### #173 — Redis fora responde 500 genérico

Medido nesta spec (ioredis 5.11, as opções do `RedisHoldStore`: `lazyConnect`, `maxRetriesPerRequest: 1`): com o Redis
fora, cada comando rejeita em **~1 s** com `MaxRetriesPerRequestError` ("Reached the max retries per request limit"),
**sem `code`**. O `ehErroDeConexao` (`conexaoRedis.ts:35`) não o reconhece, e o `errorHandler` (`errorHandler.ts:46`)
responde `500 "Erro interno do servidor."` com o stack no log. Com o Redis caindo no meio, o erro é `Connection is
closed.` — também 500.

É fail-closed (nada é criado: a primeira chamada ao Redis vem antes de qualquer escrita em todas as rotas abaixo), mas
a resposta diz "erro nosso" para o que é indisponibilidade passageira, e o `agendar` só diz "tente de novo" no `503`.
Onde cada rota pública esbarra no Redis primeiro:

| Rota | Primeira chamada ao Redis | Antes dela, escreveu algo? |
|------|---------------------------|----------------------------|
| `POST /reservas/hold` | `tentarSegurar` (`CriarHoldService.ts:200`) | não |
| `POST /reservas/:id/confirmar` | `conferirDonoDoHold` (`ConfirmarReservaService.ts:86`) | não |
| `POST /reservas/:id/pagamento` | `conferirDonoDoHold` (`IniciarPagamentoService.ts:121`); depois `comTravaDoPagamento` (`:154`) | não (o `abrir` do passo 3 vem depois do `:121`) |
| `POST /reservas/:id/pagamento/no-local` | `conferirDonoDoHold` (`PagarNoLocalService.ts:72`, só sem prova pelo hash); `comTravaDoPagamento` (`:107`) | não |
| `POST /reservas/:id/pagamento/situacao` | `liberarTravas` pós-confirmação (`SituacaoPagamentoService.ts:101`) | não (só lê) |
| `POST /consumidor/entrar` | `incrementarPorIp` (`EntrarConsumidorService.ts:67`) | não |
| `POST /consumidor/codigo` | nenhuma na resposta: o serviço é **disparado sem `await`** (`publicRoutes.ts:293-299`, contra o oráculo "Redis fora do ar" da 0023) | — (inalterado) |

Achado desta spec, do mesmo tipo e **pior**: o `posConfirmacao` (`confirmarReservaDoHold.ts:44`) chama `liberarTravas`
**depois** do commit da confirmação (Confirmar e PagarNoLocal). O Redis caindo nesse ponto faz a rota responder erro
com a reserva **já confirmada** — o cliente ouve "falhou", tenta de novo e recebe `404 RESERVA_NOT_FOUND` (o status já
não é `hold`) — e a notificação de confirmação (`:63`), que vem depois, nem é enfileirada. A mesma limpeza na situação
(`SituacaoPagamentoService.ts:101`) troca a resposta "confirmada" por um erro.

## Decisões

### D1 — Todo limitador público do agendamento conta pelo grupo do IP (#170)

Uma função só, `chaveDoIp(req)` (`http/ipAnonimo.ts`), usada como `keyGenerator` nos cinco limitadores (o da situação
mantém o sufixo `|<reserva>`); o `holdsip` passa a usar o hash do mesmo grupo. No IPv4 (inclusive `::ffff:a.b.c.d`) a
chave segue sendo o endereço inteiro.

**Premissa corrigida (guard A1).** O /64 é o tamanho de **uma rede** (a LAN de uma casa), não da **delegação** do
cliente: provedores residenciais delegam em geral um **/56** (256 redes /64) e um túnel IPv6 gratuito dá um **/48**
(65 536). Agrupar só por /64 fecha a rotação de endereços **dentro** de uma rede, mas quem controla a delegação roda por
256 ou 65 536 blocos, cada um com tetos zerados.

> **✅ Decidido (Augusto, 2026-10-05): opção (a).** Tamanho do agrupamento no IPv6:
>
> | Opção | Como | Contra quem sobra | Custo / efeito colateral |
> |-------|------|-------------------|--------------------------|
> | **(a) Dois níveis — recomendada** | /64 com os tetos de hoje **e** um balde agregado /56 com teto 4× (leitura 240/min, criação 40/min, código 20/15 min, entrar 40/15 min; `holdsip` 60 slots). A situação fica só no /64 (já é por reserva) | Quem tem um /48 (túnel): 256 /56 | Dois contadores por rota (memória) e dois no hold (Redis). Vizinhos não dividem nada: um /56 é de um cliente só |
> | (b) /56 em tudo | `grupoDoIp` com /56 | Quem tem um /48 | Mais simples. Em operadoras móveis, que dão um /64 por aparelho tirado de um bloco comum, aparelhos estranhos podem cair no mesmo /56 e dividir os tetos de um só (falso 429). É o padrão do `express-rate-limit` 8 |
> | (c) Só /64 | Como na rodada 1 | Quem tem /56 ou /48 | Nenhum; o resíduo vai para o roadmap |
>
> Não agrupar em /48: provedores que delegam /56 põem 256 clientes num /48, que dividiriam o balde.
> Em qualquer opção, o freio que não depende de IP — um teto de holds simultâneos **por estabelecimento** — vai para o
> roadmap: contra pool de proxies IPv4 nenhum agrupamento de IPv6 ajuda.

**Efeito em quem está atrás de NAT/CGNAT (IPv4): nenhum**, em qualquer opção. O `grupoDoIp` devolve o IPv4 inteiro;
quem divide um IPv4 público já dividia o balde. No IPv6, a casa passa a dividir os tetos entre os aparelhos dela, como
uma casa IPv4 atrás de NAT já divide.

**Por que em todos os limitadores, e não só nos de criação.** O de leitura protege o lookup do tenant e o motor de slots
(o caro); deixá-lo por endereço manteria a varredura ilimitada a partir de uma rede. E um critério só para a superfície
inteira é o que se trava por teste (guarda estrutural: todo `rateLimit({` de `rateLimitPublico.ts` tem `keyGenerator`).

**Custo conhecido (CR6):** com `keyGenerator` próprio, o `express-rate-limit` 7.5.1 deixa de rodar as validações do
gerador padrão (`ip`, `trustProxy`, `xForwardedForHeader`) nesses cinco limitadores — o aviso
`ERR_ERL_UNEXPECTED_X_FORWARDED_FOR` do túnel sem `TRUST_PROXY` continua saindo pelos limitadores do núcleo, que usam a
chave padrão.

**Troca de chave em produção (zera ou herda):**

- Rate-limits do `express-rate-limit`: `MemoryStore` por processo — o deploy reinicia o processo e zera todos de qualquer
  forma (janelas de 1 a 15 min). Nada a migrar.
- `holdsip` (Redis): no IPv4, `hashIpAgrupado(ip) === hashIp(ip)` ⇒ a chave é a mesma e **herda** o contador. No
  `::ffff:a.b.c.d` e no IPv6 a chave muda ⇒ o grupo começa do zero **uma vez**, por no máximo uma janela (10 min). Na
  opção (a), o balde agregado nasce vazio. Aceito.

### D2 — O teto do hold é devolvido quando há certeza de que nada foi segurado (#171)

Um ponto só de desfazer no `CriarHoldService`, fora do laço de tentativas do `comTransacaoDeOcupacao` (a lição do CR2 da
0035: compensação dentro de um `try` que repete roda duas vezes):

1. **Incremento que diz a janela.** Novo `incrementarNaJanela(chave, ttl, n)` no `HoldStore`: o mesmo script atômico do
   `incrementarPorIp` (prazo gravado só em chave sem prazo), que devolve também `janela` = o instante absoluto em que a
   chave expira (`TIME` + `PTTL`, relógio do próprio Redis).
2. `contado` só existe **depois** de o incremento **devolver**. Se ele lança, o resultado é desconhecido (o `INCRBY` pode
   ter sido aplicado e a resposta perdida) ⇒ **nada é devolvido**: um contador a mais é o lado seguro.
3. **Devolução atômica e da mesma janela (guard A2).** Novo `devolverNaJanela(chave, n, janela)`: um `EVAL` só, que
   desconta `min(n, valor)` **apenas se** a chave existe e expira na mesma `janela` (tolerância de 1 s: duas janelas da
   mesma chave distam ≥ 10 min). Janela que virou ⇒ não toca a nova. Um comando só: reenviado na reconexão
   (`autoResendUnfulfilledCommands`), desconta no máximo duas vezes o mesmo `n`, não `2n` comandos.
4. Devolve **só** nestes desfechos, em que a reserva certamente não existe:
   - `429 MUITOS_HOLDS` (o teto mede slots segurados; tentativa é assunto do rate-limit — quem está no teto continua
     recusado);
   - `OcupacaoIndisponivel` ⇒ `409 SLOT_INDISPONIVEL` e `OcupacaoEmDisputa` ⇒ `409 SLOT_EM_HOLD` (lançadas **dentro** da
     transação, antes do `create`: rollback certo).
5. **Não** devolve em erro de banco ou qualquer outro erro da transação (um `COMMIT` cuja resposta se perdeu pode ter
   gravado a reserva).
6. O desfazer **nunca lança** e **nunca repete**; a resposta é a do desfecho original, nunca a do Redis.

Também no desfazer (CR8): um `tentarSegurar` que lança no meio do laço NX solta as chaves já tomadas **e** a que lançou
(compare-and-delete: só apaga se for nossa). Hoje elas ficam bloqueando o horário por 5 min.

Na opção (a) do D1, o balde agregado segue as mesmas regras (incrementa depois do /64, devolve com a própria janela).

**Resíduos conhecidos:** duas requisições simultâneas do mesmo grupo podem ser recusadas juntas mesmo cabendo uma (o
contador sobe antes da decisão) — o lado seguro. O `devolverIp` do Iniciar migra para o mesmo par (D5).

### D3 — Redis fora é `503`, e só o erro de conexão vira `503` (#173)

1. **Tradução na fronteira com o Redis.** Nova classe `RedisIndisponivel extends Error` (com `cause`) em
   `shared/infra/redis/conexaoRedis.ts`, e `ehRedisIndisponivel(erro)` = `MaxRetriesPerRequestError` **ou**
   `ehErroDeConexao(erro)`. Cada método do `RedisHoldStore` passa por um `rodar(() => …)` que **só** troca esses erros por
   `RedisIndisponivel`; qualquer outro (`ReplyError`, `WRONGTYPE`, `TypeError`) sobe **intacto** — erro de programação
   continua 500 com stack. O `ehErroDeConexao` não muda (é o critério da sentinela de log).
2. **`errorHandler`:** `RedisIndisponivel` ⇒ `503 { code: "SERVICO_INDISPONIVEL", message: "Não foi possível concluir
   agora. Tente de novo em instantes." }`. Aviso no log **no máximo uma vez por minuto**, com a contagem suprimida
   (CR10), sem stack e sem o caminho (pode carregar o token de self-service). E o ramo genérico passa a apagar o
   `command` que o ioredis anexa ao `ReplyError` antes de logar (guard A6: os `args` carregam o segredo do hold e
   e-mails).
3. **Iniciar responde `503 PAGAMENTO_INDISPONIVEL`** (o código que o `agendar` já trata como "tente de novo",
   `apps/agendar/src/lib/pagamento.ts:290-293`): o `execute` traduz `RedisIndisponivel` ⇒ `indisponivel()`.
4. **O `prolongarTravas` do Iniciar deixa de engolir erro de programação.** O `catch` de `:430` passa a compensar sempre
   (inalterado) e responder `503` só para `RedisIndisponivel`; outro erro é relançado depois da compensação (500).

**Quem passa a responder 503 com o Redis fora** (o tratamento é comum: vale para toda rota que esbarre no `HoldStore`):

| Rota | Antes | Depois |
|------|-------|--------|
| `POST /reservas/hold` | 500 | `503 SERVICO_INDISPONIVEL` |
| `POST /reservas/:id/confirmar` | 500 | `503 SERVICO_INDISPONIVEL` |
| `POST /reservas/:id/pagamento` | 500 (Redis fora desde o início) / 503 (no passo 9) | `503 PAGAMENTO_INDISPONIVEL` |
| `POST /reservas/:id/pagamento/no-local` | 500 | `503 SERVICO_INDISPONIVEL` |
| `POST /consumidor/entrar` | 500 | `503 SERVICO_INDISPONIVEL` (o mesmo para todo e-mail: não vira oráculo) |
| `POST /consumidor/codigo` | 202 (disparo sem `await`) | inalterado |
| `POST /reservas/:id/pagamento/situacao` | 500 só na limpeza pós-confirmação | responde a situação (D4) |
| Painel: cancelar reserva paga, reagendar item | 500 (ou o `503 PAGAMENTO_INDISPONIVEL` que o cancelar já traduz) | `503` (mensagem do servidor no toast; mutations com `retry: 0`) |
| Webhook Connect (Finalizar via `comTrava`) | 500 | 503 — o Stripe repete os dois igual |
| `POST /onboarding`, `/onboarding/reenviar`, troca de senha (via `EnviarEmailService`/`TrocarSenhaService`) | 500 | `503` — efeito colateral benigno; o oráculo pré-existente do reenvio vai para o roadmap (guard A4) |

Os rate-limits (memória do processo) não dependem do Redis e continuam valendo. Um `ReplyError` `LOADING`/`READONLY`
(Redis subindo ou réplica) segue 500 — resíduo. O comentário de `EntrarConsumidorService.ts:49-50` ("responde 500") é
atualizado.

### D4 — Limpeza depois de um desfecho gravado não muda a resposta, nem a pendura

Mesmo princípio do `comTrava` ("erro ao soltar vira aviso e não troca o desfecho"):

- `posConfirmacao`: o `liberarTravas` pós-commit vira melhor-esforço (aviso com ids). As chaves NX restantes vencem
  sozinhas e não decidem ocupação (0034).
- **O enfileiramento pós-commit ganha prazo (CR1).** A fila de notificações espera o Redis voltar
  (`maxRetriesPerRequest: null`): com o Redis fora, o `aoConfirmar` penduraria a resposta até o timeout do proxy. O
  `aoConfirmar` do `posConfirmacao` e o `aposConfirmar` do Finalizar passam por um `comPrazo` de **3 s**, fail-open: ao
  estourar, aviso com ids e a resposta sai; a promessa segue em segundo plano (a notificação sai se o Redis voltar com o
  processo vivo; se o processo reiniciar antes, ela se perde — resíduo, junto do R1).
- `SituacaoPagamentoService`: o `liberarTravas` do ramo "confirmada" é melhor-esforço.
- `CriarHoldService`: o `liberarTodas` dos caminhos de erro é melhor-esforço (o desfecho é o `409`/`429` original).

### D5 — No Iniciar, devolução depois de um desfecho decidido também não troca a resposta (CR3)

O `devolverTudo` roda depois de desfechos já decididos — `429` (`:240`), `limite` (`:307`), o `422
DADOS_RECUSADOS_PELO_PAGAMENTO` e os outros ramos do `falhaNoCreate` (`:605-635`). Se ele lançar `RedisIndisponivel`, o
invólucro do D3.3 trocaria o desfecho por `503`. Esses pontos passam a uma devolução melhor-esforço (aviso, para na 1ª
falha). Se o `incrementarPorIp(chaveIp)` lança, o `pagamentotenant` — cujo incremento é **conhecido** — é devolvido;
o de IP, desconhecido, não. Os dois contadores migram para o par `incrementarNaJanela`/`devolverNaJanela` (D2).

## Critérios de aceite

1. Endereços IPv6 da mesma rede /64 dividem o balde de cada um dos cinco limitadores públicos e o teto `holdsip`; redes
   /64 diferentes, não (na opção (a), também dividem o balde agregado do /56); IPv4 e `::ffff:IPv4` contam pelo
   endereço, como hoje.
2. Hold recusado na releitura (`SLOT_INDISPONIVEL`/`SLOT_EM_HOLD`) ou pelo teto (`MUITOS_HOLDS`) deixa o `holdsip` no valor
   de antes da requisição; erro de banco não devolve; incremento que lança não devolve; devolução que lança não troca o
   `409`; devolução depois de a janela virar não toca a janela nova.
3. Redis fora: hold, confirmar, no-local e entrar ⇒ `503 SERVICO_INDISPONIVEL`; pagamento ⇒ `503 PAGAMENTO_INDISPONIVEL`;
   nenhuma escrita no banco antes da recusa; desfechos já decididos do Iniciar (`429`, `409`, `422`) não viram `503`.
4. Erro do Redis que não é de conexão (`ReplyError`) e erro de programação continuam `500`, sem os `args` do comando no log.
5. Redis caindo depois da confirmação gravada: a rota responde a reserva confirmada (200) **em até ~3 s a mais**, mesmo
   com a fila de notificações pendurada; a notificação é tentada em segundo plano.
6. Gates `travas.gate`, `ocupacao.gate`, `publicRoutes.gate`, `cobranca.gate` verdes e sem afrouxar; `tenantId` segue em
   toda chave de contador.

## Invariantes

| Invariante | Efeito |
|------------|--------|
| 1 — Isolamento por tenant | Chaves Redis continuam `holdsip:<tenantId>:<hash>` (e o agregado, `holdsip56:<tenantId>:<hash>` na opção (a)); nenhuma consulta nova ao banco. Os rate-limits em memória são por IP, como hoje — por desenho: protegem o lookup do próprio tenant. |
| 2 — Entitlement | Nada muda: as rotas mantêm `comEntitlement`/`comCarveOut`; o `503` vem do serviço, depois do portão (nenhum middleware antes dele toca o Redis). |
| 3 — Superfície pública | **Aperta** (D1) — o quanto, depende da decisão do A1. Fail-closed mantido. Exposição mínima: a mensagem do `503` não cita Redis; o log deixa de imprimir os `args` dos comandos. |

## Resíduos (vão para o roadmap)

- **R1** — Redis **pendurado** (aceita a conexão e não responde): sem `commandTimeout` no store, a requisição espera.
  O `aoCancelar` do cancelar por token também espera a fila; e a notificação cujo prazo estourou se perde se o processo
  reiniciar antes de o Redis voltar.
- **R2** — Rotação por /48 (opções (a) e (b)) ou por /56 e /48 (opção (c)); e o teto de holds simultâneos por
  estabelecimento, que não depende de IP.
- **R3** — Limitadores anônimos do núcleo por `req.ip` (login, esqueci/redefinir senha, onboarding, confirmação, reenvio,
  login e desafio do admin): levar a chave agrupada a `shared/` (eixo core). A rodada 1 desta spec dizia, errado, que eram
  por usuário/tenant (guard A3).
- **R4** — `/onboarding/reenviar` com o Redis fora: `503` com pendente elegível × `202` sem, e o token já rotacionado
  (pré-existente; guard A4).
- **R5** — No-local com o Redis fora: `404` imediato para reserva inexistente × `503` para existente sem prova pelo hash
  (exige o uuid de outra pessoa; aceito, guard A5).
- **R6** — `consumidor:entrar:<email>` sem tenant (decisão da 0023): tentativas num tenant gastam o teto do e-mail em
  todos.
- **R7** — `ReplyError` `LOADING`/`READONLY` segue 500.

## Fora do escopo

- O hold estendido depois de falha do `create` no Stripe (#172) — spec própria.
- Front: o `agendar` mostra a mensagem do servidor para código desconhecido (`format.ts:147-153`), trata `503` como
  passageiro e não repete mutations (`retry: 0`); o painel mostra a mensagem do servidor no toast. Nenhuma mudança.
