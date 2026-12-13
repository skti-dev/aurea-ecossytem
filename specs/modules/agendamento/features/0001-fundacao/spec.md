# [0001] Fundação do módulo de agendamento — serviços, profissionais e disponibilidade

- Status: aprovada
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel*  [ ] agendar  [x] contracts  [ ] ui
  - *painel entra nesta feature (telas de config); marcado no impacto abaixo.

## Problema / motivação

O agendamento é o primeiro módulo do Aurea e precisa ser vendável para vários tipos de
estabelecimento (salão, dentista, manicure…). Antes de qualquer agendamento existir, o
estabelecimento precisa configurar **o que oferece** (serviços), **quem atende**
(profissionais/recursos) e **quando** (disponibilidade). Esta feature entrega essa base
de configuração — sem ela, o motor de slots e a tela pública (0002) não têm dados.

## Resultado esperado (critérios de aceite)

- O assinante logado no painel consegue:
  - **Serviços:** criar, editar, ativar/inativar serviço com **nome, descrição, valor
    (em centavos), duração (min) e buffer (min, opcional — usa o padrão do módulo)**.
    Campo de mídia (ícone/imagem) é modelado, mas o upload real chega na 0003 (R2).
  - **Profissionais/recursos:** criar, editar, ativar/inativar profissional e **vincular
    quais serviços cada um executa**.
  - **Disponibilidade por profissional:** definir **expediente semanal recorrente**
    (faixas horárias por dia da semana, permitindo mais de uma faixa/dia).
  - **Bloqueios:** criar bloqueio por **data fixa ou período**, com **observação**,
    aplicável a um profissional ou ao estabelecimento inteiro.
  - **Config do módulo:** definir **fuso** (default America/Sao_Paulo), **antecedência
    mínima e máxima** de agendamento, **buffer padrão** e **se atende em feriados
    nacionais** (`atendeFeriadosNacionais`, default: **não atende**).
- Tudo isolado por tenant; nada acessível sem entitlement de `agendamento`.

## Escopo

- **Dentro:** modelos Prisma do módulo, CRUD (serviços, profissionais, vínculos,
  disponibilidade, bloqueios, config), validação por zod, telas de configuração no
  painel.
- **Fora (próximas features — recorte revisado 2026-07-09):** motor de slots + feriados
  (0002); tela pública + hold Redis + token self-service (0003); gestão no painel /
  calendário (0004); personalização/white-label + upload R2 (0005); notificações (0006).
  Nesta feature a mídia de serviço é só um campo (sem upload). O **toggle** de feriados
  nacionais entra aqui; a **fonte dos feriados (BrasilAPI) e a aplicação** na
  disponibilidade ficam na 0002.

## Invariantes (obrigatório)

- **Isolamento por tenant:** todos os modelos carregam `tenantId` + índice; toda query
  filtra por `req.user.tenantId` (superfície privada). Uniques são compostos com
  `tenantId` (ex.: nome de serviço único por tenant, se aplicável).
- **Entitlement:** todas as rotas passam por `ensureAuthenticated` → `withTenant` →
  `ensureEntitlement("agendamento")`.
- **Superfície:** **apenas privada** (painel). Nenhuma rota pública nesta feature.

## Impacto por app

- **api:** novos modelos Prisma no módulo — `Servico`, `Profissional`,
  `ProfissionalServico` (N:N), `DisponibilidadeSemanal`, `Bloqueio`,
  `AgendamentoConfig` (1 por tenant). Serviços de CRUD (`@injectable`, um `execute()`
  por ação), rotas privadas sob `/modules/agendamento`. Migration inicial do módulo.
- **painel:** seção "Agendamento" com telas de Serviços, Profissionais (+ vínculo de
  serviços), Disponibilidade (expediente + bloqueios) e Config. Hooks React Query +
  `lib/api/agendamento.ts`.
- **contracts (@aurea/contracts):** schemas/tipos em
  `src/modules/agendamento/` (DTOs de serviço, profissional, disponibilidade, bloqueio,
  config).
- **agendar:** nenhum.

## Contratos de API envolvidos

Novos DTOs em `@aurea/contracts/modules/agendamento` (criar/editar serviço, profissional,
disponibilidade, bloqueio, config). Backend valida entrada/saída por eles.

## Notificações (WhatsApp / e-mail)

Nenhuma nesta feature.

## Riscos / questões em aberto

- **Nome do conceito de recurso:** adoto **"Profissional"** como termo do glossário
  (cobre manicure/dentista/cadeira). Recursos não-humanos (sala/equipamento) reusam a
  mesma entidade se necessário.
- **Fuso do tenant:** fica em `AgendamentoConfig` (módulo), não no core, para não mexer
  no schema do núcleo agora.
- **Overlap de disponibilidade x bloqueio:** a validação de conflito real (slot livre)
  é do motor (0002); aqui só garantimos dados consistentes (faixas válidas, fim > início).
- **Antecedência:** unidades — mínima em **horas**, máxima em **dias** (a confirmar no
  plano).
- **Feriados nacionais:** nesta feature é só o toggle único `atendeFeriadosNacionais`.
  Fonte = **BrasilAPI** (`/feriados/v1/{ano}`, grátis/sem auth), com cache por ano —
  integração e aplicação na disponibilidade ficam na 0002. Exceções por-feriado
  específico (abrir num feriado com o padrão "não atende") = evolução futura; fechar num
  dia pontual já é coberto por **Bloqueio**. Feriados estaduais/municipais fora de escopo
  na v1.
