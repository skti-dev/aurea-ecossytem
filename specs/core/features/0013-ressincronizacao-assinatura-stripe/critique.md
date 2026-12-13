# Crítica adversarial — [0013] Ressincronização da assinatura com o Stripe

- Data: 2026-09-24
- Leitores independentes: `api` · `contracts+painel` · `produto/escopo/riscos`
- Confiança: **alta** (todos os achados 🔴 foram reconferidos contra o código citado)
- Veredito: **NO-GO** → corrigido → ver §Reveredito no fim

> Regra do validador: qualquer premissa ❌ ou invariante não garantida ⇒ NO-GO. Aqui o motivo
> não foram as invariantes — **as três aguentaram** — e sim duas premissas usadas ao contrário
> (P6, P7) e seis defeitos que tornariam a implementação errada ou a DoD infalsificável.

---

## 🔴 Bloqueantes

### B1 — `mostrarPlanos` esconde a vitrine de quem o checkout ACEITARIA
*(levantado, independentemente, pelos três leitores)*

**Falsificado:** `plan.md` — *"Quem já tem assinatura viva no Stripe receberia 409 `JA_ASSINADO`
… a vitrine ali só produz erro"*, materializado em
`mostrarPlanos = estado !== "ativa" && origemDoPrazo !== "periodo_pago"`.

**Evidência:** a condição real do 409 é *"existe assinatura em `STATUS_VIVOS` no customer"*
(`CriarCheckoutSessionService.ts:25,141`) — e `STATUS_VIVOS` não contém `canceled`. Existe teste
afirmando o oposto do que o plano assume: *"assinatura já cancelada no Stripe não impede um novo
checkout"* → **200** (`cobranca.http.spec.ts:450-464`). Como o plano classifica `encerrada` com
âncora como `"periodo_pago"`, **todo lojista que pagou, cancelou e quer voltar** perde a vitrine —
numa tela cujo título continua "Assine para continuar" (`AssinaturaPage.tsx:87-93`) e cuja única
outra saída seria um portal de assinatura morta. Trocou um 409 por um beco sem saída, e em quem
já provou que paga.

**Conserto:** o discriminador não é a origem do prazo; é *"existe assinatura viva no gateway"* —
que o contrato já entrega em `status` (`ativa` ⟺ Stripe disse `active|trialing|past_due`).
`mostrarPlanos = status !== "ativa"`. Bônus: **não depende do campo novo**, então `origemDoPrazo`
volta a servir só à cópia, que é o que ele sabe fazer.

### B2 — A DoD "gates verdes sem edição" é impossível por construção
*(2 leitores)*

**Falsificado:** `tasks.md` a-12 e DoD — *"`assinatura.http.spec.ts` … seguem verdes sem edição"*.

**Evidência:** `assinatura.http.spec.ts:144-158` trava a **lista fechada** de chaves da resposta, e
o comentário diz que é para isso que ele existe (*"a 0006 chegou a acrescentar `planoPretendido`
aqui e o campo saiu"*). `origemDoPrazo` quebra o `toEqual` por construção.

**Conserto:** `assinatura.http.spec.ts` sai da cláusula "sem edição" e ganha tarefa própria:
acrescentar o campo à lista **com justificativa no comentário**, como manda o precedente. A
cláusula continua valendo — e vale mais — para `webhook.http.spec.ts`,
`webhookRoutes.gate.spec.ts` e `admin/routes.gate.spec.ts`.

### B3 — "`webhook.http.spec.ts` verde prova que a extração não mudou comportamento" — não prova
*(leitor api)*

**Evidência:** três comportamentos de `daAssinatura` que **nenhum teste cobre**, e que portanto
podem sumir na extração com a suíte verde:
- linha `Subscription` inexistente ⇒ `sem_tenant` (`ProcessarEventoStripeService.ts:116-122`); não
  há um único `subscription.findUnique.mockResolvedValue(null)` no arquivo;
- `stripeSubscriptionId: assinatura.id` (`:153`) — zero asserções. **É o campo de que o ramo
  `retrieve` da 0013 depende**;
- o **valor** de `sincronizadoEm` (`:161`) — só o ramo `fora_de_ordem` é testado.

**Conserto:** os três casos entram em `webhook.http.spec.ts` **antes** da extração. Só então a
frase "inalterado e verde" significa alguma coisa.

### B4 — O carimbo "instante do `retrieve`" descarta eventos legítimos
*(leitor api; o leitor de produto tinha julgado a tabela sólida — ela é, como comparação das três
opções; o defeito está na implementação do vencedor, não na escolha)*

**Evidência:**
- **resolução:** `foraDeOrdem` compara `criadoEm*1000 < ultimo.getTime()` e a 0005 defende por
  escrito o empate **não-estrito** porque `event.created` tem resolução de segundos
  (`ProcessarEventoStripeService.ts:256-266`). Um `new Date()` com milissegundos anula essa
  tolerância para todo evento do mesmo segundo;
- **corrida na viagem:** o `retrieve` reflete o estado em T₀, não o que acontece **durante** a
  resposta. Cancelamento no portal em T₀+0,2 s ⇒ evento com `created` = T₀ ⇒ carimbo T₀+0,8 s ⇒
  `fora_de_ordem` ⇒ **cancelamento perdido para sempre** (a reentrega bate na mesma guarda);
- **relógios:** hoje a guarda compara Stripe contra Stripe. O plano introduz o **nosso** relógio
  de um lado; 2 min adiantado mata 2 min de eventos legítimos em silêncio.

**Conserto:** carimbo truncado a segundos, do instante **anterior** ao `retrieve`, lido do header
`Date` da resposta do Stripe (mesma base de tempo de `event.created`).

### B5 — O mesmo carimbo na trilha da FATURA apaga um aviso verdadeiro e o blinda contra reentrega
*(leitor api)*

**Evidência:** a defesa "o estado lido já reflete o anterior" vale para o objeto `Subscription`;
**não** vale para faturas. `invoice.payment_failed` de uma proração nascido em T−30 s e ainda na
fila: a ressincronização em T lê `active`, grava `pagamentoPendente:false` e
`cobrancaSincronizadaEm = T`; o evento chega e morre em `foraDeOrdem` (`:194`). E a borda **existe**
nesta casa: upgrade pelo portal é decisão registrada e tem teste (`webhook.http.spec.ts:518-538`).
Some-se `STATUS_STRIPE.unpaid = "cancelada"`: ressincronizar uma `unpaid` grava `encerrada` **e**
`pagamentoPendente:true` no mesmo passo — par que a tela nunca foi desenhada para mostrar.

**Conserto:** a ressincronização **só liga** o aviso (`past_due ⇒ true`), nunca o desliga, e
**não avança** `cobrancaSincronizadaEm`. A trilha da fatura continua sendo dos eventos.

### B6 — O ramo `list` escolhe a assinatura errada — e grava a escolha para sempre
*(leitor api)*

**Evidência:**
- `STATUS_VIVOS` inclui `incomplete`, que `STATUS_STRIPE` traduz para `null` (*"nunca houve acesso
  por esta via"*). Lojista com uma `active` e um checkout abandonado há 10 min: "a mais recente
  viva" é a fantasma. Gravamos o `stripeSubscriptionId` dela ⇒ **o ramo `retrieve` segue a
  assinatura errada para sempre** e a `active` real nunca mais é lida;
- `list({customer})` não discrimina **módulo**. No 2º módulo o mesmo customer terá duas
  assinaturas vivas e a conferência do passo 3 (por *customer*) passa nas duas;
- `stripeSubscriptionId` é `@unique` **global** (`schema.prisma:362`): escolha errada ⇒ `P2002`,
  engolido pelo fail-open. O plano não menciona o `@unique`;
- `STATUS_VIVOS` é `const` **não exportada** (`CriarCheckoutSessionService.ts:25`) — "reusar, não
  copiar" não compila, e o arquivo não está na lista de alterados.

**Conserto:** desempate explícito (`active`/`trialing` > `past_due`; **nunca** `incomplete*`;
empate ⇒ maior `created`), filtro por `metadata.moduleKey`, `P2002` tratado como recusa
explícita, `STATUS_VIVOS` exportado.

### B7 — A disparada oportunista é um amplificador sem teto
*(leitor api)*

**Evidência:** `GET /assinatura` **não tem** `rateLimitCobranca` (`routes.ts:46`, contra `:65`,
`:90`) e não há rate-limit global (`app.ts`). E no plano `reconciliadoEm ← agora` é o **passo 6**,
depois do `aplicar`: se o Stripe falha (429/timeout/503), o fail-open volta **sem carimbar** ⇒ sem
cooldown ⇒ o próximo GET tenta de novo. F5 em laço = uma chamada ao Stripe por request,
exatamente quando ele já está recusando. E o predicado B mantém o gatilho aceso para sempre em
quem abandonou o checkout — onde a chamada é a mais cara (`list limit:100`).

**Conserto:** carimbar `reconciliadoEm` **antes** da chamada (ou em `finally`), qualquer que seja o
desfecho, **e** pôr rate-limit no `GET /` — o próprio `rateLimitCobranca.ts:6-11` diz que o
critério é **custo**, e agora o GET passa a ter custo.

### B8 — `orderBy: { reconciliadoEm: "asc", nulls: "first" }` não compila neste repo
*(leitor api)*

**Evidência:** `@prisma/client@5.22.0`; o tipo gerado é
`SortOrderInput = { sort: SortOrder; nulls?: NullsOrder }` — `nulls` é chave **do campo**. Como
está, o TS lê `nulls` como coluna inexistente. E o efeito importa: em Postgres `ASC` põe NULL **por
último**, então a promessa *"linhas existentes vêm primeiro na primeira rodada"* fica **invertida**.

**Conserto:** `orderBy: { reconciliadoEm: { sort: "asc", nulls: "first" } }`, nos três lugares.

### B9 — A reconciliação só enxerga um lado: nunca corrige evento perdido que **corta** acesso
*(leitor produto)*

**Evidência:** cancelamento no portal cujo `subscription.deleted` se perde ⇒ nosso banco fica
`ativa` com `fimDoPeriodo` **no futuro**. Predicado A falso (período não venceu), B falso (status é
`ativa`). O tenant nunca fica suspeito e usa o módulo de graça até o período passar. Idem downgrade
perdido e `cancel_at` agendado perdido. Pior: **a disparada oportunista — a única independente de
Redis — só detecta eventos que DEVOLVEM acesso**; os que cortam dependem exclusivamente do rodízio
do worker, que o plano declara fail-open e silencioso sem Redis. É a assimetria oposta à que o teto
do A1 foi desenhado para ter.

**Conserto:** ramo **C** no predicado — `status = ativa ∧ reconciliadoEm < agora − N dias` —
para a oportunista também fazer rodízio pobre; e escrever a assimetria na spec.

### B10 — A validação manual da DoD é impossível: o script não monta as duas origens
*(2 leitores)*

**Evidência:** em `scripts/assinatura.ts:56-71`, `em_graca` e `vencida` são **ambos**
`status:"trial"` + `fimDoPeriodo: null` ⇒ origem `"teste"` sempre. Não existe alvo `ativa` com
`fimDoPeriodo` vencido. Como o painel não tem teste de componente (só `lib/retry.spec.ts`), a
única validação dos textos novos depende de um cenário que a ferramenta não produz. Agravante: o
alvo `encerrada` não preenche `stripeCustomerId` ⇒ `podeGerenciarCobranca:false` ⇒ com a regra do
plano, tela de paywall **sem nenhuma saída**.

**Conserto:** alvos `em_graca_pago` / `vencida_pago` (e `stripeCustomerId` fictício) como
**pré-requisito** de p-1/p-2. São ~8 linhas.

---

## 🟡 Ajustes obrigatórios antes de implementar

| # | Achado | Conserto |
|---|---|---|
| A1 | **"Reativar no portal" é premissa não verificada.** `CriarPortalSessionService.ts:35-38` cria a sessão sem `configuration`/`flow_data`; nada no repo descreve o portal reativando assinatura **encerrada**. A única reativação afirmada é a do cancelamento **agendado** (`AssinaturaPage.tsx:112-117`), outro cenário. | Vira **P9**, marcada ❌ até conferência na conta. A cópia não pode oferecer o portal como única saída — casa com B1. |
| A2 | **`encerrada ⇒ "periodo_pago"` mente.** `fimDoPeriodo` é gravado **incondicionalmente** pelo webhook, inclusive quando o status não é aplicado (`ProcessarEventoStripeService.ts:151` vs `:157`): checkout abandonado ⇒ `incomplete` grava a âncora ⇒ depois `incomplete_expired ⇒ cancelada` ⇒ "período pago" para quem **nunca pagou**. E `suspensa` (freio de plataforma) cai no mesmo ramo. | `encerrada ⇒ origemDoPrazo: null` (a âncora ali é de **carve-out**, não de prazo corrente). Com B1, nada de comportamento depende disso. |
| A3 | **"nada compila contra ela ainda" é falso.** Campo obrigatório quebra **6 asserções** `toEqual` em `contracts/src/core/assinatura.spec.ts` (`:20,100,164,176,222,243`) e o literal de `ObterAssinaturaService.ts:47-62` — e a api fica vermelha do passo 1 ao 6. | c-3 passa a incluir "atualizar as 6 asserções"; o repasse em `ObterAssinaturaService` sobe para o passo 1; aceite de c-2 vira `test` verde, não `tsc`. |
| A4 | **`BullMqFilaNotificacoes` não é fail-open** — `enfileirar` **propaga** (`:33-35`); o fail-open é de cada chamador (`ConfirmarReservaService.ts:88-93`). Registrar job repetível no boot sem `try/catch` derruba o arranque sem Redis. E falta tudo do lado produtor: `Queue` nova, **nome sem `:`** (`FilaNotificacoes.ts:3`), token de DI + fake de memória, idempotência do registro, `repeat` vs `upsertJobScheduler`. | Corrigir a frase na spec; a-7 vira 3 tarefas com registro idempotente em `try/catch`. |
| A5 | **A mitigação nº1 do risco nº3 sumiu entre plano e tarefas:** a condição *"sem Redis alcançável"* está no `plan.md` e **não** está em a-8. Sem ela, um ambiente sem Redis roda com a reconciliação inexistente **e sem aviso** — o defeito desta spec, um nível acima. | Repor em a-8, com aceite explícito. |
| A6 | **O aviso de boot não teria pegado o bug que originou a spec:** no `demo` o `STRIPE_WEBHOOK_SECRET` **estava** configurado; faltava o endpoint. E uma consulta de silêncio do ledger **no arranque** é avaliada uma vez num processo que fica dias no ar. | Mover a checagem de silêncio do ledger para **dentro da rodada** de reconciliação, que já roda e já loga. |
| A7 | **a-5 colide com a CLI existente:** `scripts/assinatura.ts:190` é **posicional, slug primeiro** ⇒ `assinatura ressincronizar demo` morre em "Alvo inválido". E `exigirBancoLocal()` (`:113-124`) **bloqueia banco não-local** — o `demo` quebrado está fora do local. | a-5 declara a migração da gramática e o que `exigirBancoLocal` faz no `ressincronizar`. Ver também A8. |
| A8 | **O "script de operação" é um script que se autodeclara de DESENVOLVIMENTO** (`scripts/assinatura.ts:12-17`: *"⚠️ Não é área administrativa"*). O caminho operacional do critério 1 vira "SSH + script de dev + `--forcar` contra produção" — o `psql` da operação que a 0008 aboliu (`roadmap.md:443-444`). | `scripts/ressincronizar.ts` **separado**, sem a guarda de banco local (ele só escreve o que o Stripe disser — idempotente por construção), com `--help` dizendo que é ferramenta de produção **e** item de roadmap registrando a dívida da UI. |
| A9 | **A citação da 0008 é fiel na substância, distorcida no alcance.** A frase entre aspas na spec é **paráfrase**, não literal (`0008/spec.md:349-350`), e o motivo real da proibição — *"escrever nela por fora cria um segundo dono do estado"* (`0008/spec.md:218-220`) — **se inverte** numa ressincronização, que reafirma que o dono é o Stripe. A 0008 deixou como *"precisa de desenho próprio"*, não como porta fechada. E a 0013 nem precisa de escrita: a cegueira do operador se resolve com **leitura** (`reconciliadoEm` + idade do ledger na projeção L2), que nem a 0008 nem o gate proíbem. | Reescrever o "Fora de escopo": citar literalmente, dizer que a **razão** não se aplica, e registrar item de roadmap para a ação pelo admin. |
| A10 | **"env que desliga sem deploy" não existe aqui:** `env.ts:112` é `schema.parse` na importação — muda com **restart**; e o deploy é manual (`context-map.md:69`). Além disso **`src/env.ts` não está na lista de arquivos**, apesar de 4 envs novas. ⚠️ E o projeto já **removeu** um kill-switch assim (`ASSINATURA_ENFORCEMENT` da 0004, `roadmap.md:254-257`) — precedente desfavorável que o plano não cita. | Trocar por *"env + restart"*; acrescentar `src/env.ts` aos arquivos e a a-11. |
| A11 | **Rollback de migration:** o Prisma não tem *down*; `package.json` só expõe `migrate:dev` e não há `migrate deploy`. E dropar/reaplicar `reconciliadoEm` **zera o cooldown**, jogando toda linha para a frente do rodízio. | Reescrever a célula com o comando real e o efeito colateral. |
| A12 | **A "conferência" de `FaixaAssinatura` olhou um ramo de três:** `cobrancaFalhou` tem **precedência** (`FaixaAssinatura.tsx:40-44`), então em `em_graca` + `pagamentoPendente` a faixa omite o prazo enquanto a página nova diz "mais N dias" — duas superfícies com urgências diferentes sobre o mesmo estado. | p-3 deixa de ser "não mexer" e ganha aceite real sobre o ramo de precedência. |
| A13 | **`APARENCIA` por `(estado, origem)` perde a exaustividade** que o `Record<EstadoAssinatura, …>` dava: um `if`/`switch` compila com combinação faltando e explode em `aparencia.tom` — na única tela alcançável com acesso vencido. A casa já pagou essa lição (`admin.ts:248-256`, `z.record → z.object` na 0010). | Tipar de modo que o compilador continue exigindo os 5 estados. |
| A14 | **spec e plan discordam sobre o predicado da varredura:** a spec diz *"o mesmo predicado nas duas disparadas"*; o plano diz **rodízio** *"sem precisar de um predicado perfeito"*. Quem implementar vai chutar, e o chute muda a conta de chamadas ao Stripe. | Uma frase: a varredura **não** filtra por `suspeita`; o predicado serve à oportunista e ao log. |
| A15 | **P7 foi negada com espantalho:** o painel já recebe `trialEndsAt`, `fimDoAcesso` **e** `fimDoPeriodo` — ele *consegue* comparar. A justificativa verdadeira (e melhor) está no próprio plano e não foi usada: inferir no componente duplicaria `graca()` no app mais longe da fonte. | Reescrever o resultado de P7: ❌ **por desenho, não por impossibilidade**. |
| A16 | **Critério 2 mede a coisa errada.** Para o *corte* sobram 7 dias — folga enorme. A exposição real é a **tela**: de `fimDoPeriodo` até a primeira rodada o pagante lê "Seu teste terminou". E há o caso em que a reconciliação lê `past_due`, reescreve os mesmos valores e **o corte acontece como marcado** — o que é legítimo (inadimplência real), mas o plano não separa os dois casos. | Critério com prazo sobre a **tela**; parágrafo no §4 separando inadimplência de dessincronia. |
| A17 | **Roadmap:** o #30 (purga do ledger) ganha requisito novo não registrado — a 0013 promove `max(recebidoEm)` a sinal de saúde, e a purga não pode esvaziar. O #29 (chargeback) encolhe de graça e não é reivindicado. A nota "avisar a SeabraTech" é candidata **em prosa**, não item. | Três linhas no `roadmap.md`. |
| A18 | **Miudezas que custam tempo:** `DesfechoEvento` reusado fora do ledger (nomes que mentem — `"sem_tenant"` sem evento); tipo do `carimbo` indefinido (`foraDeOrdem` recebe **segundos unix**); `CriarCheckoutSessionService` situado em `core/billing` (está em `core/subscriptions`); dependência nova `subscriptions → billing` não discutida; `recibidoEm` → **`recebidoEm`**; citações `:145`/`:222-229`/`:47` deslocadas; a-12 é guarda-chuva; a extração faz **dois** `findUnique` por ressincronização se `aplicar` não receber a linha já lida. | Corrigir. |

---

## 🟥 Escopo: é UMA feature ou três?

O leitor de produto argumenta **três**, com acoplamento zero entre elas, e o plano sugere isso sem
perceber (*"Aqui já dá para destravar o `demo`"*, no passo **4 de 7**):

| fatia | tarefas | depende de |
|---|---|---|
| **A — a verdade sob demanda** | a-1 a-2 a-3 a-4 a-5 a-11 + endpoint | nada |
| **B — a verdade sozinha** (o #31 de verdade) | a-6 a-7 a-8 a-9 a-10 | A |
| **C — a tela conta a história certa** | c-1..c-4 p-1..p-3 | **nada** |

**C não depende de A nem de B**, e é onde mora o 🔴 B1. **A** fecha o incidente real e cabe num
dia. **B** é a única parte que ainda é fundação para falha não observada.

⚠️ E o argumento mais forte contra B, que o plano **não responde**: *"cadastrar o endpoint corrige
100% da falha observada"*. Dos três furos que a spec lista, só o terceiro foi observado, e é o que a
configuração resolve por inteiro. A resposta honesta existe — *um endpoint cadastrado pode ser
deletado, ter o segredo rotacionado, ou ser **desabilitado automaticamente pelo Stripe** após 4xx
persistente, e nada nosso saberia* — mas não está escrita. Sem ela, B é indistinguível da fundação
que o #31 recusou ser. (O argumento *a favor* de A também não foi usado: o Stripe **não reentrega
retroativamente** ao cadastrar um endpoint novo — o `demo` continua quebrado até alguém
ressincronizar.)

---

## ✅ O que resistiu à falsificação

Registrado porque uma crítica que só acusa não informa:

1. **As três invariantes.** Tentou-se construir um caminho em que um `sub_…`/`cus_…` de fora vira
   escopo de escrita: não existe. O alvo sai sempre da PK composta ou da sessão
   (`routes.ts:45`), e o passo 3 do §2 é análogo real da conferência de `metadata.tenantId`
   (`ProcessarEventoStripeService.ts:235-240`) — **recusando em vez de corrigir**.
2. **`resolverAlvo` não é extraído** — o medo declarado na spec (perder a conferência cruzada) não
   se materializa no desenho.
3. **Invariante 2:** nenhuma exceção nova; o veto explícito a tocar `assertAtiva` é a decisão certa
   e vem com gate. `assertAtiva` chama `situacao()` = `findUnique` + função pura; a disparada fica
   **acima**, em `ObterAssinaturaService.execute`.
4. **Invariante 3:** zero rota anônima nova; a superfície do webhook não muda.
5. **A tabela das três opções de carimbo** é honesta — as duas descartadas falham exatamente como
   descrito. O defeito (B4) é da **implementação** do vencedor.
6. **O dispositivo de falsificação da extração** (*"`webhook.http.spec.ts` não é editado"*) é
   genuinamente bom e não dá para forjar — só precisa dos 3 casos do B3 para ter cobertura.
7. **A invariante do contrato** `estado ∈ {em_graca, vencida} ⇒ origemDoPrazo ≠ null`: `graca()` é o
   único produtor desses estados, tem exatamente dois chamadores e ambos passam prazo não-nulo.
8. **A área administrativa não quebra:** os quatro consumidores projetam campo a campo
   (`DetalharTenantService.ts:76-98`, `ListarTenantsService.ts:80-93`, `ResumoPlataformaService.ts:69`,
   `Selos.tsx:33-47`) e `EstadoAssinatura` não muda.
9. **P1** (o período vive nos itens) e **P2** (customer gravado antes da sessão) — confirmadas no
   código e contra a conta real.
10. **#32 (proration) não é invadido.** **P6** (o 409 existe) é **verdadeira** — errada foi a
    conclusão tirada dela (B1).

---

## Veredito

**NO-GO** na versão de 2026-09-24 (primeira redação). Dez bloqueantes, dezoito ajustes, duas
premissas usadas ao contrário e uma DoD infalsificável.

**As invariantes não são o problema** — elas aguentaram os três leitores. O problema é que a
feature, como escrita, (i) quebraria a tela para o cliente que paga, (ii) prometeria uma prova
(gates verdes) que não prova nada, (iii) perderia eventos legítimos por carimbo, e (iv) não teria
como ser validada à mão.

### Reveredito — 2026-09-24, após a emenda

Todos os 🔴 e os 🟡 foram aplicados a `spec.md`, `plan.md` e `tasks.md`, **incluindo o fatiamento
em A/B/C**. Ver o histórico da emenda no fim de cada artefato.

**GO com ajustes** — com duas condições que acompanham a implementação, não a aprovação:
- **P9** ("o portal reativa assinatura encerrada") continua ❌ **não verificada**; a cópia e o
  `mostrarPlanos` foram reescritos para **não dependerem dela** (B1), então ela deixou de ser
  bloqueante e virou conferência a fazer na conta;
- a fatia **B** só entra depois de A rodar e produzir números — é ela que precisa se defender
  sozinha contra *"bastava cadastrar o endpoint"*, agora com o parágrafo que o plano passou a ter.
