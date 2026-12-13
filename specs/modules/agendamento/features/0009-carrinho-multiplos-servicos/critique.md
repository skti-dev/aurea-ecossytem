# Crítica adversarial — [0009] Carrinho — múltiplos serviços

> Dois validadores independentes rodaram sobre spec+plan+tasks: **/spec-critique** (leitores
> adversariais api + agendar, mandato de falsificar) e **/invariantes-guard** (cenários concretos
> de violação das 3 invariantes). Este arquivo consolida os vereditos e os ajustes já aplicados.

## Veredito final: **GO** (confiança alta) — após ajustes

Classificação inicial dos validadores: **GO com ajustes** (spec-critique) + **NO-GO na invariante 3**
(invariantes-guard). **Todos os achados bloqueantes foram corrigidos** em `spec.md`/`plan.md`/
`tasks.md` nesta mesma sessão — o veredito consolidado pós-ajuste é **GO**.

## Achados e resolução

### /invariantes-guard

| Invariante | Veredito | Resolução |
|---|---|---|
| 1 — Isolamento | GO | Não falsificável: todo `where` de `ReservaServico` carrega `tenantId` próprio; posse por item via `{id, tenantId}` (`CalcularSlotsService.ts:54-68`); token/join por `{tenantId, ...}`. Nenhuma mudança necessária. |
| 2 — Entitlement | GO | Cadeia `.use()` inalterada (`publicRoutes.ts:41-45`), sem rotas novas; todo o custo do carrinho roda **dentro** do handler, após `ensureEntitlement`. |
| 3 — Superfície pública | **NO-GO → corrigido** | **Cenário:** teto anti-abuso contado 1×/hold + `itens.max(5)` deixava 1 IP congelar até **25 slots** (5× a garantia da 0003). **Fix aplicado:** contador incrementado **por item** (`+= itens.length`), teto dimensionado em **slots ativos por IP** (~15 afinável). Plano §Hold passo 6, Decisões travadas, tabela de invariantes, task A3 e a linha de endurecimento da spec atualizados. Validação forte e exposição mínima já passavam. |

### /spec-critique (leitores api + agendar) — GO com ajustes

Desenho central **sustentado** (relação Prisma `ReservaServico↔Reserva`, N locks tudo-ou-nada,
canonização por ms, snapshot, guard/ocupação por item). Falhas de **completude do inventário**,
todas corrigidas:

1. **[ALTA, api]** `ConsultarReservaPorTokenService` e `CancelarReservaPorTokenService` chamavam
   `montarReservaPublica` sem `include:{itens}` → quebra compile+runtime. **Fix:** adicionados ao
   plano (§Arquivos api) e à task **A7b**.
2. **[MÉDIA, api]** handler `POST /reservas/hold` em `publicRoutes.ts:92-99` destrutura campos
   singulares. **Fix:** listado no plano + task A7b (passar `{ itens }`).
3. **[MÉDIA-BAIXA, api]** `ConfirmarReservaService` `update` sem `include:{itens}`. **Fix:** plano
   §Confirmar + task A4 exigem `include` no `update` (ou re-fetch).
4. **[NOTA, api]** justificativa de "deadlock" supérflua (locks `SET NX` não-bloqueantes). **Fix:**
   redação do plano §Hold passo 5 corrigida ("ordem higiênica; não há espera/deadlock").
5. **[agendar]** G2 subespecificado (novo membro do `Passo`, resetar **só o rascunho** preservando a
   lista, breadcrumb `Passos` que mentiria, fonte do fuso por item). **Fix:** task G2 detalhada.
6. **[agendar]** G3 esquecia o subcomponente `Compartilhar` (`ReservaTokenPage.tsx:73-78,111-147`) e
   o caso de itens em **dias diferentes**. **Fix:** task G3 detalhada.

## Riscos residuais aceitos (não bloqueantes)

- **Amplificação de custo 5×** no hold (5 execuções do motor) — limitada pelo teto de 5 itens +
  rate-limit; feriados em cache não amplificam. Registrado no plano §Riscos.
- **Divergência total cliente×servidor** só se o catálogo mudar entre montar e confirmar — "o
  servidor manda" (snapshot). Aceito na spec.
- **Migração da `Reserva`** (destrutiva vs retrocompatível) — **decisão do gate** ainda aberta;
  recomendação: retrocompatível (copiar 0003 → 1 item cada). Não bloqueia o GO do planejamento.

## Nota de processo

A linha de endurecimento da `spec.md` (já aprovada) foi corrigida cirurgicamente para refletir o
fix da invariante 3 — é uma correção de segurança emanada do gate de validação, comunicada ao
Augusto.
