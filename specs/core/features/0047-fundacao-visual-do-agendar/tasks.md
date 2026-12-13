# Tarefas — [0047] Fundação visual e repaginação do agendar

> Primeira tarefa: criar a branch `feat/0047-fundacao-visual-do-agendar` a partir de `staging` (não há `sprint-NN`).
> Cada bloco termina com o typecheck e os testes do pacote verdes. Commits pequenos, Conventional Commits em PT-BR.

## contracts (@aurea/contracts)
- [x] T1 — `Forma`, `FORMA_PADRAO`; `forma: Forma.optional()` (sem `.default`) em `PersonalizacaoInput` (`.strict()`
  mantido); `forma: Forma` em `Personalizacao`; no mesmo commit, `forma: FORMA_PADRAO` no `PERSONALIZACAO_PADRAO` do
  agendar (`contexts/PersonalizacaoContext.tsx`) — aceite: `forma.spec.ts` (enum; ausência aceita; fora do enum e chave
  estranha recusados); `carrinho.spec.ts` com `forma` nas chaves exatas; typecheck do agendar e do painel verdes.
- [x] T2 — rebuild de `@aurea/contracts`.

## api
- [x] T3 — `forma String @default("suave")` + migração `20261116120000_0047_forma_personalizacao` (`--skip-generate`,
  depois `generate`) — aceite: `NOT NULL DEFAULT 'suave'`; linhas existentes viram suave — invariante: isolamento.
- [x] T4 — serviço grava `forma` só quando presente; select/row/mapper leem e normalizam — aceite (em
  `personalizacao.spec.ts`): (a) sem `forma`, o `update` não tem a chave e o `create` também não; (b) com `forma`, as
  duas têm; (c) linha com valor estranho ou sem o campo sai `suave`; (d) linha inexistente sai `suave`; o caso `(b+h)`
  passa a conferir que o `where`/`create` usam o `tenantId` da sessão com `forma`; os gabaritos de `:68-75` e as chaves
  de `:155-166` ganham `forma` — invariante: isolamento.
- [x] T5 — `personalizacao.http.spec.ts`: `forma` nas chaves exatas da resposta pública; `PUT` autenticado com
  `forma: "quadrada"` ⇒ `400` (harness autenticado como o de `config.http.spec.ts`) — invariante: superfície.

## config
- [x] T6 — preset: rampa 50–950 (5 fallbacks idênticos), `rounded-forma-*` (botão `0.375rem`), durações, curvas,
  keyframes (entradas em `transform: none`, `fill-mode: backwards`), `fontFamily.titulo`; `sans` intocada; e
  `apps/painel/src/visual.gate.spec.ts:98-99` com a lista dos 11 tons — aceite: build do painel e do admin com o CSS
  gerado só **acrescido** (nenhuma regra existente alterada); gate visual verde.

## ui
- [x] T7 — `cn.ts` com `extendTailwindMerge` (rounded, duration, ease, animate novos) — aceite: `cn.spec.ts` prova
  `cn("rounded-forma-botao","rounded-full") === "rounded-full"` e os análogos de duração, curva e animação.
- [x] T8 — `cor.ts`: 200/300 interpolados entre 100 e 400; 700–950 a partir do 600; branco com 700–950 `#000000`;
  `VARS_RAMPA`/`varsDaRampa` com 11 tons — aceite: valores dos 5 tons antigos inalterados (os gabaritos `toEqual` de
  `cor.spec.ts:152-165,192-207` ganham as chaves novas, sem mudar as antigas); luminosidade **não crescente** de 50 a
  950 para todo o gabarito (inclui `#EFEFEF`, `#FFFFF4`, `#FFF8E7`, `#000000`, `#111111`), exceto o branco
  (documentado); toda saída `#RRGGBB`.
- [x] T9 — `forma.ts`: `VALORES_FORMA`, `varsDaForma`, `VARS_FORMA` — aceite: três formas; inválido/`undefined`/string
  com CSS ⇒ suave; todo valor `Npx`.
- [x] T10 — `Esqueleto`, `NumeroRolante`, `CheckDesenhado`, `ProgressoPassos`, `AnelTempo` — aceite: specs jsdom
  (rótulos acessíveis; `NumeroRolante` com `aria-label` e todos os filhos `block`; `AnelTempo` some com `expiraEm`
  `""`/inválido, mostra o esgotado em zero e limpa o intervalo no desmonte).
- [x] T11 — `GradeHorarios.agruparPorPeriodo` (+ `SeletorHorario`), `BottomSheet.arrastavel`, `Button` com
  `rounded-forma-botao` — aceite: sem as props, mesmas classes de hoje (spec de classes); com `agruparPorPeriodo`, sem
  grupo vazio; arrasto: `touch-action: none`, `pointercancel` volta, > 90 px fecha, < 90 px volta, sem `transform`
  inline fora do gesto.
- [x] T12 — exports no `index.ts`; rebuild do `@aurea/ui`.

## painel
- [x] T13 — Personalização: seção Forma, `FormValues`/`paraForm`/`paraInput`, diff "Forma: Suave → Redonda", prévia
  com `varsDaForma` e `rounded-forma-*` — aceite: badge de pendências acende ao trocar a forma; typecheck, lint e
  testes do painel verdes.

## agendar
- [x] T14 — fontes em `main.tsx`, `tailwind.config.ts` (`sans` com Inter Variable na frente), `index.css` (base, vars
  suaves no `:root`, movimento reduzido) — aceite: `dist` sem URL de fonte de terceiros — endurecimento: nenhuma origem
  externa no link público.
- [x] T15 — `TemaTenant` com efeito próprio da forma, espelhando o da cor (`TemaTenant.tsx:61-72`): deps
  `[perso.forma]`, escreve as 4 vars de `varsDaForma` sempre e devolve a limpeza do mesmo efeito (guard G1) — aceite:
  trocar a forma no painel muda o agendar ao recarregar; voltar a suave ou `TENANT_NOT_FOUND` remove as inline e fica o
  suave do `:root`; trocar de slug na mesma aba não herda a forma do anterior.
- [x] T16 — **extração sem mudança visual** para `src/components/fluxo/`; `CARTAO` em `fluxo/estilo.ts` com a string
  de hoje, importado pelas 4 páginas; cabeçalho, `pagar()` e `location.assign` ficam em `AgendarPage.tsx` — aceite: os
  4 gates verdes antes e depois; diff sem classe nem texto alterado.
- [x] T17 — `lib/fluxo.ts`: `segmentoDoPasso`, `periodoDoHorario`, `restanteDoHold(expiraEm: unknown, agora)` —
  aceite: `fluxo.spec.ts` (opções conta como Serviço, revisão como Seus dados; 11:59/12:00/17:59/18:00; vencido ⇒ 0;
  `""`/lixo ⇒ null; restante sempre limitado a `[0, totalMs]`, inclusive com `expiraEm` muito no futuro — guard G2).
  A marca do check é lida com `=== true`.
- [x] T18 — `irPara(passo, direcao)` com direção explícita em cada chamada, `TransicaoPasso` (saída `inert` +
  `pointer-events-none`, classe retirada no `animationend`), cabeçalho compacto e `ProgressoPassos` (no próprio
  `AgendarPage.tsx`), esqueletos e cascata, cartões de serviço e profissional — aceite: C9–C12; "Voltar" do serviço
  para a revisão anima para trás e "Adicionar outro" para a frente; gates verdes.
- [x] T19 — horários com `agruparPorPeriodo` e o texto do apagado mantido — aceite: C13.
- [x] T20 — `BarraCarrinho` fora do `TransicaoPasso` (Ver / Finalizar; no passo de dados só resumo; some com teclado
  aberto por `visualViewport`), `NumeroRolante`, saída do `JaNoCarrinho`, espaço reservado no `main` — aceite: C14;
  `finalizar`, `enviarDados` e `EscolhaDePagamento` sem mudança de lógica; `submissoes.gate` verde.
- [x] T21 — revisão com `ItemCarrinho` expansível (aviso de mudança e `Refazer` sempre visíveis) — aceite: C15.
- [x] T22 — `HoldCarrinho.expiraEm` + `AnelTempo` no passo de dados, escondido depois da primeira ida ao pagamento —
  aceite: C16.
- [x] T23 — tremor no erro de campo; barra de progresso no `Button type="submit"` ocupado — aceite: C17; nada se
  desloca com movimento reduzido.
- [x] T24 — `state: { recemConfirmada: true }` nos 4 `navigate` de sucesso (`AgendarPage.tsx:444,471`,
  `RetornoPagamentoPage.tsx:90,118`); `pagamento.gate.spec.ts` atualizado de propósito para aceitar esse `state` e nada
  além; `ReservaTokenPage` com `CheckDesenhado`, a leitura por outra `useLocation()` antes do retorno de token inválido,
  o literal `veioDeMinhasReservas(useLocation().state)` intacto e o `state` limpo depois de animar — aceite: C18; os
  gates `reservaToken`, `minhasReservas` e `pagamento` verdes.
- [x] T25 — `EntrarSheet` com `arrastavel` — aceite: C19; o seletor de país do telefone em tela cheia continua cobrindo
  a tela no passo de dados (R6).
- [x] T26 — Minhas reservas, página da reserva, retorno do pagamento e indisponíveis no visual novo, nos mesmos ramos —
  aceite: C20; os 4 gates verdes.
- [x] T27 — `src/fluxo.gate.spec.ts` (G1–G4 do plano) — aceite: o gate falha se um segundo `type="submit"` aparecer,
  se uma animação usar `forwards`/`both`, se a barra entrar no `TransicaoPasso` ou se o `TemaTenant` escrever raio sem
  `varsDaForma`.

## docs
- [x] T28 — `specs/system/deploy.md` (migração 0047) e `specs/system/roadmap.md` (rodada 1; conferir a numeração nas
  branches abertas antes).

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts, ui, config, api, painel e agendar
- [x] Testes verdes: `@aurea/api`, `@aurea/ui`, `@aurea/contracts`, `@aurea/agendar`, `@aurea/painel`
- [x] Build do agendar, do painel e do admin; CSS do painel e do admin só acrescido
- [x] Fluxo manual no celular pelo Augusto: as 6 telas, as 3 formas, uma cor clara (mostarda), o teclado no passo de
  dados, o seletor de país, e o movimento reduzido ligado no sistema
