# [0016] Contato com o consumidor: e-mail obrigatório + WhatsApp manual

- Status: concluída
- Tipo: melhoria
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [x] agendar  [x] contracts  [x] ui

> **Origem:** decisão do spike do #17 (`specs/system/spikes/0017-motor-whatsapp/decisao.md`,
> 2026-08-17). O motor automático de WhatsApp foi **adiado sem data**; esta spec entrega as duas
> consequências dessa decisão — itens **#25** e **#26** do `specs/system/roadmap.md`.

## Problema / motivação

São dois problemas com a mesma raiz: **o consumidor-final não é contatado de forma confiável.**

**(A) O único canal automático que existe é opcional.** `ConfirmarReservaInput` exige `telefone` e
deixa `email` **opcional** (`packages/contracts/src/modules/agendamento/index.ts:342-347`), mas o
canal registrado é o de e-mail (`apps/api/src/container.ts:43-45`) e o render devolve
`destino: reserva.consumidorEmail` (`RenderizarNotificacaoService.ts`, último `return`). Resultado:
**toda reserva confirmada sem e-mail não recebe confirmação nem lembrete** — o worker devolve
`"sem_destino"` e descarta silenciosamente (`ProcessarNotificacaoService.ts:53`). O lojista
configurou lembretes (0006/0014) e eles simplesmente não saem, sem erro visível em lugar nenhum.

**(B) O lojista não tem atalho para falar com o cliente.** O telefone está lá, em E.164
(`prisma/schema.prisma:242`), exibido no painel (`ReservaDetalheSheet.tsx:67`) — mas para mandar
uma mensagem o lojista tem de selecionar, copiar, sair do painel, abrir o WhatsApp, colar e
digitar. O spike do #17 concluiu que o envio **automático** custa dinheiro e trava em verificação
de negócio/template/opt-in; o envio **manual, do WhatsApp do próprio lojista**, custa **R$ 0**,
não passa por API nenhuma e pode ser entregue agora.

## Resultado esperado (critérios de aceite)

**(A) E-mail obrigatório**

1. Confirmar reserva **sem e-mail** é rejeitado com **400** e mensagem em PT-BR pelo schema zod.
2. O formulário do `agendar` marca o campo como obrigatório (o "(opcional)" some), valida antes de
   submeter e explica **para quê** o e-mail é pedido.
3. Toda reserva confirmada **a partir desta mudança** tem `consumidorEmail` preenchido → recebe
   confirmação e lembretes.
4. Reservas **históricas** com `consumidorEmail = null` continuam legíveis no painel e no
   self-service, sem erro de parse em nenhuma tela.
5. A coluna `Reserva.consumidorEmail` **continua nullable** e **nenhuma migration de dados** é
   executada.

**(B) Botão de WhatsApp**

6. No detalhe da reserva no painel, ao lado do telefone do consumidor, há um botão de WhatsApp.
7. O botão abre um editor com **mensagens pré-preenchidas** escolhíveis (lembrete / remarcar /
   confirmar presença), já com os dados da reserva, e o texto é **editável** antes de enviar.
8. Enviar abre `https://wa.me/<somente-dígitos>?text=<texto-codificado>` em **nova aba**.
9. O `+` do E.164 e qualquer separador são removidos do número; o texto vai com
   `encodeURIComponent`; o editor impede passar do limite de caracteres.
10. Nada é enviado pela infra do Aurea: **nenhuma** requisição à nossa API, à Meta ou a terceiros.

## Escopo

- **Dentro:**
  - `email` obrigatório em `ConfirmarReservaInput` + form do `agendar` + testes.
  - Componente de WhatsApp em `@aurea/ui` (botão + editor + montagem do link) e seu uso no
    `ReservaDetalheSheet` do painel.
  - Mensagens pré-preenchidas em PT-BR a partir de `ReservaPainel` + nome do tenant.
- **Fora:**
  - ❌ Qualquer integração com API do WhatsApp (Cloud API, BSP, biblioteca não-oficial) — spike #17.
  - ❌ Opt-in, template aprovado, WABA, verificação de negócio — não se aplicam a `wa.me` manual.
  - ❌ Reforma de `ConteudoNotificacao`/`NotificacaoJob`/`jobIdLembrete` (§3 do spike) — segue
    existindo **um** canal automático, então não há segundo caso que justifique a abstração.
  - ❌ Promover e-mail para `core` (§7 do spike).
  - ❌ Tornar `consumidorEmail` `NOT NULL` — ver riscos.
  - ❌ Histórico/registro das mensagens enviadas pelo botão (o envio acontece fora do Aurea; não
    temos como saber se foi enviada).
  - ❌ Botão de WhatsApp em outras telas — hoje o telefone só aparece em um site (ver Impacto).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** nada muda na forma de resolver o tenant. **(A)** roda na rota pública
  `POST public/:tenantSlug/reservas/:reservaId/confirmar`, onde o tenant já vem do **slug**
  (`req.tenant!.id`, `publicRoutes.ts:106-115`) e o serviço busca por `{ id, tenantId, status }`
  (`ConfirmarReservaService.ts:47-50`). **(B)** é **100% cliente**: consome `ReservaPainel`, que já
  chega filtrada por `req.user.tenantId` e **nunca carrega `tenantId`**
  (`contracts/.../index.ts:630-650`). **Nenhuma consulta nova é introduzida em nenhum dos dois.**
- **Entitlement:** nenhum recurso novo de módulo. **(A)** reusa a rota pública existente, que já
  passa por `withTenant → ensureEntitlement("agendamento")`. **(B)** não tem endpoint — vive dentro
  de uma tela do painel que já está atrás de `ensureAuthenticated → withTenant → ensureEntitlement`.
  Não há superfície nova para gatear.
- **Superfície:** **ambas**, com sinais opostos.
  - **Pública (`agendar`), item (A):** a mudança **restringe** a entrada (um campo passa de
    opcional a obrigatório) — reduz a superfície, não aumenta. O rate-limit apertado de criação
    (`rateLimitPublicoCriacao`) e o honeypot do hold continuam intactos. ⚠️ **Efeito colateral a
    monitorar:** exigir mais um dado numa superfície anônima **custa conversão** (ver riscos).
  - **Privada (`painel`), item (B):** superfície autenticada. O risco não é de tenant, é de
    **construção de URL**: o número e o texto vão para dentro de uma URL externa. Endurecimento:
    número **normalizado para só dígitos** (nada que não seja `[0-9]` entra), texto via
    `encodeURIComponent`, limite de tamanho, e `rel="noopener noreferrer"` no `target="_blank"`.
  - **Exposição mínima:** o botão **não revela nada novo** — o telefone já está na tela
    (`ReservaDetalheSheet.tsx:67`) e o texto pré-preenchido só usa dados que o lojista já vê.

## Impacto por app

- **api:** superfície zero de código novo. `ConfirmarReservaService` já recebe `email?: string` e
  grava `consumidorEmail: email ?? null` (`ConfirmarReservaService.ts:76`) — passa a receber sempre
  preenchido, sem alteração. O que muda é **o schema que valida a entrada** e os **testes**.
  A guarda `"sem_destino"` (`ProcessarNotificacaoService.ts:53`) **permanece** como proteção das
  reservas históricas.
- **painel:** `ReservaDetalheSheet` passa a renderizar o telefone + botão de WhatsApp no **corpo**
  do sheet (ver decisão de design no plano) e monta as mensagens pré-preenchidas a partir da
  `ReservaPainel` + `tenant.nome` do `AuthContext`.
- **agendar:** campo de e-mail deixa de ser opcional em `AgendarPage.tsx:407-415`; o submit para de
  mandar `email || undefined` (`AgendarPage.tsx:146`).
- **contracts (@aurea/contracts):** `ConfirmarReservaInput.email` sai de `.optional()`.
  `ReservaPublica.consumidor.email` e `ReservaPainel.consumidor.email` **seguem `.nullable()`**
  (linhas 380 e 641) — são a **leitura** do histórico, não a escrita.
- **ui (@aurea/ui):** componente novo de WhatsApp + a função pura de montagem do link (testável).

## Contratos de API envolvidos

| Contrato | Mudança |
|---|---|
| `ConfirmarReservaInput` (`index.ts:342-347`) | `email: z.string().email().max(160)` — **remove `.optional()`** |
| `ReservaPublica.consumidor.email` (`index.ts:380`) | **sem mudança** — segue `nullable` (histórico) |
| `ReservaPainel.consumidor.email` (`index.ts:641`) | **sem mudança** — segue `nullable` (histórico) |
| `Reserva.consumidorEmail` (`schema.prisma:243`) | **sem mudança** — segue `String?`, **sem migration** |

Endpoint afetado: `POST /modules/agendamento/public/:tenantSlug/reservas/:reservaId/confirmar`
(`publicRoutes.ts:101-116`) — **mesma rota, mesma forma**, só validação mais estrita.

## Notificações (WhatsApp / e-mail)

- **E-mail:** o motor da 0006/0014/0015 **não muda em nada**. O ganho é de cobertura: o destino
  deixa de ser opcional, então confirmação e lembretes passam a sair para 100% das reservas novas.
- **WhatsApp:** **não é um canal de notificação.** Não passa pela `FilaNotificacoes`, não implementa
  `CanalNotificacao`, não passa pelo throttle anti-abuso e não é enfileirado. É uma **ferramenta de
  atalho** do lojista — um link externo. Nomear isso com clareza é parte da entrega: o código do
  componente **não** deve morar em `services/notificacoes/` nem carregar "canal" no nome.

## Riscos / questões em aberto

| # | Risco | Mitigação |
|---|---|---|
| 1 | 🔴 **`NOT NULL` na coluna quebraria o deploy.** `Reserva.consumidorEmail` já tem linhas `null` e **não há e-mail para backfillar**. | **Decidido:** exigir só na entrada; coluna segue `String?`; **nenhuma migration**. Critério de aceite 5. |
| 2 | 🟠 **Perda de conversão no `agendar`.** Superfície pública anônima; um obrigatório a mais aumenta abandono. | Assumido conscientemente (o alternativo é continuar com reserva silenciosa). Microcopy explicando o porquê. **Medir o abandono depois de subir** — fica como follow-up, não bloqueia. |
| 3 | 🟠 **Telas que leem reservas históricas** podem assumir e-mail presente. | Os contratos de leitura seguem `.nullable()` **de propósito** (critério 4). Verificar que nenhum consumidor de `ReservaPainel`/`ReservaPublica` passou a assumir não-nulo. |
| 4 | 🟠 **`wa.me` com `+` não funciona.** Guardamos `+5521...`, a URL quer `5521...`. | Normalização para só dígitos na função pura, **com teste unitário** (`@aurea/ui` já roda Vitest — `cor.spec.ts`). |
| 5 | 🟡 **URL longa demais quebra na prática** (~2.000 caracteres). | Limite de caracteres no editor + contador visível. |
| 6 | 🟡 **`@aurea/ui` está sendo alterado por outra sessão** (#22/#23, `cor.ts`/`preset.js`/`package.json` não commitados). | O componente novo é **arquivo novo** e **não depende de `@aurea/contracts`** — evita a aresta `ui → contracts` que o #23 está introduzindo e ainda não está commitada. Ver "Verificação de premissas" no plano. |
| 7 | 🟡 **Sem histórico do que foi enviado.** O envio acontece fora do Aurea. | Fora de escopo, declarado. Se virar necessidade, é spec própria. |
| 8 | 🟠 **(A) é o caminho garantido de e-mail para um endereço escolhido pelo atacante.** Antes o e-mail era opcional; agora **toda** confirmação dispara envio para o endereço digitado — um abusador pode usar a superfície anônima para mandar e-mail à vítima. | **Vetor já existia** (o campo era opcional, mas aceito) e as defesas seguem valendo: `rateLimitPublicoCriacao` 10/min por IP no hold **e** no confirmar; teto de **5 envios/hora por destino** across tenants (`NOTIF_DESTINO_LIMITE`, `env.ts:56-58`); hold exige slot livre real + honeypot. **A mudança não afrouxa nada — mas o teste tem de provar que o throttle continua mordendo** (tarefa A13). |
| 9 | 🟠 **(B) é a primeira funcionalidade do painel sem round-trip ao servidor** → é a única que **não** pode ser revogada por entitlement em tempo real. Com a página já carregada e cache do react-query quente, um tenant com assinatura suspensa continua usando o botão. | **Limitação aceita, não negada.** O dado é do próprio tenant e já está no browser dele; não consome recurso nosso, não custa dinheiro e não cruza tenant. Qualquer ação **com** servidor (cancelar, reagendar) devolve 402 normalmente. Registrado para não ser "descoberto" como falha depois. |
| 10 | 🟠 **(B) interpola texto controlado pelo consumidor** (`consumidor.nome` vem do form público anônimo, até 120 caracteres) dentro de uma URL. | `encodeURIComponent` codifica `&`, `#`, `?`, `=`, `/` e espaço → **não há quebra de query string**, e o esquema é fixo em `https://wa.me/` (nenhum `javascript:` alcançável). Sustenta — mas o teste tem de incluir **entrada hostil** explicitamente (tarefa B2). |

**Questões em aberto (não bloqueiam):**

1. As três mensagens pré-preenchidas propostas ("lembrete", "posso remarcar?", "confirma
   presença?") são as certas, ou o lojista prefere outras? Nascem como constantes em PT-BR;
   **torná-las configuráveis por tenant é escopo futuro**, não desta spec.
2. Vale um botão de WhatsApp também no `agendar` (consumidor → estabelecimento)? Direção oposta,
   telefone diferente (o do tenant, que hoje não é exposto na superfície pública) — **spec própria**.
