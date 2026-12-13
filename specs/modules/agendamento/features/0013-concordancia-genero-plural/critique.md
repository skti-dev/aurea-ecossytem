# Crítica — [0013] Concordância de gênero e número no `agendar`

- Confiança: **alta**
- Classificação: **GO com ajustes**

Dois leitores adversariais independentes (app `agendar` e pacote `@aurea/contracts`),
com mandato de falsificar cada premissa citando arquivo:linha. Somado ao
`invariantes-guard` (GO nas 3 invariantes). Nenhuma premissa crítica caiu.

## Premissas atacadas e sustentadas (falsificação falhou)

- **Inventário dos 4 sites de bug** (`AgendarPage.tsx:308/310/353/427`) está exato e é
  completo; demais usos do rótulo (`199/239` já usam `artigoDefinido`; `212/252` sem
  determinante; `352` sempre plural) não têm bug. (agendar F1)
- **Dados/helpers no escopo:** `AgendarPage.tsx:44` já desestrutura `rotulos,
  servicoGenero, profissionalGenero`; o site 427 vive no subcomponente `Passos` e é
  resolvido por props (não precisa de gênero). (agendar F4/F5)
- **Correção gramatical** em m/f × sing/plural confere caso a caso; negativa dupla
  ("não adicionou nenhuma sessão") é PT-BR válido. (agendar F3)
- **`ReservaTokenPage`** corretamente omitido: "reserva" é palavra de domínio fixa
  (feminina), não o rótulo. (agendar F8)
- **contracts:** `GeneroTermo`/`artigoDefinido` em `index.ts:415-422`; barrel
  `src/index.ts:9` reexporta o módulo → novos `export function` chegam a `@aurea/contracts`
  automaticamente. Vitest 2.x acha `src/**/*.spec.ts` sem config; tsup (entry `index.ts`)
  não bundla o spec. **Plural do rótulo JÁ existe** (`servicoPlural`/`profissionalPlural`)
  — o palpite do backlog está refutado. (contracts 1/2/4)

## Ajustes recomendados (não bloqueantes) — incorporados

1. **[F2 — corrigido]** O critério de aceite 5 dizia "todos os textos idênticos no
   masculino", mas o estado vazio (site 310) é **reescrito de propósito** ("Nenhum serviço
   adicionado ainda." → "Você ainda não adicionou nenhum serviço."). A spec passou a
   reconhecer essa exceção intencional.
2. **[contracts #3 — registrado]** `tsconfig.json:9` usa `include:["src"]`, então o novo
   `concordancia.spec.ts` entra no `tsc --noEmit` estrito (é o 1º teste do pacote). Sem
   erro esperado (vitest é devDep e traz tipos), mas o teste **deve tipar limpo**. Nota
   adicionada ao plan/tasks; o passo "ajustar include do vitest" fica como *só se
   necessário* (provavelmente dispensável).
3. **[F7 — registrado]** O critério 6 (recurso "profissional" com determinante) é
   satisfeito vacuamente: não há site de possessivo/"outro"/"nenhum" para profissional
   nesta tela. Mantido como garantia de não-regressão + prontidão para quando surgir.

## Deferido (consciente, documentado)

- **[F6]** Mensagens de erro em `format.ts:50-52` (`CARRINHO_VAZIO`/`CARRINHO_CHEIO`/
  `SERVICO_REPETIDO`) têm "serviço" **hardcoded** e nem consultam `rotulos` — quebram a
  consistência com o rótulo do tenant. É outro mecanismo (mapa estático → exigiria injetar
  personalização no formatador). Já marcado **Fora/Follow-up** na spec.

## Veredito

**GO com ajustes.** Feature aditiva, invariante-neutra, escopo pequeno e bem verificado.
Os ajustes de redação foram aplicados; nada bloqueia a implementação após o gate.
