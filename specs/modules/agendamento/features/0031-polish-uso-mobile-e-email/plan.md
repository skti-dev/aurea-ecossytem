# Plano — [0031] Polish de uso: ajuda e menu no celular, cabeçalho da reserva e botão do e-mail

> Revisado depois da `critique.md` (NO-GO na 1ª rodada: limiar de borda e balão que piscava no toque).

## Design técnico

Quatro mudanças independentes. Nenhuma toca rota, modelo, migration ou portão.

### D1 — `ehBrancoNeutro` e a cor monocromática sobem para `@aurea/contracts` (#154)
A api precisa da **mesma** regra de "branco" da web (`core/0015`), e não pode importar `@aurea/ui`
(pacote web, Tailwind). Em `packages/contracts/src/core/cor.ts`, junto de `CorHex`/`corTextoSobre`:

- `export function ehBrancoNeutro(cor: string): boolean` — movida, com a guarda de `CorHex` intacta.
  Os canais são lidos por `parseInt` por fatia, como a `luminanciaRelativa` já faz. As duas
  constantes (`0xF0`, `0x0A`) ficam **não exportadas** (não poluem a raiz do pacote).
- `export const COR_PRIMARIA_MONOCROMATICA = "#000000"` — o `c500` do tema monocromático. Uma fonte
  só: `RAMPA_BRANCO.c500` da ui passa a usar esta constante, e o e-mail também.

`packages/ui/src/cor.ts` importa os dois de `@aurea/contracts`, **reexporta** `ehBrancoNeutro` (o
`cor.spec.ts` da ui importa de `./cor.js`) e apaga a cópia. `hexParaRgb` fica na ui (usada por
`comLuminosidade`/`derivarRampa`). Os testes de fronteira da 0015 são **replicados** no contracts (a
regra mora lá agora); os da ui ficam como estão e passam pelo reexport.

### D2 — Botão e link em texto no e-mail (#154)
Em `RenderizarNotificacaoService.ts`, onde `dados.cor`/`dados.corTexto` são montados (L185-191) e no
`botao` (L272-278):

- `corBotao = ehBrancoNeutro(cor) ? COR_PRIMARIA_MONOCROMATICA : cor`.
- `corTextoBotao = corTextoSobre(corBotao)`.
- `bordaBotao = contrasteEntre(corBotao, COR_TEXTO_CLARO) < CONTRASTE_BOTAO_QUASE_BRANCO ?
  \`border:1px solid ${corTextoBotao};\` : ""`, com `CONTRASTE_BOTAO_QUASE_BRANCO = 1.6` (constante
  local, comentada com os números da spec C2). Pega amarelos, cremes e pastéis; deixa sem borda as
  marcas médias (sky 2,77, verde 2,28, laranja 2,80) e o padrão (4,47).
- O `<a>` do botão ganha `display:inline-block` (precedente dos e-mails do core:
  `montarEmailConfirmacao.ts:60`, `montarEmailRedefinicaoSenha.ts:67`), necessário para padding e
  borda não vazarem sobre as linhas vizinhas.
- A faixa continua com `cor`/`corTexto` (C4). Nos `dados`, "cor da faixa" e "cor do botão" ficam
  explicitamente separados.
- **Ordem das propriedades do `<a>`** (os testes da 0015 casam substrings contíguas, como
  `background:#6366f1;color:#ffffff` em `notificacoes.spec.ts:680-698`):
  `display:inline-block;background:${corBotao};color:${corTextoBotao};${bordaBotao}padding:…` — o
  `display` antes do `background`, a borda depois do `color`, nunca entre os dois.
- **Dentro do mesmo ternário** `dados.link ? … : ""` do botão (L272) — link nulo, cancelamento e
  reembolso não ganham nada —, logo depois do `<p>` do botão, a marcação dos e-mails do core
  (`core/onboarding/emails/montarEmailConfirmacao.ts:61-62`,
  `core/auth/emails/montarEmailRedefinicaoSenha.ts:68-69`) com **um acréscimo** — os fallbacks do
  Outlook, que ignora `word-break`:
  `<p style="margin:0 0 8px;color:#555">Ou copie e cole este endereço no navegador:</p>` e
  `<p style="margin:0 0 24px;word-break:break-all;overflow-wrap:anywhere;word-wrap:break-word;color:#555">${escapar(dados.link)}</p>`.
  Mesmo texto; marcação do core + fallbacks.

Nenhum valor fora de `CorHex`/constantes entra no `style`; o link passa por `escapar()` nas duas
ocorrências.

### D3 — Cabeçalho da tela "Sua reserva" (#153)
Em `ReservaTokenPage.tsx`:

- **Hooks no topo**, junto dos de L33-39 e **antes** dos `return` antecipados (L64-84 — token
  inválido, carregando, erro), por causa da regra dos hooks:
  `const { nome, logoUrl } = usePersonalizacaoTenant();` e
  `const agendaAberta = usePersonalizacao(tenantSlug).isSuccess;` — a MESMA query
  (`["personalizacao", slug]`, `staleTime` 5 min) que o `TemaTenant` já montou: sem requisição a mais.
  No react-query v5 (`^5.56.2`), `isSuccess` é falso no carregamento, no `402` (assinatura vencida,
  carve-out) e em erro de rede — inclusive com `data` antigo depois de um refetch que falhou. Nos
  três, as ações não aparecem; ver e cancelar continuam. O `402` não demora: `OPCOES_PADRAO` não
  retenta 4xx (`lib/retry.ts:117`). O `404` nem chega aqui (`TemaTenant` troca a árvore).
- **Identidade** antes do cartão "Sua reserva", quando há `logoUrl` ou `nome`: logo
  (`h-12 w-12 object-contain`, `alt={nome ? "" : "Logo do estabelecimento"}`) e o nome. Mesmo desenho
  do topo da `AgendarPage` (L500-516), mais compacto.
- **Ações**, com `agendaAberta`, abaixo dos cartões: um grupo no padrão iOS com dois `Link` de célula +
  `Chevron`: "Agendar outro horário" → `/${encodeURIComponent(tenantSlug)}` (não com `status ===
  "hold"`); "Minhas reservas" → `.../minhas-reservas` (só com `!deMinhasReservas`). Sem nenhuma das
  duas, o grupo não é renderizado.
- `GRUPO` e `LINHA` saem de `MinhasReservasPage.tsx:20-24` para `components/VoltarIOS.tsx`, ao lado de
  `BOTAO_TEXTO_IOS`/`Chevron` (o kit iOS do `agendar`); as duas telas importam de lá.
- **Não** importa `useSessaoConsumidor` (C8; `minhasReservas.gate.spec.ts:87-95`).
- Comentário velho de passagem: `TemaTenant.tsx:40` cita `publicRoutes.ts:71`; a linha é `:98`.
- Nota de consistência: `RetornoPagamentoPage.tsx:139-150` mostra "Fazer uma nova reserva" mesmo no
  `402`. Fica como está (fora do escopo); registrado.

### D4 — `InfoTooltip` que cabe na tela e abre no toque (#149)
Reescrita do componente (`apps/painel/src/components/InfoTooltip.tsx`), mesma assinatura
`{ texto }`, mesmo único consumidor (`campos.tsx:24`; nenhum `Campo dica=` vive em folha ou modal).

**Estado (corrige o bloqueante da crítica).** O estado é `{ aberto, fixo }` e as transições são uma
função pura `proximoEstadoBalao(estado, evento)` em `apps/painel/src/lib/balao.ts`:

| Evento | Fechado | Aberto (não fixo) | Aberto (fixo) |
|---|---|---|---|
| `entrar` (hover do **mouse**) / `foco` | abre, não fixo | — | — |
| `sair` (mouse sai) | — | fecha | — |
| `clique` | abre **fixo** | **fixa** (não fecha) | fecha |
| `desfoco` / `esc` / `fora` | — | fecha | fecha |

Um toque emite `foco` + `clique` (Android) ou só `clique` (iOS); nos dois, o balão termina **aberto**.
O segundo toque fecha. Hover e saída usam `onPointerEnter`/`onPointerLeave` **filtrados por
`pointerType === "mouse"`** — o toque não gera `entrar`/`sair`. Teclado: Tab abre, Enter fixa, Enter
fecha, Tab adiante fecha.

**Posição.** Ao abrir (`useLayoutEffect`), mede o `getBoundingClientRect()` do "?" e o do balão e chama
a pura `deslocamentoDoBalao({ ancoraEsquerda, larguraBalao, larguraViewport, folga: 8 })` (mesmo
arquivo), que devolve o `left` (px, relativo ao "?") que mantém o balão em
`[folga, larguraViewport - folga]`. Largura: `min(14rem, 100vw - 16px)` por `style`. Só na abertura
e só na horizontal (R8).

**Resto.** Visibilidade pelo estado (`opacity` + `invisible`), não mais `group-hover`. Esc e
`pointerdown` fora por listener no `document`, só enquanto aberto. `useId()` → `aria-describedby` no
"?" e `id` no `role="tooltip"` (C11). **"Fora" é medido contra o wrapper** (`<span relative>`):
`!wrapperRef.current?.contains(e.target as Node)`. Sem isso, o segundo toque no próprio "?" daria
`fora` (fecha) e logo `clique` (abre fixo) — o balão nunca fecharia. O balão mantém
`pointer-events-none`: tocar no texto dele conta como fora e fecha. O comentário do `overflow-x-hidden` (`AppLayout.tsx:93-95`), que
cita o `w-56`, é atualizado; a classe fica.

### D5 — Barra inferior com "Mais" (#150)
Em `AppLayout.tsx`, com duas funções puras e genéricas (`<T extends { to: string }>`, sem importar
tipos de componente nem lucide) em `apps/painel/src/lib/abasMobile.ts`:

- `dividirAbasMobile(abas, max = 5)`: `abas.length <= max` ⇒ `{ fixas: abas, mais: [] }`; senão
  `{ fixas: abas.slice(0, max - 1), mais: abas.slice(max - 1) }`. Com a ordem atual
  (`[...abasModulo, abaRecebimentos, abaAssinatura]`, `AppLayout.tsx:85-87`), as fixas são Agenda,
  Serviços, Profissionais, Disponibilidade (R1) e o "Mais" leva Personalização, Configurações,
  Recebimentos, Assinatura. Bloqueado (2 abas) ⇒ sem "Mais" (C12).
- `algumaAtiva(pathname, abas)`: `pathname === to` ou começa com `to + "/"` — a regra do `NavLink`
  sem `end`. (O `NavLink` ignora caixa; as rotas são todas minúsculas e planas, `routes.tsx:135-155`,
  então não divergem — comentado.)
- Barra com `fixas.length + (mais.length ? 1 : 0)` colunas (o `gridTemplateColumns` por estilo
  continua). "Mais" é um `<button>` com `Ellipsis` (lucide-react 1.24.0) e o mesmo indicador ativo,
  aceso por `algumaAtiva(location.pathname, mais)`.
- `BottomSheet` (`@aurea/ui`, `titulo="Mais"`, `z-50` sobre a barra `z-40`): lista de `NavLink` (ícone
  + rótulo, `min-h-11`, ativo `text-primaria-600`), cada um fechando a folha no `onClick`; um
  `useEffect` em `location.pathname` também fecha (voltar do navegador).
- O desktop (`abasDesktop`, com "Pagamentos" do dono) não muda (C15).

## Mudanças no contrato (@aurea/contracts)
- `core/cor.ts`: `ehBrancoNeutro(cor)` (movida de `@aurea/ui`, mesma semântica) e
  `COR_PRIMARIA_MONOCROMATICA`. Nenhum schema muda.

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Sem consulta nova. O e-mail segue lendo a personalização por `{ tenantId }`; a tela da reserva reaproveita a query do slug que o `TemaTenant` já faz; o painel não chama a api | `RenderizarNotificacaoService.ts:185` (`obterPersonalizacao.execute({ tenantId })`, teste em `notificacoes.spec.ts:705`); `TemaTenant.tsx:35`; D3 |
| Entitlement | Sem rota nova nem mudança de portão. A tela da reserva esconde as ações quando a personalização não respondeu com sucesso — inclui o `402` da carve-out — em vez de mandar o cliente para telas fechadas | `publicRoutes.ts:98` (`/personalizacao` em `comEntitlement`), `:247,258` (token em `comCarveOut`); D3 + gate |
| Superfície pública endurecida | Nenhum endpoint novo. No e-mail, cor só de `CorHex`/constantes (`corSegura` antes de tudo), link por `escapar()` nas duas ocorrências, nada digitado pelo consumidor. No agendar, a tela continua sem ler a sessão (gate) e só mostra dado que a `GET /personalizacao` já expõe | `RenderizarNotificacaoService.ts:247-250` (`corSegura`), `:311-318` (`escapar`); `minhasReservas.gate.spec.ts:87-95` |

## Verificação de premissas
| Premissa | Status | Evidência |
|---|---|---|
| A cor do e-mail chega validada antes do HTML | ✅ | `corSegura` (L247-250) com `CorHex` |
| `contrasteEntre`, `corTextoSobre`, `COR_TEXTO_CLARO` existem em `@aurea/contracts` | ✅ | `packages/contracts/src/core/cor.ts:31,64,98` |
| `ehBrancoNeutro` só é usada dentro de `@aurea/ui`, e não está no `index.ts` dela | ✅ | `packages/ui/src/cor.ts:164,185`, `cor.spec.ts:3`; `index.ts:3-8` |
| Mover não cria ciclo nem colisão de nome | ✅ | contracts só depende de zod; `core/index.ts` reexporta `cor.js`; nenhum nome igual |
| Nenhum teste atual do e-mail quebra | ✅ | `notificacoes.spec.ts:661-702` (casam `background:`/`color:` sem borda para ≥ 1,6:1; `#FFD700` só checa `color:#111111`) |
| Os três tipos com link são confirmação, lembrete e reagendamento | ✅ | `RenderizarNotificacaoService.ts:165-168,202` |
| `ReservaTokenPage` tem o slug e está sob `TemaTenant`; `deMinhasReservas` existe | ✅ | `ReservaTokenPage.tsx:33,39`; `App.tsx:28-35` |
| `usePersonalizacao(slug)` é a mesma query do `TemaTenant`; v5 dá `isSuccess=false` no 402 | ✅ | `hooks/useAgendamento.ts:22-28`; `apps/agendar/package.json:25` |
| `/minhas-reservas` sem sessão não quebra | ✅ | `MinhasReservasPage.tsx:83-97` |
| Gates do agendar seguem verdes com as mudanças | ✅ | `reservaToken.gate.spec.ts:31-38`, `minhasReservas.gate.spec.ts:87-95`, `pagamento.gate.spec.ts:77-88` |
| `InfoTooltip` tem um único consumidor, fora de folhas/modais; o `<label>` não envolve o "?" | ✅ | `campos.tsx:2,22-25`; 16 `dica=` em páginas |
| Ordem das abas dá as 4 fixas propostas; rotas planas | ✅ | `AppLayout.tsx:32-39,85-87`; `routes.tsx:135-155` |
| `BottomSheet` tem `titulo` e fica acima da barra | ✅ | `bottom-sheet.tsx:13,21,65` × `AppLayout.tsx:173` |
| `lucide-react` exporta `Ellipsis` | ✅ | 1.24.0 instalado |

## Arquivos por app (criar/alterar)
### contracts
- `packages/contracts/src/core/cor.ts` — `ehBrancoNeutro`, `COR_PRIMARIA_MONOCROMATICA`.
- `packages/contracts/src/core/cor.spec.ts` — fronteira do branco (replicada da 0015).
### ui
- `packages/ui/src/cor.ts` — importa/reexporta; `RAMPA_BRANCO.c500 = COR_PRIMARIA_MONOCROMATICA`.
### api
- `apps/api/src/modules/agendamento/services/notificacoes/RenderizarNotificacaoService.ts` — D2.
- `apps/api/src/modules/agendamento/notificacoes.spec.ts` — `describe` "0031".
### painel
- `apps/painel/src/lib/balao.ts` + `balao.spec.ts` — `proximoEstadoBalao`, `deslocamentoDoBalao`.
- `apps/painel/src/components/InfoTooltip.tsx` — D4.
- `apps/painel/src/lib/abasMobile.ts` + `abasMobile.spec.ts` — D5.
- `apps/painel/src/components/AppLayout.tsx` — D5 (+ comentário do `overflow-x-hidden`).
### agendar
- `apps/agendar/src/components/VoltarIOS.tsx` — recebe `GRUPO`/`LINHA`.
- `apps/agendar/src/pages/MinhasReservasPage.tsx` — importa `GRUPO`/`LINHA`.
- `apps/agendar/src/pages/ReservaTokenPage.tsx` — D3.
- `apps/agendar/src/components/TemaTenant.tsx` — só o comentário da linha.
- `apps/agendar/src/reservaToken.gate.spec.ts` — trava das ações.

## Ordem de execução
contracts → **build** de contracts → ui (reexport) → **build** de ui → api (e-mail + testes) →
agendar (cabeçalho + gate) → painel (balão, barra).

## Riscos / rollback
- Só apresentação; rollback = reverter o commit de cada app, independentes entre si.
- O `dist` de contracts/ui precisa ser reconstruído antes de testar a ui e de typecheckar os apps
  (`packages/ui` resolve `@aurea/contracts` pelo `dist`; memória: dist velho).
- R3–R8 da spec: registrados, nenhum piora o que existe.
