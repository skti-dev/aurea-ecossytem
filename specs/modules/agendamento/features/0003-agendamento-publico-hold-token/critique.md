# critique — [0003] Agendamento público (hold + token)

- Confiança: **alta** (premissas verificadas contra o código real; citações auditadas)
- Veredito: **GO com ajustes**

Leitor adversarial independente (api + contracts + agendar) com mandato de falsificar
premissas/decisões. Resultado: **arquitetura aprovada e bem ancorada** — as citações
`arquivo:linha` batem, os pontos de extensão da 0002/0007 existem como descritos, "sem Redis /
sem `Reserva` hoje" é verdadeiro, e o reuso de `CalcularSlotsService`/`motor/tempo.ts` é
legítimo (não artificial). **5 ajustes concretos (C1–C5)** + 1 nit de arquivo devem ser
fechados antes de codar — todos **já incorporados** ao `plan.md`/`tasks.md`.

## Ajustes obrigatórios antes do código (C1–C5)

- **C1 — Ordem de montagem dá 401 na superfície pública.** `shared/http/routes.ts:15` monta
  `agendamentoRoutes` (com `ensureAuthenticated` no router inteiro, `routes.ts:45-49`) no
  prefixo `/modules/agendamento`. Express casa por prefixo + ordem; `publicRoutes` montado
  **depois** → `/public/*` dispara 401 antes de ser alcançado. **Ação:** montar `publicRoutes`
  **antes** do privado (idealmente exportando ambos do módulo). Falha fechada, mas trava a
  superfície inteira. **[incorporado]**
- **C2 — Canonizar o instante no servidor (overbooking + revalidação frágil).** Chave
  `hold:{tenant}:{prof}:{inicioISO}` com a **string crua** do cliente: `Z` vs `-03:00`
  (mesmo instante) geram **chaves distintas** → ambos passam no `SET NX` → overbooking. E
  checar pertinência por igualdade de string é frágil. **Ação:** parsear `inicio` para **epoch
  ms** e usar o valor canônico na chave **e** na pertinência (por instante numérico); derivar
  "o dia" pelo **fuso do tenant**. **[incorporado]**
- **C3 — `publicRoutes` precisa de `Router({ mergeParams: true })`.** Sub-router não herda
  `:tenantSlug` sem `mergeParams`. Hoje funciona via header `x-tenant-slug`
  (`apps/agendar/src/lib/api.ts`), mas um GET direto pelo navegador (sem header) cairia em
  `TENANT_REQUIRED`. **Ação:** `mergeParams: true` (path autoritativo, defesa em profundidade).
  **[incorporado]**
- **C4 — Fiação de teste do `HoldStore`.** O singleton `RedisHoldStore` é resolvido lazy;
  `reservas.http.spec` batendo numa rota de hold abriria socket Redis real e travaria. **Ação:**
  specs HTTP de hold **sobrescrevem** `"HoldStore"` com `HoldStoreMemoria` antes do
  `createApp()` (padrão `slots.http.spec.ts:13-29`); `RedisHoldStore` com `lazyConnect`.
  **[incorporado]**
- **C5 — "Estado proposto" do `AlternarModoExpedienteService`.** O guard é chamado em `:38`,
  mas o geral só é lido em `:53` (ramo `else`). Ao voltar ao geral (`segueGeral=true`) o
  efetivo do profissional **vira o geral** → o service deve **ler o geral antes** do guard e
  passá-lo como proposto (nos dois sentidos). Os outros 3 call-sites já têm o payload em mãos
  (`DefinirDisponibilidade`, `DefinirExpedienteGeral`, `CriarBloqueio`). **[incorporado]**

## Nits menores
- **N1 — `selects.ts` já existe** (exporta `faixaSelect`/`profissionalSelect`/`bloqueioSelect`/
  `mapProfissional`). Plano/tasks diziam "**criar**" — corrigido para "**alterar**" (adicionar
  `reservaPublicaSelect`). **[incorporado]**
- **N2 — Guard fora da config.** `AtualizarConfigService` não chama o guard; mudar
  `timezone`/`atendeFeriadosNacionais`/`antecedenciaMaxDias` também pode invalidar reserva.
  Correto per escopo (0003 lista só expediente/bloqueio) — **documentado como limitação v1**.
- **N3 — Redação do token.** `spec.md` sugeria "emite o token no confirmar" enquanto a coluna
  `token @unique` é NOT NULL desde o hold. **Reconciliado:** token **gerado no hold**,
  **revelado no confirmar**.
- **N4 — Convenção de mount.** Montar em `shared/http/routes.ts` foge do "cada módulo registra
  suas rotas"; considerar exportar público+privado do módulo (também ajuda no C1).

## Falsos alarmes (o plano acertou)
- **FA1 — Reuso de `motor/tempo.ts` no guard NÃO é artificial:** a `Reserva` guarda instantes
  reais; as faixas propostas são "HH:mm" locais → projetar por data exige `projetarLocalNoFuso`;
  `intervalosSobrepoem` é reuso legítimo. Só a "cobertura" é comparação numérica trivial.
- **FA2 — `token @unique` NOT NULL não é contradição:** gerado no hold, não retornado em
  `HoldCriado`, revelado em `ReservaPublica`/confirmar. Consistente.
- **FA3 — Reuso de `CalcularSlotsService` na superfície pública é sólido:** assinatura aceita
  `tenantId: string` (`.ts:46-52`); o GET público passa `req.tenant!.id` igual ao privado.
- **FA4 — Tipos do provider batem:** `ContextoOcupados`/`IntervaloOcupado` (`{inicio,fim}` Date)
  — o `findMany` mapeia os `Date` do Prisma direto.
- **FA5 — Redis não quebra `pnpm dev` nem os testes:** `REDIS_URL` com default + `lazyConnect`
  + fake em memória; fail-closed só morde no hold.
- **FA6 — Infra confere:** `container.ts:19`, ramo anônimo do `withTenant`, `ensureEntitlement`
  agnóstico, `authRateLimiter.ts`, `react-router-dom` presente porém `App.tsx` scaffold,
  `apiDoTenant` real, `Tenant.slug @unique`, DTOs públicos mapeiam colunas reais (internos
  excluídos), e **não** existe `Reserva`/`ioredis`/Redis no repo — tudo como declarado.

## Dimensões
- **Produto:** entrega o fluxo ponta-a-ponta do consumidor-final (o que faltava após 0002/0007)
  e liga os dois ganchos no-op. Escopo respeita 0004/0005/0006 (gestão/upload/notificações fora).
- **Direção cross-app:** `contracts → api → agendar` coerente; painel intocado.
- **Invariantes:** ver `invariantes-guard.md` — **GO com ajustes** (IG1 enumeração de
  seguidores; C1 ordem de mount; IG3 params de path; C2 instante canônico; 2 residuais).
- **Escopo/tasks↔plano/riscos:** alinhados; deferrals (Redis, `Reserva`, router do agendar)
  tratados como tarefa explícita; DoD cobre corrida, guard, exposição e isolamento.

**Resumo:** feche C1–C5 + N1 (todos já refletidos) e implemente. Nenhum NO-GO.
