# invariantes-guard — [0004] Gestão da agenda no painel

Veredito por invariante após tentativa adversarial de falsificação (spec+plan+tasks, com
leitura do código atual). **Resumo: GO** — nenhuma violação plausível encontrada; 3 ajustes de
implementação (não bloqueantes) registrados.

## 1. Isolamento por tenant — **GO**

Cenários testados para vazar/cruzar tenant:

- **Reagendar/cancelar reserva de outro tenant (A logado ataca reserva de B):** as ações localizam
  por `findFirst({ id, tenantId })` (plan.md §2/§3). `tenantId` vem de `req.tenant!.id`, populado por
  `withTenant` que, com `req.user` presente, resolve `prisma.tenant.findUnique({ id: req.user.tenantId })`
  — **nunca** de param/header (`withTenant.ts:18-20`). Reserva de B → `findFirst` retorna null → 404.
  **Não falsificável.**
- **Item de outra reserva/tenant via param `:itemId`:** item localizado por `{ id, reservaId, tenantId }`
  (plan.md §3.2). Param cruzado → null → 404. **Não falsificável.**
- **Exclusão maliciosa via `excluirReservaServicoId` para forçar double-book:** o parâmetro vira
  `id: { not: X }` **dentro** de um `where` já preso a `{ tenantId, profissionalId }`
  (`ReservasOcupadasProvider.ts:56-68`). Excluir um id que não é do tenant não remove nada além do
  escopo do tenant; e o `itemId` é validado como pertencente à reserva+tenant **antes** de ser passado
  (plan.md §3, ordem 1-2). Não há caminho para descontar ocupação de outro tenant. **Não falsificável.**
- **Vazamento por serialização:** `montarReservaPainel` deve **omitir** `tenantId`/`segredoHold`
  (spec §Resultado; tasks api item 2). Diferente de `montarReservaPublica` (que também esconde
  consumidor). Coberto por tarefa e por teste (tasks: "não vaza `tenantId`").
- **Token:** o painel **nunca** usa `token` (só `id`+`tenantId`); token continua exclusivo do
  self-service público. Sem chave global cross-tenant introduzida.

Evidência de que a leitura de ocupação já é tenant-safe e a exclusão é aditiva:
`ReservasOcupadasProvider.ts:56-68` (where com `tenantId`), `select: { inicio, fim }` (não seleciona
`id`, então add de `id:{not}` no where é puramente aditivo).

## 2. Entitlement — **GO**

- Todas as 4 rotas novas entram **no router `agendamentoRoutes` existente**, cujo
  `.use(ensureAuthenticated, withTenant, ensureEntitlement("agendamento"))` cobre o prefixo inteiro
  (`routes.ts:73-77`). Qualquer `GET/POST` adicionado nesse router herda a cadeia.
- **Cenário de falha:** montar as rotas num sub-router sem a cadeia → violaria. **Mitigado** por
  tarefa explícita ("dentro do router já autenticado/entitled") e pelo padrão de todo o arquivo. Sem
  assinatura ativa/trial → 402 antes do handler (`ensureEntitlement.ts:10-25`). **Não falsificável**
  se a tarefa for seguida.

## 3. Endurecimento da superfície pública — **GO (não se aplica diretamente)**

- **Nenhuma rota nova é `public/*`** — todas exigem login. Não há nova exposição anônima.
- **Angulo adversarial (não enfraquecer o público):** o reagendamento adquire/libera locks na mesma
  namespace `hold:{tenantId}:{prof}:{instanteMs}` do fluxo público. A chave inclui `tenantId` (escopo
  próprio) e a operação é **fail-closed** (lock tomado por um hold público simultâneo → 409
  `SLOT_EM_HOLD`, não grava). Uma corrida painel×público no mesmo instante é arbitrada por `SET NX` —
  **não** abre overbooking nem enfraquece o hold público. **Não falsificável.**
- PII do consumidor em `GET /reservas` é do **próprio tenant**, superfície privada — correto.

## Ajustes de implementação (não bloqueantes)

1. **Nome/assinatura reais:** a interface é `ocupados(ContextoOcupados)` (não `reservasOcupadas`).
   Adicionar `excluirReservaServicoId?: string` a `ContextoOcupados` **e** ao input de
   `CalcularSlotsService.execute`, propagando como `id: { not }` no `where` (default ausente = no-op).
   Ref.: `ReservasOcupadasProvider.ts:6-19,49-68`.
2. **Revalidação por instante exato:** o `ReagendarItemService` deve exigir slot livre **exatamente**
   em `novoInicio` (instante canônico via `motor/tempo.ts`), não apenas "algum slot na janela" — senão
   permitiria gravar num instante não ofertado. Já previsto no plan §3.4; reforçar no teste.
3. **Ordem: validar posse antes de excluir/travar:** carregar reserva+item por `{ id, tenantId }` /
   `{ id, reservaId, tenantId }` **antes** de chamar o motor com exclusão ou tocar o Redis. Já no
   plan §3 (ordens 1-2); manter.

**Conclusão: GO.** As 3 invariantes se sustentam. Pode seguir ao gate.
