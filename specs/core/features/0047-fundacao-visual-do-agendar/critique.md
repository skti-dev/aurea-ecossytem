# Crítica — [0047] Fundação visual e repaginação do agendar

Três leitores adversariais independentes (api + contracts; config + ui + painel; agendar), com mandato de falsificar
premissas e decisões, em 2026-11-16.

## Rodada 1 — NO-GO

Premissas ❌ e defeitos de desenho que levavam a código quebrado:

| # | Leitor | Achado | Correção incorporada |
|---|---|---|---|
| B1 | ui | `visual.gate.spec.ts:98-99` afirma a lista **exata** dos 5 tons; o plano dizia que o gate "aceita sozinho" | T6 atualiza a asserção; premissa corrigida |
| B2 | ui | `cor.spec.ts:152-165,192-207` comparam o objeto inteiro (`toEqual`); "passa sem mudar valor" era falso | T8: os gabaritos ganham as chaves novas, valores antigos intactos |
| B3 | agendar | `pagamento.gate` casa `\{\s*replace:\s*true\s*\}` no `navigate` do retorno; acrescentar `state` quebra | T24 atualiza o gate de propósito, aceitando só esse `state` |
| B4 | agendar | O confirmar é `type="submit"` num `<form noValidate onSubmit={enviarDados}>` que lê `FormData`; não há `onClick` para levar à barra | No passo de dados a barra não tem ação; submit único no formulário; gate G1 |
| B5 | agendar | "Esconder a barra com foco" perde o toque no iOS (o botão tocado não recebe foco) e cria dois caminhos de submit | Sem ação na barra no passo de dados; a barra some por `visualViewport` |
| B6 | agendar | `transform` residual da animação vira bloco de contenção do seletor de país `fixed` | Animações terminam em `transform: none`, `backwards`, classe retirada no `animationend`; barra fora do contêiner; gates G2/G3 |

Ajustes (também incorporados): testes de chaves exatas a mais na api (`personalizacao.spec.ts:68-75,155-166`); o
literal `PERSONALIZACAO_PADRAO` do agendar quebra o typecheck desde o contrato (vai no T1); o teste de isolamento
citado em T5 não existia (agora `(b+h)` e um `PUT` autenticado); `expiraEm` não é validado no agendar (`unknown`);
o hold é estendido ao iniciar o pagamento (anel some depois); ordem monotônica falsa para cores claras (200/300 por
interpolação) e para o branco (700–950 pretos); `twMerge` não conhece os tokens novos (`extendTailwindMerge`); arrasto
do `BottomSheet` precisa de `touch-action`, `pointercancel` e `transform` só no gesto; acrescentar a fonte na `sans`
do preset alteraria o CSS do painel (a `sans` fica, o agendar estende); direção errada em duas chamadas (direção
explícita); cabeçalho deve ficar no `AgendarPage.tsx` (gate de Minhas reservas); `CARTAO` com a string de hoje na
extração; cliques duplos durante a saída (`inert`); fallbacks de raio diferentes de suave (vars suaves no `:root` do
agendar); `state` do check sobrevive ao F5 (limpo depois de animar).

Confirmado como **ok**: isolamento (PK `tenantId`, upsert por `tenantId` da sessão), entitlement (rotas existentes atrás
do portão), superfície pública (enum estrito, CSS por mapa fixo, rate-limit inalterado), migração (ordem e default),
`create` sem `forma` usa o default, nenhum consumidor de e-mail/seed/admin quebra, nomes do preset sem colisão,
`motion-safe:` disponível (Tailwind 3.4.19), globs de conteúdo incluem `packages/ui`, `ReagendarPicker` (único
consumidor da grade no painel) não muda, `BarraCarrinho` e o link de Minhas reservas nunca coexistem.

## Rodada 2 — releitura do plano revisado

Releitura das três peças contra cada achado acima: todos têm tarefa com critério de aceite que o prova (T1, T4–T8,
T11, T15–T18, T20, T22, T24, T27). Nenhuma premissa ❌ restante sem tarefa correspondente; as duas ❌ da tabela de
premissas do plano viraram tarefas explícitas (B1, B2), não suposições.

## Veredito

**GO com ajustes** — confiança **média-alta**. Os ajustes já estão no plano; o que sobra são riscos de execução
(R1 gates de fonte, R4 teclado no iOS, R6 `fixed` sob `transform`), cobertos por gate novo e pela validação manual no
iPhone.
