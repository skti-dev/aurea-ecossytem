# [0032] Avisos por e-mail para o estabelecimento: nova reserva e cancelamento pelo cliente

- Status: concluída (testada no browser pelo Augusto e mergeada em `staging` em 2026-10-05; rev. 3)
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

> Itens **#151 e #152** do roadmap (seção AJ), o "bloco 3" da ordem de ataque de 2026-10-05, numa spec só
> (mesma infra, dois interruptores). Leva junto o **#157** (envio idempotente por job, seção AK) — ver D9.

## Problema / motivação

Hoje **só o cliente final** recebe e-mail do agendamento (0006 → 0014 → 0015 → 0030). O dono do
estabelecimento só descobre uma reserva nova ou um cancelamento abrindo a agenda no painel. Quem atende o
dia inteiro não abre o painel entre um cliente e outro: a reserva das 15h marcada às 14h40 passa batida, e o
horário que o cliente liberou ao cancelar fica vazio porque ninguém soube a tempo de oferecer a outro.

Além disso, a fila de notificações reenvia um e-mail quando um job é reprocessado depois de já ter enviado
(trava perdida, salto de relógio — seção AK). O aviso ao dono é mais um e-mail sujeito a isso.

## Decisões

- **D1. Dois eventos novos, dois interruptores.** `avisoNovaReserva` (#151) e `avisoCancelamentoCliente`
  (#152), booleanos da config do agendamento do tenant, **padrão ligado**. Desligar um não mexe no outro, nem
  em nada que o cliente final recebe.
- **D2. Destinatário = o e-mail do dono da conta**, lido no worker na hora do envio:
  `user.findFirst({ where: { tenantId, role: "owner" }, orderBy: { createdAt: "asc" } })` — o mesmo
  critério da leitura do admin (`DetalharTenantService`). Nunca vem do job, da requisição nem da reserva.
- **D3. "Nova reserva" = toda reserva que vira `confirmada`**, pelos três caminhos que já chamam
  `AgendarNotificacaoService.aoConfirmar`: o `/confirmar` sem pagamento, o "pagar no local" depois de tentar
  pagar (ambos via `posConfirmacao`) e o pagamento online concluído pelo webhook/job
  (`FinalizarPagamentoService.aposConfirmar`). Os três saem de uma transição condicional, então o aviso sai
  **uma vez por reserva**. Reagendamento **não** gera aviso (é o próprio lojista que reagenda, no painel).
- **D4. "Cancelamento pelo cliente" = só o `CancelarReservaPorTokenService`**, na transição real (`cancelou`).
  "Minhas reservas" (0024) cancela pela mesma rota de token (a lista abre a reserva e a tela de token cancela),
  então está coberto sem código no `agendar`. O `CancelarReservaPainelService` **não** avisa o dono.
- **D5. A decisão de enviar é tomada no worker, não na requisição.** O enfileiramento é incondicional (e
  fail-open, como hoje); o worker relê a config do tenant e descarta com `aviso_desligado` se o interruptor
  estiver desligado **naquele momento**.
- **D6. Anti-abuso do aviso — orçamento próprio, calibrado como teto por destino, e o ciclo cortado.**
  - **Chaves separadas.** O aviso **não** passa por `notif:destino:*` nem por `notif:tenant:*`: conta em
    `notif:aviso:tenant:<tenantId>`. O destino é fixo (o dono, cujo e-mail é único na plataforma —
    `User.email @unique`), então o teto por tenant **é** o teto por destino. Assim o aviso nunca gasta o
    orçamento do e-mail do cliente (nem quando o dono agenda no próprio estabelecimento com o mesmo e-mail), e
    o contrário também não.
  - **Teto `NOTIF_AVISO_TENANT_LIMITE` = 40 por janela de 1 h.** Na ordem do movimento real (um salão cheio não
    passa de algumas reservas por hora; cada reserva gera no máximo dois avisos), não 200: o ciclo anônimo
    `hold → confirmar → cancelar` repete no mesmo horário sem sujar a agenda, e ~90 ciclos/h por IP cabem nos
    limites atuais da superfície pública.
  - **Ciclo cortado na origem.** O aviso de nova reserva é **agendado com 2 minutos de atraso**, com `jobId`
    determinístico `aviso-nova-<reservaId>`. Se o cliente cancelar enquanto esse job ainda **espera** na fila
    (estado `delayed`/`waiting`/`prioritized` — nunca um job concluído, que a fila retém por 1 h), o
    cancelamento o remove e **não** enfileira o aviso de cancelamento: o dono não recebe nada sobre uma reserva
    que existiu por menos de 2 minutos (ela também não aparece mais na agenda). No processamento, o aviso de
    nova reserva também descarta se a reserva já não estiver `confirmada` (`reserva_cancelada`). Consequência
    aceita: uma reserva **paga** e cancelada em menos de 2 min também não gera aviso (o reembolso segue o fluxo
    da 0030 e aparece em Pagamentos).
  - **Sem silêncio ao bater o teto.** Na primeira vez que o teto estoura numa janela, sai **um** e-mail fixo
    "Os avisos por e-mail foram pausados até cerca de HH:mm por excesso de movimento (pode ser um volume
    anormal) — confira a agenda" (marca `SET NX` `notif:aviso:pausa:<tenantId>` com o prazo da janela), sem
    nenhum dado de cliente, e um log `[notificacao:aviso-pausa] tenant=<id>` para a operação agir (suspender o
    tenant, bloquear IP). Os demais avisos da janela descartam com `throttle`.
  - **Teto global** `NOTIF_AVISO_GLOBAL_LIMITE` (padrão 3000/h, chave `notif:aviso:global`): o remetente é o de
    toda a plataforma (mesmo motivo do `CONSUMIDOR_CODIGO_GLOBAL_LIMITE`). Para um tenant não calar os outros:
    o global **só é incrementado depois** de o aviso passar no teto do tenant, e **só conta** os avisos além
    do **10º** daquele tenant na janela — estabelecimento com movimento normal nunca é cortado pelo global.
    Estourado, descarta com `throttle` e loga `[notificacao:aviso-global]` (alerta de operação).
  - **Pior caso por caixa do dono, numa hora:** 40 avisos + 1 de pausa + os orçamentos que já existiam e são
    independentes (core 5, aviso de senha 5, e — se ele usar o mesmo e-mail como cliente — notificações 5 e
    códigos de acesso 3).
- **D7. Entitlement estrito para o aviso.** O e-mail ao cliente usa a carve-out de 90 dias (0004) porque
  protege o consumidor-final. O aviso é recurso do módulo **para o assinante**: só sai com
  `situacao?.liberado === true`. Sem assinatura (`situacao` nulo) ou vencida — mesmo dentro da carve-out —
  descarta com `sem_entitlement`. Consequências aceitas: uma reserva confirmada pelo webhook depois do
  vencimento (exceção da 0029) ou um cancelamento pelo token dentro da carve-out não geram aviso; com a
  assinatura vencida o dono também não muda os interruptores (402), o que é coerente.
- **D8. Conteúdo mínimo, com a identidade do tenant.**
  - **Nova reserva** — assunto `Nova reserva — <dia e hora do 1º item> — <estabelecimento>`; corpo: os itens
    (serviço com as escolhas da 0025 **sem a observação**, profissional, dia e hora no fuso do estabelecimento
    — 0028), o bloco "Cliente" (D12) e o botão **"Ver no painel"**.
  - **Cancelamento pelo cliente** — assunto `Reserva cancelada pelo cliente — <dia e hora> — <estabelecimento>`;
    corpo: "O horário já está livre na agenda", os itens, o bloco "Cliente", o parágrafo do pagamento (D10)
    e o botão **"Ver a agenda do dia"**.
  - Faixa com a cor do tenant (0015) e o botão com o contraste garantido da 0031, mais o link em texto.
  - Rodapé fixo: "Você recebe este aviso porque ele está ligado nas Configurações do agendamento." com link
    para `/agendamento/config`.
  - **Nada além disso**: sem token da reserva, sem link do `agendar`, sem `tenantId`, sem valor da reserva na
    "nova reserva", sem id do Stripe, **sem `Reply-To`** (nunca apontar para o e-mail do cliente).
- **D9. O #157 entra junto.** O aviso dobra a exposição ao envio duplicado, e o #157 mexe exatamente no trecho
  do `ProcessarNotificacaoService` que esta spec já reescreve. Custo baixo. A marca é **por execução de job**:
  `notif:enviado:<jobId>:<job.timestamp>` (o `timestamp` de criação não muda num reprocessamento nem numa
  retentativa, mas muda quando um lembrete é recriado com o **mesmo** `jobId` depois de um reagendamento).
  Gravada com `SET NX PX 24h` depois dos portões e do render e **antes** dos tetos e do envio; já marcada ⇒
  `ja_enviada`, sem contar teto. **Qualquer erro depois de marcar** (contador do teto, canal) libera a marca e
  relança (BullMQ re-tenta); só `enviada` e `throttle` mantêm a marca. Vale para **todos** os tipos.
- **D10. Pagamento no aviso de cancelamento.** Lido no worker, por `tenantId`, do pagamento e da sessão paga
  da reserva (nunca do job):
  - sessão com `motivoReembolso = cancelada_pelo_cliente` (qualquer status de reembolso — o texto fala do que
    foi **pedido**) ⇒ "O cliente pagou R$ X online. Cancelou dentro do prazo de devolução: R$ Y voltam para
    ele." + "A taxa de pagamento online (R$ X−Y) não é devolvida." **só se** X−Y > 0;
  - sessão `paga` com contestação que bloqueia o parcial (`consulta`, `aberta`, `perdida`) ⇒ "…há uma
    contestação neste pagamento, então nada foi devolvido pelo agendamento.";
  - sessão `paga` sem contestação ⇒ "…cancelou fora do prazo de devolução: nada foi devolvido.";
  - qualquer outro caso (sem pagamento online, no local, já devolvida pelo lojista antes — que o token trata
    como sem pagamento) ⇒ sem parágrafo.
  O reembolso em si é do job da 0029, e o e-mail "pagamento devolvido" ao cliente (0030) segue sendo o
  registro de conclusão.
- **D11. Os links do painel.** Nova reserva: `APP_PAINEL_URL/agendamento/agenda?dia=<AAAA-MM-DD>&reserva=<id>`
  — a Agenda vai para o dia, alarga a janela consultada se preciso e abre o detalhe quando a reserva chega
  (posicionando o dia pelo 1º item, caso tenha sido reagendada depois do e-mail). Cancelamento:
  só `?dia=` — a Agenda lista só confirmadas, e o detalhe de uma cancelada ofereceria reagendar/cancelar.
  Parâmetro inválido ou reserva não encontrada ⇒ só o dia (ou hoje); depois de lidos, saem da URL. Sem sessão,
  o login leva à agenda de hoje; com a assinatura vencida, o painel leva a `/assinatura` (voltar ao destino
  depois do login é outro item — ver "Fora").
- **D12. Dado digitado pelo cliente no e-mail do dono — o mínimo, neutralizado.** A 0021 (#85) tirou o nome do
  e-mail **ao cliente** porque o anônimo escolhe nome e destino. Aqui o destino é fixo, mas o dono é o alvo de
  maior valor (as credenciais do painel abrem os dados de todos os clientes) e os clientes de e-mail
  transformam domínios em link por conta própria. Então:
  - **Nome:** rotulado "Nome informado pelo cliente"; caracteres invisíveis e de direção removidos (o mesmo
    conjunto proibido do `nomeExibivel`, para linhas anteriores à 0020), normalizado em NFKC e com espaços
    colapsados; **se parecer endereço** (`://`, `www.`, `@`, ou um domínio `x.tld` — inclusive de uma letra,
    como `t.ly`, com pontos homógrafos `。．｡` e TLD não latino —, sem pegar "J. Silva"), vira o texto fixo
    "(o nome informado contém um endereço — veja na agenda)". Escapado no HTML.
  - **Telefone:** o E.164 gravado (já estrito), como texto.
  - **E-mail do cliente: não entra no aviso.** É o campo mais útil para phishing e o telefone já serve de
    contato; o e-mail está na agenda.
  - Nada do cliente no **assunto**; nenhum link gerado a partir do texto do cliente; sem observação (0025).

## Resultado esperado (critérios de aceite)

**Nova reserva (#151)**
- **C1.** Uma reserva confirmada por qualquer um dos caminhos de D3 gera **um** e-mail ao dono, ~2 min
  depois, com o conteúdo de D8, quando `avisoNovaReserva` está ligado.
- **C2.** Com `avisoNovaReserva` desligado no momento do processamento, nada sai (`aviso_desligado`); a
  confirmação e os lembretes do cliente seguem iguais.

**Cancelamento pelo cliente (#152)**
- **C3.** Cancelar pelo token (ou por "Minhas reservas") gera **um** e-mail ao dono com o conteúdo de D8 e o
  parágrafo de D10, quando `avisoCancelamentoCliente` está ligado. Cancelar de novo não gera outro.
- **C3b.** Cancelar até 2 min depois de confirmar não gera **nenhum** aviso (nem de nova reserva, nem de
  cancelamento).
- **C4.** O cancelamento feito no painel **não** gera aviso ao dono (o cliente continua recebendo o dele).
- **C5.** Com `avisoCancelamentoCliente` desligado, nada sai para o dono.

**Config**
- **C6.** As Configurações mostram os dois interruptores dentro do formulário geral, ligados por padrão
  (inclusive sem config salva e com resposta antiga sem os campos), com o diff no modal
  ("Avisar nova reserva por e-mail: Sim → Não"; "Avisar cancelamento pelo cliente por e-mail: Sim → Não").
- **C7.** Os campos são validados por `AgendamentoConfigInput` e salvos pelo `PUT /config` que já existe.

**Tetos, entitlement e idempotência**
- **C8.** O aviso não incrementa `notif:destino:*` nem `notif:tenant:*`; os e-mails do cliente não
  incrementam `notif:aviso:*`. Acima de 40 avisos na janela ⇒ um e-mail de pausa e os demais `throttle`;
  acima do teto global ⇒ `throttle`.
- **C9.** Sem assinatura ou com ela vencida (mesmo na carve-out) ⇒ o aviso descarta com `sem_entitlement`; o
  e-mail do cliente segue a carve-out como hoje. Tenant suspenso ⇒ nada sai.
- **C10.** Um job reprocessado depois de ter enviado não envia de novo (`ja_enviada`) e não conta nos tetos;
  erro do canal ou do contador libera a marca e a retentativa envia; um lembrete recriado com o mesmo `jobId`
  depois de um reagendamento envia normalmente.

**Conteúdo**
- **C11.** Nome com URL/domínio/e-mail vira o texto fixo; nome legítimo ("J. Silva", "Ana Maria") passa; o
  e-mail do cliente e a observação não aparecem; nada do cliente no assunto.
- **C12.** "Ver no painel" abre a Agenda no dia com o detalhe da nova reserva; "Ver a agenda do dia" abre o dia
  do cancelamento; id/dia inválidos ou de outro tenant não quebram a tela.

## Escopo

- **Dentro:** os dois avisos (eventos, render, interruptores, tetos, pausa, atraso, entitlement), o #157 para
  todos os tipos, o deep link da Agenda, a seção nas Configurações, testes e o registro no roadmap.
- **Fora:**
  - voltar ao destino depois do login no painel (item novo do roadmap — exige lista de destinos permitidos);
  - avisar outros usuários ou um e-mail alternativo de avisos;
  - aviso de reagendamento, de pagamento concluído ou de contestação ao dono;
  - WhatsApp, resumo diário/agrupado;
  - restringir os interruptores ao papel `owner` (ver R1);
  - o ciclo `hold → confirmar → cancelar` queimar o `notif:tenant:*` dos e-mails do **cliente** — anterior à
    0032, registrado no roadmap.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** o job carrega só `tenantId` + `reservaId` + `tipo`, com o `tenantId` resolvido
  por quem já o resolvia (slug na pública, conta do evento no webhook). O worker relê **tudo** por `tenantId`:
  reserva `{ id, tenantId }`, dono `{ tenantId, role: "owner" }`, config e personalização (PK = `tenantId`),
  pagamento `{ reservaId, tenantId }`, sessão `{ id, tenantId }`, contestação com `tenantId`. O deep link do
  painel só seleciona dentro da lista já filtrada pelo tenant da sessão.
- **Entitlement:** o aviso exige `situacao?.liberado` (D7). O `PUT /config` já está atrás do
  `ensureEntitlement("agendamento")` do router privado.
- **Superfície:** nenhuma rota nova. A rota de cancelamento por token continua igual (rate-limit, carve-out,
  sem Stripe); só o pós-transição muda, e é fail-open. Volume do aviso limitado por D6 (atraso que corta o
  ciclo, 40/h por tenant com aviso de pausa, teto global); conteúdo digitado neutralizado por D12.

## Impacto por app

- **contracts:** `avisoNovaReserva` e `avisoCancelamentoCliente` em `AgendamentoConfigInput`
  (`z.boolean().default(true)`); enum `TipoAvisoEstabelecimento`; helper exportado que remove os caracteres
  proibidos de texto exibível (reuso do conjunto do `nomeExibivel`).
- **api:** migration (2 colunas), `configSelect`, fila (`remover` devolve se removeu), `AgendarNotificacaoService`,
  `CancelarReservaPorTokenService`, `ProcessarNotificacaoService` (ramo do aviso, tetos, pausa, marca), worker,
  renderizador do aviso, layout extraído, `env` + `.env.example`, testes.
- **painel:** seção "Avisos para você por e-mail" nas Configurações (+ diff), deep link na Agenda.
- **agendar:** nada.

## Contratos de API envolvidos

- `GET/PUT /modules/agendamento/config` — dois campos novos, mesma rota e mesmo papel.

## Notificações (WhatsApp / e-mail)

Três e-mails novos ao dono, pela fila do agendamento (0006): `aviso_nova_reserva`,
`aviso_cancelamento_cliente` e o de pausa (D6, fixo). Idempotência por execução de job (#157) para todos.

## Riscos / questões em aberto

- **R1. Qualquer papel pode desligar os avisos do dono** (o `PUT /config` não tem `ensurePapel`). Hoje só
  existe o dono por tenant (o único `user.create` é o do onboarding), então é teórico; quando houver convite de
  usuários, os dois campos podem migrar para uma rota só do dono, como o pagamento online.
- **R2. Aba aberta antes do deploy da api** (com a config sem os campos em cache) manda o `PUT` com o padrão e
  pode religar um aviso desligado. Com a resposta nova, o formulário devolve os valores atuais. Some no
  primeiro recarregamento.
- **R3. Timeout do provedor depois de entregar** ainda pode duplicar: a marca é liberada na falha para
  preferir duplicar a perder.
- **R4. Conta anterior à 0006** pode ter o e-mail do dono não verificado; o aviso iria para esse endereço,
  limitado por D6. Mesmo pressuposto do aviso de senha (0021).
- **R5. Queda entre marcar e enviar perde o e-mail** (o reprocessamento vê a marca e conclui `ja_enviada`);
  idem se a trava cair no meio de um envio que depois falha. A janela é de milissegundos (um INCR e a chamada
  ao provedor) e é o preço de fechar o duplicado do #157. Aceito e declarado.
- **R7. Cancelar enquanto o aviso de nova reserva está sendo processado** (job ativo, não removível): pode sair
  "nova reserva" descartada (`reserva_cancelada`) e "cancelada pelo cliente" de uma reserva que o dono não viu
  anunciada. Janela de milissegundos a segundos; coerente com a agenda.
- **R8. Contornos do nome que não viram link** (`golpe . com`, `golpe(ponto)com`, IP) continuam passando: exigem
  que o dono redigite o endereço, como qualquer texto do cliente na agenda. O amplificador (o clique) fica fechado.
- **R6. O parágrafo de pagamento é lido na hora do worker**, não no instante do cancelamento: uma contestação
  que mude de estado nesses segundos troca o ramo (contestação × fora do prazo). Residual raro, declarado.
