# Veredito adversarial — [0004] Ciclo de vida da assinatura

> `/invariantes-guard` sobre spec+plan+tasks (plano **não** implementado). Mandato: falsificar.
> Data: 2026-08-18.

## Resumo

| Invariante | Veredito |
|---|---|
| 1 — Isolamento por tenant | **GO** |
| 2 — Entitlement | **GO com ajustes** — 1 cenário de violação construído (A1), corrigido |
| 3 — Superfície pública endurecida | **GO com ajustes** (A2, A3) |

---

## Invariante 1 — Isolamento por tenant: **GO**

Tentativas de falsificação e por que falharam:

- **Acesso cruzado pela rota de token liberada do entitlement.** Falhou. Os dois serviços usam
  `findFirst({ tenantId, token })` — nunca `findUnique({ token })` — e o comentário do arquivo
  já registra isso como decisão de invariante
  (`ConsultarReservaPorTokenService.ts:16,27`; `CancelarReservaPorTokenService.ts:19,33`).
  Sair do `ensureEntitlement` **não toca** o escopo por tenant: quem resolve o tenant é o
  `withTenant`, que permanece.
- **`GET /assinatura` alcançando outro tenant.** Falhou. Leitura pela PK composta
  `(tenantId, moduleKey)` com `tenantId` de `req.tenant`, que em rota privada vem de
  `req.user.tenantId` e nunca de header/param (`withTenant.ts:19`).
- **Vazamento além do necessário.** `AssinaturaPainel` não carrega `id`, `tenantId` nem
  `createdAt` (plan § contrato). Nenhum modelo novo, nenhuma query nova sem `tenantId`.

---

## Invariante 2 — Entitlement: **GO com ajustes**

### Carve-out (1) — `GET /assinatura` sem gate: **sustenta**

Precedente real: o onboarding já é exceção documentada pelo mesmo motivo estrutural — é ele que
*cria* o entitlement (`core/onboarding/routes.ts:14`, `CriarEstabelecimentoService.ts:44`).
`/assinatura` é o simétrico: é ela que *explica* o entitlement. Nenhum recurso de módulo é
servido pela rota; ela devolve o estado da própria cobrança. Não falsifiquei.

### Carve-out (2) — token e notificação sob `TenantStatus`

**Ataque (b) — token enumerável ⇒ FALHOU.** O token é
`randomBytes(24).toString("base64url")` (`services/reservas/tokens.ts:8`) = **192 bits** de
entropia, e a busca é escopada por tenant. Tirar o entitlement **não amplia** superfície: quem
não tem o token continua não achando nada, e o rate-limit segue no router.

**Ataque (a)/(c) — a cauda é finita? ⇒ 🔴 PARCIALMENTE PROCEDENTE. Cenário concreto:**

1. Tenant em trial configura `antecedenciaMaxDias = 3650`. O contrato aceita:
   `z.number().int().positive()` — **sem teto**
   (`packages/contracts/src/modules/agendamento/index.ts:180`).
2. Cria reservas espalhadas pelos próximos 10 anos, pela superfície pública, dentro do próprio
   horizonte que ele mesmo configurou.
3. O trial vence. `hold`/`confirmar` passam a 402 — **nenhuma reserva nova**. ✅ Essa parte da
   minha alegação se sustenta.
4. **Mas** `ProcessarNotificacaoService`, já sem `assertAtiva`, segue enviando confirmações e
   lembretes dessas reservas **por 10 anos**, à nossa custa, com assinatura zero.

A alegação "a cauda é finita e drena sozinha" é **verdadeira na letra e enganosa na prática**:
a cauda é finita, mas seu comprimento é limitado por `antecedenciaMaxDias`, que não tem teto.
O throttle por tenant (`NOTIF_TENANT_LIMITE`) limita a **taxa**, nunca a **duração**. Não é
tier-grátis do produto (ele não recebe agendamento novo), mas é **infraestrutura nossa de graça
por tempo indeterminado**.

> **Ajuste A1 (aplicado):** a carve-out passa a ser limitada **no tempo**, não pelo esvaziamento
> da agenda — honrada por no máximo **90 dias após `fimDoAcesso`**. 90 > o default de 60 dias de
> `antecedenciaMaxDias`, então o lojista honesto com a agenda cheia fica **inteiramente** coberto,
> e a cauda passa a ser limitada **por construção**, independente do que o tenant configure.
> Vale para os dois membros da carve-out (worker e rotas de token).

> **Achado lateral (fora desta spec):** `antecedenciaMaxDias` sem `.max()` também deixa um tenant
> pedir geração de slots num horizonte absurdo. Pré-existente, causa distinta → vira item novo do
> roadmap, não escopo daqui.

### Fail-open (`trial` + `trialEndsAt = null`): **sustenta, com ajuste**

A defesa se mantém: é gate de **cobrança**; isolamento (inv. 1) e endurecimento (inv. 3) não
dependem dele em ponto nenhum, e a linha nula só existe por falha nossa de backfill.

O problema real não é segurança, é **silêncio**: somando o fail-open ao kill-switch
`ASSINATURA_ENFORCEMENT`, passam a existir **duas** formas de o gate não estar valendo sem que
ninguém perceba.

> **Ajuste A2 (aplicado):** log de arranque explícito quando `ASSINATURA_ENFORCEMENT=false`, e
> teste afirmando que após o backfill **não sobra** nenhuma linha `trial` com `trialEndsAt` nulo.
> Converte "silencioso" em "visível".

### Kill-switch: **sustenta**

É a única alavanca de rollback num projeto sem pipeline (context-map §7) e sem tela
administrativa (#15 não existe). Desarmar o gate não abre acesso cruzado nem superfície — só
volta ao comportamento de hoje, que é o estado atual de produção. Coberto pelo A2.

### Split do `publicRoutes.ts`: **procedente — o teste como estava não fechava**

A tarefa api-8 dizia "teste que enumera as rotas e afirma quais exigem entitlement". Um teste
que confere **a lista conhecida** documenta, mas não guarda: uma rota adicionada **depois**, no
grupo errado, passa despercebida.

> **Ajuste A3 (aplicado):** api-8 passa a enumerar o **stack real do router** (`router.stack`)
> contra uma allowlist explícita das rotas sem gate. Rota nova no grupo sem entitlement **quebra
> o teste** até alguém adicioná-la conscientemente à allowlist.

---

## Invariante 3 — Superfície pública endurecida: **GO com ajustes**

- **Rate-limit preservado:** o `use` do router aplica `rateLimitPublicoLeitura` a ambos os grupos
  e `rateLimitPublicoCriacao` segue nas rotas de escrita, inclusive
  `token/:token/cancelar` (`publicRoutes.ts:42-45,128`). Validação zod dos params inalterada
  (`TokenParam` = `min(10).max(200)`).
- **Exposição mínima:** a tela pública de indisponibilidade não pode revelar motivo comercial —
  já é critério C10 e tarefa a-1. Não falsifiquei.
- **Achado nomeado (não bloqueante):** com a carve-out, `POST token/cancelar` de um tenant
  **sem assinatura** ainda dispara e-mail de saída, porque `CancelarReservaPorTokenService`
  chama `aoCancelar` (`CancelarReservaPorTokenService.ts:50-52`). Ou seja: rota **pública e
  anônima** provoca envio externo custeado por nós, para um tenant não pagante. Fecham o caso:
  (a) a idempotência — só dispara na transição real, `reserva.status !== "cancelada"` (`:49`);
  (b) o throttle por destino e por tenant; (c) o novo teto de 90 dias (A1). Fica **registrado na
  spec** em vez de descoberto depois.

---

## Confirmação pedida sobre `TenantStatus`

**CONFIRMADO.** `withTenant.ts:22` (`if (!tenant || tenant.status !== "ativo")` → 404
`TENANT_NOT_FOUND`) roda nas duas superfícies e **antes** do `ensureEntitlement`, pela ordem
obrigatória de `invariantes.md`. Cobertura existente: `reservas.http.spec.ts:65` e
`AutenticarAssinanteService.spec.ts:66`. A precedência alegada **já é fato**; a tarefa api-10
(teste de trava) é a resposta correta, e não implementação nova.

## Veredito final

**GO com ajustes** — A1, A2 e A3 aplicados a spec/plan/tasks antes do gate. Sem cenário de
violação remanescente.
