# invariantes-guard — [0049] Atendimento simultâneo pelo link

- Data: 2026-11-12 (kickoff, sobre spec/plan/tasks, antes de implementar)
- **Veredito geral: GO com ajustes** (aplicados no `plan.md`: AJ-1, AJ-4; riscos R-4 e R-6 na spec)

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | GO com ajustes |
| 2. Entitlement | GO |
| 3. Superfície pública | GO com ajustes |

## 1. Isolamento por tenant

- **1a — profissional de outro tenant no hold, opção ligada.** O conflito é só em memória; o motor faz
  `profissional.findFirst({ id, tenantId })` (`CalcularSlotsService.ts:101-107`) e dá `404` **antes** de travas NX,
  teto por IP e transação (`CriarHoldService.ts:244-296`). Nada escrito; a chave leva o tenant do slug. Sem vazamento.
  → AJ-4: teste "outro tenant + opção ligada ⇒ 404, sem `HoldStore`, sem teto".
- **1b — o mesmo profissional com o id em caixa diferente.** Passaria pela regra como "outro", com chave NX e de trava
  diferentes, e a releitura não vê o carrinho ⇒ overbooking. **Não explorável hoje** (coluna `TEXT`: `ABC…` não acha,
  `404`), mas a garantia era implícita. → **AJ-1:** canonizar o id no hold + teste de trava.
- **1c — reagendar.** Profissionais vêm de `reserva.itens`, lida por `{ id, tenantId }` (`ReagendarItemService.ts:107-110`);
  nada do cliente. Mesmo profissional ainda bate no motor e na releitura (`ignorar: { itemId }`). Sem furo.
- **1d — personalização pública.** `findUnique({ where: { tenantId } })` com o tenant do `withTenant` (PK). OK.

## 2. Entitlement

`GET/PUT /config` atrás de `ensureAuthenticated → withTenant → ensureEntitlement` (`routes.ts:133-135`); personalização e
hold com `comEntitlement` (`publicRoutes.ts:107`, `:160-165`). Sem rota nova. Não é recurso de plano (P5), coerente; o
`PUT /config` sem `ensurePapel` é igual ao `permiteServicosRepetidos` (só o pagamento é do dono, por ser dinheiro).

## 3. Superfície pública

- **3a — amplificação.** Uma requisição segura até 5 profissionais no mesmo instante; antes, 5 holds de 1 item faziam o
  mesmo. Os tetos que limitam contam slots (`MAX_SLOTS_POR_IP` /64 e /56, `CriarHoldService.ts:72-75, 275`) e não
  mudam. Sem amplificação real → R-6 aceito.
- **3b — o booleano exposto.** A opção já é descobrível pelo hold sem efeito (409 × 404, nada segurado); expor não
  acrescenta informação. `select` de um campo, não o `ObterConfigService` (traria pagamento/reembolso). → teste de
  chaves exatas e docstring do `PersonalizacaoPublica` (AJ-3, T2).
- **3c — validação.** Nenhuma entrada pública nova; zod, honeypot, revalidação e trava do hold inalterados.

## 4. Caminhos que dependem de não sobrepor

Confirmar, pagar, prolongar e "no local" releem com `ignorar: { reservaId }` e travam por (tenant, profissional): itens
da mesma reserva com profissionais diferentes não colidem entre si, e cada profissional segue exclusivo. A única forma
de overbooking intra-reserva seria o mesmo profissional sobreposto — barrada no hold (regra + AJ-1) e no reagendar
(motor + trava). Sem `@@unique` em `ReservaServico` que pressuponha sequência.
