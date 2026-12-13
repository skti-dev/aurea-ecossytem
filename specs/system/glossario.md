# Glossário — Aurea

Termos canônicos do domínio. Use estes nomes em código, UI e specs (PT-BR).

- **Aurea** — o ecossistema/plataforma. A empresa é a **SeabraTech**.
- **Módulo** — unidade de produto assinável (ex.: agendamento). Identificado por uma
  `moduleKey` no catálogo.
- **Catálogo de módulos** (`ModuleCatalog`) — lista de módulos disponíveis.
- **Tenant** — o estabelecimento assinante. Raiz do isolamento multi-tenant.
- **Assinante** — usuário humano do lado do tenant (papéis: `owner`, `admin`,
  `operador`). Acessa a superfície **privada** (painel).
- **Consumidor-final** — cliente do estabelecimento que usa o **link público** para
  agendar. **Anônimo** por padrão (nome/contato, sem conta); pode entrar por código (0023).
- **Consumidor** (`Consumidor`) — o consumidor-final **identificado num estabelecimento**
  (agendamento/0023): um cadastro por `(tenant, e-mail)`, criado só quando um código de acesso é
  confirmado. Não é um `User` e não cruza tenants — a mesma pessoa em dois estabelecimentos tem
  dois cadastros.
- **Código de acesso** (`CodigoAcessoConsumidor`) — os 6 dígitos enviados por e-mail para o
  consumidor entrar. Vale 10 minutos, uso único, guardado só como HMAC. **Não é senha**: não
  existe senha de consumidor.
- **Sessão do consumidor** (`SessaoConsumidor`) — o acesso de 30 dias (renovado no uso, com teto
  absoluto de 180 dias desde a entrada — 0024) no cookie `aurea.consumidor`, restrito ao caminho
  do estabelecimento. "Sair" a revoga no servidor **em todos os aparelhos** daquele consumidor
  naquele estabelecimento (0024).
- **Minhas reservas** — a tela do `agendar` em que o consumidor com sessão vê as próprias reservas
  naquele estabelecimento (próximas e dos últimos 12 meses), vinculadas pelo **e-mail provado**,
  incluindo as feitas anonimamente antes (agendamento/0024). A `Reserva` não tem `consumidorId`.
- **Falta** (`Reserva.faltaEm`) — o cliente não veio (agendamento/0043). A equipe marca no detalhe da reserva, na
  agenda, só depois do início, e pode desfazer. Não é um status: a reserva segue `confirmada`. Vale quando a marca é do
  início atual em diante (reagendar limpa). Só registro: o cliente não vê nem recebe nada.
- **Anotação do cliente** (`AnotacaoCliente`) — nota curta da equipe sobre um cliente (agendamento/0045), com data e
  autor, presa à chave do cliente da área de clientes. Toda a equipe cria, edita e exclui; até 50 por cliente, 500
  caracteres cada. Só no painel: o cliente não vê, e nada sai em notificação. A exclusão da conta do consumidor (0041)
  não a apaga; a eliminação dos dados do cliente (0046) apaga.
- **Eliminação dos dados do cliente** — a pedido do cliente (LGPD, art. 18, VI), o **dono** apaga no painel o que
  identifica o cliente no estabelecimento (agendamento/0046): as reservas e os pagamentos ficam **anonimizados** (sem
  nome, telefone, e-mail e observações), as anotações e o cadastro do consumidor são apagados. Recusada enquanto houver
  pendência (reserva futura, pagamento em andamento, devolução pendente, contestação aberta). Confirma digitando
  ELIMINAR; fica um **registro de eliminações** (append-only, sem dado da pessoa). Não confundir com a exclusão da conta
  (0041), que o próprio consumidor faz e que mantém as reservas.
- **Cliente removido** — como a agenda mostra uma reserva cujos dados do cliente foram eliminados (0046): sem contato e
  sem anotações; horário, serviço e valor continuam.
- **Juntar clientes** — o **dono** diz que dois clientes da área são a mesma pessoa (dois e-mails, ou um e-mail e um
  telefone de reservas antigas): o cliente aberto fica (a **principal**) e o outro passa a ser um **contato juntado**
  dele. As reservas não são reescritas; a área mostra os dois como um (agendamento/0048). No máximo 5 contatos.
- **Contato juntado** — um e-mail ou telefone que aparece como outro cliente; no detalhe, em "Também aparece como"
  (agendamento/0048).
- **Separar** — devolve um contato juntado a cliente próprio, com as reservas e as notas que nasceram com ele
  (agendamento/0048).
- **Atendimentos ao mesmo tempo** — opção do estabelecimento (Configurações) que deixa o cliente marcar dois serviços
  no mesmo horário, cada um com um profissional diferente: manicure e pedicure juntas, o corte de dois filhos
  (agendamento/0049). Desligada por padrão; o mesmo profissional nunca atende dois ao mesmo tempo.
- **Exportar a lista de clientes** — o **dono** baixa, na tela de clientes, um CSV com nome, e-mail, telefone, os
  contadores, última visita e próxima reserva (agendamento/0047). Sem anotações e sem ids; no máximo 10 por hora.
- **Ver cliente** — no detalhe da reserva da agenda, abre o detalhe do cliente daquela reserva (agendamento/0047). O
  caminho contrário é o **Abrir** de cada reserva no detalhe do cliente, com as mesmas ações da agenda.
- **Tipo** (`Tipo`) — uma pergunta que o estabelecimento cadastra uma vez e vincula a vários
  serviços, como "Cor" numa pintura (agendamento/0025). A forma de escolha ("uma opção" ou
  "várias") é do tipo; o "obrigatório" é do **vínculo** com cada serviço (`ServicoTipo`).
- **Opção** (`OpcaoTipo`) — uma resposta possível de um tipo ("Loiro"), com acréscimo de preço e
  de duração. Na tela é "opção", não "valor": no painel "valor" já quer dizer preço.
- **Escolha** — o que o consumidor escolheu para um item da reserva ("Cor: Loiro"), **congelado**
  no item (`ReservaServico.escolhas`) com nomes e acréscimos. Mexer no catálogo não reescreve a
  reserva, e ninguém a edita depois de confirmada. O valor e a duração do item já incluem os
  acréscimos.
- **Conta vinculada** — a conta de recebimento que o lojista **já tinha** no Stripe e ligou ao Aurea pelo OAuth do
  Connect ("Já tenho conta no Stripe", core/0041, #132), em oposição à **criada** pelo cadastro hospedado (0020). Mesmo
  modelo de dinheiro; a diferença é que pendências se resolvem no Stripe do lojista (o link de cadastro hospedado não
  serve para ela). Trocar a conta atual por uma vinculada só vale se a atual foi desconectada ou **nunca cobrou**.
- **Conta de recebimento** (`ContaRecebimento`) — a conta Stripe Connect em que o **estabelecimento
  recebe** dos clientes dele (core/0020). Uma por tenant, com painel Stripe próprio: o lojista é o
  vendedor oficial. Não confundir com a **assinatura**, em que a SeabraTech **cobra** o lojista. O
  "cadastro da conta de recebimento" é o formulário hospedado pelo Stripe — outra coisa que o cadastro
  do estabelecimento (0006) e o cadastro do consumidor (0023). `podeCobrar` diz se ela está pronta, e
  **não é entitlement**.
- **Pagamento online** — o cliente final pagando no ato da reserva, pela conta de recebimento do
  estabelecimento (épico #18; a cobrança em si é a 18b).
- **Taxa de pagamento online** — a linha que o cliente final vê somada ao preço, cobrindo a tarifa do
  Stripe daquele meio (cartão ou Pix) e o 1% da plataforma, para o lojista receber o preço cheio
  (decisão D2 do #18). Definida aqui para a 18b usar este nome.
- **Modo de cobrança** (`ModoPagamentoOnline`) — escolha do DONO do estabelecimento (agendamento/0029, D4):
  **desligado**, **opcional** (o cliente escolhe pagar agora ou no local) ou **obrigatório**. Só pode ser ligado com a
  conta de recebimento `podeCobrar`; se a conta deixar de poder cobrar, cai para "no local" sozinho (E4).
- **Sessão de pagamento** (`SessaoPagamento`) — uma ida do cliente ao Checkout hospedado do Stripe, num meio (cartão
  ou Pix). No máximo três por reserva (tentar de novo, trocar de meio), dentro de 75 min. O dinheiro vive na sessão:
  cada uma tem o próprio valor, `PaymentIntent` e reembolso. Não confundir com a sessão do consumidor (0023).
- **Reembolso** — a devolução INTEGRAL de uma sessão paga (preço + taxa de pagamento online; e o 1% da plataforma,
  G1), pedida ao Stripe pelo servidor. Na 0029 acontece quando o **estabelecimento** cancela uma reserva paga e
  quando o pagamento chega sem horário ou numa sessão encerrada (E3). O Stripe não devolve a tarifa dele: ela sai do
  recebimento do lojista (D1). Desde a 0030 existe também a devolução **parcial**: quando o **cliente** cancela
  dentro do prazo do lojista, volta o preço dos serviços; a taxa de pagamento online (e, por decisão Q1 do gate, o
  1% da plataforma) não volta. Quem devolve é o job; a rota do cliente só grava o pedido.
- **Devolução de cortesia** (motivo `cortesia`) — o **dono** devolve pelo painel, com o valor que escolher (até o preço
  dos serviços), uma reserva paga que o cliente cancelou fora do prazo (agendamento/0050, #141). Só sem contestação e
  sem devolução anterior pelo Stripe; uma por pagamento; a taxa e o 1% não voltam. Na tela Pagamentos e no detalhe da
  reserva aberto pela área de clientes.
- **Prazo de devolução** (`prazoReembolsoHoras`) — até quantas horas antes do primeiro atendimento o cliente que
  cancela uma reserva paga recebe o preço de volta (agendamento/0030, D6/H1). Padrão 24 h, de 0 a 720; só o dono
  muda. Vale o prazo que o cliente viu ao pagar (gravado na sessão). Fora dele, cancelar libera o horário sem
  devolução.
- **Contestação** (`ContestacaoPagamento`) — o cliente pede o dinheiro de volta ao banco (chargeback no cartão, MED no
  Pix), não a nós (agendamento/0030, #137). O Aurea registra e mostra; quem responde é o lojista, no painel do Stripe
  dele (D1). **Consulta** = pré-disputa do banco (não bloqueia a devolução integral); **aberta** ou **perdida**
  bloqueiam qualquer devolução automática — devolver de novo pagaria duas vezes.
- **Tela Conta** — `/conta` no painel (core/0021): os dados de quem está logado e a troca de senha. Fora do
  paywall, para todos os papéis, aberta pelo cabeçalho. É de CONTA, não de módulo. Desde a core/0040 (#78), também o
  **nome do estabelecimento** (antes na Personalização, atrás do paywall).
- **Histórico do nome** — a trilha append-only das alterações do nome do estabelecimento (`historico_nome_estabelecimento`,
  core/0016), mostrada ao DONO na tela Conta como "Alterações do nome" (core/0040, #77a): de → para, quem alterou (pelo
  nome; "Usuário removido" se não existe mais) e quando, as 50 mais recentes. Não aparece na área administrativa.
- **Trocar a senha** — o fluxo de quem está logado e SABE a senha atual (core/0021): sem token e sem e-mail. Não
  confundir com **redefinir** a senha (0007), o fluxo de quem a PERDEU, por link no e-mail. As duas derrubam as outras
  sessões; só a troca mantém a sessão de quem a fez.
- **Aviso de senha alterada** — o e-mail "Sua senha do Aurea foi alterada" (core/0021, #42), enviado nas duas formas
  de mudar a senha. Diz por onde ela mudou e oferece "redefina a senha agora" (link simples para `/esqueci-senha`, sem
  token). Não reverte nada: a senha antiga não volta.
- **Aviso ao estabelecimento** — e-mail ao DONO da conta sobre a própria agenda (agendamento/0032): "Nova reserva"
  (~2 min depois da confirmação) e "Reserva cancelada pelo cliente" (só o cancelamento pelo token / Minhas reservas,
  nunca o do painel). Dois interruptores na config, ligados por padrão. Diferente do e-mail ao cliente: exige a
  assinatura em dia (sem carve-out), tem teto próprio e leva o mínimo do que o cliente digitou, neutralizado.
- **Trava do job (BullMQ)** — chave Redis com prazo que diz "este worker está processando o job" (core/0023). O
  worker a renova enquanto processa; se ela expira (processo morto, salto de relógio do Redis, pausa longa), o job é
  dado como **travado** (stall) e volta à fila. Na api: 120 s, renovada a cada ≤ 30 s (`TRAVA_DOS_WORKERS`).
- **Trava de negócio (renovada)** — chave Redis que serializa um trecho de código sobre um recurso (o pagamento e a
  reserva no reagendar; até a 0034, também o horário no caminho tardio e no reagendar) — agendamento/0033. Sempre pelo `comTrava`: 120 s,
  renovada a cada 30 s enquanto o corpo roda (tolera ~90 s de salto de relógio do Redis), até ~5 min. O corpo só
  decide; ação demorada roda depois de soltar. Perdida ⇒ aviso `[trava:<rótulo>]`. **Não** confundir com o **hold**
  (prazo de checkout, decidido pelo `expiraEm` no banco).
- **Trava da ocupação** — trava consultiva do **Postgres** por (tenant, profissional), tomada no início da transação
  que grava a agenda (agendamento/0034, `ocupacao.ts`). Sem espera (`pg_try_advisory_xact_lock`): ocupada ⇒ a
  transação inteira é refeita até 3 vezes, com pausa fora dela. Sob a trava, a ocupação é **relida por intervalo** com
  o mesmo predicado do motor — é ela que impede dois atendimentos sobrepostos do mesmo profissional (10:00 de 60 min ×
  10:30 de 30 min). Morre com a transação: sem prazo, sem relógio. Toda escrita que **ocupa** a agenda (criar hold,
  reagendar, confirmar, pagar, "no local", prolongar) passa por ela. **Não** confundir com a chave do **hold**
  (`hold:<tenant>:<profissional>:<instante>`), que continua como prova de dono.
- **Stall (job travado)** — job ativo encontrado sem trava pelo verificador do BullMQ e devolvido à fila. Com a trava
  da 0023, quase sempre significa processo morto. Mais de 2 stalls no mesmo job ⇒ falha (só jobs avulsos; os de
  agendador repetível nunca falham por stall).
- **Desligamento gracioso** — o que a api faz ao receber `SIGTERM`/`SIGINT`/`SIGHUP` ou o pedido do runner de dev
  (core/0024): para de aceitar HTTP e espera os jobs ativos terminarem (em paralelo), depois fecha filas, conexões
  Redis e o banco, tudo dentro de `DESLIGAMENTO_PRAZO_MS`. Evita o stall de um restart. Estourado o prazo, sai assim
  mesmo (o job volta pela trava). Só um segundo **sinal** força a saída na hora.
- **Runner de dev** — `apps/api/scripts/dev-servidor.mjs` (core/0024), que substituiu o `ts-node-dev`: vigia os
  arquivos e, no restart, pede o desligamento à api por IPC e espera, em vez de matá-la na hora (no Windows, o kill
  não roda ouvinte nenhum).
- **Assinatura / Entitlement** (`Subscription`) — direito de um tenant a um módulo, com
  `status` (`trial`, `ativa`, `suspensa`, `cancelada`).
- **Plano** (`Subscription.planoKey`) — o degrau da assinatura: **Básico**, **Standard** ou **Premium** (nessa ordem
  de capacidade). O teste grátis vale como Básico. Muda pelo preço que o Stripe manda, e só com a assinatura valendo
  (core/0039).
- **Recurso de plano** — parte de um módulo que só um plano libera (core/0039), como as **Promoções** (#212) no
  Premium. Lista fechada em `RECURSOS_DE_PLANO`. Descer de plano **guarda e pausa**: nada é apagado; o recurso deixa de
  valer e, no painel, aparece **travado** com o convite para mudar de plano.
- **Promoção** (agendamento/0044) — desconto (% de 1 a 90, ou valor fixo) em serviços escolhidos ou em todos, num
  período de datas, em dias da semana e, se quiser, numa faixa de horário — tudo pelo **início** do atendimento, no
  fuso do estabelecimento. Duas no mesmo horário: vale a de **maior desconto**, sem somar. O preço com desconto nunca
  fica abaixo de R$ 1,00. Pausar desliga sem apagar. Recurso **Premium**.
- **Preço cheio** — o preço do item sem a promoção (serviço + opções). A reserva guarda o pago, o cheio e o nome da
  promoção (snapshot do hold): mudar ou apagar a promoção, ou reagendar, não muda o preço da reserva.
- **Plano insuficiente** — o `402 PLANO_INSUFICIENTE`: o estabelecimento tem o módulo, mas não o plano do recurso. Não é
  o bloqueio (`ENTITLEMENT_REQUIRED`): o painel não leva à tela de Assinatura, só mostra o recurso travado. Nunca sai
  na superfície pública.
- **Superfície privada** — `apps/painel`: assinante logado configura/gerencia.
- **Superfície pública** — `apps/agendar`: página anônima do link compartilhável.
- **Superfície de plataforma** — `apps/admin`: a SeabraTech operando o próprio ecossistema.
  Nem pública anônima nem privada de tenant: **privada de plataforma**. É a única superfície
  que cruza tenants, por exceção declarada.
- **Super-admin** (`PlatformAdmin`) — pessoa da SeabraTech com acesso à superfície de
  plataforma. **Não é um `User`**: tabela própria, sem `tenantId`, porque todo `User` pertence
  a um estabelecimento e um super-admin não pertence a nenhum.
- **Trilha** (`AuditoriaAdmin`) — registro append-only de toda escrita e todo evento de
  autenticação do super-admin. Guarda quem, o quê, quando, sobre qual tenant e por quê.
- **Alavanca** — a escrita de `Tenant.status` (suspender/reativar). O freio da plataforma.
- **Invariantes** — as 3 regras não negociáveis (isolamento, entitlement, superfície
  pública). Ver `invariantes.md`.
- **Contrato** — tipos/schemas em `@aurea/contracts`, fonte única entre back e front.
