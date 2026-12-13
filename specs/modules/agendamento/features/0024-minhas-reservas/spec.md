# [0024] Minhas reservas

- Status: concluída (mergeada em staging em 2026-09-24; teste funcional validado pelo Augusto)
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [x] agendar  [x] contracts  [ ] ui
- Origem: épico **#3** do `specs/system/roadmap.md` (seção F), fatia **3b** (a 2ª e última). Absorve o
  **#112** (obrigatório) e o **#106** (teto absoluto da sessão).

## Problema / motivação

A 0023 deu ao consumidor-final uma identidade por estabelecimento (código por e-mail, sessão de 30
dias), mas ele ainda não vê nada com ela além dos dados pré-preenchidos. Para acompanhar uma reserva
continua precisando do link com token do e-mail de confirmação. O épico #3 prometia (a) acompanhar
os agendamentos passados e futuros; esta fatia entrega isso: com sessão, o consumidor vê as próprias
reservas **naquele estabelecimento** e abre cada uma para cancelar pelo self-service que já existe.

## Decisões herdadas da 0023 (não reabrir)

- **P1.** Identidade **por estabelecimento**: a lista é de um tenant só, o do slug.
- **P3.** As reservas anônimas feitas antes com o mesmo e-mail entram, **só pelo e-mail** provado
  pelo código, **nunca pelo telefone**. A `Reserva` **não** tem `consumidorId`, de propósito: o
  vínculo é o e-mail da sessão.

## Decisões de produto (do Augusto, no kickoff de 2026-09-24)

- **Q1. Conteúdo.** Cada reserva mostra data e hora, serviços, profissional, valor total e status.
  As **canceladas aparecem**, com etiqueta. Nome e telefone de quem reservou **não** vão na lista.
- **Q2. Recorte.** "Próximas" com todas as futuras e "Anteriores" com os **últimos 12 meses**.
  "Ver mais" de 20 em 20, teto de 50 por página.
- **Q3. Onde.** Tela própria (`/:slug/minhas-reservas`), aberta por um link "Minhas reservas" na
  faixa "Você entrou como…" da página do estabelecimento. A pós-confirmação **não muda**.
  *Ajuste do Augusto no teste funcional (2026-09-24):* a tela da reserva aberta **pela lista**
  ganha "← Minhas reservas" (C6b).
- **Q4. Carve-out.** **Portão padrão.** Com a assinatura vencida, a lista responde `402`; quem tem
  reserva cancela pelo link do e-mail, que continua na carve-out. A allowlist não cresce.

## Resultado esperado (critérios de aceite)

**A lista**
- **C1.** Com sessão, a faixa "Você entrou como … · Sair" ganha o link **Minhas reservas**, que abre
  `/:slug/minhas-reservas`. O link **não aparece** enquanto há carrinho ou hold em andamento (sair
  da página desfaria os dois — a mesma classe do A2 da 0023).
- **C2.** A tela tem duas seções: **Próximas** (as que ainda não terminaram, da mais cedo para a mais
  tarde) e **Anteriores** (terminadas nos últimos 12 meses, da mais recente para a mais antiga).
- **C3.** Cada item mostra dia e hora de início, os serviços, o(s) profissional(is), o valor total e
  o status (**Confirmada** / **Cancelada**). Holds nunca aparecem.
- **C4.** Entram as reservas daquele estabelecimento cujo e-mail é o **e-mail da sessão**, sem
  diferenciar maiúsculas — incluindo as feitas **anonimamente antes** do login (P3). O telefone não
  vincula nada.
- **C5.** Cada seção pagina de 20 em 20 com **"Ver mais"**. A api recusa (`400`) página ou tamanho
  acima do teto.
- **C6.** Tocar num item abre a **tela da reserva que já existe** (`/:slug/reserva/:token`), onde se
  cancela como hoje. Voltar do navegador retorna à lista. Depois de cancelar, a lista mostra o novo
  status.
- **C6b.** Aberta pela lista, a tela da reserva mostra "← Minhas reservas", que volta pelo histórico
  (mesma posição e páginas já carregadas). A marca é o estado da navegação, não a sessão: a tela da
  reserva continua na carve-out e sem ler a sessão. Aberta pelo link do e-mail ou depois de
  confirmar, nada muda.
- **C7.** Sem reservas: estado vazio **por seção** ("Nenhuma reserva marcada" + botão para agendar;
  "Nenhuma reserva nos últimos 12 meses"). Sem sessão (nunca entrou, saiu, a
  sessão venceu ou é de outro estabelecimento): "Entre para ver suas reservas", com o caminho de
  volta para a página do estabelecimento.

**Exposição mínima**
- **C8.** A lista **não** traz token, `tenantId`, nome, telefone nem e-mail de ninguém. O item é
  identificado pelo `id` da reserva.
- **C9.** Abrir um item troca o `id` pelo token numa rota **com sessão**, que só responde se a
  reserva é daquele estabelecimento, tem o e-mail da sessão **e** está no recorte da lista (futura ou
  dos últimos 12 meses). Qualquer outro caso dá o mesmo `404` (não diz se a reserva existe).
- **C10.** As duas respostas saem com `Cache-Control: no-store`. "Sair" e uma nova entrada apagam do
  navegador a lista e as reservas abertas que estavam em memória.

**Sair de todos os aparelhos (S1 do guard, forma simples do #107)**
- **C14.** "Sair" passa a encerrar **todas** as sessões daquele consumidor **naquele
  estabelecimento** (todos os aparelhos), não só a do aparelho atual. Antes de sair, o `agendar`
  confirma: "Sair em todos os aparelhos? Para entrar de novo, peça um novo código." Quem desconfiar
  que outra pessoa tem acesso entra pelo código e toca em Sair: corta o acesso alheio na hora. Outros
  estabelecimentos não são afetados (P1).

**E-mail normalizado (#112a)**
- **C11.** O e-mail de uma reserva anônima passa a ser gravado **em minúsculas** (além de aparado).
  As reservas já gravadas são convertidas por migration, e `Reserva` ganha o índice
  `(tenantId, consumidorEmail)`.

**Sessão (#106)**
- **C12.** A sessão do consumidor passa a ter **teto absoluto de 180 dias** desde a entrada: a
  renovação no uso nunca passa dele. Depois disso a pessoa entra de novo pelo código.

**Assinatura**
- **C13.** Com a assinatura vencida (mesmo dentro da carve-out) a lista e o "abrir" respondem `402`;
  o `agendar` troca a tela pela de agendamento indisponível (`AgendamentoIndisponivel`), como a
  página do estabelecimento — **nunca** "Entre para ver". Tenant suspenso: `404`, como o resto.
  Rede fora ou erro do servidor: mensagem com "Tentar novamente", também nunca "Entre".

## Escopo

- **Dentro:** contrato da lista e do "abrir"; normalização do e-mail na escrita + migration de
  backfill + índice; serviços e rotas de listar e abrir; teto absoluto da sessão; tela
  `MinhasReservasPage` e link na faixa; invalidação da lista ao cancelar e ao sair; gate de rotas
  com sessão; testes de invariante, anti-abuso e HTTP; docs e roadmap.
- **Fora:**
  - Cancelar ou reagendar **pela lista**, por `id` (o cancelamento continua na tela do token).
  - Link para a lista na tela da reserva e na pós-confirmação (Q3).
  - Lista na carve-out (Q4).
  - Lista de aparelhos / sair de um só (resto do #107), apagar sessões na suspensão (#108), excluir
    a conta (#109): ver "Decisões técnicas" abaixo.
  - Histórico além de 12 meses; busca ou filtro por status.
  - O painel e o admin: não mudam (o painel passa a exibir e-mails em minúsculas, só isso).

## Decisões técnicas do kickoff (dentro do mandato do pedido)

- **#112a — normalizar na escrita, com backfill e índice** (em vez de comparar sem caixa). A sessão
  já guarda o e-mail em minúsculas (`EmailConsumidor`); com a coluna também em minúsculas a busca é
  igualdade simples e usa o índice `(tenantId, consumidorEmail)`. Comparar sem caixa exigiria um
  índice de expressão (`lower(...)`) fora do que o Prisma declara no schema.
- **#112b — força bruta: os tetos atuais bastam; nenhum número muda.** Ver R1 abaixo, com as contas.
- **#106 entra** (C12): é uma comparação a mais na leitura da sessão e fecha o aparelho esquecido,
  que a partir de agora mostra histórico.
- **#107 entra na forma simples** (C14, exigido pelo S1 do invariantes-guard): o "Sair" encerra
  todas as sessões do consumidor naquele estabelecimento. Com o histórico, uma sessão nas mãos de
  outra pessoa passa a mostrar **onde e quando** a dona vai estar e a deixar cancelar; sem isso ela
  não tinha como cortar o acesso por até 180 dias. A **lista de aparelhos** (sair de um só) fica no
  roadmap. **#108 fica fora**: com tenant suspenso o `withTenant` já barra a lista
  (`404`) e, com assinatura vencida, o portão padrão (`402`); a sessão inerte não expõe nada.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** o tenant vem **só do slug** (`withTenant`). A sessão continua em
  `req.consumidor` (nunca `req.user`), conferida contra o tenant do slug pelo
  `LerSessaoConsumidorService`. Toda consulta nova filtra `tenantId` **e** `consumidorEmail = e-mail
  da sessão`; o e-mail vem **só** de `req.consumidor`, nunca da query. Os nomes de serviço e
  profissional são lidos por `tenantId`. Nenhum modelo novo.
- **Entitlement:** as duas rotas novas no **portão padrão** (`ensureEntitlement("agendamento")`),
  por decisão de produto (Q4). A allowlist da carve-out **não** muda. A lista exata de rotas com
  sessão do `publicRoutes.gate.spec.ts` ganha as duas, conscientemente.
- **Superfície:** **pública com sessão**. É a primeira rota pública que devolve **histórico** de uma
  pessoa. Endurecimento: exige sessão válida daquele tenant (`401` sem ela); query zod estrita, com
  teto de página e de tamanho (lição do #97); leitura com teto de linhas; `id` validado como uuid;
  `404` uniforme no "abrir"; exposição mínima (C8); `no-store` (C10); rate-limit de leitura do
  router; teto absoluto da sessão (C12); "Sair" que corta todos os aparelhos (C14); força bruta
  reavaliada (R1).

## Impacto por app

- **contracts:** `ListarMinhasReservasQuery`, `ReservaResumida`, `MinhasReservasResponse`,
  `AbrirMinhaReservaResponse` e as constantes; `ConfirmarReservaInput.email` com `toLowerCase()`;
  `DIAS_MAXIMOS_SESSAO_CONSUMIDOR`.
- **api:** migration (backfill + índice); `ListarMinhasReservasService`,
  `AbrirMinhaReservaService`; duas rotas `GET`; teto absoluto no `LerSessaoConsumidorService`;
  `SairConsumidorService` encerra todas as sessões do consumidor no tenant; gate atualizado; testes.
- **agendar:** rota e `MinhasReservasPage`; link na faixa da sessão (fora do carrinho/hold);
  confirmação do Sair; funções de api e hooks; invalidação ao cancelar e limpeza ao sair/entrar.
- **painel:** nada.

## Contratos de API envolvidos

Sob `/modules/agendamento/public/:tenantSlug`:

| Rota | Portão | Resposta |
|---|---|---|
| `GET /consumidor/reservas?secao=proximas\|anteriores&pagina=&porPagina=` | padrão + sessão | `200 { itens: ReservaResumida[], temMais }` · `401 CONSUMIDOR_SEM_SESSAO` · `400` |
| `GET /consumidor/reservas/:reservaId` | padrão + sessão | `200 { token }` · `401` · `404 RESERVA_NOT_FOUND` · `400` |
| `POST /reservas/:reservaId/confirmar` (existente) | padrão | inalterada; o e-mail anônimo é gravado em minúsculas |
| `POST /consumidor/sair` (existente) | carve-out | inalterada na forma (`204`); passa a apagar **todas** as sessões do consumidor no tenant |

## Notificações (WhatsApp / e-mail)

Nenhuma nova. A confirmação continua indo para o endereço gravado, agora em minúsculas (a caixa do
local-part não muda a entrega na prática; ver R3).

## Riscos / questões em aberto

- **R1. Força bruta com histórico (#112b, R8 da 0023) — refeita com o invariantes-guard.** Tetos
  reais: 5 tentativas por código; 10 erradas por e-mail em 24 h, somando estabelecimentos, em
  **janela fixa** (até 20 palpites em rajada na virada); 60 s entre códigos por (tenant, e-mail); 3
  e-mails de código por destino por hora; baldes globais de 1.000 códigos/h (novos) e 5.000/h
  (conhecidos); 200 códigos/h de novos por estabelecimento; 5 pedidos / 15 min e 10 entradas / 15
  min por IP.
  - **Alvo único:** ~10⁻⁵ por dia em média (pior dia ~2×10⁻⁵), ~0,4% ao ano. A vítima recebe **pelo
    menos até 3 e-mails de código por hora**; os códigos seguintes nascem sem aviso (o teto por
    destino só silencia o envio), mas o total de palpites continua preso ao teto por e-mail.
  - **Em massa:** com a P3, quem nunca entrou mas tem reservas anônimas também vale a pena, então
    contam **os dois baldes**: (5.000 + 1.000) × 24 = 144 mil códigos/dia ⇒ até ~0,7 acesso/dia na
    plataforma, com ~750 IPs para entrar e ~300 para pedir código, esgotando os dois baldes (o login
    da plataforma inteira cai — R7 da 0023 — e aparece). Contra um estabelecimento só, o teto de
    200/h limita a ~0,02/dia. E o atacante precisa saber quem é cliente de onde.
  - **O que se ganha:** as reservas de uma pessoa num estabelecimento (data, serviço, profissional,
    valor) e poder cancelá-las (cada cancelamento avisa a vítima). A vítima agora **corta** o acesso
    entrando e tocando em Sair (C14).
  - **DoS antigo** (R2 da 0023): 11 palpites falsos por dia tiram o login de um e-mail; agora tiram
    também a lista. A pessoa segue com os links do e-mail. Aceito.
  - **Decisão:** os tetos bastam; nenhum número muda. Resíduos: alarme de taxa de `CODIGO_INVALIDO`
    e de "código criado com envio barrado"; janela deslizante no teto por e-mail.
- **R2. Reserva de outra pessoa com o mesmo e-mail.** Um anônimo que digitou o e-mail de B faz a
  reserva aparecer na lista de B. B já recebeu o link dela no e-mail de confirmação, **salvo** quando
  o envio foi barrado (teto por destino ou por estabelecimento, estabelecimento suspenso, carve-out
  vencida, Redis fora ao enfileirar). Nesses casos a lista revela a B uma reserva cujo link ele não
  recebeu, e ao abrir vê o "Em nome de" (nome e telefone do anônimo). Quem digitou foi o anônimo, no
  e-mail de B, e o link também daria isso: aceito. A lista em si não mostra nome nem telefone (C8).
- **R3. Minúsculas no e-mail.** O local-part é tecnicamente sensível a caixa (RFC 5321), mas nenhum
  provedor relevante diferencia. O backfill é irreversível (a caixa original se perde); o valor não
  é usado para nada além de envio e vínculo. Aceito.
- **R4. Janela entre o deploy e a migration.** Reservas confirmadas pelo código antigo depois do
  backfill manteriam a caixa. O backfill é idempotente: roda de novo depois do deploy (checklist). O
  `CREATE INDEX` sem `CONCURRENTLY` trava escritas na tabela durante a criação (pequena hoje).
- **R5. Teto de leitura e inundação.** Cada seção lê no máximo 200 reservas, **confirmadas antes das
  canceladas**. Um anônimo que crie e cancele reservas com o e-mail de B não empurra as confirmadas
  de B para fora; para escondê-las precisaria de 200 reservas **confirmadas** futuras, que ocupam a
  agenda real do estabelecimento (visível para o lojista) e esbarram nos tetos de hold por IP.
  Aceito.
- **R6. Aparelho compartilhado e links com token** (R5 da 0023): quem pegar o aparelho vê o histórico
  daquele estabelecimento enquanto a sessão durar, agora com teto de 180 dias (C12). Abrir um item
  põe `/:slug/reserva/:token` no **histórico do navegador**, e o token da reserva não expira: Sair
  (e o C14) não apaga esse histórico. É o mesmo perfil do link do e-mail. Resíduo: validade do token
  da reserva.
- **R7. E-mail reciclado pelo provedor.** O novo dono de um endereço vê 12 meses de reservas do
  anterior naquele estabelecimento (e, ao abrir, o nome e o telefone). Consequência da P3, aceita.
