# As 3 invariantes do Aurea

Não negociáveis. Todo spec/plan/tasks e todo código de módulo respeita as três. São
para o Aurea o que a auditoria obrigatória era para o Iara.

## 1. Isolamento por tenant

Todo dado pertence a um tenant; toda consulta/mutação filtra por `tenantId`.

- **Privada:** o tenant vem do **usuário autenticado** (`req.user.tenantId`), nunca de
  header/param — impede acesso cruzado. Ver `withTenant` em
  `apps/api/src/shared/http/middlewares/withTenant.ts`.
- **Sessão esperada (core/0018):** o cookie é do navegador e muda por baixo de uma aba quando
  outra entra ou sai. O painel declara no header `x-aurea-sessao` o usuário da tela, e o
  `ensureAuthenticated` recusa com `409 SESSAO_DIVERGENTE` quando ele não é o dono do cookie, em
  todo método e **antes** do `withTenant`. O header só pode recusar, nunca escolhe tenant. Sem o
  header, segue como antes. **Única rota isenta: `GET /auth/me`** (a porta de reconciliação, via
  `ensureAuthenticatedSemSessaoEsperada`), travada por `sessaoEsperada.gate.spec.ts`.
- **Sessão encerrada no painel (core/0038):** um `401` (`UNAUTHENTICATED`/`SESSAO_REVOGADA`) numa
  rota privada **não** derruba a sessão no cliente: pede ao `me`, pela mesma reconciliação do `409`,
  e só o `401` do `me` leva ao login (época, limpeza, remonte em `lib/sessao.ts`). O `sair` só limpa
  a tela se o `POST /auth/logout` voltou; se falhou, a tela continua da sessão que o cookie ainda é.
  Travado por `sessao.gate.spec.ts` (G9).
- **Pública:** o tenant vem do **slug do link** (`:tenantSlug` / header `x-tenant-slug`).
- **A exceção da área administrativa (0008; alargada pela core/0043):** `/admin/*` cruza tenants **de propósito**, por
  uma lista fechada de **seis leituras nomeadas** — L1 (lista), L2 (um tenant: dono, cobrança com os carimbos
  `sincronizadoEm`/`reconciliadoEm` e, desde a 0043, a conta de recebimento pela PK `tenantId`, só estado/origem/`acct_…`,
  nunca pendências, Pix ou repasses; desde a 0050, o booleano `cobranca.cobravelNoStripe`, derivado do id da
  assinatura e do status da linha, que nunca saem), L3 (agregados), L4 (a trilha, com o nome dos alvos da página por `id in`), E1
  (suspender/reativar; desde a 0050 com `repeticao: true`, que recusa com `409 STATUS_MUDOU` antes de qualquer escrita
  se o status mudou) e E2 (ressincronizar a assinatura com o Stripe pelo caminho único do billing, 0043). Desde a
  core/0044 a superfície tem **16 rotas**: as cinco a mais (G1–G5, gestão das contas de super-admin) **não** cruzam
  tenant — `PlatformAdmin` e a trilha não têm `tenantId` — e ficam fora da lista acima, em `core/admin/services/contas/`,
  que o gate trava a tocar só `platformAdmin` (pela operação, qualquer receptor), com imports por allowlist, um único
  SQL cru (o `FOR UPDATE` do último admin) e nenhum `tenantId`. Toda escrita reautentica pelo TOTP de quem age, no
  contador por conta do login e com o código consumido (`totpUltimoPasso`); a senha gerada sai só no corpo, com
  `Cache-Control: no-store`. Efeito declarado: criar credencial que vê todos os tenants deixou de exigir acesso ao banco
  (R1 da 0044). A L4 ganhou `alvoAdminEmail` (coluna da própria trilha, sem leitura nova).
  A api não passa a saída pelo zod: a projeção é o `select` explícito + o objeto literal, e os testes HTTP afirmam as
  chaves exatas do JSON; o `core/admin/routes.gate.spec.ts` trava serviços, rotas, imports, a forma da leitura da L4 e
  as chaves dos schemas de saída. Cada alargamento é decisão de spec.
- **Sessão do consumidor (agendamento/0023):** a superfície pública tem um acesso opcional, e ele
  **não** é uma segunda fonte de tenant. A sessão vai para `req.consumidor` — **nunca** `req.user`,
  que faria o `withTenant` trocar o slug pelo usuário — e só vale quando `sessao.tenantId` e
  `consumidor.tenantId` são o tenant do slug; senão a requisição segue **anônima**, sem erro. O
  cookie tem `path` do estabelecimento (defesa em profundidade). A lista exata de rotas que leem a
  sessão é travada por `modules/agendamento/publicRoutes.gate.spec.ts`, e nelas o portão de
  assinatura vem **antes** do leitor de sessão (0024).
- **Excluir a conta do consumidor (agendamento/0041, #109):** `POST /consumidor/excluir` apaga, numa transação, as
  sessões, o código vivo e o cadastro do consumidor **da sessão** — `deleteMany` por `tenantId` + dono, com o dono
  vindo só de `req.consumidor`; o corpo é a confirmação estrita `{ confirmacao: true }`, sem identidade. As reservas
  ficam (são registro do estabelecimento; o vínculo é o e-mail). Está na carve-out, como o `sair`.
- **Sessões do consumidor na alavanca do admin (agendamento/0041, #108):** suspender ou reativar apaga as sessões de
  consumidor do **tenant-alvo**, dentro da transação da mudança de status (suspender sem efeito: depois da auditoria,
  tolerante a falha). O núcleo não importa o módulo: chama a porta `RevogarSessoesPublicasDoTenant`
  (`core/tenants`), que o `container.ts` liga à implementação do agendamento. É a única escrita da área
  administrativa numa tabela de módulo, e só `sessaoConsumidor.deleteMany({ where: { tenantId } })`, sem ler nem
  devolver — travado pelo `core/admin/routes.gate.spec.ts` (modelos do consumidor proibidos em `core/admin`; lista
  fechada de imports da alavanca) e pelo `modules/agendamento/revogarSessoes.gate.spec.ts` (o fonte da
  implementação). Não é uma leitura cruzada a mais: é escrita sobre o tenant do path, como a própria alavanca.
- **Minhas reservas (agendamento/0024):** o dono é **sempre** o e-mail da sessão — a query é
  estrita e não tem campo de e-mail —, e toda leitura filtra `tenantId` + `consumidorEmail`. As
  rotas com dado de uma pessoa saem com `Cache-Control: no-store` (`semCache`, travado no mesmo
  gate).
- **Tipos do serviço (agendamento/0025):** os vínculos, tipos e opções são lidos com `tenantId`
  **também nas relações** (`tiposDoServicoSelect`: `where: { tenantId, tipo: { tenantId } }` nos
  vínculos, `where: { tenantId }` nas opções), e a escolha do consumidor é validada e calculada no
  servidor **sempre** (`resolverEscolhas`), também quando o cliente não manda `opcoes` — é o que
  garante o tipo obrigatório. O cliente só manda ids; preço e duração nunca vêm dele. As rotas de
  `/slots` montam a chamada ao motor campo a campo, nunca `...q`.
- **Promoções (agendamento/0044):** `Promocao` e `PromocaoServico` têm `tenantId`; escrita e leitura por `{ id,
  tenantId }`; os serviços escolhidos são conferidos como do tenant na transação; no `PUT`, a posse (`updateMany`) vem
  ANTES de trocar os vínculos; o vínculo é lido com `where: { tenantId }`. O preço promocional **nunca vem do cliente**:
  o hold recalcula pela mesma função pura (`melhorPromocao`) que anota os horários, com o início local tirado do
  INSTANTE no fuso do tenant. Só o CRUD (`services/promocoes/`) e o `PromocoesVigentesService` tocam os modelos —
  lista fechada e grafo de imports a partir do `publicRoutes.ts` e do hold, travados por `promocoes.gate.spec.ts`.
- **Pagamento na reserva (agendamento/0029):** `PagamentoReserva` e `SessaoPagamento` têm `tenantId`, e toda escrita
  passa pelo escritor único (`pagamentoWriters.gate.spec.ts`) com `tenantId` e o status de origem no `where`. O
  webhook resolve o tenant pela conta do evento (0020) e acha a sessão **no nosso banco** por `{ tenantId,
  stripeContaId, id }` antes de qualquer chamada ao Stripe; relê o objeto com o `acct_` gravado na sessão. A
  `metadata` e o `client_reference_id` do Stripe nunca são lidos.
- **Vínculo da conta Stripe existente (core/0041, #132):** as rotas `POST /recebimentos/vinculo` e
  `/vinculo/confirmar` são do dono, atrás de sessão, fora do entitlement (conta). O `state` do OAuth é guardado só pelo
  hash, preso a `tenantId` **e** `userId` do servidor, e consumido por `deleteMany` com os dois da sessão **antes** de
  trocar o código no Stripe (trocar duas vezes revoga a conexão). O `acct_…` vem só da resposta do Stripe à troca,
  feita com a chave da plataforma; o corpo traz só `code` e `state`, estrito. A escrita é do escritor único, com a regra
  de troca no `where` (desconectada ou nunca cobrou); a porta `HistoricoCobrancasDaConta` (agendamento) confere as
  sessões de pagamento com `tenantId` e `stripeContaId`. `oauth.deauthorize` só para `acct_` sem linha **viva** (uma
  conexão OAuth é da plataforma). Travado por `contaRecebimentoWriters.gate.spec.ts` (quem toca o `state`, a troca do
  código num arquivo só e depois do consumo, tokens do OAuth nunca referenciados, o `deauthorize`) e
  `recebimentos.gate.spec.ts` (rotas e pilhas exatas).
- **Varreduras de sistema** — os jobs da reconciliação de assinaturas (0013) e de pagamentos da reserva (0029)
  cruzam tenants por natureza: selecionam **só** `{ id, tenantId }` e relêem cada linha por `{ id, tenantId }`. Não
  devolvem dado a ninguém. Não são exceção à invariante 1 no sentido do admin (não servem leitura a uma pessoa).
  Desde a core/0035 a reconciliação tem um passo a mais, a **convergência da pausa da cobrança**: seleciona só
  `{ tenantId }` das linhas em que `Subscription.cobrancaPausada` diverge do `Tenant.status`, e o
  `ConvergirCobrancaDoTenantService` relê tudo por esse id e confere o dono da assinatura no Stripe (`customer` e
  `metadata.tenantId`) **antes** de escrever lá. A alavanca do admin (suspender/reativar) roda a mesma convergência
  e o aviso ao dono pelo id do path: lê `Subscription`, a assinatura no Stripe e os `owner` **do tenant-alvo**, sem
  devolver ao admin nada além de `cobranca` (o resultado da pausa). O admin importa de `core/billing` só a
  convergência e, desde a core/0043, a **ressincronização** (`RessincronizarAssinaturaService`, para a E2), e de
  `infra/stripe` só `cobrancaConfigurada` (`core/admin/routes.gate.spec.ts`). `core/admin` não escreve **direto** em
  `Subscription`; as duas escritas a alcançam só **transitivamente**, pelo caminho único do billing, que aplica o que o
  Stripe disser e confere o customer do tenant.
  A **limpeza de vencidos** (core/0037, `core-limpeza`, #38/#44) é a terceira, e a mais estreita: **não lê** linha
  nenhuma — apaga `cadastros_pendentes` e `tokens_redefinicao_senha` só por `expiraEm < agora`, e não devolve nada.
  `cadastros_pendentes` nem tem `tenantId` (o tenant ainda não existe). O `cadastroPendente.gate.spec.ts` (G5) trava
  que ela só faz `deleteMany` por `expiraEm` e não conhece `senhaHash`.
- **Avisos de conta pela fila (core/0037):** o job leva o `tenantId` do servidor (o usuário da sessão, o dono do token
  de redefinição ou o tenant-alvo da alavanca) e só ids; o worker relê o destinatário por `{ id, tenantId }` (o dono
  também por `role: "owner"`). Job com o par trocado termina em `ausente`.
- **Agregação por cliente (agendamento/0042, área de clientes):** a única leitura que AGRUPA reservas por pessoa
  (e-mail; telefone nas antigas sem e-mail) é um SQL parametrizado (`consultaClientes.ts`) que filtra o `tenantId` na
  reserva **e** no item (também no `ON` do `JOIN`), **antes** do `GROUP BY` — não existe agregação global por e-mail
  ou telefone que depois se filtre. A chave do cliente vem do corpo do `POST /clientes/consultar`, mas só restringe
  dentro do tenant do usuário (outro tenant ⇒ `404`). A área lê só `Reserva`/`ReservaServico`, nunca o cadastro do
  consumidor (o que a 0041 apaga). O `clientes.gate.spec.ts` trava as duas coisas. A **busca** (agendamento/0043) é um
  `HAVING` sobre os grupos que saíram desse CTE, com o termo só como parâmetro (curingas escapados): nunca filtra as
  reservas antes do agrupamento nem as junta de outro tenant.
- **Anotações do cliente (agendamento/0045):** `AnotacaoCliente` tem `tenantId` + índice e é presa à chave do cliente
  (e-mail/telefone), nunca ao `Consumidor`. Criar prova o cliente por uma reserva do tenant (`tenantId` na reserva e no
  item); editar e excluir por `updateMany`/`deleteMany({ id, tenantId })`; o nome do autor por `user.findMany({ id in,
  tenantId })`; o quadro da agenda (e o "Ver todas" dele) lê a reserva por `{ id, tenantId }` e tira a chave dela no
  servidor. As notas nunca
  saem do painel: o `anotacoes.gate.spec.ts` trava a lista fechada (`services/anotacoes/`), que o único importador é o
  roteador privado do módulo (e dele, só `shared/http/routes.ts`), o grafo a partir do público, das notificações e do
  admin, a forma do acesso (sem `findUnique`/`update`/`delete` por id, sem SQL cru) e a ausência de import dinâmico.
- **Eliminação dos dados do cliente (agendamento/0046):** `POST /clientes/eliminar`, só o dono (`ensurePapel("owner")`
  depois do portão do módulo). O tenant é o do usuário; a chave do corpo só restringe dentro dele (outro tenant ⇒ `404`).
  Numa transação e sob a trava por cliente: toda leitura e escrita com `tenantId` no `where` (também nas relações:
  itens, sessões e contestações por `sessao: { tenantId }`, sessões do consumidor por `consumidor: { tenantId }`); as
  escritas são `updateMany`/`deleteMany`/`create`, com ids tirados de leituras já filtradas. O serviço, o
  `apagarAnotacoesDoCliente` e o `EscritorPagamentoReserva.anonimizarConsumidor` recusam `tenantId` vazio antes de
  qualquer chamada; o cadastro do consumidor só é tocado no ramo de e-mail. Na agenda é a 4ª classe de escritor,
  "anonimiza" (`ocupacao.gate`). O registro `agendamento_eliminacoes_cliente` não guarda dado da pessoa e é
  **append-only no banco** (trigger próprio, no `trilhasAppendOnly.gate` ao lado das trilhas da core/0034). Travado por
  `eliminacao.gate.spec.ts` (só o roteador privado alcança o serviço; só ele chama o `anonimizarConsumidor`; a
  declaração exata da rota; o `create` do registro com os campos da lista; o log sem a chave).
- **Juntar e separar clientes (agendamento/0048):** `POST /clientes/juntar` e `POST /clientes/separar` são só do dono
  (`ensurePapel("owner")` antes do parse), atrás do portão do módulo, com as chaves no corpo e `204`. O vínculo
  (`agendamento_vinculos_cliente`: chave → principal) só é tocado por `services/juncao/`, sempre com `tenantId` no
  `where` e as colunas por `colunasDaChave`/`colunasDaPrincipal`, que lançam com valor vazio (um `undefined` no `where`
  do Prisma alcançaria os vínculos de outros clientes); o banco tem único por (`tenantId`, chave) e `CHECK` contra
  vínculo consigo mesmo e valor vazio. No SQL da área, o `LEFT JOIN` do vínculo leva o `tenantId` no `ON`, como reserva
  e item. Juntar exige que os dois clientes existam NESTE tenant (senão `404`). Juntar, separar, eliminar e criar nota
  rodam sob a trava por cliente da principal (`services/clientes/travaCliente.ts`) e reconferem a principal dentro
  dela. A eliminação (0046) elimina o GRUPO e apaga os vínculos (guardam e-mail e telefone), e recusa (`409`) se o
  grupo mudou desde o que o modal mostrou. A exclusão de conta do consumidor (0041) não toca os vínculos, como não toca
  as reservas e as notas (registro do estabelecimento). Travado por `juncao.gate.spec.ts` (quem toca, quem importa,
  alcance a partir de público/notificações/admin, forma do acesso, as rotas, o log).
- **Ações, agenda → cliente, exportação e notas na lista (agendamento/0047):** `GET /reservas/:reservaId/cliente` lê a
  reserva por `{ id, tenantId }` (só confirmada/cancelada), tira a chave no servidor (`chaveDaReserva`) e devolve o
  resumo pelo SQL da 0042; todo caso sem cliente é o mesmo `404`. `POST /clientes/exportar` é só do dono
  (`ensurePapel("owner")` → `rateLimitExportacao`, 10/h por tenant → corpo `{}` estrito), o mesmo SQL sem chave, CSV
  puro com prefixo anti-fórmula, sem anotação nem id, log sem dado de pessoa. A contagem e a busca pelo texto das notas
  ficam em `services/anotacoes/anotacoesDosClientes.ts` (`groupBy`/`findMany` com `tenantId`); as chaves achadas entram
  no `HAVING` da busca (`= ANY(…::text[])`), nunca no CTE. Os três serviços da lista/detalhe/cliente da reserva são os
  únicos de fora que importam esse arquivo, e só o roteador privado os importa (`anotacoes.gate` (b)); a exportação não
  alcança as notas (`anotacoes.gate`); a declaração da rota e o log são travados pelo `clientes.gate`.
- **Atendimento simultâneo (agendamento/0049, #94):** a opção é coluna da `AgendamentoConfig` (PK `tenantId`), salva
  pelo `PUT /config` geral. A regra é UMA função pura do contrato (`atendimentosConflitam`), usada pelo hold, pelo
  reagendar, pelo agendar e pelo painel: sem a opção, qualquer sobreposição conflita (0022); com ela, só o MESMO
  profissional. No hold ela é a **única** barreira contra o mesmo profissional duas vezes no carrinho (a revalidação não
  vê o carrinho), então o `profissionalId` é canonizado em minúsculas antes da regra, da chave NX, do motor e da
  gravação, e a função compara sem caixa. A personalização pública expõe só o booleano, lido por `select` de UM campo
  com o `tenantId` do slug — a única regra de funcionamento na resposta pública.
- Modelos novos **sempre** carregam `tenantId` e índice por ele.

## 2. Entitlement

Um tenant só consome um módulo com assinatura `ativa` ou `trial`.

- Toda rota de módulo passa por `ensureEntitlement("<key>")` **depois** de `withTenant`.
- **Cobrança (agendamento/0029, herdado "a" da core/0020):** toda rota que cria, consulta ou encerra cobrança está
  no portão padrão, travada por `cobranca.gate.spec.ts` (lista exata das rotas que alcançam o `StripeClient` por
  import transitivo) e por teste HTTP "conta ativa + assinatura vencida ⇒ 402". `podeCobrar` é o SEGUNDO portão,
  conferido no servidor — não é entitlement. **Exceção declarada:** a finalização e o reembolso feitos pelo
  **webhook** e pelo **job** não reconferem a assinatura (completam uma cobrança iniciada atrás do portão; parar
  reteria o dinheiro do cliente); a ocupação criada assim é limitada a 75 min.
  **Desde a agendamento/0030 a exceção tem um gatilho a mais, declarado aqui:** o cancelamento de reserva paga pelo
  **cliente** é feito pela rota de token (`POST …/token/:token/cancelar`), que fica na **carve-out** (viva por 90 dias
  depois do vencimento, para o link do e-mail funcionar) e **não** alcança o Stripe (o `cobranca.gate.spec.ts` prova
  pelo grafo de imports). Ela só **grava** o pedido de devolução parcial, numa transação com o cancelamento; quem move
  o dinheiro é o job, sob esta exceção. Limites: o valor sai do preço gravado (o do cliente só é comparado), uma
  devolução por sessão (transição condicional), o tenant suspenso para tudo (`withTenant`), e fora da carve-out a
  rota responde 402 sem escrever. A releitura de **contestações** (`disputes.retrieve`) pelo webhook e pelo job também
  não reconfere a assinatura: só registra o que o Stripe já fez.
- **Devolução de cortesia (agendamento/0050, #141):** `POST /reservas/:reservaId/pagamento/devolver` fica no portão
  padrão com `ensurePapel("owner")` e alcança o `StripeClient` (confere devoluções anteriores e devolve na hora): está
  nas listas exatas do `cobranca.gate.spec.ts` (`STRIPE_PRIVADAS`, `LISTA_DO_PLANO.privadas`) e na checagem de
  `exigirPapel` antes do handler. A escrita é UM `updateMany` do escritor único com `tenantId` na sessão, no pagamento,
  na reserva (pela relação) e nas contestações (nenhuma, em qualquer situação), e o teto no `where`. A conclusão pelo job
  segue a exceção acima.
- **Rotas do consumidor na carve-out (agendamento/0023, 0041):** o `sair` e o `excluir` só destroem dado da própria
  pessoa, não servem recurso de módulo, e o direito de sair ou apagar não pode depender de o lojista pagar. Travado
  pela allowlist do `publicRoutes.gate.spec.ts`.
- **Avisos ao estabelecimento (agendamento/0032) NÃO usam a carve-out.** O e-mail ao cliente continua na carve-out de 90
  dias (protege o consumidor-final) — **exceto o lembrete**, que é recurso de plano desde a agendamento/0054 e nunca sai
  na carve-out; o aviso ao DONO é recurso do módulo para o assinante e só sai com
  `situacao?.liberado` — sem assinatura ou vencida, o worker descarta (`sem_entitlement`).
- **Recurso por plano (core/0039) — um SEGUNDO portão, nunca substituto.** Recurso de plano (`RECURSOS_DE_PLANO` em
  `@aurea/contracts`: `promocoes` e `lembretes` → Premium) passa pelo `ensureRecurso("<recurso>")` (`portaoRecurso`), **por
  rota**, **depois** do portão do módulo e **só em rota privada** (com `ensureAuthenticated` antes). Abaixo do plano ⇒
  `402 PLANO_INSUFICIENTE`; módulo não liberado ⇒ `402 ENTITLEMENT_REQUIRED` — a carve-out nunca concede recurso de
  plano. Na superfície pública o portão é proibido (o `402` diria a um anônimo, pelo slug, se o estabelecimento é
  Premium): lá o recurso só deixa de valer em silêncio, pelo `EntitlementsService.recursoLiberado` no serviço.
  Convenção (D2 — descer de plano guarda e pausa): ver o que já existe ⇒ só o portão do módulo; criar/editar/ligar/apagar
  ⇒ `portaoRecurso`; uso efetivo (preço, job, e-mail) ⇒ `recursoLiberado` na hora do uso. A regra é UMA função pura
  (`recursoLiberado` do contrato), que trava na dúvida (recurso fora da lista, plano fora da escada ⇒ falso). O
  `planoKey` só é gravado com a assinatura do Stripe `active`/`trialing`/`past_due` (D4: checkout `incomplete` não
  concede plano). Travado por `shared/http/recursos.gate.spec.ts` (ordem, `use` sem caminho, nunca no `use`, sempre
  autenticado, com fixtures que precisam reprovar).
  **Primeiro uso: as Promoções (agendamento/0044).** `GET /promocoes` só com o portão do módulo; as 5 escritas com
  `portaoRecurso` (lista exata no `promocoes.gate.spec.ts`). Nas rotas públicas (`/slots`, `/servicos`, hold) o uso
  efetivo passa pelo `PromocoesVigentesService`, que chama `recursoLiberado` ANTES de ler: sem o Premium devolve `[]`
  sem consultar, e a resposta é igual à de um Premium sem promoção — sem `402`, sem revelar promoção guardada. Exposição
  mínima: o `/slots` público só ganha `{ valorCentavos, valorCheioCentavos }` por horário e o `/servicos` um booleano
  (`emPromocao`) e o menor preço com desconto (`precoPromocionalCentavos`, o "a partir de" — um valor que a grade já
  mostra); nunca o nome, o id ou a regra da promoção. O retorno do portal do Stripe é escolhido numa LISTA FECHADA
  (`RetornoPortal`): a api monta a URL, nunca aceita caminho do cliente.
  **Segundo uso: os Lembretes (agendamento/0054)** — recurso SEM rota própria, o desvio documentado da convenção. A
  escrita é o `PUT /config`, compartilhado com as configurações gratuitas: ele não leva `portaoRecurso` (barraria as
  outras), e o `AtualizarConfigService` chama `assertRecurso(tenantId, "lembretes")` quando a lista MUDA em relação à
  gravada (`{ tenantId }` da sessão; sem linha, o padrão do contrato) — manter passa. O uso efetivo é o worker
  (`ProcessarNotificacaoService`): `recursoLiberado` puro sobre a situação já lida, antes do render, da marca e dos
  tetos ⇒ `fora_do_plano`. Os jobs seguem programados para toda reserva (o plano é conferido no envio, então assinar
  devolve os lembretes das reservas já feitas). Travado por `lembretes.gate.spec.ts`.
- **Rotas de CONTA ficam fora do portão, de propósito** — `/assinatura` (0004), `/estabelecimento` (0016; e o
  `GET /estabelecimento/nome/historico` da core/0040, só do dono, lido por `{ tenantId }` com os autores por
  `{ id in, tenantId }` — único leitor da trilha, travado por `estabelecimento.gate.spec.ts`),
  `/recebimentos` (0020; e o vínculo da core/0041) e `POST /auth/senha/trocar` (0021): não servem recurso de módulo e precisam funcionar com a
  assinatura vencida (quem desconfia de uma invasão precisa trocar a senha). A da 0021 é travada sem portão por
  `core/auth/senhaAlterada.gate.spec.ts` (G3).
- Fonte de verdade: `EntitlementsService`
  (`apps/api/src/core/subscriptions/services/EntitlementsService.ts`). Retorna **402**
  (`ENTITLEMENT_REQUIRED`) quando não liberado.

## 3. Endurecimento da superfície pública

Rotas `public/*` são anônimas e expostas — tratamento reforçado:

- **Rate-limit** (`express-rate-limit`) por IP/tenant.
- **Validação forte** com zod em toda entrada.
- **Anti-abuso** (limites de criação, honeypot/desafio quando fizer sentido).
- **Mínimo de exposição:** só o necessário para o consumidor-final agir; nunca dados de
  outro tenant nem dados internos do estabelecimento.
- **Rotas anônimas do núcleo por rede (core/0026):** login, esqueci/redefinir senha, cadastro, confirmação, reenvio e
  login/desafio do admin contam pela **rede /64** do IPv6 (`chaveDoIp`, `shared/http/ipAnonimo.ts`; IPv4 segue o
  endereço) com o teto de sempre, e cada rota monta logo depois o **agregado do bloco /56** (`chaveDoIp56`, 4×) — o mesmo
  par da superfície pública do agendamento (0036). Nome, chave, teto e montagem são travados por
  `core/limitadoresAnonimos.gate.spec.ts`, junto com a lista fechada das rotas anônimas do núcleo e dos limitadores que
  contam pela chave padrão (webhooks e cobrança). **Exceção nomeada (core/0043, #57):** os quatro limitadores do login
  do admin (senha e desafio, rede e agregado) contam **só erro** (`skipSuccessfulRequests`) — recarregar a área
  administrativa exige um login inteiro (D1 da 0008), e contar o acerto trancava o operador fora. O gate trava que só
  eles pulam o acerto e que nenhum limitador pula o erro. A chave compartilhada avisa do `TRUST_PROXY` mal configurado. O
  `/onboarding/reenviar` responde `202` igual em todo desfecho, também com o Redis fora: desde a core/0029 nada roda
  antes da resposta (ver abaixo).
  O `POST /onboarding` também (core/0027, #188): fora do `409 EMAIL_IN_USE` (E27 da 0006) e dos `400` de validação,
  `202 { email }` com ou sem cadastro pendente — a resposta só depende da leitura do `User`, e o resto roda depois dela.
- **Login sem oráculo de tempo (core/0028, #187):** os dois logins (`POST /auth/login` e `POST /admin/login`) fazem o
  mesmo trabalho caro em todo ramo de falha — as mesmas leituras (o tenant do assinante numa consulta própria, sem
  `include`), uma conferência (`senhas.conferir`) contra o hash da conta ou contra o `hashFicticio()` (aleatório, um por
  processo, custo `BCRYPT_CUSTO`) e, no admin, uma auditoria — e só então um desvio para o 401 único. Travado por
  `core/auth/senhaSemOraculo.gate.spec.ts`, que também prende o custo único (`shared/infra/cripto/senha.ts`; mudá-lo
  pede rehash no login).
  Desde a core/0033 (#206), todo hash e toda conferência de senha passam pelo ponto único `senhas` e rodam num pool
  fixo de `worker_threads` (`poolBcrypt.ts`, o único arquivo com `bcryptjs`), fora da thread principal: uma rajada de
  logins não para as outras rotas. Duas filas sem teto — interativa (quem espera a resposta) e fundo (o cadastro), com
  vez garantida ao fundo (1 de 4) — e **nenhum descarte pela ocupação** (rejeição só na validação de tipo, no erro do
  worker, na queda e no encerrar). Travado por `core/senhaPontoUnico.gate.spec.ts`.
  O e-mail do login do assinante chega normalizado pelo contrato (`LoginInput`: `trim` + minúsculas, core/0030, #200),
  no parse da rota e antes do serviço, igual em todo ramo — o desvio único acima não muda. Os limitadores contam pela
  rede, então variar a caixa não rende tentativa (`core/auth/loginNormalizaEmail.http.spec.ts`).
- **Esqueci-senha e reenvio sem oráculo de tempo (core/0029, #198, #199):** `POST /auth/senha/esquecida` e
  `POST /onboarding/reenviar` não consultam nada antes do `202` — o `execute` só normaliza o e-mail e entrega o trabalho
  (limpeza, leituras, limites, escrita) ao `TarefasPosResposta` (`shared/infra/posResposta/tarefasPosResposta.ts`), que
  o roda depois da escrita da resposta; o envio sai da tarefa e não ocupa vaga. O freio **descarta só pelas chegadas**
  (50/s por rota, por processo) e nunca pela ocupação — um descarte por vagas presas ou fila cheia deixaria o e-mail de
  um endereço-canário revelar se a vítima tem conta/pendente. Admitido, o pedido sempre roda (8 por vez, fila sem teto).
  Os tetos por conta continuam conferidos antes da escrita e do envio. Travado por `core/posResposta.gate.spec.ts`.
  No esqueci-senha (core/0031, #201, #204) o teto por conta e o intervalo moram no `where` da rotação (`updateMany`
  condicional pelo `tokenHash` lido; criação separada, `P2002` em `userId` silencioso): dois pedidos simultâneos não
  passam os dois. Se o e-mail não sai, o desfazer (no `acompanhar`, fora da vaga) devolve o token anterior, e só
  devolve o `envios` quando o teto por destino não foi gasto (`"throttle"`, `RedisIndisponivel`). Travado por
  `core/auth/redefinicaoTeto.gate.spec.ts`.
  No reenvio e no cadastro (core/0032, #194, #208) vale o mesmo: teto e intervalo (e, no reenvio, o prazo) no `where`
  da escrita condicional pelo `tokenHash` lido — o token lido sozinho deixava passar quem leu antes de um desfazer que
  devolveu o token antigo (ABA) — e o `envios` só volta com o destino não gasto. Exceção deliberada no cadastro: a
  linha CRIADA cujo envio falha é sempre apagada (senão um pendente sem link nenhum chegaria ao teto e travaria 24 h);
  assim todo token que fica na linha saiu como `"enviada"` para aquela caixa. Travado por
  `core/onboarding/pendenteTeto.gate.spec.ts`.
  O `POST /onboarding` entrou no mesmo mecanismo na core/0033 (#205): só o 409 antes do `disparar` (forma própria,
  travada no mesmo gate), o hash da senha como **primeiro** passo da tarefa em todo ramo (com ou sem pendente, nos
  limites ou fora deles), o envio e o desfazer no `acompanhar`, e a admissão em `2 × TAMANHO_POOL_SENHA` por segundo —
  abaixo da vazão garantida ao fundo no pool, para a fila escoar mesmo sob ataque contínuo (G1 do guard da 0033).
  Resíduo aceito: o canário pode **atrasar** (no esqueci, acumulando), o que só revela que o `User` existe — o `409` do
  cadastro (E27) já revela.
- **Cadastro sem tomada de conta (core/0027, #186):** a conta só nasce quando a MESMA requisição traz o token do link
  (posse da caixa) e a senha gravada no cadastro pendente — `ConfirmarCadastroService` confere com `senhas.conferir`
  antes da transação, com teto de 5 senhas erradas por link, e consome a linha condicionada ao hash conferido. O e-mail
  de confirmação não carrega texto escolhido por quem fez o cadastro (só o link e "nunca enviamos senha por e-mail"). O
  pendente pode ser descartado pelo link, sem senha (`POST /onboarding/descartar`, mesmo par de limitadores da
  confirmação). Travado por `core/onboarding/cadastroPendente.gate.spec.ts` e provado de ponta a ponta em
  `cadastroPendente.tomada.http.spec.ts`.
- **Agenda sem overbooking (agendamento/0034):** toda escrita que ocupa a agenda — criar hold, reagendar, confirmar,
  pagar (no prazo e tardio), "no local" e prolongar — grava sob a **trava da ocupação** (`ocupacao.ts`), relendo por
  intervalo. Contenção vira `409` (`SLOT_INDISPONIVEL`, `SLOT_EM_HOLD`, `HOLD_EXPIRADO`, `RESERVA_EM_ALTERACAO`) ou,
  no pagamento, `"conflito"` para o job tentar de novo — **nunca** overbooking. A trava não espera dentro da transação
  (uma rajada contra um profissional não prende conexões de outros tenants), e a chave leva o `tenantId`. A lista de
  escritores é travada por `modules/agendamento/ocupacao.gate.spec.ts`, em três classes: "ocupa", "libera" e, desde a
  agendamento/0043, "anota" (a falta: só grava `faltaEm` na reserva, por `{ id, tenantId }`, e o G2d trava o formato) e,
  desde a agendamento/0046, "anonimiza" (a eliminação dos dados do cliente: só apaga os campos do cliente e as
  observações dos itens, `updateMany` com `tenantId` — G2e). Fora: relógios divergentes entre instâncias da
  api (#169).

- **CSRF de requisição simples (core/0034, #158):** vale para as duas superfícies com cookie (o `aurea.token` do painel
  e o `aurea.consumidor` do agendar). Toda requisição de método não seguro (fora `GET`/`HEAD`/`OPTIONS`) que traga
  **qualquer** header `Cookie` precisa do header `x-aurea-cliente` (`HEADER_REQUISICAO_PROPRIA` do contrato), senão
  `403 REQUISICAO_SEM_CABECALHO` — antes de parsear o corpo e de qualquer autenticação. O header força o preflight,
  que o CORS por origem (core/0022) só libera para `CORS_ORIGINS`. É **um** filtro global (`exigeCabecalhoProprio`) no
  `app.ts`, depois do CORS e dos webhooks e antes do `express.json()` e das rotas: a posição cobre toda rota presente e
  futura, travada por `shared/http/requisicaoPropria.gate.spec.ts` (inclusive: o `errorHandler` é o único middleware de
  erro). Painel e agendar mandam o header em toda requisição; **cliente de navegador novo também precisa mandar**. Sem
  cookie (anônimas, bearer, admin) nada muda. Fora: XSS numa origem da lista (R-1) e *cookie tossing* de subdomínio
  irmão (R-7, mitigado pelo `409` da 0018).
- **Trilhas append-only no banco (core/0034, #50):** `auditoria_admin` e `historico_nome_estabelecimento` recusam
  `UPDATE`, `DELETE` e `TRUNCATE` por trigger (migration `*_0034_trilhas_append_only`, travada por
  `core/trilhasAppendOnly.gate.spec.ts`), além do código e dos gates de texto. **Não** resiste à credencial de dono do
  banco (há uma `DATABASE_URL` só): o segundo papel de Postgres volta com o deploy (R-50, checklist do #118).
  Desde a agendamento/0046, o registro de eliminações (`agendamento_eliminacoes_cliente`) é a terceira trilha, com
  função e triggers próprios (`*_0046_eliminacao_cliente`), no mesmo gate.
- **E-mail em produção (core/0034, #111):** com `NODE_ENV=production`, a api não sobe com `EMAIL_TRANSPORTE` diferente de
  `ses` — o `log` imprimia códigos de acesso e links de redefinição no log.

## Ordem obrigatória dos middlewares

Antes de todas, no app: o CORS por origem (0022) e o `exigeCabecalhoProprio` (0034) — os dois só recusam.

- **Pública:** `withTenant` → `ensureEntitlement` → handler.
- **Privada:** `ensureAuthenticated` → `withTenant` → `ensureEntitlement` → (`ensureRecurso`, se o recurso é de plano —
  core/0039, por rota) → handler.

## Checagem no planejamento

O `plan.md` tem a tabela **"Verificação das invariantes (evidências)"**. O
`/invariantes-guard` é o validador adversarial que tenta **falsificar** essas garantias
antes da implementação.
