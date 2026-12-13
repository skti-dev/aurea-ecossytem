# Plano — [0007] Modelo de expediente — geral + por profissional

## Design técnico

Dois níveis de expediente, resolvidos por **referência ao vivo**:

- **Geral (tenant):** faixas de `DisponibilidadeSemanal` com `profissionalId = null`.
  Uma "coleção" por tenant. Espelha o padrão do `Bloqueio` (profissionalId nulável).
- **Específico (profissional):** faixas com `profissionalId = <id>`.
- `Profissional.segueExpedienteGeral: boolean` (default `true`) decide qual vale.
  - `true` → expediente efetivo = geral (ao vivo). Profissional **não tem** faixas
    próprias.
  - `false` → expediente efetivo = as faixas próprias do profissional.

Regras de transição (fonte de verdade no backend):
- **Virar específico** (`segueGeral=false`): copia (**seed**) as faixas do geral para o
  profissional e marca `segueExpedienteGeral=false`.
- **Voltar ao geral** (`segueGeral=true`): apaga as faixas próprias e marca
  `segueExpedienteGeral=true` (volta a seguir o geral ao vivo).
- **Definir disponibilidade específica** (`PUT /profissionais/:id/disponibilidade`):
  implica específico — marca `segueExpedienteGeral=false` e grava as faixas.
- **Editar o geral**: afeta só quem segue (linhas com `profissionalId=null`); nenhum
  específico é tocado.

**Guard de horário marcado (projetado, no-op hoje):** todas as mutações de expediente
(definir geral, definir específico, alternar modo) chamam um verificador
`VerificarAgendamentosAfetadosService.execute(...)` que **hoje sempre retorna "nada
afetado"** (não existe entidade de agendamento). Quando **alguma** faixa/dia afetado
tiver agendamento marcado (0003+), o serviço lança `AppError("...", 409,
"AGENDAMENTO_AFETADO")`. O contrato do erro e o gancho ficam prontos agora.

## Mudanças no contrato (@aurea/contracts)

Em `packages/contracts/src/modules/agendamento/index.ts`:

- `Profissional`: adicionar `segueExpedienteGeral: z.boolean()` (saída sempre presente).
- `ProfissionalInput`: **inalterado** (modo não é definido na criação; nasce `true` pelo
  default do banco). Criar profissional continua `{ nome, ativo }`.
- Novo `AlternarModoExpedienteInput = z.object({ segueGeral: z.boolean() })`.
- **Reuso:** expediente geral usa `DefinirDisponibilidadeInput` (entrada) e
  `FaixaDisponibilidade` (saída) — sem DTO novo de faixa.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Faixas do geral carregam `tenantId` + `profissionalId=null`; toda consulta/gravação filtra por `req.user.tenantId`. `segueExpedienteGeral` é campo do `Profissional` (já tem `tenantId` + índice). Seed/descarte operam no profissional já resolvido dentro do tenant. Rotas privadas resolvem tenant via `withTenant` (do usuário). | `schema.prisma:117` (Profissional + `@@index([tenantId])`), `schema.prisma:148` (DisponibilidadeSemanal + `tenantId`); `routes.ts:39-43` (`ensureAuthenticated→withTenant→ensureEntitlement`); `DefinirDisponibilidadeService.ts:22` (posse por `{id, tenantId}`) |
| Entitlement | Rotas novas (`/disponibilidade-geral`, `/profissionais/:id/expediente-modo`) entram sob o mesmo `agendamentoRoutes.use(...)`. | `routes.ts:39-43` |
| Superfície pública endurecida | Feature **só privada**. Nenhuma rota `public/*`. `apps/agendar` intocado. | Decisão da spec (Superfície); `routes.ts` só privadas |

## Verificação de premissas

| Premissa | Existe? | Evidência |
|---------|---------|-----------|
| `Bloqueio` já usa `profissionalId` nulável (padrão a espelhar) | ✅ | `schema.prisma:165-170` (`profissionalId String?`) |
| `DefinirDisponibilidadeService` centraliza gravação de faixas (delete+createMany) | ✅ | `DefinirDisponibilidadeService.ts:34-39` |
| `AppError` com código/HTTP para o erro reservado | ✅ | `apps/api/src/shared/errors/AppError.ts` (usado com `(msg, status, code)` em `CriarBloqueioService.ts:29`) |
| Contrato `Profissional`/`ProfissionalInput` para estender | ✅ | `packages/contracts/src/modules/agendamento/index.ts:63-76` |
| Painel já tem padrão de pendências + confirmação de diff | ✅ | `apps/painel/src/components/ConfirmarAlteracoesModal.tsx`, `ConfigPage.tsx` |
| Entidade de agendamento (reserva) para o guard real | ❌ (esperado) | Não existe na 0001; guard fica no-op + erro reservado; ligado na 0003 |

Premissa ❌ (agendamento) é **tratada** como no-op documentado — não vira tarefa que
assume o contrário.

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts` — `segueExpedienteGeral` em
  `Profissional`; `AlternarModoExpedienteInput`.

### api
- `apps/api/prisma/schema.prisma` — `DisponibilidadeSemanal.profissionalId` nulável
  (relação opcional); `Profissional.segueExpedienteGeral Boolean @default(true)`.
- `apps/api/prisma/migrations/<ts>_expediente_geral/migration.sql` —
  (1) `ALTER ... "agendamento_disponibilidade" ALTER COLUMN "profissionalId" DROP NOT
  NULL`; (2) `ALTER ... "agendamento_profissionais" ADD COLUMN "segueExpedienteGeral"
  BOOLEAN NOT NULL DEFAULT true`; (3) data: `UPDATE agendamento_profissionais SET
  "segueExpedienteGeral"=false WHERE id IN (SELECT DISTINCT "profissionalId" FROM
  agendamento_disponibilidade WHERE "profissionalId" IS NOT NULL)`.
- `apps/api/src/modules/agendamento/services/selects.ts` — `profissionalSelect` inclui
  `segueExpedienteGeral`.
- `services/disponibilidade/ObterExpedienteGeralService.ts` (novo) — faixas
  `where { tenantId, profissionalId: null }`.
- `services/disponibilidade/DefinirExpedienteGeralService.ts` (novo) — chama o guard;
  substitui faixas do geral (delete `where {tenantId, profissionalId:null}` +
  createMany com `profissionalId:null`).
- `services/disponibilidade/DefinirDisponibilidadeService.ts` (alterar) — chama o guard;
  `update Profissional set segueExpedienteGeral=false`; grava faixas do profissional.
- `services/profissionais/AlternarModoExpedienteService.ts` (novo) — `segueGeral=false`:
  seed (copia faixas do geral p/ o profissional) + flag false; `segueGeral=true`: apaga
  faixas próprias + flag true; ambos via `$transaction`; chama o guard.
- `services/agendamento-guard/VerificarAgendamentosAfetadosService.ts` (novo) — no-op
  hoje (retorna `{ afetados: 0 }`); ponto único onde a 0003 liga a tabela real; helper
  para lançar `AGENDAMENTO_AFETADO` (409).
- `services/profissionais/CriarProfissionalService.ts` e
  `ListarProfissionaisService.ts` (alterar) — retornam `segueExpedienteGeral`.
- `modules/agendamento/routes.ts` (alterar) — `GET/PUT /disponibilidade-geral`;
  `PUT /profissionais/:id/expediente-modo`.
- `container.ts` — registrar os services novos.
- Testes (Vitest) — ver seção api em tasks.

### painel
- `src/lib/api/agendamento.ts` — chamadas: obter/definir expediente geral; alternar modo.
- `src/hooks/useDisponibilidade.ts` (ou novo `useExpedienteGeral.ts`) — queries/mutations
  do geral e do modo.
- `src/pages/agendamento/DisponibilidadePage.tsx` — seletor de escopo (Geral × cada
  profissional); edição do geral (reusa o editor de turnos); por profissional, toggle
  "usa o geral / específico" com **seed** ao virar específico e **confirmação** ao voltar
  ao geral; remove o checkbox "trabalha nesse dia"; prévia reflete o efetivo.
- `src/pages/agendamento/ProfissionaisPage.tsx` — opção de criar expediente específico;
  **alerta não-bloqueante** quando não há geral configurado.
- `src/components/GuiaAgendamento.tsx` — ordem serviço → profissional → expediente geral.

### agendar
- Nenhum.

## Ordem de execução

contracts (`segueExpedienteGeral` + `AlternarModoExpedienteInput`, buildar) → api (schema
+ migration + guard no-op + services geral/modo/específico + rotas + container + testes)
→ painel (api/hooks + DisponibilidadePage + ProfissionaisPage + Guia). Buildar
`@aurea/contracts` antes dos apps.

## Riscos / rollback

- **`profissionalId` nulável:** conferir SQL do `migrate:dev` e o `prisma:generate`;
  garantir que as queries existentes de disponibilidade por profissional continuam
  corretas (agora `profissionalId` pode ser null nas linhas do geral — filtrar sempre).
- **⚠️ Armadilha do `deleteMany` do geral (achado do invariantes-guard):** o service
  existente `DefinirDisponibilidadeService.ts:35` apaga com `deleteMany({ where: {
  profissionalId } })` **sem `tenantId`** — seguro só porque `profissionalId` é não-nulo e
  verificado. Copiar esse padrão para o geral (`profissionalId: null`) **apagaria o geral
  de TODOS os tenants**. Mitigação obrigatória: toda leitura/gravação/exclusão do geral usa
  `where { tenantId, profissionalId: null }`; a leitura do geral dentro do seed também
  filtra por `tenantId`; testes de where-clause travam isso (tasks item (g)/(h)). Comentário
  de aviso no `DefinirExpedienteGeralService`.
- **Consistência modo × faixas:** invariante interna — "segue geral" ⇒ sem faixas
  próprias; "específico" ⇒ tem faixas. Garantida pelos services (seed/descarte/força de
  flag). Testes cobrem os três caminhos.
- **Guard no-op:** risco de virar dívida esquecida — mitigado deixando o service e o erro
  `AGENDAMENTO_AFETADO` nomeados e um teste que fixa o comportamento atual (no-op) + TODO
  apontando a 0003.
- **Migração de dados demo:** quem já tem faixas vira específico; sem perda. Reversível
  dropando coluna e voltando `profissionalId` a NOT NULL (após limpar linhas do geral).
- **UI cresce:** manter mobile-first e reusar `ConfirmarAlteracoesModal`/toasts/borda de
  pendências já existentes para o toggle de modo e a edição do geral.
