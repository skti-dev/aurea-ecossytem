# [0023] Acesso do consumidor por código e dados lembrados

- Status: concluída (mergeada em staging em 2026-09-24; teste funcional validado pelo Augusto)
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [x] agendar  [x] contracts  [ ] ui
- Origem: épico **#3** do `specs/system/roadmap.md` (seção F), fatia **1 de 2** (absorveu a antiga 0025 no gate).

## Problema / motivação

Hoje o consumidor-final é anônimo: digita nome, telefone e e-mail a cada reserva e só age sobre uma
reserva pelo link com token do e-mail de confirmação (0003). O épico #3 quer que ele possa (a)
acompanhar os próprios agendamentos e (b) não repreencher os dados. Os dois pedem a mesma coisa
primeiro: **saber quem é a pessoa**, com uma prova de posse do contato e sem senha (a direção
registrada no roadmap: nada da categoria de credenciais).

⚠️ **Esta spec reverte duas decisões registradas, de propósito:**
- `0003/spec.md:130`: "conta/login do consumidor" estava **fora** da v1.
- `apps/agendar/CLAUDE.md`: o consumidor agenda "sem login".

Continua valendo agendar **sem** entrar: o acesso é opcional, e o fluxo anônimo não muda.

### Fatiamento do épico #3 (decisão do kickoff)

| Fatia | Spec | O que entrega |
|---|---|---|
| 1 | **0023 (esta)** | identidade por estabelecimento, entrada por código de e-mail, sessão de 30 dias, "Sair", a reserva com sessão usa o e-mail provado, **e nome e telefone lembrados e pré-preenchidos** |
| 2 | 0024 (futura) | "Minhas reservas": passadas e futuras, incluindo as anônimas antigas com o mesmo e-mail |

> **Gate (2026-09-24):** a crítica (A8) apontou que a fatia só com o e-mail travado entregava pouco
> para quem vê. O Augusto decidiu trazer o pré-preenchimento (antes a 0025) para dentro desta spec.
> Não existe mais uma 0025 planejada para isso.

## Decisões de produto (do Augusto, no kickoff de 2026-09-24)

- **P1. Identidade por estabelecimento.** Um cadastro de consumidor por tenant (e-mail único
  **dentro** do tenant). A mesma pessoa em dois estabelecimentos tem dois cadastros e entra em cada
  um separadamente. Nada cruza tenants; não nasce uma segunda exceção à invariante 1.
- **P2. Código de 6 dígitos por e-mail**, digitado na mesma aba. Não é magic-link. Os motivos: no
  celular o link abre no navegador embutido do app de e-mail, e a sessão (e o carrinho) ficaria em
  outro navegador; e scanners de e-mail corporativo "clicam" links e queimariam um token de uso
  único. WhatsApp fica fora: não há provedor (spike #17 adiado).
- **P3. Reservas anônimas antigas com o mesmo e-mail passam a aparecer**, depois do código
  confirmado, só pelo **e-mail** (o telefone nunca vincula nada, porque ninguém provou a posse
  dele). Não dá acesso novo: quem tem a caixa de entrada já recebeu o link de autogestão de cada
  uma. **Aplicado na 0024**; aqui só fica registrado, porque orienta o modelo (nada de coluna
  `consumidorId` na reserva: o vínculo é o e-mail).
- **P4. Sessão de 30 dias, renovada no uso**, guardada no servidor (sair revoga de verdade), cookie
  próprio do consumidor, e botão **Sair** visível no `agendar`.

## Resultado esperado (critérios de aceite)

**Pedir o código**
- **C1.** Na tela do estabelecimento, o consumidor toca em "Entrar" (nos passos de escolha, não no de dados), informa o
  e-mail e recebe um código de 6 dígitos, válido por **10 minutos**.
- **C2.** A resposta é **sempre** a mesma (`202 {}`), com ou sem cadastro, com ou sem teto
  estourado, com ou sem envio, **com ou sem Redis no ar**. Nenhum desfecho de negócio sai em
  `4xx`/`5xx`. As únicas outras respostas não dependem do endereço: `400` de corpo malformado
  (e-mail inválido, honeypot), `415` sem `Content-Type: application/json`, `429` do rate-limit por
  IP (como na 0007).
- **C3.** A resposta sai **antes de qualquer trabalho** que dependa do endereço: a rota responde
  logo depois da validação e o serviço inteiro (consultas, tetos, gravação, envio) roda depois,
  disparado e não aguardado. O relógio não diferencia desfechos.
- **C4.** Pedir de novo em menos de 60 s não envia (em silêncio). Pedir de novo depois disso
  **substitui** o código anterior: só há um código vivo por e-mail por estabelecimento.
- **C5.** O e-mail do código tem **conteúdo fixo**: o código, a validade e "se não foi você, ignore".
  **Nenhum texto do lojista** (nome do estabelecimento, serviços) e nenhum texto do anônimo. É o
  #96 fechado por construção para esta mensagem.
- **C6.** Tetos que valem mesmo com rotação de IP:
  - por **destino**, num orçamento **próprio** do código (3/h), separado do orçamento do core, para
    que pedir códigos para o e-mail de um lojista nunca cale a redefinição de senha dele;
  - por **estabelecimento** (quantos códigos um tenant dispara por hora), do qual ficam **isentos**
    os e-mails que já são consumidores daquele estabelecimento: spam para endereços aleatórios não
    tira o acesso de quem já é cliente;
  - **global** (códigos por hora na plataforma inteira), porque o cadastro self-service multiplica
    o teto por estabelecimento. Protege a reputação do remetente, que é a de todo e-mail da
    plataforma. São **dois baldes**: o dos e-mails novos e o de quem já é consumidor em algum
    estabelecimento. Esgotar o primeiro não afeta o segundo;
  - **em voo**: um limite de pedidos processados ao mesmo tempo, porque a resposta não espera o
    trabalho (C3).

**Entrar**
- **C7.** Com o código certo, dentro do prazo, o consumidor entra: nasce (ou é reusado) o cadastro
  do consumidor naquele estabelecimento e uma sessão de 30 dias.
- **C8.** O código é de **uso único**: usado uma vez, não entra de novo, nem em duas requisições
  simultâneas.
- **C9.** Código errado, vencido, já usado, inexistente ou esgotado dá **a mesma** resposta
  (`400 CODIGO_INVALIDO`, "Código inválido ou expirado. Peça um novo.").
- **C10.** No máximo **5 tentativas** por código, valendo também sob requisições simultâneas; na
  quinta o código morre. E no máximo **10 tentativas erradas por e-mail em 24 h**, somando todos
  os estabelecimentos (fecha a adivinhação distribuída: um atacante que pede códigos para a mesma
  vítima em vários estabelecimentos). Entradas certas não gastam esse teto: quem entra em vários
  estabelecimentos ou aparelhos no mesmo dia não fica travado.
- **C11.** O cadastro do consumidor só nasce quando o código é confirmado. Pedir código para um
  e-mail qualquer não cria linha de consumidor.

**Sessão**
- **C12.** A sessão vive em cookie `httpOnly` **próprio** (`aurea.consumidor`), restrito ao caminho
  daquele estabelecimento na api (`/modules/agendamento/public/<slug>`). Não viaja para o painel,
  nem para outro estabelecimento, nem para o admin.
- **C13.** Uma sessão de um estabelecimento **nunca** vale em outro: a api confere o tenant da
  sessão contra o do slug, e na divergência a requisição segue como **anônima** (sem erro).
- **C14.** A sessão é renovada no uso: quem volta dentro dos 30 dias ganha outros 30.
- **C15.** "Sair" apaga a sessão no servidor e o cookie. Funciona com a assinatura do
  estabelecimento vencida **durante a carve-out** (90 dias). Depois disso, ou com o estabelecimento
  suspenso, a rota responde `402`/`404` e a sessão fica **inerte** (nenhuma rota a aceita); o
  `agendar` esquece o estado local de qualquer jeito. Ver R6.
- **C15b.** Um formulário de outro site não consegue deslogar ninguém: as escritas novas exigem
  `Content-Type: application/json` (`415` sem ele), o que um `<form>` não manda sem preflight.

**Reserva com sessão**
- **C16.** Com sessão, o formulário da reserva mostra o e-mail da conta **preenchido e travado**, e
  a api grava na reserva o e-mail **da sessão**, nunca o do corpo. A confirmação vai para um
  endereço provado.
- **C17.** Sem sessão, tudo segue como hoje (nome, telefone, e-mail digitados; mesmas regras da
  0016/0020/0021).

**Dados lembrados (antiga 0025)**
- **C18.** A reserva confirmada **com sessão** grava nome e telefone também no cadastro do
  consumidor (o último usado vale). Sem sessão, nada é gravado no cadastro.
- **C19.** Com sessão, o formulário vem com nome e telefone **preenchidos e editáveis** (diferente
  do e-mail, que é travado). Quem nunca reservou logado vê os campos vazios.
- **C20.** Nome e telefone só são devolvidos ao dono da sessão daquele estabelecimento, por `GET
  /consumidor/sessao` e pela resposta do `entrar`; nunca em rota anônima.

## Escopo

- **Dentro:** contrato do acesso; modelos `Consumidor`, `CodigoAcessoConsumidor`,
  `SessaoConsumidor`; rotas públicas de pedir código, entrar, ler sessão e sair; leitura opcional
  da sessão no confirmar; e-mail do código; tela de entrar e estado "você entrou como … · Sair" no
  `agendar`; e-mail travado no formulário quando há sessão; testes de invariante, anti-abuso e HTTP.
- **Fora:**
  - "Minhas reservas" e o vínculo das anônimas antigas → **0024**.
  - Identidade da plataforma (uma conta para vários estabelecimentos) → descartada em P1.
  - Código por WhatsApp/SMS → sem provedor (#17).
  - "Sair de todos os aparelhos", lista de sessões, excluir a conta (LGPD) → roadmap.
  - Teto por destino na **confirmação anônima** (#98) → continua aberto; aqui só a reserva com
    sessão passa a ir para endereço provado.
  - Domínio próprio do estabelecimento para o `agendar` (quebraria o `SameSite=Lax`, ver Riscos).
  - O painel e o admin: não mudam.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** o tenant continua vindo **só do slug** (`withTenant`). Os três modelos
  novos carregam `tenantId` com índice; código e cadastro são únicos por `(tenantId, email)`; toda
  leitura filtra por `tenantId`. A sessão é achada pelo hash do token e **só vale se
  `sessao.tenantId === req.tenant.id`**. O cookie restrito ao caminho do slug é defesa em
  profundidade, não a barreira. O consumidor autenticado vai para um campo **próprio**
  (`req.consumidor`), **nunca** `req.user`: o `withTenant` resolve o tenant por `req.user` quando
  ele existe, e populá-lo aqui trocaria a fonte do tenant na superfície pública.
- **Entitlement:** pedir código, entrar e ler a sessão passam pelo portão **padrão**
  (`ensureEntitlement("agendamento")`): entrar é passo de uma reserva nova. **Sair** entra na
  allowlist da **carve-out** (`ensureCarveOutOuEntitlement`): só destrói a própria sessão, não
  serve recurso de módulo, e um "Sair" que respondesse `402` deixaria a pessoa sem como encerrar a
  sessão. Mudança consciente da allowlist do `publicRoutes.gate.spec.ts`.
- **Superfície:** **pública**, e é a primeira vez que ela tem autenticação. Endurecimento:
  rate-limit por IP dedicado nas duas rotas novas de escrita (além do de leitura do router);
  validação zod estrita (e-mail normalizado, código `^\d{6}$`, honeypot); respostas uniformes
  (C2, C9); resposta antes de todo o trabalho do pedido de código (C3); tetos por destino (orçamento
  próprio), por tenant, global, por código e por e-mail (C6, C10); código guardado só como HMAC; token de sessão de 256 bits guardado só como
  hash; cookie `httpOnly`, `SameSite=Lax`, `Secure` por env; `415` sem JSON nas escritas novas (C15b); conteúdo do e-mail sem texto de terceiros (C5).

## Impacto por app

- **contracts:** `modules/agendamento/consumidor.ts` (novo): `EmailConsumidor`, `CodigoAcesso`,
  `SolicitarCodigoInput`, `EntrarConsumidorInput`, `SessaoConsumidorPublica` e as constantes
  (dígitos, validade, intervalo, tentativas, duração da sessão).
- **api:** migration com os três modelos; serviços de solicitar código, entrar, ler/renovar sessão e
  sair; middleware `comSessaoConsumidor`; cookie do consumidor; e-mail do código; `ConfirmarReserva`
  usa o e-mail da sessão; rotas; gate atualizado; testes.
- **agendar:** cliente com `withCredentials`; hooks de sessão; folha "Entrar" (e-mail → código);
  faixa "Você entrou como … · Sair"; e-mail travado no formulário quando há sessão.
- **painel:** nada.

## Contratos de API envolvidos

Todas sob `/modules/agendamento/public/:tenantSlug`:

| Rota | Portão | Resposta |
|---|---|---|
| `POST /consumidor/codigo` `{ email, website? }` | padrão | `202 {}` sempre |
| `POST /consumidor/entrar` `{ email, codigo }` | padrão | `200 { consumidor: { email } }` + cookie · `400 CODIGO_INVALIDO` |
| `GET /consumidor/sessao` | padrão | `200 { consumidor: { email } \| null }` (nunca 401) |
| `POST /consumidor/sair` `{}` | carve-out | `204` + cookie apagado |
| `POST /reservas/:id/confirmar` (existente) | padrão | inalterado; com sessão válida, o e-mail gravado é o da sessão |

## Notificações (WhatsApp / e-mail)

Um e-mail novo, transacional, fora da fila do agendamento: enviado por `EnviarEmailService` (o
ponto único com o teto por destino), disparado e não aguardado. Assunto "Seu código de acesso",
corpo com o código, a validade e o aviso. Sem nome do estabelecimento (C5).

## Riscos / questões em aberto

- **R1. `SameSite=Lax` exige `agendar` e api no mesmo site** (mesmo domínio registrável). Vale no
  dev (`localhost`, `*.exemplo.dev`) e é a premissa da produção. Um domínio próprio por estabelecimento
  quebraria o cookie. Registrado no roadmap como condição para esse futuro.
- **R2. Travamento de 24 h por e-mail (C10) é um DoS barato de login**: alguém que erra 10 vezes o
  código de uma vítima a impede de entrar por um dia. O custo é baixo, porque agendar anônimo
  continua funcionando. Aceito.
- **R3. Sessão renovada no uso não tem teto absoluto.** Se for preciso, o próximo passo é um teto
  (ex.: 180 dias). Vai para o roadmap.
- **R4. "Sair" só encerra a sessão deste aparelho.** "Sair de todos" fica para depois.
- **R5. Aparelho compartilhado:** 30 dias expõem, a quem pegar o aparelho, o e-mail, o nome e o
  telefone (hoje) e o histórico daquele estabelecimento (a partir da 0024). Aceito no P4.
- **R6. Sessões de estabelecimento suspenso ou vencido** ficam no banco, inertes, e voltam a valer
  se ele for reativado dentro dos 30 dias. É o mesmo comportamento do JWT do painel. Apagar as
  sessões na suspensão vai para o roadmap.
- **R7. O balde global dos novos é um DoS barato da primeira entrada**: quem o esgota impede que
  alguém entre **pela primeira vez** em qualquer estabelecimento por até uma hora. Quem já é
  consumidor usa o outro balde e não é afetado. Agendar anônimo continua funcionando. Aceito, com
  os números calibrados por env. O semáforo em voo tem o mesmo perfil: cheio, descarta em silêncio.
- **R8. Força bruta** (com os tetos do C10): cerca de 10⁻⁵ por vítima por dia (uns 0,4% ao ano), e a
  vítima recebe os e-mails de código, o que torna o ataque barulhento. Na 0023 o ganho do atacante é
  nulo (ele já sabe o e-mail). Na 0024 passa a ser o histórico da pessoa: reavaliar lá.
