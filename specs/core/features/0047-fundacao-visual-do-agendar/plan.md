# Plano — [0047] Fundação visual e repaginação do agendar

Referência visual e de movimento: [`referencia/laboratorio.html`](./referencia/laboratorio.html) (a mesma página do
artefato aprovado). Valores, curvas e textos vêm de lá; onde o laboratório e esta spec divergirem, vale a spec.
Revisado depois da `critique.md` (rodada 1: NO-GO; os achados estão incorporados e marcados "(crítica n)").

## Design técnico

### 1. Tokens — `packages/config/tailwind/preset.js`

- `colors.primaria`: 11 chaves `50…950`, cada uma `var(--cor-primaria-N, <hex>)`. Fallbacks: os 5 de hoje **iguais**
  (`#eef2ff #e0e7ff #818cf8 #6366f1 #4f46e5`); os novos do índigo do Tailwind (`200 #c7d2fe`, `300 #a5b4fc`,
  `700 #4338ca`, `800 #3730a3`, `900 #312e81`, `950 #1e1b4b`).
- `borderRadius`: `forma-sm: var(--raio-sm, 0.5rem)`, `forma-md: var(--raio-md, 0.75rem)`, `forma-lg: var(--raio-lg,
  1rem)`, `forma-botao: var(--raio-botao, 0.375rem)`. O fallback do botão é exatamente o `rounded-md` de hoje (painel
  e admin pixel a pixel iguais). No agendar, o `index.css` define as quatro vars no `:root` com os valores de **suave**
  (10/14/20/14 px), então o carregamento e as telas de indisponível já nascem suaves; o `TemaTenant` só sobrescreve
  (crítica 8 do agendar).
- `transitionDuration`: `instante 100ms`, `rapida 160ms`, `base 240ms`, `lenta 360ms`, `rola 420ms`.
- `transitionTimingFunction`: `saida`, `entrada`, `mola` (valores da spec, C3).
- `keyframes` + `animation`: `entra-frente`, `entra-tras`, `sai-frente`, `sai-tras` (deslocamento por
  `var(--deslocamento, 24px)`), `sobe` (por `var(--deslocamento-y, 8px)`, atraso por `var(--i)`), `pulso`, `treme`,
  `brilho`, `traca`, `brota`, `progresso-lento`. **Toda animação de entrada termina em `transform: none` e usa
  `fill-mode: backwards`** (nunca `forwards`/`both`): terminada, o elemento não fica com `transform` e não vira bloco
  de contenção de filhos `fixed` (crítica 4 do agendar, R6).
- `fontFamily`: só **acrescenta** `titulo: ["Inter Tight Variable", "Inter Variable", "Inter", "system-ui",
  "sans-serif"]`. A `sans` do preset fica como está; o `apps/agendar/tailwind.config.ts` estende `sans` com
  `"Inter Variable"` na frente. Assim o CSS do painel e do admin não ganha nenhuma regra alterada (crítica 8 da ui).
- **Movimento reduzido** (no `index.css` do agendar): `@media (prefers-reduced-motion: reduce) { :root {
  --deslocamento: 0px; --deslocamento-y: 0px; } }`; escala, tremor e pulso só com `motion-safe:`; o brilho do
  esqueleto com `motion-safe:animate-brilho`. Tailwind instalado: 3.4.19 (`motion-safe:` disponível).

### 2. `@aurea/ui`

- **`cn.ts` com `extendTailwindMerge`** (tailwind-merge 2.6.1): grupos `rounded` com `forma-sm|md|lg|botao`,
  `duration` com `instante|rapida|base|lenta|rola`, `ease` com `saida|entrada|mola`, `animate` com as animações novas.
  Sem isso, `cn("rounded-forma-botao", "rounded-full")` mantém as duas e o token ganha em silêncio (crítica 6 da ui).
  Spec própria.
- **`cor.ts`:** `RampaCor` ganha `c200 c300 c700 c800 c900 c950`.
  - 200 e 300 por **interpolação** de luminosidade entre o 100 e o 400 já calculados (1/3 e 2/3 do caminho), na mesma
    matiz e com a saturação do 100 → nunca ficam mais claros que o 100 nem mais escuros que o 400, para qualquer base
    (crítica 3 da ui).
  - 700–950 escurecendo a partir do 600 legível (luminosidade × 0,82, 0,66, 0,52, 0,38). Base quase preta ⇒ colapsam
    no preto (aceito, C1).
  - `RAMPA_BRANCO` ganha `200 #D4D4D4`, `300 #A3A3A3` e `700–950 #000000` (o 500 do branco já é `#000000`; crítica 5
    da ui).
  - `VARS_RAMPA` e `varsDaRampa` passam a 11 + 2 vars. **Os 5 tons de hoje não mudam de valor.**
- **`forma.ts` (novo):** `VALORES_FORMA: Record<Forma, {sm,md,lg,botao}>`, `varsDaForma(forma: unknown)` (usa
  `Forma.safeParse`, fallback `FORMA_PADRAO`) e `VARS_FORMA`. Mesmo desenho do `cor.ts`.
- **Componentes novos** (Tailwind + tokens, sem dependência nova):
  - `Esqueleto` (`linhas`, `altura`, `className`): blocos `bg-gray-100` com `motion-safe:animate-brilho`,
    `aria-hidden`, e um `<span className="sr-only">Carregando…</span>` no contêiner.
  - `NumeroRolante` (`valor: string`): dígitos em colunas 0–9 com `translateY` e `duration-rola ease-saida`; demais
    caracteres fixos; todos os filhos `block` com a mesma altura de linha (o desalinhamento visto no laboratório);
    `aria-label` com o valor inteiro, colunas `aria-hidden`. Mesmo formato ⇒ anima; formato diferente ⇒ remonta.
  - `CheckDesenhado` (`animar: boolean`): o SVG do laboratório; sem `animar`, já desenhado.
  - `ProgressoPassos` (`passos: string[]`, `atual: number`): segmentos com `transition-[width] duration-lenta`, o
    rótulo do atual e "N de M"; `aria-label` "Passo N de M: <nome>".
  - `AnelTempo` (`expiraEm: unknown`, `totalMs`, `textoEsgotado`): restante a cada segundo (`setInterval` limpo no
    desmonte), `role="timer"`, `aria-live="off"`; `expiraEm` que não é data válida ⇒ não renderiza (o `criarHold` não
    valida a resposta, e o mock tem `""` — crítica 9 da api).
- **Props opcionais (D2):**
  - `GradeHorarios.agruparPorPeriodo?: boolean` (padrão `false`): grupos Manhã/Tarde/Noite a partir do `rotulo`
    `HH:MM`, sem grupo vazio; com a prop, o desabilitado ganha `border-dashed` e o selecionado
    `motion-safe:animate-pulso`. `SeletorHorario` repassa. Único consumidor do painel (`ReagendarPicker.tsx:174`) não
    passa a prop.
  - `BottomSheet.arrastavel?: boolean` (padrão `false`): pointer events na alça (e no cabeçalho, quando há `titulo`),
    com `touch-action: none` neles, `setPointerCapture`, `pointercancel` = voltar; `transform` inline só durante o gesto
    (fora dele, `undefined`, para não anular o `translate-y-full` da saída). Solto com > 90 px ⇒ `onFechar` (crítica 7
    da ui).
  - `Button`: `rounded-md` → `rounded-forma-botao`. Nada mais muda.
- Exports novos em `src/index.ts`.

### 3. Contrato e api

- `packages/contracts/src/modules/agendamento/index.ts`: `Forma`, `FORMA_PADRAO`; `forma: Forma.optional()` (sem
  `.default`) no `PersonalizacaoInput` (continua `.strict()`); `forma: Forma` em `Personalizacao`.
- Junto do contrato, no mesmo commit, o literal `PERSONALIZACAO_PADRAO` do agendar
  (`apps/agendar/src/contexts/PersonalizacaoContext.tsx:10-21`) ganha `forma: FORMA_PADRAO` — senão o typecheck do
  agendar fica vermelho desde o contrato (crítica 2 da api).
- Prisma: `forma String @default("suave")` em `PersonalizacaoAgendamento`; migração
  `20261116120000_0047_forma_personalizacao` (`ALTER TABLE "agendamento_personalizacao" ADD COLUMN "forma" TEXT NOT NULL
  DEFAULT 'suave'`). Ordena depois da última de qualquer branch (`20261113200000_0046_equipe`).
- `AtualizarPersonalizacaoService`: `data` ganha `...(input.forma !== undefined ? { forma: input.forma } : {})`; no
  `create`, ausente ⇒ default da coluna.
- `selects.ts`: `forma: true` no select, `forma: string` no `PersonalizacaoRow`, e no `mapPersonalizacao`
  `Forma.safeParse(row?.forma)` com fallback `FORMA_PADRAO` (tolera os mocks `any` sem o campo).
- `ObterPersonalizacaoPublicaService` e os serviços de imagem não mudam (espalham/devolvem o mapper).

### 4. Painel — `PersonalizacaoPage.tsx`

- `FormValues.forma`; `paraForm`/`paraInput` levam o campo (o `paraInput` já manda o objeto inteiro); seção **Forma**
  depois de "Fundo da página", três botões no padrão do `iconePreset` com uma miniatura do raio.
- `diffPersonalizacao`: linha "Forma" (Reta, Suave, Redonda).
- Prévia: `style={{ ...varsDaRampa(cor), ...varsDaForma(forma) }}` e `rounded-forma-*` nos elementos da prévia.
- `TemaPainel` não muda.

### 5. Agendar

- **Fontes:** `@fontsource-variable/inter@5.3.0` e `@fontsource-variable/inter-tight@5.3.0`, importados em
  `main.tsx`; saem no build do Vite (mesma origem). `tailwind.config.ts` estende `sans`.
- **`index.css`:** base, vars de forma "suave" no `:root`, regra do movimento reduzido.
- **`TemaTenant`:** um efeito **próprio** para a forma, dependente de `perso.forma`, que aplica `varsDaForma` e, no
  desmonte, restaura os valores suaves do `:root` (remove as inline). O `TENANT_NOT_FOUND` já força
  `PERSONALIZACAO_PADRAO`, que agora tem `forma: "suave"`.
- **Extração sem mudança visual (R2):** `Secao`, `Passos`, `JaNoCarrinho`, `Carregando`, `Vazio`, `AvisoErro`,
  `ErroBusca`, `ListaMudancas`, `OpcoesMudaram` vão para `src/components/fluxo/`. `CARTAO` vai para
  `fluxo/estilo.ts` **com a string de hoje** e as 4 páginas importam dele (crítica 11). Ficam em `AgendarPage.tsx`, por
  causa do `minhasReservas.gate`: o cabeçalho inteiro (`podeIrParaMinhasReservas`, o guard antes do único
  `/minhas-reservas`, `await confirmarSair(...)) sair.mutate()`), `pagar()`/`location.assign` (crítica 10).
- **Constantes visuais novas** (na repaginação, não na extração): `CARTAO` passa a `rounded-forma-lg border
  border-gray-200/70 bg-white p-4 shadow-sm`; `CARTAO_TOCAVEL` = cartão + `min-h-14 w-full text-left transition
  duration-instante ease-saida motion-safe:active:scale-[0.97] hover:border-primaria-300`.
- **Troca de passo:** `irPara(passo, direcao)` substitui os `setPasso` de navegação; a direção é **explícita** em cada
  chamada (o "Voltar" do serviço para a revisão é `-1`; `adicionarOutro`, revisão → serviço, é `+1`; crítica 5).
  `TransicaoPasso` (`chave`, `direcao`): ao mudar a chave, o conteúdo velho recebe `animate-sai-*` com
  `pointer-events-none` e `inert` por 140 ms (sem clique duplo; crítica 12); depois o novo entra com `animate-entra-*`,
  e a classe é retirada no `animationend`. A rolagem volta ao topo. A `BarraCarrinho` e as folhas ficam **fora** do
  `TransicaoPasso`.
- **Esqueletos:** nos `isPending` de serviços, profissionais e horários (lista de 4, 3 e grade); as listas prontas com
  `animate-sobe` e `--i` até 6.
- **Barra do carrinho:** `BarraCarrinho` (`fixed inset-x-0 bottom-0`, `pb-[max(1rem,env(safe-area-inset-bottom))]`,
  `max-w-md mx-auto`, `bg-white/90 backdrop-blur`), com `qtd`, `duracao`, `total` e `acao?` (`texto`, `onClick`,
  `desabilitado`, `ocupado`). Nos passos de escolha a ação é **Ver** (`irPara("carrinho", +1)`); na revisão,
  **Finalizar** (o `finalizar` de hoje, `disabled` e "Reservando…" de hoje). No passo de dados, **sem ação**: o submit
  único continua no fim do `<form noValidate onSubmit={enviarDados}>` (crítica 2, 3 e 6). A barra some quando
  `visualViewport.height < innerHeight - 120` (teclado aberto), nunca por foco. O `main` reserva o espaço (`pb-32`)
  quando ela aparece.
- **Hold:** `HoldCarrinho.expiraEm: string | null` (do `HoldCriado` em `finalizar()`); `AnelTempo` só enquanto
  `tentouPagar.current` é falso (crítica 7).
- **Revisão:** `ItemCarrinho`, um aberto por vez, `grid-rows-[0fr]→[1fr]` com `transition-[grid-template-rows]
  duration-base`; com `invalido`, o aviso e o `Refazer` ficam fora do recolhido.
- **Confirmar:** o `Button type="submit"` do formulário ganha, quando ocupado, a barra `animate-progresso-lento`
  (até 72% em 1,1 s); a navegação é o fim.
- **Sucesso:** os `navigate` de sucesso passam `state: { recemConfirmada: true }`:
  - `AgendarPage.tsx:444,471` — `navigate(\`/${tenantSlug}/reserva/${res.token}\`, { state: { recemConfirmada: true } })`;
  - `RetornoPagamentoPage.tsx:90,118` — `{ replace: true, state: { recemConfirmada: true } }`. O
    `pagamento.gate.spec.ts` casa `\{\s*replace:\s*true\s*\}`; a tarefa **atualiza o gate de propósito** para aceitar
    o `state` literal e nada além dele (crítica 1).
  - `ReservaTokenPage`: mantém literal `veioDeMinhasReservas(useLocation().state)` (gate); lê a marca por **outra**
    chamada `useLocation()` antes do retorno de token inválido; anima uma vez e, ao terminar, troca o histórico por
    `navigate(pathname, { replace: true, state: null })` para o F5 não animar de novo (crítica 9).
- **Erro de campo:** `motion-safe:animate-treme` junto com o erro, retirada no `animationend`.
- **Entrar:** `EntrarSheet` passa `arrastavel`.
- **Demais páginas:** `MinhasReservasPage`, `ReservaTokenPage`, `RetornoPagamentoPage`, `AgendamentoIndisponivel`,
  `LinkIndisponivel` trocam cartão, tipografia e "Carregando…" por `Esqueleto` **dentro dos mesmos ramos**; ficam
  literais `reserva.isLoading`, `reserva.isError || !reserva.data`, `{(logoUrl || nome) && (` e
  `{(atalhoAgendar || atalhoMinhasReservas) && (` (`reservaToken.gate`).
- **Gate novo** `src/fluxo.gate.spec.ts`: (G1) `AgendarPage.tsx` tem exatamente um `type="submit"`, dentro do form de
  dados; (G2) nenhuma animação de ENTRADA do preset (`entra-*`, `sobe`, `brota`, `pulso`, `treme`) usa `forwards`/`both` — as de saída (`sai-*`, desmontadas no fim), o traço do check e o progresso não deslocam nada e podem segurar o último quadro; (G3) `BarraCarrinho` não é filho de `TransicaoPasso`
  (o JSX da barra vem depois do fechamento dele); (G4) `TemaTenant` só escreve forma via `varsDaForma`.

## Mudanças no contrato (@aurea/contracts)

```ts
export const Forma = z.enum(["reta", "suave", "redonda"]);
export type Forma = z.infer<typeof Forma>;
export const FORMA_PADRAO = "suave" satisfies Forma;

PersonalizacaoInput = z.object({ ..., forma: Forma.optional() }).strict();
Personalizacao = z.object({ ..., forma: Forma });
// PersonalizacaoPublica = Personalizacao.extend(...) e UploadImagemResponse = Personalizacao — herdam.
```

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | `forma` é coluna da linha de PK `tenantId`; escrita pelo upsert `where: { tenantId }` com `req.tenant!.id` do `withTenant`; leitura pelo `personalizacaoSelect` existente | `schema.prisma:473`; `AtualizarPersonalizacaoService.ts:24-36`; `routes.ts:433`; `publicRoutes.ts:110`; `selects.ts:135-143` |
| Entitlement | Nenhuma rota nova; as três rotas tocadas já estão atrás do portão do módulo | `routes.ts:128-134` (`ensureAuthenticated→withTenant→ensureEntitlement`); `publicRoutes.ts:92,107` (`comEntitlement`) |
| Superfície pública endurecida | Saída: enum normalizado no mapper. Entrada: `z.enum` no `.strict()` (fora do enum ⇒ ZodError ⇒ 400). CSS só por mapa fixo (`varsDaForma`), nunca o valor cru (gate G4). `expiraEm` já é público, só lido, e tratado como `unknown`. Fontes da própria origem. Rate-limit inalterado | `publicRoutes.ts:89`; `routes.ts:430`; `cor.ts` (`derivarRampa` como precedente); `index.ts:659-682` |

## Verificação de premissas

| Premissa | Situação | Evidência |
|---|---|---|
| A api devolve o prazo do hold ao agendar | ✅ tipado (`HoldCriado.expiraEm`), **não validado** em runtime no agendar | `index.ts:661`; `apps/agendar/src/lib/api/agendamento.ts:96-104` |
| O prazo local continua certo até o confirmar | ⚠️ só até a primeira ida ao pagamento (a api estende o hold) ⇒ anel some depois dela | `IniciarPagamentoService.ts:308-311` |
| Confirmar depois do prazo é decidido no servidor, com mensagem pronta | ✅ `HOLD_EXPIRADO` | `apps/agendar/src/lib/format.ts:56`; `lib/pagamento.ts:276` |
| A resposta pública herda campos de `Personalizacao` | ✅ | `index.ts:997-1000,1008`; `ObterPersonalizacaoPublicaService.ts:22-43` |
| Criar a linha sem `forma` usa o default | ✅ Prisma omite a coluna, como `servicoGenero` | `schema.prisma:477` |
| Os tons novos passam no gate visual do painel | ❌ **sozinhos, não**: `visual.gate.spec.ts:98-99` afirma a lista exata dos 5 ⇒ T6 atualiza a asserção (só a do segundo teste, `:101-115`, é dinâmica) | crítica 1 da ui |
| Os testes de `cor.spec.ts` passam sem edição | ❌ `toEqual` de objeto inteiro em `:152-165` e `:192-207` ⇒ T7 acrescenta as chaves novas aos gabaritos; valores antigos inalterados | crítica 2 da ui |
| Testes de chaves exatas da personalização | ✅ mapeados: `personalizacao.http.spec.ts:61`, `personalizacao.spec.ts:68-75` e `:155-166`, `carrinho.spec.ts:55-69` | crítica 1 da api |
| Confirmar é um submit de formulário | ✅ `Button type="submit"` em `<form noValidate onSubmit={enviarDados}>`, `FormData(e.currentTarget)` ⇒ o botão **não** sai do formulário | `AgendarPage.tsx:403,977,1055` |
| A confirmação navega para a página da reserva | ✅ | `AgendarPage.tsx:444,471`; `RetornoPagamentoPage.tsx:90,118` |
| Ninguém além do agendar e do painel lê a rampa | ✅ | `TemaTenant`, `TemaPainel`, `PersonalizacaoPage` |
| Pacotes de fonte existem | ✅ `5.3.0` os dois | `pnpm view` em 2026-11-16 |
| `packages/ui` testa componente com jsdom | ✅ | `packages/ui/vitest.config.ts` |
| O agendar testa componente | ❌ só `lib/` e gates de fonte ⇒ lógica nova em funções puras (`lib/fluxo.ts`) e componentes no `@aurea/ui` | `apps/agendar/package.json` |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts`, `carrinho.spec.ts`, `forma.spec.ts` (novo).

### config
- `packages/config/tailwind/preset.js`.

### ui
- `cn.ts` + `cn.spec.ts`; `cor.ts` + `cor.spec.ts`; `forma.ts` + `forma.spec.ts`.
- `esqueleto.tsx`, `numero-rolante.tsx`, `check-desenhado.tsx`, `progresso-passos.tsx`, `anel-tempo.tsx` + specs jsdom.
- `grade-horarios.tsx`, `seletor-horario.tsx`, `bottom-sheet.tsx`, `button.tsx` + specs; `index.ts`.

### api
- `prisma/schema.prisma`; `prisma/migrations/20261116120000_0047_forma_personalizacao/migration.sql`.
- `services/personalizacao/AtualizarPersonalizacaoService.ts`; `services/selects.ts`.
- `personalizacao.spec.ts`, `personalizacao.http.spec.ts`.

### painel
- `src/pages/agendamento/PersonalizacaoPage.tsx`; `src/visual.gate.spec.ts` (lista dos tons).

### agendar
- `package.json`, `tailwind.config.ts`, `src/main.tsx`, `src/index.css`.
- `src/contexts/PersonalizacaoContext.tsx`, `src/components/TemaTenant.tsx`.
- `src/components/fluxo/*` (novos), `src/lib/fluxo.ts` + `fluxo.spec.ts`, `src/fluxo.gate.spec.ts` (novos).
- `src/pages/*.tsx`; `src/components/EntrarSheet.tsx`, `AgendamentoIndisponivel.tsx`, `LinkIndisponivel.tsx`.
- `src/pagamento.gate.spec.ts` (aceitar o `state` no `navigate` de retorno).

### docs
- `specs/system/deploy.md` (migração); `specs/system/roadmap.md` (rodada 1; numerar conferindo as branches abertas).

## Ordem de execução

contracts (+ literal do agendar) → api → config → ui → painel → agendar (fontes e tema → extração sem mudança visual →
repaginação tela a tela → gate novo) → docs.

## Riscos / rollback

- **Rollback:** coluna aditiva com default; tokens aditivos com fallbacks iguais; o agendar volta com o revert dos
  commits dele.
- **R1/R2:** a extração é um commit próprio, sem classe nem texto alterado, com os gates verdes antes e depois.
- **R4/R6:** cobertos pelo design (sem ação na barra no passo de dados, animações sem `transform` residual) e pelo gate
  novo; o Augusto valida no iPhone (seletor de país, teclado, barra).
- **R3 (relógio):** só texto; a api decide.
