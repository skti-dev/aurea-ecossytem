# Tarefas — [0021] Endurecimento da superfície pública do agendamento

> Branch: `fix/0021-endurecimento-da-superficie-publica`, a partir de `staging` (não existe
> `sprint-NN`). O merge é do Augusto.
>
> ⚠️ Ordem: **T-API-1 antes de tudo** (o teste vermelho roda contra o contrato **antigo**, porque a
> api lê o `dist` de `@aurea/contracts`). Depois, contracts → api → painel → agendar.

## api — prova do bug (primeiro)

- [x] **T-API-1 — teste HTTP vermelho do #82, antes de mexer no contrato.** Em
  `superficie.http.spec.ts`, `GET /modules/agendamento/public/demo/slots?…&de=2026-09-99&ate=2026-09-99`
  com o relógio fixo em 2026-09-24 e o `reservaServico.findMany` do mock recusando `Date` inválida
  com o `Prisma.PrismaClientValidationError` real (o comportamento conferido no script do plano).
  Rodar com o contrato antigo e registrar o `500` no commit. Depois do conserto: `400
  VALIDATION_ERROR` e `findMany` **não chamado**. Mesmo caso para `2026-13-01` com
  `antecedenciaMaxDias = 365`. — superfície

## contracts (@aurea/contracts)

- [x] **T-C1 — `DataISO` com calendário.** `diaExiste` puro, que nunca joga exceção, + `refine`.
  Aceite: recusa `2026-02-29`, `2026-13-01`, `2026-09-31`, `2026-00-10`, `2026-09-99`,
  `2026-9-1`, `ab`, `""`; aceita `2028-02-29`, `2000-02-29`, `2026-12-31`; recusa `1900-02-29` e
  `2100-02-29`. Os testes conferem só `success`. — superfície (validação forte)
- [x] **T-C2 — `TokenOpaco` + `TOKEN_OPACO_TAMANHO`; `segredoHold: TokenOpaco` na entrada e na
  saída (`HoldCriado`), `ConfirmarReservaResponse.token: TokenOpaco`.** Aceite: 32 chars de
  `[A-Za-z0-9_-]` passa; 31, 33, com `.`, `/`, `%`, `=`, espaço ou vazio recusa. — superfície
- [x] **T-C3 — `faixasSobrepostas` + `refine` só em `DefinirDisponibilidadeInput`.** Aceite:
  `08–12` + `10–14` no mesmo dia recusa; `08–12` + `12–18` aceita; `08–12` segunda + `10–14`
  terça aceita; faixa contida (`08–18` + `09–10`) recusa; ordem de entrada embaralhada não muda o
  resultado; `ImpactoExpedienteInput` **continua aceitando** faixas sobrepostas. — superfície
- [x] **T-C4 — tetos e piso do `ServicoInput`.** `MIN_DURACAO_MIN`, `MAX_DURACAO_MIN`,
  `MAX_VALOR_CENTAVOS` declarados e `MAX_BUFFER_MIN` **movido** para um bloco **acima** do
  `ServicoInput` (senão `ReferenceError` na carga, crítica B1). Aceite: o pacote importa; limites
  exatos passam; limite ± 1 recusa; `3_000_000_000` recusa em cada campo; mensagens em PT-BR; a
  config continua com o mesmo teto de intervalo. — superfície
- [x] **T-C5 — `pnpm --filter @aurea/contracts build` e test verdes.** Testes em
  `superficie.spec.ts` (novo) e `expediente.spec.ts`.

## api

- [x] **T-API-2 — rota privada `…/itens/:itemId/horarios` com data impossível → `400`.** Teste
  HTTP com a cadeia real. — superfície
- [x] **T-API-3 — `CalcularSlotsService` falha fechada (D2).** Testes de serviço: `de` inválido →
  `AppError` `DATA_INVALIDA` 400 **sem** nenhuma consulta ao Prisma; e o hold com instante
  extremo (`0000-01-01T00:00:00+23:59`) passa de `409 SLOT_INDISPONIVEL` a `400 DATA_INVALIDA`
  (guard A4). — superfície
- [x] **T-API-4 — token na borda.** `TokenParam = TokenOpaco`. Teste HTTP: `GET` e `POST …/cancelar`
  com token de 31, 33, com `.` e com `%2e%2e%2f` → `400`, e `reserva.findFirst` **não chamado**;
  token válido inexistente → `404 RESERVA_NOT_FOUND`. `confirmar` com `segredoHold` malformado →
  `400`. Atualizar os fixtures listados no plano para um valor real de 32 caracteres, **sem afrouxar
  asserção**: o teste de CARVE-OUT de `assinatura.http.spec.ts:200-207` continua esperando
  `RESERVA_NOT_FOUND`, e ao menos um dos "400" de `reservas.http.spec.ts:121-126` passa a conferir
  o `path` do issue. — superfície; isolamento (a consulta segue `{ tenantId, token }`)
- [x] **T-API-5 — `tokens.spec.ts`: 200 × `gerarTokenOpaco()` casam com `TokenOpaco`.**
- [x] **T-API-6 — `servicos.http.spec.ts`.** `POST /servicos` e `PUT /servicos/:id`: 401 sem
  auth, 402 sem assinatura, `400` para `valorCentavos: 3e9`, `duracaoMin: 4`, `721`, `bufferMin:
  1441`; `201`/`200` no limite exato. — entitlement; superfície
- [x] **T-API-7 — `expediente.http.spec.ts`.** Faixas sobrepostas → `400` em
  `PUT /disponibilidade-geral` e `PUT /profissionais/:id/disponibilidade`; `POST /expediente/impacto`
  com as mesmas faixas **não** dá `400`. — superfície
- [x] **T-API-8 — saudação "Olá!" (D7).** Teste em `notificacoes.spec.ts`: reserva com
  `consumidorNome: "Clique em https://golpe.example"` → nem `texto` nem `html` contêm `golpe`, e os
  dois começam pela saudação "Olá!". Vale para os quatro tipos de evento. — superfície
  (exposição mínima)
- [x] **T-API-9 — typecheck, lint e `pnpm --filter @aurea/api test` verdes.**

## painel

- [x] **T-P1 — `lib/validarServico.ts` + spec.** Aceite: `NaN` na duração e no valor recusam;
  intervalo vazio aceita; limites exatos passam; ± 1 recusa; valor com 3 casas recusa e `0.29`
  aceita; as mensagens citam as constantes.
- [x] **T-P2 — `ServicosPage.tsx`.** `min`/`max` nativos em valor e duração; **sem** `max` nativo
  no intervalo (fica no `<details>` fechado); `min` do react-hook-form da duração =
  `MIN_DURACAO_MIN`; `onSubmit` com `erroDoServico` → `toast.erro` antes da mutação.
- [x] **T-P3 — typecheck, lint e test do painel.**

## agendar

- [x] **T-A1 — `lib/token.ts` + spec** (`tokenReservaValido`, via `TokenOpaco` do contrato). —
  superfície
- [x] **T-A2 — `useReservaPorToken` com `enabled: tokenReservaValido(token)`; `ReservaTokenPage`
  com o ramo de reserva não encontrada antes do `isLoading`, usando a mensagem exportada de
  `lib/format.ts` (fonte única com o `404`).** — superfície
- [x] **T-A3 — gate textual** (molde de `submissoes.gate.spec.ts`): o hook usa `tokenReservaValido`
  no `enabled`, e a página o consulta antes de `reserva.isLoading`. Fixtures `segredoHold: "abc"`
  → valor real; teste novo `mensagem({ segredoHold: "abc" })` → `MSG_GENERICA`.
- [x] **T-A4 — typecheck, lint e test do agendar.**

## Fechamento

- [x] **T-F1 — roadmap:** #81–#85 marcados ▶ (0021, aguardando merge). Itens novos (#96–#101): paginação do admin sem teto;
  janela do `agendar` em UTC; texto do lojista no e-mail (guard A1); e-mail de confirmação para
  endereço de terceiros sem teto por destino (guard O3); bloqueios sem filtro de data no motor
  (guard O1); primeiro nome no texto do WhatsApp (guard O2, junto do #86).

## Validação final (Definition of Done)

- [x] `pnpm typecheck` e `pnpm lint` sem novos erros nos apps afetados
- [x] `pnpm --filter @aurea/api test` verde, e os testes de contracts, painel e agendar
- [x] Fluxo manual validado pelo Augusto (painel › Serviços com limites; agendar › link de reserva
  malformado; e-mail com "Olá!")
