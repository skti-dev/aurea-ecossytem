# Tarefas — [0053] Vitrine do Premium e Recebimentos repaginada

> Branch `feat/0053-vitrine-do-premium` a partir de `staging` (não existe `sprint-NN`; ver memória "Branch de
> integração").

## painel

- [x] `lib/abasPremium.ts` — `abaTravadaPorPlano(aba, assinatura)` com as funções do contrato. Teste: Básico/Standard
      ⇒ verdadeiro para `promocoes`; Premium ⇒ falso; sem assinatura ⇒ falso; módulo vencido ⇒ falso; aba sem
      `recurso` ⇒ falso. — invariante: entitlement (mesma regra da api)
- [x] `AppLayout` — `recurso: "promocoes"` na aba; `useAssinatura()` uma vez; `Sparkles` com nome acessível
      "Premium" nas abas de cima e no "Mais", só quando `abaTravadaPorPlano`; `chaveAbasDesktop` inclui as rotas com
      ícone (traço realinha). — AC1, AC2
- [x] `CabecalhoPagina` + Agenda usando ele, sem mudança visual. — AC7
- [x] `comoFunciona/` — registro, `ComoFunciona` (BottomSheet + ProgressoPassos + Fechar/Voltar/Próximo + ação no
      último passo, `passoInicial`) e as 3 miniaturas das Promoções, `aria-hidden`, sem foco. Teste: navegação pura nos
      limites; títulos únicos por recurso; markup do passo 1 e do último (com a ação); todo `<button>` com
      `type="button"`. — AC4, AC5, AC6
- [x] `RecursoTravado` — botão "Como funciona" só com demo (`temDemo`); ação do convite extraída e reaproveitada; todos
      os botões `type="button"`. Teste: `temDemo` puro. — AC3
- [x] `RecebimentosPage` — cabeçalho novo, card único do estado (ícone e cor do tom + título + explicação +
      `rotuloOrigem` + `notaPapel` + pendências + suspensão + rodapé de ações), "Como funciona" em três itens com ícone.
      `lib/recebimentos.spec.ts` continua verde sem mudança. — AC8, AC9, AC10

## Validação final (Definition of Done)

- [x] `pnpm --filter @aurea/painel typecheck`, `lint` e `test` sem novos erros
- [x] `pnpm --filter @aurea/painel build`
- [ ] Teste no browser (Augusto): menu no Básico (ícone em Promoções, desktop/celular/"Mais") e no Premium (sem ícone);
      "Como funciona" das Promoções; Recebimentos sem conta, com cadastro pendente e ativa; Agenda igual a antes
