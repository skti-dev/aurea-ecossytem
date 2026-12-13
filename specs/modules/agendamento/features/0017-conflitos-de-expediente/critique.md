# Crítica adversarial — [0017] Conflitos ao mudar o expediente

Alvo: `spec.md` + `plan.md` + `tasks.md` (rascunho). Método: tentativa de **falsificar** cada
premissa e cada garantia, com leitura direta do código citado. Sem escrever código.

## Veredito

**GO com ajustes** — 2 ajustes obrigatórios (F1, F2) e 1 esclarecimento (F3) já incorporados aos
artefatos. Nenhuma invariante foi falsificada.

---

## Achados

### F1 🔴 "Cancelar" cancela a **reserva inteira**, não o item afetado — e a spec não dizia isso

`CancelarReservaPainelService` opera por `reservaId` e vira `status: "cancelada"` na reserva toda
(`CancelarReservaPainelService.ts:38-46`). Não existe rota para cancelar **um item**. Como a 0009
permite carrinho com até 5 atendimentos (`MAX_ITENS_CARRINHO`), o lojista que clicar "Cancelar" num
conflito de 09:00 pode estar **derrubando também** o atendimento das 14:00 da mesma pessoa — que
não conflitava com nada.

Falsifica o critério 4 como estava escrito ("o lojista escolhe cancelar **aquele** atendimento").

**Ajuste aplicado:** critério de aceite novo (9-bis) — quando a reserva tem mais de um atendimento,
o botão diz `Cancelar reserva inteira (N atendimentos)` e a confirmação lista os que serão
derrubados junto. Tarefa P8 atualizada.

### F2 🟠 O teto de faixas só na rota nova é decorativo

O plano põe `.max(MAX_FAIXAS_EXPEDIENTE)` em `ImpactoExpedienteInput`, mas
`DefinirDisponibilidadeInput` — a porta que de fato **grava** — segue `z.array(...)` **sem teto**
(`contracts/.../index.ts:120-123`). Um corpo de 50 mil faixas continua entrando pelo `PUT`, onde
custa um `createMany` além da varredura do guard. Endurecer só a leitura e deixar a escrita aberta
é o inverso do que a invariante 3 pede.

**Ajuste aplicado:** `MAX_FAIXAS_EXPEDIENTE` passa a valer **também** em
`DefinirDisponibilidadeInput`. Compatível com o que existe: a UI já limita turnos por dia
(`temEspacoParaTurno`, último fim antes das 23:00), então 70 (7 dias × 10 turnos) é folgado para
qualquer expediente real. Tarefa C1 e a tabela de contratos da spec atualizadas.

### F3 🟡 Um conflito ≠ uma linha: a mesma reserva pode aparecer duas vezes

Duas faixas afetadas da mesma reserva geram **duas** entradas em `afetados` (o registro é por
item). Cancelar uma resolve as duas; reagendar uma resolve só aquela. Uma UI que removesse o item
da lista localmente ficaria dessincronizada.

Não é defeito do plano — P9 já manda **re-consultar** o impacto a cada resolução, o que cobre o
caso. Fica explicitado para não ser "otimizado" depois para remoção local.

### F4 🟡 O loop não tem terminação garantida sob concorrência

Enquanto o lojista resolve, o link público continua aceitando reservas — e elas entram no
expediente **atual**, inclusive na faixa que está prestes a sumir. No pior caso a lista nunca zera.
Sem mitigação na v1 (risco 4 da spec já declara o comportamento: 409 → reabre a lista). Aceito:
exige um estabelecimento movimentado **e** um lojista lento; a alternativa (congelar a superfície
pública durante a edição) é desproporcional para a v1 e vira spec própria se acontecer.

### F5 🟢 Custo do `execute()` sobre `listar()`

`execute()` deixa de parar no 1º conflito e varre todos os itens já carregados em memória pelo
`findMany` (que não muda de `where`). Diferença irrelevante — o conjunto é "itens futuros do
escopo", não a tabela.

### F6 🟢 Premissas conferidas uma a uma

Todas as 12 premissas do plano foram verificadas no código. A única ❌ (`apps/painel` sem runner de
teste) **não virou tarefa que assume o contrário**: o helper puro foi movido para
`@aurea/contracts`, que tem `vitest` e precedente (`concordancia.spec.ts`). Duas confirmadas nesta
crítica por leitura direta:
- `ReservaServico.reservaId` existe e é indexado (`schema.prisma:263,276`) → o `select` de A1 é
  válido;
- reagendar **notifica** o consumidor (`ReagendarItemService.ts:118`, `aoReagendar`) → o aviso do
  critério 3 não é suposição.

---

## invariantes-guard

Tentativa explícita de provar que **não** estão garantidas.

| Invariante | Tentativa de falsificação | Resultado |
|---|---|---|
| **1. Isolamento por tenant** | *"O corpo do `POST /impacto` carrega `profissionalId`; se o handler usar esse id direto, um assinante lê a agenda de outro tenant."* | **Falha.** A1/A3 exigem `findFirst({ id: profissionalId, tenantId })` **antes** de qualquer leitura, e `tenantId` vem de `req.tenant!.id` (do usuário autenticado, `routes.ts:79-84`). Ainda que a posse não fosse checada, as duas consultas do guard filtram por `tenantId` (`:66-78`, `:113-117`) — o `profissionalId` estranho devolveria lista vazia, não dado alheio. Além disso A7 exige o teste "profissional de outro tenant → 404 e nada do outro tenant na resposta". |
| **1. Isolamento por tenant** | *"O `findMany({ id: { in: ids } })` para carregar as reservas é o clássico `in` sem tenant."* | **Falha por pouco — e por isso virou texto explícito.** A3 e a tabela de invariantes do plano exigem `{ id: { in: ids }, tenantId }`. É a armadilha mais provável desta feature (os ids "já vêm confiáveis" do guard) e está marcada como tal no plano e na tarefa. |
| **1. Isolamento por tenant** | *"A resposta nova vaza `tenantId` ou segredo de hold."* | **Falha.** A montagem é `montarReservaPainel`, que não seleciona `tenantId` nem token e busca nome de serviço/profissional sempre com `tenantId` (`montarReservaPainel.ts:31-41,63-70`). Nenhum campo novo é inventado — `ReservaPainel` é reusado como está. |
| **2. Entitlement** | *"Rota nova = recurso novo sem `ensureEntitlement`."* | **Falha.** A rota entra **abaixo** do `agendamentoRoutes.use(ensureAuthenticated, withTenant, ensureEntitlement("agendamento"))` (`routes.ts:79-84`) — não há como registrá-la fora dele sem mudar o arquivo de propósito. A7 cobre com teste de 402. |
| **2. Entitlement** | *"O fluxo do painel guarda a lista e continua operando depois da assinatura ser suspensa."* | **Parcial, aceito.** A lista já carregada continua na tela, mas **toda** ação (cancelar, reagendar, `PUT`) é round-trip e devolve 402 — nada é aplicado. Mesma situação já registrada na 0016 (risco 9) para dados em cache no browser. |
| **3. Superfície pública endurecida** | *"A feature toca o `agendar`."* | **Falha.** Nenhum arquivo de `apps/agendar` e nenhuma rota `public/*` no plano. |
| **3. Superfície pública endurecida** | *"O `POST` novo é uma varredura cara disparável por corpo arbitrário."* | **Mitigado (F2).** Validação zod estrita reusando `FaixaDisponibilidadeInput` + teto `MAX_FAIXAS_EXPEDIENTE` — agora **também** na rota de gravação, que era o buraco real. A leitura é limitada a itens futuros do próprio tenant, sobre índice existente (`schema.prisma:275`). Superfície autenticada e gateada por entitlement — não é alvo anônimo. |
| **3. Superfície pública endurecida** | *"O filtro de horários no cliente vira a nova autoridade — dá para forjar um reagendamento fora do expediente."* | **Falha.** O filtro é só UX. `ReagendarItemService` revalida o instante pelo motor contra o expediente **gravado** (`:80-90`) com trava atômica, e o `PUT` final continua passando pelo guard. Contornar o filtro no browser leva a 409, não a estado inválido. |

**Veredito das invariantes: GARANTIDAS** (com F2 aplicado).
