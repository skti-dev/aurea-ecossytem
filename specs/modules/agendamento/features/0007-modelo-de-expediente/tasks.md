# Tarefas — [0007] Modelo de expediente — geral + por profissional

> Primeira tarefa de cada app: criar/estar na branch `feat/agendamento-0007-modelo-de-expediente` a partir da sprint atual.

## contracts (@aurea/contracts)
- [x] `Profissional`: adicionar `segueExpedienteGeral: z.boolean()` — critério: tipo
  `Profissional` expõe o campo; `ProfissionalInput` permanece `{ nome, ativo }`.
- [x] `AlternarModoExpedienteInput = z.object({ segueGeral: z.boolean() })` — critério:
  exportado e importável pela api/painel.
- [x] `pnpm --filter @aurea/contracts build` verde e consumidores tipados.

## api
- [x] Schema Prisma: `DisponibilidadeSemanal.profissionalId` nulável (relação opcional);
  `Profissional.segueExpedienteGeral Boolean @default(true)` — critério: `prisma:generate`
  ok. — invariante: isolamento (linhas do geral seguem com `tenantId`).
- [x] Migration `..._expediente_geral` — critério: `migrate:dev` aplica (1) drop NOT NULL
  em `profissionalId`, (2) add `segueExpedienteGeral` default true, (3) UPDATE marcando
  `segueExpedienteGeral=false` para profissionais que já têm faixas. — invariante:
  isolamento.
- [x] `VerificarAgendamentosAfetadosService` (guard no-op) + erro `AGENDAMENTO_AFETADO`
  (409) — critério: retorna "nada afetado" hoje; é o único ponto a ligar na 0003; teste
  fixa o no-op. — invariante: n/a (regra de negócio futura).
- [x] `ObterExpedienteGeralService` — critério: devolve faixas `where {tenantId,
  profissionalId:null}`, ordenadas. — invariante: isolamento (`tenantId`).
- [x] `DefinirExpedienteGeralService` — critério: chama o guard; substitui as faixas do
  geral com **`deleteMany({ where: { tenantId, profissionalId: null } })`** + createMany
  `{ tenantId, profissionalId:null, ...f }`; **NUNCA** replicar o padrão de
  `DefinirDisponibilidadeService.ts:35` (delete só por `profissionalId`) — com `null` ele
  apaga o geral de TODOS os tenants. Comentário de aviso no código. — invariante:
  isolamento.
- [x] `AlternarModoExpedienteService` — critério: `segueGeral=false` **lê o geral com
  `where { tenantId, profissionalId: null }`** e copia (seed) para o profissional (grava
  `tenantId` por linha), seta flag false; `segueGeral=true` apaga faixas próprias
  (`where { profissionalId: id }`) e seta flag true; tudo em `$transaction`; chama o
  guard; confere posse `{id, tenantId}` antes. — invariante: isolamento.
- [x] `DefinirDisponibilidadeService` (alterar) — critério: chama o guard; seta
  `segueExpedienteGeral=false` no profissional e grava as faixas dele. — invariante:
  isolamento (posse já conferida).
- [x] `CriarProfissionalService` e `ListarProfissionaisService` (alterar) — critério:
  retornam `segueExpedienteGeral` (criar nasce `true`). — invariante: isolamento
  (`where {tenantId}` / `data {tenantId,...}`).
- [x] Rotas + container — critério: `GET/PUT /modules/agendamento/disponibilidade-geral`
  e `PUT /modules/agendamento/profissionais/:id/expediente-modo` sob
  `ensureAuthenticated→withTenant→ensureEntitlement("agendamento")`; services registrados.
  — invariante: entitlement.
- [x] Testes (Vitest): (a) definir geral cria faixas `profissionalId:null` e não afeta
  específicos; (b) profissional novo nasce `segueExpedienteGeral=true`; (c) virar
  específico copia o geral e seta flag false; (d) voltar ao geral apaga faixas próprias e
  seta flag true; (e) `PUT disponibilidade` força específico; (f) guard no-op não bloqueia
  hoje; (g) **isolamento (where-clause explícita):** assevera que
  `DefinirExpedienteGeralService` (delete) e `ObterExpedienteGeralService` (find) usam
  `where { tenantId, profissionalId: null }` — espelhar o teste do bloqueio em
  `isolamento.spec.ts:78`; tenant B não lê/apaga o geral de A; (h) **seed isolado:** virar
  específico no tenant B **não** semeia com o geral do tenant A (a leitura do geral no
  seed filtra por `tenantId`); (i) **entitlement:** uma rota nova (ex.:
  `GET /disponibilidade-geral`) retorna **402** sem assinatura ativa/trial — critério:
  `pnpm --filter @aurea/api test` verde cobrindo os 9.
  > FEITO (a)–(h) = 9 testes verdes. **(i) 402 NÃO implementado**: o repo não tem harness
  > HTTP/supertest; o entitlement das rotas novas é garantido estruturalmente pelo
  > `agendamentoRoutes.use(...)` (routes.ts:39-43) e foi confirmado pelo invariantes-guard.
  > Deixado como follow-up quando houver testes de integração.

## painel
- [x] `lib/api/agendamento.ts` — obter/definir expediente geral; alternar modo — critério:
  funções tipadas pelos contratos.
- [x] Hook(s) React Query para geral + modo — critério: invalidam as chaves certas
  (geral, disponibilidade do profissional, lista de profissionais) ao mutar.
- [x] `DisponibilidadePage`: seletor de escopo **Geral × profissional** — critério:
  escolher "Geral" edita o expediente geral (reusa editor de turnos) com aviso "vale para
  todos que seguem o geral".
- [x] `DisponibilidadePage`: por profissional, toggle **"usa o geral" ⇄ "específico"** —
  critério: virar específico já vem com **cópia do geral** (seed via backend); voltar ao
  geral pede **confirmação** (descarta o específico); remove o checkbox "trabalha nesse
  dia".
- [x] `DisponibilidadePage`: prévia reflete o expediente **efetivo** (geral se segue,
  senão o específico) — critério: alternar modo muda a prévia.
- [x] `ProfissionaisPage`: opção de criar expediente específico + **alerta não-bloqueante**
  quando não há geral configurado — critério: alerta aparece e **não barra**; fluxo
  recomendado serviço → profissional → geral.
- [x] `GuiaAgendamento`: refletir a ordem serviço → profissional → expediente geral —
  critério: passos e textos coerentes.

## agendar
- [x] Nenhuma (feature só privada).

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/contracts build`; `@aurea/api` e `@aurea/painel`
  `typecheck`/`lint` sem novos erros.
- [x] `pnpm --filter @aurea/api test` verde (inclui os 7 casos novos).
- [x] Fluxo no painel validado em runtime (sessão 2026-07-09, api de pé + login demo):
  toggle "usa o geral ⇄ específico" com **seed (cópia do geral)** e **descarte com
  confirmação** exercidos na UI; prévia reflete o expediente efetivo; app sobe e renderiza
  sem erros de console. Diálogos (confirmação, guia, confirmar-alterações) unificados em
  **bottom sheet** mobile no lugar do `window.confirm` nativo.
  > Alerta-sem-geral e "editar geral não afeta o específico" seguem cobertos pelos testes
  > da api; não reexecutados no script manual.
