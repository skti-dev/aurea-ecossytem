# Plano — [0001] Fundação do módulo de agendamento

> Investigação: não disparei leitores em paralelo por app — o scaffold foi escrito nesta
> mesma sessão e é integralmente conhecido (evidências abaixo citam arquivos reais).

## Design técnico

Feature 100% de **configuração** (superfície privada). Sem motor de slots, sem tela
pública. O módulo é **dono da sua config e dos seus dados**; nada no schema do núcleo
muda.

### Decisões de modelagem
- **Tenant nas tabelas do módulo = `tenantId String` + `@@index`, SEM relação Prisma com
  `Tenant`.** Mantém o módulo desacoplado do modelo core (não edita `Tenant`). Cascade na
  exclusão de tenant é raro e será tratado depois (app/migration), não via FK agora.
- **"Profissional"** é o recurso genérico (cobre manicure/dentista/cadeira/sala).
- **Config do módulo** em `AgendamentoConfig` (1 linha por tenant, PK = `tenantId`).
- **Hora** como string `"HH:mm"` (validada por regex); **dia da semana** como enum.
- **Serviços via Prisma direto** nos services (`@injectable`), como o `EntitlementsService`
  do scaffold; extração de repositório fica para quando o núcleo crescer (ver
  `apps/api/CLAUDE.md`).

## Mudanças no contrato (@aurea/contracts)

Novo diretório `packages/contracts/src/modules/agendamento/index.ts`, re-exportado em
`src/index.ts`. Schemas zod + tipos:

- `DiaSemana` = enum `domingo|segunda|terca|quarta|quinta|sexta|sabado`.
- `HoraMinuto` = string regex `^([01]\d|2[0-3]):[0-5]\d$`.
- `ServicoInput` = `{ nome, descricao?, valorCentavos:int≥0, duracaoMin:int>0, bufferMin?:int≥0, ativo:boolean=true }`; `Servico` = `ServicoInput & { id, midiaKey?:null }`.
- `ProfissionalInput` = `{ nome, ativo:boolean=true }`; `DefinirServicosInput` = `{ servicoIds: uuid[] }`.
- `FaixaDisponibilidadeInput` = `{ diaSemana, horaInicio, horaFim }` (refine `fim>inicio`);
  `DefinirDisponibilidadeInput` = `{ faixas: FaixaDisponibilidadeInput[] }` (substitui o dia inteiro).
- `BloqueioInput` = `{ profissionalId?:uuid|null, inicio:datetime, fim:datetime, observacao? }` (refine `fim>inicio`).
- `AgendamentoConfigInput` = `{ timezone="America/Sao_Paulo", antecedenciaMinHoras:int≥0=0, antecedenciaMaxDias:int>0=60, bufferPadraoMin:int≥0=0, atendeFeriadosNacionais:boolean=false }`.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida | Evidência |
|-----------|------------------|-----------|
| Isolamento por tenant | Todo modelo tem `tenantId`+índice; todo service recebe `tenantId` de `req.tenant` (que vem de `req.user.tenantId`) e filtra por ele; `findFirst({where:{id,tenantId}})` nunca `findUnique(id)` sozinho para dado de tenant; uniques compostos com `tenantId` | `apps/api/src/shared/http/middlewares/withTenant.ts` (usa `req.user.tenantId` na privada) |
| Entitlement | Toda rota passa por `ensureEntitlement("agendamento")` após `withTenant` | `apps/api/src/shared/http/middlewares/ensureEntitlement.ts`, `EntitlementsService.ts` |
| Superfície pública endurecida | N/A — feature só privada; nenhuma rota `public/*` criada | — |

Ordem dos middlewares em toda rota: `ensureAuthenticated` → `withTenant` → `ensureEntitlement("agendamento")`.

## Verificação de premissas

| Premissa | Status | Evidência / ação |
|----------|--------|------------------|
| Middleware de tenant/entitlement existe e é reutilizável | ✅ | `apps/api/src/shared/http/middlewares/*`, `EntitlementsService` |
| Catálogo `agendamento` + assinatura existem para testar | ✅ | `apps/api/prisma/seed.ts` (tenant `demo` + trial) |
| Contratos compartilhados têm onde morar | ✅ | `packages/contracts/src/modules/` (a criar) |
| **Assinante consegue autenticar no painel para chamar as rotas privadas** | ❌ **BLOQUEANTE (painel)** | Existe `ensureAuthenticated` (valida JWT), mas **não existe endpoint de login que emita o JWT**, nem tela de login no painel. Ver "Riscos". |

> A premissa ❌ **não** vira tarefa que a ignora. As partes **contracts + api** (com testes
> via token de teste assinado) seguem; a parte **painel** fica bloqueada até existir auth.

## Arquivos por app (criar/alterar)

### contracts (@aurea/contracts)
- **criar** `src/modules/agendamento/index.ts` (schemas acima)
- **alterar** `src/index.ts` (re-export do módulo)

### api (apps/api)
- **alterar** `prisma/schema.prisma` — modelos `Servico`, `Profissional`,
  `ProfissionalServico`, enum `DiaSemana`, `DisponibilidadeSemanal`, `Bloqueio`,
  `AgendamentoConfig` (todos com `tenantId String` + `@@index`, `@@map` prefixado
  `agendamento_*`). Rodar `migrate:dev` (migration inicial do módulo).
- **criar** `src/modules/agendamento/services/`:
  - `servicos/`: `CriarServicoService`, `ListarServicosService`, `AtualizarServicoService`, `AlternarAtivoServicoService`
  - `profissionais/`: `CriarProfissionalService`, `ListarProfissionaisService`, `AtualizarProfissionalService`, `DefinirServicosDoProfissionalService`
  - `disponibilidade/`: `DefinirDisponibilidadeService`, `ListarDisponibilidadeService`, `CriarBloqueioService`, `ListarBloqueiosService`, `RemoverBloqueioService`
  - `config/`: `ObterConfigService`, `AtualizarConfigService` (upsert)
- **substituir** `src/modules/agendamento/routes.ts` — routers privados por recurso,
  cada handler valida com o schema de `@aurea/contracts`, resolve o service via
  `container`, e responde. Todos sob `ensureAuthenticated → withTenant → ensureEntitlement`.
- **criar** testes Vitest: isolamento por tenant (um tenant não lê/edita dado de outro),
  entitlement (402 sem assinatura), e regras (duração>0, fim>início, faixa válida).

### painel (apps/painel) — **bloqueado por auth (ver premissas)**
- `src/lib/api/agendamento.ts` (axios), `src/hooks/use{Servicos,Profissionais,Disponibilidade,AgendamentoConfig}.ts` (React Query)
- `src/pages/agendamento/{Servicos,Profissionais,Disponibilidade,Config}Page.tsx` + navegação
- Depende de: sessão autenticada (token no header) — ver decisão de sequenciamento.

## Ordem de execução

1. **contracts** (define os schemas) →
2. **api** (schema+migration → services → rotas → testes) →
3. **[pré-requisito do painel] core auth do assinante** (login/JWT) — ver Riscos →
4. **painel** (lib/api → hooks → páginas)

Partes 1–2 são independentes e já entregam valor testável (via token). 3–4 dependem da decisão de auth.

## Riscos / rollback

- **BLOQUEANTE — auth do assinante inexistente.** As rotas privadas exigem JWT, mas não
  há login. **Recomendação:** criar uma spec `core` mínima **`core/0001-auth-assinante`**
  (endpoint `POST /auth/login` que valida `senhaHash` e emite JWT com `sub|tenantId|role`,
  + tela de login no painel + interceptor axios) **antes** da parte painel da 0001. É core
  porque serve a todos os módulos. **Decisão do gate:** (a) fazer o core auth primeiro, ou
  (b) entregar 0001 como **api+contracts only** agora e o painel depois do auth.
- **Edição do schema core:** optei por não relacionar as tabelas do módulo ao `Tenant`
  via FK — então não há mudança no modelo core (menor risco, sem migration no núcleo).
- **Rollback:** a migration inicial do módulo é aditiva (tabelas novas `agendamento_*`);
  reverter = `migrate` para baixo / dropar as tabelas do módulo. Nada no núcleo é tocado.
- **Fuso/`HH:mm`:** guardamos horas como texto local do tenant; a conversão para
  instantes reais (com timezone) é responsabilidade do motor (0002), não desta feature.
