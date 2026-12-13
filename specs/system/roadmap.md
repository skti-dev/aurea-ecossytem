# Roadmap — próximos passos (backlog vivo)

> Backlog de melhorias/features levantado com o Augusto em **2026-08-14**.
> Fonte de verdade dos "próximos passos". Cada item vira (ou já é) uma spec em
> `specs/<eixo>/features/NNNN-slug/` antes de implementar. Marque aqui o status
> conforme avançar (☐ pendente · ▶ em spec · ✅ feito · 🧊 aceito/congelado).

## Ordem recomendada (revista em 2026-10-10)

> **Sem data de lançamento.** O produto da v1 está entregue; desde 2026-09-24 quase toda spec foi endurecimento
> anti-abuso, e cada uma fechava ~2 itens e abria 2–8 resíduos — o backlog crescia mais do que encolhia.
> **Regra do congelamento (🧊, aceita pelo Augusto em 2026-10-10):** resíduo adversarial de cenário raro e custo
> baixo/médio fica aceito como risco. Só volta para ☐ se acontecer de verdade (log, métrica, relato) ou se uma
> feature passar pelo mesmo código. Daqui em diante, achado de validador abaixo de severidade média vai para os
> "riscos aceitos" da própria spec, não vira item novo aqui.

- **Trilha 0 — fechar o que está aberto:** ~~merge da `core/0032`~~ ✅ · ~~`core/0033`~~ ✅ (#206 e #205) · ~~**#214**~~ ✅ (spec `agendamento/0038`, com o #129).
- **Trilha 1 — pré-requisito do lançamento** (agrupar em poucas specs): ~~segurança #158, #111, #50~~ ✅ (`core/0034`) · dinheiro e
  conta ~~#47, #48, #73, #29, #35~~ ✅ (`core/0035`, `core/0036`) · operação ~~#118, #126, #146, #38, #44, #24~~ ✅ (`core/0037`) · LGPD ~~#109, #108~~ ✅ (`agendamento/0041`) · sessão no painel
  ~~#65, #75~~ ✅ (`core/0038`). **Trilha 1 fechada em 2026-11-10.**
- **Trilha 2 — valor de produto:** ~~#155 (área de clientes)~~ ✅ (0042–0048) · ~~#94~~ ✅ (`agendamento/0049`) · ~~#141~~ ✅ (`agendamento/0050`) · #144 · ~~#132~~ ✅ (`core/0041`) · #135 · ~~#77 (a), #78~~ ✅ (`core/0040`) · pacotes
  de polish, uma spec cada — painel ~~(#63, #68, #76, #80, #86, #100, #159, #191, #195)~~ ✅ (`core/0042`), admin ~~(#56, #57 mitigado, #72, #128, #133)~~ ✅ (`core/0043`; #49/#59 fora,
  spec própria), fuso ~~(#101, #130, #131)~~ ✅ (`agendamento/0051`), tipos ~~(#122, #123, #125)~~ ✅ (`agendamento/0052`; #124 fora, ninguém pediu).
- **Trilha 3 — Premium:** ~~spec de recurso por plano dentro do módulo~~ ✅ (`core/0039`) → ✅ #212 (promoções por serviço, data e hora; `agendamento/0044`); as duas mergeadas em `staging` em 2026-11-11 → #213 (MCP, em fatias:
  leitura → escrita com confirmação → voz).

Sem data, a sugestão é: Trilha 0 → #155 → base do Premium + #212, intercalando a Trilha 1, que precisa estar
fechada antes do primeiro cliente pagante. O #213 fica por último.

### Próximo passo (decidido em 2026-10-10, depois de fechar a Trilha 0)

O Augusto escolheu começar pela **Trilha 1** (✅ fechada em 2026-11-10), agrupada em cinco specs do eixo `core`, nesta ordem:

| Fatia | Itens | O quê |
|---|---|---|
| ~~**1a — segurança**~~ ✅ (`core/0034`, mergeada em `staging` em 2026-10-11, testada no browser) | #158, #111, #50 | CSRF de requisição simples nas mutações com cookie (exigir `application/json` ou header próprio, com gate de stack); recusar `EMAIL_TRANSPORTE=log` em produção; append-only da `AuditoriaAdmin` no banco (papel de Postgres com `REVOKE UPDATE, DELETE`) ou a declaração explícita de por que não |
| ~~**1b — dinheiro e conta**~~ ✅ (`core/0035` #47, #48, #29, #73 + `core/0036` #35; mergeadas em `staging` em 2026-10-12, testadas no browser) | #47, #48, #73, #29, #35 | suspender para a cobrança e avisa o lojista; aviso de pagante prestes a cair; chargeback; plano antes do fim do teste |
| ~~**1c — operação**~~ ✅ (`core/0037`, mergeada em `staging` em 2026-11-10, dada como testada) | #118, #126, #146, #38, #44, #24 | checklists de deploy; fila com retentativa para os e-mails de segurança; jobs de limpeza; remetente por tenant |
| ~~**1d — LGPD**~~ ✅ (`agendamento/0041`, mergeada em `staging` em 2026-11-10, testada no browser; eixo do módulo, com uma porta no núcleo) | #109, #108 | excluir a conta do consumidor; apagar as sessões dele quando o estabelecimento é suspenso |
| ~~**1e — sessão no painel**~~ ✅ (`core/0038`, mergeada em `staging` em 2026-11-10, testada no browser; só o painel) | #65, #75 | fluxo de sessão para o `401`; logout que falha |

Depois da Trilha 1 (ou intercalando, se o Augusto preferir): #155 → spec de recurso por plano → #212 → #213.

**Trilha 1 fechada em 2026-11-10** (1d e 1e mergeadas em `staging`). **A próxima frente é o #155** (área de
clientes no painel, épico do `module:agendamento`), começando pela primeira fatia (lista + detalhe) — ✅ na
`agendamento/0042`, mergeada em `staging` em 2026-11-10, testada no browser.

A 2ª fatia do #155 — **falta e busca** — ✅ na `agendamento/0043`, mergeada em `staging` em 2026-11-10, testada no
browser.

**Próxima frente (a decidir com o Augusto no kickoff):** a 3ª fatia do #155 (anotações sobre o cliente), a fatia
própria da eliminação dos dados de um cliente a pedido dele (R1 da 0041) **ou** a spec de recurso por plano (base do
Premium, Trilha 3), deixando o resto do #155 para depois. Depois, a ordem segue: #212 → #213.

**Escolhida em 2026-11-10: a base do Premium** — spec `core/0039-recurso-por-plano` (branch
`feat/0039-recurso-por-plano`). Catálogo de recursos por plano no contrato, o portão `portaoRecurso` (segundo portão,
só em rota privada), a checagem no uso efetivo, o recurso travado no painel e o portal do Stripe direto na troca de
plano. Decisões: o teste segue Básico; descer de plano guarda e pausa. De quebra, o plano só muda com a assinatura do
Stripe valendo (D4). Depois dela: **#212** (o primeiro recurso Premium) → #213.

✅ **`core/0039` e `agendamento/0044` (#212) mergeadas em `staging` em 2026-11-11** (a 0044 testada no browser, provando
junto o recurso travado e a troca de plano da 0039; fica a conferência R-5 no Stripe de teste, `deploy.md`). **Próxima
frente, escolhida pelo Augusto em 2026-11-11: voltar ao #155** (área de clientes), antes do #213 — a 3ª fatia
(anotações sobre o cliente) ✅ na `agendamento/0045` (mergeada em `staging` em 2026-11-11). A 4ª fatia — a eliminação
dos dados de um cliente a pedido dele (R1 da 0041), que apaga também as anotações — ✅ na `agendamento/0046` (mergeada
em `staging` em 2026-11-11, testada no browser). **Escolhido em 2026-11-11: o resto do #155** — a 5ª fatia (ações no
detalhe, agenda → cliente, exportar, notas na lista) ✅ na `agendamento/0047` (mergeada em `staging` em 2026-11-12, testada
no browser); juntar/mesclar clientes fica numa 6ª
fatia própria. Depois: a 6ª fatia ou o #213. **Escolhida em 2026-11-12: a 6ª fatia** — juntar e separar clientes ✅ na
`agendamento/0048` (mergeada em `staging` em 2026-11-12, testada no browser). **O #155 está fechado.** Próxima frente:
o #213 (último da Trilha 3) ou o resto da Trilha 2. **Escolhida em 2026-11-12: a Trilha 2**, começando pelo **#94**
(atendimento simultâneo, opção por estabelecimento) — ✅ na `agendamento/0049` (mergeada em `staging` em 2026-11-12,
testada no browser). Próximo da Trilha 2: **#141** (devolução de cortesia) ✅ na `agendamento/0050` (mergeada em
`staging` em 2026-11-13, testada no browser). **Escolhido em 2026-11-13: #77 (a) e #78** — ✅ na `core/0040` (mergeada em `staging` em 2026-11-13, testada no browser) (nome na
tela Conta, fora do paywall, com o histórico só para o dono). Depois: #144, #132/#135 ou um pacote de polish. **Escolhido em 2026-11-13: o #132** — ✅ na `core/0041` (mergeada em `staging` em 2026-11-13, testada no browser) (vincular por
OAuth a conta Stripe que o lojista já tem; o Augusto aceitou o OAuth mesmo o Stripe não o recomendando para plataformas
novas, e a troca de uma conta criada que nunca cobrou). **Escolhido em 2026-11-13: o pacote de polish do painel** — ✅ na `core/0042` (mergeada em `staging` em
2026-11-13, testada no browser). Próximos pacotes de polish: admin, fuso e tipos. **Escolhido em 2026-11-13: o pacote do admin** — ✅ na `core/0043`
(mergeada em `staging` em 2026-11-13, testada no browser; #49/#59 saíram do pacote para uma spec própria). Próximos
pacotes de polish: fuso e tipos. **Escolhido em 2026-11-13: o pacote do fuso** — ✅ na `agendamento/0051` (mergeada em
`staging` em 2026-11-13, testada no browser). Próximo pacote de polish: tipos. **Escolhido em 2026-11-13: o pacote de tipos sem o #124** — ✅ na `agendamento/0052`
(mergeada em `staging` em 2026-11-13, testada no browser). Pacotes de polish da Trilha 2 fechados.

### Ordem anterior (2026-08-14, histórica)

1. **Sprint "polish"** (rápido, alto valor): 2, 4, 5, 7, 9, 12 — e verificar o 11 de passagem.
2. **Componente calendário estilo Calendly** em `packages/ui` → aplica em 1, depois 6/10; o 8 entra no fluxo de reagendamento.
3. **Notificações**: 13 ✅ (spec 0014) + 14 ✅ (spec 0015) entregues; **spike do 17 ✅ concluído**
   (WhatsApp automático **adiado**) → dele saíram o **25** (e-mail obrigatório) e o **26** (botão `wa.me`).
4. **Épicos, em série**: 16 ✅ (billing/entitlement — specs 0004+0005, mergeadas) → 15 ✅
   (área administrativa — spec 0008, API+CLI; a interface é a **15b**) → 3 (login do cliente)
   → 18 (pagamentos/Connect).

> **Estado em 2026-08-18:** a fundação de monetização está fechada ponta a ponta — trial com
> prazo, paywall, checkout, portal, webhook e cadastro com dono provado. O que a fila dos
> épicos não mostra é que a 0006 abriu uma dívida de **gestão de conta**: o #37 (recuperação de
> senha) passou de impossível a possível e hoje é o único caminho de volta para quem perde a
> senha — que é atendimento humano. Ver a seção J.

> **Estado em 2026-08-18 (fim do dia):** a dívida de gestão de conta que a 0006 abriu foi paga
> pela metade — a **0007** entregou a recuperação de senha (#37) e, junto, a revogação de sessão
> por troca de senha. A outra metade continua aberta: trocar a senha estando logado (#41) e o
> aviso de "sua senha foi alterada" (#42). Ver a seção K.

## A. Polish rápido — app `agendar`
- ✅ **2.** Concordância de gênero/plural ("Suas consultas"→"Suas", "adicionar outro consulta"→"outra"). → **spec 0013** (mergeada em staging). **Achado:** o rótulo já guardava singular, plural e gênero (spec 0008) — faltavam só os helpers de concordância (`possessivo`/`outro`/`nenhum`/`porQuantidade` em `@aurea/contracts`) e aplicá-los nos 4 sites do carrinho em `AgendarPage.tsx`. **Follow-up (fora do 0013):** mensagens de erro em `apps/agendar/src/lib/format.ts` (`CARRINHO_VAZIO`/`CARRINHO_CHEIO`/`SERVICO_REPETIDO`) têm "serviço" hardcoded — não usam o rótulo do tenant. Eixo: module:agendamento.
- ✅ **4.** Botões compartilhar/copiar da reserva confirmada com largura igual ao "cancelar reserva". → **spec 0010** (mergeada em staging). Eixo: agendar.
- ✅ **5.** Confirmação antes de cancelar a reserva. → **spec 0010** (mergeada em staging). Eixo: agendar.

## B. Polish rápido — painel › agenda
- ✅ **7.** Filtro padrão = **todos** os profissionais. → **spec 0012** (timeline multi-coluna: uma coluna por profissional, régua de horas compartilhada, eixo = união dos expedientes/atendimentos; backend/contracts já aceitavam `profissionalId` opcional; mergeada em staging). Eixo: painel.
- ✅ **8.** Resumo antes de confirmar o reagendamento. → **spec 0010** (resumo "de → para" via `useConfirm` em `ReagendarPicker`; mergeada em staging). Eixo: painel.
- ✅ **9.** Confirmação antes de cancelar a consulta do cliente. **Já implementado** em `apps/painel/src/components/ReservaDetalheSheet.tsx` via `useConfirm({ perigo: true })` (verificado em 2026-08-14). Eixo: painel.

## C. Calendário estilo Calendly (compartilham 1 componente em `packages/ui`)
- ✅ **1.** Seletor de horário do `agendar`. → **spec 0011** (mergeada em staging). Eixo: agendar.
- ✅ **6.** Visualização da agenda no painel (faixa `SeletorDia` sobre janela de reservas + carregar-mais). → **spec 0011** (mergeada em staging). Eixo: painel.
- ✅ **10.** Tela de reagendamento no painel (faixa + `GradeHorarios` + consulta por janela). → **spec 0011** (mergeada em staging). Eixo: painel.
- **Componente:** `SeletorDia`/`GradeHorarios`/`SeletorHorario` em `@aurea/ui` (com setas de rolagem p/ web e carregar-mais), construído e aplicado nos três de uma vez na **spec 0011** (decisão do gate 2026-08-14).
- ✅ **Fechado:** **#7** (filtro "todos os profissionais") entregue na **spec 0012** — ver grupo B.

## D. Personalização (R2)
- ✅ **11.** **Hard delete no R2 ao remover imagem — já estava feito** (verificado no código em 2026-08-14, sem spec). O `RemoverImagemPersonalizacaoService` apaga o objeto no bucket (`apps/api/src/modules/agendamento/services/personalizacao/RemoverImagemPersonalizacaoService.ts:42`, best-effort) além de zerar a `logoKey`/`iconeFundoKey`; a substituição também remove o objeto antigo (`SubirImagemPersonalizacaoService.ts:110-117`); o provider emite `DeleteObjectCommand` de verdade (`R2StorageProvider.ts:63-66`). Idempotente (chave `null` ⇒ no-op; DELETE do S3 é idempotente; try/catch tolera órfão). Sem vazamento de key: o endpoint recebe `:tipo` (enum), nunca a chave. Não há fluxo de hard-delete de tenant no código, então não há órfão por essa via. Follow-up opcional (não bloqueia): os specs cobrem o upload mas **não asseveram** a chamada de `storage.remover` na remoção/troca — vale um teste unitário. Eixo: api.
- ✅ **12.** Confirmação antes de remover imagem (ação destrutiva). → **spec 0010** (mergeada em staging). Eixo: painel.

## E. Comunicação/notificações (encostam na spec 0006)
- ✅ **13.** Permitir até **3 lembretes** antes do atendimento (hoje é 1). → **spec 0014**
  (mergeada em staging, branch `feat/0014-multiplos-lembretes`). **Achado:** o motor da 0006 só suportava
  **1** lembrete (escalar `lembreteHorasAntes` + job único `lembrete:${reservaId}`). Virou lista
  `lembretesMinutosAntes: Int[]` (contract+schema, teto 3, **`10..43200` min** — de 10 min a 720 h,
  sem duplicata, `[]`=desligado); agendador enfileira N jobs por **slot de índice**
  (`lembrete:${reservaId}:${i}`) removendo sempre os MAX slots antes de reprogramar (idempotência
  ao reagendar/cancelar/encolher). Unidade em **minutos** (piso 10 min) a pedido do lojista; painel
  digita em horas ou minutos. **#14 ficou de fora** (identidade visual do e-mail, eixo core — spec
  própria). Eixo: module:agendamento.
- ✅ **14.** Identidade visual nos e-mails: reservar espaço p/ logo (futuro) + usar a **cor do
  tenant**; fallback na cor padrão do Aurea. → **spec 0015** (mergeada em staging, branch `feat/0015-identidade-visual-emails`).
  **Achado que corrigiu o eixo:** ~~core (motor de e-mail)~~ → **module:agendamento**. **Não existe
  motor de e-mail em `core`** — `apps/api/src/core/` só tem `auth/`, `onboarding/`, `subscriptions/`;
  transporte, canal e render vivem todos em `modules/agendamento/services/notificacoes/`
  (o onboarding não manda e-mail; não há recuperação de senha nem convite). Com **um** consumidor,
  promover a `core` seria abstração sem segundo caso — o gatilho fica sendo o 2º módulo com e-mail
  ou o canal de WhatsApp (#17), e o que sobe é `transporteEmail.ts`+`EmailCanal.ts`+envs, nunca o
  render (que é domínio). **⚠️ Corrigido pelo spike do #17 (2026-08-17):** a metade
  "ou o canal de WhatsApp" do gatilho está **errada** — as envs já são globais (`env.ts` é único da
  API, não por módulo) e um 2º canal não cria 2º consumidor do transporte de e-mail. **O gatilho
  válido é só o 2º módulo que notifica.** ⚠️ **Corrigido de novo pela 0006 (2026-08-18):**
  essa formulação também estava incompleta. Ela usava "2º módulo" como *proxy* para "existe um
  2º consumidor do transporte" — e uma feature de **core** que precisa enviar satisfaz a mesma
  condição sem ser módulo nenhum. Foi o que aconteceu: a confirmação de e-mail do cadastro
  (0006) precisou enviar, e `core → modules` é proibido. **Promovido de fato**, e o que subiu
  para `shared/infra/email/` foi o **quarteto** (`CanalNotificacao` + `LogCanal` + `EmailCanal`
  + `transporteEmail`), não a dupla: a *interface* morava no módulo e era ela que o core
  precisaria importar para tipar o `@inject`. O `RenderizarNotificacaoService` **não** subiu,
  como previsto — e o caso provou o argumento: o e-mail de confirmação não tem tenant, então
  não teria personalização a aplicar de qualquer forma. Implementação: `RenderizarNotificacaoService` injeta
  `ObterPersonalizacaoService` (tenant-scoped pela PK) e o template ganha faixa de 64px em
  `<table bgcolor>` = **espaço reservado do logo**; `corTextoSobre` (contraste WCAG) em
  `@aurea/contracts` resolve a cor do texto. **Logo:** só o espaço — exibir o `<img>` fica para
  depois (receita de dimensão já escrita na spec). Eixo: module:agendamento.
- ✅ **24.** **Remetente ("De:") por tenant nos e-mails** — hoje é global
  (`Aurea <nao-responda@aurea.app>`, `env.ts:48`). É o vetor de white-label **mais visível** na
  caixa de entrada, mas depende de domínio verificado por tenant no SES (SPF/DKIM) — é infra de
  **entregabilidade**, não render; por isso ficou fora da 0015. Eixo: core (infra de e-mail).
  → ✅ **core/0037** (mergeada em `staging` em 2026-11-10) (decisão do Augusto, 2026-10-12): **só o nome de exibição** — os e-mails da reserva ao consumidor
  saem como `"<estabelecimento> via Aurea"`, com o endereço do `EMAIL_FROM` (sem DNS). O código de acesso do consumidor
  fica fora de propósito (agendamento/0023). O **domínio por estabelecimento** (SES, SPF/DKIM) fica 🧊.
- ⏸️ **17.** Motor de WhatsApp "grátis". → **spike concluído** em `specs/system/spikes/0017-motor-whatsapp/decisao.md`
  (2026-08-17). **DECISÃO: adiado sem data — nenhuma integração com a API do WhatsApp.**
  **Achados:** (a) "grátis" não existe para o nosso caso — lembrete/confirmação são mensagens
  **iniciadas pelo negócio**, exigem template aprovado e são cobradas por mensagem (**~R$ 0,035**
  *utility* no Brasil, ~R$ 0,32 se a Meta reclassificar para *marketing*; ~R$ 38,50/mês para 500
  reservas). BSP (Twilio/360dialog) **dobra ou multiplica por 9** nesse volume e não economiza o
  trabalho difícil, que é interno. Libs não-oficiais (Baileys/whatsapp-web.js) = passivo, descartadas.
  (b) **A tese "plugar canal é a parte fácil" é FALSA** — o encaixe de DI existe, mas o contrato
  não serve: `ConteudoNotificacao` é string renderizada (WhatsApp exige template+parâmetros
  ordenados), `destino` é fixo no e-mail, `NotificacaoJob` não tem `canal` e `jobIdLembrete`
  **colide entre canais**. (c) **Correção de decisão da 0015:** o gatilho para promover
  `transporteEmail.ts`/`EmailCanal.ts` para `core` **não** é o 2º canal — as envs **já são globais**
  (`env.ts` é único da API) e o WhatsApp não cria 2º consumidor do e-mail. O gatilho certo é o
  **2º módulo que notifica**. **Reabrir só quando:** #16 (billing) entregue **e** houver evidência
  de que o lojista paga por isso. Eixo: core.
- ✅ **25.** **E-mail obrigatório na confirmação da reserva** → **spec 0016** (mergeada em
  staging, branch `feat/0016-contato-consumidor`). Saída do spike do #17. **Problema:** `telefone`
  era obrigatório e `email` opcional, mas o único canal automático usa e-mail — reserva sem e-mail
  não recebia nada (`"sem_destino"`, `ProcessarNotificacaoService.ts:53`), nem confirmação nem
  lembrete, mesmo com o lojista tendo configurado. **Ponto de entrada único** (o painel não cria
  reserva), então a mudança foi uma linha de contrato + form + testes; **a api não ganhou código de
  produção** (o 400 sai do zod na borda). **Decisão-chave:** a coluna `consumidorEmail` segue
  `String?` e a leitura (`ReservaPublica`/`ReservaPainel`) segue `nullable` — **assimetria
  escrita-estrita/leitura-tolerante**, porque já existem linhas com `null` e não há o que
  backfillar. **Sem migration.** Há teste travando essa assimetria, para que uma refatoração
  futura não "uniformize" os dois lados e quebre o histórico. **Achado:** dois testes HTTP do
  confirmar omitiam o e-mail e passariam a validar pelo campo faltando em vez da regra que diziam
  exercer — corrigidos para estragar um campo por vez. ⚠️ **Follow-up:** exigir mais um dado numa
  superfície pública anônima custa conversão — **medir o abandono do formulário**. Se doer, a
  alternativa registrada no `critique.md` é voltar ao opcional e avisar o lojista no painel.
  Eixo: module:agendamento.
- ✅ **26.** **Botão de WhatsApp ao lado de cada telefone** no painel → **spec 0016** (mergeada em
  staging). Editor com mensagens pré-preenchidas editáveis que dispara
  `https://wa.me/<digitos>?text=<texto>`: contato **manual, do número do próprio lojista** — custo
  R$ 0, sem ToS, sem template, sem WABA, sem opt-in. **NÃO é canal de notificação** (não passa
  pela fila, pelo throttle nem por `CanalNotificacao`) — por isso vive em `lib/mensagensWhatsApp.ts`
  e não em `services/notificacoes/`. `montarLinkWhatsApp` + `BotaoWhatsApp` nasceram em
  `@aurea/ui`, **sem depender de `@aurea/contracts`** (telefone entra como `string`). Endurecimento:
  número normalizado para **só dígitos** (o `wa.me` não aceita o `+` do E.164 — com ele o link abre
  conversa vazia sem erro visível), texto por `encodeURIComponent` (fecha injeção vinda do nome
  digitado na tela pública anônima), limite de caracteres, `noopener` contra tabnabbing, e `null`
  ⇒ botão nem renderiza. **Layout:** o telefone saiu do `subtitulo` do `BottomSheet` para o corpo
  do sheet — evitou alargar `subtitulo` para `ReactNode` num componente usado por várias telas.
  ⚠️ **Limitação aceita:** é a primeira funcionalidade do painel **sem round-trip ao servidor**,
  logo a única que entitlement não revoga em tempo real (dado do próprio tenant, já no browser,
  sem custo). Eixo: painel + ui.

## F. Identidade do cliente final — "login" no `agendar` (épico)
- ✅ **3.** Cliente faz "login" para: (a) acompanhar agendamentos passados/futuros; (b) não repreencher dados a cada agendamento. Evoluir o *self-service por token* existente para **magic-link / OTP** (sem senha → evita categoria de credenciais). **Toca a invariante 3 (endurecimento da superfície pública).** Eixo: module:agendamento. **Fatiado no kickoff de 2026-09-24**, com quatro decisões do Augusto: (P1) identidade **por estabelecimento**, não da plataforma; (P2) **código de 6 dígitos por e-mail**, não magic-link (navegador embutido do app de e-mail e scanners corporativos) nem WhatsApp (#17); (P3) reservas anônimas antigas com o mesmo e-mail entram depois do código provado, só pelo e-mail; (P4) sessão de 30 dias renovada no uso, com "Sair".
  - ✅ **3a.** Identidade + entrar por código + sessão + e-mail provado na reserva + **nome e telefone lembrados** (b) → **spec `agendamento/0023`** (mergeada em staging, teste funcional validado). O pré-preenchimento era uma terceira fatia e foi trazido para a 3a no gate.
  - ✅ **3b.** "Minhas reservas" (a): passadas e futuras, incluindo as anônimas antigas com o mesmo e-mail (P3) → **spec `agendamento/0024`** (mergeada em staging, teste funcional validado). Decisões do Augusto no kickoff: resumo com as canceladas; próximas + 12 meses, de 20 em 20; tela própria; portão padrão (sem carve-out). Absorveu o #106 e o #112, e o #107 na forma simples ("Sair" encerra todos os aparelhos — S1 do invariantes-guard).

## G. Plataforma & monetização (épicos — cada um com spec própria)
- ✅ **16.** Assinatura do lojista via **Stripe Billing**. Liga direto no **entitlement** (assinar = habilitar módulo). Destrava o #15. **Entregue em duas metades:** #16a (ciclo de vida sem gateway, spec 0004) e #16b (Stripe Billing, spec 0005) — as duas mergeadas em staging. Eixo: core.
- ✅ **15.** Área administrativa SeabraTech → **spec `core/0008-area-administrativa`**
  (implementada; aguardando merge em `staging`). O freio da plataforma **existia e era aplicado
  em quatro lugares** — `withTenant`, `TenantAtivoService`, o worker de notificação e o login —
  mas **nenhuma linha de produção escrevia `Tenant.status`**. A 0008 entrega a alavanca.
  **Cinco decisões do Augusto**, tomadas antes da spec: (1) **app próprio + sessão bearer em
  memória**, e as duas metades são necessárias — o cookie do assinante é gravado pela api e o
  navegador o anexa pelo **destino**, então um app separado usando cookie **não** reduziria o
  raio de um XSS no painel; (2) **`PlatformAdmin`, tabela própria sem `tenantId`** — todo `User`
  tem tenant obrigatório, e um super-admin como linha de `User` seria membro de um
  estabelecimento qualquer com poder sobre todos; (3) escopo dividido — leitura + alavanca +
  o #45 aqui, ações sobre conta de terceiro na **0009**, impersonation **fora**; (4) auditoria
  **append-only** em tabela para escrita, **log estruturado** para leitura, com a segunda metade
  declarada como não-fonte-de-verdade; (5) **TOTP obrigatório** com códigos de recuperação.
  ⚠️ **A interface saiu no gate e virou a 0010** (chamada de "0008b" à época) — a 0008 entrega
  API + CLI, operáveis por
  `curl`, e isso já mata o `psql` da operação. O corte é de usabilidade, não de segurança: o
  portão, a trilha e a exceção declarada vivem inteiros do lado da api.
  **A exceção à invariante 1** é uma **lista fechada de cinco leituras nomeadas**, com projeção
  fechada em cada uma e travada por `routes.gate.spec.ts` — não um router que não passa por
  `withTenant`. Eixo: core.
- ✅ **15b.** **`apps/admin` — a interface da área administrativa** →
  **spec `core/0010-interface-area-administrativa`** (implementada; aguardando merge).
  ⚠️ **A numeração:** o gate de 2026-08-18 chamou isto de "0008b", que **não é um `NNNN`
  válido** — a numeração é sequencial por eixo. No gate de 2026-08-19 virou **0010**, e a
  **0009** ficou reservada para as ações sobre conta do lojista (revogar sessão, disparar
  reset), que a 0008 já cita por esse número. Pular um número deixa um buraco temporário no
  eixo; renumerar quebraria três arquivos, e o buraco é mais barato.
  **Seis telas** (o gate anterior previa cinco; os 10 códigos de recuperação viraram tela
  própria): login em 4 passos, códigos de recuperação, resumo da plataforma, lista de
  estabelecimentos, detalhe com a alavanca, e a trilha.
  **Sete decisões do Augusto:** (1) numeração 0010; (2) ⚠️ **o app GANHA túnel**
  (`seabratech-admin.exemplo.dev`) — **reverte o critério 32 da 0008**, e o argumento é que
  `/admin/*` já está na internet pelo túnel da api desde a 0008, então o front só acrescenta
  JavaScript estático; (3) os 10 códigos com copiar + baixar `.txt` + trava "já guardei";
  (4) **desktop-first** — a única exceção ao mobile-first do produto; (5) o resumo é a tela
  inicial; (6) a trilha existe **nos dois lugares** (tela própria com filtro por ação, e aba
  pré-filtrada no detalhe); (7) o `401` volta ao login explicando, com dois textos.
  Os ajustes **CR3** (rótulo "Suspender por abuso ou fraude" + o aviso de que a cobrança não
  para) e **CR4** (o app não seta `--cor-primaria-*`) foram cumpridos.
  **Oito bloqueantes achados pelos validadores**, todos corrigidos antes do código — ver
  `critique.md` da 0010. Os dois que mais importam: as datas atravessavam a borda como `string`
  tipada como `Date` (o `admin.ts` é o único schema de saída do monorepo com `z.coerce.date()`,
  e a tela quebraria em runtime com o build verde), e o QR do primeiro acesso **muda a cada
  tentativa** de login enquanto o TOTP não está ativado. Eixo: core (app novo).
- ✅ **18.** Pagamento direto no agendamento: o cliente final paga no ato da reserva via **Stripe Connect** (≠ o Billing do #16), com **1% para a plataforma** e a tarifa do Stripe **repassada ao cliente final**; **opcional por estabelecimento**. **Fatiado no kickoff de 2026-09-25.**
  ⚠️ **Não é um módulo novo** (a anotação antiga dizia "module novo (pagamentos)"). Módulo no Aurea é produto assinável, com `ModuleKey`, assinatura e planos próprios no Billing; um módulo "pagamentos" exigiria cobrar por vários módulos (fora desde a 0005) e uma segunda mensalidade por algo que já rende 1% por transação. Cobrança e reembolso são regra do **agendamento**; a conta que recebe é do **estabelecimento** (core). "Opcional por estabelecimento" = o lojista liga a cobrança **e** tem conta com `podeCobrar`, **além** do `ensureEntitlement("agendamento")` de sempre — dois portões.
  **Decisões do Augusto (D1–D8):** (D1) **o lojista é o vendedor oficial** — conta Stripe completa, cobrança direta, tarifa e chargeback com ele, SeabraTech sem custo fixo; (D2) **o cliente paga as taxas, exatas por meio** (preço + "taxa de pagamento online"; o lojista recebe o preço cheio); (D3) **cartão e Pix**; (D4) **o lojista escolhe** entre obrigatório e "o cliente escolhe pagar agora ou no local"; (D5) **valor integral** (sinal fica para depois); (D6) **reembolso pelo prazo do lojista** — dentro do prazo volta o valor do serviço, a taxa não volta; cancelamento pelo lojista reembolsa tudo; (D7) **todos os planos**; (D8) **plataforma brasileira** (plataforma de fora não cobra tarifa de conta BR).
  - ✅ **18a.** Conta de recebimento: conectar, acompanhar o cadastro, estado verdadeiro no banco → **spec `core/0020`** (mergeada em staging em 2026-09-25; conta de teste conectada no teste funcional). Ajustes do teste: aba própria no menu, e o erro guardado pelo cache de idempotência do Stripe. NO-GO na 1ª crítica (a desconexão sem evento prendia o dono), corrigido e revalidado em duas rodadas. ⚠️ **Recomendação: liberar para os lojistas junto com a 18b** — sozinha, pede um cadastro no Stripe (identidade e banco, às vezes dias) que ainda não serve para nada; as entradas dizem "em breve".
  - ✅ **18b.** Cobrar na reserva → **spec `agendamento/0029`** (mergeada em staging em 2026-10-05; teste funcional com cartão; fumaça F1/F2/F3/F5 — tarifa real 460 + 1% de 100, o lojista recebeu preço + 1, o reembolso devolve o 1% mas não a tarifa do Stripe (P15); F4 sem Pix na conta, fica com o #139). Modo por estabelecimento (desligado/opcional/obrigatório, só o dono), taxa por meio calculada no servidor, Checkout hospedado na conta do lojista com `application_fee`, confirmação por webhook Connect + tela de retorno + job, reembolso integral no cancelamento pelo lojista (G1: o 1% volta junto), cancelamento pelo cliente bloqueado até a 18c. Três rodadas de validação: NO-GO dos quatro validadores na 1ª (horário preso para sempre, janela do Pix, idempotência, sessão substituída, polling), NO-GO na superfície na 2ª (teto por estabelecimento furava o obrigatório), GO com ajustes na 3ª. **G2 do gate:** DoS residual do disjuntor no modo obrigatório aceito como risco declarado (#138). **Requisitos herdados da 0020 (todos atendidos):** (a) gate estrutural "toda rota de cobrança passa por `ensureEntitlement`" + teste HTTP "conta `ativa` + assinatura vencida ⇒ 402" — `podeCobrar` **não** é entitlement; (b) Pix só com `pixAtivo` (em conta com painel completo quem ativa é o lojista); (c) tratar erro de conta inacessível ao criar a cobrança (a desconexão pode não ter chegado); (d) o webhook do Billing já ignora evento com `event.account` — os `checkout.session.completed` de conta conectada vão para o endpoint Connect; (e) a trava de cancelamento: reserva paga cancelada pelo lojista ⇒ reembolso integral; pelo cliente, bloqueada até a 18c.
  - ✅ **18c.** Reembolso pelo prazo do lojista, estado do pagamento no painel, contestação visível → **spec `agendamento/0030`** (mergeada em staging em 2026-10-05; teste funcional do Augusto como cliente e como estabelecimento; fumaça F6/F7 — disputa com id `du_`, recusa `charge_disputed`, 1% proporcional de 95 centavos). Leva o #136 e o #137. Achado do kickoff: o "prazo do lojista" da D6 não existia — virou `prazoReembolsoHoras` (padrão 24 h, só o dono, gravado na sessão). **Q1 do gate:** o 1% da plataforma NÃO volta no parcial do cliente. O cancelamento pelo cliente grava o pedido e o job devolve (a rota segue na carve-out, sem Stripe). Duas rodadas de validação: NO-GO na 1ª (reembolso pendente feito depois de uma contestação; jobId com `:` recusado pelo BullMQ; ordem do `catch` herdada da 0029 que nunca adiava a recusa do Pix por saldo), GO com ajustes na 2ª. Deploy com a chave `CANCELAMENTO_PAGO_CLIENTE` (default `false`): sem sobreposição de instâncias.
- ✅ **212.** **Promoções por serviço, data e hora** *(feito: `agendamento/0044`, fechada em 2026-11-11 e mergeada em `staging` no mesmo dia, junto da `core/0039`)* *(pedido do Augusto em 2026-10-10; ampliado em 2026-11-10
  com a faixa de horário; futuro recurso do plano **Premium**)*. O estabelecimento cria uma promoção válida num
  período (um dia ou um intervalo de datas) **e, opcionalmente, numa faixa de horário** (ex.: "corte com 20% na
  terça, das 14h às 16h") para **serviços específicos** ou para **todos os serviços** — o uso típico é encher
  horário ocioso. O agendar mostra o preço promocional (com o preço cheio riscado) só nos slots que caem na
  janela. Não confundir com o #124 (opção com desconto, que é acréscimo negativo num tipo). **Pontos a decidir
  na spec:** desconto em % ou valor fixo; o período vale pela data do **atendimento** ou da **reserva**; a faixa
  de horário vale pelo **início** do slot ou exige o atendimento inteiro dentro dela; fuso da janela (o do
  estabelecimento, como na 0028); recorrência semanal ("toda terça à tarde") entra já ou fica para depois; por
  profissional também ou só por serviço; carrinho com vários serviços em horários diferentes (cada item com seu
  preço); duas promoções sobrepostas no mesmo serviço (a maior vence? proibir na criação?); o preço
  promocional entra na cópia de preço da reserva (reagendar para fora do período mantém ou perde o desconto?); a
  cobrança na reserva (0029) calcula taxa e 1% sobre o preço já com desconto; o preço sempre recalculado no
  servidor pela janela (o agendar só exibe — nunca aceitar preço vindo do cliente). Eixo: module:agendamento
  (contracts + api + painel + agendar). Custo: médio.
- ☐ **213.** **Assistente por linguagem natural e voz, via MCP** *(pedido do Augusto em 2026-10-10; futuro recurso
  do plano **Premium**)*. Um servidor MCP sobre a api expõe como ferramentas **a maioria das ações humanas do
  painel** (agenda, reservas, serviços, profissionais, horários, promoções…), e um agente assistente as opera a
  partir de comandos em texto ou voz ("bloqueia minha tarde de sexta", "quantas reservas tenho amanhã?"). **As três
  invariantes valem inteiras:** o tenant vem da sessão autenticada do MCP (OAuth), nunca de um argumento da
  ferramenta; cada ferramenta de módulo passa por `ensureEntitlement`; o MCP é só mais um cliente da mesma camada de
  serviços, sem atalho próprio. **Pontos a decidir na spec:** autenticação do MCP (OAuth do assinante, escopos por
  papel); confirmação explícita antes de ação destrutiva ou que avisa o cliente final (cancelar, reembolsar);
  trilha de auditoria do que o agente fez em nome de quem; voz (transcrição no cliente ou na api, custo por uso);
  convenção para que feature nova declare sua ferramenta MCP (paridade com o painel). Eixo: core (api + app novo
  ou superfície no painel). Custo: alto (épico, fatiar).

> **Premium (mapeamento, 2026-10-10):** o #212 e o #213 são candidatos a recursos do plano Premium. Hoje o
> entitlement é por **módulo** (assinar = habilitar módulo); recurso por **plano** dentro de um módulo ainda não
> existe e precisará de spec própria (ver também o #35, plano antes do fim do teste). Só mapeado — sem decisão.

### Notas de arquitetura
- **#16 (Billing) e #18 (Connect) são produtos Stripe diferentes** — não juntar numa spec só.
- **#15** é o ponto mais sensível de segurança do backlog (cruza tenants de propósito).
- **#18 atravessa dois eixos** (core/0020): a conta de recebimento é do estabelecimento (core), cobrança e reembolso são do agendamento. Não virou `ModuleKey` — ver o item.

## H. UX transversal & internacionalização (levantado em 2026-08-14; cada um com spec própria)
- ☑ **19.** **Selects digitáveis (combobox)** em toda a aplicação: todo `<select>` vira um seletor com **busca/digitação** (type-ahead), acessível (teclado + leitor de tela) e mobile-first. Motivação: listas longas (serviços, profissionais e, sobretudo, **fuso** — ver #20) ficam inviáveis num `<select>` nativo. Construir **um** componente em `@aurea/ui` e migrar os consumidores de painel e agendar. Eixo: ui + painel/agendar.
  ✅ **Feito na spec `core/0012-combobox-selects-digitaveis`**, que fecha este item **e o #62** —
  são o mesmo pedido, redescoberto no teste funcional da 0010. Este é o item canônico (número
  original, seção temática, e é para cá que o #20 aponta); o #62 está marcado como duplicata.
  **5 sites migraram, 3 ficaram nativos, o `apps/admin` não mudou uma linha de comportamento.**
  🔧 Duas correções de rumo que a implementação fez e valem ficar aqui:
  (a) 🔴 **O critério da spec não sobreviveu inteiro.** O **C2** ("lista curada *porque* o
  `<select>` não aguentaria") **não é satisfeito por nenhum dos 8 sites** — o comentário do
  `TelefoneInput` diz "curada para o público brasileiro", que é curadoria de produto, e o
  `FusoSelect` já era combobox (entrou por extração, não por critério). Sobraram **C1** (3 sites) e
  **C3** (1). O critério de três pernas andou com uma e meia, e está registrado assim na spec.
  (b) ⚠️ **O C1 ficou como aposta, medido e sem sinal.** `/db-query` devolveu 4 tenants e 2
  profissionais — banco de dev, sem produção. A aposta se sustenta pelo argumento que **não
  depende de N**: sem teto no schema, o mesmo componente atende 3 e 40, e só o combobox é
  aceitável na faixa inteira. **Revisitar quando houver produção.**
  🔧 Três correções que a spec faz nos dois: **(a)** são **7** `<select>` nativos, não 8 — a
  quebra por app do #62 (2+4+1) já somava 7, e a 8ª linha do `grep` é o **comentário** de
  `AuditoriaPage.tsx:17`. **(b)** 🔴 **já existe um combobox** — `apps/painel/src/components/FusoSelect.tsx`,
  app-local: o trabalho é **extrair e endurecer**, não criar do zero. **(c)** 🔴 o #20 **não**
  depende deste item (ver lá).
- ✅ **20.** *(spec `modules/agendamento/0028`, mergeada em `staging` — medição: 418 itens sem virtualizar, rótulos montados em fatias ociosas)* **Todos os fusos (GMT)** no seletor de fuso horário das configurações. Hoje a lista é parcial; incluir o conjunto **completo** de time zones (IANA), de preferência a lista canônica do runtime (`Intl.supportedValuesOf('timeZone')`) com rótulo amigável (cidade + offset GMT). Casa com o **#19** (a lista fica grande → precisa de combobox). O `timezone` já existe na config do agendamento (`AgendamentoConfig`); o trabalho é a **fonte da lista** + UI. Eixo: painel (config) — avaliar expor a lista via contracts.
  🔧 **Correção (rascunho da `core/0012`): este item NÃO está bloqueado pelo #19.** O seletor de
  fuso **nunca foi um `<select>`** — é o `FusoSelect`, que já filtra por digitação desde que
  existe. O que trava aqui é `apps/painel/src/lib/fusos.ts`: **14 fusos, todos do Brasil, curados
  à mão**, contra as **418** zonas que `Intl.supportedValuesOf("timeZone")` devolve no Node 22.
  É problema de **fonte da lista**, exatamente como a própria linha acima já dizia. Pode ser
  feito em paralelo. A 0012 assume só um compromisso de capacidade: medir que 418 nós renderizam
  sem travar o telefone — se não passar, é **aqui** que se decide entre cortar por região ou
  pagar virtualização.
- 🧊 **21.** **i18n** — internacionalização de **todos** os textos da UI; app disponível inicialmente em **português, inglês, francês e espanhol**. Definir biblioteca, estrutura de chaves, detecção/seleção de idioma e **fallback pt-BR**. **Épico transversal** (painel + agendar; e-mails do #14 no mesmo eixo). Cruza com o **#2** (concordância de gênero/plural do "recurso") — o motor de rótulos precisa conviver com i18n. Eixo: core (transversal painel+agendar).
- ☑ **22.** **Contraste do botão na web** — `packages/ui/src/button.tsx:16` usa `text-white` fixo
  sobre `bg-primaria-500`, e `derivarRampa` faz `c500 = base` (`cor.ts:99`), então um tenant com
  cor clara (ex.: `#FFD700`) **hoje** renderiza texto branco sobre amarelo no `agendar`/painel.
  A 0015 resolveu isso no e-mail (`corTextoSobre`); falta a web. Achado do critique da 0015.
  Eixo: ui + painel/agendar.
- ☑ **23.** **Dedupe da matemática de cor** — `packages/ui/src/cor.ts:20,23` tem cópias literais
  do regex de `CorHex` e do `#6366F1` de `@aurea/contracts`. Consolidar exige a aresta
  `ui → contracts` (hoje `ui` depende só de `clsx`/`tailwind-merge`) e mexe no tema de duas apps
  vivas — por isso ficou fora da 0015. Casa bem com o #22. Eixo: ui + contracts.
  **Feito junto do #22 na spec `core/0003-contraste-cor-tenant-web`** (os dois se resolviam
  no mesmo lugar: o #22 precisava do `corTextoSobre`, que é exatamente a aresta do #23).
- 🧊 **27.** **Rampa em canais `R G B`** — o modificador de opacidade do Tailwind **não
  funciona** sobre a rampa: como `--cor-primaria-*` guarda um hex fechado, `bg-primaria-100/50`
  (`AgendaCalendario.tsx:147,227`) e `ring-primaria-400/50` (`PreviaCalendario.tsx:189,205`)
  **hoje não emitem regra CSS nenhuma** — falham em silêncio. Verificado compilando o preset
  real (Tailwind 3.4.19) no critique da 0003, que registrou o achado mas o deixou fora do
  escopo (causa diferente da do #22). A saída é guardar a rampa em canais (`"R G B"`) e
  declarar os tokens como `rgb(var(--x) / <alpha-value>)` — mexe no preset e nos três
  call-sites do tema. Eixo: ui + config + painel.

## I. Levantado em 2026-08-18 (planejamento do #16a)
- ✅ **16a.** **Ciclo de vida da assinatura sem gateway** → **spec `core/0004-ciclo-de-vida-assinatura`**
  (**mergeada em staging**, `e727d83`). Metade provider-agnostic do #16: trial de 14 dias com
  prazo real,
  7 dias de graça, tela de assinatura no painel, 402 tratado no logado, tela de indisponibilidade
  no `agendar`, backfill e kill-switch. **Achado que reduziu escopo:** a premissa de que
  `TenantStatus` seria código morto é **FALSA** — `withTenant.ts:22` já checa e devolve 404, antes
  do `ensureEntitlement`; a precedência de `suspenso` sobre a assinatura já é fato, vira teste de
  trava e não implementação. **Achado do `/invariantes-guard`:** o argumento de que a carve-out
  de notificação era segura porque "a cauda é finita" estava incompleto — a duração dela era
  refém do `antecedenciaMaxDias` sem teto (item #28), então entrou um limite de **90 dias** que
  a torna limitada por construção. **Correção de rumo (Augusto, 2026-08-18):** o kill-switch
  `ASSINATURA_ENFORCEMENT` que eu tinha proposto foi **removido** — deixar todos os tenants
  liberados para não ter que mostrar uma tela de bloqueio faria a feature nascer inerte. Entrou
  um **paywall** de verdade: sem assinatura valendo, o painel bloqueia o módulo por guarda de
  rota e leva à tela de Assinatura. Reativação, até o #16b, é atendimento + `UPDATE` no banco.
  Migration de backfill **já aplicada no dev**. Eixo: core.
- ✅ **16b.** **Stripe Billing** → **spec `core/0005-stripe-billing`** (**mergeada em staging**,
  `9c18130` — junto com a 0006, que nasceu desta branch). Fecha o #16:
  o paywall da 0004 ganhou porta de saída. `stripeCustomerId` no `Tenant`, `stripePriceId` no
  `ModuleCatalog` (preço no dashboard, muda sem deploy), rota privada de Checkout Session, rota
  privada de Customer Portal e webhook público endurecido (assinatura HMAC antes de qualquer
  acesso ao banco, idempotência pela PK do `event.id`, guarda de ordem em duas trilhas,
  rate-limit, resposta sempre idêntica). Envs opcionais ⇒ a API sobe sem elas e só a cobrança
  fica indisponível.

  **Achado que virou correção de desenho (`critique.md`, ajuste A1 — era NO-GO na invariante 2):**
  mapear `past_due → ativa` sem teto reintroduzia o bug §1 da 0004 (acesso grátis por prazo
  indeterminado) por um caminho novo — "deixar a assinatura como está" é uma das opções de
  configuração da conta do Stripe para quando as tentativas de cobrança acabam, e nela **nenhum
  evento novo chega**. Corrigido reusando a graça que já existia: `status = "ativa"` com
  `fimDoPeriodo` vencido cai em `em_graca` e depois em `vencida`, igual ao fim do teste. Sem
  conceito novo, e a cauda passa a ser limitada **por construção** em vez de por uma
  configuração que ninguém revisa.

  **Achado de API:** nesta versão do Stripe (`2026-07-29.dahlia`) o `current_period_end` vive
  nos **itens** da assinatura, não na assinatura. Ler do lugar errado devolveria `undefined` em
  silêncio e desligaria de uma vez o teto do acesso pago **e** a âncora da carve-out — sem erro
  nenhum aparecer. Isolado em `fimDoPeriodoDe()` e coberto por teste.

  **Dívida da 0004 paga:** `cancelada` passou a ter âncora de carve-out (`fimDoPeriodo`), então
  os 90 dias de compromisso honrado valem também para quem pagou e cancelou — antes o cliente
  que pagou meses era tratado pior que o que nunca pagou.

  **Fora de escopo (registrado):** valor do plano (é config do dashboard, não bloqueia nada) ·
  Stripe Connect (é o #18) · nota fiscal/impostos/cupons/planos múltiplos · dunning por e-mail
  nosso (o Stripe já faz o dele). Eixo: core.
- ✅ **29.** **Chargeback não corta acesso** — `charge.dispute.created` não é tratado na 0005, então
  o tenant que contesta a cobrança e recebe o dinheiro de volta mantém acesso até a renovação
  seguinte falhar. Achado (e) do `critique.md` da 0005. Baixa frequência, exige resposta humana de
  qualquer forma, e o teto do A1 garante que a cauda termina sozinha. Eixo: core.
  ℹ️ **Encolheu com a 0013:** quando a disputa muda o status da assinatura no Stripe, o rodízio da
  reconciliação pega a mudança sem precisar de `charge.dispute.created`. A cauda deixou de ser
  "até a renovação seguinte falhar" e passou a ser "até a próxima varredura". O item continua
  aberto porque o evento em si segue não tratado — mas o custo de não tratá-lo caiu.
  → ✅ **core/0035** (2026-10-11): `charge.dispute.created` no webhook de Billing relê a cobrança, acha o
  tenant pelo customer no nosso banco, grava `contestacao` no ledger e alerta a SeabraTech (aguardado: falha
  do alerta faz o Stripe reentregar). Não corta acesso sozinho — quem decide é o admin (D8).
- 🧊 **30.** **Purga do ledger de webhooks** (`stripe_webhook_events`) — sem job de limpeza na 0005.
  São ~5 linhas por assinatura por mês; purgar hoje seria fundação para um problema que não existe.
  Revisitar quando a tabela incomodar. Eixo: core.
  ⚠️ **Requisito novo, vindo da 0013:** `max(recebidoEm)` desta tabela virou **sinal de saúde** —
  é ele que mede "há quantos dias não ouvimos o Stripe", e foi o que diagnosticou o incidente de
  2026-09-24. A purga **não pode esvaziar a tabela**: sem nenhuma linha o sinal vira `null`, e
  `null` é lido como "ledger vazio", não como "silêncio". Preservar pelo menos a mais recente.
- ✅ **31.** **Reconciliação por polling do Stripe** → **spec `core/0013-ressincronizacao-assinatura-stripe`**.
  O adiamento dizia que seria "fundação para uma falha ainda não observada". **A falha foi
  observada em 2026-09-24**, e do jeito mais desconfortável: o `demo` renovou no Stripe em 18/09,
  os eventos existiam na conta e **nunca foram entregues** — não havia endpoint cadastrado, e sem
  endpoint o Stripe não enfileira, então não houve nem primeira tentativa nem a retentativa de 3
  dias em que o adiamento se apoiava. O `fimDoPeriodo` congelou, o **teto do período pago** (A1 da
  0005) disparou, e um assinante **pagante** entrou em graça a caminho do corte, sem nada acusando.
  ⚠️ A defesa correta amplificou a falha de sincronia — e cadastrar o endpoint não conserta o
  passado, porque o Stripe **não reentrega retroativamente**.
  Entregue em três fatias: **A** (ressincronizar sob demanda + `ressincronizar diagnostico`),
  **B** (varredura periódica por rodízio + disparada oportunista no `GET /assinatura`) e **C** (a
  tela parar de dizer "seu teste terminou" a quem paga). Eixo: core.
- 🧊 **32.** **Proration ao assinar no meio do teste** — quem assina no dia 3 do teste começa a pagar
  no dia 3; sem `trial_period_days` no Stripe não há crédito dos dias restantes. Decisão registrada
  da 0005 (o trial é nosso, não do Stripe). Revisitar só com reclamação real. Eixo: core.
- ☑ **28.** **Feito na spec `modules/agendamento/0019-teto-da-janela-de-agendamento`**: teto de
  **365 dias** no contrato (`MAX_ANTECEDENCIA_DIAS`, fonte única) e recorte no motor
  (`Math.min`), que cobre também uma linha gravada antes do teto, sem migration. De carona vieram
  `antecedenciaMinHoras` ≤ 720 h e `bufferPadraoMin` ≤ 1440 min, porque qualquer inteiro acima de
  2³¹ virava **500** no Prisma.
  🔴 **O item subestimava o defeito.** Não era só "infla a geração de slots". Com `1e8` dias, que
  cabe no `Int`, o Luxon devolvia uma data inválida, e o horizonte virava a string
  `"Invalid DateTime"`. A comparação por texto (`'9' < 'I'`) **desligava o recorte**, e um anônimo
  reservava no ano 9999: violação da invariante 3, achada pelo `invariantes-guard`. Fechado duas
  vezes: pelo `Math.min` antes do `plus`, e por uma guarda que devolve `dias: []` se o horizonte
  sair inválido. O `DIAS_CARVE_OUT` (90) segue sendo o limite operante, porque 90 < 365. Texto
  original:
  ~~**`antecedenciaMaxDias` sem teto**~~ — `packages/contracts/src/modules/agendamento/index.ts:180`
  usa `z.number().int().positive()` **sem `.max()`**, então um tenant pode configurar um horizonte
  absurdo (ex.: 3650 dias): infla a geração de slots e, na 0004, esticaria indefinidamente a cauda
  de notificações pós-vencimento. Achado do `/invariantes-guard` da 0004, que o contornou com um
  teto de 90 dias na carve-out — mas a causa raiz segue aberta. Cuidado ao aplicar `.max()`: pode
  invalidar linhas existentes acima do teto. Eixo: contracts + api.

## J. Levantado em 2026-08-18 (cadastro endurecido — spec 0006)

- ✅ **33.** **Senha forte + confirmação no cadastro** → **spec `core/0006-cadastro-endurecido`**
  (**mergeada em staging**, `9c18130`).
  Piso de 10 caracteres, lista de bloqueio, recusa de repetição/sequência e de senha derivada
  do próprio cadastro (nome, e-mail, estabelecimento) — esta última vive no `superRefine` do
  objeto, porque um schema de string não enxerga os campos vizinhos. **Sem regra de composição
  obrigatória** (NIST SP 800-63B §5.1.1.2): ela empurra todo mundo para `Senha@123`, que tem
  quatro classes e está em qualquer lista de vazamento. O indicador premia variedade; o piso
  não a exige. Teto de 72 (bcrypt) intocado, e `LoginInput.senha` segue `min(1)` — ninguém é
  trancado para fora por um deploy. Eixo: core.
- ✅ **34.** **Confirmação de e-mail antes de finalizar o registro** → **spec 0006** (**mergeada
  em staging**, `9c18130`). Modelo
  **cadastro pendente** (tabela com token + payload; o tenant só nasce na confirmação), e não
  "criar e barrar". **Motivo decisivo:** `User.email` é `@unique` global, então no desenho
  alternativo um POST anônimo com o e-mail de terceiro **queimaria aquele endereço para
  sempre**. É o 2º modelo do sistema sem `tenantId` (o 1º é `StripeWebhookEvent`), declarado
  como exceção — e a exceção é mais forte que a de lá: ele existe *porque* o tenant ainda não
  existe. Token de 256 bits, hasheado em repouso, uso único garantido por deleção condicional
  **dentro** da transação que cria o tenant. Traz junto o **motor de e-mail em core** (ver a
  correção do #14). Eixo: core.
- ✅ **35.** **Conversar sobre plano antes do fim do teste.** Chegou a ser implementado na 0006
  como escolha de plano no formulário de cadastro (obrigatória, validada contra o catálogo,
  gravada em `Subscription.planoPretendido` como intenção) e foi **removido antes do merge**
  pelo Augusto (2026-08-18) — ver "Mudança de escopo" na spec 0006. **Motivo:** o teste roda
  sempre em `PLANO_TRIAL` (decisão travada da 0005), então escolher Premium no cadastro
  entregava, por 14 dias, exatamente o mesmo que não escolher nada; a escolha era atrito
  cobrado adiantado por um benefício que só chegava no checkout. Era o achado **C4** do
  `critique.md` da 0006. **O problema original continua de pé:** o lojista só descobre que
  existem planos quando o teste acaba, no momento do bloqueio. As duas saídas que resolvem de
  verdade estão escritas na spec 0006 e as duas custam caro — tirar o trial (desmonta a 0004)
  ou rodar o trial no plano escolhido (reabre a decisão da 0005 e passa a tirar recurso de
  quem faz downgrade). Uma terceira, barata e não explorada: manter o cadastro calado e levar
  a conversa para dentro do teste (aviso no painel antes do fim dos 14 dias). Eixo: core.
  → ✅ **core/0036** (2026-10-11): a terceira saída, a conversa dentro do teste (decisão do Augusto). Assinar no
  teste leva `trial_end` até o fim dele (o cartão é coletado e a primeira fatura sai na data; nas últimas 48 h,
  agora + 49 h, o mínimo do Stripe). A faixa do painel convida a escolher o plano a partir do dia 7 de teste, e o
  aviso antigo nunca disparava no teste (contava até o fim da tolerância). R-4 aceito: a primeira cobrança que
  falha dá até ~1 ciclo + 7 dias, mitigado pela regra do Stripe "cancelar quando as retentativas falharem".
- 🧊 **36.** **Medir o abandono do funil de cadastro.** O item #34 soma atrito no pico de
  intenção de compra, e a spec 0006 assumiu isso por escrito. Não há analytics no projeto; a
  medição grosseira sai de graça da própria tabela (`cadastros_pendentes` confirmados vs.
  expirados = taxa de conclusão do passo do e-mail). ⚠️ **A válvula de escape que este item
  tinha registrada era afrouxar a escolha de plano antes de tocar na confirmação — ela não
  existe mais**, porque o #35 foi removido do cadastro. O que sobra no formulário é atrito que
  protege a conta: se doer, a discussão passa a ser sobre a confirmação de e-mail em si, que é
  o item caro e o que mais protege. Mesmo follow-up que o #25 registrou. Eixo: core.
- ✅ **37.** **Recuperação de senha** → **spec `core/0007-recuperacao-senha`** (implementada;
  aguardando merge em `staging`). Duas rotas anônimas — `POST /auth/senha/esquecida` e
  `POST /auth/senha/redefinir` — com token de 1h (contra as 24h da confirmação: este abre conta
  **existente**, aquele cria conta nova). O mecanismo de token subiu de
  `core/onboarding/services/tokenConfirmacao.ts` para `shared/infra/tokens/tokenOpaco.ts` em
  movimentação pura, para `core/auth` não importar de `core/onboarding`.
  **Quatro decisões do Augusto**, tomadas antes da spec: (1) **202 sempre**, assimetria
  deliberada com o `409` do cadastro — lá a pessoa acredita que não tem conta e a ambiguidade a
  deixa parada; aqui ela já acredita que tem; (2) **o link não autentica** — precedente A2 da
  0006, e mais forte aqui, porque a sessão daria acesso a conta existente; (3) **a troca derruba
  as sessões abertas**, via `User.senhaAlteradaEm` conferido no `ensureAuthenticated`, que
  deixou de ser zero-DB; (4) **1 hora**.
  Dois achados de validador viraram travas de teste: o envio **não é aguardado** (esperar o SMTP
  desfaria o 202 pelo relógio) e `senhaAlteradaEm` é carimbado pela **aplicação**, não pelo
  `@default(now())` do Postgres — dois relógios expulsariam toda conta nova na primeira
  requisição. Eixo: core.
- ✅ **38.** **Job de limpeza de `cadastros_pendentes`** — hoje a limpeza é oportunista (roda no
  próprio `POST /onboarding`, sobre o índice de `expiraEm`). Job dedicado seria fundação para
  um problema que ainda não existe, mesmo raciocínio do #30. Eixo: core.
  → ✅ **core/0037** (mergeada em `staging` em 2026-11-10): job repetível `core-limpeza` de 6 em 6 h, junto com o #44. A oportunista continua.
- 🧊 **39.** **Testes grátis ilimitados por e-mails distintos** — registrar N contas dá N trials
  de 14 dias. Já era assim desde a 0002, então não é regressão; a 0006 **encarece** o ataque,
  porque agora cada trial exige uma caixa de entrada real e alcançável. Achado do
  `invariantes-guard` da 0006 (invariante 2, ataque b). Eixo: core.
- 🧊 **40.** **Enumeração de e-mail no cadastro** — `POST /onboarding` devolve `409 EMAIL_IN_USE`
  quando o endereço já tem conta, o que permite descobrir quais e-mails têm conta no Aurea, um
  POST por vez (limitado a 5/h por IP). Eu propus responder sempre igual e mandar a diferença
  por e-mail; **o Augusto recusou** (2026-08-18) e a decisão está registrada no critério E27 da
  spec 0006: quem esqueceu que já tinha conta é o caso comum, quem pesca endereços é o raro, e
  a tela muda não ajudaria o primeiro. Fica aberto para quando o custo mudar. Eixo: core.

## K. Levantado em 2026-08-18 (recuperação de senha — spec 0007)

- ✅ **41.** *(spec `core/0021`, mergeada em `staging` em 2026-10-05)* **Trocar a senha estando logado** — a 0007 entregou o caminho para quem **perdeu** a
  senha; não existe o caminho para quem só quer **trocá-la**. É outro fluxo: superfície privada,
  com "senha atual", sem token e sem e-mail. Herda de graça o `User.senhaAlteradaEm` que a 0007
  criou, então derrubar as outras sessões já vem pronto. Eixo: core.
- ✅ **42.** *(spec `core/0021`, mergeada em `staging` em 2026-10-05; decisão do gate: opção (a) — informa o caminho da troca e oferece "redefina a senha agora" com link simples para `/esqueci-senha`, sem token)* **Aviso "sua senha foi alterada"** — se alguém com acesso à caixa de entrada
  redefinir a senha, o dono legítimo só descobre ao não conseguir entrar. É a defesa certa para
  esse caso e ficou **fora da 0007 por falta de decisão de produto**, não por custo: o e-mail
  precisa oferecer uma ação, e não há reversão a oferecer (a senha antiga não volta). Decidir o
  que ele propõe é o trabalho. Eixo: core.
- 🧊 **43.** **Contas anteriores à 0006 têm e-mail nunca verificado** — e a 0007 manda link de
  recuperação para elas. Medido em 2026-08-18: **3 de 4 contas no dev** antecedem a migration da
  0006. Para essas, o e-mail é a identidade de login mas ninguém provou controlá-lo; se uma foi
  cadastrada com o endereço errado, o reset entrega a conta a quem tem aquela caixa.
  ⚠️ **Não era resolvível na 0007**: a 0006 prova a posse do e-mail **por construção** (o tenant
  só nasce depois da confirmação) e não gravou nenhum `emailConfirmadoEm` para consultar depois.
  Criar a coluna agora exige decidir o que fazer com as contas legadas — e a única resposta que
  as protegeria é trancá-las para fora, exatamente o que a 0006 se recusou a fazer com
  `LoginInput.senha`. Premissa **P12** do `plan.md` da 0007. Eixo: core.
- ✅ **44.** **Limpeza dos tokens de redefinição expirados** — oportunista, como a de
  `cadastros_pendentes`. Se um job dedicado for feito um dia, que cubra as duas tabelas de uma
  vez: é o **#38** com um segundo caso. Eixo: core.
  → ✅ **core/0037** (mergeada em `staging` em 2026-11-10): o mesmo job do #38 cobre as duas tabelas.
- ✅ **45.** **`Tenant.status` e o reset: acoplamento latente** → resolvido na **0008**, no mesmo
  commit em que a suspensão passou a existir. A recusa é no **passo 2** (`403
  ESTABELECIMENTO_SUSPENSO`, antes da transação, sem consumir o token), e **não** no pedido do
  link: barrar no passo 1 criaria um beco sem saída (a pessoa pede, nada chega, pede de novo — o
  defeito C3 da 0007) e acrescentaria um desvio numa rota desenhada para não ter desfecho
  distinguível nem no corpo nem no relógio. Não reabre enumeração: chegar ao passo 2 exige
  portar o token de 256 bits que foi por e-mail. A checagem é **allowlist** (`!== "ativo"`), com
  teste de um terceiro status — o único capaz de distingui-la de uma denylist. Texto original
  abaixo. ~~**`Tenant.status` e o reset: acoplamento latente**~~ — a 0007 decidiu **não** conferir
  o status do tenant no pedido de reset, e hoje isso é inofensivo porque **nenhum código de
  produção escreve `Tenant.status`** (nasce `ativo` e fica). No dia em que alguma feature
  suspender tenants — inadimplência é o candidato óbvio, e a 0005 já trouxe o dunning —, a rota
  vira armadilha: a pessoa redefine com sucesso e o login recusa com "Credenciais inválidas".
  Achado do `invariantes-guard` da 0007 (invariante 2, ataque b). Eixo: core.
- 🧊 **46.** **Custo do `ensureAuthenticated` no caminho quente** — ele deixou de ser zero-DB e
  faz um `findUnique` por PK em **toda** requisição privada. É o preço da revogação de sessão,
  assumido de olhos abertos. Se doer, a candidata natural é um cache curto por `userId` — mas
  cache de revogação tem semântica desagradável (uma janela em que o token revogado ainda passa),
  então não entra sem medição. Mesma limitação do **#36**: não há instrumentação no projeto.
  Eixo: core.

## L. Levantado em 2026-08-18 (área administrativa — spec 0008)

- ✅ **47.** **Suspender não interrompe a cobrança no Stripe.** A `Subscription` não é tocada e o
  webhook nunca olha `Tenant.status`, então o cartão de quem foi cortado continua sendo cobrado
  todo mês. ⚠️ O caso doloroso é o **terceiro motivo de suspensão nomeado no
  `TenantAtivoService`**: *pedido do próprio lojista*. Atender "quero pausar" com uma suspensão
  corta o acesso e segue cobrando, e o passo seguinte é chargeback — que, pelo **#29**, também
  não é tratado. A 0008 **estreitou a alavanca por copy** em vez de alargar o código (o
  docstring da rota e o `--help` do CLI dizem que ela é para abuso/fraude e que o caminho do
  lojista é o Customer Portal), porque escrever em `Subscription` a partir do admin colide com a
  0005: a assinatura é espelho do Stripe e o próximo webhook sobrescreveria. Resolver de verdade
  exige decidir quem é o dono do estado. Achado **CR3** do `critique.md`. Eixo: core.
  → ✅ **core/0035** (2026-10-11): toda suspensão PAUSA a cobrança no Stripe (`pause_collection: void`) e
  reativar retoma — inclusive o pedido do próprio lojista (decisão do Augusto). O dono da pausa é o
  `Tenant.status`; a `Subscription` segue espelho (`cobrancaPausada`, escrita só pelo caminho único) e a
  reconciliação converge a divergência. Reativar com o ciclo anulado reinicia o ciclo (E1 do guard).
- ✅ **48.** **O lojista não é avisado da suspensão.** Quem tem sessão aberta vê a tela
  "Estabelecimento suspenso" (0008); quem não tem só descobre ao não conseguir entrar, com a
  mensagem genérica de sempre. Um e-mail de aviso ficou fora da 0008 pela **mesma razão** que o
  **#42** ficou fora da 0007: falta decisão de produto sobre o que ele propõe. Aqui é pior, e
  por isso é item separado — o e-mail precisaria dizer o motivo, e o motivo da trilha é escrito
  para a SeabraTech ("fraude confirmada"), não para o lojista. Eixo: core.
  → ✅ **core/0035** (2026-10-11): e-mail ao dono na suspensão e na reativação, com a CATEGORIA PÚBLICA
  escolhida pelo admin (`a_pedido` | `pendencia` | `termos`), `Reply-To` de suporte (`SUPORTE_EMAIL`) e sem
  o motivo livre da trilha.
- ✅ **49.** *(spec `core/0044`, testada no browser e mergeada em `staging` em 2026-11-13 — decisões
  D1–D7 da spec: sem hierarquia, reautenticação por TOTP com o código consumido em toda escrita, ninguém desativa a si
  mesmo, o último admin protegido por trava de linha, redefinir senha não toca o TOTP da pessoa, reativar gera senha
  nova, senha inicial gerada e mostrada uma vez)* **Rotação e gestão de admins só por CLI.** Criar, desativar e trocar senha de
  super-admin passam por `pnpm --filter @aurea/api admin`, que escreve direto no banco. A 0008
  abole o `psql` da **operação**, não do **provisionamento** — a primeira conta tem que nascer
  de algum lugar e não existe admin anterior para criá-la. Fazer isso pela interface exige
  decidir se um admin pode se auto-remover e se existe hierarquia entre eles. Eixo: core.
- ✅ **50.** **Append-only é garantia de código, não de banco.** `AuditoriaAdmin` é protegida por
  um serviço que só expõe `registrar()` e por um teste que varre `src/` **e** `scripts/`
  procurando `update|delete|deleteMany|updateMany|upsert` e SQL cru sobre `auditoria_admin`.
  Fechar no banco exigiria um segundo papel de Postgres (`REVOKE UPDATE, DELETE`), e o projeto
  tem uma `DATABASE_URL` só, com direitos de dono. Declarado assim de propósito — não vale
  escrever "trilha imutável" sem esta frase do lado. Eixo: core + infra.
  → ✅ **core/0034** (2026-10-10): triggers `BEFORE UPDATE OR DELETE`/`BEFORE TRUNCATE` em `auditoria_admin` e
  `historico_nome_estabelecimento` (gate `core/trilhasAppendOnly.gate.spec.ts`). O segundo papel de Postgres ficou
  como risco aceito **R-50** da spec — volta com a definição do deploy (checklist do #118).
- ☐ **51.** **`Reserva` sem índice por `createdAt`.** A contagem de reservas do resumo da
  plataforma (L3) é cross-tenant por janela de 30 dias, e os índices existentes são
  `[tenantId]` e `[tenantId, status]` — logo, **seq scan**. Aceito e medido: a base de dev tem 4
  tenants. Mesmo raciocínio do **#30** e do **#38** — criar o índice agora seria fundação para um
  problema que não existe. **Gatilho escrito para revisitar: quando a tela do resumo demorar.**
  Premissa **P3** do `plan.md` da 0008. Eixo: api.
- ☐ **52.** **Exportar a trilha** (CSV, SIEM). Hoje ela é lida pela rota paginada. Exportar é
  fundação para um problema que ainda não existe; revisitar quando houver auditoria externa de
  verdade. Eixo: core.
- 🧊 **53.** **Reuso de código TOTP dentro da mesma janela.** O `otplib` oferece `afterTimeStep`
  (rejeitar tokens de um passo já usado) e a 0008 não usa: exigiria guardar o último passo
  consumido por admin. O ataque é sniffar um código e reusá-lo nos segundos restantes — pequeno
  diante do bloqueio por conta e da sessão curta, mas é o endurecimento óbvio que ficou de fora.
  Eixo: core.


## M. Levantado em 2026-08-19 (interface da área administrativa — spec 0010)

- ✅ **54.** *(spec `core/0022`, mergeada em `staging` em 2026-10-05)* 🔴 **`credentials: true` é global no cors.** `apps/api/src/app.ts:26` é
  `cors({ origin: env.CORS_ORIGINS, credentials: true })`, e o `credentials` vale para **toda**
  origem da whitelist, não por origem. Quando `https://seabratech-admin.exemplo.dev` entrou no
  `CORS_ORIGINS`, aquela origem **herdou o direito de fazer requisições com cookie** à api.
  ⚠️ O `withCredentials: false` do cliente do admin **não** é o que fecha isso — ele é opção do
  cliente axios; quem concede é o navegador, a partir do header que a api devolve. Um script na
  origem do admin poderia fazer `fetch(api, { credentials: "include" })` e enviar o cookie de
  sessão do **lojista** de quem estiver logado no painel no mesmo navegador. É o espelho do
  raciocínio do **D1**: o cookie é anexado pelo **destino**.
  **Calibragem:** não é classe nova — painel e agendar já têm esse direito, e a superfície de
  XSS do admin é pequena (React, sem `dangerouslySetInnerHTML`; a única entrada externa
  renderizada é o `qrCodeDataUrl` num `<img src>`, onde `javascript:` não executa). O que muda é
  haver **três** origens com o direito, e a terceira ser pública pelo túnel. Mitigado por regra
  (o `CLAUDE.md` do `apps/admin` proíbe `credentials: "include"`); estreitar de verdade exige um
  **segundo middleware de cors** com allowlist própria e teste de preflight. Achado **A4** do
  `invariantes-guard` da 0010. Eixo: api.
- ✅ **55.** *(spec `core/0022`, mergeada em `staging` em 2026-10-05 — inclui a corrida do achado A1: reserva antes de conferir)* **O bloqueio por conta não cobre o segundo fator inteiro.** `falhasTotp` é
  incrementado **só** por `ConcluirLoginAdminService`; `AtivarTotpAdminService` e
  `UsarCodigoRecuperacaoService` lançam `erroCodigoInvalido()` **sem contar falha**. As três
  rotas *leem* `estaBloqueado`, mas só uma *escreve* o contador — então errar o código na tela
  de ativação, ou queimar tentativas de código de recuperação, não bloqueia nada. Coberto pelo
  rate-limit de IP (10/15min compartilhado pelas três rotas de desafio), que é custo e não
  defesa. Lacuna herdada da 0008, encontrada no critique da 0010. Eixo: api.
- ✅ **56.** *(spec `core/0043`, testada no browser e mergeada em `staging` em 2026-11-13)* **A trilha mostra o id do estabelecimento, não o nome.** `AuditoriaItem` traz
  `tenantId` e a projeção é fechada; a tela resolve com um **id-link** para o detalhe. As duas
  alternativas foram descartadas com motivo: buscar `GET /admin/tenants/:id` por linha geraria
  N+1 de requisições **e** N linhas no log de leitura cross-tenant (uma página de 20 viraria 21
  leituras registradas, e o log deixaria de significar "o admin olhou este estabelecimento"); e
  embutir a identidade no `AuditoriaItem` é **alargar a projeção fechada**, que o
  `routes.gate.spec.ts` quebra de propósito. Resolver bem provavelmente é uma rota de
  resolução em lote (`ids → nomes`) — que é uma **sexta leitura cross-tenant** e portanto uma
  decisão de spec. Achado **A1** do `invariantes-guard` da 0010. Eixo: core.
- ☐ **57.** *(mitigado pela `core/0043`, mergeada em `staging` em 2026-11-13: o acerto não conta no limitador e recarregar pede confirmação; a saída de
  verdade — refresh token — segue aberta)* **Recarregar a área administrativa desloga.** É a consequência declarada do **D1**
  (bearer em memória), e o custo é maior do que parece no papel: somado ao rate-limit de 5
  logins por IP a cada 15 minutos, cinco F5 esgotam a cota. Se incomodar em uso real, a saída
  **não** é `localStorage` — é uma spec discutindo refresh token em memória com cookie de
  refresh **restrito ao path `/admin`**, que tem desenho próprio. Eixo: core.
- ☐ **58.** **Sem testes de componente nos apps web.** A 0010 criou a primeira infra de teste de
  um app web (`vitest` em ambiente `node`, no `apps/admin`), e ela cobre lógica pura e o
  **código-fonte** (os dois guardas estruturais). O que não existe em app nenhum é teste de
  componente: montar jsdom + Testing Library é fundação nova, e ficou fora de propósito. O
  gatilho para revisitar é a primeira regressão de UI que um teste de unidade não pegaria.
  Eixo: painel + agendar + admin.
- ✅ **59.** *(spec `core/0044`, junto com o #49; testada no browser e mergeada em `staging` em 2026-11-13 — tela "Administradores")* **Gerenciar admins pela UI** — ver o **#49**, que a 0010 não mudou: criar, desativar
  e rotacionar super-admin continuam sendo CLI. A interface tornou isso mais visível, porque
  agora existe uma tela onde a ausência aparece. Eixo: core.

## N. Levantado em 2026-08-19 (teste funcional da 0010 — reportado pelo Augusto)

- ☑ **60.** 🔴 **`agendar` e `painel` usam o `QueryClient` cru, e o `agendar` martela a api num
  link inválido.** `apps/agendar/src/main.tsx:9` e `apps/painel/src/main.tsx:10` são
  `new QueryClient()` sem `defaultOptions` — logo `retry: 3`, `refetchOnWindowFocus: true` e
  `staleTime: 0`. O `apps/admin` é o **único** dos três que configura isso, e configurou com o
  porquê escrito (`main.tsx:13-21`).
  Num link de tenant suspenso ou inexistente, as duas queries da tela (`/personalizacao` e
  `/servicos`) tentam **1 + 3** vezes cada, o `React.StrictMode` dobra em dev, e o refetch no
  foco reinicia tudo a cada alt-tab: ~16 requisições por carga, num erro que **não tem como
  mudar de resposta**. `TENANT_NOT_FOUND` é permanente — re-tentar é gasto pelos dois lados.
  ⚠️ Reportado como "loop infinito" no teste da 0010. A varredura do código (hooks, `TemaTenant`,
  roteador, interceptor axios) **não achou laço**; a hipótese é esta, e falta a confirmação de
  que as chamadas cessam com a aba parada. Se não cessarem, há um segundo bug por baixo.
  Correção provável: não re-tentar 4xx e desligar o refetch no foco para as leituras públicas.
  Eixo: agendar (+ painel). Custo: baixo.
  ⚠️ **FECHAMENTO PARCIAL — só a metade `agendar`**, na spec
  `modules/agendamento/0018-link-publico-indisponivel`. A metade `painel` virou o **#64** e
  continua aberta.
  🔧 Duas correções de rumo que a spec fez e valem ficar registradas aqui, porque este item as
  errava: (a) **"desligar o refetch no foco" era a ideia errada** — `402`, `404` e `429` são
  recalculados pelo servidor sozinho (o lojista paga, o tenant é reativado, a janela rola), então
  congelar o refetch trocaria o spinner eterno por uma **tela morta**; só o `retry` olha para
  "erro permanente". (b) O sintoma não era só gasto de requisição: enquanto as re-tentativas não
  se esgotavam o status ficava `pending`, e **a tela nunca chegava ao estado de erro**.
- ☑ **61.** **A tela do `agendar` culpa o visitante por um link que o estabelecimento perdeu.**
  `apps/agendar/src/lib/format.ts:52` mapeia `TENANT_NOT_FOUND` → "Link de agendamento
  inválido." — mas a api responde "Estabelecimento inválido **ou suspenso**", e a causa provável
  do erro é a segunda. É exatamente o desfecho de usar a alavanca de suspensão da 0010: o
  visitante do lojista suspenso vê uma tela dizendo que **ele** errou o link.
  Texto sugerido pelo Augusto: "Infelizmente esse link não está disponível por enquanto, tente
  novamente mais tarde", mantendo o botão de tentar de novo.
  ⚠️ Cuidado de superfície pública: a mensagem **não pode** distinguir "não existe" de
  "suspenso" — isso viraria um oráculo de quais slugs existem. O texto acima acerta justamente
  por ser ambíguo. Eixo: agendar. Custo: baixo.
  **Feito por inteiro na spec `modules/agendamento/0018-link-publico-indisponivel`** — e o texto
  não virou só um mapa novo em `format.ts`: virou **página inteira** (`LinkIndisponivel`), no
  precedente do `AgendamentoIndisponivel` da 0004, com o botão de tentar de novo **e** a saída
  que resolve de verdade para quem tem horário marcado (contato direto com o estabelecimento).
  O guard mora no `TemaTenant`, então cobre as **duas** rotas do app — inclusive a página de
  token, que sofria do mesmo texto sem nunca ter ficado presa em carregamento.
- ☑ **62.** **DUPLICATA do #19** — mesmo pedido, redescoberto. Fechado pela mesma spec,
  `core/0012-combobox-selects-digitaveis`; o **#19** é o item canônico e leva o status.
  O que este item acrescentou e a spec herdou: a quebra por app, o `admin` como terceiro
  consumidor (não existia em 2026-08-14) e o aviso de que **não é "todos" de forma automática**.
  ⚠️ Dois erros do texto abaixo, corrigidos pela spec: são **7** `<select>`, não 8 (a própria
  quebra 2+4+1 soma 7); e o `TelefoneInput` **não** é "o caso que mais ganha" por comprimento —
  12 países na roda do SO do telefone é bom. Ele ganha porque a `<option>` mostra
  `{bandeira} +{ddi}` **sem o nome do país** (`TelefoneInput.tsx:106`), e porque a lista está
  curada por limitação. Texto original preservado:
  **Selects digitáveis em todo o ecossistema.** Hoje são **8 `<select>` nativos** em
  três apps (2 em `apps/admin`, 4 em `apps/painel`, 1 em `apps/agendar`) e **nenhum** combobox em
  `packages/ui`. Atender o pedido é **criar o componente**: filtro por digitação, navegação por
  teclado, `aria-activedescendant`, estado vazio e estado sem resultado.
  O caso que mais ganha é o `TelefoneInput` do `agendar` (código de país). O que mais preocupa é
  o filtro de ação da trilha do admin, onde o `<select>` de 10 opções já funciona bem — trocar
  por combobox ali é custo sem ganho, então **não é "todos" de forma automática**.
  Design system consumido por três apps ⇒ spec própria. Eixo: ui + os três apps. Custo: médio.
- ✅ **63.** *(spec `core/0042`, testada no browser e mergeada em `staging` em 2026-11-13)* **Textareas redimensionáveis onde a alça atrapalha.** A alça nativa do `<textarea>`
  arrasta o rodapé de dialogs e cartões para fora da janela. Corrigido no `MotivoModal` do
  `apps/admin` durante o teste da 0010; faltam `apps/painel/src/pages/agendamento/ServicosPage.tsx:167`
  e `packages/ui/src/botao-whatsapp.tsx:129`. Eixo: painel + ui. Custo: trivial.
- ☑ **64.** **O `painel` usa o `QueryClient` cru — a outra metade do #60.**
  `apps/painel/src/main.tsx:10` é `new QueryClient()` sem `defaultOptions`, logo `retry: 3` sobre
  erros que não têm como mudar de resposta.
  Ficou **fora** da 0018 por decisão **D3**, e o motivo não é preguiça: é superfície **privada**,
  com perfil de risco diferente. Lá o `401` já tem fluxo próprio, e não existe link público que
  possa ficar permanentemente quebrado na mão de um anônimo — o sintoma é menos grave, não
  inexistente.
  ⚠️ A regra pura já existe **testada** em `apps/agendar/src/lib/retry.ts` (`erroPermanente` +
  `OPCOES_PADRAO`, com `retry.spec.ts` ao lado): o trabalho é portar, não redecidir. Levar junto
  as duas armadilhas que a 0018 documenta — o predicado governa o `retry` e **só** ele (os quatro
  gatilhos de refetch ficam no default, `retryOnMount: false` é proibido), e `mutations` seguem
  `retry: 0`. Eixo: painel. Custo: baixo.
  **Feito na spec `core/0011-politica-de-requisicao-do-painel`**, com a primeira suíte do
  `apps/painel` (18 testes — a 6ª do monorepo).
  🔧 **Três correções de rumo que a spec fez e valem ficar registradas, porque este item as
  errava:**
  (a) 🔴 **"lá o `401` já tem fluxo próprio" era FALSO.** O painel não tem tratamento nenhum de
  `401` — o grep devolve uma linha, e é um comentário (`AuthContext.tsx:37`). É justamente o
  contrário: como `402` e `404 TENANT_NOT_FOUND` já são desviados pelo interceptor
  (`api.ts:38-46,60-66`) antes de a re-tentativa importar, **o `401` é o único caso motivador que
  sobra no painel** — e era o que estava desamparado. Virou o **#65**.
  (b) **"o trabalho é portar, não redecidir" era metade da verdade.** A conta do `429` teve de ser
  refeita e deu resultado diferente do `agendar`: no painel ele é **inalcançável por query**, porque
  os três limitadores estão em `POST` e não há limitador global. Mesma conclusão, motivo oposto.
  (c) **A proteção do `mutations: retry: 0` não alcança as duas chamadas mais caras.**
  `criarCheckout`/`criarPortal` não são `useMutation` — `AssinaturaPage.tsx:257` as chama fora do
  react-query. Quem defende a cota do Stripe é o `rateLimitCobranca`, não esta política.
- ✅ **65.** *(spec `core/0038`, 2026-11-10: o `401` de uma rota pede ao `me`; o login explica "senha alterada em outro aparelho" ou "sessão expirada" pelo code do `401` do próprio `me`)* **O `painel` não tem fluxo de sessão para o `401`.** Não há interceptor, `onError`
  global nem guarda de rota olhando para `401`: um cookie vencido vira um toast genérico do
  `mensagemErro`, e o roteador continua achando que há sessão porque `meQuery` tem
  `staleTime: Infinity` (`AuthContext.tsx:38-42`) e o cookie é `httpOnly`.
  ⚠️ O agravante é que a api **já fez a parte dela**: a 0007 criou o code `SESSAO_REVOGADA`,
  distinto de `UNAUTHENTICATED`, com o propósito escrito no comentário de
  `ensureAuthenticated.ts:88-89` — "para o painel poder explicar em vez de mostrar um 401 mudo a
  quem acabou de redefinir a senha em outro aparelho". **O painel nunca explicou.**
  Precedente a olhar: `apps/admin/src/lib/sessao401.ts` — função pura testada, allowlist, decidindo
  por `code` e não por status. ⚠️ Mas a allowlist de lá tem razões locais: `INVALID_CREDENTIALS`,
  `DESAFIO_INVALIDO` e `CODIGO_INVALIDO` não existem no painel, que tem só os dois.
  Levantado na `core/0011` §Riscos 1. Eixo: painel. Custo: baixo.
  ⬆️ **Subiu de prioridade com a `core/0021`:** trocar a senha logado derruba os outros aparelhos
  com `SESSAO_REVOGADA`, então o `401` mudo deixou de ser caso raro (antes, só depois de uma
  redefinição pela 0007).
  ℹ️ **Encolheu com a `core/0017`:** o `401` **do `me`** agora vira sessão `null` em
  `buscarSessao`, e o `me` é revalidado a cada foco. Uma sessão morta leva ao `/login` quando a
  aba volta a ficar visível. Continuam abertos a **explicação** do `SESSAO_REVOGADA` e o `401` das
  outras queries, que segue como toast genérico.
- ☑ **66.** 🔴 **O cache de queries do `painel` sobrevive à troca de sessão — é isolamento por
  tenant.** `sair()` (`AuthContext.tsx:60-68`) só zera o `AUTH_ME`; não há `queryClient.clear()`,
  `removeQueries()` nem `resetQueries()` em lugar nenhum de `apps/painel/src`. E **nenhuma
  `queryKey` é escopada por tenant** — `useServicos.ts:10` é `["agendamento","servicos"]`, e as
  outras oito seguem o mesmo formato.
  **Cenário:** dois lojistas no mesmo navegador (balcão compartilhado, máquina de suporte, as
  contas de teste). A sai, B entra, B abre Serviços — e o catálogo **de A** aparece na tela de B
  enquanto o refetch está em voo.
  ⚠️ **Pré-existente e não agravado pela 0011:** num refetch que falha, o react-query mantém
  `state.data` tanto durante o `pending` das re-tentativas quanto depois do erro, então a janela de
  exposição encurtou ou empatou. Mas é a invariante 1, e merece spec própria.
  Duas saídas a avaliar: `queryClient.clear()` na troca de sessão (simples, perde cache legítimo)
  × `tenantId` nas chaves (correto por construção, mexe em 9 hooks).
  Achado **A1** do `invariantes-guard` da `core/0011`. Eixo: painel. Custo: médio.
  **Feito na spec `core/0014-cache-isolado-por-sessao-do-painel`**, por limpeza na fronteira
  (`lib/sessao.ts`), e **não** por `tenantId` nas chaves. Motivos: não há `tenantId` depois de um
  F5 (`UserPublic` não o traz), e com escopo por chave o dado de A continuaria na memória.
  🔧 **Correção de rumo que este item errava:** "`queryClient.clear()` na troca" **não basta**, e
  estava errado duas vezes:
  (a) `clear()` remove também a chave `["auth","me"]` e desliga o `meQuery` do `AuthProvider`;
  (b) limpar o cache **não cancela mutações**. O upload de logo de A, terminando depois do login
  de B, gravava a personalização de A no cache de B pelo `onSuccess`.
  O (b) foi o NO-GO da 1ª rodada dos dois validadores e virou uma **época de sessão** no `api.ts`,
  que descarta toda resposta que volta numa sessão diferente da que a pediu.

## O. Levantado em 2026-08-19 (rascunho da `core/0012` — o combobox)

- 🧊 **67.** **A lista de países do `TelefoneInput` é curada por limitação.**
  `apps/agendar/src/components/TelefoneInput.tsx:19-32` tem **12 países**, e o comentário da
  linha 18 declara o corte ("lista curada dos países mais comuns"). É o gêmeo do **#20**: fonte
  de dados, não componente — e a 0012 o deixou **fora de propósito** (decisão **D8**).
  🔴 O motivo de estar separado é a **invariante 3**: cada país carrega `digitos: number[]`
  (linha 15), e `emitir` (linha 73) só produz E.164 quando o comprimento nacional bate — é essa
  tabela que mantém de pé o `ConfirmarReservaInput.telefone` numa superfície **pública e
  anônima**. Expandir para 200+ DDIs é importar dados de validação, não acrescentar `<option>`;
  errar recusa telefone válido ou aceita lixo.
  Depende do combobox (a 0012 destrava), como o #20 **não** dependia. Eixo: agendar. Custo: médio.
- ✅ **68.** *(spec `core/0042`, testada no browser e mergeada em `staging` em 2026-11-13)* **Nenhum campo do `painel` tem nome acessível programático.**
  `apps/painel/src/components/campos.tsx:23` renderiza `<label>` **sem `htmlFor`** e sem envolver
  o campo — o rótulo é texto solto ao lado do input. Vale para todo `Campo` do painel, não só
  para os seletores. `AgendaPage.tsx:210` repete o padrão com um `<label>` cru.
  Conserto pequeno (gerar/receber `id` no `Campo` e casar `htmlFor`), mas toca **toda** tela do
  painel, e por isso ficou fora da 0012 — que só garantiu que o combobox **aceita `id`**, para
  não precisar mexer no componente duas vezes. Eixo: painel. Custo: baixo.
- ☑ **69.** **Feito na spec `modules/agendamento/0020-validacao-no-cliente-do-agendar`.** Das duas
  saídas, a spec seguiu a mais completa: **implementar** a validação e depois corrigir a frase
  para descrever o que passou a existir.
  - A camada `lib/api` envia `XInput.parse(input)` por construção, travada por gate estrutural.
  - A tela traduz o erro **por campo**, na ordem do formulário, e o form ganhou `noValidate`
    (decisão do Augusto).
  - `token` e `reservaId` passaram a ir escapados no path.

  🔴 **O `invariantes-guard` deu NO-GO e achou coisa pior que a frase.** O nome do consumidor
  aceitava quebra de linha, bidi e caracteres invisíveis, e ia em texto puro para o corpo de um
  e-mail cujo destino o **mesmo anônimo** escolhe. Isso permitia forjar linhas "do sistema"
  saindo do domínio do Aurea. O conserto: a regra do nome do estabelecimento (0016) foi extraída
  para `texto.ts` (`nomeExibivel`), e agora os **dois** nomes usam a mesma regra, decisão do
  Augusto.

  Entraram também:
  - o teto por destino das notificações deixou de ser contornável por maiúsculas e minúsculas
    do e-mail;
  - a correção do vetor real de troca de rota: não é `/`, é a barra invertida e o escape
    duplo.

  Texto original:
  ~~🔴 **O `CLAUDE.md` do `agendar` afirma uma garantia de invariante 3 que não existe.**~~
  `apps/agendar/CLAUDE.md:16` diz "Toda submissão passa por **validação forte (zod)** no cliente e
  no servidor". No cliente **não passa**: `grep -rn "\.parse(\|\.safeParse(" apps/agendar/src`
  devolve **zero**. `ConfirmarReservaInput` é importado só como **tipo**
  (`src/lib/api/agendamento.ts:2,74`), e a única guarda antes do `POST` é `if (!telefone)`
  (`src/pages/AgendarPage.tsx:154`).
  A barreira real existe e está correta — `ConfirmarReservaInput.parse(req.body)` em
  `apps/api/src/modules/agendamento/publicRoutes.ts:127`, com rate-limit e entitlement **antes**
  (`:122-124`). O problema é o documento: ele descreve os cuidados da superfície pública e
  **mente sobre a metade cliente**, então quem confia nele planeja com uma rede que não existe.
  ⚠️ Duas saídas, e a escolha não é óbvia: corrigir a frase (barato, honesto) ou **implementar** o
  parse no cliente (mais caro, e a mensagem de erro do servidor hoje é genérica —
  `errorHandler.ts:16-23` devolve "Dados inválidos." sem apontar campo, então validar no cliente
  também melhoraria o retorno ao consumidor-final).
  Levantado pelo `invariantes-guard` da `core/0012`, que precisou verificar a premissa para julgar
  a migração do `TelefoneInput`. Eixo: agendar. Custo: baixo (frase) ou médio (parse).
- 🧊 **70.** **O `Combobox` não funciona dentro de um `BottomSheet`, e isso está só num docstring.**
  `packages/ui/src/bottom-sheet.tsx:76-78` usa `translate-y-0`/`translate-y-full` para animar — e
  um `transform` não-`none` **cria containing block para `position: fixed`**, então o painel
  `fixed inset-0` do combobox resolveria contra a caixa do sheet em vez do viewport (e sairia da
  tela junto com ele nos 300ms de saída). E `:96` é `overflow-y-auto`, que **clipa** o popover
  ancorado. As duas geometrias quebram.
  ✅ **Custo zero hoje:** nenhum dos 5 sites migrados está dentro de um sheet — `ConflitosExpedienteSheet`
  e `ReservaDetalheSheet` não têm seletor nenhum. Por isso a 0012 declarou não-suportado em vez de
  importar `createPortal`, que reabriria z-index, foco e propagação de `Esc`.
  ⚠️ Mas é uma mina: a próxima tela que puser um seletor dentro de um sheet vai encontrar um bug
  de posicionamento sem causa óbvia, e a única defesa é um comentário. Saída provável: portal no
  `Combobox`, ou um gate spec que reprove o import de `Combobox` nos arquivos `*Sheet.tsx`.
  Achado do `spec-critique` da `core/0012`. Eixo: ui. Custo: médio.
- 🧊 **71.** **A 0012 consertou o filtro da lista de profissionais e deixou o *browse* como estava.**
  Os dois lugares onde a lista é realmente **percorrida** continuam sem busca e sem paginação:
  `apps/painel/src/pages/agendamento/ProfissionaisPage.tsx:135-160` (a tela que **gerencia**, com
  um painel de checkboxes de serviços por linha) e `apps/agendar/src/pages/AgendarPage.tsx:299-312`
  (a lista **pública**, um `<ul>` de botões).
  ⚠️ É a mesma lista e a mesma propriedade que justificou o **C1** da 0012 — e o critério nunca foi
  aplicado nesses dois. Se o número de profissionais crescer, é aqui que dói primeiro, não nos
  seletores. ℹ️ Sinal de escala a considerar junto: `apps/painel/src/lib/coresProfissional.ts:22-32`
  tem paleta **fixa de 8 cores** com `PALETA[hash(id) % 8]`, então acima de 8 profissionais a
  distinção visual da agenda colide por construção.
  Achado do `spec-critique` da `core/0012`. Eixo: painel + agendar. Custo: médio.
- ✅ **72.** *(spec `core/0043`, testada no browser e mergeada em `staging` em 2026-11-13)* **Agir sobre a assinatura pela área administrativa.** Hoje o caminho de operação para
  "o lojista ligou dizendo que perdeu o acesso" é um **script** (`pnpm --filter @aurea/api
  ressincronizar <slug>`), rodado por SSH na máquina da api. Isso é o `psql` da operação que a
  0008 aboliu, com outro nome — e o incidente que ele atende é recorrente e voltado ao cliente,
  não provisionamento.
  ⚠️ A 0008 proíbe o admin de escrever em `Subscription`, mas o **motivo** registrado lá
  (`0008/spec.md:218-220`) é *"escrever nela por fora cria um segundo dono do estado que o próximo
  webhook sobrescreve"* — e esse motivo **se inverte** numa ressincronização, que não cria segundo
  dono: ela reafirma que o dono é o Stripe. Ou seja, a porta não está fechada, está **sem desenho**
  (a própria 0008 diz "precisa de desenho próprio").
  ℹ️ E a metade barata é só **leitura**: expor `reconciliadoEm` e a idade do ledger na projeção
  **L2** do detalhe do tenant não esbarra em proibição nenhuma — o `routes.gate.spec.ts` só barra
  `update|create|upsert|delete`. Hoje o operador não tem como ver que um tenant está
  dessincronizado sem abrir o terminal.
  Levantado pelo `invariantes-guard` da `core/0013`. Eixo: core + admin. Custo: médio.
- ✅ **73.** **Ninguém avisa a SeabraTech quando um pagante está prestes a cair.** A 0013 fez o
  sistema **corrigir** a dessincronia sozinho e **registrar** o silêncio do webhook na linha de log
  de cada rodada — mas log é coisa que alguém precisa estar olhando. Não há notificação quando o
  ramo `silencio` acende repetidamente, quando `erros` cresce, ou quando uma assinatura fica presa
  em `customer_divergente`/`sub_de_outra_linha` (que são estados que **exigem** intervenção humana
  e não se resolvem sozinhos).
  ⚠️ O destinatário aqui é a **SeabraTech**, não o lojista — é falha nossa de infraestrutura, e
  avisar o cliente sobre ela seria transferir a ele um problema que não é dele.
  Esperar o volume real de "suspeitas" antes de desenhar: com 4 tenants, um alarme é ruído.
  Registrado na `core/0013` §Notificações. Eixo: core. Custo: baixo.
  → ✅ **core/0035** (2026-10-11): `AlertarOperacaoService` → `ALERTA_OPERACAO_EMAIL`, com dedupe de 24 h por
  chave, só para o que exige gente: contestação, recusa por divergência (webhook e reconciliação), pausa que
  não convergiu, silêncio do webhook, rodada com ≥ 3 erros ou que esgotou as tentativas.

## P. Levantado em 2026-09-24 (cache isolado por sessão — spec `core/0014`)

- ☑ **74.** 🔴 **Troca de sessão em outra aba mistura dois tenants na mesma tela.**
  **Feito na spec `core/0017-sessao-sincronizada-entre-abas`**: toda troca local transmite num
  `BroadcastChannel` e a aba que recebe troca também, sem retransmitir. No foco, o `me` é
  revalidado (`"always"`), e **toda** subida de época remonta a árvore. Isso fecha também a lacuna
  da 0014, em que uma troca detectada por `buscarSessao` não remontava.
  🔧 Correção de rumo que este item errava: "refazer o `me`" não basta no caso de **sair**, porque o
  `me` volta `401` e o react-query mantém o `data` de A. A aba que recebe grava o usuário da
  mensagem (validado por zod), e `buscarSessao` passou a tratar `401` como sessão `null`.
  ⚠️ O que o cliente não fecha (a janela de milissegundos do próprio aviso, dois logins
  simultâneos) virou o **#79**. Texto original: O cookie é
  compartilhado entre abas e a 0014 isola **por aba**. Se a aba 2 sai e entra como B, a aba 1
  continua com o cabeçalho e o `tenant` de A (o `me` tem `staleTime: Infinity`), mas toda busca
  nova volta com os dados de B. Com isso as mensagens de WhatsApp aos clientes de B saem com o
  **nome do estabelecimento de A** (`ReservaDetalheSheet.tsx:28,36`), e as mutações da aba 1 gravam
  no tenant de B.
  ⚠️ A porta já está pronta: `buscarSessao` (`lib/sessao.ts`) trata um `me` que volta com outro
  `id` como troca de sessão e limpa. O que falta é **alguém refazer o `me`** quando a sessão muda
  em outra aba: `BroadcastChannel` no `aplicarSessao`, ou revalidar no foco. O gate da 0014 obriga
  a passar por `lib/sessao.ts`. Eixo: painel. Custo: baixo.
- ✅ **75.** *(spec `core/0038`, 2026-11-10: o `sair` só limpa a tela se o logout voltou; se falhou, a pessoa continua logada com o toast "Não foi possível sair agora…")* **Logout que falha deixa o cookie de A no navegador, sem aviso.** Se o
  `POST /auth/logout` cai (rede ou túnel fora), o `sair()` limpa tudo localmente e manda para o
  login. A pessoa acha que saiu, mas o cookie `httpOnly` de A continua válido: o próximo a dar F5
  cai no painel inteiro de A. Não é cache, é o `sair()` engolir o erro no `finally`.
  Saídas a avaliar: avisar e oferecer "tentar de novo", ou expirar o cookie pelo cliente (não dá:
  ele é `httpOnly`). Achado A3 do `invariantes-guard` da 0014. Eixo: painel (+ api?). Custo: baixo.
  ℹ️ **Com a `core/0017`**, o `sair` que falha também avisa as outras abas, e elas vão para o
  `/login`. As abas ficam coerentes entre si, mas o cookie de A continua válido: o defeito é o
  mesmo.

## Q. Levantado em 2026-09-24 (cor branca monocromática — spec `core/0015`)

- ✅ **76.** *(spec `core/0042`, testada no browser e mergeada em `staging` em 2026-11-13)* **`primaria-200`, `-800` e `-900` não existem no preset, e as classes falham em
  silêncio.** A rampa só define `50/100/400/500/600` (`packages/config/tailwind/preset.js`), mas o
  código usa `border-primaria-200` (4×), `text-primaria-800` (1×) e `text-primaria-900` (3×). O
  Tailwind não gera regra nenhuma para eles: a borda cai no cinza padrão e o texto herda a cor do
  pai. Não caem no índigo, então ninguém notou. É a mesma família de falha silenciosa do **#27**
  (os `/50`). Saída: estender a rampa (e `VARS_RAMPA`) ou trocar esses usos por shades que existem.
  Achado 5 do `critique.md` da 0015. Eixo: ui + config + painel. Custo: baixo.

## R. Levantado em 2026-09-24 (alterar o nome do estabelecimento — spec `core/0016`)

- ◐ **77.** *(a ✅ na `core/0040`, mergeada em staging em 2026-11-13; b ☐)* **Exibir o histórico de nomes.** A 0016 grava toda alteração em
  `historico_nome_estabelecimento` (append-only, com autor e data), mas ninguém o vê: nem o
  lojista, nem a SeabraTech sem `psql`/`/db-query`. Duas saídas, e elas não são equivalentes:
  **(a)** para o lojista, uma lista na tela do nome, que é leitura do PRÓPRIO tenant, sem exceção
  nenhuma; **(b)** na área administrativa, que é uma **sexta leitura cross-tenant** e portanto
  decisão de spec, porque a lista fechada da 0008 é travada pelo `routes.gate.spec.ts`. O gatilho
  para (b) é o primeiro caso de nome imitando outro estabelecimento (R1 da 0016). Eixo: core
  (+ admin). Custo: baixo (a) / médio (b).
  ✅ **(a) entregue na `core/0040`:** "Alterações do nome" na tela Conta, só para o dono. **(b) continua ☐**, com o
  mesmo gatilho.
- ✅ **78.** *(spec `core/0040`, testada no browser e mergeada em staging em 2026-11-13)* **A tela de conta.** O nome ficou num card da Personalização (D1 da 0016), que mora
  atrás do paywall: um lojista com a assinatura vencida não renomeia pela tela, embora a rota
  (`/estabelecimento`, core) aceite. Se isso incomodar, ou quando surgir um segundo dado de conta
  (e-mail de contato, trocar a senha logado, o #41), o lugar certo é uma tela "Conta" fora do
  paywall, ao lado da de Assinatura. Eixo: painel. Custo: baixo.
  ℹ️ **A tela existe desde a `core/0021`** (`/conta`, pelo cabeçalho, com a troca de senha). O card do
  nome foi para lá na `core/0040`.

## S. Levantado em 2026-09-24 (sessão sincronizada entre abas — spec `core/0017`)

- ✅ **79.** *(spec `core/0018`, mergeada em `staging`)* 🔴 **O servidor não confere a sessão em que a aba acredita.** A 0017 sincroniza as
  abas pelo cliente, mas o cookie muda **antes** de o aviso chegar. Três janelas sobram, todas com
  a mesma causa: (a) os milissegundos entre o `Set-Cookie` numa aba e a mensagem na outra; (b) o
  aviso perdido, em que o foco dispara o `me` e as outras queries juntos e, por uma ida e volta, a
  tela de A convive com o cookie de B; (c) dois logins quase simultâneos, com as mensagens
  chegando fora da ordem dos cookies. Em todas, uma mutação decidida olhando a tela de A sai com
  o cookie de B, e uma ação que não depende de `id` (salvar a Configuração ou a Personalização,
  criar um serviço) grava valores de A no tenant de B. **É invariante 1.** Nenhum mecanismo do
  cliente fecha isso, porque o cookie não avisa quando muda.
  O fechamento por construção é o servidor conferir a sessão esperada: a aba manda o `userId` em
  que acredita (por exemplo, um header em toda requisição do `api.ts`) e a api recusa com `409`
  quando ele diverge de `req.user`. O painel trata o `409` como troca de sessão, pela porta de
  `lib/sessao.ts`. Exige ao menos duas pessoas no mesmo navegador, ou um aviso perdido somado a
  um clique em menos de uma ida e volta. R1/R4/R5/R6 da spec 0017. Eixo: core (api + painel).
  Custo: médio.


## T. Levantado em 2026-09-24 (teto da janela — spec `modules/agendamento/0019`)

- ✅ **80.** *(spec `core/0042`, testada no browser e mergeada em `staging` em 2026-11-13)* **Antecedência mínima que engole a máxima deixa a agenda vazia sem aviso.** Com
  `antecedenciaMinHoras` ≥ `antecedenciaMaxDias × 24`, nenhum horário cabe na janela e o `agendar`
  mostra a agenda vazia. O contrato não cruza os campos, e a `PreviaCalendario` não ajuda: ela
  ignora a antecedência e fica em outra aba. Hoje o dano é só para o próprio lojista. A saída é
  um `superRefine` no `AgendamentoConfigInput`, com mensagem, mais a mesma regra no
  `erroDaConfig` do painel. Eixo: contracts + painel. Custo: baixo.
- ✅ **81.** *(spec `modules/agendamento/0021`, mergeada em `staging`)* **Outros inteiros sem teto no módulo viram 500.** Mesma classe da 0019, fora da tela de
  Configuração: `ServicoInput.duracaoMin`, `bufferMin` e `valorCentavos`, entre outros, são
  `z.number().int()` sem `.max()`, e acima de 2³¹ estouram o `Int` do Prisma como `500`. O
  `bufferMin` do serviço também **contorna** o `MAX_BUFFER_MIN` da config. O conserto deve reusar
  as constantes da 0019. Varrer o contrato inteiro por `int()` sem `max`. Eixo: contracts + api.
  Custo: baixo.
- ✅ **82.** *(spec `modules/agendamento/0021`, mergeada em `staging`)* 🔴 **`DataISO` aceita data impossível na superfície pública.** `2026-13-01` casa com o
  regex. A largura da janela vira `NaN`, escapa do `JANELA_MAX_DIAS` (`NaN > 62` é falso), e a
  data inválida segue até o Prisma, provavelmente como `500` numa rota **anônima** (não conferido
  contra o banco). É invariante 3 (validação forte). Conserto: `refine` com `DateTime.fromISO(…)
  .isValid` no `DataISO`. Achado O-1 do `invariantes-guard` da 0019. Eixo: contracts + api.
  Custo: baixo.
- ✅ **83.** *(spec `modules/agendamento/0021`, mergeada em `staging`)* **Expediente com faixas sobrepostas e `duracaoMin = 1` infla a resposta pública.** O
  expediente aceita faixas que se sobrepõem, e um serviço de 1 minuto, somado a elas, faz uma
  consulta pública de 62 dias devolver centenas de milhares de slots. Não é vazamento, é custo e
  anti-abuso na superfície pública. Conserto: recusar sobreposição no `DisponibilidadeInput` e/ou
  pôr um piso realista em `duracaoMin`. Achado O-2 do `invariantes-guard` da 0019. Eixo:
  contracts + api. Custo: baixo.


## U. Levantado em 2026-09-24 (validação no cliente do `agendar` — spec `modules/agendamento/0020`)

> Numeração a partir do **84**: o #79 (0017) e os #80–#83 (0019) nasceram em branches ainda não
> mergeadas.

- ✅ **84.** *(spec `modules/agendamento/0021`, mergeada em `staging`)* **O `token` do self-service não é validado no formato real.** Ele é base64url de tamanho
  fixo (`tokens.ts`), mas o `TokenParam` da rota pública aceita qualquer coisa de 10 a 200
  caracteres, e o `agendar` busca sem conferir nada. Depois da 0020 o escape já fecha a troca de
  rota. Validar o formato exato na borda (api) e antes da busca (agendar) economiza consulta e
  fecha a família de vetores. Achado O2 do `invariantes-guard` da 0020. Eixo: api + agendar.
  Custo: baixo.
- ✅ **85.** *(spec `modules/agendamento/0021`, mergeada em `staging`)* **Uma URL no nome do consumidor vai para o corpo do e-mail.** O `nomeExibivel` recusa
  quebra de linha, controles e bidi, mas `"Clique em https://golpe.example"` cabe numa linha só,
  sem caractere proibido nenhum, e sai num e-mail do domínio do Aurea para o endereço que o mesmo
  anônimo escolheu. É phishing de baixo esforço com o nosso remetente. Saídas: recusar esquema de
  URL no nome, ou tirar o nome do consumidor do corpo do e-mail que vai para ele mesmo. Achado O3
  do `invariantes-guard` da 0020. Eixo: contracts + api. Custo: baixo.
- ✅ **86.** *(spec `core/0042`, testada no browser e mergeada em `staging` em 2026-11-13)* **Nomes gravados antes da 0020 podem ter bidi.** A regra nova vale para a escrita, e a
  leitura continua tolerante, que é a decisão certa. Mas um nome antigo com `U+202E` ainda
  inverte o texto no painel e nas mensagens de WhatsApp. Isolar a renderização com `<bdi>`
  (painel) e/ou limpar na montagem da mensagem. Achado O4 do `invariantes-guard` da 0020. Eixo:
  painel. Custo: baixo.


## V. Levantado em 2026-09-24 (pedido do Augusto — "tipos" que complementam o serviço)

- ✅ **87.** **Tipos (opções) que complementam o serviço.** → **spec `agendamento/0025`** (mergeada em staging). Preço **e** duração entraram juntos. Resíduos na seção AB. O estabelecimento anexa a um serviço
  um ou mais **tipos** com seus **valores**, e o cliente escolhe na hora de agendar. Exemplo:
  "Pintar o cabelo" ganha o tipo "Cor", com os valores "Loiro", "Castanho" e "Ruivo".
  - **Configurável por tipo:** **obrigatório** ou opcional; seleção **individual** (um valor) ou
    **múltipla** (vários valores).
  - **Imutável depois de confirmada a reserva:** nem o cliente (self-service por token) nem o
    estabelecimento (painel) editam a escolha. O reagendamento preserva o que foi escolhido.
  - **A reserva guarda uma cópia:** nome do tipo e dos valores congelados na reserva, para que
    renomear ou remover um valor no catálogo não reescreva o que já foi agendado.
  - **Onde aparece:** cadastro do serviço (painel), fluxo e carrinho do `agendar`, detalhe da
    reserva no painel, confirmação por e-mail e mensagem `wa.me`.
  - **Invariantes:** tipos e valores sempre com `tenantId`. Na rota pública, a api confere que
    cada valor pertence ao serviço escolhido e ao tenant, aplica obrigatório/individual e põe teto
    na quantidade de valores por reserva (invariante 3).
  - **Preço e duração (decidido em 2026-09-24):** cada valor pode somar um acréscimo de **preço**
    e de **duração** ao serviço (ex.: "Loiro" +R$ 40 e +30 min). O acréscimo de duração é
    "se possível": entra no cálculo de slots, no carrinho sem sobreposição da 0022 e no
    reagendamento. Se a spec mostrar que o custo é alto demais, ele sai para uma segunda etapa e
    o preço entra primeiro. O acréscimo também é congelado na reserva.
  - **Tipos reaproveitáveis (decidido em 2026-09-24):** o tipo é cadastrado uma vez no
    estabelecimento (ex.: "Cor") e vinculado a vários serviços. Obrigatório e individual/múltiplo
    ficam no **vínculo** com cada serviço ou no próprio tipo; a spec decide.
  Eixo: module:agendamento (contracts + api + painel + agendar). Custo: médio/alto.


## W. Levantado em 2026-09-24 (carrinho sem horários sobrepostos — spec `modules/agendamento/0022`)

> Numeração a partir do **93**. Os resíduos da 0021, nascidos no mesmo dia em outra branch, foram
> renumerados para #96–#101 (seção X) no merge.

- ✅ **93.** *(spec `modules/agendamento/0026`, mergeada em `staging`)* **O `ReagendarPicker` do painel não apaga os horários que colidem com a própria
  reserva.** Desde a 0022 o servidor recusa com `409 ITEM_CONFLITA_NA_RESERVA` e o toast explica,
  mas o lojista só descobre depois de clicar. Apagar antes, como o agendar faz no carrinho. Eixo:
  painel. Custo: baixo.
- ✅ **94.** *(spec `modules/agendamento/0049`, mergeada em `staging`)* **Atendimento simultâneo legítimo não cabe mais pelo link.** Manicure e pedicure ao
  mesmo tempo, ou dois filhos cortando o cabelo no mesmo horário, passam a ser recusados (0022,
  R1). Se algum lojista precisar, uma flag por tenant no molde de `permiteServicosRepetidos`. Eixo:
  contracts + api + painel + agendar. Custo: médio.
- ✅ **95.** *(spec `modules/agendamento/0027`, mergeada em `staging`)* **Corrida no reagendamento de itens da mesma reserva.** As travas são por profissional
  e instante, então dois operadores movendo ao mesmo tempo dois itens da mesma reserva, com
  profissionais diferentes, podem gravar uma sobreposição (0022, R3). Reler os itens dentro da
  seção crítica, ou travar a reserva. Eixo: api. Custo: baixo.


## X. Levantado em 2026-09-24 (endurecimento da superfície pública — spec `modules/agendamento/0021`)

> Numeração a partir do **96**: o #87 (seção V, "tipos") e os #93–#95 (seção W, 0022) nasceram
> em outras branches no mesmo dia.

- 🧊 **96.** **Texto do lojista no e-mail de outra pessoa.** A 0021 tirou do e-mail tudo o que o
  anônimo escreve (#85), mas o nome do estabelecimento (no **assunto** e na abertura) e os nomes de
  serviço e de profissional continuam indo. O cadastro é self-service: um golpista confirma o
  próprio e-mail, dá ao estabelecimento o nome "Clique em https://golpe.example" e reserva no
  próprio link com o e-mail da vítima. É um autor identificado e suspensível, não um anônimo.
  Saídas: confirmar o e-mail de destino antes de enviar, ou teto de envios por destino (ver #98).
  Achado A1 do `invariantes-guard` da 0021. Eixo: core + agendamento. Custo: médio.
- ✅ **97.** *(spec `core/0019`, mergeada em `staging`)* **Paginação da área administrativa sem teto.** `pagina` (`core/admin.ts:82`) é
  `z.coerce.number().int().positive()` sem `.max()`, e vira `skip = (pagina - 1) × porPagina` no
  Prisma. Mesma classe do #81, achada na varredura da 0021. Só o super-admin chega lá. Eixo:
  contracts (core). Custo: baixo.
- 🧊 **98.** **Confirmação de reserva para endereço de terceiros, sem teto por destino.** Um anônimo
  pode mandar confirmações para o e-mail de outra pessoa, limitado só pelo rate-limit e pelos holds
  por IP. Depois da 0021 o conteúdo é fixo, mas não há um teto por destino como o do onboarding
  (`EnviarEmailService`). Achado O3 do `invariantes-guard` da 0021. Eixo: api. Custo: baixo.
- 🧊 **99.** **Bloqueios sem filtro de data no motor.** `CalcularSlotsService` lê **todos** os
  bloqueios do profissional e do estabelecimento, sem recortar à janela, e o `gerarSlots` checa
  `O(slots × ocupados)`. Só o lojista controla o volume, mas cada consulta pública paga o custo.
  Achado O1 do `invariantes-guard` da 0021. Eixo: api. Custo: baixo.
- ✅ **100.** *(spec `core/0042`, testada no browser e mergeada em `staging` em 2026-11-13)* **Primeiro nome do consumidor no texto do WhatsApp.** `mensagensWhatsApp.ts` põe a
  primeira palavra do nome no texto pré-preenchido que o lojista envia do próprio número ("Olá,
  https://golpe.example"). Há revisão humana e não passa pela nossa infra. Junto do #86. Achado O2
  do `invariantes-guard` da 0021. Eixo: painel. Custo: baixo.
- ✅ **101.** *(spec `agendamento/0051`, testada no browser e mergeada em `staging` em 2026-11-13)* **O `agendar` pede a janela de horários em UTC.** `janela()` (`useAgendamento.ts:9-15`)
  usa `toISOString()`: depois das 21h no Brasil, o primeiro dia pedido já é o de amanhã, e a chave
  da query não inclui as datas (a janela congela até um refetch). Não é segurança. Eixo: agendar.
  Custo: baixo.


## Y. Levantado em 2026-09-24 (sessão esperada conferida no servidor — spec `core/0018`)

> Numeração a partir do **102**: nenhuma branch aberta além desta (`git branch --no-merged staging`).

- 🧊 **102.** **O `logout` de uma aba "velha" desloga quem entrou em outra.** Uma aba que ainda
  mostra A, com o cookie já de B, apaga o cookie de B ao clicar em Sair: o `POST /auth/logout` não
  passa por `ensureAuthenticated` (precisa funcionar com o token vencido) e não confere a sessão
  esperada. Não grava dado de tenant; é incômodo, não vazamento. Saída: conferir o header contra o
  `sub` do cookie (sem exigir sessão válida) e, na divergência, não apagar e reconciliar. Eixo: api
  + painel. Custo: baixo.
- 🧊 **103.** **Mutação pausada offline sai depois com o header do momento.** Com `networkMode:
  "online"`, uma mutação disparada sem rede sai só na volta, carimbada com a sessão da tela
  **daquele** momento. Se a tela tiver trocado nesse meio-tempo, a época descarta a resposta, mas a
  escrita sai com o header novo. Saída: carimbar a sessão na hora do `mutate` (e não na saída) ou
  descartar as mutações pausadas na troca. R5 da 0018. Eixo: painel. Custo: baixo.
- 🧊 **104.** **A ausência do header é aceita para sempre.** É o que mantém as abas abertas antes do
  deploy e as integrações por bearer funcionando (C3 da 0018), mas um painel com defeito que parasse
  de mandar o header voltaria às janelas da 0017 em silêncio. Quando as abas antigas tiverem saído,
  a api pode exigir o header de requisições vindas da origem do painel (`Origin` em `CORS_ORIGINS`,
  com cookie). Eixo: api. Custo: baixo.


## Z. Levantado em 2026-09-24 (acesso do consumidor por código — spec `modules/agendamento/0023`)

> Numeração a partir do **105**: nenhuma branch aberta além desta (`git branch --no-merged staging`).

- ☐ **105.** **Domínio próprio do `agendar` × cookie da sessão do consumidor.** O cookie
  `aurea.consumidor` é `SameSite=Lax`, host-only na api e com `path` do estabelecimento. Isso exige
  `agendar` e api no mesmo site, e a api servida na raiz do host. Um domínio próprio por
  estabelecimento, ou um proxy com prefixo (`/api`), quebra a sessão em silêncio. Um subdomínio
  irmão controlado por terceiros também poderia plantar um cookie (cookie tossing). **Checklist de
  deploy:** origem do `agendar` em `CORS_ORIGINS` e api na raiz. R1 da 0023. Eixo: infra + api.
- ✅ **106.** **Teto absoluto da sessão do consumidor.** → 180 dias na **0024** (C12). Renovada no uso, ela não tem fim enquanto
  for usada. Um teto (ex.: 180 dias) fecha aparelho esquecido. R3 da 0023. Eixo: api. Custo: baixo.
- ▶ **107.** **"Sair de todos os aparelhos" e sessão anterior órfã.** A **0024** fez o "Sair"
  encerrar todas as sessões do consumidor no estabelecimento (C14); falta a lista de aparelhos
  (sair de um só) — ver #116. Entrar de novo não revoga a
  sessão anterior (fica válida por 30 dias). R4 e N9 da 0023. Eixo: api + agendar. Custo: baixo.
- ✅ **108.** (`agendamento/0041`: suspender ou reativar pelo admin apaga as sessões, na transação da alavanca, por porta do núcleo) **Apagar as sessões do consumidor quando o estabelecimento é suspenso.** Hoje elas
  ficam inertes e voltam a valer se ele for reativado dentro dos 30 dias (igual ao JWT do painel).
  R6 da 0023. Eixo: api (alavanca do admin). Custo: baixo.
- ✅ **109.** (`agendamento/0041`: `POST /consumidor/excluir` + "Excluir minha conta" em Minhas reservas; apaga cadastro, sessões e código, nunca as reservas) **Excluir a conta do consumidor (LGPD).** Não existe como apagar o cadastro, o nome e
  o telefone lembrados. Eixo: api + agendar. Custo: médio.
- 🧊 **110.** **Teto global de e-mail transacional no onboarding.** O `POST /onboarding` só tem
  limite por IP: com IPs rotativos, manda e-mails a endereços aleatórios (reputação do remetente).
  É a brecha que o invariantes-guard da 0023 achou no código de acesso (S1), que já existia lá.
  Eixo: core. Custo: baixo.
- ✅ **111.** **`LogCanal` imprime código e links em claro.** Com `EMAIL_TRANSPORTE` ausente, o
  padrão é `log`, que escreve o conteúdo do e-mail no log — código de acesso, link de redefinição
  de senha. Recusar `log` com `NODE_ENV=production`. Achado lateral do guard da 0023. Eixo: api.
  Custo: baixo.
  → ✅ **core/0034** (2026-10-10): o `schemaEnv` recusa o boot com `NODE_ENV=production` e transporte ≠ `ses` (o
  `ethereal` também — loga a URL do e-mail); o aviso do `server.ts` saiu. `NODE_ENV` esquecido é o R-2.
- ✅ **112.** **Para a 0024 (minhas reservas).** → (a) e-mail gravado em minúsculas + backfill +
  índice `(tenantId, consumidorEmail)`; (b) força bruta reavaliada (R1 da 0024): os tetos bastam,
  com o "Sair" de todos os aparelhos. (a) `ConfirmarReservaInput.email` só apara, não
  põe em minúsculas: as reservas anônimas antigas guardam o e-mail com a caixa de quem digitou —
  comparar sem caixa, ou normalizar na escrita e fazer backfill. Não há índice por e-mail em
  `Reserva`. (b) Reavaliar a força bruta: na 0023 ela não dá nada ao atacante (~10⁻⁵ por vítima
  por dia); com o histórico, passa a dar. R8 da 0023. Eixo: api + contracts.
- 🧊 **113.** **O limite em voo do pedido de código é por processo.** Com mais de uma instância da
  api, ele multiplica. E, se o log `[consumidor:codigo:descartado]` aparecer na prática, reservar
  vagas para quem já é consumidor. Eixo: api. Custo: baixo.


## AA. Levantado em 2026-09-24 (minhas reservas — spec `modules/agendamento/0024`)

> Numeração a partir do **114**: nenhuma branch aberta além desta (`git branch --no-merged staging`).

- 🧊 **114.** **Alarme da força bruta do código.** Contar na plataforma a taxa de
  `CODIGO_INVALIDO` e os códigos criados com envio barrado pelo teto por destino (a vítima não
  recebe o aviso). Observabilidade, sem bloquear. R1 da 0024. Eixo: api. Custo: baixo.
- 🧊 **115.** **Janela deslizante no teto de entradas erradas por e-mail.** A janela fixa do
  `incrementarPorIp` deixa 20 palpites em rajada na virada (pior dia 2×10⁻⁵ em vez de 10⁻⁵). R1
  da 0024. Eixo: api. Custo: baixo.
- 🧊 **116.** **Lista de aparelhos do consumidor.** Ver as sessões ativas e sair de uma só (o resto
  do #107). Eixo: api + agendar. Custo: médio.
- 🧊 **117.** **Validade do token da reserva.** O token do self-service não expira, e abrir uma
  reserva por "Minhas reservas" deixa `/:slug/reserva/:token` no histórico do navegador, que o
  Sair não apaga. Saída: expirar o token N dias depois do fim. S6/R6 da 0024. Eixo: api.
  Custo: médio (e-mails antigos param de abrir).
- ✅ **118.** **Checklist de deploy da 0024.** Rodar de novo o backfill do e-mail depois que o
  código novo estiver no ar (idempotente) — reservas confirmadas pelo código antigo na janela
  guardariam a caixa. O `CREATE INDEX` sem `CONCURRENTLY` trava escritas em
  `agendamento_reservas` durante a criação. R4 da 0024. Eixo: infra.
  ➕ **Fatia 1b (2026-10-12), para o mesmo checklist:** configurar `SUPORTE_EMAIL` e `ALERTA_OPERACAO_EMAIL` (a api
  não sobe em produção sem eles, core/0035); no Stripe, habilitar `charge.dispute.created` no endpoint de **Billing**
  (core/0035), "Manage failed payments" → **cancelar a assinatura** quando as retentativas falharem (R-4 da
  core/0036) e o Customer Portal cancelando **no fim do período** (R-2 da core/0036).
  → ✅ **core/0037** (mergeada em `staging` em 2026-11-10): o checklist virou o documento versionado [`deploy.md`](./deploy.md) (envs, Stripe, banco, ordem,
  passos por spec, operação, pendências — o R-50 da core/0034 está lá). Spec nova com passo de deploy acrescenta a
  linha no documento, não item aqui.
- 🧊 **119.** **E-mail reciclado pelo provedor.** O novo dono de um endereço vê 12 meses de
  reservas do anterior no estabelecimento (e, ao abrir, o nome e o telefone). Consequência da P3,
  aceita; registrar se aparecer. R7 da 0024.


## AB. Levantado em 2026-09-25 (tipos que complementam o serviço — spec `modules/agendamento/0025`)

> Numeração a partir do **120**: nenhuma branch aberta além desta (`git branch --no-merged staging`).

- 🧊 **120.** **FKs compostas `(id, tenantId)` nos tipos.** `ServicoTipo` e `OpcaoTipo` apontam
  para `Tipo` só por `id`. Nenhum caminho da aplicação cria um vínculo entre estabelecimentos
  (a contagem por `tenantId` barra antes), e as leituras filtram `tenantId` também nas relações,
  mas o banco não recusaria um. FK composta faz o banco garantir. A-I2 do invariantes-guard da
  0025. Eixo: api (migration). Custo: baixo.
- 🧊 **121.** **Épocas misturadas na reserva.** O nome do serviço é lido ao vivo e a escolha é
  congelada: uma reserva antiga de "Pintar" cujo serviço virou "Coloração" mostra "Coloração
  (Cor: Loiro)". Congelar também o nome do serviço no item resolve. Achado ⚪9 da critique da
  0025. Eixo: api. Custo: baixo.
- ✅ **122.** *(spec `agendamento/0052`, testada no browser e mergeada em `staging` em 2026-11-13)* **O hold resolve a escolha antes de saber se o serviço está ativo.** O motor
  resolve só depois do curto-circuito do serviço inativo, mas o hold resolve antes (lê o serviço
  e já valida). Quem conhece o uuid de um serviço inativo distingue "opção vinculada" (`409`) de
  "não vinculada" (`400`). Risco mínimo. A-S5 do guard da 0025. Eixo: api. Custo: baixo.
- ✅ **123.** *(spec `agendamento/0052`, testada no browser e mergeada em `staging` em 2026-11-13)* **A escolha em "Minhas reservas".** A lista mostra só os nomes dos serviços
  (`ReservaResumida`, `.strict()`); abrir a reserva mostra a escolha. Eixo: contracts + api +
  agendar. Custo: baixo.
- ☐ **124.** **Opção inativa e opção com desconto.** Hoje esconder uma opção é excluí-la (seguro,
  por causa da cópia na reserva), e o acréscimo não pode ser negativo. Nenhum dos dois foi pedido.
  Eixo: contracts + api + painel. Custo: baixo cada.
- ✅ **125.** *(spec `agendamento/0052`, testada no browser e mergeada em `staging` em 2026-11-13)* **Hold recusado por opção não aponta o item.** Com `OPCAO_*` no Finalizar, a tela diz
  "As opções deste serviço mudaram" e recarrega os serviços, mas o carrinho não marca qual item
  refazer. Raro (o lojista mudou os tipos no meio do agendamento). R2 da 0025. Eixo: api +
  agendar. Custo: baixo.
- ✅ **126.** **Ordem de deploy da 0025.** api → agendar → painel. Com o painel antes do agendar,
  um lojista marca um tipo obrigatório que o agendar antigo não oferece, e o serviço fica
  impossível de reservar (`OPCAO_OBRIGATORIA`). Eixo: infra.
  → ✅ **core/0037** (mergeada em `staging` em 2026-11-10): na seção 3 do [`deploy.md`](./deploy.md).
- 🧊 **127.** **A observação do cliente na página do link da reserva.** A observação (0025, C15) é
  texto livre de um anônimo, e a página da reserva a mostra a quem abrir o link — inclusive quem
  recebeu o e-mail de confirmação num endereço que o anônimo digitou. Não é classe nova (a mesma
  tela já mostra o nome digitado por ele), e o texto nunca vira link. Junto do #96/#98. G-3 do
  invariantes-guard da 0025. Eixo: agendamento. Custo: baixo.


## AC. Levantado em 2026-09-25 (teto na página da área administrativa — spec `core/0019`)

> Numeração a partir do **128**: nenhuma branch aberta com item acima do #127.

- ✅ **128.** *(spec `core/0043`, testada no browser e mergeada em `staging` em 2026-11-13)* **O `Paginacao` do admin não conhece o teto de página.** `ultima = ceil(total /
  porPagina)` (`apps/admin/src/components/Paginacao.tsx:14`); com mais de 200 mil linhas na trilha
  no padrão de 20 por página, o "Próxima" passa de `MAX_PAGINA_ADMIN` e recebe `400`. Distante (a
  trilha só cresce com escrita e autenticação de admin). Limitar `ultima` ao teto e avisar para
  filtrar. R1 da 0019. Eixo: admin. Custo: baixo.


## AD. Levantado em 2026-09-25 (corrida no reagendamento da mesma reserva — spec `modules/agendamento/0027`)

> Numeração a partir do **129**: o #128 nasceu na `fix/0019-teto-da-pagina-da-area-administrativa`,
> ainda aberta.

- ✅ **129.** *(absorvido pela spec `agendamento/0038`, mergeada em `staging` em 2026-10-10, testada no browser)* **Aviso de remarcação e lembretes de reserva cancelada.** Cancelar a reserva enquanto
  um reagendamento dela está no meio: o reagendar já leu `confirmada`, grava o horário (inofensivo
  para a ocupação) e depois o `aoReagendar` enfileira "remarcado" **e reprograma os lembretes**
  (`AgendarNotificacaoService.ts:43-46`), talvez depois de o `aoCancelar` tê-los removido. O worker
  não confere o status (`ProcessarNotificacaoService.ts:55-106`). Saída barata: o worker descartar
  lembrete e reagendamento de reserva que não esteja `confirmada`. R2 da 0027. Eixo: api. Custo:
  baixo.


## AE. Levantado em 2026-09-25 (todos os fusos — spec `modules/agendamento/0028`)

> Numeração a partir do **130**: o #128 e o #129 nasceram na `fix/0019-teto-da-pagina-da-area-administrativa`
> e na `fix/0027-corrida-no-reagendamento-da-mesma-reserva`, ainda abertas.

- ✅ **130.** *(spec `agendamento/0051`, testada no browser e mergeada em `staging` em 2026-11-13)* **`UTC` não aparece no seletor de fuso.** `Intl.supportedValuesOf("timeZone")` não lista
  `UTC` nem `Etc/*`, e o contrato aceitaria. Se algum lojista pedir, acrescentar à mão no topo do
  resto. Eixo: painel. Custo: baixo.
- ✅ **131.** *(spec `agendamento/0051`, testada no browser e mergeada em `staging` em 2026-11-13)* **Rótulos de fuso em PT-BR.** As zonas de fora do Brasil saem com a cidade do id IANA
  em inglês ("New York (América)", "Lisbon (Europa)"), e as 18 de três segmentos perdem a região do
  meio ("Salta (América)"). A busca acha pelo nome original e pelo id. De quebra: normalizar o fuso
  salvo para a forma canônica (`resolvedOptions().timeZone`) — hoje quem grava pela api pode mandar
  `america/sao_paulo`, que o motor aceita e o painel rotula como fallback. Eixo: painel (+ contracts).
  Custo: médio (tabela de nomes).

## AF. Levantado em 2026-09-25 (conta de recebimento — spec `core/0020`, fatia 18a)

> Numeração a partir do **132** (o #131 é o último da seção AE; nenhuma outra branch aberta).

- ✅ **132.** *(spec `core/0041`, testada no browser e mergeada em staging em 2026-11-13)* **Vincular uma conta Stripe que o lojista já tem.** A 0020 sempre cria uma conta nova pelo
  cadastro hospedado. Quem já vende pelo Stripe teria duas contas. O caminho é o OAuth do Connect, que
  só existe na Accounts v1 e tem desenho próprio (o `acct_` passa a vir de um fluxo de autorização).
  Eixo: core. Custo: médio.
- ✅ **133.** *(spec `core/0043`, testada no browser e mergeada em `staging` em 2026-11-13)* **Conta de recebimento na área administrativa.** Hoje a SeabraTech só vê o estado da conta
  de um lojista pelo dashboard do Stripe. Acrescentar ao admin seria a **sexta** leitura da lista
  fechada da 0008 (`routes.gate.spec.ts`), e isso é decisão própria, não um detalhe de implementação.
  Eixo: core (admin). Custo: baixo, mas passa pela exceção à invariante 1.
- 🧊 **134.** **Accounts v2 da API do Stripe.** A 0020 ficou na v1 com propriedades de controlador
  (estável, suportada pelo SDK fixado sem versão de prévia, cobre o modelo D1). O Stripe recomenda a v2
  para plataformas novas e permite migrar as contas depois. Não usar as duas ao mesmo tempo
  indefinidamente. Eixo: core. Custo: médio.
- ☐ **135.** **Cadastro embutido no painel** (componentes do Connect), se a desistência no cadastro
  hospedado for alta. Hoje o lojista sai para o Stripe e volta. Medir antes de construir. Eixo: core +
  painel. Custo: médio.

## AG. Levantado em 2026-09-25 (cobrar na reserva — spec `modules/agendamento/0029`, fatia 18b)

> Numeração a partir do **136** (o #135 é o último da seção AF; nenhuma outra branch aberta).

- ✅ **136.** **E-mail de "pagamento devolvido".** (Entregue na `agendamento/0030`, mergeada em staging em 2026-10-05.) O Stripe só manda recibo de REEMBOLSO para cobrança feita num
  *Customer* (docs.stripe.com/refunds), e o Checkout da 0029 é de convidado. Hoje o cliente vê a devolução na tela
  de retorno e na página da reserva; quem fechou a aba não fica sabendo. Um e-mail nosso (fila da 0006) no
  cancelamento de reserva paga e no E3. Eixo: api. Custo: baixo. Vai com a 18c.
- ✅ **137.** **Contestação (chargeback/MED) visível.** (Entregue na `agendamento/0030`, mergeada em staging em 2026-10-05.) Assinar `charge.dispute.created` no endpoint Connect e
  mostrar no painel. Hoje a contestação tira o dinheiro do lojista (e cobra a tarifa dela) sem aparecer no Aurea; a
  reserva continua "paga". Eixo: api + painel. Custo: médio. Parte da 18c.
- 🧊 **138.** **Disjuntor por estabelecimento mais esperto** (G2 do gate da 0029, aceito como risco). Hoje, com ~20
  redes /64 distintas por hora, um atacante estoura as 200 sessões/h e, no modo OBRIGATÓRIO, as reservas daquele
  estabelecimento param. Refinamento do `invariantes-guard`: ao estourar, recusar só os grupos de IP que já abriram
  sessões na janela e deixar passar grupo novo até um segundo teto — o ataque passa a exigir IPs sempre novos. Eixo:
  api. Custo: baixo.
- ☐ **139.** **Pix sai da oferta sem o link de instruções.** Se a fumaça F2 mostrar que o Checkout redireciona o
  cliente ao gerar o QR (sessão `complete` + `unpaid`), o `hosted_instructions_url` vira o único jeito de pagar, e ele
  é opcional no tipo. Sem ele, o Pix deveria sair da oferta daquela conta. Eixo: api. Custo: baixo. Depende da F2.
- 🧊 **140.** **Tabela de tarifas por conta.** A taxa usa a tabela padrão do Stripe BR (E1); tarifa negociada,
  cartão internacional e impostos sobre a tarifa (a F1 imprime `fee_details`) ficam com o lojista. Se aparecer
  demanda, ler a tarifa real da conta (ou deixar o lojista informar) e calcular por ela. Eixo: api + contracts.
  Custo: médio.

## AH. Levantado em 2026-10-05 (reembolso pelo prazo, estado do pagamento e contestação — spec `modules/agendamento/0030`, fatia 18c)

> Numeração a partir do **141** (o #140 é o último da seção AG; nenhuma outra branch aberta).

- ✅ **141.** **Devolução de cortesia pelo painel.** (Entregue na `agendamento/0050`, testada no browser e mergeada em
  staging em 2026-11-13.) Fora do prazo, o cliente que cancela não recebe nada (D6). Hoje o
  lojista que quiser devolver mesmo assim faz pelo Stripe dele (o `charge.refunded` marca como devolução externa) ou
  cancela ele mesmo antes (aí tudo volta, G1). Um botão "devolver mesmo assim" no detalhe da reserva cancelada, só para o
  dono, com o valor escolhido até o preço. Eixo: api + painel. Custo: baixo.
- 🧊 **142.** **Direito de devolução quando o lojista remarca.** O prazo conta até o início ATUAL do primeiro atendimento
  (H3). Se o lojista remarca uma reserva paga para mais perto, o prazo do cliente pode vencer por um ato do lojista. Regra
  candidata: remarcação feita pelo estabelecimento depois do pagamento ⇒ a devolução do cliente vale até o novo horário.
  Precisa de um carimbo de "remarcado pelo estabelecimento" na reserva. Eixo: api. Custo: baixo.
- 🧊 **143.** **Valor devolvido real pelo `charge.refunded` parcial externo.** A lista do painel mostra o valor que NÓS
  pedimos; uma devolução parcial que o lojista faz por fora, numa reserva ativa, não aparece (o `charge.refunded` só marca
  quando a cobrança fica totalmente devolvida). Gravar o `amount_refunded` relido. Eixo: api. Custo: baixo.
- ☐ **144.** **Responder a contestação pelo Aurea** (enviar evidências pela API de disputas do Stripe), se os lojistas
  pedirem. Hoje o painel manda ao Stripe dele, com o prazo (D1). Eixo: api + painel. Custo: médio.

## AI. Levantado em 2026-10-05 (trocar a senha logado e aviso de senha alterada — spec `core/0021`)

> Numeração a partir do **145** (o #144 é o último da seção AH; nenhuma outra branch aberta).

- 🧊 **145.** **Avisar a SeabraTech das trocas de senha** (opção (c) do #42, recusada no gate da 0021). A
  `AuditoriaAdmin` é a trilha do super-admin; misturar eventos do lojista nela muda o que ela é e o que a área
  administrativa lê cruzando tenants (lista fechada da 0008). Só faz sentido com um processo de atendimento que aja
  sobre o evento (ex.: várias trocas seguidas, troca logo após mudança de dados de recebimento). Eixo: core (+ admin).
  Custo: médio.
- ✅ **146.** **Fila com retentativa para os e-mails de segurança do core.** O aviso de senha alterada (e o link de
  redefinição da 0007) sai destacado da requisição: se o processo cair entre o commit e o envio, perde-se. O agendamento
  já tem fila (BullMQ); o core não. Eixo: core. Custo: médio.
  → ✅ **core/0037** (mergeada em `staging` em 2026-11-10): fila `core-avisos-conta` (6 tentativas, ~15 min, alerta à operação no fim) para o aviso de senha
  alterada e os avisos de suspensão/reativação da core/0035. **O link de redefinição (e a confirmação de cadastro) foi
  decidido FORA da fila, não entregue** (D2 da 0037): o token iria em claro para o Redis e o desfazer depende do
  desfecho do envio; quem não recebe pede de novo. O resíduo de processo morrer entre a rotação e o envio segue no
  #202 🧊.
- 🧊 **147.** **"Desconectar os outros aparelhos" sem trocar a senha.** Hoje só a troca (ou a redefinição) grava
  `senhaAlteradaEm`. Um botão na tela Conta que grave só o carimbo e reemita a sessão atual, como a 0021 faz. Eixo: core
  (api + painel). Custo: baixo.
- 🧊 **148.** **Revogação estrita para sessão emitida em laço** (A6 do `invariantes-guard` da 0021). Um invasor que
  reemite sessão sem parar (login ou troca) sempre tem um token com menos de `TOLERANCIA_REVOGACAO_S` (2 s), e ele
  escapa da revogação da redefinição do dono até o `exp` de 7 dias. Pré-existente desde a 0007 com o `/login`. Saída
  candidata: na troca/redefinição, gravar o carimbo um pouco à frente e reemitir a sessão de quem trocou depois dele.
  Eixo: core. Custo: baixo.

## AJ. Levantado em 2026-10-05 (pedido do Augusto — uso do agendamento, e-mails e painel)

> Numeração a partir do **149** (o #148 é o último da seção AI; nenhuma outra branch aberta).

- ✅ **149.** *(spec `modules/agendamento/0031`, mergeada em `staging` em 2026-10-05)* **Tooltips de ajuda estouram a largura da tela no celular.** O balão do `InfoTooltip`
  (`apps/painel/src/components/InfoTooltip.tsx:17`) é `absolute left-0 w-56`, ancorado na borda esquerda
  do ícone: com o ícone perto da direita da tela, ele vaza. Também só abre por hover/foco, o que no toque
  é frágil. Saída candidata: posicionar dentro da viewport (colisão com as bordas) e abrir/fechar por
  toque. Eixo: painel (ou `@aurea/ui`, se virar componente). Custo: baixo.
- ✅ **150.** *(spec `modules/agendamento/0031`, mergeada em `staging` em 2026-10-05)* **Menu inferior do mobile com abas demais.** A barra (`AppLayout.tsx:173`) divide a largura em
  colunas iguais para **8 abas** com o acesso liberado (6 do módulo + Assinatura + Recebimentos); os rótulos
  ficam espremidos. Deixar a navegação mais fluida: poucas abas fixas (as de uso diário, ex.: Agenda,
  Serviços, Profissionais) e um "Mais" que abre o resto num `BottomSheet`. Atenção à regra de que as abas
  do módulo somem no bloqueio e as de conta ficam. Eixo: painel. Custo: baixo a médio.
- ✅ **151.** *(spec `modules/agendamento/0032`, mergeada em `staging` em 2026-10-05)* **E-mail para o estabelecimento a cada nova reserva**, com opção nas Configurações para
  desligar. Hoje só o cliente final recebe e-mail. Definir destinatário (e-mail do dono da conta) e padrão
  (ligado). Usar a fila de notificações do agendamento, não envio na requisição. Fazer na **mesma spec do
  #152** (mesma infra, dois interruptores). Eixo: module:agendamento (contracts + api + painel). Custo: médio.
- ✅ **152.** *(spec `modules/agendamento/0032`, mergeada em `staging` em 2026-10-05)* **E-mail para o estabelecimento quando o cliente cancela a reserva**, com opção nas
  Configurações para desligar. Vale para o cancelamento do cliente (self-service por token e "Minhas
  reservas"), não para o que o próprio lojista faz no painel. Com pagamento (0030), dizer se houve
  devolução. Ver #151. Eixo: module:agendamento (contracts + api + painel). Custo: médio (junto do #151).
- ✅ **153.** *(spec `modules/agendamento/0031`, mergeada em `staging` em 2026-10-05)* **A tela "Sua reserva" não tem cabeçalho.** `apps/agendar/src/pages/ReservaTokenPage.tsx` não
  oferece caminho para agendar de novo nem para ver todas as reservas ("Minhas reservas", 0024). Pôr o
  mesmo cabeçalho do resto do `agendar` (identidade do estabelecimento + "Agendar" + "Minhas reservas").
  Eixo: agendar. Custo: baixo.
- ✅ **154.** *(spec `modules/agendamento/0031`, mergeada em `staging` em 2026-10-05)* **Botão "Ver, remarcar ou cancelar" do e-mail some com a cor branca.** O botão
  (`RenderizarNotificacaoService.ts:273-277`) usa a cor do estabelecimento como fundo; com branco ele fica
  branco sobre branco e não parece botão. Precisa de contraste garantido (borda ou fundo alternativo
  quando a cor é clara demais — mesma família do #22 e da `core/0015`). E mostrar **o link em texto** logo
  abaixo, para o cliente copiar (também ajuda em cliente de e-mail que corta estilos). Eixo: api. Custo: baixo.
- ✅ **155.** *(1ª fatia — lista + detalhe — ✅ na spec `modules/agendamento/0042`, mergeada em `staging` em 2026-11-10, testada no browser; 2ª fatia — falta e busca — ✅ na spec `modules/agendamento/0043`, mergeada em `staging` em 2026-11-10, testada no browser; 3ª fatia — anotações sobre o cliente — ✅ na spec `modules/agendamento/0045`, mergeada em `staging` em 2026-11-11, testada no browser; 4ª fatia — eliminação dos dados de um cliente a pedido dele (R1 da 0041, LGPD), que apaga também as anotações — ✅ na spec `modules/agendamento/0046`, mergeada em `staging` em 2026-11-11, testada no browser; 5ª fatia — "Abrir" a reserva no detalhe do cliente, "Ver cliente" na agenda, exportar a lista (dono) e notas na lista/busca — ✅ na spec `modules/agendamento/0047`, mergeada em `staging` em 2026-11-12, testada no browser; 6ª fatia — juntar e separar clientes (vínculo, sem reescrever reservas; só o dono) — ✅ na spec `modules/agendamento/0048`, mergeada em `staging` em 2026-11-12, testada no browser; **épico fechado**)* **Área de clientes no painel, com histórico e informações.** Lista dos clientes do
  estabelecimento e, no detalhe, contato, reservas passadas/futuras, cancelamentos e faltas. Fonte: o
  `Consumidor` (0023/0024) e as reservas anônimas, juntados por e-mail/telefone — decidir a chave de
  identidade. Toca **isolamento por tenant** (agregação por cliente só dentro do tenant) e **LGPD** (casa com
  o #109, exclusão da conta do consumidor). **Épico** — spec própria, provavelmente fatiado (lista + detalhe
  primeiro; anotações e busca depois). Eixo: module:agendamento (contracts + api + painel). Custo: alto.

## AK. Levantado em 2026-10-05 (travas do BullMQ no dev — "Missing lock for job N")

> Numeração a partir do **156** (o #155 é o último da seção AJ; nenhuma outra branch aberta). Contexto: no dev, o
> relógio da VM do Docker Desktop saltava ~31 s várias vezes por dia, e o Redis expirava as travas de 30 s do worker
> de notificações: jobs eram dados como travados e reprocessados (`Missing lock … moveToFinished`). Resultado visto:
> confirmação nunca enviada (job falha por stall) ou enviada duas vezes (as duas execuções terminam). A causa é do
> ambiente, mas os dois itens abaixo tornam a fila tolerante a ela — e a qualquer pausa longa do processo.

- ✅ **156.** *(spec `core/0023`, mergeada em `staging` em 2026-10-05)* **Trava mais longa nos workers do BullMQ.** Hoje os três workers (notificações, reconciliação de
  assinaturas, reconciliação de pagamentos) usam o `lockDuration` padrão de 30 s, e um salto de relógio ou uma pausa
  do event loop maior que isso derruba a trava. Subir para ~120 s (com `lockRenewTime` proporcional e o
  `stalledInterval` acompanhando) torna um salto de 31 s inofensivo; o custo é um job realmente morto demorar mais para
  ser retomado. Logar `lockRenewalFailed` em vez de deixá-lo no `error` genérico. Eixo: api (core + agendamento).
  Custo: baixo.
- ✅ **157.** *(spec `modules/agendamento/0032`, mergeada em `staging` em 2026-10-05 — entrou junto: mexe no mesmo trecho do processador)* **Envio de e-mail idempotente por job.** Quando um job é reprocessado depois de já ter enviado (trava
  perdida, retentativa depois de um timeout do provedor), o cliente recebe o e-mail duas vezes. Marcar o envio com uma
  chave por `(job, tentativa de conteúdo)` — ex.: `SET notif:enviado:<jobId> NX` com TTL de 24 h antes do
  `canal.enviar`, liberando a chave se o envio falhar — e pular quando já marcado. Cuidar para o teto anti-abuso
  (`notif:destino:*`) não contar o envio pulado. Eixo: module:agendamento (api). Custo: baixo.

## AL. Levantado em 2026-10-05 (CORS por origem e bloqueio do segundo fator — spec `core/0022`)

> Numeração a partir do **158** (o #157 é o último da seção AK; nenhuma outra branch aberta).

- ✅ **158.** **CSRF de requisição simples nas rotas com cookie.** A `core/0022` tirou as credenciais da origem do
  admin, mas CORS só controla **ler** a resposta e **liberar** requisições com preflight: um `fetch` simples com
  `credentials: "include"` (ou um `<form>`) de qualquer página do mesmo site (`*.exemplo.dev`, `SameSite=Lax`) ainda
  sai com o cookie do lojista. As mitigações de hoje não cobrem tudo (achado A5 do `invariantes-guard` da 0022):
  `X-Sessao-Esperada` **ausente** é aceito (`ensureAuthenticated.ts`), `exigeJson` só existe no agendamento público,
  e há `POST` sem corpo no painel (`reservas/:id/cancelar`, `reembolso-manual`, `logout`). Caminho provável: exigir
  `application/json` (ou um header próprio, que força preflight) em **toda** mutação autenticada por cookie, com
  gate de stack como o do `exigeJson`. Pré-existente — não nasce na 0022. Eixo: core (api). Custo: médio.
  → ✅ **core/0034** (2026-10-10): header próprio `x-aurea-cliente` (não `application/json` — quebraria os POST sem
  corpo e o multipart) exigido em toda mutação com cookie por um filtro global (`exigeCabecalhoProprio`) antes do
  `express.json()`, travado pelo gate de stack `requisicaoPropria.gate.spec.ts`; painel e agendar mandam em toda
  requisição.

## AM. Levantado em 2026-10-05 (avisos por e-mail ao estabelecimento — spec `modules/agendamento/0032`)

> Numeração a partir do **159** (o #158 é o último da seção AL; nenhuma outra branch aberta).

- ✅ **159.** *(spec `core/0042`, testada no browser e mergeada em `staging` em 2026-11-13)* **Voltar ao destino depois do login no painel.** O link "Ver no painel" do aviso por e-mail (0032) abre a
  reserva quando há sessão; sem sessão, o `Protegida` manda a `/login` sem guardar o destino (`routes.tsx`) e, depois de
  entrar, o dono cai na agenda de hoje. Guardar o destino exige uma **lista de destinos permitidos** (só caminhos
  internos do painel, nunca URL absoluta) para não abrir redirecionamento aberto. Eixo: painel. Custo: baixo.
- 🧊 **160.** **O ciclo anônimo hold → confirmar → cancelar queima o teto `notif:tenant:*` dos e-mails do cliente.**
  Achado do `invariantes-guard` da 0032 (pré-existente): cada ciclo gera confirmação + cancelamento para o e-mail que o
  anônimo escolher, e o teto de 200/h é por TENANT — um atacante que esgota esse teto cala as confirmações legítimas
  daquele estabelecimento até a janela virar. A 0032 fechou o mesmo ciclo para o aviso ao dono (atraso de 2 min), mas
  não para o cliente. Caminhos: contar o teto do tenant só depois do de destino, ou um teto por IP de reservas
  canceladas em minutos. Eixo: module:agendamento (api). Custo: médio.

## AN. Levantado em 2026-10-05 (trava longa nos workers do BullMQ — spec `core/0023`)

> Numeração a partir do **161** (o #160 é o último da seção AM; nenhuma outra branch aberta com itens novos).

- ✅ **161.** *(spec `core/0024`, mergeada em `staging` em 2026-10-05)* **Encerramento gracioso dos workers.** O `server.ts` não fecha os workers no `SIGTERM`/`SIGINT`: cada
  restart do `ts-node-dev` (ou deploy) com job ativo vira um **stall**, e o job só volta depois de a trava expirar —
  até 150 s com a trava da 0023. Um `worker.close()` no sinal (com prazo, para não pendurar o restart) devolve o job na
  hora e não gasta o `maxStalledCount`. Cuidado com o túnel do dev (memória: matar só o filho do `ts-node-dev`).
  Eixo: core (api). Custo: baixo.
- ✅ **162.** *(spec `agendamento/0033`, testada no browser e mergeada em `staging` em 2026-10-05)* **Travas de negócio `SET NX PX` sob salto de relógio do Redis.** A `TRAVA_PAGAMENTO_MS` (60 s,
  `travaPagamento.ts`) sofre do mesmo salto de ~31 s que derrubava as travas do BullMQ (#156): vira ~29 s efetivos,
  abaixo do orçamento de timeouts que ela promete cobrir (`constantes.ts`: "a soma cabe na trava de 60 s"). Auditar as
  travas/holds com `PX` (trava do pagamento, hold do horário) e decidir margem ou renovação. Achado da spec
  `core/0023`. Eixo: module:agendamento (api). Custo: baixo a médio.

## AO. Levantado em 2026-10-05 (encerramento gracioso dos workers — spec `core/0024`)

> Numeração a partir do **163** (o #162 é o último da seção AN; nenhuma outra branch aberta).

- 🧊 **163.** **Cache de compilação no runner de dev.** O `ts-node-dev` compilava no processo pai, com cache entre
  restarts. O runner da `core/0024` sobe o `ts-node` puro no filho e recompila os ~216 arquivos a frio a cada restart:
  ~2 s a mais (medido: ~4,6 s da mudança ao `/health`). Caminhos: o `swc` do ts-node (emite decorator metadata; exige
  `@swc/core`) ou um cache em disco por hash. Só se o restart mais lento incomodar. Eixo: core (api, tooling).
  Custo: baixo.
- 🧊 **164.** **Ctrl+C gracioso no `pnpm dev`.** Sob o `concurrently -k`, o Ctrl+C mata a árvore com `taskkill /T /F`
  (Windows): a api não roda o desligamento (`core/0024` só o entrega com o `dev:server` isolado e no restart por
  mudança). Caminho: tirar o `-k` e deixar cada processo tratar o próprio sinal, conferindo que o túnel ainda cai junto
  quando a api morre. Eixo: core (tooling). Custo: baixo.

## AP. Levantado em 2026-10-05 (travas de negócio sob salto de relógio — spec `agendamento/0033`)

> Numeração a partir do **165** (o #164 é o último da seção AO; nenhuma outra branch aberta).

- ✅ **165.** *(spec `agendamento/0034`, mergeada em `staging` em 2026-10-05, testada no browser)* **Overbooking com inícios sobrepostos: a trava do horário é por instante, não por intervalo.** A chave do
  hold é `hold:<tenant>:<profissional>:<inícioMs>`, e a grade do motor depende da duração (`gerarSlots.ts:57`, passo =
  duração + intervalo): serviços de durações diferentes geram inícios diferentes que se sobrepõem. Dois `CriarHold`
  concorrentes pegam chaves diferentes e os dois passam pelo motor antes de qualquer `insert` — duas reservas
  sobrepostas. O mesmo vale para o slot do reagendar e o E3 do pagamento (sem reconferir sobreposição), e para a ordem
  "motor → NX": a chave é solta logo depois de gravar, e um hold que leu o motor antes da gravação e faz o NX depois
  passa. Nenhuma constraint no banco (`schema.prisma` só tem `@@index`). **Independe do relógio.** Caminhos:
  constraint de exclusão por profissional (`tstzrange` + `btree_gist`) ou trava por profissional/dia; manter a chave
  até o TTL depois de gravar fecha só o "motor → NX". Eixo: module:agendamento (api, migration). Custo: médio.
  **Prioridade alta.**
- ✅ **166.** *(spec `agendamento/0035`, testada no browser e mergeada em `staging` em 2026-10-05)* **`agora` do Finalizar lido antes da releitura no Stripe.** `FinalizarPagamentoService.ts` calcula o
  `agora` antes do `sessions.retrieve` (até 8 s no job): o passo 6 pode confirmar, sem a trava do horário, uma reserva
  vencida há alguns segundos. Caminho: reler o relógio depois do `retrieve`. Eixo: module:agendamento (api). Custo:
  baixo.
- ✅ **167.** *(spec `agendamento/0035`, testada no browser e mergeada em `staging` em 2026-10-05)* **O Iniciar estende a reserva no banco antes do Redis, sem desfazer.** `IniciarPagamentoService.ts`
  prolonga o `expiraEm` e só depois o hold; se o `prolongar` falha, responde `HOLD_EXPIRADO` com o banco já estendido
  — o horário fica preso até ~43 min se o cliente desistir. Caminho: prolongar o Redis primeiro, ou desfazer o
  `expiraEm`. Eixo: module:agendamento (api). Custo: baixo.
- ✅ **168.** *(spec `agendamento/0035`, testada no browser e mergeada em `staging` em 2026-10-05)* **Miudezas do Finalizar e do job.** O `devolver` ignora o `boolean` do `devolverSessao` (o ledger grava
  `pagamento_devolvido` sem ter devolvido, quando outra execução já confirmou), e o job conta `sessoesVencidas++`
  também com `"ocupado"`. Eixo: module:agendamento (api). Custo: baixo.

## AQ. Levantado em 2026-10-05 (exclusão por intervalo na ocupação — spec `agendamento/0034`)

> Numeração a partir do **169** (o #168 é o último da seção AP; nenhuma outra branch aberta com itens novos).

- 🧊 **169.** **Relógio do banco na ocupação, e a constraint de exclusão como defesa em profundidade.** O "ocupa" de um
  hold é `expiraEm > agora` com o relógio **da api**. Com várias instâncias de relógios divergentes, uma vê o hold vencido
  e outra ativo; a trava da ocupação (0034) ainda barra a sobreposição, mas sobra a leniência do #166 por instância.
  Trocar o `agora` da api pelo `now()` do banco nas transições de hold, e então avaliar uma constraint de exclusão
  (`tstzrange` + `btree_gist`) sobre uma coluna "ocupa" mantida pelo banco — a 0034 a descartou porque o predicado de
  uma constraint precisa ser imutável. Eixo: module:agendamento (api, migration). Custo: médio.
- ✅ **170.** *(spec `agendamento/0036`, mergeada em `staging` em 2026-10-06, testada no browser)* **Rate-limit e teto do hold sem agrupar IPv6 por /64.** O `rateLimitPublicoCriacao` (chave `req.ip`) e o
  teto de 15 slots do `CriarHold` (`hashIp`) contam por endereço; quem roda endereços dentro do próprio /64 escapa dos
  dois. O `hashIpAgrupado`/`grupoDoIp` da 0029 já existem. Achado A2 do guard da 0034 (já existia). Eixo:
  module:agendamento (api). Custo: baixo.
- ✅ **171.** *(spec `agendamento/0036`, mergeada em `staging` em 2026-10-06, testada no browser)* **Hold que cai na releitura gasta o teto por IP.** O `CriarHold` incrementa o contador de slots por IP
  antes da transação; um `409` da trava da ocupação não devolve. Na prática só pesa sob disputa repetida. Caminho: o
  `devolver` do `HoldStore`, como no pagamento. Eixo: module:agendamento (api). Custo: baixo.

## AR. Levantado em 2026-10-05 (miudezas do pagamento na reserva — spec `agendamento/0035`)

> Numeração a partir do **172** (o #171 é o último da seção AQ; nenhuma outra branch aberta com itens novos).

- ✅ **172.** *(spec `agendamento/0037`, mergeada em `staging` em 2026-10-06, testada no browser)* **Hold estendido depois de uma falha do `create` no Stripe.** O `IniciarPagamentoService` estende a reserva
  e as travas (passo 9) antes de criar o Checkout (passo 11). Se o `create` falha (`account_invalid`, dados recusados,
  `invalid_request`, URL fora de `checkout.stripe.com`), o cliente ouve "tente de novo" e o hold continua dele — mas, se
  ele desistir, o horário fica preso até `expires_at + 12 min` (~43 min). Encurtar exige uma escrita de desfazer
  condicional (pelo valor exato gravado), que a 0035 evitou. Mesmo resíduo quando o `novaSessao` recusa o teto com a
  trava `pagamento:<id>` perdida (0033). Eixo: module:agendamento (api). Custo: baixo a médio.
- ✅ **173.** *(spec `agendamento/0036`, mergeada em `staging` em 2026-10-06, testada no browser)* **Redis fora desde o início responde 500 no Iniciar.** A 0035 fez o passo 9 responder `503
  PAGAMENTO_INDISPONIVEL` quando o Redis cai no meio; com o Redis fora desde o começo, a requisição falha antes, no
  `conferirDonoDoHold` e no `comTravaDoPagamento`, com 500 genérico (achado A2 do guard). Fail-closed já é (nada é
  criado), falta só a resposta certa. Eixo: module:agendamento (api). Custo: baixo.

## AS. Levantado em 2026-10-05 (contadores e respostas da reserva pública — spec `agendamento/0036`)

> Numeração a partir do **174** (o #173 é o último da seção AR; nenhuma outra branch aberta com itens novos).

- ✅ **174.** *(spec `core/0025`, mergeada em `staging` em 2026-10-06, testada no browser)* **Redis pendurado sem `commandTimeout`.** O `RedisHoldStore` falha rápido com o Redis FORA (~1 s,
  `RedisIndisponivel` ⇒ `503`), mas um Redis que aceita a conexão e não responde deixa a requisição esperando. O mesmo
  vale para a fila de notificações: o `aoCancelar` do cancelar por token espera o Redis voltar (o `aoConfirmar` ganhou
  prazo de 3 s na 0036), e uma confirmação cujo prazo estourou perde a notificação se o processo reiniciar antes de o
  Redis voltar. Eixo: core (infra). Custo: baixo a médio.
- 🧊 **175.** **Rotação por /48 e teto de holds por estabelecimento.** A 0036 agrupou os tetos anônimos pela rede /64 e
  pelo bloco /56 (decisão do Augusto); quem tem um /48 (túnel IPv6 gratuito) ainda roda por 256 blocos /56, e um pool
  de proxies IPv4 escapa de qualquer agrupamento. O freio que não depende de IP é um teto de holds simultâneos por
  estabelecimento. Eixo: module:agendamento (api). Custo: médio.
- ✅ **176.** *(spec `core/0026`, mergeada em `staging` em 2026-10-07, testada no browser)* **Limitadores anônimos do núcleo por endereço.** Login, esqueci/redefinir senha, onboarding, confirmação,
  reenvio e login/desafio do admin contam por `req.ip`: o /64 escapa deles. Levar `grupoDoIp`/`chaveDoIp` para
  `shared/` e aplicar o par rede /64 + bloco /56 (guard A3 da 0036). Eixo: core (api). Custo: baixo.
- ✅ **177.** *(spec `core/0026`, mergeada em `staging` em 2026-10-07, testada no browser)* **`/onboarding/reenviar` com o Redis fora vira oráculo.** Com pendente elegível, o `EnviarEmailService`
  esbarra no Redis (`503`, e o token já foi rotacionado); sem pendente, `202`. Era `500 × 202` antes da 0036. Engolir a
  falha de envio e responder `202`, como o esqueci-senha (guard A4). Eixo: core (api). Custo: baixo.
- 🧊 **178.** **Pagar no local com o Redis fora distingue reserva inexistente.** `404` imediato para `reservaId`
  inexistente × `503` para reserva existente sem a prova pelo hash. Exige o uuid de outra pessoa; aceito na 0036 (guard
  A5). Eixo: module:agendamento (api). Custo: baixo.
- 🧊 **179.** **`consumidor:entrar:<email>` sem tenant.** Decisão da 0023: tentativas erradas num estabelecimento gastam o
  teto diário daquele e-mail em todos. Avaliar o par `(tenant, e-mail)` com um teto global maior (nota do guard da
  0036). Eixo: module:agendamento (api). Custo: baixo.
- ✅ **180.** *(spec `core/0025`, mergeada em `staging` em 2026-10-06, testada no browser)* **`ReplyError` `LOADING`/`READONLY` segue `500`.** Redis subindo ou réplica somente-leitura é
  indisponibilidade passageira, mas não é erro de conexão: a 0036 o deixou como `500`. Eixo: core (infra). Custo: baixo.

## AT. Levantado em 2026-10-06 (prazo do hold depois de uma falha do `create` — spec `agendamento/0037`)

> Numeração a partir do **181** (o #180 é o último da seção AS; nenhuma outra branch aberta com itens novos).

- 🧊 **181.** **Erro de banco antes do `create` tratado como rede.** O `criarCheckout` lê os nomes dos serviços
  (`servico.findMany`) dentro do mesmo `try` do `create`; um erro ali cai no ramo "rede/timeout" do `falhaNoCreate`: a
  sessão fica `criando`, os tetos não voltam e o prazo do hold não encurta, embora nada tenha ido ao Stripe. Conservador
  e raro (banco fora no meio da requisição). Separar a leitura do `try`. Eixo: module:agendamento (api). Custo: baixo.
- 🧊 **182.** **Troca de meio devolve ao prazo da sessão expirada.** Depois de uma falha do `create` numa troca de meio, a
  0037 volta o hold ao `expiraEm` de antes do 9b — que é o prazo estendido da sessão anterior, já expirada no passo 5
  (limitado e nunca maior que o atual, D2). Encurtar mais exigiria guardar o prazo do hold sem pagamento. Eixo:
  module:agendamento (api). Custo: baixo a médio.

## AU. Levantado em 2026-10-06 (Redis pendurado e respostas passageiras — spec `core/0025`)

> Numeração a partir do **183** (o #182 é o último da seção AT; nenhuma outra branch aberta com itens novos).

- 🧊 **183.** **Notificação perdida num restart durante a queda do Redis.** O `comPrazo` dos ganchos pós-commit
  (confirmar, cancelar, reagendar) não cancela o enfileiramento: ele fica na offline queue do ioredis e sai quando o
  Redis voltar — mas um restart do processo no meio da queda o perde (D7 da 0025). Hoje a linha `ainda enfileirando
  após o prazo (reserva …, tenant …)` permite reenviar à mão. O conserto é uma caixa de saída durável no banco
  (migration + varredura pelo job). Eixo: module:agendamento (api). Custo: médio a alto.
- 🧊 **184.** **`READONLY` no failover sem reconectar.** Depois de um failover, uma conexão presa à antiga primária
  recebe `READONLY` em toda escrita — a 0025 responde `503`, mas não troca de nó. O `reconnectOnError` do ioredis
  resolve; depende da topologia de produção (`context-map.md` §7). Eixo: core (infra). Custo: baixo.
- 🧊 **185.** **Comando reenviado depois de refazer o socket.** Medido na 0025 (T8): com o `socketTimeout` refazendo a
  conexão, o `prevCommandQueue` reenvia o que já tinha sido escrito, e um `INCRBY` estourado foi aplicado **duas
  vezes** (o contador ficou 2). Afeta só contadores (mais restritivos por uma janela) e, num caso raro, a compensação
  do `SET NX` (fantasma até o TTL); com mais de uma instância da api, a marca `notif:enviado` também. Avaliar
  `autoResendUnfulfilledCommands: false` na conexão do hold. Eixo: core (infra). Custo: baixo.

## AV. Levantado em 2026-10-06 (limitadores anônimos do núcleo e reenvio sem oráculo — spec `core/0026`)

> Numeração a partir do **186** (o #185 é o último da seção AU; nenhuma outra branch aberta com itens novos).

- ✅ **186.** *(spec `core/0027`, mergeada em `staging` em 2026-10-07, testada no browser)* **Tomada de conta pelo cadastro pendente — PRIORITÁRIO.** A vítima se cadastra; mais de 60 s depois, o
  atacante faz `POST /onboarding` com o e-mail dela e uma senha dele: o `upsert` sobrescreve `senhaHash`, `nome` e
  `nomeEstabelecimento` do pendente (`IniciarCadastroService.ts:102-121`) e responde `202`. A vítima recebe o link novo,
  clica, e o `ConfirmarCadastroService` cria a conta com a senha do atacante e a deixa logada; o atacante entra com
  e-mail e senha. A 0006 tratou a sobrescrita só como negação de registro. Conserto: não sobrescrever a senha de um
  pendente vivo, ou pedir a senha na confirmação (painel + contrato). Achado G3 do `invariantes-guard` da 0026. Eixo:
  core (api + painel). Custo: médio.
- ✅ **187.** *(spec `core/0028`, mergeada em `staging` em 2026-10-07, testada no browser)* **Oráculo de tempo no login.** Usuário inexistente ou tenant inativo sai sem `bcrypt.compare`
  (`AutenticarAssinanteService.ts:39-45` × `:48`); o login do admin, igual (`AutenticarAdminService.ts:64-72` × `:75`):
  o tempo diz se o e-mail tem conta. Conserto: comparar contra um hash fictício. Eixo: core (api). Custo: baixo.
- ✅ **188.** *(spec `core/0027`, mergeada em `staging` em 2026-10-07, testada no browser)* **`POST /onboarding` revela cadastro pendente.** O `429 AGUARDE_PARA_REENVIAR`/`LIMITE_DE_ENVIOS`
  (`IniciarCadastroService.ts:79-91`) diz a um terceiro, com o Redis no ar, que aquele e-mail tem cadastro pendente.
  Reavaliar junto com o #186. Eixo: core (api). Custo: baixo.
- 🧊 **189.** **`rateLimitCobranca` antes da autenticação, por `req.ip` cru.** Montado antes do `ensureAuthenticated`
  (`core/subscriptions/routes.ts:81-84,106-109`), conta anônimos pelo endereço; está na lista fechada da chave padrão
  do `limitadoresAnonimos.gate.spec.ts`. Avaliar mover para depois da sessão e contar por tenant. Eixo: core (api).
  Custo: baixo.

## AW. Levantado em 2026-10-07 (cadastro pendente sem tomada de conta — spec `core/0027`)

> Numeração a partir do **190** (o #189 é o último da seção AV; nenhuma outra branch aberta com itens novos).

- 🧊 **190.** **Negação de registro pela sobrescrita, agora com saída (R1).** O atacante ainda pode trocar a senha do
  cadastro pendente de um endereço; a vítima não confirma com a senha dela, descarta pelo link e refaz, e tem ao menos
  60 s para confirmar antes que outra sobrescrita a alcance. Se o atacante tiver gastado o teto por destino da caixa
  (5 e-mails/h), o recadastro dela espera a janela — medido no E2b de `cadastroPendente.tomada.http.spec.ts`. Fechar de
  vez pediria rate-limit por endereço no `POST /onboarding` ou prova de posse antes de gravar. Eixo: core (api). Custo:
  médio.
- ✅ **191.** *(spec `core/0042`, testada no browser e mergeada em `staging` em 2026-11-13)* **Refazer o cadastro cedo demais não grava os dados novos (R2).** Dentro de 60 s, ou com o teto de envios
  atingido, o `POST /onboarding` sai em silêncio (#188): a senha e o nome novos não ficam, e na confirmação a senha nova
  "não é a deste cadastro". A tela e a mensagem cobrem (descartar pelo link e refazer). Eixo: core (painel). Custo:
  baixo.
- 🧊 **192.** **Processo morre entre a escrita do pendente e o desfazer (R3)** — o mesmo resíduo do reenvio da 0026: o
  link novo não saiu e o antigo não volta. Eixo: core (api). Custo: médio (caixa de saída durável).
- 🧊 **193.** **Timeout do SMTP depois da entrega desfaz um envio que saiu (R4).** O link entregue morre e o anterior
  volta; o teto por destino segura o custo. Eixo: core (api). Custo: baixo.
- ✅ **194.** *(spec `core/0032`, mergeada em `staging` em 2026-10-10, testada no browser)* **Limites do cadastro checados e gravados sem atomicidade (R5, já existia).** Uma rajada simultânea passa
  do intervalo de 60 s; o teto por destino segura. Eixo: core (api). Custo: baixo.
- ✅ **195.** *(spec `core/0042`, testada no browser e mergeada em `staging` em 2026-11-13)* **Link aberto em outro aparelho (R6).** Quem deixou o gerenciador de senhas gerar a senha no aparelho do
  cadastro precisa voltar a ele, ou descartar e refazer. Eixo: core (painel). Custo: baixo (copy) a médio.
- 🧊 **196.** **Falha fantasma no teto de senhas da confirmação (R7).** Com o Redis lento, o `INCR` estourado é aplicado
  depois e a pessoa recebe `503` com uma tentativa gasta; limitado a um link. Eixo: core (api). Custo: baixo.
- 🧊 **197.** **Freio cheio descarta o cadastro de quem chegou na rajada (R8).** Com 32 cadastros em andamento no
  processo, o seguinte responde `202` e não faz nada; o reenvio ou um cadastro depois resolvem. Medir o número em
  produção. Eixo: core (api). Custo: baixo.

## AX. Levantado em 2026-10-07 (login sem oráculo de tempo — spec `core/0028`)

> Numeração a partir do **198** (o #197 é o último da seção AW; nenhuma outra branch aberta com itens novos).

- ✅ **198.** *(spec `core/0029`, mergeada em `staging` em 2026-10-07, testada no browser)* **`POST /auth/senha/esquecida` aguarda banco a mais com conta.** Sem conta: `deleteMany` + `findUnique` e
  sai; com conta, +1 `findUnique` do token (no intervalo) ou +`findUnique` + `upsert` (envia) antes do `202`
  (`SolicitarRedefinicaoSenhaService.ts:60,83`). Medido no Postgres local: 2,5 × 3,7 × 5,6 ms. Revela só que o `User`
  existe (o `409` do cadastro já revela), pede muitas amostras e gasta o teto de 5/h por /64; no ramo "envia", a vítima
  recebe o e-mail. Conserto: levar a leitura do token e o `upsert` para depois da resposta, junto do envio. Eixo: core
  (api). Custo: baixo a médio.
- ✅ **199.** *(spec `core/0029`, mergeada em `staging` em 2026-10-07, testada no browser)* **`POST /onboarding/reenviar` aguarda a rotação com pendente elegível.** O `updateMany`
  (`ReenviarConfirmacaoService.ts:92-100`) roda antes do `202` só quando há pendente elegível: 1,5 × 3,0 ms no Postgres
  local. Revela que o e-mail tem cadastro pendente — o que a 0027 quis esconder no `POST /onboarding`. Conserto: levar a
  rotação para depois da resposta (o desfazer já está lá). Eixo: core (api). Custo: baixo.
- ✅ **200.** *(spec `core/0030`, mergeada em `staging` em 2026-10-07, testada no browser)* **Login do assinante não normaliza o e-mail.** `LoginInput` (`packages/contracts/src/core/index.ts:210-213`)
  é `z.string().email()` sem `trim`/minúsculas, o serviço usa o valor cru, `User.email` não é `citext`, e o painel
  manda o que foi digitado (`apps/painel/src/lib/api/auth.ts:5`); cadastro, esqueci, reenvio e admin normalizam. Quem
  digita "Fulano@Email.com" recebe "Credenciais inválidas". Não vaza nada pelo tempo desde a 0028. Eixo: core
  (contracts + api). Custo: baixo.

## AY. Levantado em 2026-10-07 (esqueci-senha e reenvio sem oráculo de tempo — spec `core/0029`)

> Numeração a partir do **201** (o #200 é o último da seção AX; nenhuma outra branch aberta com itens novos).

- ▶ **201.** *(spec `core/0031`, mergeada em `staging` em 2026-10-07; falta o teste no browser)* **Esqueci-senha sem desfazer quando o envio não sai.** Com o Redis fora (teto por destino) ou o SMTP
  recusando, o `upsert` já rotacionou o token — o link que está na caixa da pessoa morre — e gastou um dos
  `MAX_ENVIOS_REDEFINICAO`, sem e-mail. O reenvio e o cadastro têm o desfazer; aqui não. Eixo: core (api). Custo: baixo.
- 🧊 **202.** **O desligamento não espera as tarefas de depois da resposta.** `criarDesligamento` fecha HTTP e workers,
  mas não conhece o `TarefasPosResposta` nem o freio do cadastro; um deploy no meio de uma tarefa perde o envio (no
  reenvio, rotação sem e-mail e sem desfazer) e o que estiver na fila. Eixo: core (api). Custo: baixo a médio.
- 🧊 **203.** **Admissão esgotável das tarefas de depois da resposta.** 50 admissões/s por rota por processo: quem manda
  mais (~9 000 blocos /56 por hora contra os limitadores) faz pedidos legítimos responderem `202` sem e-mail —
  negação, não oráculo. Com o banco ou o processo engasgado, a fila cresce e o e-mail atrasa. Sinal: o log `freio
  cheio` e `estado().naFila`. Medir em produção; com várias instâncias multiplica (#113). Eixo: core (api). Custo: baixo.
- ▶ **204.** *(spec `core/0031`, mergeada em `staging` em 2026-10-07; falta o teste no browser)* **Corrida no teto por conta do esqueci-senha.** Dois pedidos simultâneos para a mesma conta (de /64
  diferentes) leem o mesmo `envios` e passam os dois: dois `upsert`, dois e-mails, `envios` além do teto. O teto por
  destino segura. Conserto: `updateMany` condicional (`envios < MAX` e `ultimoEnvioEm <= agora − 60 s`) com a criação
  separada. Eixo: core (api). Custo: baixo.
- ✅ **205.** *(descongelado pela spec `core/0033`, que passa pelo mesmo `IniciarCadastroService`; mergeada em `staging` em 2026-10-10, testada no browser)* **O freio do `POST /onboarding` (0027) descarta pela ocupação.** 32 vagas presas por cadastros (bcrypt +
  envio) e o seguinte é descartado: um endereço-canário mostra se a tarefa da vítima (pendente nos limites: ms; sem
  pendente: bcrypt + envio) segurou a vaga. Conserto: o `TarefasPosResposta` da 0029, depois do #206. Eixo: core (api).
  Custo: médio.
- ✅ **206.** *(spec `core/0033`, mergeada em `staging` em 2026-10-10, testada no browser)* **`bcryptjs` na thread principal engasga o processo.** JavaScript puro, em pedaços de até ~100 ms via
  `setImmediate`: ~13 hashes/s por processo. Uma rajada de logins (bcrypt em todo ramo desde a 0028; 160/h por /56) ou
  cadastros atrasa todo `await` das outras rotas e estica as diferenças de tempo das tarefas de depois da resposta (o
  atraso do canário da 0029). Conserto: pool fixo de `worker_threads` ou `bcrypt` nativo. Eixo: core (api). Custo:
  médio.
- 🧊 **207.** **Cota e conexões do provedor de e-mail são compartilhadas.** O envio da vítima (com conta/pendente) gasta
  cota de envio e uma conexão do SDK; no limite, o envio de um canário falha por cota. Canal de capacidade, ruidoso.
  Eixo: core (api). Custo: a avaliar.

## AZ. Levantado em 2026-10-07 (esqueci-senha: desfazer e teto por conta atômico — spec `core/0031`)

> Numeração a partir do **208** (o #207 é o último da seção AY; nenhuma outra branch aberta com itens novos).

- ✅ **208.** *(spec `core/0032`, mergeada em `staging` em 2026-10-10, testada no browser)* **O desfazer do reenvio devolve `envios` mesmo com o destino gasto.** `ReenviarConfirmacaoService.desfazer`
  decrementa o contador em toda falha de envio. O `EnviarEmailService` conta o destino (`INCR`) antes do canal, então
  numa queda só do SMTP (ou num SMTP que entrega e lança) cada reenvio, a cada 60 s, gasta um do orçamento por destino
  (5) sem gastar o teto do pendente — que deixa de limitar esse gasto. A 0031 fechou isso no esqueci-senha
  distinguindo `"throttle"`/`RedisIndisponivel` (não gasto) do resto (gasto). Conserto: a mesma distinção no reenvio.
  Eixo: core (api). Custo: baixo.

## BA. Levantado em 2026-10-07 (reenvio e cadastro: desfazer gasto/não gasto e limites na escrita — spec `core/0032`)

> Numeração a partir do **209** (o #208 é o último da seção AZ; nenhuma outra branch aberta com itens novos).

- 🧊 **209.** **Cadastro sem intervalo numa queda do SMTP (R2 da 0032).** A linha criada por um `POST /onboarding` cujo
  envio falha é sempre apagada (C1 do guard: mantê-la travaria o pendente 24 h sem link), então, sem pendente vivo,
  cada POST chama o canal sem esperar 60 s e o teto do pendente não conta. Segura o teto por destino (5/h) e os
  limitadores por rede. Fechar pediria um intervalo por endereço fora da linha (Redis), que não trave quem nunca
  recebeu link. Eixo: core (api). Custo: baixo.
- 🧊 **210.** **Três cópias da detecção de `P2002` por alvo.** `ehLinhaJaCriada` (esqueci-senha, 0031),
  `ehPendenteJaCriado` (cadastro, 0032) e a do `AplicarAssinaturaStripeService` fazem o mesmo (código + alvo como array
  ou string, sem `instanceof`). Extrair para `shared/infra/prisma/`. Eixo: core (api). Custo: baixo.

## BB. Levantado em 2026-10-10 (senha em workers e o cadastro depois da resposta — spec `core/0033`)

> Numeração: o **#211** foi reservado pela `core/0033` desde o rascunho; o #212–#214 nasceram depois, na seção G e na BC.

- ☐ **211.** **Medir em produção a vazão do pool de senha e a fila do cadastro (R1 da 0033).** As filas do pool e a do
  `tarefasCadastro` não têm teto de propósito (descartar pela ocupação reabriria o canal da 0029). A admissão do
  cadastro (`2 × TAMANHO_POOL_SENHA`/s) foi calibrada pela vazão medida no dev (~74 ms por hash, 1 de cada 4 ao fundo);
  numa máquina de 1 vCPU sob rajada de logins, com o hash acima de ~125 ms, o fundo garantido cai abaixo de 2/s e a
  fila cresce devagar (~0,3/s, ~1 MB/h, G5 do guard) — capacidade, não segredo. Medir em produção o tempo por hash e a
  `naFila` do cadastro, e reavaliar `ADMISSOES_CADASTRO_POR_SEGUNDO` e `INTERATIVAS_POR_FUNDO` (sempre por constante,
  nunca pela ocupação). Eixo: core (api, operação). Custo: baixo.

## BC. Levantado em 2026-10-10 (teste funcional do Augusto — e-mail de reserva depois da data)

> Numeração a partir do **214** (o #213 é o último, na seção G; a `core/0033`, ainda em rascunho, reserva o #211 e
> provavelmente a seção BB).

- ✅ **214.** *(spec `agendamento/0038`, mergeada em `staging` em 2026-10-10, testada no browser)* **E-mail sobre a reserva sai depois que o horário já passou.** O worker de notificações
  (`ProcessarNotificacaoService.execute`) não confere a data do atendimento: confere tenant, entitlement, reserva e
  tetos, e envia. O lembrete é um job BullMQ com `delay` calculado no agendamento
  (`AgendarNotificacaoService.reprogramarLembretes`); se o worker não está rodando quando o prazo vence (processo
  parado, deploy, Redis fora), o BullMQ promove todos os atrasados quando ele volta, e eles saem na hora — inclusive
  de atendimentos que já aconteceram. O mesmo vale para confirmação e remarcação enfileiradas nesse intervalo.
  Conserto: o worker descarta lembrete cujo primeiro item já começou e reserva que não esteja `confirmada` (absorve o
  #129); decidir na spec o que fazer com confirmação/remarcação/cancelamento atrasados (o reembolso sai sempre, é
  dinheiro). Eixo: module:agendamento (api). Custo: baixo.

## BD. Levantado em 2026-10-10 (teste funcional da `core/0034` — cancelar reserva que já começou)

> Numeração a partir do **215** (o #214 é o último, na seção BC; a `core/0034`, em `fix/0034-…`, não abre item novo).

- ✅ **215.** *(spec `agendamento/0039`, mergeada em `staging` em 2026-10-11, testada no browser)* **Dá para cancelar
  reserva que já passou.** Nem o painel (`CancelarReservaPainelService`) nem o link do e-mail
  (`CancelarReservaPorTokenService`) conferiam a hora — o lojista cancelava (e devolvia integralmente) um atendimento
  de ontem. Decisão do Augusto: o corte é o **início do primeiro atendimento**, no painel e no link. Conserto: `409
  RESERVA_JA_COMECOU` nos dois caminhos, antes de ler o pagamento; `jaComecou` calculado pelo servidor nas duas formas
  da reserva; o botão some no detalhe, nos conflitos de expediente e na página do token. Devolver depois do início é
  pelo painel do Stripe. Riscos aceitos na spec (R-1 a R-7). Eixo: module:agendamento (api, painel, agendar,
  contracts). Custo: baixo.

## BE. Levantado em 2026-11-10 (recurso por plano — spec `core/0039`)

> Numeração a partir do **216** (o #215 é o último, na seção BD; nenhuma branch aberta numera além dele).

- ☐ **216.** **Checkout abandonado encerra a tolerância.** `incomplete_expired → cancelada` (`STATUS_STRIPE`,
  `packages/contracts/src/core/assinatura.ts`): quem está na tolerância do teste, abre o checkout e desiste (3DS, aba
  fechada) passa a `cancelada` quando o Stripe expira a tentativa (~23 h) — e perde o resto da tolerância por uma compra
  que nunca aconteceu. Anterior à 0039 (R-7 dela). Pensar em `incomplete_expired → null` ("não mexer"), conferindo o
  caso de quem nunca teve outra assinatura. Eixo: core (contracts + api). Custo: baixo.
- ☐ **217.** **Quem pode mexer na cobrança.** `checkout` e `portal` não conferem papel; `podeGerenciarCobranca` só diz
  se existe customer no Stripe. Um `operador` assina, troca de plano e cancela (R-4 da 0039, assim desde a 0005).
  Decidir se fica só com o dono (`owner`), como as abas de Pagamentos. Eixo: core (api + painel). Custo: baixo.
- ☐ **218.** **Teste vermelho em `staging`:** `reservasPainel.http.spec.ts` › "409 RESERVA_NAO_EDITAVEL ao reagendar
  item de reserva não confirmada" responde `503` em vez de `409` (determinístico, ~1 s; visto em 2026-11-10 tanto em
  `staging` quanto na `feat/0039`). Cara de dependência de Redis no caminho do reagendar (trava) sem o servidor falso do
  teste. Eixo: module:agendamento (api, teste). Custo: baixo.

## BF. Levantado em 2026-11-13 (pacote de polish do admin — spec `core/0043`)

> Numeração a partir do **219** (o #218 é o último, na seção BE; nenhuma branch aberta numera além dele).

- ☐ **219.** **A ressincronização aplica com a linha lida antes da ida ao Stripe.** O `RessincronizarAssinaturaService`
  (0013) lê a `Subscription` no começo (`:91-99`) e aplica com ela depois de esperar o Stripe (`:146`): um webhook ou
  uma suspensão concorrente nesse intervalo pode ter `pagamentoPendente` apagado ou `cobrancaPausada` regredida até o
  próximo evento ou rodada. Não concede acesso. Existe desde a 0013 (script e reconciliação); a `core/0043` o tornou
  alcançável por um botão (R6 dela, G4 do guard). O conserto é o da convergência: reler logo antes de aplicar
  (`ConvergirCobrancaDoTenantService.ts:137-145`). Eixo: core (billing). Custo: baixo.

## BG. Levantado em 2026-11-13 (gestão de super-admins pela interface — spec `core/0044`)

- ☐ **220.** **Avisar os outros admins quando uma conta de super-admin nasce ou muda.** A `core/0044` deixou criar,
  redefinir, desativar e reativar pela interface, com reautenticação por TOTP e trilha — mas ninguém é avisado na hora.
  Um e-mail a todos os admins ativos ("fulano criou a conta de beltrano") é o controle de detecção que faltou contra
  bearer roubado (R2/R5 da 0044). Seria a primeira notificação de plataforma (não de tenant). Eixo: core. Custo: médio.
- ☐ **221.** **Anti-replay do código TOTP no login do admin.** A `core/0044` consome o código nas escritas de gestão
  (`totpUltimoPasso`); o login (`ConcluirLoginAdminService`) e a ativação continuam aceitando o mesmo código pela janela
  de ~90 s. Consumir lá também (a mesma coluna serve). Eixo: core. Custo: baixo.
- ☐ **222.** **Conta de admin com autenticador pendente fica aberta indefinidamente.** Quem cria ou redefine a senha de
  uma conta que ainda não ativou o TOTP conhece a senha e pode cadastrar o autenticador no lugar da pessoa (R1 da 0044,
  G5 do guard). Expirar a conta pendente (recusar o `totp_cadastro` quando `senhaAlteradaEm` for mais velho que N horas)
  e invalidar o desafio emitido antes de uma redefinição. Eixo: core. Custo: baixo.
- ☐ **223.** **Trocar a própria senha de admin escolhendo uma.** A `core/0044` só redefine (senha gerada, mostrada uma
  vez). Escolher (com a senha atual + TOTP) é conforto, não segurança. Eixo: core. Custo: baixo.

## BH. Levantado em 2026-11-16 (fundação visual e repaginação do agendar — spec `core/0047`)

> Numeração a partir do **224** (o #223 é o último, na seção BG; nenhuma branch aberta numera além dele).

- ✅ **224.** *(spec `core/0048`, mergeada em `staging` em 2026-11-17, testada no browser)* **Rodada 2 da repaginação: o painel.** A `core/0047` deixou os tokens (rampa 50–950, forma, movimento,
  `font-titulo`) e os componentes (`Esqueleto`, `NumeroRolante`, `ProgressoPassos`, `CheckDesenhado`, `AnelTempo`) em
  `@aurea/ui`, mas só o agendar os usa. O painel precisa do mesmo processo: laboratório com wireframes e movimento,
  validação do Augusto, spec. Inclui carregar a Inter lá (D1 da 0047) e decidir se a forma do estabelecimento vale no
  painel logado. Eixo: core. Custo: alto. *Decidido no laboratório: a forma NÃO vale no painel (fixo em Suave); os
  fundos da página pública viraram Malha com grão, Arcos e Capa, nas mesmas chaves.*
- ✅ **225.** *(spec `core/0049`, mergeada em `staging` em 2026-11-17, testada no browser)* **Rodada 3: o admin** (desktop-first), depois do painel. Eixo: core. Custo: médio. *Decidido no laboratório: navegação lateral, a base das rodadas 1 e 2, trilha por dia, copiar, código em seis caixas e o tempo do desafio; o aviso de cobrança fora do lugar virou só destaque (o Ressincronizar não conserta o caso).*
- ✅ **226.** *(junto da spec `core/0048`, mergeada em `staging` em 2026-11-17: prop `visual="novo"`, usada na agenda e no reagendar do painel e no agendar)*
  **`SeletorDia` no visual novo.** A faixa de dias do agendar ainda é a de antes (o componente é compartilhado
  com o reagendar do painel). Uma prop opcional, como a `agruparPorPeriodo` da `GradeHorarios`, ou junto da rodada do
  painel. Eixo: core (ui). Custo: baixo.
- ☐ **227.** **Erro por campo no formulário de dados do agendar.** A `validarDadosConsumidor` devolve uma mensagem só;
  a 0047 faz o aviso tremer junto do botão. Apontar o campo (borda vermelha, foco nele) pede que a validação diga qual
  campo falhou. Eixo: module:agendamento (agendar). Custo: baixo.
- ☐ **228.** **A forma nos e-mails da reserva** (`agendamento/0015` usa só cor e logo). Eixo: module:agendamento.
  Custo: baixo.

## BI. Levantado em 2026-11-16 (repaginação do painel — spec `core/0048`)

> Numeração a partir do **229** (o #228 é o último, na seção BH; nenhuma branch aberta numera além dele).

- ☐ **229.** **Com o módulo bloqueado, a Conta e os Recebimentos mandam para o paywall.** A casca do painel lê a
  Personalização (o `TemaPainel`, e desde a 0048 o logo do cabeçalho, na mesma query) para aplicar a cor; com o módulo
  bloqueado ela responde `402 ENTITLEMENT_REQUIRED`, e o interceptor (`apps/painel/src/lib/api.ts:126-132`) leva para
  `/assinatura` — mesmo estando em `/conta` ou `/recebimentos`, telas de conta feitas para funcionar fora do paywall.
  Já existia antes da 0048 (R6). Caminho provável: `enabled: moduloLiberado` na query da casca (a cor e o logo caem no
  padrão enquanto bloqueado). Eixo: core (painel). Custo: baixo.

## BJ. Levantado em 2026-11-17 (repaginação do admin — spec `core/0049`)

> Numeração a partir do **230** (o #229 é o último, na seção BI; as branches abertas 0045 e 0046 vão até o #223).

- ✅ **230.** **Repetir a alavanca quando a cobrança não acompanha o status.** *(spec `core/0050`, mergeada em `staging` em
  2026-11-17, testada no browser:
  "Suspender de novo" / "Reativar de novo" na caixa âmbar, com a trava `409 STATUS_MUDOU` na api; o destaque passa a
  seguir o filtro da varredura pelo `cobravelNoStripe` da L2, o que inclui o pagante em carência.)* A `core/0049` só destaca a caixa
  "Cobrança pausada" (suspenso com a cobrança correndo, ou ativo com ela pausada), e só com a assinatura **Ativa**: a
  projeção L2 não traz o status cru nem o id da assinatura no Stripe, e "Em carência" também nasce de um teste local.
  O que acerta na hora é repetir a alavanca (suspender um suspenso, reativar um ativo: o `semEfeito` já converge), mas
  a tela só oferece a ação oposta, e o Ressincronizar responde `tenant_suspenso` sem falar com o Stripe. Um botão
  "Aplicar de novo" pelo mesmo diálogo de motivo, e talvez o pagante em carência no destaque (pede alargar a L2 com
  o status cru, então spec). Eixo: core (admin; api se alargar). Custo: baixo a médio.
- ☐ **231.** **O script de assinatura do dev grava "ativa" sem id do Stripe.** O `apps/api/scripts/assinatura.ts`
  (`:107-113`) põe `status: "ativa"` sem `stripeSubscriptionId`; com o estabelecimento suspenso, o admin destaca a
  cobrança fora do lugar e nada converge, porque a varredura exige o id (`ReconciliarAssinaturasService.ts:274`). Em
  produção não acontece. Avisar no script, ou gravar um id fictício que a convergência reconheça como "sem cobrança".
  Eixo: core (api, tooling). Custo: baixo.
  *Nota (core/0050): a parte da tela está resolvida — o destaque segue o `cobravelNoStripe`, e a linha sem id não acende.
  Falta só o aviso no script.*
- ☐ **232.** **Teto de taxa nas escritas autenticadas do admin.** O `adminRateLimiter` só está nas rotas de login
  (`core/admin/routes.ts`); suspender, reativar, ressincronizar e a gestão das contas não têm limite no servidor, e
  cada repetição da alavanca vai ao Stripe e grava uma linha na trilha. Com um bearer vazado ou um laço no front, não
  há teto. Levantado pelo `invariantes-guard` da `core/0050` (V2). Eixo: core (api). Custo: baixo.
- ☐ **233.** **O desfecho da cobrança na trilha da alavanca.** A E1 sem efeito grava `sem_efeito` **antes** da
  convergência, pelo `registrar` tolerante a falha: a trilha não diz se a repetição pausou, retomou ou não mexeu no
  Stripe, e perde a linha em silêncio se a gravação falhar. Levantado pelo `invariantes-guard` da `core/0050` (V3).
  Eixo: core (api; coluna nova na trilha, então spec). Custo: baixo a médio.
