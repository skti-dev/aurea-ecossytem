# Plano — [0053] Vitrine do Premium e Recebimentos repaginada

## Design técnico

### Ícone nas abas (AC1–2)

- `Aba` (`AppLayout.tsx:31-35`) ganha `recurso?: RecursoPlano`. A aba de Promoções (`AppLayout.tsx:52`) passa a ter
  `recurso: "promocoes"`.
- Função pura nova em `apps/painel/src/lib/abasPremium.ts`:
  `abaTravadaPorPlano(aba, assinatura): boolean` — verdadeiro só se `aba.recurso` existe, `assinatura` existe,
  `estadoLiberado(assinatura.estado)` e **não** `recursoLiberado(assinatura, aba.recurso)`. Sem assinatura (carregando
  ou erro) ⇒ falso (AC2: nada pisca). Usa as funções do contrato, as mesmas do `useRecurso`.
- `AppLayout` lê a assinatura pelo mesmo hook que o `useRecurso` usa (`useAssinatura`/query de `GET /assinatura`; o
  leitor confirma o nome na implementação) e renderiza `<Sparkles aria-label="Premium" role="img" className="h-3.5 w-3.5
  text-primaria-500" />` depois do rótulo nos três lugares: abas de cima (`:234-235`), `ConteudoItemBarra` (`:331-346`)
  e lista do "Mais" (`:312`). `ConteudoItemBarra` não muda (coluna ícone-sobre-rótulo, `:338-344`; Promoções está no
  "Mais"). **Obrigatório:** o traço mede `offsetWidth/offsetLeft` da aba ativa (`:159-160`) e a chave
  `chaveAbasDesktop` (`:147`) depende só das rotas; ela passa a incluir as rotas com ícone, senão o ícone que aparece
  depois do carregamento desloca as abas e o traço fica torto até um resize.
- A assinatura vem de `useAssinatura()` (já chamada via `useModuloLiberado`, `ExigeAssinatura.tsx:39-45`; query
  deduplicada), uma vez só, sem um `useRecurso` por aba.

### "Como funciona" (AC3–6)

- `apps/painel/src/components/comoFunciona/` (pasta nova):
  - `registro.tsx` — `DEMOS_DE_RECURSO: Partial<Record<RecursoPlano, PassoDemo[]>>`, com
    `PassoDemo = { titulo: string; texto: string; Miniatura: ComponentType }`. Comentário: quem muda o recurso revisa o
    demo.
  - `ComoFunciona.tsx` — `BottomSheet` (`packages/ui/src/bottom-sheet.tsx`, com `titulo`) com `ProgressoPassos`
    (`packages/ui/src/progresso-passos.tsx`; usa `key={p}`, então os títulos dos passos são únicos — teste trava),
    passo atual em estado (prop `passoInicial` para teste), rodapé com Fechar/Voltar e Próximo e, no último, a ação do
    convite recebida por prop (não duplica o `acaoDoConvite`). Sem X (o sheet não tem; fecha no fundo, Esc e "Fechar").
    A navegação Voltar/Próximo é nova (o `GuiaAgendamento` é uma lista estática). `PassoDemo` renderizável à parte.
  - **Todo botão** do `RecursoTravado`, do `ComoFunciona` e do rodapé com `type="button"`: o `Button` do `@aurea/ui`
    não tem `type` padrão (`button.tsx:36-40`) e o `BottomSheet` não usa portal (`bottom-sheet.tsx:116`); dentro do
    `<form>` da ConfigPage (0054) os botões enviariam o formulário. Travado por teste de markup.
  - `MiniaturasPromocoes.tsx` — três miniaturas (formulário "20% · ter · 14h–17h"; cartão de horário com preço
    `R$ 40,00` riscado e `R$ 32,00` em verde, como no agendar `AgendarPage.tsx:295-296`; grade da tarde antes/depois).
    Tudo `div`/`span` com `aria-hidden`, classes `primaria-*` válidas (o `visual.gate.spec.ts` confere as escalas).
- `RecursoTravado.tsx:42-58`: a linha de ações vira `flex justify-end gap-2` com o botão "Como funciona"
  (`variant="outline"`) quando `DEMOS_DE_RECURSO[recurso]` existe. A ação do convite vira um componente interno
  `AcaoDoConvite` reaproveitado no último passo do demo.

### Cabeçalho de página (AC7)

- `apps/painel/src/components/CabecalhoPagina.tsx` — `{ titulo, subtitulo?, acoes? }`, com as classes da Agenda
  (`AgendaPage.tsx:308-325`: `h1 font-titulo text-2xl font-bold tracking-tight`, subtítulo `mt-0.5 text-sm
  text-gray-500`). A Agenda passa a usá-lo (o link mobile "Pagamentos" vai em `acoes`); aparência idêntica.

### Recebimentos (AC8–10)

`RecebimentosPage.tsx` reorganizada, sem tocar `lib/recebimentos.ts` (estados e textos):

1. `CabecalhoPagina` "Recebimentos" + o subtítulo de hoje (`:134-138`).
2. Retornos do Stripe (`retorno`, `expirado`, `:144-157`) seguem como faixas no topo.
3. **Card do estado**: cabeçalho com ícone por tom (lucide: `CircleDashed` neutro, `Clock` aviso, `CircleCheck`
   sucesso, `CircleAlert` erro) + título de `apresentarConta` (sem selo de texto); a explicação, `rotuloOrigem` e
   `notaPapel` (`:164-165`); o aviso de suspensão e a lista de pendências dentro do card; rodapé com "atualizado em" (só se existir) à esquerda e as ações à direita (desktop) /
   ações empilhadas em largura cheia (celular). Links com `rounded-forma-botao` (hoje `rounded-md`, `:208,:230`).
4. **Como funciona** em três itens com ícone (`Store`, `Landmark`, `ChartLine`) e o texto de hoje (`:246-253`).

## Mudanças no contrato (@aurea/contracts)

Nenhuma.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Nenhuma consulta nova; o painel reusa `GET /assinatura` e `GET /recebimentos`, ambos do tenant da sessão. | `useRecurso.ts:30-46`; `RecebimentosPage.tsx:113` |
| Entitlement | Nenhum portão muda. Ícone e demo são sinalização; a regra é a função pura `recursoLiberado` do contrato, a mesma da api. | `packages/contracts/src/core/index.ts:127`; `ensureRecurso.ts:29` |
| Superfície pública endurecida | Não se aplica: só painel (privado). | — |

## Verificação de premissas

| Premissa | Situação | Evidência |
|---|---|---|
| O painel tem a assinatura com `estado` e `planoKey` | ✅ | `useRecurso.ts:30-46` (core/0039 C6) |
| Existe um painel modal reutilizável | ✅ `BottomSheet` (não há Dialog no `@aurea/ui`) | `packages/ui/src/bottom-sheet.tsx:13-35` |
| Existe indicador de passos | ✅ `ProgressoPassos` | `packages/ui/src/progresso-passos.tsx:5` |
| O agendar mostra o preço riscado da promoção (o demo descreve algo real) | ✅ | `apps/agendar/src/pages/AgendarPage.tsx:295-296` |
| Promoção tem dias da semana e faixa de horário | ✅ | `packages/contracts/src/modules/agendamento/promocoes.ts:106,111` |
| Promoções não é fixa no celular (o ícone não corta rótulo) | ✅ está no "Mais" | `agendamento/0053`, `AppLayout.tsx:45-57` |

## Arquivos por app (criar/alterar)

### painel
- criar `src/lib/abasPremium.ts` + `abasPremium.spec.ts`
- criar `src/components/comoFunciona/{registro.tsx,ComoFunciona.tsx,MiniaturasPromocoes.tsx}` + `comoFunciona.spec.tsx`
- criar `src/components/CabecalhoPagina.tsx`
- alterar `src/components/AppLayout.tsx`, `src/components/RecursoTravado.tsx`, `src/pages/agendamento/AgendaPage.tsx`,
  `src/pages/RecebimentosPage.tsx`

### api / agendar / contracts
Nenhum.

## Ordem de execução

painel: lib pura + teste → ícone no `AppLayout` → `CabecalhoPagina` (Agenda) → demo + `RecursoTravado` → Recebimentos.

A `agendamento/0054` sai da branch desta (usa o registro de demos para os Lembretes).

## Riscos / rollback

- Só front, sem migration: rollback é reverter o merge.
- O `visual.gate.spec.ts` reprova escala `primaria-*` inexistente — as miniaturas usam só as escalas da rampa.
- Testes no padrão do painel (`renderToStaticMarkup` + regex, sem jsdom, sem `QueryClientProvider` nos specs): o
  passo-a-passo é testado por função pura de navegação (limites); o markup por `PassoDemo` e `ComoFunciona` com
  `passoInicial` (não dependem de query); "tem demo?" por função pura `temDemo(recurso)`; os `type="button"` por regex
  no markup.
