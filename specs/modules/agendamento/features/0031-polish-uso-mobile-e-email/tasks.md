# Tarefas — [0031] Polish de uso: ajuda e menu no celular, cabeçalho da reserva e botão do e-mail

> Primeira tarefa: criar a branch `feat/0031-polish-uso-mobile-e-email` a partir de `staging` (não
> existe `sprint-NN` neste repo).

## contracts (@aurea/contracts)
- [x] **T1.** `ehBrancoNeutro` + `COR_PRIMARIA_MONOCROMATICA` em `core/cor.ts` (constantes de canal
  não exportadas) — aceite em `cor.spec.ts`: `#FFFFFF`/`#FEFEFE`/`#F0F0F0`/`#ffffff` ⇒ `true`;
  `#EFEFEF`, `#FFFFF4`, `#FFF8E7`, `#F0FFF0` ⇒ `false`; `"#FFFFFF;x"`, `"#FFF"`, `"white"`, `""`,
  `"#FFFFFFFF"` ⇒ `false`. Build do contracts.

## ui
- [x] **T2.** `cor.ts` importa `ehBrancoNeutro`/`COR_PRIMARIA_MONOCROMATICA`, reexporta
  `ehBrancoNeutro`, apaga a cópia e usa a constante em `RAMPA_BRANCO.c500` — aceite: build da ui e
  `@aurea/ui test` verdes **sem mudar** o `cor.spec.ts` da ui; `grep "function ehBrancoNeutro"` acha
  só o contracts.

## api
- [x] **T3.** Botão com contraste garantido (D2) — aceite: `#FFFFFF` ⇒ `background:#000000;color:#FFFFFF`,
  sem borda, `display:inline-block`; `#FFD700` ⇒ `background:#FFD700` + `border:1px solid #111111`;
  `#0ea5e9`, `#22C55E`, `#F97316` e o padrão ⇒ **sem** `border:`; a faixa com branco segue
  `bgcolor="#FFFFFF"`; ordem `display:inline-block;background:…;color:…;[border:…;]padding:…`; cor
  inválida gravada direto na linha (`"#FFFFFF;x"`) ⇒ cor padrão e sem `border:` — invariante:
  superfície (cor só de `CorHex`/constante).
- [x] **T4.** Link em texto (D2), dentro do ternário do botão — aceite: confirmação, lembrete e
  reagendamento trazem "Ou copie e cole este endereço no navegador:" e o link num `<p>` com
  `word-break:break-all;overflow-wrap:anywhere` (marcação do core + fallbacks); cancelamento, reembolso e reserva sem token **não**;
  um link com `&` sai `&amp;` nas duas ocorrências — invariante: superfície (`escapar`).
- [x] **T5.** `describe("0031 …")` em `notificacoes.spec.ts` cobrindo T3/T4 (comparar em minúsculas,
  como os testes da 0015); `@aurea/api test` verde.

## agendar
- [x] **T6.** `GRUPO`/`LINHA` para `components/VoltarIOS.tsx`; `MinhasReservasPage` importa de lá —
  aceite: sem mudança visual; typecheck verde.
- [x] **T7.** Identidade no topo de `ReservaTokenPage` (C5) — aceite: com logo e/ou nome aparece; sem
  os dois, nada; `alt=""` quando o nome está escrito.
- [x] **T8.** Ações (C6/C7) com `agendaAberta = usePersonalizacao(tenantSlug).isSuccess` declarado
  junto dos hooks do topo — aceite: "Agendar outro horário" some em `hold`; "Minhas reservas" some com
  `deMinhasReservas`; nada aparece sem `agendaAberta`; identidade e ações só no `return` de sucesso
  (depois dos `return` antecipados de token inválido/carregando/erro) — invariante: entitlement (não levar a telas do
  `402`); superfície (sem `useSessaoConsumidor`). Comentário de `TemaTenant.tsx:40` corrigido.
- [x] **T9.** Gate em `reservaToken.gate.spec.ts`: `agendaAberta` vem de `usePersonalizacao(...).isSuccess`
  e é declarado **antes** de `!tokenReservaValido(token)` (regra dos hooks); os dois destinos
  (`minhas-reservas` e o `Link` para `/${…tenantSlug}`) só aparecem depois de `agendaAberta &&`; o
  `usePersonalizacaoTenant()` é lido antes, mas o bloco de identidade só aparece depois de
  `reserva.isLoading` (no `return` de sucesso);
  `minhasReservas.gate.spec.ts` e `pagamento.gate.spec.ts` seguem verdes.

## painel
- [x] **T10.** `lib/balao.ts` + `balao.spec.ts` — aceite de `proximoEstadoBalao`: `[foco, clique]` e
  `[entrar, foco, clique]` ⇒ aberto; `[clique]` ⇒ aberto; aberto fixo + `clique` ⇒ fechado; aberto não
  fixo + `sair` ⇒ fechado; fixo + `sair` ⇒ aberto; `esc`/`fora`/`desfoco` ⇒ fechado; aberto fixo + `[fora, clique]` não
  acontece porque tocar no próprio "?" não é `fora` (testado no componente pela regra do wrapper, T11). De
  `deslocamentoDoBalao`: âncora no meio ⇒ `0`; perto da direita ⇒ o balão termina em
  `larguraViewport - 8`; perto da esquerda ⇒ começa em `8`; balão mais largo que a tela ⇒ começa em
  `8`; viewport de 320 px coberta.
- [x] **T11.** `InfoTooltip` reescrito (D4) — aceite: usa só `proximoEstadoBalao`; hover por
  `onPointerEnter/Leave` com `pointerType === "mouse"`; Esc/fora por listener só enquanto aberto, com
  "fora" = `!wrapperRef.current?.contains(alvo)` (tocar no "?" de novo FECHA);
  `aria-describedby` ↔ `id` com `useId`; mesma assinatura. Comentário do `overflow-x-hidden` do
  `AppLayout` atualizado.
- [x] **T12.** `lib/abasMobile.ts` + spec (genéricas em `{ to: string }`) — aceite: 2 abas ⇒ todas
  fixas; 5 ⇒ todas; 8 ⇒ 4 fixas + 4 no "Mais", na ordem; `algumaAtiva("/assinatura")` e
  `("/assinatura/x")` acendem, `("/assinaturas")` não.
- [x] **T13.** Barra inferior com "Mais" + `BottomSheet` (D5) — aceite: C12–C15; navegar fecha a
  folha; desktop inalterado.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts, ui, api, painel, agendar
- [x] Testes verdes: `@aurea/contracts`, `@aurea/ui`, `@aurea/api`, painel e agendar
- [x] Fluxo manual (Augusto, no browser): e-mail com cor branca, amarela e azul; "Sua reserva" com
  assinatura ativa, vencida e em `hold`; ajuda no celular em 320 px (tocar abre, tocar de novo fecha);
  barra com "Mais" liberada e bloqueada
- [x] Roadmap: #149, #150, #153, #154 marcados com a spec
