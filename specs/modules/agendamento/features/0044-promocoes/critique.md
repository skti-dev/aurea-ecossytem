# Crítica adversarial — [0044] Promoções por serviço, data e hora (#212)

- Data: 2026-11-10 · Branch: `feat/0039-recurso-por-plano` (base da 0044)
- Alvo: `spec.md`, `plan.md`, `tasks.md` desta pasta
- Lido: `context-map.md`, `invariantes.md`, CLAUDE.md (raiz, api, painel, agendar), `core/0039/spec.md` e o código citado abaixo
  (leitura direta, api/agendar/painel/ui/contracts).
- **Classificação: GO com ajustes** · **Confiança: alta**

Nenhuma premissa da tabela do plano caiu e as três invariantes estão garantidas pelo desenho. Mas o plano promete à
tela um total do hold que **o contrato não tem** (A1), e cinco pontos médios precisam entrar no plano/tarefas antes de
codar (A2–A6). Os de severidade baixa vão como "riscos aceitos sugeridos" (regra do congelamento).

## Premissas conferidas

| Premissa do plano | Veredito | Evidência |
|---|---|---|
| Preço congelado no hold e lido do gravado por todo o resto | ✅ | gravação `CriarHoldService.ts:292`; oferta `OfertaPagamentoService.ts:66` (chamada com `reserva.itens` em `IniciarPagamentoService.ts:142`, `PagarNoLocalService.ts:98`, `SituacaoPagamentoService.ts:143`); `IniciarPagamentoService.ts:594`; `montarReservaPainel.ts:46-51,64`; `montarReservaPublica.ts:52,64`; `ListarMinhasReservasService.ts:150`; área de clientes via `montarReservaPainel` (`ConsultarClienteService.ts:76`). Nenhum `servico.valorCentavos` relido fora do hold, do motor e da vitrine (`grep valorCentavos` em `apps/api/src`). |
| Reagendar não recalcula | ✅ | `ReagendarItemService.ts:159-170` (duração congelada), `:194-197` (grava só `inicio`/`fim`) |
| `inicioMs` canônico e `tz` no hold | ✅ | `CriarHoldService.ts:94,129,153` |
| `CalcularSlotsService` compartilhado | ✅ | hold `:184-192`, reagendar `:159`, público `publicRoutes.ts:132-148` |
| Helpers de fuso | ✅ | `motor/tempo.ts:25,32,92`. O `InicioLocal` por `DateTime.fromMillis(ms,{zone})` dá o mesmo dia civil que o motor usa para agrupar (`hojeNoFuso`), e a hora local não sofre com DST: hora inexistente já foi empurrada pelo `projetarLocalNoFuso` (`:51-89`) e a ambígua cai na faixa nas duas leituras. Fuso sem DST (Brasil) é trivial. |
| Portão de recurso e `recursoLiberado` | ✅ | `EntitlementsService.ts:135-142` (carve-out/vencida ⇒ falso, `contracts/core/index.ts:127-140`) |
| Grade do `@aurea/ui` sem texto extra | ✅ | `packages/ui/src/grade-horarios.tsx:5-16,62` |
| Strings "YYYY-MM-DD" comparadas por texto | ✅ | `DataISO` exige formato fixo e dia existente (`contracts/.../index.ts:424-427`); `lte/gte` lexicográfico = cronológico |
| Gates existentes seguem verdes | ✅ | `publicRoutes.gate` (sem rota nova); `cobranca.gate` segue o grafo de imports e `EntitlementsService` não importa Stripe nem `situacaoCobranca` (`EntitlementsService.ts:1-15`); `ocupacao.gate` não muda (o hold já está na lista "ocupa", a leitura nova não escreve) |

## Achados

### A1 — O hold não devolve valor nenhum; o "total do servidor" do critério 8 não existe — **alta**
- **Evidência:** `HoldCriado` = `{ reservaId, expiraEm, segredoHold, pagamento }` (`contracts/.../index.ts:561-570`); o
  serviço devolve só isso (`CriarHoldService.ts:327-332`). O plano manda o agendar usar `hold.valorTotalCentavos`
  (`plan.md:135`) e a spec diz "POST …/hold (itens com o valor final e o cheio)" (`spec.md:125`), mas a seção
  "Mudanças no contrato" (`plan.md:144-151`) e a T3 não alteram o `HoldCriado`. O único valor do servidor hoje é
  `pagamento.valorServicosCentavos` (`pagamento.ts:118`), e só existe com pagamento online. Hoje o passo "dados" soma no
  cliente (`AgendarPage.tsx:220, 835`) e o carrinho também (`:781, 799`).
- **Efeito:** o critério 8 (e a frase "O preço foi atualizado.") não se implementa como planejado; o implementador
  inventaria o campo sem contrato ou cairia na soma do cliente, que é justamente o R-1.
- **Ajuste:** no contrato, `HoldCriado.itens?: { valorCentavos; valorCheioCentavos: number | null }[]` (na ordem do
  pedido) e `valorTotalCentavos?` — **opcionais** (agendar novo contra api velha). T3/T9/T12/T20 citam. No hold,
  `ItemResolvido.valorCentavos` passa a ser o **final** antes da transação, para que a gravação (`:292`) e a oferta
  (`:320`) leiam o mesmo número; teste: `pagamento.valorServicosCentavos` do hold == soma com desconto. O agendar
  troca o preço de cada item do carrinho pelo do servidor no passo "dados".

### A2 — `promocoes.ts` no contrato cria ciclo de import com `index.ts` — **média**
- **Evidência:** a regra precisa de `DiaSemana`, `HoraMinuto` e `DataISO`, definidos em `index.ts:46, 58, 424`, e o
  plano reexporta o arquivo novo de `index.ts` (`plan.md:146`). Os irmãos nunca importam de `index.ts`: `tipos.ts:1-3`,
  `pagamento.ts:1`, `consumidor.ts:1-3` (só arquivos-folha, como `limites.ts`). Com `z.array(DiaSemana)` avaliado no topo
  do módulo, o ciclo dá `undefined`/TDZ no carregamento (ESM e bundle do tsup).
- **Ajuste:** mover `DiaSemana`, `HoraMinuto`, `DataISO` (e o `diaExiste`) para um arquivo-folha reexportado (ex.:
  `tempo.ts` ou `limites.ts`), ou declarar no plano que `promocoes.ts` só importa de folhas. Entra na T1.

### A3 — Anotar os slots reabre o oráculo A-S5 e cobra uma consulta de todo tenant — **média**
- **Evidência:** o motor só chama `resolverEscolhas` **depois** do curto-circuito de serviço inativo / par inválido, de
  propósito ("quem só conhece o uuid de um serviço inativo não sonda as opções dele", `CalcularSlotsService.ts:135-152`).
  O `AnotarPrecoNosSlotsService` relê o serviço e roda `resolverEscolhas` por conta própria (`plan.md:97-100`) sobre uma
  resposta que pode ser `dias: []`: com opção inválida, troca o `200 { dias: [] }` de hoje por `400 OPCAO_INVALIDA`/
  `OPCAO_OBRIGATORIA` para serviço inativo. Além disso, na ordem escrita ("calcula o valor cheio… lê as vigentes"), a
  releitura do serviço acontece mesmo sem o Premium — e os mocks `servico.findFirst` dos `*.http.spec.ts` passam a ser
  consumidos duas vezes.
- **Ajuste:** no serviço de anotação, nesta ordem: (1) sem nenhum slot ⇒ devolve como veio; (2)
  `PromocoesVigentesService` (que já faz `recursoLiberado` primeiro) vazio ⇒ devolve como veio; (3) só então lê o
  serviço (`{ id, tenantId }`) e resolve o valor cheio. Teste em T12: serviço inativo + opção inválida ⇒ `200` vazio,
  com e sem Premium.

### A4 — Critério 5 (área de clientes) sem tarefa — **média**
- **Evidência:** a spec pede o cheio riscado e o nome "no detalhe da reserva (agenda **e área de clientes**)"
  (`spec.md:54-55`). O plano/T18 só alteram `ReservaDetalheSheet` (`plan.md:128`), que é usado na `AgendaPage` e no
  `ReagendarPicker`; a área de clientes usa `ClienteDetalheSheet.tsx`, que mostra só `valorTotalCentavos` (`:166`).
  Os dados chegam lá (`ConsultarClienteService.ts:76` → `montarReservaPainel`).
- **Ajuste:** ou incluir `ClienteDetalheSheet.tsx` no plano/T18, ou tirar "área de clientes" do critério 5.

### A5 — Nenhum gate prova que toda escrita de `/promocoes` tem o portão de recurso — **média**
- **Evidência:** o `recursos.gate` prova **posição** (G1–G3: depois do portão do módulo, nunca em `use`, nunca anônimo —
  `recursos.gate.spec.ts:13-27`), não **presença**: um `PUT /promocoes/:id` sem `ensureRecurso` passa nele. O gate da 0044
  (a)–(d) (`plan.md:112-114`) também não cobre, e a T11 fala de "escrita sem Premium ⇒ 402" no genérico. Sem o portão,
  um Básico edita/religa promoções (que só valeriam se voltasse ao Premium, mas viola a D5/D2 da 0039).
- **Ajuste:** gate (e) pelo stack real: toda rota não-GET cujo caminho começa com `/promocoes` tem `portaoRecurso`, e o
  `GET /promocoes` não tem. T11 cobre as **cinco** rotas de escrita com `402 PLANO_INSUFICIENTE`.

### A6 — Hold com itens em dias diferentes: a janela das vigentes está mal definida — **média**
- **Evidência:** cada item tem o próprio `diaISO` (`CriarHoldService.ts:153`) e o carrinho não exige o mesmo dia. O plano
  lê as vigentes "uma vez para o dia dos itens" (`plan.md:106-107`); lido como o dia do primeiro item, um item de outro
  dia perde a promoção que o horário mostrou, em silêncio (não é segurança, mas fura os critérios 8 e 10).
- **Ajuste:** `de = min(diaISO)`, `ate = max(diaISO)` dos itens, uma consulta só; caso em T12 ("carrinho com dois dias,
  promoção só no segundo").

## Riscos aceitos sugeridos (abaixo de média)

- **A7 — Construtor do hold muda e quebra dois testes de unidade.** `hold.spec.ts:59` e `ocupacao.corrida.spec.ts:66`
  instanciam o `CriarHoldService` à mão; a T9 deveria citar (aparece na T14 de qualquer jeito).
- **A8 — "Sem FK com `Servico`, como o resto" é impreciso.** `ServicoTipo` e `ProfissionalServico` têm FK com cascade
  (`schema.prisma:234, 268`). Sem `servico.delete` no código hoje, o efeito é nulo; corrigir a frase ou pôr a FK.
- **A9 — `detalhe?: string` não risca o cheio.** O critério 6 fala em "cheio riscado"; texto puro na grade de 3 colunas
  (`grade-horarios.tsx:40, 54`) mostra "de R$ 50". Aceitar o texto ou tipar como `ReactNode`.
- **A10 — Teto de 50 sob concorrência.** `count` + `create` na transação, em `read committed`, deixa dois POSTs
  simultâneos chegarem a 51. Inócuo.
- **A11 — "Reaproveitando a situação lida pelo portão".** O `portaoEntitlement` não guarda a situação no `req`
  (`ensureEntitlement.ts:13-26`): é uma `subscription.findUnique` a mais por chamada pública (soma ao R-3). Ajustar o
  texto.
- **A12 — Miudezas do painel.** `useRecurso().liberado` é `false` enquanto carrega (`useRecurso.ts:38`): usar
  `carregando` para não piscar o `RecursoTravado`. A lista "ordem real do AppLayout" em `abasMobile.spec.ts:6-17` fica
  desatualizada com a aba nova. Selo de `/servicos` ignora faixa, hora atual e piso (aproximação já declarada).

## Dimensões

- **Produto:** resolve o "encher horário ocioso" com regra simples e previsível; D3/D4 bem amarradas.
- **Direção cross-app:** contracts → api → ui → painel/agendar coerente, **exceto** o `HoldCriado` (A1).
- **Invariantes:** isolamento (tenant em tudo, `servicoIds` conferidos, vínculo com `tenantId`) ✅; entitlement ✅ com
  o gate de presença recomendado (A5); superfície pública ✅ — nenhuma rota nova, sem `402 PLANO_INSUFICIENTE`, só
  valores por slot e um booleano, preço nunca do cliente (`CriarHoldInput` sem campo de valor, `index.ts:552-555`).
- **Padrões:** PT-BR, `ServicosPage` + `ConfirmarAlteracoesModal` existem, aba no "Mais" cabe (`AppLayout.tsx:37-47`,
  `dividirAbasMobile`).
- **Escopo / tasks↔plano:** fiel, salvo A1 (contrato), A4 (clientes) e A7 (testes).
- **Rollback/deploy:** migration aditiva; api antes. Agendar velho contra api nova mostra o preço cheio e cobra o com
  desconto (a favor do cliente) — aceitável.

## Para virar GO

Incorporar A1–A6 no `plan.md`/`tasks.md` (contrato do hold, arquivo-folha no contrato, ordem da anotação, área de
clientes, gate de presença, janela do hold). Os riscos aceitos A7–A12 podem só ser registrados.
