# Crítica — [0050] Aplicar de novo a alavanca

- Data: 2026-11-17. Alvo: `spec.md`, `plan.md`, `tasks.md` (primeira versão). Dois leitores independentes, sem
  editar: um da api e do contrato, um do admin.
- **Veredito da primeira versão: NO-GO** (um cenário de produto que contradiz o próprio diálogo, item 3).
- **Veredito depois dos ajustes: GO com ajustes, todos incorporados.** Confiança: **alta**: todas as premissas
  conferidas com arquivo:linha, nenhuma ❌.

## Premissas (leitor da api)

P1, P2, P4–P7 e P9 ✅. P3 ✅ no caminho normal (`AplicarAssinaturaStripeService.ts:136` grava `cobrancaPausada`), com
quatro casos em que o espelho não muda (virou R5). P8 ⚠️: o script não **zera** o id; a frase foi corrigida (C1).
A fórmula do `cobravelNoStripe` bate com o filtro da varredura (`schema.prisma:632,649`, `MODULE_KEY` igual).
Citações de linha corrigidas.

## Achados

| # | Gravidade | Achado | Onde entrou |
|---|---|---|---|
| 1 | importante | Com `pedirCategoria`, o `MotivoModal` diz "o dono lê no e-mail" (`MotivoModal.tsx:98,136`), o oposto do aviso da repetição. | C3, plano §3.3 (`categoriaSoNaTrilha`) |
| 2 | importante | `packages/contracts/src/core/admin.spec.ts:164-185,216-233` quebram com o campo obrigatório; o T1 só pedia typecheck. Literais com `assinatura:` no `visual.spec.ts` virariam erro de excesso de propriedade. | T1, T6 |
| 3 | **bloqueante** | Tela velha (`refetchOnWindowFocus: false`): "de novo" vira a ação **oposta** real, com e-mail ao dono, depois de um diálogo que prometeu o contrário. O plano só trocava o toast depois do estrago. | C5, D5 (trava na api), T3, T5 |
| 4 | menor | A condição do toast precisa ser `repeticao && semEfeito`, explícita. | plano §3.5 |
| 5 | importante | "Reativar de novo" pode cobrar um ciclo novo na hora (`billing_cycle_anchor: "now"`, `ConvergirCobrancaDoTenantService.ts:121-127,175-181`); o aviso não dizia. | C3 |
| 6 | menor | Comentários da tela que viram mentira (`TenantDetalhePage.tsx:368-371,377-380`, nota `:387`). | T8 |
| 7 | menor | `FRASE_COBRANCA` duplicada; "cobrança viva" é jargão; "Aplicar de novo" no confirmar contradizia o D2. | C4, D2, plano §3.1 |
| 8 | menor | Destaque que não some (sem customer, `incomplete`, aplicação recusada, cobrança não configurada). | R5, toast `sem_cobranca` |
| 9 | importante | "O rate-limit do admin cobre o resto" é falso: não há limitador nas rotas autenticadas. | R3, "Fora", roadmap |
| 10 | menor | Botão `outline` índigo dentro da caixa âmbar destoa. | D2 (contorno âmbar) |
| 11 | menor | Ao sumir, o botão leva o foco ao `body` (o `Dialogo` não devolve foco). Igual às ações de cima; aceito. | — |

## Dimensões

- **Produto:** resolve o #230 (o conserto fica onde o problema aparece) e a parte visível do #231.
- **Direção cross-app:** contracts → api → admin; painel e agendar intocados.
- **Invariantes:** ver `invariantes-guard.md`.
- **Padrões:** `.parse` em `lib/api/*` continua; 16 rotas; nada de `primaria-*` com opacidade; textos em PT-BR.
- **Escopo / rollback:** sem migration; reverter a branch basta.
