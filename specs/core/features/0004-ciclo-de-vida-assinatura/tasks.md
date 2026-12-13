# Tarefas — [0004] Ciclo de vida da assinatura

> Primeira tarefa: criar a branch `feat/0004-ciclo-de-vida-assinatura`.
> ⚠️ **Não existe branch `sprint-NN` no repositório** — a base precisa ser confirmada no gate
> (o histórico recente vem sendo mergeado em `staging`).

## contracts (@aurea/contracts)

- [x] **c-1** Criar `src/core/assinatura.ts` com `EstadoAssinatura`, `DIAS_TRIAL = 14`,
  `DIAS_GRACA = 7`, `DIAS_CARVE_OUT = 90` — critério: os 5 estados do enum batem com a tabela do
  `plan.md` § 1.
- [x] **c-1b** `carveOutAtiva({ estado, fimDoAcesso, agora })` — critério: pura; `true` até
  `fimDoAcesso + 90d`, `false` depois; `false` imediato se o estado for `encerrada`. É o teto
  temporal do ajuste A1 e mora **junto** da outra regra de data, não espalhado no worker.
- [x] **c-2** Implementar `derivarEstadoAssinatura({ status, trialEndsAt, agora })` retornando
  `{ estado, liberado, fimDoAcesso }` — critério: função **pura**, `agora` sempre por parâmetro,
  zero `new Date()` no corpo.
- [x] **c-3** Definir `AssinaturaPainel` (schema zod) — critério: não expõe `id`, `tenantId` nem
  `createdAt` (exposição mínima).
- [x] **c-4** Reexportar em `src/core/index.ts` — critério: `import { derivarEstadoAssinatura }
  from "@aurea/contracts"` resolve nos três consumidores.
- [x] **c-5** Testes da função pura cobrindo **as 6 linhas** da tabela do plano, incluindo as
  bordas `agora === fim` e `agora === fim + 7d` (ambas ⇒ liberado) — critério: a linha
  `trial + trialEndsAt null ⇒ liberado` tem teste **nomeado como decisão deliberada**, para o
  fail-open não parecer bug.

## api

- [x] ~~**api-1** `env.ts`: `ASSINATURA_ENFORCEMENT`~~ — **REVERTIDA** (decisão do Augusto,
  2026-08-18). Foi implementada e depois **removida**: um switch que deixa todos os tenants
  liberados para evitar mostrar uma tela de bloqueio faz a feature nascer inerte. O bloqueio é
  o produto; quem resolve o "e agora?" é o paywall (p-6). Nenhuma env nova.
- [x] **api-2** `CriarEstabelecimentoService`: gravar `trialEndsAt = agora + DIAS_TRIAL` na criação
  da `Subscription` — critério: dentro da **mesma transação** que já cria tenant+user+subscription
  (`CriarEstabelecimentoService.ts:85-90`); nenhum novo round-trip. Invariante: isolamento.
- [x] **api-3** `EntitlementsService.assertAtiva`: derivar via `derivarEstadoAssinatura` e honrar o
  kill-switch — critério: 402 e code `ENTITLEMENT_REQUIRED` **inalterados**; nenhum consumidor
  existente precisa mudar. Invariante: entitlement.
- [x] **api-4** Criar `TenantAtivoService` (`core/tenants/services/`) — critério: `findUnique` por
  PK, devolve booleano de `status === "ativo"`. Invariante: isolamento.
- [x] **api-5** `ProcessarNotificacaoService`: trocar `EntitlementsService` por `TenantAtivoService`
  **+ `carveOutAtiva`**; resultado `"sem_entitlement"` → `"tenant_suspenso"`, mais
  `"carve_out_expirada"` — critério: throttle por destino e por tenant **permanece intacto**;
  descarte-sem-retry preservado; passados 90d de `fimDoAcesso` o job volta a ser descartado;
  comentário do topo do arquivo reescrito explicando a carve-out **e o teto**.
  Invariante: entitlement (exceção documentada e limitada).
- [x] **api-6** Criar `ObterAssinaturaService` — critério: lê pela PK composta
  `(tenantId, moduleKey)`. **Desvio do plano, na implementação:** `diasRestantes` NÃO é
  calculado aqui nem viaja no contrato. "Data local" para o servidor é o fuso do servidor, que
  não é o do lojista — a api não tem como saber quantos dias faltam *para ele*. Passaram a
  viajar as duas datas ISO, e o painel deriva com `diasAte` no navegador, que é a única máquina
  que conhece o fuso certo.
- [x] **api-7** Criar `core/subscriptions/routes.ts` com `GET /assinatura` e montar em
  `shared/http/routes.ts` — critério: cadeia `ensureAuthenticated → withTenant` **sem**
  `ensureEntitlement`, fora do prefixo de módulo; comentário justificando a exceção como o
  onboarding já faz. Invariante: entitlement (exceção documentada).
- [x] **api-8** ⚠️ **Antes** do split: teste que percorre o **stack real** do router público
  (`router.stack`) e confronta com uma **allowlist explícita** das rotas sem entitlement —
  critério (ajuste A3): rota **nova** caindo no grupo sem gate **quebra o teste** até ser
  adicionada conscientemente à allowlist. Um teste que só confere a lista conhecida documenta,
  mas não guarda — não serve. Invariante: superfície pública.
- [x] **api-9** Split de `publicRoutes.ts` em grupo COM / SEM entitlement — critério: token
  (consultar+cancelar) sai do gate; personalizacao/servicos/profissionais/slots/hold/confirmar
  ficam; **os dois** grupos mantêm rate-limit e `withTenant`; o grupo sem gate aplica
  `carveOutAtiva` (90d); api-8 passa a verde. Invariante: superfície pública + entitlement.
- [x] **api-10** Teste que **trava a precedência** de `TenantStatus` sobre a assinatura — critério:
  tenant `suspenso` com assinatura `ativa` ⇒ 404 `TENANT_NOT_FOUND` (não 402), inclusive nas rotas
  de token recém-liberadas. Invariante: isolamento + entitlement.
- [x] **api-11** Migration de backfill — SQL idempotente, só toca `status = 'trial' AND
  trialEndsAt IS NULL`, conta de `NOW()` e **não** de `createdAt`. **Aplicada no dev em
  2026-08-18** e conferida por leitura: 2 tenants, ambos `trial`, **0 linhas sem prazo**, prazos
  em 2026-09-01 (14,00 dias). O teste automatizado do ajuste A2 segue **não escrito** — asserção
  sobre estado do banco pós-migration exige Postgres real e a suíte roda com Prisma mockado —,
  mas a verificação empírica no dev cobre esta rodada.
- [x] **api-12** Testes (Vitest): trial no prazo ⇒ 200 · em graça ⇒ 200 · vencido ⇒ 402 · vencido +
  `ENFORCEMENT=false` ⇒ 200 · notificação de reserva existente com trial vencido ⇒ **enviada** ·
  **a mesma, 91 dias depois do fim do acesso ⇒ descartada** · token consultar/cancelar com trial
  vencido ⇒ 200 · **token 91 dias depois ⇒ 402** · hold/confirmar com trial vencido ⇒ 402 ·
  `GET /assinatura` com trial vencido ⇒ 200 · `GET /assinatura` de outro tenant ⇒ não alcançável.

## painel

- [x] **p-1** `lib/api/assinatura.ts` + hook React Query — critério: tipado por `AssinaturaPainel`.
- [x] **p-2** `AssinaturaPage` em `/assinatura` dentro do `AppLayout` — critério: mostra estado,
  data-limite e dias restantes; **sem preço**; linguagem leiga (sem "entitlement"/"trial" cru).
- [x] **p-3** `FaixaAssinatura` no `AppLayout` — critério: aparece em `em_graca` (sempre) e
  `em_teste` com ≤3 dias; some nos demais estados; não empurra o layout mobile.
- [x] **p-4** Interceptor de 402 em `lib/api.ts` — critério: redireciona **apenas** no code
  `ENTITLEMENT_REQUIRED`; 402 sem esse code não sequestra a navegação; sem loop em `/assinatura`.
- [x] **p-5** Rota em `routes.tsx` — critério: `/assinatura` alcançável com o módulo bloqueado
  (é o caso que importa).
- [x] **p-6** **PAYWALL** — `ExigeAssinatura` como layout route envolvendo as rotas do módulo:
  `vencida`/`encerrada` ⇒ `Navigate` para `/assinatura` **antes de a tela montar** (o interceptor
  de 402 sozinho deixaria a tela piscar). Critério: `/assinatura` fica **fora** da guarda;
  carregando não decide nada (senão pisca a cada navegação de quem está em dia); erro ao consultar
  **deixa passar** — a api é a autoridade e devolve 402, e trancar o painel por falha de rede
  nossa puniria o lojista por problema que não é dele.
- [x] **p-7** `AppLayout` esconde as duas barras de navegação do módulo quando bloqueado, e a
  `AssinaturaPage` vira paywall (título "Assine para continuar" + o que continua funcionando).

## agendar

- [x] **a-1** `AgendamentoIndisponivel` — critério: texto neutro, **sem** citar assinatura,
  pagamento ou inadimplência (invariante 3 — exposição mínima); mantém a marca do tenant.
- [x] **a-2** `AgendarPage` renderiza a tela no code `ENTITLEMENT_REQUIRED` — critério:
  `TemaTenant` **não é alterado**; `ReservaTokenPage` continua funcionando com o módulo vencido.
  Endurecimento da superfície pública.

## Validação final (Definition of Done)

- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts/api/painel/agendar
- [x] `pnpm --filter @aurea/api test` verde — **231 testes**, 28 arquivos
- [x] `pnpm build` de `@aurea/contracts` antes dos apps
- [ ] Fluxo manual (Augusto, no browser): trial normal · faixa de aviso · trial vencido no painel ·
  link público vencido · link de token de reserva existente ainda vivo
