# [0002] Motor de slots — horários livres a partir do expediente efetivo (+ feriados nacionais)

- Status: em implementação
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [x] contracts  [ ] ui

## Problema / motivação

A 0001 (fundação) e a 0007 (modelo de expediente) entregaram **os dados de
configuração**: serviços (com duração e buffer), profissionais, expediente efetivo
(geral do estabelecimento ou específico do profissional), bloqueios e a config do módulo
(fuso, antecedência mín/máx, buffer padrão, `atendeFeriadosNacionais`). Nada disso ainda
**calcula horários livres**. Sem esse cálculo, não há prévia de agenda no painel nem tela
pública de agendamento (0003).

Esta feature entrega o **motor de slots**: dado um profissional, um serviço e uma janela
de datas, produz os **instantes reais** (no fuso do estabelecimento) em que há horário
livre — respeitando o expediente efetivo, a duração + intervalo do serviço, a antecedência
mín/máx, descontando bloqueios e pulando feriados nacionais quando o estabelecimento não
atende. O motor é o **núcleo reutilizável** que a 0003 (tela pública + hold + token) e a
0004 (calendário/gestão) vão consumir.

## Resultado esperado (critérios de aceite)

Dado um tenant com entitlement de `agendamento`, para uma consulta `(profissionalId,
servicoId, de, ate)`:

- **Expediente efetivo (0007):** o motor usa as faixas do **geral** quando o profissional
  tem `segueExpedienteGeral = true`, ou as faixas **próprias** quando `false`. A resolução
  é ao vivo (não copia): editar o geral muda os slots de quem o segue.
- **Turnos múltiplos (pausa de almoço):** um dia com mais de uma faixa (ex.: 08–12 e
  13–18) gera slots em cada faixa; nenhum slot cai na pausa entre as faixas.
- **Duração + intervalo:** cada slot ocupa `duracaoMin`; o passo entre inícios consecutivos
  é `duracaoMin + intervalo`, onde `intervalo = servico.bufferMin ?? config.bufferPadraoMin`.
- **Slot que cruzaria o fim do turno:** um slot só é válido se `inicio + duracaoMin ≤ fim
  da faixa`. O que ultrapassaria o fim do turno é descartado (o intervalo/buffer **após** o
  último slot não precisa caber dentro da faixa).
- **Antecedência mínima:** todo slot tem `inicio ≥ agora + antecedenciaMinHoras`.
- **Antecedência máxima:** nenhum slot com `inicio > agora + antecedenciaMaxDias`. A janela
  consultada é **recortada** a esse horizonte (dias além dele não produzem slots).
- **Bloqueios (0001):** um slot é descartado se `[inicio, fim)` **sobrepõe** qualquer
  bloqueio aplicável — do profissional (`profissionalId = <id>`) **ou** do estabelecimento
  inteiro (`profissionalId = null`). Sobreposição é em **instantes reais**, não em texto.
- **Feriados nacionais:** quando `atendeFeriadosNacionais = false`, um dia que é feriado
  nacional é **pulado inteiro** (nenhum slot). Quando `true`, o feriado é ignorado (dia
  normal). Fonte: **BrasilAPI** (`/feriados/v1/{ano}`), com cache por ano.
- **Fuso e horário de verão:** as faixas são texto local (`"HH:mm"`); o motor as projeta em
  **instantes reais** no `timezone` do tenant para **cada data**, respeitando mudanças de
  offset (DST). Um mesmo `"09:00"` pode virar instantes UTC diferentes conforme a data.
- **Reservas já marcadas (0003):** descontar horários já reservados **não** faz parte desta
  feature (a entidade de agendamento/reserva chega na 0003). O motor deixa um **ponto de
  extensão explícito** (provedor de "intervalos ocupados") que **hoje é vazio** — espelhando
  o padrão do guard `AGENDAMENTO_AFETADO` da 0007. Ver Riscos.
- **Isolamento e entitlement:** toda leitura (config, serviço, profissional, faixas,
  bloqueios) filtra por `tenantId`; a consulta exige entitlement de `agendamento`.
- **Profissional executa o serviço:** o motor valida o par `(profissional, serviço)` contra
  `ProfissionalServico` antes de gerar; se o profissional não executa aquele serviço, a
  resposta é vazia (nenhum slot) — não faz sentido oferecer horário para um par inválido
  ("exibir só o necessário"). (Decisão do gate 2026-07-10.)

### Superfície (decisão desta spec)

- **Expõe endpoint privado de prévia** no painel: `GET /modules/agendamento/slots`
  (superfície privada, sob a cadeia de middlewares existente). Dá valor imediato (prévia da
  agenda citada na 0007) e um contrato HTTP testável.
- **Não expõe rota pública nesta feature.** A **leitura pública** para a tela `agendar`
  entra na **0003**, junto com o hold (Redis) e o token self-service, para que o
  endurecimento (rate-limit, anti-abuso, exposição mínima) e o fluxo de reserva sejam
  projetados e testados como **uma superfície pública única**. O `CalcularSlotsService`
  desta feature é o núcleo que a rota pública da 0003 vai reutilizar.
- **Consumo no painel (UI) fica fora da 0002** — a feature entrega o motor + endpoint;
  a tela de prévia é adição fina posterior (0004/painel). Apps afetados: **api + contracts**.

## Escopo

- **Dentro:**
  - `CalcularSlotsService` (orquestra IO) + **função pura de geração de slots** (testável
    isoladamente nos casos de borda).
  - Resolução do **expediente efetivo** (geral vs específico) para o motor.
  - Projeção `"HH:mm"` local → **instante real** no fuso do tenant, com DST.
  - Provedor de **feriados nacionais** (BrasilAPI) atrás de interface, com cache por ano e
    modo de falha definido.
  - Endpoint **privado** de prévia (`GET .../slots`) + DTOs de contrato.
  - Ponto de extensão (no-op hoje) para **intervalos ocupados por reservas** (0003).
  - Testes Vitest cobrindo todos os casos de borda listados.
- **Fora:**
  - Tela pública de agendamento, **hold Redis**, **token self-service** e a **rota pública
    de leitura de slots** — tudo **0003**.
  - Criação/edição de reservas e desconto de horários já marcados — **0003**.
  - UI de prévia no painel — posterior (0004/painel).
  - Feriados estaduais/municipais e exceções por-feriado (abrir num feriado) — evolução
    futura (a 0001 já delimitou isso).
  - Vigência/sazonalidade de expediente — fora (0007 já delimitou).
  - Nenhuma mudança de schema Prisma (feature sem migration).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** o endpoint é **privado** — `tenantId` vem de `req.user`
  (`withTenant`), nunca de param/query. Toda leitura do motor (`agendamentoConfig`,
  `servico`, `profissional`, `disponibilidadeSemanal`, `bloqueio`) filtra por `tenantId`.
  O `profissionalId`/`servicoId` da query são **validados como pertencentes ao tenant**
  (findFirst `{ id, tenantId }`) antes de qualquer cálculo — nunca `findUnique(id)` sozinho.
  Feriados nacionais são **dado de referência global** (idênticos para todos os tenants),
  sem `tenantId` — cache em memória, não é tabela nem dado de tenant (justificativa no plano).
- **Entitlement:** o endpoint entra sob `ensureAuthenticated → withTenant →
  ensureEntitlement("agendamento")`, como as demais rotas do módulo.
- **Superfície:** **apenas privada** nesta feature. Nenhuma rota `public/*` nova — logo o
  endurecimento da superfície pública é **N/A aqui** e fica **integralmente na 0003** (onde
  a leitura pública de slots nasce com rate-limit, validação forte e anti-abuso).

## Impacto por app

- **api:** novos serviços em `src/modules/agendamento/`:
  - `motor/` — helpers de tempo (projeção local→instante no fuso, sobreposição de
    intervalos) e a **função pura** `gerarSlotsDoDia`/`gerarSlots`.
  - `services/slots/ResolverExpedienteEfetivoService.ts` — geral vs específico.
  - `services/slots/CalcularSlotsService.ts` — orquestra leituras + chama a função pura.
  - `services/feriados/FeriadosProvider.ts` (interface) + `BrasilApiFeriadosProvider.ts`
    (cache por ano, modo de falha) + token DI.
  - `services/slots/ReservasOcupadasProvider.ts` — interface + impl **no-op** (0003 liga).
  - `motor/Relogio.ts` — abstração de "agora" (injetável) para tornar antecedência
    determinística nos testes.
  - Rota `GET /modules/agendamento/slots` em `routes.ts`; registro no `container.ts`.
  - Nova dependência de tempo/fuso (**luxon** recomendado — ver plano).
  - Testes Vitest (motor puro + serviço + isolamento/entitlement).
- **painel:** nenhum nesta feature (consumo da prévia fica para depois).
- **agendar:** nenhum (leitura pública é 0003).
- **contracts (@aurea/contracts):** `ConsultarSlotsQuery`, `Slot`, `SlotsDoDia`,
  `ConsultarSlotsResponse` em `src/modules/agendamento/index.ts`.

## Contratos de API envolvidos

- `GET /modules/agendamento/slots?profissionalId=&servicoId=&de=&ate=` (privado).
  - **Entrada** (`ConsultarSlotsQuery`): `profissionalId: uuid`, `servicoId: uuid`,
    `de: "YYYY-MM-DD"`, `ate: "YYYY-MM-DD"` (refine `ate ≥ de`; largura máxima limitada no
    servidor, ver plano).
  - **Saída** (`ConsultarSlotsResponse`): `{ timezone: string, dias: SlotsDoDia[] }`, onde
    `SlotsDoDia = { dia: "YYYY-MM-DD", slots: Slot[] }` e `Slot = { inicio: ISO, fim: ISO }`
    (instantes reais em ISO-8601 com offset do fuso).

## Notificações (WhatsApp / e-mail)

Nenhuma nesta feature.

## Riscos / questões em aberto

- **Biblioteca de fuso/DST:** o Node não faz aritmética tz-aware nativamente. Recomendo
  adicionar **luxon** (maduro, tz-first, trata gaps/ambiguidades de DST). Alternativa nativa
  (`Intl.DateTimeFormat`) é frágil para aritmética. Decisão travada no plano; é uma
  dependência nova em `apps/api`.
- **Reaproveitar o gancho `AGENDAMENTO_AFETADO` (0007):** o motor é **read-only** e não
  muta expediente, então o guard não é chamado aqui. O reaproveitamento **que faz sentido**
  é de **infraestrutura de tempo**: os helpers de projeção local→instante e de sobreposição
  ficam no módulo `motor/` compartilhado, para que a 0003, ao ligar o guard real, use a
  **mesma** lógica de projeção para decidir se uma reserva marcada cai num expediente
  alterado — sem duplicar. Além disso, o motor introduz o **mesmo padrão de deferral**: um
  `ReservasOcupadasProvider` **no-op hoje**, análogo ao `VerificarAgendamentosAfetadosService`
  no-op, que a 0003 liga à tabela real.
- **BrasilAPI (rede externa + indisponibilidade):** chamada HTTP de saída na api. Atrás de
  `FeriadosProvider` (injetável) para testes com fake. **Modo de falha travado:** cache por
  ano em memória; em erro **com** cache do ano, usa o cache; em erro **sem** cache, o motor
  segue tratando o dia como **não-feriado** (fail-open) e loga um aviso — um falso-negativo
  de feriado só oferece um horário que o estabelecimento poderia não querer (baixo risco), e
  nunca quebra a prévia. Deploy multi-instância refaz o fetch por processo (aceitável v1).
- **Modo de falha alternativo (a confirmar no gate):** se o negócio preferir **fail-closed**
  (na dúvida, não oferecer o dia), inverter é trivial — deixo a recomendação fail-open e a
  decisão aberta.
- **Perf/abuso mesmo no privado:** janela muito larga = muitos dias × faixas. O servidor
  **recorta** `ate` ao horizonte de antecedência máxima e **limita a largura** da janela
  (ex.: ≤ 62 dias) na validação, evitando cálculo desproporcional.
- **DST em America/Sao_Paulo:** o BR não observa horário de verão desde 2019, então o caso
  real de DST não dispara hoje — mas o motor precisa estar **correto** para fusos que o
  observam. Os testes de DST usam um fuso com DST (ex.: `America/New_York`/`Europe/Lisbon`)
  para exercitar spring-forward (hora local inexistente) e fall-back (hora ambígua).
- **Semântica de fronteira de bloqueio:** sobreposição usa intervalos **semiabertos**
  `[inicio, fim)` — um bloqueio que começa exatamente no fim de um slot **não** conflita.
  Travado no plano e coberto por teste.
