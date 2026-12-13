# Tarefas — [0029] Esqueci-senha e reenvio sem oráculo de tempo

> Rodada 4. Branch `fix/0029-esqueci-senha-e-reenvio-sem-oraculo-de-tempo` a partir de `staging`. Só api. Commits em
> PT-BR, Conventional Commits, com `(core/0029)`.

## api

- [x] **T0 — Medição ANTES** (D9). Em `staging`, script adaptado da 0028 (não commitado) com os 5 ramos (esqueci: sem
  conta, intervalo, envia; reenvio: sem pendente, elegível), N=60. Guardar os números.
  _Aceite:_ tabela "antes" pronta para as notas. · Inv. 3.
- [x] **T1 — Mecanismo `TarefasPosResposta`** + `tarefasPosResposta.spec.ts`.
  _Aceite:_ o trabalho não roda antes do `setImmediate` (`ordem[]`); relógio falso com `admissoesPorSegundo = 3`: o 4º
  na janela é descartado (`freio cheio`, `descartados = 1`), o 5º também, **com um só `console.warn` na janela**, e o
  da janela seguinte é admitido; **a decisão é a mesma
  com as tarefas da frente penduradas ou resolvidas e com 0 ou 500 na fila**; com concorrência 2, admitidos além de 2
  esperam e **todos** rodam em FIFO; `acompanhar` não ocupa vaga e é esperado por `aguardarParaTestes`; vaga liberada
  no sucesso, no erro e no `throw` síncrono; falha logada com a linha de `descreverFalha`; um `descreverFalha` que lança
  não gera `unhandledRejection`; duas instâncias independentes. · Inv. 3 (D4, C2, C12).
- [x] **T2 — `SolicitarRedefinicaoSenhaService`** (D2): `execute` só normaliza e dispara; `processar` com a ordem de
  hoje; envio por `acompanhar`, não aguardado; comentários reescritos.
  _Aceite:_ T3 verde. · Inv. 1, 3.
- [x] **T3 — `senha.http.spec.ts`** (D7, E1, E3, E4, E6, E7): `beforeEach` aguarda/reinicia `tarefasRedefinicao`;
  casos negativos esperam a tarefa; ordem `resposta` antes de toda chamada ao Prisma e ao envio nos 4 ramos; resposta
  idêntica (status, corpo, chaves de cabeçalho) em sem conta × envia × intervalo × teto × Redis fora × `upsert`
  rejeitando × `deleteMany` rejeitando (esperando a tarefa entre pedidos); teto/intervalo ⇒ nem `upsert` nem
  `EnviarEmailService.execute`; freio: 8 pedidos com o `deleteMany` pendurado (`zerarLimitadores()` a cada volta) ⇒ o
  9º responde `202 {}`, não chama `deleteMany` nem `user.findUnique` enquanto espera, e roda quando um resolve (C1);
  "RESPONDE ANTES" com `vi.waitFor(liberar)` antes do `liberar!()` (C5); "teto por DESTINO" espera a tarefa em vez de
  20 ms; falhas logadas sem o endereço.
  _Aceite:_ arquivo verde; reverter T2 localmente deixa vermelho o caso de ordem. · Inv. 3.
- [x] **T4 — `ReenviarConfirmacaoService`** (D3): `execute` só normaliza e dispara; `processar` com leitura → limites
  → rotação condicional; cadeia envio → desfazer por `acompanhar`; rótulos de log mantidos; `where` idênticos.
  _Aceite:_ T5 verde; `cadastroPendente.gate` verde (G3/G4). · Inv. 3.
- [x] **T5 — `onboarding.http.spec.ts`, bloco do reenvio** (D7, E2, E3, E5, E6, E7): `esperarEnvio` e `beforeEach`
  também aguardam/reiniciam `tarefasReenvio` (com o `Promise.race` de 1 s); "envio que nunca termina" vira "resposta
  antes da rotação; rotação depois" com `vi.waitFor(updateMany × 1)` (C6); ordem `["resposta","leitura","rotação",
  "envio"]` (e `["resposta","leitura"]` sem pendente); resposta idêntica com Redis fora, `updateMany` rejeitando,
  `findUnique` rejeitando, intervalo, teto (esperando a tarefa entre pedidos); dois reenvios simultâneos ⇒ um envio só
  (E5); freio: 8 com a leitura pendurada ⇒ o 9º responde `202 {}` e não lê enquanto espera; envio pendurado não segura
  vaga. Testes do `POST /onboarding` (0027) sem mudança.
  _Aceite:_ arquivo verde. · Inv. 3.
- [x] **T6 — Gate `core/posResposta.gate.spec.ts`** (D6) + reconferir a tabela da D8 contra o código.
  _Aceite:_ verde; ficam vermelhos, à mão e sem commitar: um `await this.prisma…` no `execute` de cada serviço; um
  `const p = this.processar(email)` antes do `disparar`; um `disparar((void this.prisma.user.count(), () => …), …)`;
  um parâmetro com valor padrão no `execute`; um corpo no construtor; no mecanismo, um `if (this.fila.length > N)
  return this.descartar()`, um `if (this.emAndamento.size >= N) return this.descartar()` dentro de `entrar` e um
  `if (this.estado().naFila > N)` no `disparar`. · Inv. 3.
- [x] **T7 — Medição DEPOIS** (D9, E9) com o mesmo script.
  _Aceite:_ medianas dos ramos de cada rota a < 0,2 ms entre si, p10 sobrepostos. · Inv. 3.
- [x] **T8 — Docs:** `invariantes.md` §3, `roadmap.md` (#198/#199 ▶; seção AY com #201–#207), `notas-implementacao.md`
  (medição antes × depois, script transcrito, varredura D8 reconferida).

## Validação final (Definition of Done)

- [x] `pnpm --filter @aurea/api typecheck` e `lint` sem erro novo.
- [x] `pnpm --filter @aurea/api test` verde, incluindo todos os gates listados em E8.
- [x] Medição nas notas (E9).
- [x] Teste funcional no browser (Augusto): "esqueci minha senha" com e sem conta, "reenviar link" com e sem cadastro
  pendente — e-mail chega quando deve.
