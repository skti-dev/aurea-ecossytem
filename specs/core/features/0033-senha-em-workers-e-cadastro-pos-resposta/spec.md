# [0033] Senha fora da thread principal e o cadastro no trabalho de depois da resposta

- Status: concluída (mergeada em `staging` em 2026-10-10; testada no browser em 2026-10-10 — aprovada pelo Augusto em 2026-10-10, escopo inteiro, #205 e #206; critique GO com ajustes, guard NO-GO ⇒ GO com G1–G4, incorporados)
- Tipo: correção (disponibilidade + oráculo de ocupação)
- Eixo: core
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui

> Itens **#206** e **#205** (seção AY) do roadmap. Número: `specs/core/features` termina na `0032` (branch
> `fix/0032-reenvio-e-cadastro-desfazer-e-teto-atomico`, ainda não mergeada), e nenhuma branch aberta tem
> `specs/core/features/0033*` (a `fix/0033-travas-sob-salto-de-relogio` é do eixo `agendamento`). O maior item de
> roadmap em branch aberta é o **#210** (0032): itens novos a partir do **#211**.
> **Sem migration, sem contrato, sem rota nova, sem painel, sem dependência nova.**

## Eixo: por que core

O hash e a conferência de senha (`shared/infra/cripto/`) e o `POST /onboarding` (0006/0027/0032) são do núcleo. Mudam
`shared/infra/cripto/`, os sete serviços que chamam o `bcryptjs` e o `IniciarCadastroService`.

## Problema / motivação

### #206 — o `bcryptjs` engasga o processo

O `bcryptjs` 2.4.3 é JavaScript puro. O assíncrono dele só cede o laço a cada `MAX_EXECUTION_TIME = 100` ms
(`dist/bcrypt.js:714`) via `setImmediate` (`:351-352`); com custo 10, um hash leva ~74 ms — **menos** que o pedaço,
então cada hash é UM bloco contínuo na thread principal. E os `setImmediate` enfileirados antes da fase *check* rodam
todos na mesma volta do laço: N hashes simultâneos viram um bloco de N × 74 ms sem nenhum timer, I/O ou resposta.

Medido nesta máquina (Windows 10, Node 26.10, 4 núcleos, custo 10; script no scratchpad da sessão):

| Cenário | ms/hash | hashes/s | atraso de um `setTimeout(20)` durante uma rajada de 40 |
|---|---|---|---|
| `bcryptjs` na thread principal (hoje) | 74 | 14,3 | **2 778 ms** (o timer só dispara no fim — 1 amostra) |
| `bcryptjs` em pool de 1 worker | — | 14,3 | p50 10,6 / máx 15 ms |
| `bcryptjs` em pool de 2 workers | — | 28,3 | p50 10,4 / máx 18 ms |
| `bcryptjs` em pool de 3 workers | — | 40,5 | p50 10,5 / máx 19 ms |
| `bcrypt` 6 nativo (pool do libuv, 4 threads) | 61,5 | ~54 | — |
| laço ocioso (referência: granularidade do timer no Windows) | — | — | p50 11,0 / máx 21 ms |

Uma rajada de logins (bcrypt em todo ramo desde a 0028; 10/15 min por /64, ×N pelo /56) ou de cadastros para **todo**
`await` das outras rotas — reservas, painel, webhooks — e estica as diferenças de tempo das tarefas de depois da
resposta (o atraso do canário da 0029).

Usos de hoje (todos `import bcrypt from "bcryptjs"`): `shared/infra/cripto/senha.ts:30` (`hashFicticio`),
`AutenticarAssinanteService.ts:56`, `AutenticarAdminService.ts:74`, `RedefinirSenhaService.ts:124`,
`TrocarSenhaService.ts:126,138`, `ConfirmarCadastroService.ts:136`, `IniciarCadastroService.ts:174`.
`UsarCodigoRecuperacaoService` não chama o bcrypt (só o menciona no docblock: o código passa pelo login, que já fez o
`compare`). Fora de `src/`: `scripts/admin.ts` e `prisma/seed.ts` (CLIs, não servem requisição).

### #205 — o freio do `POST /onboarding` descarta pela ocupação

`IniciarCadastroService.execute` (`:118-121`) descarta quando `emVoo.size >= MAX_CADASTROS_EM_ANDAMENTO` (32), e a
tarefa segura a vaga por todo o `processar`: bcrypt **e** o envio aguardado (`:239-246`). A duração da tarefa depende
do segredo: pendente nos limites ⇒ sai em ms; sem pendente ou elegível ⇒ bcrypt + SMTP. Quem ataca enche 31 vagas,
manda o cadastro do e-mail da vítima e depois o de um endereço-canário seu: o e-mail do canário chegar ou não diz se a
tarefa da vítima segurou a vaga — se ela tem cadastro pendente nos limites. É o canal que o `invariantes-guard` da 0029
derrubou três vezes no reenvio e no esqueci-senha, e que o `TarefasPosResposta` fecha: descarte só pelas chegadas,
fila sem teto, envio e desfazer fora da vaga.

## Decisão: pool fixo de `worker_threads` com o próprio `bcryptjs` (e não o `bcrypt` nativo)

| Critério | Pool de workers + `bcryptjs` | `bcrypt` 6 nativo |
|---|---|---|
| Build no Windows/dev | nada a compilar | binário pré-compilado N-API (win32-x64 incluso; conferido: instala e roda no Node 26) |
| Build no deploy | nada | `install` script (`node-gyp-build`): o pnpm 10+ e o npm novo **bloqueiam** script de instalação sem aprovação (o npm desta máquina já avisou); imagem `musl` (Alpine) sem pré-compilado ⇒ compila com toolchain. Deploy ainda "a definir" (`context-map.md` §7) |
| Hashes gravados | a mesma biblioteca, o mesmo `$2a$` — sem rehash, por construção | aceita os `$2a$` do `bcryptjs` (conferido) — compatível, mas é outra implementação |
| `hashFicticio` com o mesmo custo (0028) | a mesma função gera o fictício e confere os reais: mesmo trabalho em todo ramo | idem, se tudo migrar junto |
| Onde roda | pool **dedicado**, tamanho fixo | pool do **libuv** (4 threads), dividido com `dns.lookup` (o `fetch` do envio de e-mail, conexões), `fs`, `zlib` e o `crypto` assíncrono. Uma rajada de logins enfileira o DNS do envio atrás dos hashes — o mesmo canal de tempo, noutro lugar |
| Prioridade | controlável (D3: o que a pessoa espera na frente do trabalho de depois da resposta) | nenhuma: FIFO do libuv |
| Custo por hash | 74 ms | 61,5 ms (~17% mais rápido) |
| Testes que espiam `bcrypt.hash/compare` | trocam o alvo do espião para o ponto único (D2) | idem |

**Escolha: o pool.** O nativo ganha ~17% por hash, e só. Ele troca um gargalo compartilhado (a thread principal) por
outro (o pool do libuv, onde mora o DNS do envio) sem prioridade, traz um passo de build que o deploy ainda indefinido
precisa aprovar e manter, e muda a implementação que confere hashes já gravados. O pool mantém a biblioteca, os hashes
e o custo — só muda a thread — e dá um ponto onde decidir a ordem.

## Resultado esperado (critérios de aceite)

### Ponto único da senha (#206)

- **E1.** Todo hash e toda conferência de senha de `src/` passam por um ponto único em `shared/infra/cripto/`
  (`senhas.gerarHash(senha)` e `senhas.conferir(senha, hash)`), que roda o `bcryptjs` num pool fixo de `worker_threads`.
  Nenhum outro arquivo de `src/` (fora specs) menciona `bcryptjs` nem chama `hash`/`compare`/`hashSync`/`compareSync`
  dele. Gate.
- **E2.** `BCRYPT_CUSTO` segue 10, declarado só em `senha.ts`; o pool recebe o custo dali e todo hash gerado tem custo
  10 (`getRounds`). `scripts/admin.ts` e `prisma/seed.ts` seguem com o literal conferido pelo gate da 0028.
- **E3.** Hashes já gravados continuam válidos sem rehash: um hash gerado pelo `bcryptjs` na thread principal confere no
  pool e vice-versa (teste).
- **E4.** O `hashFicticio` nasce no pool, de `randomBytes(32)`, com o mesmo custo, memorizado por processo (como hoje).
  Os dois logins seguem: `await hashFicticio()` antes da leitura, exatamente uma conferência — `senhas.conferir(senha,
  conta?.senhaHash ?? ficticio)` — em todo ramo, nada de `if`/`throw`/`return` entre eles (gate da 0028, alvo trocado).
- **E5.** A thread principal fica livre durante uma rajada: com o pool, uma rajada de hashes não atrasa um timer além
  da folga do teste (antes: N × 74 ms). Teste automatizado com margem larga + medição antes/depois registrada aqui
  (tabela acima e a de depois, no fechamento).
- **E6.** Duas prioridades no pool: **interativa** (login, troca, redefinição, confirmação — alguém espera a resposta)
  e **de fundo** (o hash do cadastro, depois da resposta). Um worker livre sempre pega a interativa primeiro; dentro de
  cada uma, FIFO — **mas o fundo tem vez garantida**: com as duas filas ocupadas, 1 de cada 4 escolhas vai ao fundo
  (G2 do guard: sem isso, ~14 logins/s sufocam o cadastro). Nenhuma das filas tem teto nem descarta (D3).
- **E7.** Worker que cai (erro ou saída) rejeita só o pedido que estava com ele e é substituído; os pedidos na fila
  seguem. Falha ao gerar o hash ⇒ a requisição falha como falharia hoje (500 no login; log `falha` no cadastro).
  A recriação só acontece com pedido na fila e, em quedas seguidas, com espera em dobro (100 ms … 5 s) — um worker
  que morre ao nascer não vira laço (G4 do guard).
- **E8.** Ocioso, o pool não segura o processo (`unref`); com pedido em voo, segura (`ref`) até responder (A2 da
  crítica). O desligamento (core/0024) não precisa conhecê-lo.

### Cadastro no trabalho de depois da resposta (#205)

- **E9.** O `execute` faz só: normalizar; ler o `User` (o 409 — a única leitura antes da resposta); `disparar` no
  `tarefasCadastro` (um `TarefasPosResposta` próprio, `CONCORRENCIA_POS_RESPOSTA`, rótulo `cadastro:inicio`);
  devolver `{ email }`. Sem `setImmediate`, `emVoo`, `MAX_CADASTROS_EM_ANDAMENTO` no serviço.
- **E10.** Descarte só pelas chegadas: acima de `ADMISSOES_CADASTRO_POR_SEGUNDO = 2 × TAMANHO_POOL_SENHA` pedidos no
  mesmo segundo (G1 do guard — abaixo da vazão garantida ao fundo, ≥ ~3,4/s por worker, com folga para CPU mais lenta, para a fila escoar mesmo sob
  ataque contínuo; com os 50/s do reenvio ela cresceria ~36/s até o OOM). Admitido, sempre roda: cadastros pendurados
  não fazem o seguinte ser descartado — ele espera na fila e roda (o teste do freio de hoje inverte).
- **E11.** O hash da senha é o **primeiro** passo do `processar`, em **todo** ramo — antes da limpeza, da leitura do
  pendente e dos limites (o molde do login da 0028). Assim a tarefa contada custa o mesmo com e sem pendente e nos
  limites ou fora deles; sobra só a diferença de banco (ms), o resíduo que a 0029 aceitou no reenvio.
- **E12.** A tarefa contada é só hash + banco. O envio e o desfazer saem dela por `tarefasCadastro.acompanhar`, fora da
  vaga, no encadeamento do reenvio: `"throttle"` ⇒ `desfazer(…, false)`; rejeição ⇒ log `falha no envio` sem o
  endereço e `desfazer(…, !(e instanceof RedisIndisponivel))`; um desfazer que falha ⇒ log `falha ao desfazer`, uma
  vez, sem segunda tentativa.
- **E13.** O que a 0032 garantiu, intacto: sobrescrita por um `updateMany` com `id`, `tokenHash` lido, teto e
  intervalo no `where`; `count: 0` ⇒ sai; `create` com `ultimoEnvioEm: agora`; `P2002` no `email` ⇒ sai em silêncio;
  desfazer da sobrescrita devolve nome, estabelecimento, senha, token e prazo, e o `envios` só com o destino não
  gasto; **a criação que falha é sempre apagada** (C1 da 0032), gasto ou não.
- **E14.** Resposta idêntica (status, corpo, cabeçalhos) em todo desfecho: sem pendente, nos limites, fora dos limites,
  descartado, fila, Redis/banco/SMTP fora, `P2002`.

### Gates

- **E15.** `core/posResposta.gate.spec.ts`: a lista fechada ganha o `IniciarCadastroService`, **de propósito**, com
  uma forma própria do `execute` (o 409 é a diferença sancionada) tão fechada quanto a dos outros dois: lista de
  permitidos, comando a comando.
- **E16.** `core/onboarding/pendenteTeto.gate.spec.ts`: a trava "envio e desfazer só no `acompanhar`, nunca
  aguardados no `processar`" passa a valer para o cadastro; o comentário que dizia o contrário sai.
- **E17.** `core/auth/senhaSemOraculo.gate.spec.ts` e `core/onboarding/cadastroPendente.gate.spec.ts` (G2): o alvo
  troca de `bcrypt.compare(`/`bcrypt.hash(` para o ponto único, sem afrouxar nenhuma condição. `redefinicaoTeto`
  verde sem edição.
- **E18.** Gate novo do ponto único (E1) e da prioridade (E6), e um que prende o hash como primeiro passo do
  `processar` do cadastro (E11).

## Escopo

- **Dentro:** `shared/infra/cripto/` (pool + ponto único); os seis serviços que chamam o bcrypt; o
  `IniciarCadastroService` no `TarefasPosResposta`; testes que espiam o `bcryptjs`; gates; roadmap e
  `invariantes.md`.
- **Fora:**
  - O desligamento esperar as tarefas de depois da resposta (#202). Registro: o pool **não** precisa entrar no
    `criarDesligamento` — os workers são `unref` e não seguram trabalho que sobreviva ao processo; um hash em voo no
    desligamento é de uma requisição HTTP que o `fecharHttp` já espera, ou de uma tarefa de depois da resposta, que é o
    próprio #202.
  - Mudar `BCRYPT_CUSTO`, rehash, trocar de algoritmo.
  - `scripts/admin.ts` e `prisma/seed.ts` (CLIs).
  - Teto/prioridade para a admissão do `TarefasPosResposta` (#203) e a cota do provedor de e-mail (#207).
  - O intervalo da criação numa queda do SMTP (#209) e a extração do `P2002` (#210).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** nada muda de escopo. O pool não lê nem grava banco; recebe senha e hash e devolve hash ou
  booleano. `CadastroPendente` segue sem `tenantId` (anterior ao tenant, 0027).
- **Entitlement:** não se aplica (núcleo, sem recurso de módulo).
- **Superfície pública endurecida:** borda intocada (rate-limit por rede, zod, honeypot). O `POST /onboarding` passa
  a ter o freio que descarta só pelas chegadas (fecha o canal do #205) e a mesma forma do reenvio/esqueci-senha. Os
  logins continuam com o mesmo trabalho caro em todo ramo (0028), agora fora da thread principal, e a prioridade
  interativa tira do tempo do login o trabalho de fundo do cadastro.

## Impacto por app

- **api:** `shared/infra/cripto/`, sete serviços, testes, gates. **contracts, painel, agendar, ui:** nada.

## Contratos de API envolvidos

Nenhum muda. `POST /onboarding` segue `202 { email }` ou `409 EMAIL_IN_USE`.

## Notificações (WhatsApp / e-mail)

Nenhuma nova.

## Riscos / questões em aberto

- **R1. Filas sem teto, e onde a memória mora.** Nenhuma fila descarta (descartar pela ocupação seria o canal do #205
  de volta, agora no pool). A fila de fundo do pool fica ≤ `CONCORRENCIA_POS_RESPOSTA` (8): cada tarefa do cadastro
  aguarda o próprio hash. O acúmulo possível é a `fila` do `tarefasCadastro`, e ele escoa porque a admissão (E10)
  fica abaixo da vazão garantida ao fundo (E6) — sob ataque contínuo, a fila fica limitada a poucos segundos de
  admissões, não ao tempo do ataque (G1/G2 do guard, A6 da crítica). A fila interativa é limitada pelos limitadores
  por rede dos logins e por quem tem sessão/token. Novo item **#211**: medir em produção a vazão real do pool e a
  `naFila` do cadastro, e reavaliar `2 × TAMANHO_POOL_SENHA` e `INTERATIVAS_POR_FUNDO`. G5 do guard: em 1 vCPU sob
  rajada de logins, com o hash acima de ~125 ms, o fundo garantido cai abaixo de 2/s e a fila cresce devagar (~0,3/s,
  ~1 MB/h) — capacidade, não segredo. Se preciso, a admissão segue a vazão medida por constante de configuração,
  nunca pela ocupação.
- **R2. Logins em rajada atrasam o trabalho de fundo, sem sufocá-lo.** Com a interativa cheia, o fundo leva 1 de
  cada 4 hashes: o e-mail de cadastro atrasa, não para. Os logins têm o mesmo custo em todo ramo, então o atraso não
  carrega segredo; é capacidade.
- **R2b. Cadastros legítimos descartados sob ataque.** Acima de `2 × TAMANHO_POOL_SENHA`/s por processo, o pedido sai
  `202` sem e-mail (o #203, com um limiar menor). Quem não recebe usa o reenvio. Negação, não oráculo: o descarte só
  conta chegadas.
- **R3. Canal de ocupação do pool entre rotas.** A fila de fundo é compartilhada só pelo cadastro, e o hash do
  cadastro roda em todo ramo (E11): a ocupação não depende do pendente. A interativa é de quem já espera a própria
  resposta (custo igual em todo ramo no login; troca/redefinição/confirmação exigem sessão ou token).
- **R4. Tamanho do pool.** `max(1, min(4, availableParallelism() − 1))` — deixa um núcleo à thread principal. Com uma
  instância por máquina pequena (1–2 vCPU), 1 worker: a mesma vazão de hoje, mas sem travar o laço.
- **R5. Teste de tempo.** O teste do E5 mede o laço com margem larga (o bloco de hoje é ≥ 6 × 74 ms); em máquina
  muito carregada pode oscilar. A medição de verdade fica nas tabelas desta spec.

## Fechamento (medição de depois, D16)

Mesma máquina e mesmo método da tabela de antes (Windows 10, Node 26.10, 4 núcleos, custo 10; rajada de 40 hashes e um
`setTimeout(20)` em cadeia durante ela), agora sobre o `senha.ts` real compilado (`dist/`), com o pool aquecido:

| Cenário | workers | hashes/s | atraso de um `setTimeout(20)` durante a rajada |
|---|---|---|---|
| antes: `bcryptjs` na thread principal | — | 14,3 | **2 778 ms** (1 amostra: o timer só dispara no fim) |
| depois: `senhas.gerarHash` no pool | 3 | **37,6** | p50 **9** / máx **16 ms** (38 amostras) |
| laço ocioso (referência) | — | — | p50 11,0 / máx 21 ms |

A thread principal fica no nível do laço ocioso durante a rajada, e a vazão sobe ~2,6× (3 workers). O teste
automatizado do E5 (6 hashes, intervalo máximo < 150 ms) passa com o pool e fica vermelho com o `bcryptjs` na thread
principal (medido: 520 ms). O `dist/` acha o `bcryptjs` pelo worker por `eval` e o processo sai sozinho com o pool ocioso.

Mutações conferidas, todas vermelhas nos gates: serviço importando `bcryptjs`; worker usando o custo da mensagem; fila
com teto que rejeita; `proximo()` com prioridade estrita; cadastro com prioridade interativa; freio por ocupação de
volta ao cadastro; envio do cadastro aguardado no `processar`; hash fora do primeiro passo; admissão do cadastro nos
50/s; conferência do login só num ramo.
