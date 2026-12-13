# Tarefas — [0015] Cor branca vira tema monocromático e a prévia fica fiel à tela do cliente

> Branch `feat/0015-cor-branca-monocromatica-e-previa-fiel` a partir de `staging`.

## ui (@aurea/ui)
- [x] Criar a branch a partir de `staging`.
- [x] `cor.ts`: `RAMPA_BRANCO`, `ehBrancoNeutro` e o ramo depois da validação `CorHex`.
      Critério: toda cor fora do C2 sai idêntica.
- [x] Gerar o gabarito do T3 com o `derivarRampa` de **antes** da mudança.
- [x] `cor.spec.ts`: T1–T5. Critério: verde. Conferir que o T2/T3 falham se o ramo pegar
      qualquer cor clara (ex.: trocar o limite de diferença por 0xFF).
- [x] `pnpm --filter @aurea/ui build`.

## painel
- [x] Cabeçalho da prévia como cartão dentro da área com padrão, espelhando o `AgendarPage` (C5).
      Critério: sem `bg-primaria-500` e sem `bg-white/90` no cabeçalho.
- [x] Roadmap: registrar o R5 (`primaria-200/800/900` inexistentes no preset).

## Validação final (Definition of Done)
- [x] `typecheck` e `lint` sem novos erros em ui, painel e agendar
- [x] `pnpm --filter @aurea/ui test` e `pnpm --filter @aurea/painel test` verdes
- [x] `build` de ui, painel e agendar verdes
- [~] `@aurea/api test`: não se aplica
- [x] Fluxo manual (Augusto): escolher `#FFFFFF`. No `agendar` e no painel, botões pretos com
      texto branco, contornos e seleções pretos, textos de destaque pretos. Voltar para outra cor
      e ver que nada mudou. Com branco e padrão `grade`/`bolhas`/`ondas`, o fundo fica cinza-claro com
      o desenho em cinza (D4). Na prévia, o logo sem faixa colorida em volta, igual à tela do cliente
