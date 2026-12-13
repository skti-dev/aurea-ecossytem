# Plano — [0016] Contato com o consumidor: e-mail obrigatório + WhatsApp manual

## Design técnico

Duas mudanças independentes que só compartilham o tema. **Podem ser implementadas e revisadas em
qualquer ordem** — não há acoplamento de código entre (A) e (B).

### (A) E-mail obrigatório — mudança de uma linha no contrato, propagada

O ponto de entrada é **único**: o painel **não cria reserva** (não existe rota nem tela de escrita
de consumidor nele — verificado por busca em `apps/painel/src` e nas rotas privadas do módulo).
Só o `agendar` público confirma. Isso reduz a mudança a três sites:

1. **contracts:** `ConfirmarReservaInput.email` perde o `.optional()`. Como o zod valida a entrada
   da rota (`publicRoutes.ts:106`), o **400 sai de graça** — nenhuma linha de api.
2. **agendar:** o submit para de enviar `email || undefined` (`AgendarPage.tsx:146`) e o `<input>`
   ganha `required` (`AgendarPage.tsx:407-415`).
3. **api:** só **testes**. `ConfirmarReservaService.ts:76` já grava `email ?? null` e continua
   correto; a assinatura `email?: string` pode ficar como está (agora sempre preenchida) — **não
   mexer** evita diff inútil num serviço estável.

**O que deliberadamente NÃO muda:**

- A coluna `Reserva.consumidorEmail` segue `String?` (`schema.prisma:243`). **Sem migration.**
  Tornar `NOT NULL` exigiria backfill de linhas históricas para as quais não existe e-mail.
- `ReservaPublica.consumidor.email` (`index.ts:380`) e `ReservaPainel.consumidor.email`
  (`index.ts:641`) seguem `.nullable()` — são a **leitura** do histórico. Apertá-los quebraria o
  parse das reservas antigas nas telas.
- A guarda `"sem_destino"` (`ProcessarNotificacaoService.ts:53`) **fica**. Deixa de ser o caminho
  comum e vira proteção das reservas históricas.

> **Assimetria proposital:** escrita estrita, leitura tolerante. Vale a pena um comentário no
> contrato dizendo isso, senão a próxima pessoa "corrige" o `.nullable()` e quebra o histórico.

### (B) Botão de WhatsApp — componente burro em `@aurea/ui`, dados no painel

**Separação:** `@aurea/ui` não conhece reserva, tenant nem agendamento. Recebe telefone + lista de
mensagens prontas e devolve a interação. O **painel** é quem monta os textos a partir da
`ReservaPainel` + `tenant.nome`. Mantém o pacote de UI livre de domínio, como o resto dele.

**Três peças:**

1. **Função pura `montarLinkWhatsApp(telefone, texto)`** — normaliza o número para **só dígitos**
   (`replace(/\D/g, "")`, o que remove o `+` do E.164 e qualquer separador), aplica
   `encodeURIComponent` no texto e devolve `https://wa.me/<digitos>?text=<texto>`. Devolve `null`
   se o número normalizado ficar vazio ou curto demais, para o componente não renderizar um link
   quebrado. **É aqui que mora o risco #4 da spec — e é a única parte com teste unitário viável**
   (`@aurea/ui` já roda Vitest; ver `cor.spec.ts`).
2. **`BotaoWhatsApp`** — botão + editor. Abre um painel com as mensagens prontas como opções, um
   `<textarea>` editável pré-preenchido com a escolhida, contador de caracteres com limite, e a
   ação de abrir. Abre com `window.open(url, "_blank", "noopener,noreferrer")` ou `<a>` com
   `target="_blank" rel="noopener noreferrer"` — **nunca** navegação na mesma aba.
3. **Uso no `ReservaDetalheSheet`** — as mensagens prontas montadas com os dados da reserva.

**Decisão de layout (evita mexer em componente compartilhado):** hoje o telefone é o `subtitulo` do
`BottomSheet` (`ReservaDetalheSheet.tsx:67`), e `subtitulo` é tipado **`string`**
(`packages/ui/src/bottom-sheet.tsx:20`). Pôr um botão ao lado exigiria alargar para `ReactNode` —
mexendo num componente usado por várias telas **enquanto outra sessão está com `@aurea/ui` sujo**.
**Proposta: mover o telefone do `subtitulo` para uma linha no topo do corpo do sheet**, com o botão
ao lado. Custo menor, risco menor de conflito, e resolve o alinhamento do botão de forma natural.

**Mensagens pré-preenchidas** (constantes em PT-BR, montadas no painel):

| Chave | Uso | Dados que consome |
|---|---|---|
| `lembrete` | lembrar do horário | nome do consumidor, serviço, dia/hora, nome do estabelecimento |
| `remarcar` | propor outro horário | nome do consumidor, dia/hora atual, nome do estabelecimento |
| `confirmar` | pedir confirmação de presença | nome do consumidor, serviço, dia/hora, nome do estabelecimento |

Todas usam **só o primeiro item** da reserva (o mais cedo) — carrinho com N serviços vira uma
mensagem só, com o horário de início. Formatação de data/hora reusa
`apps/painel/src/lib/horario.ts` (`rotuloDiaCivil`, `horaDoISO`), já usado no sheet.

## Mudanças no contrato (@aurea/contracts)

Uma alteração, em `packages/contracts/src/modules/agendamento/index.ts`:

- **`ConfirmarReservaInput.email`** (linha 345): remove `.optional()` → passa a
  `z.string().email().max(160)`. Atualizar o comentário do bloco (linhas 338-341), que hoje diz
  "e-mail (opcional)", para registrar que **o e-mail virou obrigatório porque é o destino do único
  canal automático de notificação**.

**Nada mais muda no contrato.** `ReservaPublica.consumidor.email` (380) e
`ReservaPainel.consumidor.email` (641) **ficam `.nullable()` de propósito** — merecem um comentário
explicando a assimetria (escrita estrita / leitura tolerante), senão viram "inconsistência" aos
olhos da próxima revisão.

**(B) não toca o contrato.** O componente de WhatsApp não precisa de `@aurea/contracts` — o
telefone chega como `string` e as mensagens como `string[]`. **Isso é deliberado** (ver premissa 5).

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| **Isolamento por tenant** | **(A)** Nenhuma consulta nova. A rota pública resolve o tenant pelo **slug** e o serviço busca por `{ id, tenantId, status: "hold" }` — nunca `findUnique(id)`. A mudança é só de validação de payload, **antes** de qualquer acesso a dado. **(B)** Nenhuma consulta, nenhuma rota: componente 100% cliente, alimentado por `ReservaPainel`, que já vem filtrada por `req.user.tenantId` e **não carrega `tenantId`**. | `publicRoutes.ts:101-116`; `ConfirmarReservaService.ts:47-50`; `contracts/.../index.ts:630-650` (comentário: "NUNCA carrega `tenantId`") |
| **Entitlement** | Nenhum recurso novo. **(A)** reusa a rota pública existente, já sob `withTenant → ensureEntitlement("agendamento")`. **(B)** não tem endpoint; a tela que o hospeda já está atrás de `ensureAuthenticated → withTenant → ensureEntitlement`. **Não há superfície nova para gatear** — e isso é uma constatação, não uma dispensa. | `shared/http/middlewares/ensureEntitlement.ts:10`; ordem obrigatória em `specs/system/invariantes.md` |
| **Superfície pública endurecida** | **(A) reduz a superfície:** um campo opcional vira obrigatório; validação zod na borda (`ConfirmarReservaInput.parse`) devolve 400 antes do serviço. `rateLimitPublicoCriacao` e o honeypot do hold seguem intactos — **nada é afrouxado**. **(B) não é superfície pública** (painel autenticado); o endurecimento que importa ali é de **construção de URL**: só dígitos no número, `encodeURIComponent` no texto, limite de tamanho, `rel="noopener noreferrer"`. **Exposição mínima:** o botão não revela nenhum dado que já não esteja na tela. | `publicRoutes.ts:106`; `http/rateLimitPublico.ts:22`; `ReservaDetalheSheet.tsx:67` (telefone já visível) |

## Verificação de premissas

| # | Premissa | Status | Prova |
|---|---|---|---|
| 1 | O painel **não cria reserva** (ponto de entrada único para (A)) | ✅ | Busca por `ConfirmarReserva\|criarReserva\|novaReserva` em `apps/painel/src` e nas rotas do módulo: **zero ocorrências**. O único `ConfirmarReservaInput.parse` é `publicRoutes.ts:106`. |
| 2 | O campo de e-mail **já existe** no form do `agendar` | ✅ | `AgendarPage.tsx:407-415` (`name="email"`, `type="email"`), enviado em `:146` como `email \|\| undefined`. Só falta obrigar. |
| 3 | Existem reservas históricas com `consumidorEmail = null` (justifica manter nullable) | ✅ estrutural | Coluna `String?` desde a origem (`schema.prisma:243`) e `email` opcional no contrato desde a 0003 — o `null` é alcançável por construção. Os testes já exercitam esse caso (`publico.exposicao.spec.ts:132`). *Confirmar a contagem real com `/db-query` antes de implementar é barato e fecha a questão.* |
| 4 | O painel conhece o **nome do estabelecimento** (para as mensagens) | ✅ | `AuthContext` expõe `tenant: TenantPublic \| null` (`apps/painel/src/contexts/AuthContext.tsx:21,70`). |
| 5 | ⚠️ `@aurea/ui` **pode** depender de `@aurea/contracts` | ⚠️ **não assumir** | `packages/ui/package.json` **tem** `"@aurea/contracts": "workspace:*"` — mas essa linha está **não commitada**, sendo introduzida por outra sessão (#23, `git status`: `M packages/ui/package.json`, `M packages/ui/src/cor.ts`). **Mitigação adotada:** o componente de (B) **não usa contracts** (telefone como `string`). Assim esta spec **não depende** de o #22/#23 mergear, e a ordem entre elas fica livre. |
| 6 | `@aurea/ui` roda testes unitários | ✅ | `packages/ui/package.json` (`"test": "vitest run"`) + `packages/ui/src/cor.spec.ts` existe. Viabiliza o teste de `montarLinkWhatsApp`. |
| 7 | Não há testes de front no `painel`/`agendar` | ✅ (constatação) | Nenhum `*.spec.*` em `apps/painel/src` nem `apps/agendar/src`. ⇒ a cobertura de (A) fica em `@aurea/api` (schema+rota) e a de (B) na função pura em `@aurea/ui`. **O resto é teste funcional do Augusto no browser.** |
| 8 | O motor de notificação não precisa mudar | ✅ | `ProcessarNotificacaoService.ts:50-53` já trata `destino` ausente; `RenderizarNotificacaoService` já lê `consumidorEmail`. Com e-mail sempre presente, o caminho feliz passa a ser o comum — **sem uma linha alterada**. |

**Nenhuma premissa ❌.** A única ⚠️ (nº 5) foi **desativada por design**, não aceita como risco.

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts` — **alterar**: `ConfirmarReservaInput.email`
  perde `.optional()` (:345); comentário do bloco (:338-341); comentar a assimetria nos schemas de
  leitura (:380, :641).

### api
- `apps/api/src/modules/agendamento/*.spec.ts` — **alterar/criar**: cobertura do 400 sem e-mail e
  do caminho feliz. Ajustar fixtures existentes que confirmam reserva **sem** e-mail.
- ⚠️ **Nenhum arquivo de produção alterado.** `ConfirmarReservaService` e `publicRoutes` já estão
  corretos — se o diff da api tiver código de produção, algo saiu do plano.

### agendar
- `apps/agendar/src/pages/AgendarPage.tsx` — **alterar**: `:146` para de mandar
  `email || undefined`; `:407-415` remove "(opcional)", adiciona `required` e microcopy explicando
  o porquê; validação de erro coerente com a do telefone (`:134-137`).

### ui
- `packages/ui/src/whatsapp.ts` — **criar**: `montarLinkWhatsApp` (função pura, sem React).
- `packages/ui/src/whatsapp.spec.ts` — **criar**: testes da normalização e da codificação.
- `packages/ui/src/botao-whatsapp.tsx` — **criar**: `BotaoWhatsApp` (botão + editor + limite).
- `packages/ui/src/index.ts` — **alterar**: exportar os dois. ⚠️ **Arquivo compartilhado com a
  outra sessão** — conflito trivial (linhas de export), mas esperar por ele.

### painel
- `apps/painel/src/components/ReservaDetalheSheet.tsx` — **alterar**: tirar o telefone do
  `subtitulo` do `BottomSheet` (:67), pôr no topo do corpo com o `BotaoWhatsApp` ao lado; montar as
  mensagens com `useAuth().tenant?.nome` e os helpers de `lib/horario`.
- `apps/painel/src/lib/mensagensWhatsApp.ts` — **criar**: as três mensagens em PT-BR a partir de
  `ReservaPainel` + nome do estabelecimento. **Fora de `services/notificacoes`** e sem "canal" no
  nome — isto não é um canal de notificação (ver spec, §Notificações).

## Ordem de execução

`contracts → api (testes) → agendar` **∥** `ui → painel`

As duas metades são independentes. Sugestão de commits (Conventional Commits em PT-BR):

1. `change(0016): e-mail obrigatorio em ConfirmarReservaInput` — contracts.
2. `test(0016): cobre 400 sem e-mail e confirmacao com e-mail` — api.
3. `change(0016): campo de e-mail obrigatorio no agendar` — agendar.
4. `feat(0016): montarLinkWhatsApp + BotaoWhatsApp em @aurea/ui` — ui (com o teste).
5. `feat(0016): botao de WhatsApp no detalhe da reserva` — painel.

⚠️ `pnpm build` de `contracts` e `ui` **antes** dos apps (regra do `CLAUDE.md` raiz).

## Riscos / rollback

| Risco | Rollback |
|---|---|
| **(A) derruba a conversão do `agendar`** mais do que o aceitável | Reverter **um commit** (o de contracts) devolve o `.optional()`. **Não há migration, não há dado a desfazer** — é o motivo mais forte para não mexer na coluna. |
| **(A) quebra o parse de reserva histórica** em alguma tela | Só aconteceria se os schemas de **leitura** fossem apertados junto — o plano proíbe explicitamente. Critério de aceite 4 cobre; verificar no teste funcional com uma reserva antiga sem e-mail. |
| **(B) monta link quebrado** (número com `+`, texto não codificado) | Coberto por teste unitário na função pura, antes de existir componente. |
| **Conflito com a sessão do #22/#23** em `packages/ui` | Arquivos de (B) são **novos**; a única sobreposição é `packages/ui/src/index.ts` (linhas de export). Merge trivial. A dependência `ui → contracts` foi **evitada por design** (premissa 5). |
| **(B) entregue e ninguém usa** | É aditivo e isolado; remover é apagar o componente e uma linha do sheet. Sem dado, sem migration, sem contrato. |
