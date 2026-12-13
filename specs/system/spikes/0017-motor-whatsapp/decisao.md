# Spike #17 — Motor de WhatsApp "grátis" (documento de decisão)

> **Status:** ✅ **DECIDIDO em 2026-08-17** — ver §-1. O restante do documento é a pesquisa que
> embasou a decisão; fica como registro para quando o assunto voltar.
> **Item do backlog:** `specs/system/roadmap.md` #17 (grupo E).

---

## -1. DECISÃO (Augusto, 2026-08-17)

**Nenhuma integração com a API do WhatsApp — nem Cloud API, nem BSP, nem biblioteca não-oficial.**
O motor automático de WhatsApp fica **adiado sem data**. Em vez disso, duas mudanças baratas:

| # | Decisão | Efeito |
|---|---|---|
| **A** | **E-mail passa a ser OBRIGATÓRIO** na confirmação da reserva | O único canal automático que existe passa a ter destino em **100%** das reservas. Fecha o buraco do §1 (hoje reserva sem e-mail não recebe nada). |
| **B** | **Botão de WhatsApp ao lado de cada telefone** no painel: abre um editor de texto simples e dispara `https://wa.me/<numero>?text=<texto>` | Contato pelo WhatsApp **manual, iniciado pelo lojista, do número dele**. Custo **R$ 0**, risco de ToS **zero**, sem template, sem WABA, sem verificação de negócio, sem opt-in da Meta. |

### Por que isto encerra o spike de forma limpa

- **Não é um canal de notificação** — é uma **ferramenta de atalho** para o lojista falar com o
  cliente. Não passa pelo motor de notificações, pela fila, pelo throttle nem pelo `CanalNotificacao`.
- ⇒ **Toda a reforma de contrato do §3 fica adiada** (`ConteudoNotificacao`, `canal` no
  `NotificacaoJob`, `jobId` por canal, registro múltiplo no container). Continua existindo **um**
  canal automático. Coerente com o princípio da 0015: não abstrair sem segundo caso.
- ⇒ **A promoção de e-mail para `core` segue fora da mesa** (§7 continua valendo, e agora por um
  motivo a mais: não há segundo canal nenhum).
- ⇒ **O opt-in do §5 deixa de ser pré-requisito.** Mensagem pessoa-a-pessoa disparada do WhatsApp
  do próprio lojista não é mensagem iniciada por negócio via API — a política de opt-in da Meta
  não se aplica. O rótulo "Telefone (WhatsApp)" do `agendar` passa a ser honesto.
- **Custo mensal para 500 reservas/mês: R$ 0** (contra R$ 38,50 da melhor opção via API).

### Consequências de implementação (verificadas no código)

**Decisão A — e-mail obrigatório**

1. **Ponto de entrada único:** o painel **não cria reserva** (não existe caminho de escrita de
   consumidor nele). Só o `agendar` público confirma reserva → a mudança mexe em um lugar:
   `ConfirmarReservaInput.email` sai de `.optional()`
   (`packages/contracts/src/modules/agendamento/index.ts:345`), o form deixa de mandar
   `email || undefined` (`apps/agendar/src/pages/AgendarPage.tsx:146`) e o campo já existente
   (`AgendarPage.tsx:411`) ganha obrigatoriedade + validação.
2. ⚠️ **NÃO tornar a coluna `NOT NULL`.** `Reserva.consumidorEmail` é `String?`
   (`prisma/schema.prisma:243`) e **já existem linhas com `null`** — não há e-mail para backfillar.
   O certo é **exigir na entrada e manter a coluna nullable**. `ReservaPainel.consumidor.email`
   segue `.nullable()` (`contracts/.../index.ts:641`).
3. **Manter a guarda `"sem_destino"`** do `ProcessarNotificacaoService.ts:53` — ela deixa de ser o
   caminho comum e vira proteção para as reservas históricas.
4. ⚠️ **Trade-off assumido:** exigir e-mail numa superfície pública anônima **adiciona fricção e
   vai custar alguma conversão**. É a troca consciente por notificação confiável. Vale medir a
   taxa de abandono do formulário depois de subir.

**Decisão B — botão `wa.me`**

5. ⚠️ **`wa.me` não aceita o `+`.** Guardamos E.164 (`+5521999990000`,
   `contracts/.../index.ts:329-335`); a URL quer **só dígitos** (`5521999990000`). Precisa de
   normalização — é a pegadinha nº 1 desse recurso.
6. **Texto tem de ir com `encodeURIComponent`** e o editor precisa de **limite de caracteres**
   (URL longa demais quebra na prática acima de ~2.000 caracteres).
7. **Abrir com `target="_blank"` + `rel="noopener noreferrer"`** — é navegação para site externo.
8. **Hoje o telefone aparece em UM lugar só** no painel:
   `apps/painel/src/components/ReservaDetalheSheet.tsx:67`. "Ao lado de cada telefone" = 1 site
   agora; vale nascer como componente em `@aurea/ui` para os próximos (lista de clientes, etc.).
9. 💡 **Onde está o valor real:** mensagens **pré-preenchidas** a partir da reserva ("lembrete",
   "posso remarcar?", "confirma presença?") — os dados já existem montados em
   `RenderizarNotificacaoService`. Um editor em branco é bem menos útil que três botões prontos
   com texto editável.
10. **Sem entitlement novo e sem impacto na invariante 3:** o botão vive na superfície **privada**
    (painel autenticado), não envia nada pela nossa infra e não expõe dado novo — o telefone já
    está na tela.

### O que fazer com este documento

A pesquisa dos §2-§8 continua válida e **não precisa ser refeita** se o WhatsApp automático voltar
à pauta. Quando voltar, os gatilhos para reabrir são: **#16 (billing) entregue** — sem repasse não
há como pagar mensagem — **e** evidência de que o lojista quer pagar por isso.

---

## 0. Resumo executivo (leia isto se ler só uma coisa)

1. **"Grátis" não existe para o nosso caso.** Lembrete e confirmação são mensagens
   **iniciadas pelo negócio** → exigem **template aprovado** e **são cobradas por mensagem**.
   O grátis do WhatsApp só vale dentro de uma janela de 24 h **aberta pelo consumidor** — e essa
   isenção tem mudança de preço anunciada pela Meta para **out/2026**.
2. **A tese "plugar canal é a parte fácil" NÃO se sustenta.** O *encaixe de DI* existe e funciona;
   o **contrato de payload não serve**. `ConteudoNotificacao` entrega `{assunto, texto, html}`
   já renderizado — o WhatsApp precisa de `{nome do template, idioma, parâmetros ordenados}`,
   que não dá para extrair de uma string pronta. Sete pontos concretos de atrito no §3.
3. **Não promover e-mail para `core` no #17.** As envs **já são globais**
   (`apps/api/src/env.ts` é único para a API inteira, não por módulo), e o canal de WhatsApp
   **não cria um segundo consumidor do transporte de e-mail** — continua um só. O gatilho correto
   é "**2º módulo que notifica**", não "2º canal". Recomendo corrigir a redação do gatilho na 0015
   e no roadmap (§7).
4. **Custo real para ~500 reservas/mês: R$ 35–40/mês** em template *utility* pela Cloud API direta
   (config padrão = confirmação + 1 lembrete). O risco financeiro não é o preço — é a **Meta
   reclassificar o template para *marketing*** (**9×** mais caro: ~R$ 350/mês).
5. **Recomendação:** **Cloud API direta da Meta (sem BSP), número único da SeabraTech, faseado —
   e depois do #16 (billing).** Detalhe e justificativa no §8.

---

## 1. O que foi confirmado no código (premissas do pedido)

Tudo abaixo foi lido, não presumido.

| Premissa | Veredito | Evidência |
|---|---|---|
| Interface `CanalNotificacao` atrás do token DI `"CanalNotificacao"` | ✅ confirmado | `apps/api/src/modules/agendamento/services/notificacoes/CanalNotificacao.ts:21-24`; `container.ts:43-45` |
| Duas impls (`EmailCanal`, `LogCanal`) registradas | ✅ confirmado | `container.ts:43-45` — escolha por `env.EMAIL_TRANSPORTE` |
| `ConteudoNotificacao` = `{assunto, texto, html}` | ✅ confirmado | `CanalNotificacao.ts:7-11` |
| Não existe motor de e-mail em `core` | ✅ confirmado | `apps/api/src/core/` só tem `auth/`, `onboarding/`, `subscriptions/` |
| A reserva guarda `consumidorTelefone` | ✅ confirmado | `prisma/schema.prisma:242` — E.164, comentado como "canal primário" |
| Throttle anti-abuso por destino/tenant em Redis | ✅ confirmado | `ProcessarNotificacaoService.ts:56-72` via `HoldStore.incrementarPorIp` |

**Três achados que o pedido não antecipava:**

- **O telefone é OBRIGATÓRIO e o e-mail é OPCIONAL** — e o único canal que existe usa o e-mail.
  `ConfirmarReservaInput` (`packages/contracts/src/modules/agendamento/index.ts:342-347`) exige
  `telefone: TelefoneE164` e deixa `email` opcional; `RenderizarNotificacaoService` devolve
  `destino: reserva.consumidorEmail`. Logo, **toda reserva sem e-mail hoje não recebe nada**
  (o worker retorna `"sem_destino"` e descarta — `ProcessarNotificacaoService.ts:53`).
  O WhatsApp não é só "mais um canal": é o único que cobre **100%** das reservas.
  *Vale medir quantas reservas confirmadas têm `consumidorEmail = null` antes de decidir prioridade
  (`/db-query`, leitura).*
- **A UI já promete WhatsApp.** `apps/agendar/src/pages/AgendarPage.tsx:404` rotula o campo como
  **"Telefone (WhatsApp)"**, e não há nenhum texto de consentimento nem checkbox junto.
- **Não existe campo de opt-in em lugar nenhum.** Nenhuma coluna de consentimento no modelo
  `Reserva`. O WhatsApp **exige** opt-in prévio para mensagem iniciada pelo negócio (§5).

---

## 2. "Grátis" existe? — a resposta curta é não

O modelo mudou: desde **1º de julho de 2025** a Meta cobra **por mensagem entregue** (antes era por
conversa de 24 h). Cada template é cobrado por **categoria** e pelo **DDI do destinatário**.

| Categoria | Nosso caso? | Preço no Brasil (BRL) |
|---|---|---|
| **Utility** (atualização de transação/pedido em andamento) | ✅ **é aqui que caem confirmação, lembrete, cancelamento e reagendamento** | **~R$ 0,035/msg** |
| **Marketing** (promoção, reengajamento, convite) | ❌ (mas é o **risco**: reclassificação) | **~R$ 0,32/msg** (~**9×**) |
| **Authentication** (OTP) | ❌ | ~R$ 0,15–0,19/msg |
| **Service** (resposta dentro da janela aberta pelo cliente) | parcialmente (§2.1) | **grátis hoje** |

A Meta abriu **faturamento em BRL** para o Brasil a partir de **1º/jul/2026** (contas novas já
nascem em reais; migração das antigas até 30/jun/2027) — ou seja, os valores acima **não têm risco
cambial** na parte da Meta. Só o markup de BSP é em USD/EUR.

### 2.1 As três brechas de "grátis" — e por que quase nenhuma nos serve

1. **Janela de atendimento de 24 h** — se o consumidor manda mensagem primeiro, templates *utility*
   entregues dentro das 24 h seguintes são **grátis**. Nosso lembrete de 24 h antes cai
   tipicamente **dias** depois da reserva → janela fechada → **pago**.
   *Exceção aproveitável:* a **confirmação** é imediata. Se o fluxo do `agendar` terminasse com um
   "falar no WhatsApp" (link `wa.me`) que o consumidor clica, a janela abriria e a confirmação
   sairia de graça. **Mas isso depende de ação do consumidor** (não dá para garantir) e a Meta
   **anunciou mudanças de preço para service/utility em 1º/ago/2026 e 1º/out/2026**, com relatos
   de que a resposta grátis dentro da janela de 24 h passa a ser cobrada em out/2026.
   **Conclusão: não construir economia em cima dessa brecha.** (Confirmar na doc oficial antes de
   qualquer decisão que dependa disso — a data está a semanas de distância.)
2. **Free entry point (72 h)** — aberto por anúncio *Click-to-WhatsApp*. Não temos anúncios. ❌
3. **Bibliotecas não-oficiais** — "grátis" no preço, caríssimo no risco (§4.3). ❌

### 2.2 Custo para ~500 reservas/mês

Premissas: config **padrão** = `lembretesMinutosAntes: [1440]` (1 lembrete, 24 h antes —
`contracts/.../index.ts:184`); + ~10% de cancelamento/reagendamento; **tudo classificado como
*utility***; câmbio assumido **US$ 1 = R$ 5,40** / **€ 1 = R$ 6,20** (⚠️ conferir na data).

| Cenário de volume | Templates/mês | Cloud API direta | Twilio (+US$ 0,005/msg) | 360dialog (€49/mês/número) |
|---|---|---|---|---|
| **Padrão** (confirmação + 1 lembrete + 10% eventos) | ~1.100 | **R$ 38,50** | R$ 68,20 | R$ 304 + R$ 38,50 = **R$ 342** |
| **Teto do #13** (confirmação + 3 lembretes + 10%) | ~2.100 | **R$ 73,50** | R$ 130,20 | R$ 304 + R$ 73,50 = **R$ 378** |
| ⚠️ **Se a Meta reclassificar para *marketing*** (padrão) | ~1.100 | **R$ 354** | R$ 384 | R$ 658 |

**Leitura:** no nosso volume, o **markup do BSP dobra a conta** e a **licença fixa do 360dialog
multiplica por 9**. O 360dialog só empata com o Twilio acima de ~10.000 msgs/mês — estamos uma
ordem de grandeza abaixo. **Nesse volume, BSP não se paga.**

⚠️ **O maior risco de custo não é o preço unitário, é a categorização.** Uma reclassificação de
*utility* → *marketing* multiplica a conta por ~9 e não depende de nós (é decisão da Meta sobre o
conteúdo do template). Mitigação: template **estritamente transacional**, sem nenhuma frase
promocional, sem "aproveite", sem convite a novo agendamento.

---

## 3. A tese "plugar canal é a parte fácil" — falsificada

**O que é realmente fácil:** o *seam* de DI. O worker injeta `"CanalNotificacao"` e não conhece o
canal (`ProcessarNotificacaoService.ts:38`); o `RenderizarNotificacaoService` já é tenant-scoped;
o retry/backoff do BullMQ vale para qualquer canal. Isso é arquitetura boa e economiza trabalho
real. **O que quebra é o contrato de payload e a identidade do job.**

| # | Atrito | Evidência | Gravidade |
|---|---|---|---|
| 1 | **`ConteudoNotificacao` é string renderizada.** WhatsApp iniciado pelo negócio **não aceita texto livre** — exige nome do template + idioma + **parâmetros ordenados**. Não dá para extrair parâmetros de um `texto` já montado. | `CanalNotificacao.ts:7-11` vs. `RenderizarNotificacaoService.ts` (monta strings) | 🔴 **bloqueante** |
| 2 | **`destino` está fixado no e-mail.** O render devolve `destino: reserva.consumidorEmail`; WhatsApp precisa de `consumidorTelefone`. A resolução do destino tem de virar função do canal. | `RenderizarNotificacaoService.ts` (último `return`) | 🔴 bloqueante |
| 3 | **O job não sabe o canal.** `NotificacaoJob = {tenantId, reservaId, tipo}` — sem `canal`, não há como despachar o mesmo evento para dois canais. | `FilaNotificacoes.ts:10-14` | 🔴 bloqueante |
| 4 | **Colisão de `jobId` de lembrete.** `jobIdLembrete(reservaId, i)` = `lembrete:<id>:<i>`. Com dois canais, o slot `i` colide e um cancela/dedupa o outro. Precisa do canal na chave — **e isso muda o laço de limpeza `0..MAX-1`** do `AgendarNotificacaoService`. | `FilaNotificacoes.ts:35-37`; `AgendarNotificacaoService.ts` (`removerLembretes`) | 🔴 bloqueante |
| 5 | **O container registra UM canal, escolhido por env** (`EMAIL_TRANSPORTE === "log" ? LogCanal : EmailCanal`). É um ou-exclusivo, não uma lista. Dois canais simultâneos exigem registro múltiplo/registry. | `container.ts:43-45` | 🟠 estrutural |
| 6 | **O enum do contrato só tem `email`** e o fallback `LogCanal` **declara `tipo = "email"`** mesmo não sendo e-mail. | `contracts/.../index.ts:213`; `LogCanal.ts:12` | 🟢 trivial |
| 7 | **Estado extra por tenant que hoje não existe:** id do template aprovado, idioma, `phone_number_id`, token do WABA, *quality rating* e *messaging tier* do número. Nada disso cabe em `CanalNotificacao`. | — | 🟠 estrutural |

**Veredito:** o encaixe existe, **o contrato não serve**. O trabalho do #17 não é "escrever
`WhatsAppCanal.ts`" — é **reformar o payload e a identidade do job**, e depois escrever o canal.

### 3.1 Como o contrato precisaria mudar (desenho, sem código)

A inversão necessária: hoje o render **produz strings**; o WhatsApp precisa que o render **produza
dados**, e que a **renderização final desça para o canal**.

- `ConteudoNotificacao` deixa de ser `{assunto, texto, html}` e passa a carregar **os dados
  canônicos do evento** — tipo do evento, nome do estabelecimento, nome do consumidor, lista de
  itens (serviço, profissional, quando) e o link self-service — mantendo o par
  `{assunto, texto, html}` como **campo opcional pré-renderizado do e-mail** (para não reescrever
  o template da 0015, que acabou de ser entregue).
- O `EmailCanal` consome o campo pré-renderizado (**zero mudança de comportamento**).
- O `WhatsAppCanal` consome os dados canônicos e os mapeia para os **parâmetros posicionais** do
  template aprovado. Esse mapeamento é o ponto frágil: **a ordem dos parâmetros é acoplada ao
  template aprovado na Meta** — mudar o texto do template exige nova aprovação e pode exigir
  mudança de código. Isso precisa de teste.
- **Limite duro do WhatsApp que o render precisa respeitar:** a lista de itens de um carrinho com
  N serviços não cabe bem em parâmetro posicional de tamanho variável. Ou o template tem um
  parâmetro "resumo" (uma string com os itens concatenados — funciona, mas parâmetro longo aumenta
  a chance de rejeição), ou manda-se **um lembrete por item** (multiplica o custo).
  **Decidir isso é parte do design do template, e é anterior ao código.**

---

## 4. As opções, comparadas

### 4.1 Opção A — Cloud API direta da Meta (sem intermediário)

| Dimensão | Avaliação |
|---|---|
| **Custo** | Só o preço da Meta: **~R$ 0,035/msg** *utility*. **R$ 38,50/mês** no cenário padrão. Sem taxa fixa, sem markup. |
| **Risco de ToS** | 🟢 **Nenhum** — é o caminho oficial. Risco residual = qualidade do número (reclamação/bloqueio de usuários derruba o *quality rating* e o *messaging tier*). |
| **Esforço** | 🟠 **Médio-alto.** App Meta + WABA + número + verificação de negócio + templates aprovados + webhooks de status + gestão de token. Somado à reforma do contrato (§3), é a maior parte do trabalho. |
| **O que trava** | **Verificação de negócio** da SeabraTech no Meta Business (documentos; dias a semanas); **número dedicado** que não esteja em uso no app WhatsApp comum; **aprovação de template** (minutos no caminho automático, até 48 h no review humano). Número novo começa em **tier baixo** (~250 destinatários únicos/24 h) e sobe com volume e qualidade. |

### 4.2 Opção B — BSP (Twilio / 360dialog / Zenvia / Gupshup)

| Dimensão | Avaliação |
|---|---|
| **Custo** | **Twilio:** repassa a Meta + **US$ 0,005/msg** (~R$ 0,027) → **~R$ 68/mês**, quase o dobro da Opção A. **360dialog:** **€ 49/mês por número** com repasse a custo → **~R$ 342/mês** com número único; **× N** se cada tenant tiver o seu (inviável). **Gupshup:** markup menor (~US$ 0,001), mas produto voltado a Índia/SEA. **Zenvia:** player BR, cotação sob consulta — não achei tabela pública confiável; **precisaria de cotação direta**. |
| **Risco de ToS** | 🟢 Nenhum (também é oficial). Adiciona **risco de fornecedor**: mudança de preço/política do BSP, e um intermediário a mais no caminho de um dado sensível (telefone do consumidor). |
| **Esforço** | 🟢 **Menor** — SDK melhor, onboarding assistido, alguns já embrulham o Embedded Signup. Poupa talvez 30-40% do trabalho de integração. **Não poupa nada** da reforma de contrato do §3 (que é interna). |
| **O que trava** | Os mesmos gargalos da Meta (verificação, número, template) — o BSP **acelera**, não **elimina**. |

**Veredito da B:** o BSP compra conveniência com um custo recorrente que, **no nosso volume**,
não se justifica. O trabalho que ele economiza é o que já sabemos fazer (chamada HTTP autenticada);
o trabalho que ele **não** economiza é o que dói (§3).

### 4.3 Opção C — Biblioteca não-oficial (Baileys, whatsapp-web.js)

| Dimensão | Avaliação |
|---|---|
| **Custo** | R$ 0 em mensagem. Custo real: um servidor mantendo sessão WhatsApp Web viva, reconexão, QR code por tenant, e manutenção contínua contra mudanças do protocolo. |
| **Risco de ToS** | 🔴 **Inaceitável.** Viola os Termos do WhatsApp; o número pode ser **banido permanentemente e sem aviso**. Os modelos de detecção da Meta pesam justamente o nosso perfil: **baixa taxa de resposta**, **destinatários fora do grafo de contatos** e **timing robótico** — os três casam com "lembrete automático para clientes novos". Levantamento de 2026 com PMEs indianas aponta ~68% de contas com ao menos um banimento em 12 meses. |
| **Esforço** | Baixo para o "olá mundo", **alto e permanente** para manter de pé. |
| **O que trava (de verdade)** | Nada trava tecnicamente — é justamente por isso que é perigoso. O que trava é o **negócio**: se o número banido for o do lojista, quem perde o canal principal de vendas é **o cliente da SeabraTech**, por culpa de uma escolha nossa. |

🔴 **Recomendação categórica: descartar a Opção C.** Não é uma opção com trade-off; é passivo. Se
ela entrar, entra só como brinquedo de dev local, jamais tocando telefone de consumidor real.

### 4.4 A decisão transversal que ninguém pediu mas é a mais importante: **de quem é o número?**

Isto vale mais que a escolha entre A e B, porque muda produto, custo e onboarding.

| | **Modelo 1 — número único da SeabraTech** | **Modelo 2 — número por tenant (Embedded Signup)** |
|---|---|---|
| Quem aparece para o consumidor | "Aurea" / "SeabraTech" | **o estabelecimento** |
| Custo fixo | 1 número, 1 verificação | N números; se BSP com licença por número, **× N** |
| White-label | 🔴 **quebra** — vai na contramão direta da 0015 (cor do tenant) e do #24 (remetente por tenant) | 🟢 perfeito |
| Isolamento de risco | 🔴 **um tenant abusivo derruba o número de todos** — o *quality rating* é do número | 🟢 risco fica no tenant |
| Limite de envio | tier **compartilhado** entre todos os tenants | tier por tenant |
| Onboarding do lojista | 🟢 zero fricção | 🔴 **alta**: WABA própria, verificação de negócio, número. O número comercial do salão **já é o WhatsApp dele** — historicamente isso obrigava a arrumar um segundo chip. A Meta lançou **coexistência** (app WhatsApp Business + Cloud API no mesmo número), o que reduz muito essa fricção — **premissa a validar antes de comprometer o desenho** |
| Esforço de engenharia | 🟢 baixo (uma credencial em env) | 🔴 alto: virar **Tech Provider**, App Review na Meta, fluxo de Embedded Signup no painel, **token + `phone_number_id` + templates por tenant** no banco, webhooks multi-WABA |

**Isto é uma bifurcação de produto, não de implementação** — e é o que eu mais quero seu input.
Minha leitura: **Modelo 2 é o destino** (é a única coisa coerente com a direção de white-label que
a 0015 e o #24 já traçaram), mas **Modelo 1 é como se chega lá** sem gastar semanas antes de saber
se o lojista topa pagar. E o caminho 1→2 **não é jogado fora**: a reforma do contrato (§3), o
opt-in (§5), o template e o mapeamento de parâmetros valem para os dois; o que muda é de onde vêm
as credenciais.

---

## 5. Opt-in — o buraco que hoje não existe no schema

**A Meta exige opt-in prévio** para qualquer mensagem iniciada pelo negócio. O consentimento pode
ser genérico (não precisa ser específico "para WhatsApp"), mas precisa ser **coletado, registrado
e demonstrável**, e obedecer à lei local — no Brasil, **LGPD**.

Estado atual:

- ❌ **Nenhuma coluna de consentimento** no modelo `Reserva` (`prisma/schema.prisma:236-250`).
- ⚠️ O `agendar` **já rotula o campo "Telefone (WhatsApp)"** (`AgendarPage.tsx:404`) **sem nenhum
  texto de consentimento** — ou seja, hoje há uma promessa de canal sem a base legal para usá-lo.
- ✅ Ponto a favor: o consumidor está **iniciando uma transação** (agendando). Uma mensagem
  transacional sobre essa transação é o caso de uso mais defensável que existe — desde que o
  consentimento esteja **escrito na tela e gravado**.

**O que o #17 tem de trazer junto (não é opcional):**

1. Texto de consentimento explícito na confirmação da reserva, no `agendar`.
2. Persistência do consentimento — no mínimo `consentimentoWhatsAppEm` (timestamp) + a origem.
   Sem timestamp não há como demonstrar nada num questionamento.
3. Caminho de **revogação**. A página self-service por token é o lugar natural (o consumidor já se
   autentica ali por posse do token).
4. Tratamento de quem revogou/nunca consentiu: cai para e-mail se houver, senão não notifica.

---

## 6. Impacto nas 3 invariantes

| Invariante | Impacto | Como fica |
|---|---|---|
| **1. Isolamento por tenant** | 🟠 **aumenta a superfície.** No Modelo 2, passam a existir **credenciais por tenant** (token do WABA, `phone_number_id`, ids de template) — segredo de terceiro no nosso banco. Toda leitura tem de ser por `tenantId`, e o token **não pode** aparecer em log, erro ou resposta de API. | O render já é tenant-scoped e o job já carrega `tenantId` (`ProcessarNotificacaoService.ts:47`) — a base está certa. O novo é **guardar segredo de tenant**, coisa que a plataforma ainda não faz em lugar nenhum. Merece seção própria na spec. |
| **2. Entitlement** | 🟢 mecanismo pronto, 🔴 **modelo comercial ausente.** O worker já revalida `assertAtiva(tenantId, "agendamento")` antes de enviar. Mas WhatsApp tem **custo marginal por mensagem** — o primeiro recurso da plataforma assim. Sem o **#16 (Stripe Billing)**, **a SeabraTech paga a conta de WhatsApp de todos os tenants sem repassar**. | **Este é o argumento de sequenciamento mais forte do documento.** Precisa ou de entitlement próprio (`agendamento.whatsapp`) com preço, ou de teto de consumo por tenant. |
| **3. Superfície pública endurecida** | 🟠 muda de forma. O throttle atual é por destino e por tenant em Redis (`ProcessarNotificacaoService.ts:56-72`) e funciona igual com telefone (só muda a string da chave). **Mas ganha um segundo teto que não controlamos:** o *messaging tier* e o *quality rating* do número na Meta. Estourar isso não devolve 429 — **degrada a entrega e pode suspender o número**. | O throttle precisa virar **duplo**: o nosso (anti-abuso) e o do provedor (respeitar o tier, tratar o erro de limite como retry-com-backoff, não como falha definitiva). |

**Exposição mínima ao consumidor-final** (a mensagem sai da nossa infra para um terceiro):

- 🟢 O conteúdo renderizado hoje já é enxuto — nome, serviço, profissional, horário, link. **Nunca
  vaza `tenantId`** (`montarReservaPublica` cuida disso, e a 0006 já assevera).
- 🟠 **Novo:** o **telefone do consumidor passa a trafegar para a Meta** (e para o BSP, na Opção B).
  Base legal = o opt-in do §5. Vale registrar no documento de privacidade.
- 🟠 **Chave de Redis com telefone em claro:** `notif:destino:+5511...`. O e-mail já está assim
  hoje, então é consistente — mas telefone tem peso diferente sob LGPD. **Sugestão barata:**
  passar a chave a ser um **hash** do destino. Vale para os dois canais e é uma linha.
- 🟢 O link self-service continua sendo o mesmo token — sem mudança de exposição.

---

## 7. Promover e-mail para `core` no #17? **Não.**

A 0015 registrou que o gatilho para promover `transporteEmail.ts` + `EmailCanal.ts` + envs para
`core` seria "o 2º módulo com e-mail **ou** o canal de WhatsApp (#17)". **Revisando com o código na
mão, a segunda metade desse gatilho está errada:**

1. **As envs já são globais.** `apps/api/src/env.ts` é um schema Zod único para a API inteira —
   `EMAIL_TRANSPORTE`, `EMAIL_FROM`, `AWS_REGION`, `NOTIF_*` (linhas 47-58) **não moram no módulo**.
   "Promover as envs para core" seria **no-op**.
2. **O canal de WhatsApp não é um segundo consumidor do e-mail.** Promove-se código quando aparece
   o **segundo chamador**. `transporteEmail.ts` e `EmailCanal.ts` continuariam com **exatamente um**
   consumidor (o módulo agendamento) depois do #17. Mover para `core` produziria uma pasta `core/`
   com um cliente só — a mesma abstração-sem-segundo-caso que a 0015 recusou, com o mesmo custo de
   um diff grande em cima de código recém-entregue.
3. **O que o #17 de fato mexe é outra coisa:** o **contrato de payload** (`ConteudoNotificacao`) e a
   **identidade do job** (`NotificacaoJob`, `jobIdLembrete`). Ambos vivem no módulo, ambos têm um
   consumidor só, e ambos precisam mudar **de qualquer jeito**. Empacotar a promoção junto
   misturaria um refactor de localização com uma mudança de contrato — **dobrando o diff e o risco**
   de uma feature que já tem dependência externa (Meta) fora do nosso controle.

**Recomendo:** manter tudo em `modules/agendamento/` e **corrigir a redação do gatilho** na 0015 e
no roadmap para **"o 2º módulo que notifica"** — que é o critério que realmente cria o segundo
consumidor. Fica como um item de `docs:` de uma linha, sem spec.

---

## 8. Recomendação

> **O que eu faria:** **Cloud API direta da Meta (Opção A), número único da SeabraTech (Modelo 1),
> só *utility*, atrás de entitlement, para 1–2 tenants-piloto — e só depois do #16 (billing),
> porque sem repasse a SeabraTech assina um custo marginal por mensagem de graça.**

**Por quê, em três linhas:** o BSP cobra o dobro (ou 9×) por conveniência que não resolve o
trabalho difícil, que é interno (§3); a biblioteca não-oficial troca R$ 38/mês pelo risco de
derrubar o WhatsApp de um cliente; e o número por tenant é o destino certo, mas gastar semanas de
Embedded Signup antes de saber se o lojista **quer pagar** por WhatsApp é otimizar a etapa errada.

**Sequência proposta (só depois do seu ok, e cada fase com gate próprio):**

| Fase | O que entra | Depende de | Tamanho |
|---|---|---|---|
| **0** | Opt-in de WhatsApp: texto no `agendar` + coluna de consentimento + revogação no self-service. **Já é útil sozinha** — hoje há promessa de canal sem base legal (§5). | nada | 🟢 pequena |
| **1** | Reforma do contrato (§3.1): `ConteudoNotificacao` com dados canônicos, `canal` no `NotificacaoJob` e no `jobId`, registro múltiplo de canais no container. **Sem tocar na Meta.** | Fase 0 | 🟠 média |
| **2** | Piloto: WABA + número da SeabraTech, template *utility* **só de lembrete** (o de maior valor percebido), 1–2 tenants, atrás de flag/entitlement. Medir custo e taxa de entrega por 30 dias. | Fases 0-1 + verificação de negócio | 🟠 média |
| **3** | Decisão de negócio com dado real: cobrar como add-on? incluir no plano? **Aqui o #16 é pré-requisito duro.** | #16 | — |
| **4** | Modelo 2 (Embedded Signup, número por tenant) — **só se a Fase 3 disser que vale**. | Fase 3 | 🔴 grande |

**Se você quiser antecipar o #17 antes do #16**, o caminho seguro é a **Fase 0 + Fase 1 sozinhas**:
são internas, não dependem da Meta, não têm custo recorrente, e **destravam qualquer decisão futura**
— inclusive a de não fazer WhatsApp nenhum.

### Não faça (registrado para não voltar à mesa)

- ❌ Biblioteca não-oficial em qualquer superfície que toque telefone de consumidor real.
- ❌ Contar com a janela de 24 h grátis como modelo de custo (muda em out/2026).
- ❌ Promover e-mail para `core` neste item (§7).
- ❌ Substituir o e-mail pelo WhatsApp. São complementares: o e-mail é grátis e não precisa de
  aprovação de template. **O desenho certo é os dois em paralelo** — que é exatamente por que os
  atritos #3 e #4 do §3 (canal no job, canal no `jobId`) são bloqueantes e não cosméticos.

---

## 9. Perguntas abertas para você

1. **Número único da Aurea ou número por tenant?** (§4.4) — é a bifurcação que mais muda esforço.
2. **Quem paga a mensagem?** Custo da SeabraTech, add-on cobrado, ou o lojista traz o próprio WABA?
   Isso decide se o #17 pode andar antes do #16.
3. **Qual evento vale o custo?** Só lembrete (~R$ 17,50/mês para 500 reservas), ou confirmação
   também (dobra)?
4. **Carrinho com N serviços:** um template com resumo concatenado ou uma mensagem por item
   (multiplica o custo)? (§3.1)

---

## 10. Fontes

Preços e políticas verificados em 2026-08-17. **Valores da Meta mudam sem aviso e por país —
reconferir na tabela oficial antes de fechar qualquer contrato.**

- [Pricing on the WhatsApp Business Platform — Meta for Developers](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) (fonte primária: modelo por mensagem, categorias, janela grátis, faturamento em BRL, mudanças de ago/out 2026)
- [Get opt-in for WhatsApp — Meta for Developers](https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in)
- [Template categorization — Meta for Developers](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization)
- [Embedded Signup — Meta for Developers](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview/)
- [WhatsApp Business Messaging Policy](https://whatsappbusiness.com/policy/)
- [Quanto custa a API oficial do WhatsApp? Preços da Meta no Brasil (2026) — api-wa.me](https://api-wa.me/blog/quanto-custa-api-whatsapp-precos-meta) (tabela BRL: utility R$ 0,0350 / marketing R$ 0,3217)
- [Preço WhatsApp Business API Brasil 2026 — SocialHub](https://www.socialhub.pro/blog/preco-whatsapp-api-2026-brasil/)
- [Twilio WhatsApp Pricing](https://www.twilio.com/en-us/whatsapp/pricing) (US$ 0,005/msg de markup + repasse Meta)
- [WhatsApp Business API Pricing: Markup vs Flat — 360dialog](https://360dialog.com/blog/whatsapp-business-api-pricing-why-markup-on-messages-often-costs-you-more/) (licença fixa ~€49/mês por número)
- [WhatsApp BSP Comparison 2026 — EZContact](https://ezcontact.ai/en/blog/whatsapp-bsp-comparison/) (comparativo de markup entre BSPs)
- [Message template approvals and statuses — Twilio](https://www.twilio.com/docs/whatsapp/tutorial/message-template-approvals-statuses) (prazos de aprovação)
- [WhatsApp Cloud API vs Unofficial Libraries](https://whatsapp.checkleaked.cc/blog/whatsapp-cloud-api-vs-unofficial) e [WhatsApp Automation Ban Risk 2026 — Kraya AI](https://blog.kraya-ai.com/whatsapp-automation-ban-risk) (risco de banimento de Baileys/whatsapp-web.js)
