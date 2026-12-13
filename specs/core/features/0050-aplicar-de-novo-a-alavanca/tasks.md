# Tarefas — [0050] Aplicar de novo a alavanca quando a cobrança não acompanha o status

Plano: [`plan.md`](./plan.md). Ordem: contracts → api → admin → docs.

## contracts
- [x] T1 — `TenantAdminDetalhe.cobranca.cobravelNoStripe` e `AlterarStatusTenantInput.repeticao` com os docstrings do
  plano §1; `admin.spec.ts`: fixtures da L2 e os casos novos. Build do contracts. **Aceite:** typecheck e
  `pnpm --filter @aurea/contracts test` verdes. *(Inv. 1: alargamento declarado.)*

## api
- [x] T2 — `DetalharTenantService`: `stripeSubscriptionId` no `select`; `cobravelNoStripe` no literal, sem spread;
  docstring. **Aceite:** typecheck da api. *(Inv. 1)*
- [x] T3 — E1: `routes.ts` repassa `repeticao`; `AlterarStatusTenantService` recusa com `409 STATUS_MUDOU` antes de
  qualquer escrita. **Aceite:** testes do T5. *(C5)*
- [x] T4 — `routes.gate.spec.ts`: chave nova na `cobranca` e a trava de texto contra spread/vazamento do id.
  **Aceite:** o gate passa; um `...sub` no serviço o quebraria. *(Inv. 1)*
- [x] T5 — `admin.http.spec.ts`: `CHAVES_COBRANCA`, o teste do `cobravelNoStripe` (quatro casos, chaves exatas, corpo
  sem `sub_`) e o teste da repetição (dois 409 sem efeito, um 200 `semEfeito`, um 400). **Aceite:**
  `pnpm --filter @aurea/api test` verde. *(Inv. 1, C5)*

## admin
- [x] T6 — `visual.ts`: `cobrancaForaDoStatus` pelo campo; `FRASE_COBRANCA` movida para cá; `fraseDaRepeticao`.
  `visual.spec.ts` reescrito (sem `assinatura:` nos literais). **Aceite:** vitest do admin.
- [x] T7 — `textosErro.ts`: `STATUS_MUDOU` (+ caso no spec). `MotivoModal`: `categoriaSoNaTrilha`, docstring de
  `aviso`. `useAlterarStatus`: `repeticao` e a releitura no `STATUS_MUDOU`. **Aceite:** typecheck.
- [x] T8 — `TenantDetalhePage.tsx`: estado `{ status, repeticao }`; `Sinal` com `children`; botão âmbar na caixa;
  diálogo da repetição (título, confirmar, aviso, categoria); toast pela `fraseDaRepeticao` só com
  `repeticao && semEfeito`; comentários `:368-371`, `:377-380` e a nota `:387`. Ações de cima intactas. **Aceite:**
  typecheck, lint sem erro novo e build do admin.

## docs
- [x] T9 — `invariantes.md` e `context-map.md`: o alargamento da L2. `roadmap.md`: #230 ▶, nota no #231, dois itens
  novos na BJ (teto de taxa nas escritas do admin; desfecho da cobrança na trilha).
- [x] T10 — Status da spec e tarefas marcadas.

## Definition of Done
- typecheck + lint sem erro novo em contracts, api e admin; testes do contracts, `@aurea/api` e admin verdes.
- `/invariantes-guard` sobre o diff sem achado aberto.
- Teste funcional no browser (Augusto): um suspenso pagante com a cobrança correndo mostra "Suspender de novo";
  confirmar pausa no Stripe e o destaque some; a linha do dev sem id do Stripe não acende; com o status mudado em
  outra aba, a repetição mostra o aviso do `STATUS_MUDOU` e a tela relê.
- Merge em `staging` é do Augusto.
