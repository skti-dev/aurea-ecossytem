# Tarefas — [0037] Prazo do hold depois de uma falha do `create`

> Branch `fix/0037-prazo-do-hold-depois-da-falha-do-create`, a partir de `staging`. Só api.

## contracts (@aurea/contracts)

Nada.

## api

- [x] **T1 — constante.** `FOLGA_NOVA_TENTATIVA_MS = 5 min` em `pagamentos/constantes.ts`, com a referência à D2 e ao
  `HOLD_TTL_MS`. — invariante: superfície.
- [x] **T2 — `encurtarPrazoDoHold` no Escritor** (plan §2). Testes no `EscritorPagamentoReserva.spec.ts`:
  - E1: numa transação, `sessaoPagamento.count` por `{ tenantId, pagamentoId, status in SESSOES_VIVAS }` e, com `0`,
    `where` exato `{ id, tenantId, status: "hold", expiraEm: gravado }`, `data` só `{ expiraEm: para }`; devolve o `count`.
  - E2: `para >= gravado` (igual e maior) ⇒ `0`, **nenhuma** transação.
  - E3: `count 0` (outro valor gravado) ⇒ `0`.
  - E4: uma sessão viva no pagamento ⇒ `0`, **nenhum** `updateMany` (A1).
  - Conferir que o `prolongar` da `HoldStoreMemoria` e do `RedisHoldStore` encurtam o TTL (premissa do plano).
  — invariante: isolamento + superfície.
- [x] **T3 — gate `ocupacao.gate.spec.ts`.** `encurtarPrazoDoHold` em `ESCRITOR_LIBERA_COM_PRAZO` com o porquê; G2c
  (plan §4); G4: um método plantado na lista sem `status: "hold"` no `where`, ou com `status` no `data`, é visto. G1/G2/
  G2b/G3 inalterados e verdes. — invariante: superfície.
- [x] **T4 — `IniciarPagamentoService`** (plan §3): `prazoAntes` lido no corpo do 9b; `criarEEntregar`; `falhaNoCreate`
  devolvendo `{ erro, encurtar }` com os mesmos efeitos na mesma ordem; `expirarNoStripe` booleano; `desfazerPrazo` com o
  `agora` relido, piso, teto, melhor-esforço e `restaurar` só com `count 1`; o ponto único fora de `try`. Comentários no
  padrão do arquivo (referência `0037 (Dn)`). — invariante: isolamento + superfície.
- [x] **T5 — testes de unidade** no `IniciarPagamentoService.spec.ts`, `describe("[0037] prazo do hold depois de uma
  falha do create (#172)")`. `escritor.encurtarPrazoDoHold` mockado (`count 1` por padrão); reserva com `expiraEm =
  AGORA + 10 min` (o `antes`). Relógio que **avança** entre o 9b e o desfazer onde o caso pedir.
  - U0: `encurtarPrazoDoHold` entra no mock base do escritor (`count 1`) — os testes antigos não podem passar por um
    `TypeError` engolido pelo melhor-esforço (CR1).
  - U1 F3 `account_invalid` ⇒ 503 igual a hoje + `encurtarPrazoDoHold({ tenantId: T, pagamentoId: "p1", reservaId:
    "r1", gravado: PRAZO_RESERVA, para: AGORA + 10 min })`; `restaurar` chamado (o `prolongar` recebe o prazo que o banco
    mockado devolve na releitura — prova a ligação, não o TTL real; CR7).
  - U2 F5 ⇒ 422 `DADOS_RECUSADOS_PELO_PAGAMENTO` igual + encurta.
  - U3 F6 ⇒ 503 + encurta.
  - U4 F8 URL fora, `expire` ok ⇒ 503 + encurta. U5 F8 com `expire` lançando ⇒ 503, **sem** encurtar.
  - U6 F1 `novaSessao` null ⇒ 409 `LIMITE_DE_TENTATIVAS` + contadores devolvidos (como hoje) + encurta.
  - U7 F2 `novaSessao` lança ⇒ o mesmo erro sobe + encurta.
  - U8 F4 idempotência ⇒ 409 `PAGAMENTO_EM_ANDAMENTO`, sem encurtar. U9 F7 timeout ⇒ 503, sem encurtar, sessão
    `criando`, tetos não devolvidos (como hoje).
  - U10 F9 `registrarSessao` lança ⇒ o erro sobe, sem encurtar.
  - U11 piso: `antes = AGORA + 1 min` ⇒ volta `agoraDepois + 5 min` (com o relógio relido: avança 2 min ⇒ `AGORA + 7 min`).
    Também `antes` já passado ⇒ piso; nunca no passado.
  - U12 teto: piso ≥ gravado (relógio que avançou ~40 min entre o 9b e o desfazer) ⇒ `encurtarPrazoDoHold` **não** é
    chamado (o serviço confere antes; o escritor confere de novo — E2) e a resposta segue igual.
  - U13 condicional não casando (`count 0`) ⇒ resposta igual, `restaurar` **não** chamado (travas no prazo estendido).
  - U14 desfazer lançando ⇒ a resposta do desfecho (ex.: 422) **igual**, `console.warn`, chamado **uma** vez, sem
    `restaurar`.
  - U15 o `antes` vem da leitura dentro da transação do 9b (por `{ id, tenantId, status: "hold" }`), não do passo 1:
    mudar o mock entre as duas leituras e conferir o valor passado.
  - U16 colisão de valor (A1): o escritor devolve `0` (sessão viva de outra execução) ⇒ resposta igual, sem `restaurar`.
    (O porquê do `0` é provado no E4 do escritor.)
  - U17 ordem (CR7): no F3, `encerrarSessao` → `devolverNaJanela` → `relerConta` → `encurtarPrazoDoHold`
    (`invocationCallOrder`).
  - U18 F10: `encerrarSessao` lançando dentro do F5 ⇒ o erro sobe, sem encurtar.
  - Os testes existentes passam **sem edição** (só o acréscimo do método ao mock base, U0).
  — invariante: superfície.
- [x] **T6 — teste HTTP** no `pagamento.http.spec.ts`, `describe("[0037] prazo do hold depois de uma falha do create")`,
  pela cadeia real, modo opcional, conta ativa, `$transaction` implementado (callback com o `prismaMock`) e `$queryRaw`
  da trava concedido:
  - H1 `create` com `invalid_request` ⇒ 503 `PAGAMENTO_INDISPONIVEL` e um `reserva.updateMany` com
    `where { id: R_ID, tenantId: "t1", status: "hold", expiraEm: <prazo gravado no 9b> }`, `data.expiraEm` < gravado e
    ≥ agora + 5 min.
  - H2 `create` com dados recusados ⇒ 422 e a mesma escrita.
  - H3 timeout ⇒ 503 e **nenhuma** escrita com `expiraEm` no `where` (só a do 9b).
  - Se ligar o fluxo inteiro custar demais (premissa ⚠️ do plano), ficar no H1 + H3 e anotar.
  — invariante: superfície + isolamento.
- [x] **T7 — roadmap.** #172 ▶ com a spec; resíduo novo na seção da 0037: erro de banco dentro do `criarCheckout`
  (antes do `create`) tratado como rede (F7). Conferir as branches abertas antes de numerar.

## painel / agendar

Nada.

## Validação final (Definition of Done)

- [x] `pnpm --filter @aurea/api typecheck` e `lint` sem novos erros
- [x] `pnpm --filter @aurea/api test` verde (incl. `ocupacao`, `travas`, `publicRoutes`, `pagamentoWriters`, `cobranca`)
- [x] Fluxo manual (Augusto, no browser): pagamento com o Stripe recusando (ex.: e-mail inválido no modo de teste) ⇒
  desistir ⇒ o horário volta a aparecer em ≤ 5 min
