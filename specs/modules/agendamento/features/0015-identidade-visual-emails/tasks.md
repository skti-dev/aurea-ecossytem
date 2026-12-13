# Tarefas — [0015] Identidade visual nos e-mails (cor do tenant + espaço para o logo)

> Primeira tarefa: criar a branch `feat/0015-identidade-visual-emails` a partir de `staging`.

## contracts (@aurea/contracts)

- [ ] **T1.** Criar `luminanciaRelativa` (privada) e `corTextoSobre(cor)` em
      `src/modules/agendamento/index.ts`, após `COR_PRIMARIA_PADRAO` (linha 412), junto de
      `COR_TEXTO_CLARO`/`COR_TEXTO_ESCURO` — critério: função **pura** (sem I/O, sem data),
      cor inválida cai em `COR_PRIMARIA_PADRAO`, doc PT-BR explicando que é o contraste WCAG.
- [ ] **T2.** Testes em `src/modules/agendamento/contraste.spec.ts` — critério: cobre
      `#6366F1 → #FFFFFF` (mantém o visual de hoje), `#FFD700 → #111111`, `#000000 → #FFFFFF`,
      `#FFFFFF → #111111` e entrada inválida (`"red"`, `""`, `"#GGG"`) → trata como padrão.
- [ ] **T3.** `pnpm --filter @aurea/contracts build` — critério: a api enxerga o novo símbolo
      (o pacote é consumido **buildado**).

## api

- [ ] **T4.** Injetar `ObterPersonalizacaoService` no construtor de
      `services/notificacoes/RenderizarNotificacaoService.ts` (3º parâmetro, mesmo padrão do
      `ObterConfigService` da linha 54) e chamar `execute({ tenantId })` junto das demais
      leituras, **depois** da guarda `if (!reserva) return null` (linha 62) — critério: a
      chamada usa o `tenantId` **do job**, nunca outra fonte, e job envenenado não chega a
      consultar a personalização — **invariante: isolamento**.
- [ ] **T4b.** Endurecer `escapar()` (linha 151) para também escapar `'` → `&#39;` — critério:
      teste com nome de estabelecimento contendo `'` e `"` — **invariante: superfície
      (anti-injeção)**.
- [ ] **T5.** Resolver a cor com defesa em profundidade: `CorHex.safeParse(personalizacao
      .corPrimaria)`, falha ⇒ `COR_PRIMARIA_PADRAO`; derivar `corTexto = corTextoSobre(cor)`
      — critério: **nenhum** caminho interpola valor não-validado dentro de `style` —
      **invariante: superfície (anti-injeção)**.
- [ ] **T6.** Reescrever `renderizarHtml` recebendo `{ estabelecimento, cor, corTexto, ... }`:
      faixa de identidade no topo em `<table role="presentation" bgcolor>` com altura fixa
      (`64px`) exibindo o nome **escapado**, comentário PT-BR marcando o bloco como **espaço
      reservado do logo**, e botão usando `background:${cor};color:${corTexto}` — critério:
      sumiu o `#6366F1` hardcoded (linha 138) e o `<div>` do corpo segue com os itens como hoje.
      **Não** criar rodapé; manter `color:#555` (linha 132) e `color:#111` (linha 141), que são
      neutros de legibilidade, não identidade. Todos os atributos com **aspas duplas**.
- [ ] **T7.** Garantir que `assunto` e `texto` do `ConteudoNotificacao` ficam **inalterados** —
      critério: os testes de conteúdo da 0006 (`notificacoes.spec.ts:265-297`) passam sem
      qualquer edição de asserção.
- [ ] **T8.** Atualizar as 3 construções manuais de `RenderizarNotificacaoService` em
      `notificacoes.spec.ts` (linhas 267, 286, 294) com o novo mock de personalização —
      critério: mock padrão devolve `mapPersonalizacao(null)`-equivalente (cor padrão) **e** o
      `beforeEach` do describe (linha 259, que hoje só reseta `obterConfig`) passa a resetar
      **também** `obterPersonalizacao.execute`. Sem isso, os casos 1/3/4 da T9 sobrescrevem o
      mock compartilhado e vazam para os testes de isolamento/cancelamento da 0006 — falha
      **ordem-dependente e silenciosa**, que furaria a T7.
- [ ] **T9.** Testes (Vitest) da identidade visual em `notificacoes.spec.ts` — critério: cobre
      1. **cor do tenant aplicada** — `corPrimaria: "#0EA5E9"` ⇒ o `html` contém a cor na faixa
         **e** no botão; não contém mais `#6366F1`. Comparar **case-insensitive** (`CorHex`
         aceita `a-f`; o painel só normaliza para maiúsculo na UI —
         `PersonalizacaoPage.tsx:259,269`);
      2. **fallback sem personalização** — serviço devolve os padrões ⇒ `html` usa `#6366F1`
         (case-insensitive);
      3. **fallback com cor inválida no banco** — `corPrimaria: "red;background:url(x)"` ⇒
         `html` usa `#6366F1` e **não** contém a string maliciosa — **invariante: superfície**;
      4. **contraste** — cor clara (`#FFD700`) ⇒ texto `#111111`; cor escura ⇒ `#FFFFFF`;
      5. **isolamento** — `obterPersonalizacao.execute` chamado com `{ tenantId: "t1" }` (o do
         job) — **invariante: isolamento**;
      6. **exposição mínima** — o `html` não contém `tenantId`, `logoKey` nem `midiaPrefixo`;
      7. **nome do estabelecimento escapado** na faixa — nome `Salão <b>X</b>` não injeta tag;
         cobrir também `'` e `"` no nome (**T4b**);
      8. **texto puro intacto** — `conteudo.texto` não contém `#` de cor nem markup.
- [ ] **T10.** `pnpm --filter @aurea/api test` — critério: verde, incluindo os testes da 0006 e
      da 0014 sem alteração de asserção.

## painel

- [ ] Nada. A cor já é editável na tela de Personalização (0008); esta spec só a faz alcançar
      o e-mail.

## agendar

- [ ] Nada. Nenhuma superfície pública nova.

## Validação final (Definition of Done)

- [ ] `pnpm typecheck` e `pnpm lint` sem novos erros em `@aurea/contracts` e `@aurea/api`
- [ ] `pnpm --filter @aurea/api test` verde
- [ ] `pnpm --filter @aurea/contracts test` verde
- [ ] **Teste funcional (Augusto)** — com `EMAIL_TRANSPORTE=ethereal`, abrir a URL de preview
      logada pelo `EmailCanal` (`EmailCanal.ts:33-34`) em **dois** cenários:
      1. tenant **com** cor chamativa (ex.: `#FFD700`) — faixa colorida, contraste do texto,
         botão legível;
      2. tenant **sem** personalização — cor igual à de hoje, mas layout novo (a faixa é
         incondicional; conferir se o resultado agrada, inclusive o *preview text* na lista
         de e-mails)
- [ ] Atualizar `specs/system/roadmap.md`: item **#14** ✅ com o achado do **eixo** (module,
      não core), o recorte do logo e os itens novos de follow-up (contraste do `Button` na web;
      dedupe de `packages/ui/src/cor.ts` ↔ contracts; remetente "De:" por tenant)
- [ ] Merge de `feat/0015-identidade-visual-emails` em `staging` — **ação do Augusto**
