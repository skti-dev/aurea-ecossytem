# [0007] Modelo de expediente — geral do estabelecimento + por profissional

- Status: concluída
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

## Problema / motivação

Na 0001, o expediente semanal (faixas de `DisponibilidadeSemanal`) é **sempre por
profissional**. Na prática, a maioria dos estabelecimentos tem **um horário padrão**
(ex.: seg–sex, 08–12 e 13–18) que vale para quase todo mundo, e só alguns profissionais
fogem disso. Configurar dia a dia para cada profissional é repetitivo e propenso a erro.

O assinante quer:
1. Um **expediente geral do estabelecimento** (um só, no nível do tenant).
2. Que **todo profissional novo já nasça seguindo esse geral** (se existir).
3. Poder aplicar o geral a **todos** os profissionais, ou dar a um profissional um
   **expediente específico** (override).

Os dias e horários trabalhados são **consequência do expediente** (geral ou específico):
dia com turnos = dia trabalhado. Não existe um campo separado de "dias de trabalho".

## Resultado esperado (critérios de aceite)

- Existe um **expediente geral** por tenant: mesmas faixas (dia + turnos) da 0001, porém
  no nível do estabelecimento (não preso a um profissional).
- Cada profissional tem um modo de expediente: **segue o geral** (default) ou
  **específico** (faixas próprias).
  - **Segue o geral (referência ao vivo):** o expediente efetivo do profissional é o
    geral, em tempo real. Editou o geral → muda para todos que seguem.
  - **Específico:** o profissional tem faixas próprias, independentes do geral.
- **Profissional novo nasce seguindo o geral** (`segueExpedienteGeral = true`). Se ainda
  não há expediente geral, ele segue um geral vazio até o assinante configurar.
- No painel, na aba de disponibilidade, o assinante:
  - Edita o **expediente geral** — e a UI deixa claro que isso vale para **todos que
    seguem o geral**.
  - Para um profissional específico, alterna **"usa o expediente geral"** ⇄
    **"expediente específico"**. Ao passar para específico, começa com uma **cópia do
    geral** (para não começar do zero); ao voltar para o geral, o específico é
    **descartado** (com confirmação) e ele volta a seguir o geral ao vivo.
- **Aplicar o geral nunca sobrescreve overrides:** editar o geral afeta **somente** quem
  segue o geral; profissionais com expediente específico são preservados.
- **Geral vale na hora para os seguidores:** ao criar/editar o expediente geral, ele
  passa a valer **imediatamente** para todo profissional que o segue (todos os que não
  têm específico) — inclusive os criados antes do geral existir (nasceram seguindo um
  geral vazio e agora recebem o conteúdo). Ninguém com específico é tocado.
- **Onboarding sugerido (não bloqueante):** o fluxo recomendado é **serviço →
  profissional → expediente geral**. Se o assinante criar um profissional e optar por um
  expediente **específico** enquanto **ainda não existe expediente geral**, o painel
  mostra um **alerta** sugerindo criar o geral primeiro (para os próximos profissionais
  já nascerem com ele). É só um aviso — **não barra** a criação do específico.
- **Proteção de horários marcados (constraint projetada para o futuro):** qualquer
  alteração de expediente — editar o geral, editar o específico, ou trocar o modo de um
  profissional — que **invalide um horário já marcado** deve ser **bloqueada com erro**
  (nunca salvar por cima silenciosamente). Vale para o geral também: editar o geral que
  afete um seguidor com agendamento marcado é erro. **Hoje não há entidade de
  agendamento** (reservas chegam na 0003); então este guard é **projetado aqui** e
  **implementado quando a 0003 existir** — ver Riscos/Dependências.
- A prévia da agenda reflete o expediente efetivo (geral ou específico) do profissional.
- Tudo isolado por tenant; nada acessível sem entitlement de `agendamento`.

## Escopo

- **Dentro:**
  - Expediente geral no nível do tenant (armazenamento + CRUD privado).
  - Flag `segueExpedienteGeral` no profissional (default `true`).
  - Resolução do expediente efetivo (geral vs específico) para exibição no painel.
  - Alternância de modo por profissional, com **seed** (cópia do geral) ao virar
    específico e **descarte** ao voltar ao geral.
  - Painel: seletor de escopo (geral × profissional), edição do geral, toggle de modo por
    profissional, remoção do antigo "trabalha nesse dia".
- **Fora:**
  - Aplicação real do expediente no cálculo de horários livres (motor de slots) — **0002**.
  - Exceções pontuais / folgas (continuam via **Bloqueio**, 0001).
  - Vigência/sazonalidade de expediente (horário de verão) — antecedência máxima segue
    como horizonte; sem datas de vigência.
  - Expediente geral **por serviço** ou por grupo — fora; o geral é único por tenant.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** o expediente geral são faixas com `tenantId` e
  `profissionalId = null`; toda consulta/gravação filtra por `req.user.tenantId`. O flag
  `segueExpedienteGeral` é campo do `Profissional` (já tem `tenantId`). A cópia
  geral→específico e o descarte operam só dentro do tenant do usuário autenticado.
- **Entitlement:** rotas novas (expediente geral, alternância de modo) passam por
  `ensureAuthenticated → withTenant → ensureEntitlement("agendamento")`, como as demais.
- **Superfície:** **apenas privada** (painel). Nenhuma rota pública nova. O consumo
  público (agendar) virá pelo motor de slots (0002), fora daqui.

## Impacto por app

- **api:** `DisponibilidadeSemanal.profissionalId` passa a ser **nulável**
  (`null` = expediente geral do tenant), espelhando o padrão de `Bloqueio`.
  `Profissional.segueExpedienteGeral Boolean @default(true)`. Novos services: obter/definir
  expediente geral; alternar modo do profissional (seed/descarte). `DefinirDisponibilidade`
  do profissional passa a marcar o profissional como específico. `ListarProfissionais`
  devolve o modo. Migration + testes.
- **painel:** aba de disponibilidade reorganizada — escopo "Geral do estabelecimento" ×
  profissional; edição do geral; toggle "usa o geral / específico" por profissional
  (com confirmação ao descartar específico); remoção do "trabalha nesse dia". **Alerta
  não-bloqueante** ao optar por expediente específico sem geral configurado, sugerindo
  criar o geral antes. O guia de configuração (`GuiaAgendamento`) reflete a ordem
  serviço → profissional → expediente geral. Hooks/lib React Query para o expediente
  geral e o modo.
- **agendar:** nenhum.
- **contracts (@aurea/contracts):** `segueExpedienteGeral: boolean` em `Profissional`;
  DTOs para expediente geral (reusa `FaixaDisponibilidade`/`DefinirDisponibilidadeInput`);
  DTO para alternância de modo (`{ segueGeral: boolean }`).

## Contratos de API envolvidos

- **Expediente geral:** `GET /modules/agendamento/disponibilidade-geral` e
  `PUT .../disponibilidade-geral` (reusa `DefinirDisponibilidadeInput` /
  `FaixaDisponibilidade`).
- **Profissional:** `Profissional` ganha `segueExpedienteGeral`. Alternância de modo:
  `PUT /modules/agendamento/profissionais/:id/expediente-modo` com `{ segueGeral: boolean }`
  (seed do geral ao virar específico; descarte ao voltar ao geral).
- `PUT /profissionais/:id/disponibilidade` (existente) passa a implicar modo específico
  (marca `segueExpedienteGeral = false`).

## Notificações (WhatsApp / e-mail)

Nenhuma nesta feature.

## Riscos / questões em aberto

- **`profissionalId` nulável em `DisponibilidadeSemanal`:** migration precisa relaxar a
  coluna/relacionamento Prisma (opcional). Conferir SQL gerado e o índice por
  `profissionalId`. Consultas passam a distinguir `null` (geral) de id (específico).
- **Seed ao virar específico:** copiar as faixas do geral no momento da troca é uma
  fotografia; a partir daí o profissional não acompanha mais o geral (é o esperado do
  modo específico). Ao voltar ao geral, o específico é apagado — **irreversível** sem
  refazer; a UI confirma antes.
- **Consistência do modo × faixas:** um profissional que "segue o geral" **não deve**
  ter faixas próprias; um "específico" tem as suas. O backend é a fonte de verdade:
  `PUT disponibilidade` do profissional força `segueExpedienteGeral=false`; voltar ao
  geral apaga as faixas próprias. Defesa em profundidade contra estado inconsistente.
- **Migração dos dados da 0001:** faixas por profissional já existentes (demo) permanecem
  como **específicas** — quem já tem faixas nasce `segueExpedienteGeral=false`; quem não
  tem, `true`. A confirmar no plano.
- **Guard de horários marcados (dependência da 0003):** a regra "alterar expediente com
  agendamento marcado = erro" depende da entidade de **agendamento/reserva**, que **não
  existe** nesta feature (é da 0003). Encaminhamento:
  - Nesta 0007, os services de mutação de expediente (definir geral, definir específico,
    trocar modo) ficam com um **ponto de extensão explícito** (checagem "há agendamento
    marcado afetado?") que **hoje é no-op** (sempre "não há") e um erro tipado reservado
    (ex.: `AGENDAMENTO_AFETADO`, HTTP 409) documentado.
  - A **0003** (e/ou a feature que introduzir a reserva) liga essa checagem à tabela real
    e adiciona os testes. Aqui deixamos o contrato de erro e o gancho prontos para não
    virar dívida silenciosa.
- **Escopo de UI cresce:** a aba de disponibilidade ganha um seletor de escopo e o toggle
  de modo — manter mobile-first e o padrão de pendências/confirmação já adotado.
