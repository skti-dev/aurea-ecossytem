# [0006] Notificações do agendamento (adapter abstrato + e-mail)

- Status: concluída
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

## Problema / motivação

O módulo de agendamento nasceu **sem nenhuma notificação** (decisão do recorte: "nenhuma
notificação até a 0006"). Hoje:

- O consumidor confirma um agendamento e **não recebe nada** — só vê o token/link na tela.
  Se fechar a aba, perde o link de self-service (cancelar/reagendar).
- Quando o **assinante cancela ou reagenda pelo painel (0004)**, o consumidor **não é
  avisado** — ponta solta explicitamente registrada como dependência da 0006.
- Não existe **lembrete** antes do horário → mais faltas (no-show).

A fundação (memória do módulo) já decidiu: **adapter de notificação abstrato**, v1 implementa
**e-mail**, WhatsApp pluga depois. O schema já antecipa isso (`consumidorTelefone` comentado
como "canal primário (confirmação/lembrete)").

## Resultado esperado (critérios de aceite)

1. **Confirmação:** ao confirmar uma reserva (fluxo público 0003), o consumidor com e-mail
   recebe uma confirmação com os dados do agendamento **e o link de self-service** (cancelar/
   reagendar por token).
2. **Lembrete:** um lembrete é enviado **N horas antes** do horário do atendimento (N
   configurável por tenant; `0` desliga). Ancorado no **item mais cedo** da reserva.
3. **Cancelamento:** quando o assinante cancela pelo painel **ou** o consumidor cancela pelo
   token, o consumidor recebe um aviso de cancelamento; **lembretes pendentes** daquela reserva
   são cancelados (não disparam depois).
4. **Reagendamento:** quando o assinante reagenda um item pelo painel, o consumidor recebe o
   aviso com o novo horário; o **lembrete pendente é recalculado** para o novo horário.
5. **Não bloqueante:** o request de confirmar/cancelar/reagendar só **enfileira** um job (Redis) e
   responde; o envio roda num **worker** à parte. Falha/lentidão do provedor **nunca** toca o
   fluxo do usuário; o job é **retentável** (backoff).
6. **Sobe sem provider:** sem provedor de e-mail configurado, a API sobe normal e os envios são
   **registrados** (canal de log) — nada quebra (mesmo espírito do R2 na 0008). Redis fora →
   enfileirar falha em silêncio (try/catch) e o agendamento acontece normalmente (fail-open).
7. **Painel:** o assinante configura "enviar lembrete X horas antes" na tela de Configuração.
8. **Idempotência:** o mesmo evento não gera envio duplicado (ex.: dois ticks concorrentes).

## Escopo

- **Dentro:**
  - Interface de **canal de notificação** (adapter) + registro DI, no padrão
    `FeriadosProvider`/`StorageProvider`.
  - Implementação **e-mail** via nodemailer: **Ethereal** (dev/teste) e **SES** (produção),
    selecionados por env; **canal de log** como fallback (fail-open).
  - **Fila real** com **BullMQ sobre o Redis já existente** (o mesmo do hold): jobs imediatos +
    **jobs atrasados** para o lembrete (dedupe/cancelamento por `jobId`), retry/backoff nativos.
    Atrás de uma interface `FilaNotificacoes` (impl BullMQ + fake em memória para testes), no
    padrão `HoldStore`.
  - **Worker** BullMQ (consumidor) que revalida entitlement, renderiza e envia — iniciado no
    `server.ts` (não em `createApp`, para os testes não subirem o worker).
  - Enfileiramento nos 4 eventos: confirmação (público), cancelamento (painel + token),
    reagendamento (painel), lembrete (derivado da confirmação; cancelado/recalculado nos demais).
  - Config por tenant: `lembreteHorasAntes`.
  - Templates de e-mail em **PT-BR** (texto + HTML simples), com nome do estabelecimento e link
    de self-service.
- **Fora (futuro):**
  - **WhatsApp** (o adapter deixa o encaixe pronto; a impl fica para depois).
  - Notificar o **estabelecimento** (só o consumidor é destinatário na v1).
  - Histórico/tela de notificações no painel; reenvio manual pela UI.
  - Toggles por-evento (só o lembrete tem liga/desliga via horas=0 na v1).
  - **Worker em processo separado** (na v1 roda no mesmo processo da API; BullMQ já permite
    escalar para processo/instância própria depois, sem mudar o código de enfileiramento).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** cada **job** carrega `{ tenantId, reservaId, tipo }`. O
  enfileiramento roda dentro de rotas já escopadas (o `tenantId` vem de `req.tenant`, nunca de
  param). O **worker** é contexto de sistema (não é request de usuário): processa job a job e
  **toda leitura derivada** (reserva, serviço, personalização, tenant) filtra pelo `tenantId`
  **do próprio job**. Nunca cruza tenants ao renderizar/enviar.
- **Entitlement:** o enfileiramento acontece atrás de rotas que já passam por
  `ensureEntitlement("agendamento")`. Como reforço, o worker **revalida o entitlement do tenant
  do job** antes de enviar (assinatura suspensa/cancelada → não envia; descarta o job).
- **Superfície:** **não cria rota pública nova.** Os disparos saem de rotas existentes. Risco de
  abuso (e-mail-bombing: confirmar holds com e-mail de vítima) é limitado pelo **rate-limit já
  existente** em `hold`/`confirmar` + **teto de envios por tenant/janela** E **teto por destino
  (e-mail)/janela** no worker (anti-abuso — o teto por destino fecha o caso da mesma vítima
  atacada através de vários tenants, que o teto por-tenant sozinho não cobre). O worker não expõe
  nada; é interno.

## Impacto por app

- **api:** interface do canal + impl e-mail (Ethereal/SES)/log; interface `FilaNotificacoes` +
  impl BullMQ + fake; serviços de enfileirar/renderizar/processar; ganchos nos 4 serviços de
  reserva; worker no `server.ts`; env; registro DI; migration só do campo `lembreteHorasAntes`
  (sem tabela nova); testes.
- **painel:** campo "Lembrete: enviar X horas antes" na tela de Configuração (reusa o form da
  config; entra no diff de confirmação).
- **agendar:** sem código v1 (a confirmação por e-mail cobre; o link continua na tela). Nota de
  copy "enviamos um e-mail" é opcional/futuro.
- **contracts (@aurea/contracts):** `lembreteHorasAntes` em `AgendamentoConfigInput`; enums
  `TipoEventoNotificacao` e `CanalNotificacao` (referência canônica compartilhável).

## Contratos de API envolvidos

- **Alterado:** `AgendamentoConfigInput` / `AgendamentoConfig` — novo campo
  `lembreteHorasAntes: number (int, ≥0, default 24)`. Sem novos endpoints públicos/privados: o
  `PUT /config` existente carrega o campo novo; os disparos usam as rotas já existentes de
  hold/confirmar/cancelar/reagendar.
- **Novo (enums de referência, sem rota própria):** `TipoEventoNotificacao`
  (`confirmacao|lembrete|cancelamento|reagendamento`), `CanalNotificacao` (`email` [`whatsapp`
  futuro]).

## Notificações (WhatsApp / e-mail)

- **Adapter** `CanalNotificacao` (DI token `"CanalNotificacao"`): `enviar(destino, conteudo)`.
  v1 registra o canal **e-mail**. WhatsApp = outra impl do mesmo contrato, plugada depois sem
  tocar os serviços de reserva.
- **Transporte de e-mail (decidido):** nodemailer com transporte escolhido por
  `EMAIL_TRANSPORTE` = `ethereal` (dev/teste — conta de teste do nodemailer, com URL de preview
  do e-mail no log) | `ses` (produção — AWS SES via `@aws-sdk/client-ses`, credenciais pelo
  ambiente/role) | `log` (fallback offline, só registra). SES reusa o AWS SDK v3 já presente.
- **Destino:** `consumidorEmail` (snapshot na reserva). Sem e-mail → o job é **descartado** (não
  é erro; WhatsApp cobriria via telefone no futuro).
- **Conteúdo:** PT-BR; nome do estabelecimento (`Tenant.nome`), itens (serviço/profissional/
  horário no fuso do tenant) e **link de self-service** (`APP_AGENDAR_URL` + `/{slug}` + token)
  na confirmação.

## Riscos / questões em aberto

- **Redis vira dependência das notificações** (já era do hold). Enfileirar é fail-open
  (try/catch no gancho → agendamento nunca quebra). Worker fora do ar → jobs ficam no Redis
  (duráveis) e drenam quando voltar. BullMQ é seguro para múltiplos workers → **destrava** o
  escalonamento horizontal (ao contrário do tick).
- **Lembretes de longo prazo:** um job atrasado pode viver dias no Redis (até ~antecedência
  máxima). É uso suportado pelo BullMQ; cancelar/recalcular é `remove(jobId)`/`add` por `jobId`
  determinístico (`lembrete:{reservaId}`).
- **E-mail-bombing** via confirmações públicas — mitigado por rate-limit existente + **teto por
  destino (e-mail) e por tenant/janela** no worker (contador Redis; o limiter global do BullMQ
  OSS é por fila, não por chave, então o teto por-chave é um `INCR` com TTL, reusando o padrão
  de `incrementarPorIp`).
- **Reserva com múltiplos itens:** o lembrete é único, ancorado no item mais cedo; reagendar esse
  item recalcula o lembrete. Documentado como regra.
- **Fuso/horário do lembrete:** cálculo em UTC (instante real do item) — imune a fuso; o texto
  formata no fuso do tenant.
