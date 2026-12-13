# critique — [0002] Motor de slots

- Confiança: **alta** (premissas verificadas contra o código real; citações auditadas)
- Veredito: **GO com ajustes**

Leitor adversarial independente (api + contracts) com mandato de falsificar. Resultado:
plano **buildável e bem ancorado** — citações `arquivo:linha` conferem, premissas de
schema/DI/testes se sustentam, "sem migration" é verdadeiro. Nenhuma premissa ❌ ficou
sem tratamento; nenhuma invariante ficou só afirmada. Mas **4 lacunas subespecificadas**
devem ser fixadas antes de codar.

## Ajustes obrigatórios antes do código (C1–C3)

- **C1 — Mapeamento `DiaSemana` (off-by-one real).** Enum é `domingo..sabado` = índice
  0..6 (`schema.prisma:86-94`, `contracts/index.ts:10-18`) = `Date.getDay()`. Mas **luxon
  `DateTime.weekday` é 1=segunda..7=domingo**. `array[dt.weekday]` estoura/desalinha; a
  forma correta (`array[dt.weekday % 7]`) é não-óbvia. **Ação:** travar o mapeamento em
  `diaSemanaNoFuso` e cobrir por teste (dia conhecido → enum esperado). Já é o tipo de
  borda que o motor.spec deve fixar.
- **C2 — Config pode não existir.** O pipeline lê `AgendamentoConfig` como se sempre
  houvesse linha (`plan.md:24-32`), mas `ObterConfigService.ts:14-20` prova que ela **é
  criada só no primeiro `PUT /config`** e cai para default (`?? AgendamentoConfigInput.
  parse({})`). Um tenant trial/demo sem config → `timezone`/antecedências `undefined` e o
  motor quebra **justo no caso do DoD** (`tasks.md:67`). **Ação:** `CalcularSlotsService`
  reusa `ObterConfigService` (ou o mesmo fallback), nunca `findUnique` cru.
- **C3 — `Date` na fronteira não carrega o offset do fuso.** A spec exige ISO **com offset
  do fuso** (`spec.md:136,48-50`), mas o plano confina luxon a `motor/` e passa `Date` nas
  fronteiras (`plan.md:42`, `projetar...: Date` em `plan.md:123`). `Date` serializa como
  `...Z` (UTC), **não** `-03:00`; e o contrato `Slot.inicio = datetime({offset:true})`
  **aceita `Z`**, então a validação não pega a regressão. **Ação:** o motor formata os
  limites do slot **no fuso do tenant** (luxon `toISO()`) e devolve **string ISO** (não
  `Date`) na saída — i.e. `motor/` também é dono da formatação de saída (refina a decisão
  "confinar luxon ao motor/", não a contradiz).

## Ajuste menor (C4)
- **C4 — `engines` não fixado.** `fetch` global depende de Node ≥18; `apps/api/package.json`
  não tem `engines`. Type-side OK (`@types/node ^20`, `lib ES2022`, sem DOM). **Ação
  (opcional):** adicionar `"engines": { "node": ">=18" }`. Baixo risco.

## Nits (não bloqueiam)
- `spec.md:95` diz "`tenantId` vem de `req.user`"; as rotas leem `req.tenant!.id`
  (`routes.ts:53`), que `withTenant` deriva de `req.user.tenantId`. A tabela de invariantes
  do plano já usa `req.tenant` (correto). Cosmético.
- Teste do serviço precisa também instanciar `ResolverExpedienteEfetivoService` com o mesmo
  mock de Prisma (o `plan.md:154-155` omite esse detalhe).
- Smell pré-existente: `ListarDisponibilidadeService.ts:29` lê `where { profissionalId }`
  **sem** `tenantId` (protegido só pela checagem de posse anterior). O resolver do motor
  adota a forma estrita `{ tenantId, profissionalId }` — escolha correta; não é defeito do
  plano.

## Dimensões
- **Produto:** resolve o problema (horários livres a partir do expediente efetivo + regras).
  Uma lacuna de produto para o gate: o motor não valida que o **profissional executa o
  serviço** (`ProfissionalServico`) — hoje geraria slots para um par inválido. Não é
  invariante; decidir se entra na 0002 ou fica para a 0003 (ver gate).
- **Direção cross-app:** `contracts → api` coerente; painel/agendar intocados; correto.
- **Invariantes:** ver `invariantes-guard.md` — **GO com ajustes** (travar where-clauses por
  teste; posse de serviço → 404).
- **Escopo/tasks↔plano/riscos:** alinhados; sem migration; deferrals (luxon, reservas
  no-op) tratados como tarefa/ponto de extensão, não ignorados.

**Falsos alarmes** (plano está certo): disponibilidade de dados no schema (sem migration),
luxon já marcada como ação, DI-por-token consistente com `container.ts:8`, parse de query
string sem coerção, padrão de teste com Prisma mockado, deferral no-op espelhando o guard
da 0007.
