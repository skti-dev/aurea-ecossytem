# [0021] Endurecimento da superfície pública do agendamento

- Status: concluída
- Tipo: correção
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [x] agendar  [x] contracts  [ ] ui

> Rodada de endurecimento da **invariante 3**, antes do épico #3. Junta os itens **#81, #82, #83,
> #84 e #85** do roadmap (seções T e U), achados dos `invariantes-guard` da `0019` e da `0020`.
> Uma spec só: os cinco são da mesma classe (entrada que o contrato deixa passar e que vira `500`,
> custo ou abuso numa rota anônima), mexem nos mesmos arquivos e cabem numa branch.
>
> **Decisão de produto do #85 (Augusto, 2026-09-24):** tirar o nome do consumidor do e-mail. A
> saudação vira "Olá!". O `nomeExibivel` **não** muda (ele é compartilhado com o nome do
> estabelecimento).

## Problema / motivação

1. 🔴 **#82 — data impossível vira `500` numa rota anônima.** `DataISO` é só um regex
   (`packages/contracts/src/modules/agendamento/index.ts:258-260`), então `2026-09-99` e
   `2026-13-01` passam. No `CalcularSlotsService`, o recorte ao horizonte compara **texto**
   (`CalcularSlotsService.ts:118-119`): `"2026-09-99"` fica entre hoje e o horizonte e segue
   adiante. A largura da janela vira `NaN` e escapa do `JANELA_MAX_DIAS` (`NaN > 62` é falso,
   `:124-133`). O `DateTime` inválido vira `Invalid Date` no `ReservasOcupadasPrisma`
   (`:153-159`), e o Prisma 5 recusa isso **no cliente**, antes de ir ao banco, com
   `PrismaClientValidationError` ("Provided Date object is invalid"). **Conferido em 2026-09-24**
   contra o `@prisma/client` do repo, sem banco. O `errorHandler` não conhece esse erro e devolve
   **500** com stack no log (`errorHandler.ts:46-50`). A rota privada de horários de reagendamento
   (`routes.ts:331-332`) usa o mesmo `DataISO` e sofre o mesmo.
2. **#84 — o token do self-service não é validado no formato real.** Ele é sempre
   `randomBytes(24).toString("base64url")`, 32 caracteres de `[A-Za-z0-9_-]`, desde a `0003`
   (`tokens.ts:7-9`, sem outra origem no histórico). Mas a borda aceita qualquer coisa de 10 a 200
   caracteres (`publicRoutes.ts:67`), e o `agendar` busca sem conferir nada
   (`useAgendamento.ts:67-73`). O `segredoHold` (mesmo gerador) é `z.string().min(1)`, **sem
   teto** (`index.ts:401`).
3. **#83 — expediente sobreposto infla a resposta pública.** O contrato aceita faixas que se
   sobrepõem no mesmo dia (`DefinirDisponibilidadeInput`, `index.ts:128-131`; só a tela do painel
   recusa, em `lib/expediente.ts:79-85`). O motor gera uma grade **por faixa**
   (`gerarSlots.ts:79-94`), então faixas sobrepostas somam grades e duplicam horários. Com
   `duracaoMin = 1`, uma consulta pública de 62 dias devolve centenas de milhares de slots. Não é
   vazamento, é custo e anti-abuso.
4. **#81 — inteiros sem teto viram `500`.** `ServicoInput.valorCentavos`, `duracaoMin` e
   `bufferMin` são `z.number().int()` sem `.max()` (`index.ts:37-39`). Acima de 2³¹ estouram o
   `Int` do Prisma (`schema.prisma:162-164`) como `500`. O `bufferMin` do serviço ainda
   **contorna** o `MAX_BUFFER_MIN` da config (0019), porque o motor usa
   `servico.bufferMin ?? config.bufferPadraoMin` (`CalcularSlotsService.ts:167`). A varredura do
   contrato inteiro achou só esses três nas **entradas** do módulo. Os outros `int()` sem teto são
   de **saída**, ou já têm teto (config, lembretes).
5. **#85 — uma URL no nome do consumidor vai para o corpo do e-mail.** O nome entra na saudação
   (`RenderizarNotificacaoService.ts:92`), em texto e em HTML. O e-mail vai para o endereço que o
   **mesmo anônimo** escolheu, no mesmo `POST`. `"Clique em https://golpe.example"` passa no
   `nomeExibivel`, e vira phishing de baixo esforço com o nosso remetente.

## Resultado esperado (critérios de aceite)

1. **C1 — `DataISO` só aceita dia que existe no calendário.** `2026-02-29`, `2026-13-01`,
   `2026-09-31`, `2026-00-10` e `2026-09-99` recusam. `2028-02-29` passa. Rota pública de slots e
   rota privada de horários de reagendamento devolvem **400 `VALIDATION_ERROR`**, com teste HTTP
   que **reproduz o 500 antes do conserto** (a suíte nasce vermelha).
2. **C2 — o motor falha fechado com data inválida.** Defesa em profundidade: se `de`/`ate`
   chegarem ao `CalcularSlotsService` sem virar data válida (um chamador interno futuro que não
   passe pelo contrato), a largura `NaN` não escapa do teto. A resposta é um erro com código, nunca
   `500` nem consulta ao Prisma com `Invalid Date`.
3. **C3 — token e `segredoHold` no formato exato.** Novo `TokenOpaco` em `@aurea/contracts`
   (`/^[A-Za-z0-9_-]{32}$/`). As duas rotas de token (`GET` e `POST …/cancelar`) recusam o resto
   com `400` **antes** da consulta da reserva. `ConfirmarReservaInput.segredoHold` usa o
   mesmo schema. Um teste trava o gerador contra o schema: todo `gerarTokenOpaco()` casa com
   `TokenOpaco`.
4. **C4 — o `agendar` não busca token malformado.** A query da reserva só dispara com token
   válido, e a página mostra "Reserva não encontrada." (o mesmo texto do `404`), em vez de cair no
   "Algo deu errado" de hoje.
5. **C5 — expediente sem sobreposição, na escrita.** `DefinirDisponibilidadeInput` (os dois
   `PUT` de expediente) recusa duas faixas do mesmo dia que se sobrepõem. **Faixas encostadas**
   (`08:00–12:00` e `12:00–18:00`) continuam aceitas, que é a regra que o painel já aplica. O
   `ImpactoExpedienteInput` **não** ganha a regra, porque é uma leitura (a prévia do `409`) e o
   painel reenvia por ele o expediente geral **gravado** no "voltar ao geral"
   (`DisponibilidadePage.tsx:533-536`).
6. **C6 — o motor não muda.** Unir faixas sobrepostas no motor foi considerado e **descartado**
   (crítica A1): o guard do expediente e o `faixasCobrem` conferem cobertura por faixa única, e um
   motor que une ofereceria horários que o guard depois chamaria de "afetados". Não há dado a
   proteger: o dev não tem nenhuma faixa sobreposta (conferido com `/db-query` em 2026-09-24), e
   produção não existe. Com a escrita estrita, a sobreposição deixa de poder existir.
7. **C7 — tetos e piso no serviço.** `ServicoInput`: `duracaoMin` entre `MIN_DURACAO_MIN = 5` e
   `MAX_DURACAO_MIN = 720`; `bufferMin` até `MAX_BUFFER_MIN` (o da 0019); `valorCentavos` até
   `MAX_VALOR_CENTAVOS = 100_000_000` (R$ 1.000.000,00). Criar e editar serviço acima do teto
   devolve `400`, com teste HTTP, inclusive para valor acima de 2³¹.
8. **C8 — o painel conta os limites antes do servidor.** A tela de Serviços ganha `min`/`max`
   nativos em valor e duração e uma validação pura (`erroDoServico`, no molde do `erroDaConfig`
   da 0019) com teste. Como na 0019, no browser quem barra primeiro é o **balão nativo** (o form
   não tem `noValidate`); o toast leigo do `erroDoServico` é a segunda linha. O intervalo, que fica
   dentro do `<details>` fechado de "Opções avançadas", **não** ganha `max` nativo: um controle
   inválido escondido bloqueia o envio sem mensagem visível. Ali quem barra é o toast.
9. **C9 — nada escrito pelo anônimo vai para o corpo do e-mail.** A saudação é sempre "Olá!", em
   texto e em HTML, para todos os eventos. Teste: um nome com URL não aparece no e-mail
   renderizado. O nome continua gravado e visível no painel e no self-service.
10. **C10 — leitura tolerante, escrita estrita.** Os schemas de saída não ficam mais estritos com o
    dado gravado (a única mudança neles é o token de saída virar `TokenOpaco`, sem `parse` em
    runtime). Um serviço gravado
    fora dos limites continua sendo lido e exibido; só a próxima gravação é barrada (inclusive a
    edição de outro campo, porque o `PUT` manda o serviço inteiro, como na 0019). **Sem
    migration**: o dev não tem nenhum serviço fora dos limites (`/db-query`, 2026-09-24), e
    produção não existe.

## Escopo

- **Dentro:** `packages/contracts` (`DataISO`, `TokenOpaco`, constantes e tetos do serviço,
  sobreposição no expediente), `apps/api` (falha fechada no motor, token na borda, saudação,
  testes de contrato/serviço/HTTP), `apps/painel` (limites e validação da tela de
  Serviços) e `apps/agendar` (token antes da busca).
- **Fora:**
  - **#80** (antecedência mínima que engole a máxima): é dano ao próprio lojista, não superfície
    pública.
  - **#86** (nomes antigos com bidi): painel, outra rodada.
  - **Paginação da área administrativa sem teto** (`core/admin.ts:82`): mesma classe de estouro,
    achada na varredura do #81, mas é `core`, e só o super-admin chega lá. Vai para o roadmap.
  - **`agendar` pede a janela em UTC** (`useAgendamento.ts:9-15`): depois das 21h no Brasil, o
    primeiro dia pedido é o de amanhã. Não é segurança. Vai para o roadmap.
  - **Recusar URL no nome**: descartado pela decisão de produto. O vetor do anônimo fecha pela
    saída.
  - **Texto do lojista no e-mail** (achado A1 do `invariantes-guard`): o cadastro é self-service,
    então quem escreve o nome do estabelecimento (que vai no **assunto** e na abertura) e o nome
    dos serviços também pode ser um golpista, com e-mail confirmado. Ele reserva no próprio link
    com o e-mail da vítima. É um autor identificado e suspensível, não um anônimo, e o conserto
    (confirmar o destino, ou teto de envios por destino) é outra conversa. Vai para o roadmap.
  - **Custo do motor que só o lojista controla** (bloqueios sem filtro de data, `O(slots ×
    ocupados)`), **e-mail de confirmação para endereço de terceiros** sem teto por destino, e o
    **primeiro nome no texto do WhatsApp** (`mensagensWhatsApp.ts`, revisado pelo lojista antes de
    enviar): observações do guard, vão para o roadmap.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** não muda. Nenhuma consulta nova; a validação de token acontece
  **antes** da consulta da reserva (que já filtra `{ tenantId, token }`).
- **Entitlement:** não muda. As rotas públicas seguem com `withTenant → ensureEntitlement`
  (padrão) ou carve-out (token); as privadas, com `ensureAuthenticated → withTenant →
  ensureEntitlement`. O `publicRoutes.gate.spec.ts` continua travando a allowlist.
- **Superfície:** **é o objetivo desta spec.** Validação forte (data real, token no formato
  exato, inteiros com teto), anti-abuso (resposta de slots limitada por construção) e exposição
  mínima do nosso remetente (nada do anônimo no corpo do e-mail). A ordem dos middlewares não
  muda: a validação do token roda no handler, depois do rate-limit, do `withTenant` e do portão.

## Impacto por app

- **contracts:** `DataISO` com checagem de calendário, `TokenOpaco`, `MIN_DURACAO_MIN`,
  `MAX_DURACAO_MIN`, `MAX_VALOR_CENTAVOS`, `.max()` no `ServicoInput`, recusa de sobreposição no
  expediente, `segredoHold: TokenOpaco`.
- **api:** `publicRoutes.ts` (token), `CalcularSlotsService` (falha fechada),
  `RenderizarNotificacaoService` (saudação), testes.
- **painel:** `ServicosPage.tsx` + `lib/validarServico.ts` com teste.
- **agendar:** `useReservaPorToken` + `ReservaTokenPage` com token validado.

## Contratos de API envolvidos

- `GET /modules/agendamento/public/:tenantSlug/slots` e `GET …/reservas/:reservaId/itens/:itemId/horarios`
  (privada): data impossível → `400`.
- `GET …/public/:tenantSlug/reservas/token/:token` e `POST …/cancelar`: token malformado → `400`.
- `POST …/public/:tenantSlug/reservas/:reservaId/confirmar`: `segredoHold` malformado → `400`.
- `POST`/`PUT` de serviço: fora dos limites → `400`.
- `PUT` do expediente (geral e do profissional): faixas sobrepostas → `400`.

Formas de entrada e saída não mudam; só o que é aceito.

## Notificações (WhatsApp / e-mail)

Os e-mails ao consumidor (confirmação, lembrete, cancelamento, reagendamento) passam a abrir com
"Olá!". Nada mais muda no conteúdo.

## Riscos / questões em aberto

- **R1 — os números novos são escolha de produto com default sensato.** 5 min de piso cobre
  serviços rápidos reais. 720 min (12 h) cabe numa faixa (a maior faixa possível tem 1.439 min).
  R$ 1 milhão está muito acima de qualquer serviço. Cada um é uma constante.
- **R2 — o piso de 5 minutos limita, mas não zera, o tamanho da resposta.** Sem sobreposição, o
  máximo por dia é perto de `1440 / (duração + intervalo)` (cada faixa encostada recomeça a grade,
  então pode passar por um slot por faixa): cerca de 288 com 5 min. A janela aceita `larguraDias
  ≤ 62`, ou seja, **63 dias civis**: cerca de 18.144 slots por consulta. É o custo de uma agenda
  de 5 em 5 minutos aberta 24 h, que é legítima. O que a spec tira é o **multiplicador**
  (faixas sobrepostas e 1 minuto, que davam 90.720 por consulta só com a duração).
- **R3 — um serviço antigo com `duracaoMin < 5` seguiria gerando grade fina** até o lojista
  editá-lo (leitura tolerante, C10). Não existe nenhum: o dev foi conferido com `/db-query` em
  2026-09-24, e produção não existe.
- **R4 — token malformado responde `400`, não `404`.** O formato é público (qualquer link de
  e-mail o mostra), então distinguir malformado de inexistente não vaza nada. No `agendar`, os dois
  mostram o mesmo texto.
