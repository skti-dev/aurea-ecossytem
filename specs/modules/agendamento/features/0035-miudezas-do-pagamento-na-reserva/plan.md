# Plano — [0035] Miudezas do pagamento na reserva

Spec: `spec.md` (D1–D4). Só api; sem contrato, rota ou migration.

## Design técnico

### T1 — Finalizar: relógio pós-Stripe (D1, #166)

`apps/api/src/modules/agendamento/services/pagamentos/FinalizarPagamentoService.ts`

- `:86` passa a se chamar `agoraAntes` e só é usado no ramo `criando` (`:89-95`).
- Depois do `retrieve` e da conferência do id (`:111-114`): `const agora = this.relogio.agora();` — o resto do
  `nucleo` (`:116-163`) e o `aoPagar` recebem este.
- Comentário do passo 6 (`:269-270`) atualizado: o `agora` já é pós-Stripe; a releitura sob a trava segue decidindo a
  sobreposição.

### T2 — Finalizar: `devolver` honra o `boolean` (D3, #168a)

`devolver` (`:178-195`) passa a devolver o desfecho final, para não espalhar `if` nos 8 chamadores (`:207, :214, :238,
:249, :252, :273, :284, :287`):

```ts
const devolver = async (motivo, extra = {}, desfecho: DesfechoFinalizacao = "pagamento_devolvido") => {
  const ok = await this.escritor.devolverSessao({ ... , agora });
  if (!ok) return this.devolucaoNaoCasou(sessao);
  await this.reembolsarSeFora(entrada, sessao.id);
  return desfecho;
};
```

- Passo 1: `return devolver("valor_divergente", {}, "pagamento_divergente");` (hoje ignora o retorno e devolve
  `pagamento_divergente` à parte, `:207-208`).
- `devolucaoNaoCasou(sessao)`: relê `sessaoPagamento.findFirst({ where: { id, tenantId }, select: { status } })`;
  status em `["paga", "reembolso_pendente", "reembolsada", "reembolso_falhou"]` ⇒ log (ids) + `"nada"`; senão ⇒
  `this.conflito(sessao)`. A lista é a mesma do topo do `nucleo` (`:79`): extrair para uma constante local
  `SESSAO_COM_DESTINO` e usar nos dois lugares.

### T3 — Iniciar: pré-conferência do teto, Redis → banco, `restaurar` (D2, D2b, #167)

`apps/api/src/modules/agendamento/services/pagamentos/IniciarPagamentoService.ts`, `dentroDaTrava`:

1. **Teto na releitura de dentro da trava (D2b.1, CR3).** `:194-197`: o `select` ganha `sessoesCriadas`;
   `const noTeto = (atual?.sessoesCriadas ?? 0) >= MAX_SESSOES_POR_RESERVA`. `tratarAnterior(entrada, anterior, agora,
   noTeto)`: depois do ramo `processando` e do reaproveitamento da URL (inalterados) e antes do `expirarOuFinalizar`,
   `if (noTeto) throw limite();`. O ramo `criando` continua encerrando (sem Stripe).
2. **Releitura depois do `tratarAnterior` (D2b.2)**, entre o passo 6 (prazos, `:216-218`) e o 7 (disjuntor, `:231`):
   ```ts
   const antes = await this.prisma.pagamentoReserva.findFirst({
     where: { id: pagamento.id, tenantId }, select: { status: true, sessoesCriadas: true }
   });
   if (antes?.status === "pago") throw jaPago();
   if (!antes || antes.status !== "em_andamento") throw encerrado();
   if (antes.sessoesCriadas >= MAX_SESSOES_POR_RESERVA) throw limite();
   ```
   (`jaPago`/`encerrado` extraídos das mensagens já usadas em `:149-156` e `:198-203`, sem mudar texto.)
3. **9a — Redis primeiro, `try` só nas chamadas (CR2/A1):**
   ```ts
   const chaves = chavesDoHold(tenantId, itens);
   const redis = await this.prolongarTravas(chaves, entrada.segredoHold, ttl, donoPeloRedis); // "ok" | "negou" | "lancou"
   if (redis !== "ok") {
     await this.compensar(tenantId, pagamento.reservaId, chaves, entrada.segredoHold, devolverTudo);
     throw redis === "negou" ? holdExpirado() : indisponivel();
   }
   ```
   `prolongarTravas`: o laço de hoje (`:277-287`) com `try/catch` em volta **só** das chamadas; `negou` na 1ª recusa;
   `lancou` com log de ids. `ttl = prazoReserva - agora` como hoje.
4. **9b — banco**, o `comTransacaoDeOcupacao` de `:246-262` sem mudança no corpo, reorganizado para **um** ponto de
   compensação:
   ```ts
   let falha: AppError | Error | null = null;
   try { const r = await comTransacaoDeOcupacao(...); if (r.count !== 1) falha = holdExpirado(); }
   catch (erro) {
     falha = erro instanceof OcupacaoIndisponivel ? holdExpirado()
           : erro instanceof OcupacaoEmDisputa ? erroDisputaNoProprioHold() : (erro as Error);
   }
   if (falha) { await this.compensar(...); throw falha; }
   ```
5. **`compensar(...)`** = `restaurar(todas as chaves)` + **um** `devolverTudo` em `try/catch` (log). Nunca lança.
6. **`restaurar(tenantId, reservaId, chaves, segredo)`** (CR1, CR7):
   ```ts
   let restante = 0;
   try {
     const r = await this.prisma.reserva.findFirst({
       where: { id: reservaId, tenantId, status: "hold" }, select: { expiraEm: true }
     });
     restante = r?.expiraEm ? r.expiraEm.getTime() - this.relogio.agora().getTime() : 0;
   } catch { /* leitura falhou ⇒ solta */ }
   try {
     for (const chave of chaves) {
       if (restante > 0) await this.holds.prolongar(chave, segredo, restante);
       else await this.holds.liberar(chave, segredo);
     }
   } catch { console.warn(`[pagamentos] não restaurou as travas do hold (reserva ${reservaId}, tenant ${tenantId}).`); }
   ```
   Sobre **todas** as chaves do hold: um `prolongar`/NX pode ter sido aplicado antes do timeout. Chave de outro segredo
   ⇒ `prolongar`/`liberar` devolvem `false`, nada a fazer. Para na 1ª exceção do Redis.
7. Comentário do passo 9 reescrito: ordem Redis → banco, por que a compensação mora no Redis (D2), que o Redis não
   decide ocupação e que a prova pelo hash cobre a chave solta.

### T4 — Job: só conta o que rodou (D4, #168b)

`ReconciliarPagamentosService.ts:93`: `if (d !== "ocupado") resumo.sessoesVencidas++;`

## Mudanças no contrato (@aurea/contracts)

Nenhuma. `DesfechoFinalizacao` (`FinalizarPagamentoService.ts:22-31`) e `ResultadoPagamentoConnect`
(`core/recebimentos/ProcessadorPagamentoConnect.ts:45-55`) não mudam de membros.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Nenhuma escrita nova. Leituras novas por `{ id, tenantId }`: sessão (T2), reserva com `status: "hold"` (T3.4), pagamento (T3.1). Escritas de pagamento seguem no escritor único; a escrita da reserva no Iniciar segue a de hoje, no `comTransacaoDeOcupacao`. Chaves Redis com `tenantId` | `pagamentoWriters.gate.spec.ts`; `ocupacao.gate.spec.ts` (Iniciar já em `OCUPA`); `conferirDonoDoHold.ts:10-12` |
| Entitlement | Inalterado. Iniciar atrás do portão; exceção webhook/job inalterada e o `devolver` passa a reembolsar **menos** (só o que devolveu) | `cobranca.gate.spec.ts`; `invariantes.md` §2; D3 |
| Superfície pública endurecida | Rota pública do Iniciar: rate-limit, zod, teto por IP e disjuntor intocados. No passo 9, Redis falhando ⇒ 503 sem estender a reserva nem criar sessão no Stripe (fail-closed); compensação única (sem crédito indevido no disjuntor). Pré-conferência do teto antes de contar: o cliente não gasta o teto por IP numa tentativa que já seria recusada. Nenhum código/mensagem novo | `IniciarPagamentoService.ts:220-239`; D2, D2b |
| Agenda sem overbooking (0034) | Inalterada: o prolongar segue no `comTransacaoDeOcupacao` + `garantirOcupacaoLivre`; o Finalizar segue no `confirmarPago` com a trava da ocupação. O relógio pós-Stripe só reduz holds contados como ativos para o **instante real** | `ocupacao.ts:27`, `EscritorPagamentoReserva.ts:828-850` |
| Travas (0033) | Nenhum `tentarSegurar` novo (o NX do hash já existe no Iniciar). `restaurar` usa `prolongar`/`liberar` compare-por-segredo | `travas.gate.spec.ts`; `HoldStore.ts` |

## Verificação de premissas

| Premissa | Evidência | ✔ |
|----------|-----------|---|
| O ramo `criando` não chama o Stripe antes de decidir | `FinalizarPagamentoService.ts:89-95` | ✅ |
| `devolverSessao` devolve `false` quando a transição da sessão não casa (`paga`, `reembolso_*`, `criando`) | `EscritorPagamentoReserva.ts:396-410` (`exigir` ⇒ `TransicaoRecusada` ⇒ `false`, `:853-862`) | ✅ |
| Webhook: `"nada"` ⇒ `ignorado`, `"conflito"` ⇒ resultado 200; só `"ocupado"` reentrega | `ProcessarEventoPagamentoService.ts:158-169` | ✅ |
| Situação ignora o desfecho e lê o banco | `SituacaoPagamentoService.ts:66-80` | ✅ |
| Chamadores inline relêem a sessão em desfecho não reconhecido | `IniciarPagamentoService.ts:396-403`, `PagarNoLocalService.ts:136-151`; `CancelarReservaPainelService.ts:237` ignora o desfecho e segue encerrando o que estiver vivo | ✅ |
| No passo 9 o pagamento existe, com o hash do segredo deste cliente (prova pelo hash disponível para a próxima tentativa) | `IniciarPagamentoService.ts:139-147` (`abrir` grava `segredoHash`, `:417`) | ✅ |
| Só o Iniciar cria sessão, sempre sob `pagamento:<id>` (pré-conferência do teto é exata) | `grep novaSessao` ⇒ só `IniciarPagamentoService.ts:290`, dentro de `comTravaDoPagamento` (`:161`) | ✅ |
| `prolongar`/`liberar` só tocam a chave se o segredo confere | `HoldStore.ts` (compare-and-PEXPIRE / compare-and-delete); `HoldStoreMemoria.ts:30-45` | ✅ |
| O motor do E3 usa o próprio relógio (o `agora` do Finalizar não entra nele) | `FinalizarPagamentoService.ts:310-331` (só `calcular.execute`, sem `agora`) | ✅ |
| Hoje o Redis lançando no passo 9 vira 500 sem devolver contadores | `IniciarPagamentoService.ts:277-287` (sem `try`) | ✅ (é o bug) |
| `sessoesCriadas` existe no `PagamentoReserva` e é o que o teto conta | `EscritorPagamentoReserva.ts:136-143` | ✅ |

## Arquivos por app (criar/alterar)

### api
- `src/modules/agendamento/services/pagamentos/FinalizarPagamentoService.ts` — T1, T2.
- `src/modules/agendamento/services/pagamentos/IniciarPagamentoService.ts` — T3.
- `src/modules/agendamento/services/pagamentos/ReconciliarPagamentosService.ts` — T4.
- `…/FinalizarPagamentoService.spec.ts`, `…/IniciarPagamentoService.spec.ts`, `…/ReconciliarPagamentosService.spec.ts` —
  casos novos (ver `tasks.md`), ajuste dos existentes que dependem da ordem banco → Redis.

### specs / docs
- `specs/system/roadmap.md` — #166–#168 ✅ com a spec; seção nova (AR) com o resíduo da D2b.
- `.../0035-.../notas-implementacao.md`.
- `apps/api/CLAUDE.md` — **não** muda (nenhuma regra transversal nova).

### painel / agendar / contracts
- Nenhum.

## Ordem de execução

api: T4 (trivial) → T1 → T2 → T3 → specs de cada um junto da mudança → `typecheck`, `lint`, `test` → roadmap e notas.

## Riscos / rollback

- R1/R2 da spec (Redis estendido sem banco; `restaurar` com Redis caindo): só o NX do instante exato, até o TTL.
- Fakes (CR8): `HoldStoreMemoria` usa `Date.now()` — o `restaurar` é conferido pelos argumentos de `vi.spyOn(holds, "prolongar"/"liberar")`; o `reserva.findFirst` precisa de 2ª resposta diferente para "hold vencido"; `pagamentoBase` ganha `sessoesCriadas`; no Finalizar, a releitura da sessão usa `mockImplementationOnce`.
- Testes existentes do Iniciar que assumem a ordem banco → Redis (ex.: "NX negado ⇒ HOLD_EXPIRADO") continuam válidos
  e ganham a asserção "banco não tocado".
- Rollback: reverter o commit; sem migration nem contrato.
