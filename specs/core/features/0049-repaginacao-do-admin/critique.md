# Crítica — [0049] Repaginação da área administrativa

- Data: 2026-11-17
- Método: dois leitores adversariais independentes, um no `apps/admin` (contra o código, o `@aurea/ui` e o painel
  da 0048) e outro em contracts/api e na correção do produto. O autor do plano reverificou na fonte os achados
  principais antes de incorporar.
- **Veredito: GO com ajustes.** Confiança média-alta. Nenhuma premissa ❌ e nenhuma invariante quebrada. Todos os
  ajustes foram incorporados na spec, no plano e nas tarefas, marcados "(crítica n)" (admin) e "(crítica api n)".

## Antes da crítica: a decisão 8 do laboratório

Na investigação do plano, a decisão 8 ("aviso de cobrança fora do lugar, oferecendo ressincronizar") caiu: o
Ressincronizar responde `tenant_suspenso` sem falar com o Stripe (`RessincronizarAssinaturaTenantService.ts:135`) e,
para um ativo, só reaplica o espelho. Perguntado, o Augusto escolheu **só destacar** (C14).

## Leitor do admin

| # | Gravidade | Achado | Incorporado em |
|---|-----------|--------|----------------|
| 1 | importante | A guarda de `--cor-primaria` não pegava o jeito real de setar a rampa (`varsDaRampa` com nome dinâmico, `TemaTenant.tsx:65-66`), nem CSS, nem aspas simples/crase. | T13, plano (invariantes) |
| 2 | importante | Seis caixas: digitar numa caixa cheia gravava dois dígitos; Backspace no meio deslocava; colar aplicava duas vezes. | C19, plano §3/§4, T7, T9 |
| 3 | importante | 6×44 px + `gap-2` estoura os 293 px úteis do cartão do login a 375 px. | C19, plano §4, T9 |
| 4 | importante | Motivo de 45–80 caracteres ficava cortado sem "ver tudo"; `line-clamp` no `td` quebra a tabela. | C16, plano §7 (medição) |
| 5 | importante | Enter no `Link` dentro de `tr` com `onKeyDown` navegaria duas vezes; duas paradas de Tab por linha; faltava `group`. | C11, plano §7, T11 |
| 6 | importante | O plano não dizia que o contêiner do marcador é `relative`. | plano §4, T8 |
| 7 | importante | `iniciais` contradizia o aceite ("Zé" tem duas letras). | plano §3, T7 |
| 8 | menor | O `Dialogo` muda o fechamento do `MotivoModal` durante o carregamento. Declarado. | C8, T9 |
| 9 | menor | A linha "Plano" sumia. | C14, plano §7 |
| 10 | menor | Keyframes fora da lista; usar o `animate-pulso` do preset. | plano §2/§4 |
| 11 | menor | Altura do cabeçalho do dia medida errada; `sticky` no `th`. | plano §7 |
| 12 | menor | Dois `role="status"` por tela. | C9, plano §7 |
| 13 | menor | Selos locais do `AdminsPage` sem ponto. | C17, plano §2/§7 |
| 14 | menor | Abas com ARIA pela metade. | C14, plano §7 |
| 15 | menor | Coluna lateral sem rolagem; anel de foco no `tr`. | plano §5/§7 |
| 16 | menor | "vale mais" → "vale por mais"; "5 minutos" fixo; comentário do painel desatualizado. | C20, T12, T15 |
| 17 | menor | C11/C13/C15 sem teste automático (suíte `node`); `Avatar` sem aceite. | T9, T11 |

Confirmados: todas as citações batem; Tailwind 3.4.19 (`has-[…]`, `line-clamp`, `group-has-*`); react-router-dom
6.30.4 (`aria-current`); `assinatura` e `cobranca` nulos juntos; `codigos` só no ramo de cadastro; nenhuma
requisição nova; nada de storage.

## Leitor de contracts/api e produto

| # | Gravidade | Achado | Incorporado em |
|---|-----------|--------|----------------|
| 1 | importante | No dev, `scripts/assinatura.ts` grava `status: "ativa"` sem `stripeSubscriptionId`: um suspenso assim mostra o destaque e nunca converge. Em produção a premissa vale (`AplicarAssinaturaStripeService.ts:126`). | D2, DoD |
| 2 | importante | "A conferência automática acerta sozinha" promete demais (falhas viram alerta; roda de hora em hora). | C14 (frase nova) |
| 3 | menor | O destaque é subconjunto da varredura (falso negativo aceito); sem falso positivo em produção. | — |
| 4 | menor | O "5 minutos" fixo no `LoginPage.tsx:96` e no comentário de `contaDoDesafio.ts:14`. | C20, plano §1/§8 |
| 5 | menor | Nenhum teste trava a validade do desafio; com o `dist` velho o login daria 500. | plano §1, T3 |
| 6 | menor | Margem real do anel ≈ 10 s − ida e volta − 1 s. | R7 |
| 7 | — | Constante sem ciclo nem snapshot de exports; mesmo desafio nos três passos; ressincronizar confirmado em `:135`. | — |
| 8 | menor | Próximo item do roadmap #230, seção nova BJ. | T14 |
| 9 | importante | Conflito de merge com as branches abertas 0045/0046 (`TenantDetalhePage.tsx`, `admin.ts`). | R6 |
| 10 | menor | Rollback por reverter a branch basta. | — |

## Dimensões

- **Produto:** resolve os problemas da tabela da spec; o C14 ficou honesto (destaque, não promessa).
- **Direção cross-app:** contracts (constante) → api (import) → admin. Coerente.
- **Invariantes:** ver `invariantes-guard.md` (GO; GO com ajustes na superfície e nas regras do admin, incorporados).
- **Padrões:** respeita o `CLAUDE.md` do admin (bearer em memória, 16 rotas, `.parse()`, desktop-first, sem
  `BottomSheet`, sem `--cor-primaria-*`).
- **Escopo/tarefas/riscos:** cada item do plano tem tarefa com aceite; riscos de merge e de dev registrados.
