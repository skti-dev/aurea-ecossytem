# [0016] Alterar o nome do estabelecimento

- Status: concluída
- Tipo: feature
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

> Pedido do Augusto (2026-09-24). Decisões dele, tomadas antes da spec: **só o dono altera** e
> **com histórico**.

## Problema / motivação

O nome do estabelecimento (`Tenant.nome`) é gravado **uma vez**, na confirmação do cadastro
(`ConfirmarCadastroService.ts:83`), e **nenhuma rota o altera depois**. Quem errou a digitação,
trocou de marca ou quer o nome comercial em vez do da razão social depende de atendimento, e a
correção teria de ser feita direto no banco.

O nome não é detalhe: ele aparece para o **público anônimo** na tela do `agendar`
(`AgendarPage.tsx:205,211`), no **assunto e no corpo** dos e-mails
(`RenderizarNotificacaoService.ts:74,91`) e nas mensagens de **WhatsApp** do painel
(`mensagensWhatsApp.ts:52-53`).

### Defeito vizinho que esta spec resolve de passagem

O painel não tem de onde ler o nome depois de um F5. O `tenant` do `AuthContext` é `useState`,
preenchido só no login e na confirmação de cadastro (`AuthContext.tsx:59-63`). O `GET /auth/me`
não o devolve (`core/auth/routes.ts:98-106`). Resultado: **depois de um F5, as mensagens de
WhatsApp saem sem o nome do estabelecimento** (`ReservaDetalheSheet.tsx:28,36-37` →
`mensagensWhatsApp.ts:52-53`), sem erro nenhum. A leitura nova desta spec passa a ser a fonte do
nome no painel.

## Resultado esperado (critérios de aceite)

1. **C1:** o dono vê o nome atual e o link público (`slug`, só leitura) na tela de Personalização e
   consegue alterar o nome. Depois de confirmar, o nome novo aparece no painel sem sair e entrar,
   e a prévia passa a usar o nome real.
2. **C2:** **só o `owner` altera.** `admin` e `operador` recebem `403 PAPEL_INSUFICIENTE` da api, e no
   painel veem o campo desabilitado com a explicação "Só o dono da conta pode alterar o nome." O
   papel vem da **linha do banco** (`ensureAuthenticated.ts:112-116`), não do token.
3. **C3:** **todo mundo do tenant lê** o nome (`GET`), qualquer papel. É isso que conserta as
   mensagens de WhatsApp depois de um F5.
4. **C4:** validação forte e **única**, no contrato (`NomeEstabelecimento`): `trim`, de 2 a 120
   caracteres, e recusa de caracteres de controle (`\p{Cc}`, o que inclui `\r`, `\n` e `\t`) e de
   controles bidirecionais (`U+202A–U+202E`, `U+2066–U+2069`), que servem para disfarçar texto. O
   **cadastro passa a usar o mesmo schema**: as "mesmas regras do cadastro" viram, literalmente, o
   mesmo código.
5. **C5:** **o `slug` não muda.** Ele é o link que o lojista já divulgou, e mudar o nome não quebra
   link nenhum.
6. **C6:** **histórico append-only.** Cada alteração efetiva grava, na **mesma transação** do
   update, uma linha com `tenantId`, `nomeAnterior`, `nomeNovo`, `alteradoPor` (o `userId`) e
   `criadoEm`. Se o nome novo for igual ao atual depois do `trim`, não há update nem histórico, e a
   resposta é a mesma.
7. **C7:** **Stripe best-effort.** Se o tenant tem `stripeCustomerId` e a cobrança está
   configurada, o `name` do customer é atualizado **depois** do commit. Uma falha do Stripe **não**
   desfaz a alteração nem vira erro para o lojista: vira log. O nome nas faturas é cosmético e o
   dono do estado é o nosso banco.
8. **C8:** rate-limit na escrita, por tenant: um nome que muda 50 vezes num dia é abuso, não uso.
9. **C9:** o `agendar`, os e-mails e o WhatsApp passam a mostrar o nome novo **sem código novo**.
   Eles já leem `Tenant.nome` do banco a cada chamada (`ObterPersonalizacaoPublicaService.ts:24-31`,
   `RenderizarNotificacaoService.ts:70-74`). O `agendar` tem `staleTime` de 5 minutos, então uma
   aba já aberta pode levar até 5 minutos para mostrar o nome novo.

## Escopo
- **Dentro:** contrato `NomeEstabelecimento` (aplicado também ao cadastro); `GET /estabelecimento`
  e `PUT /estabelecimento/nome`; o middleware `ensurePapel`; a tabela
  `HistoricoNomeEstabelecimento` com migration; a sincronização best-effort com o Stripe; o card
  no painel e a troca da fonte do nome no WhatsApp.
- **Fora:**
  - **Mostrar o histórico** ao lojista ou na área administrativa. Expor na admin seria uma
    **sexta leitura cross-tenant**, e a lista é fechada (0008). O histórico fica gravado para
    consulta pela operação. Vira item no roadmap.
  - **Alterar o `slug`.** Tem desenho próprio (redirecionamento dos links antigos).
  - **Gestão de papéis** (promover ou rebaixar usuário). Hoje todo tenant tem um único usuário, o
    `owner`.
  - **Reescrever `Tenant.nome` antigos** que tenham caracteres agora proibidos. A regra vale para
    escrita nova, e ninguém é trancado para fora.

## Decisões

- **D1: o card mora na Personalização,** e não numa tela nova de "Conta". É onde o lojista já
  edita o que o cliente vê (logo, cor, rótulos), e a prévia ganha o nome real. O custo é que a
  Personalização fica atrás do paywall, então um lojista com assinatura vencida não renomeia. A
  página pública dele está indisponível de qualquer forma, e a **rota** é de core, sem
  `ensureEntitlement` (como `/assinatura`), pronta para uma tela de conta no futuro.
- **D2: `ensurePapel` genérico, e não `ensureOwner`.** É a primeira checagem de papel do lado do
  lojista. Um middleware parametrizado (`ensurePapel("owner")`) evita um segundo middleware na
  próxima vez. Ele lê `req.user.role`, que vem do banco. O código é `403 PAPEL_INSUFICIENTE`,
  novo.
- **D3: histórico em tabela própria, e não na `AuditoriaAdmin`.** A `AuditoriaAdmin` é a trilha do
  **super-admin**: `adminId`, `adminEmail`, e `tenantId` como alvo. Aqui o autor é um `User` do
  próprio tenant, e o `tenantId` é **escopo** (invariante 1). Misturar os dois confundiria "quem
  pode ler o quê".
- **D4: `trim` no schema, e não só no service.** Hoje o cadastro faz `trim` no service
  (`IniciarCadastroService.ts:107`). Com o `.trim()` no zod, a regra de 2 a 120 mede o texto que de
  fato é gravado, e as duas portas não divergem.
- **D5: por que recusar também os controles bidirecionais.** O nome é exibido ao público como
  identidade do estabelecimento. `U+202E` (RIGHT-TO-LEFT OVERRIDE) faz um texto ser **lido** de
  outro jeito do que está **gravado**, o que é o truque clássico de disfarce. Emojis e acentos
  continuam aceitos (`\p{Cf}` inteiro **não** é recusado, porque o ZWJ `U+200D` compõe emojis).

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** as duas rotas resolvem o tenant por `withTenant` a partir de
  `req.user`, nunca de header, param ou body. O update e o insert do histórico usam
  `req.tenant.id`. O body **não tem** campo de tenant (schema `.strict()`). A tabela nova tem
  `tenantId` e índice.
- **Entitlement:** não se aplica. É dado de **conta** (core), não recurso de módulo, com o mesmo
  enquadramento de `/assinatura` (`core/subscriptions/routes.ts:19-31`). Tenant suspenso já é
  barrado pelo `withTenant` (404).
- **Superfície:** as duas rotas são **privadas**. Mas o dado escrito aqui é **exibido na
  superfície pública** (o `agendar`) e em e-mails, e por isso a validação é endurecida (C4). A
  escrita tem rate-limit (C8). O HTML dos e-mails já é escapado
  (`RenderizarNotificacaoService.ts:205-209`), e o assunto passa pelo nodemailer, que codifica os
  headers. Com o C4, `\r\n` nem chega lá.

## Impacto por app
- contracts: `NomeEstabelecimento`, `AlterarNomeEstabelecimentoInput`, `Estabelecimento`;
  `OnboardingInput.nomeEstabelecimento` passa a usar `NomeEstabelecimento`.
- api: `core/tenants/` (rotas, dois services, testes); `shared/http/middlewares/ensurePapel.ts`;
  model e migration `HistoricoNomeEstabelecimento`; `rateLimitNome`.
- painel: `lib/api/estabelecimento.ts`, `hooks/useEstabelecimento.ts`, card em
  `PersonalizacaoPage.tsx`, e `ReservaDetalheSheet.tsx` lendo o nome da query nova.
- agendar: nenhum.

## Contratos de API envolvidos
- `GET /estabelecimento` → `200 Estabelecimento { nome, slug }`. Privada, qualquer papel.
- `PUT /estabelecimento/nome` com body `{ nome }` → `200 Estabelecimento`. Privada, só `owner`.
  Erros: `400 VALIDATION_ERROR`, `401`, `403 PAPEL_INSUFICIENTE`, `404 TENANT_NOT_FOUND`,
  `429 RATE_LIMITED`.

## Notificações (WhatsApp / e-mail)
Nenhuma nova. As existentes passam a usar o nome novo sozinhas (C9). Avisar o dono por e-mail
quando o nome muda não foi pedido. Com um usuário por tenant, o autor é o próprio dono.

## Riscos / questões em aberto
- **R1: nome imitando outro estabelecimento ou marca.** O cadastro já permite isso desde sempre.
  O histórico dá rastro, e a área administrativa identifica o tenant por `slug`/id, que não mudam.
- **R2: `staleTime` de 5 minutos no `agendar`** (C9). Aceito.
- **R3: tenant vencido não renomeia pela tela** (D1). A rota aceita. Se incomodar, a tela de
  conta resolve.
