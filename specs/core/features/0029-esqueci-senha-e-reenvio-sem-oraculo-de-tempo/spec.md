# [0029] Esqueci-senha e reenvio sem oráculo de tempo

- Status: concluída (aprovada em 2026-10-07 — rodada 4: critique GO com ajustes C1–C13, guard GO com ajustes após 4 passadas, todos incorporados; testada no browser e mergeada em `staging` em 2026-10-07)
- Tipo: correção (segurança — enumeração de conta / cadastro pendente pelo tempo de resposta)
- Eixo: core
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui

> Itens **#198** e **#199** do roadmap (seção AX), resíduos medidos na `core/0028` (D8 da 0028) e deixados fora dela
> para não inchar o login. A 0028 está mergeada em `staging` (`bd32322`). Número: nenhuma branch aberta tem
> `specs/core/features/0029-*` (as `*/0029-*` … `*/0037-*` abertas são do eixo `module:agendamento`). Branch
> `fix/0029-esqueci-senha-e-reenvio-sem-oraculo-de-tempo`, saindo de `staging`. **Sem migration, sem contrato, sem
> painel, sem rota nova.** Itens novos do roadmap a partir do **#201**, seção **AY**.
>
> **Rodada 2** (2026-10-07): incorpora o `invariantes-guard` (NO-GO na invariante 3 por V1 — o freio que DESCARTA vira
> oráculo pelo e-mail de um canário; G1–G4) e o `spec-critique` (GO com ajustes, C1–C13). Muda: o freio vira
> **concorrência 32 + fila FIFO limitada** (D4, G1), o que também conserta o mesmo canal no `POST /onboarding` da 0027;
> o gate passa a ser uma **lista de comandos permitidos** antes do `disparar` (D6, G4/C3/C4); os testes de freio penduram
> no primeiro passo da tarefa e as vagas independentes são provadas no unitário (D7/E6, C1/C2/C5/C6); resíduos V2 e V3
> declarados (#203, #204).
>
> **Rodada 3** (2026-10-07): a re-verificação do guard deu NO-GO de novo — a fila só move o limite (1024 reenvios
> baratos enchem a fila e o descarte do canário volta a depender da vítima). O freio passa a **admitir só pelas
> chegadas** (50/s por rota, decidido antes do trabalho) e a **tarefa contada fica só de banco** (o envio sai da vaga);
> o gate prende também os argumentos do `disparar` e a assinatura do `execute` (D4, D6, E6).
>
> **Rodada 4** (2026-10-07): a 3ª re-verificação deu NO-GO — o teto físico da fila era alcançável sem degradar o banco:
> o `bcryptjs` do cadastro roda na thread principal (~13 hashes/s), uma rajada de cadastros engasga o laço de eventos
> e estica a diferença de um `await` para segundos. Fica: **nenhuma decisão pela ocupação** (descarte só pelas
> chegadas, fila sem teto, memória limitada por admissões × engasgo — números no D4); concorrência 8; o
> `POST /onboarding` **não migra** (volta o escopo a #198/#199; o freio dele e o bcrypt na thread principal vão a
> #205/#206); gate proíbe qualquer leitura de ocupação no descarte e prende o construtor; resíduo #207 (cota/sockets
> do SES compartilhados).

## Eixo: por que core

`POST /auth/senha/esquecida` (0007) e `POST /onboarding/reenviar` (0006) são rotas anônimas do núcleo. Nenhum módulo é
tocado.

## Problema / motivação

As duas rotas já respondem `202 {}` em todo desfecho (status e corpo), e as duas já tiram o **envio** da resposta. O
que sobra é **banco aguardado a mais** num só dos ramos, antes da resposta:

- **Esqueci-senha** — `SolicitarRedefinicaoSenhaService.ts`: sem conta, `deleteMany` (limpeza) + `user.findUnique` e
  sai (`:58-69`). Com conta, `+tokenRedefinicaoSenha.findUnique` (`:71-74`) e, quando envia, `+upsert` (`:89-104`),
  tudo antes do `202` da rota (`auth/routes.ts:83-89`).
- **Reenvio** — `ReenviarConfirmacaoService.ts`: sem pendente (ou fora dos limites), um `findUnique` e sai
  (`:67-80`); com pendente elegível, `+updateMany` da rotação aguardado (`:91-105`) antes do `202`
  (`onboarding/routes.ts:113-119`). O envio e o desfazer já rodam num `setImmediate` (`:107-129`).

Medido na 0028 (Postgres local, serviços reais, medianas):

| Ramo | Antes |
|---|---|
| esqueci — sem conta | 2,5 ms |
| esqueci — conta, no intervalo/teto | 3,7 ms |
| esqueci — conta, envia | 5,6 ms |
| reenvio — sem pendente | 1,5 ms |
| reenvio — pendente elegível | 3,0 ms |

O sinal é pequeno (1–3 ms), mas é um oráculo alcançável **sem segredo**: o esqueci-senha conta que o `User` existe (o
`409` do cadastro já conta — E27 —, então o ganho de quem ataca é pequeno; no ramo "envia", a vítima ainda recebe o
e-mail), e o reenvio conta que **o e-mail tem cadastro pendente** — exatamente o que a `core/0027` (#188) passou a
esconder no `POST /onboarding`. Hoje o `invariantes.md` declara os dois como resíduos (seção 3, 0026 e 0028).

## Resultado esperado

Nas duas rotas, **nada** do que varia com a existência da conta/do pendente roda antes da resposta: a resposta não
depende de consulta nenhuma. Medidos de novo, os ramos ficam indistinguíveis (critério E9). Nenhum teto é afrouxado e
a ordem interna que protege o orçamento por destino da vítima é a mesma.

## Decisões

- **D1 — O conserto é tirar o trabalho da resposta, não igualar o trabalho dos ramos.** Comparação com o número:

  | | (A) tudo depois da resposta | (B) igualar os ramos |
  |---|---|---|
  | Banco antes do `202` | **0 consultas** em todo ramo | esqueci: limpeza + `user` + `token` + escrita **em todo ramo** (≥ 5,6 ms, o pior ramo vira o de todos); reenvio: leitura + `updateMany` em todo ramo (≥ 3,0 ms) |
  | O que sobra de sinal | nenhum na resposta (a resposta não espera nada) | escrita fictícia que casa 0 linha × 1 linha (WAL, trava de linha), índice que acha × não acha (D6 da 0028); no esqueci não existe `upsert` fictício sem conta — teria de virar escrita numa tabela que não é a do token |
  | Carga do tráfego anônimo | igual à de hoje (só que depois) | +1 escrita por pedido sem conta |
  | Banco fora | `202` (D5) | `500` igual nos ramos |

  (B) só é a saída certa quando a resposta **precisa** do resultado — o login (0028) devolve `200` × `401`, então lá
  igualar foi o único caminho. Aqui a resposta é `202 {}` incondicional: não depende de nada que o trabalho produza.
  Fica **(A)**, no molde do `POST /onboarding` da 0027 (D5 de lá): `setImmediate` (depois da escrita da resposta, não
  numa microtarefa) + `Promise.resolve().then(...)` (nem `throw` síncrono escapa do `.catch`) + freio + log com
  `semDestino`.

- **D2 — Esqueci-senha: tudo vai junto, inclusive a limpeza e a leitura do `User`.** A limpeza oportunista estava antes
  do desvio para que o ramo "sem conta" também a pagasse (A5 da 0006/0007). Sem trabalho nenhum antes da resposta, a
  posição perde o objeto de timing; ela continua sendo **o primeiro passo da tarefa** (roda a cada pedido aceito, como
  hoje). Dentro da tarefa a ordem é a de hoje, sem mudar uma linha da lógica: limpeza → `user.findUnique` → sem conta,
  sai → `token.findUnique` → **intervalo e teto por conta (`SEGUNDOS_ENTRE_ENVIOS`, `MAX_ENVIOS_REDEFINICAO`) antes do
  `upsert` e antes do envio** (a ordem que impede requisições barradas de gastar o teto por destino da vítima; o
  comentário do serviço fica) → `upsert` (incrementa, nunca recria — A1 da 0006) → envio.
  - O envio continua **fora** da parte contada (D4): ao fim da tarefa, depois do `upsert`, a cadeia do envio é
    disparada e registrada por `acompanhar`, com a falha logada pelo `semDestino` (hoje é um `void` solto depois do
    `upsert` — mesma coisa, agora acompanhada). Falha do envio continua não desfazendo nada (comportamento de hoje;
    resíduo #201).

- **D3 — Reenvio: tudo vai junto, inclusive a leitura do pendente.** A leitura `cadastroPendente.findUnique` é a mesma
  consulta nos dois ramos, mas ainda varia (índice acha × não acha, linha serializada × nada — D6 da 0028) e, mantida
  antes, deixaria o `500` do banco fora na resposta. Dentro da tarefa a lógica é a de hoje, sem mudar uma linha:
  - **Rotação condicional `where: { id, tokenHash: antes.tokenHash }`** — continua valendo: dois reenvios simultâneos
    leem o mesmo token, um rotaciona (`count: 1`), o outro casa 0 linha e sai sem enviar; um pendente que sumiu no meio
    (confirmação/descarte) dá `count: 0`, não `P2025`.
  - **Desfazer amarrado ao token NOVO** (`where: { id, tokenHash: tokenHashNovo }`) — continua valendo: um recadastro
    ou reenvio posterior não é desfeito.
  - O envio, que hoje mora num `setImmediate` próprio **dentro** do serviço, vira a cadeia disparada ao fim da tarefa
    (D4: `void Promise.resolve().then(envio)` registrada por `acompanhar`, sem `setImmediate` no serviço — a tarefa já
    roda depois da resposta). A parte contada é leitura → limites → rotação; a cadeia é envio → (throttle/erro)
    desfazer.
  - **Uma diferença, de propósito (C13):** hoje um `desfazer` que falha depois de um `"throttle"` cai no `.catch` de
    "falha no envio" e tenta desfazer **de novo**. Depois, a falha do desfazer é logada uma vez como `"[cadastro:reenvio]
    falha ao desfazer"`, sem segunda tentativa (a segunda casaria a mesma linha com o mesmo erro).

- **D4 — Freio: o descarte depende só das chegadas; nada decide pela ocupação** (rodada 4). Novo
  `shared/infra/posResposta/tarefasPosResposta.ts`, classe `TarefasPosResposta({ admissoesPorSegundo, concorrencia,
  rotulo })`:
  - `disparar(trabalho, descreverFalha)` — **síncrono**, decidido antes de qualquer trabalho e **só** pelo número de
    pedidos que chegaram nesta janela de 1 s (contador da rota no processo): acima de `admissoesPorSegundo`, descarta
    e loga — **uma vez por janela**, no primeiro descarte dela — `[<rotulo>] freio cheio (<n>/s) — descartando nesta
    janela`, sem destino (a contagem fica em `estado().descartados`; um log por pedido viraria amplificador de log). Admitido, **sempre** roda: começa (em
    `setImmediate` + `Promise.resolve().then`) se houver vaga de concorrência, senão espera numa fila FIFO **sem teto
    por ocupação**. A falha é logada com a linha de `descreverFalha` (o mecanismo nunca vê o e-mail), num `try` (C12).
  - `acompanhar(promessa)` — registra a cadeia do envio (fora das vagas) só para `aguardarParaTestes`.
  - `aguardarParaTestes()`, `reiniciarParaTestes()`, `estado()` → `{ emAndamento, naFila, descartados }`.

  **Por que nenhuma decisão pela ocupação (V1 do guard, rodadas 1–3).** A ocupação (vagas presas, fila cheia) é função
  da duração das tarefas, e a duração é função do segredo — e o atacante consegue **esticar** essa diferença:
  - rodada 1 (descarte com 32 vagas): vagas presas por reenvios de pendentes próprios elegíveis (presas pelo SMTP) + o
    reenvio da vítima + um canário — o e-mail do canário chega ou não conforme a vítima tem pendente;
  - rodada 2 (fila com teto 1024): 1024 reenvios baratos enchem a fila, mesma montagem;
  - rodada 3 (admissão por chegadas, mas teto físico da fila): uma rajada de `POST /onboarding` com e-mails novos põe
    o `bcryptjs` (JavaScript puro, na thread principal, ~13 hashes/s no processo) para engasgar o laço de eventos —
    cada `await` das outras rotas passa a custar segundos, a diferença de **um** `await` a mais (com pendente/conta)
    vira segundos de vaga presa, e a fila enche sem o banco degradar.

  Com descarte só por chegadas e fila sem teto, o pedido do canário é admitido ou descartado pelo **mesmo** critério
  exista ou não a conta/o pendente da vítima, e uma vez admitido **roda** — o máximo que a duração da tarefa da vítima
  pode fazer é **atrasá-lo** (resíduo aceito abaixo).

  **A fila sem teto não é memória sem limite.** Ela só cresce enquanto as tarefas escoam menos que as admissões, e as
  admissões são ≤ 50/s por rota: o pior caso é 50 entradas/s × a duração do engasgo. Cada entrada é uma closure com o
  e-mail normalizado (~0,3 KB): um engasgo de 10 min empilha ~30 000 entradas (~9 MB) por rota; uma hora, ~54 MB. Não
  há senha nem token na fila (o token é gerado dentro da tarefa). E o engasgo não se sustenta de graça: o do bcrypt
  depende de manter uma rajada de pedidos que fazem hash contra os limitadores — o mais barato é o **login** (desde a
  0028, bcrypt em todo ramo; 10/15 min por /64 e 40/15 min por /56 = 160/h por /56, ~8× o cadastro) —, e o banco fora
  faz as tarefas falharem rápido (escoam). Encher a fila a 50/s pelo esqueci custa ~9 000 blocos /56 por hora.

  **A tarefa contada é só de banco; o envio sai dela.** Igual a hoje nas duas rotas (esqueci: `void` depois do
  `upsert`; reenvio: `setImmediate` próprio depois da rotação) — só que registrado por `acompanhar`. Envios em voo:
  ≤ um por tarefa admitida (≤ 50/s), com os tetos por conta e por destino valendo dentro da tarefa, como hoje.

  **Concorrência 8 por rota** (não 32): a tarefa é só de banco, e 8 cabe no pool do Prisma sem disputar todas as
  conexões com as outras rotas. Duas instâncias (esqueci, reenvio), **50 admissões/s** cada. **Por que uma por rota:**
  uma rajada de reenvios (o pedido mais barato) não gasta as admissões do esqueci-senha, e vice-versa. **Custo de
  esgotar a admissão** (negação, não oráculo): 50 pedidos/s = 180 000/h por processo contra 5/h por /64 e 20/h por /56
  nos limitadores — ~9 000 blocos /56 por hora (#203). **Por que não o `LimiteEmVoo`**
  (`modules/agendamento/services/consumidor/semaforo.ts`): mora num módulo, descarta pela ocupação e começa o trabalho
  de forma síncrona até o primeiro `await` (`semaforo.ts:32-41`) — antes da resposta.

  **O `POST /onboarding` (0027) NÃO migra** (rodada 4 — era escopo a mais, e trazia o bcrypt para dentro do problema).
  O freio dele descarta pela ocupação (o mesmo V1) e o `bcryptjs` na thread principal é o que engasga o processo: os
  dois vão ao roadmap (#205, #206) para uma spec própria (bcrypt fora da thread principal + o mesmo mecanismo).

  **Descartado** ⇒ nada roda por esse pedido (nem a limpeza, nem leitura, nem escrita, nem envio), log sem destino, e
  a rota responde o mesmo `202 {}`.

  **Resíduo aceito — atraso do canário.** Admitido, um pedido só pode **atrasar**:
  - **reenvio (#199):** pelo tempo a mais da **rotação** de um pendente elegível — no máximo ~5 por pendente
    (`MAX_ENVIOS_CONFIRMACAO`, 60 s de intervalo); fora dos limites, o ramo com pendente faz a mesma leitura única do
    ramo sem pendente (`ReenviarConfirmacaoService.ts:67-80`). ms com o processo saudável, segundos com o engasgo.
  - **esqueci-senha (#198):** **acumula** — com conta, todo pedido (até no intervalo/teto) paga um `await` a mais (o
    `token.findUnique`); muitos pedidos para o e-mail da vítima, com o processo engasgado (vazão das 8 vagas < 50/s),
    somam dezenas de segundos de atraso no canário por minuto de ataque. **Aceito só porque o dado vazado é "o `User`
    existe", que o `409` do `POST /onboarding` já entrega (E27, decisão declarada).**

  Em ambos o sinal é a hora de chegada de um e-mail (jitter de segundos), e exige sustentar o engasgo (#206). Fechá-lo
  de vez é o #206.

- **D5 — Banco fora deixa de aparecer na resposta.** Hoje, com o Postgres fora, as duas rotas respondem `500` (igual nos
  ramos, logo não é oráculo). Depois, respondem `202 {}` e a falha vai ao log (`semDestino`). Mudança consciente, a
  mesma da 0027 no `POST /onboarding`: a tela do painel diz "se houver conta, enviamos" e a pessoa tenta de novo; a
  alternativa (manter uma consulta antes só para devolver `500`) reabriria o D6 da 0028. Nenhum `AppError` sai dos dois
  serviços (como hoje).

- **D6 — Gate `core/posResposta.gate.spec.ts`** (varredura de fonte sem comentários; o corpo do método extraído casando
  chaves, como o `chamadas()` do `senhaSemOraculo.gate.spec.ts:56-70`; o método ancorado em `/\basync\s+execute\s*\(/`,
  porque o arquivo também tem `this.email.execute(`):
  - **Lista fechada** dos arquivos sob `src/` (fora `.spec.`) que importam `posResposta/tarefasPosResposta`:
    `SolicitarRedefinicaoSenhaService` e `ReenviarConfirmacaoService`. Anti-vacuidade: o varredor acha os dois e um
    `execute` em cada.
  - **Assinatura** `async execute(<id>: string)` sem valor padrão (um padrão rodaria antes do corpo); **construtor**
    só com propriedades de parâmetro (`@inject(...) private readonly ...`) e corpo vazio — ele roda no
    `container.resolve`, antes do `execute`.
  - No `execute`, **antes** do `disparar`, **só** `const <x> = <ident>.trim().toLowerCase();` (lista de permitidos — um
    `this.algo()` sem `await`, um `prisma` importado, um `void …` derrubam o gate); **exatamente um** `.disparar(`, com
    os argumentos presos (`() => this.processar(<id>)` e `(e) => semDestino(e, <id>)` — são avaliados de forma
    síncrona); depois dele, nada.
  - Nenhum `setImmediate` nos dois serviços (só o mecanismo agenda); o mecanismo contém `setImmediate(` e
    `Promise.resolve()`.
  - **O descarte lê só o contador de chegadas**: `descartar(` tem **uma** chamada no mecanismo, dentro do `disparar`,
    sob a condição literal `this.chegadas > this.o.admissoesPorSegundo`; o `disparar` não menciona `emAndamento`,
    `fila`, `estado`, `naFila`, `.size` nem `.length`; `entrar` e `comecar` têm forma fixa (`entrar`: vaga ⇒ `comecar`,
    senão `fila.push`; `comecar` sempre chama `t.trabalho`), sem `return` antecipado; a fila não tem comparação de
    tamanho em lugar nenhum. Regex com espaços normalizados e vírgula final opcional (o formatador quebra linhas).
  - As duas rotas: `await container.resolve(<Serviço>).execute(input.email);` seguido **imediatamente** de
    `res.status(202).json({});`.

- **D7 — Testes que mudam de asserção, e por quê.**
  - `senha.http.spec.ts` "RESPONDE ANTES do envio terminar" (`:245`) — continua, mas o envio agora começa num
    `setImmediate` depois de limpeza/leituras/`upsert`: antes do `liberar!()` entra `await vi.waitFor(() =>
    expect(liberar).not.toBeNull())` (C5). Ganha um irmão mais forte: a resposta sai antes de **qualquer** chamada ao
    Prisma (ordem medida no servidor com espião em `ServerResponse.prototype.end`, como o teste do reenvio da 0026).
  - `senha.http.spec.ts` "sem conta" (`:225`), "teto por conta" (`:281`), "intervalo" (`:294`), "teto por DESTINO"
    (`:310`, hoje espera 20 ms no relógio), "`envios` INCREMENTADO" (`:325`), "INVARIANTE 1" (`:340`) e o "o PEDIDO do
    link não muda" do `[0008 · #45]` — passam a **esperar a tarefa** (`tarefasRedefinicao.aguardarParaTestes()`) antes
    de afirmar. Sem isso, as negativas passam no vazio e as positivas caem (C7).
  - `onboarding.http.spec.ts` "envio que nunca termina: a resposta sai antes, **com a rotação já gravada**" (`:1005`) —
    vira "a resposta sai antes da rotação; a rotação acontece depois", esperando com `vi.waitFor(() =>
    expect(updateMany).toHaveBeenCalledTimes(1))`, **não** com `esperarEnvio` (a tarefa fica pendurada para sempre, C6).
  - `onboarding.http.spec.ts` "a resposta sai ANTES de o envio começar" (`:1015`) — ordem de `["resposta","envio"]` para
    `["resposta","leitura","rotação","envio"]`.
  - `onboarding.http.spec.ts` "falha do banco na rotação" (`:1049`) e o bloco "nunca diferencia desfechos" — esperam a
    tarefa (`esperarEnvio` passa a aguardar também `tarefasReenvio`) antes de afirmar; nos casos sequenciais de E3, a
    tarefa do pedido anterior é esperada antes de trocar o mock (C11).
  - Os testes do `POST /onboarding` (0027), inclusive o de freio (`:764`), **não mudam** — o cadastro não migra.
  - O `beforeEach` dos dois arquivos espera (com o `Promise.race` de 1 s da 0027) e reinicia os freios das suas rotas.
  - Rótulos de log procurados pelos testes e mantidos: `[cadastro:inicio] falha` (`:725`), `[cadastro:reenvio] falha no
    envio` (`:975`, `:989`), `[cadastro:reenvio] falha ao rotacionar` (`:1057`). Nenhum teste procura
    `[senha:redefinicao] falha no envio`; o genérico `[senha:redefinicao] falha` do mecanismo o substitui.
- **D8 — Varredura das rotas anônimas do núcleo depois da mudança** (a tabela da 0028, atualizada):

  | Rota | Desvio por existência antes da resposta | Exige segredo antes do desvio? | Veredito |
  |---|---|---|---|
  | `POST /auth/login` | nenhum desde a 0028 (mesmas leituras + `compare` em todo ramo) | — | não é oráculo (resta o D6 da 0028: índice acha × não acha, < 0,5 ms) |
  | `POST /admin/login` | idem | — | idem |
  | `POST /auth/senha/esquecida` | **nenhum: zero consultas antes do `202`** (esta spec) | — | **consertado (#198)** |
  | `POST /auth/senha/redefinir` | `bcrypt.hash` + transação só com token válido | **sim** (token de 256 bits) | não é oráculo |
  | `POST /onboarding` | só o `409` (E27, declarado) | não | o `409` é o oráculo aceito; o freio por ocupação é o #205 (canal por e-mail do canário, não pela resposta) |
  | `POST /onboarding/confirmar` | Redis + `compare` + transação só com token válido | **sim** | não é oráculo |
  | `POST /onboarding/descartar` | um `deleteMany` por `tokenHash` em todo caso | — | não é oráculo |
  | `POST /onboarding/reenviar` | **nenhum: zero consultas antes do `202`** (esta spec) | — | **consertado (#199)** |
  | `POST /admin/login/totp`, `/admin/totp/ativar`, `/admin/login/recuperacao` | só com `desafioToken` válido | **sim** | não é oráculo |
  | `POST /auth/logout` | nenhum | — | não é oráculo |
  | `/webhooks/stripe`, `/webhooks/stripe-connect` | assinatura do Stripe antes de tudo | **sim** | não é oráculo |

  A implementação reconfere a tabela contra o código (T7) e grava o resultado nas notas. **Resíduo declarado (não é
  desvio na resposta):** o trabalho de depois roda no mesmo processo, então uma rajada com contas existentes aumenta a
  carga e, em tese, a latência de **outras** requisições concorrentes — sinal de carga, não da resposta do pedido, que
  exige controlar a concorrência do servidor e é limitado pelos freios (D4) e pelos limitadores por rede. Mesmo
  resíduo aceito na 0027.

- **D9 — Medição antes × depois, fora da suíte.** O script da 0028 (D8 de lá), adaptado: serviços reais contra o
  Postgres local numa transação desfeita, `EnviarEmailService` trocado por um falso, 5 aquecimentos + N=60 intercaladas
  por ramo, `hrtime` em volta do `execute` **e** a tarefa aguardada (fora do relógio) entre amostras. Não é commitado
  (menciona `cadastroPendente` — cairia no `cadastroPendente.gate`); vai transcrito nas notas, com os números. Nenhum
  teste de tempo na CI.

## Critérios de aceite

- **E1 — Esqueci-senha: nada antes da resposta.** Com espiões no Prisma (`deleteMany`, `user.findUnique`,
  `tokenRedefinicaoSenha.findUnique`, `upsert`) e no `EnviarEmailService.execute`, e com o `ServerResponse.end`
  espionado: a resposta vem antes de **todas** as chamadas, nos ramos sem conta, com conta no intervalo, com conta no
  teto e com conta que envia.
- **E2 — Reenvio: nada antes da resposta.** Idem com `cadastroPendente.findUnique`, `updateMany` e o envio: ordem
  `["resposta", "leitura", "rotação", "envio"]` com pendente elegível; `["resposta", "leitura"]` sem pendente.
- **E3 — Resposta idêntica** (status, corpo e **o conjunto de cabeçalhos**, fora `date`/`etag`/limitadores que variam
  pelo contador) nas duas rotas entre: sem conta/pendente × com conta/pendente elegível × no intervalo × no teto × com
  o Redis fora (teto por destino lança `RedisIndisponivel`) × com o banco falhando na escrita (`upsert`/`updateMany`
  rejeitam) × com o banco falhando na leitura (D5). Todos `202 {}`.
- **E4 — Os tetos continuam.** Esqueci: no intervalo ou no teto por conta, **nem `upsert` nem `EnviarEmailService`**
  são chamados (o contador por destino da vítima não é tocado); `envios` é incrementado, nunca recriado; o `tenantId`
  gravado vem do `User`. Reenvio: limites (`SEGUNDOS_ENTRE_ENVIOS`, `MAX_ENVIOS_CONFIRMACAO`, vencido) saem em
  silêncio sem escrever. Limitadores por rede (/64 + /56) intactos (`limitadoresAnonimos.gate` verde sem mudança).
- **E5 — Concorrência do reenvio.** Rotação condicional ao token lido e desfazer pelo token novo, com as asserções de
  hoje (`where` exatos) — são elas que seguram a concorrência de verdade (o banco aplica o `where`). Com o mock, dois
  reenvios simultâneos (`updateMany` → `count: 1`, depois `count: 0`) ⇒ **um** envio só: prova só que o código respeita
  o `count` (C11).
- **E6 — Freio.** Unitário (T1), com relógio falso: com `admissoesPorSegundo = 3`, o 4º pedido na mesma janela é
  descartado sem rodar (`freio cheio` no log, `descartados = 1`) e um pedido na janela seguinte é admitido; **a decisão
  é a mesma com as tarefas da frente penduradas ou já resolvidas, e com 0 ou 500 na fila** (o teste das rodadas 2–3 do
  guard); com concorrência 2, os admitidos além de 2 esperam e **todos** rodam em ordem FIFO quando as vagas abrem
  (nenhum admitido é descartado, por maior que seja a fila); a cadeia de `acompanhar` não ocupa vaga; duas instâncias
  não dividem admissões nem vagas. HTTP (esqueci, T4): com 8 tarefas penduradas no **primeiro passo**
  (`tokenRedefinicaoSenha.deleteMany` numa promessa que não resolve, `zerarLimitadores()` a cada volta), o 9º responde
  `202 {}` igual e **não** chama `deleteMany` nem `user.findUnique` enquanto espera; ao resolver uma, ele roda (C1).
  HTTP (reenvio, T6): idem com a leitura pendurada; e o envio pendurado **não** segura vaga.
- **E7 — Logs sem destino.** Toda falha da tarefa (banco, Redis, SMTP com o endereço na mensagem) é logada pelo
  `semDestino`; nenhum argumento de `console.warn` contém o endereço, em caixa nenhuma.
- **E8 — Gate** `core/posResposta.gate.spec.ts` (D6) verde, e vermelho quando se recoloca um `await this.prisma…`
  antes do `disparar` em qualquer dos dois serviços (conferido à mão, sem commitar a quebra). Gates existentes
  verdes sem afrouxar: `limitadoresAnonimos`, `senhaAlterada`, `senhaSemOraculo`, admin `routes`, `cadastroPendente`,
  `publicRoutes`, travas, ocupação, `pagamentoWriters`, workers, desligamento, `commandTimeout`,
  `notificacoesPosCommit`.
- **E9 — Medição** (D9) nas notas: depois da mudança, as medianas dos ramos de cada rota a menos de 0,2 ms umas das
  outras, com p10 sobrepostos.

## Invariantes

- **Isolamento por tenant:** o `tenantId` do token de redefinição continua vindo do `User` lido no servidor (E4); o
  pendente não tem tenant (nasce na confirmação). Nada novo lê ou grava fora disso.
- **Entitlement:** não se aplica — rotas de conta/cadastro, fora do portão por desenho (seção 2 do `invariantes.md`).
- **Superfície pública endurecida:** é o objeto da spec. Fecha o oráculo de tempo das duas rotas sem afrouxar
  limitador (/64 + /56 da 0026), teto por conta (`MAX_ENVIOS_REDEFINICAO`, `MAX_ENVIOS_CONFIRMACAO`,
  `SEGUNDOS_ENTRE_ENVIOS`) nem teto por destino, e põe um freio por rota no trabalho de depois que descarta só pelas chegadas (D4).

## Impacto por app

- **api:** os dois serviços, o mecanismo novo, um gate novo, os testes de `senha.http.spec.ts` e
  `onboarding.http.spec.ts` (só o bloco do reenvio). O `IniciarCadastroService` não é tocado.
- **contracts / painel / agendar / ui:** nada. Sem migration.

## Contratos de API envolvidos

Nenhum muda. `POST /auth/senha/esquecida` e `POST /onboarding/reenviar` seguem `202 {}`; muda só que o `500` do banco
fora vira `202` (D5).

## Notificações

Os mesmos e-mails, com o mesmo conteúdo. Só o momento: o `upsert`/a rotação passam a acontecer depois da resposta,
milissegundos depois.

## Fora do escopo

- Desfazer no esqueci-senha quando o envio não sai (#201).
- O desligamento esperar as tarefas de depois da resposta (#202).
- Teto por conta do esqueci-senha à prova de corrida (#204).
- O freio do `POST /onboarding` (0027) e o `bcryptjs` na thread principal (#205, #206).
- Login do assinante sem normalizar o e-mail (#200).

## Resíduos (vão ao roadmap, seção AY)

- **#201 — Esqueci-senha sem desfazer quando o envio não sai.** Com o Redis fora (teto por destino) ou o SMTP
  recusando, o `upsert` já rotacionou o token — o link que está na caixa da pessoa morre — e gastou um dos
  `MAX_ENVIOS_REDEFINICAO`, sem e-mail. O reenvio e o cadastro têm o desfazer; aqui não. Existe antes desta spec.
- **#202 — O desligamento não espera as tarefas de depois da resposta do núcleo.** `criarDesligamento` fecha HTTP e
  workers, mas não conhece as três filas; um deploy no meio de uma tarefa perde o envio (reenvio: rotação sem e-mail,
  sem desfazer) e o que estiver na fila. Existe desde a 0026/0027.
- **#203 — Admissão esgotável (V2 do guard).** 50 admissões/s por rota por processo: quem manda mais que isso (~9 000
  blocos /56 por hora contra os limitadores) faz pedidos legítimos daquela rota responderem `202` sem e-mail —
  negação, não oráculo. Com o banco ou o processo engasgado, a fila cresce (memória no D4) e o e-mail chega atrasado;
  antes a pessoa via lentidão ou `500`. Sinal operacional: o log `freio cheio` e `estado().naFila`. Com mais de uma
  instância da api, os números multiplicam (#113).
- **#204 — Corrida no teto por conta do esqueci-senha (V3 do guard).** Dois pedidos simultâneos para a mesma conta
  (de /64 diferentes) leem o mesmo `envios` e passam os dois do intervalo: dois `upsert`, dois e-mails, `envios` além
  do `MAX_ENVIOS_REDEFINICAO`. O teto por destino segura. Existe antes desta spec; conserto: `updateMany` condicional
  (`envios < MAX` e `ultimoEnvioEm <= agora − 60 s`) com a criação separada.
- **#205 — O freio do `POST /onboarding` (0027) descarta pela ocupação (V1 das rodadas 1–3 deste guard).** 32 vagas
  presas por cadastros (bcrypt + envio) e o pedido seguinte é descartado: um canário mostra se a tarefa da vítima
  (pendente nos limites: ms; sem pendente: bcrypt + envio) segurou a vaga. Conserto: o mecanismo desta spec, depois do
  #206. Existe desde a 0027.
- **#206 — `bcryptjs` na thread principal engasga o processo.** JavaScript puro, em pedaços de até ~100 ms via
  `setImmediate`: ~13 hashes/s por processo. Uma rajada de cadastros (ou logins, desde a 0028) atrasa todo `await` das
  outras rotas e estica as diferenças de tempo de tarefas de depois da resposta (o atraso do canário do D4). Conserto:
  pool fixo de `worker_threads` ou `bcrypt` nativo. Existe antes desta spec.
- **#207 — Cota e sockets do provedor de e-mail são compartilhados.** O envio da vítima (com conta/pendente) gasta cota
  de envio e uma conexão do SDK; no limite, o envio do canário falha por cota. Canal de capacidade, ruidoso, que
  existe hoje e não muda com esta spec.
