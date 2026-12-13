# Plano — [0054] Lembretes no Premium e ajustes do teste

## Design técnico

### contracts
- `packages/contracts/src/core/index.ts:98-105` — nova entrada `lembretes: { moduleKey: "agendamento", planoMinimo:
  "premium", nome: "Lembretes antes do atendimento", descricao: "Um e-mail para o cliente antes do horário, para ele
  não esquecer." }`. O `RecursoPlano` (enum derivado, `:108`) passa a aceitar a chave sem mais nada.

### api — envio (D1, D3, D4)
- `ProcessarNotificacaoService.ts:16-28` — `ResultadoProcessamento` ganha `"fora_do_plano"`.
- No ramo do cliente, **depois** da carve-out (`:143-151`) e **antes** do render (`:155`): se `job.tipo ===
  "lembrete"` e `!(situacao && recursoLiberado(situacao, "lembretes"))` ⇒ `return "fora_do_plano"`. Usa a função
  pura do contrato sobre a `situacao` já lida em `:116` (`SituacaoCompleta`, com `estado` e `planoKey`), sem consulta
  a mais. Antes do `comMarca` e dos tetos ⇒ sem marca, sem gastar teto (AC4).
- `AgendarNotificacaoService` não muda (D3): os jobs seguem programados para toda reserva (BullMQ sem teto de atraso,
  `BullMqFilaNotificacoes.ts:46-49`).
- O worker lê a situação com `"agendamento"` fixo (`:116`); o gate novo afirma
  `RECURSOS_DE_PLANO.lembretes.moduleKey === "agendamento"` para a constante não divergir do catálogo.
- O comentário de cabeçalho (`ProcessarNotificacaoService.ts:59-63`) justifica a carve-out citando "um lembrete":
  reescrever (D4).

### api — escrita (D5)
- `AtualizarConfigService.ts` ganha `EntitlementsService` e `ObterConfigService` (ou lê a linha direto com
  `findUnique({ where: { tenantId }, select: { lembretesMinutosAntes: true } })`, padrão `[1440]` do contrato sem
  linha). Compara as listas ordenadas; se diferem, `await entitlements.assertRecurso(tenantId, "lembretes")` antes do
  upsert. `assertRecurso` já lança `402 PLANO_INSUFICIENTE` (`EntitlementsService.ts:152-171`).
- A rota `PUT /config` (`routes.ts:346`) não muda.

### painel
- **Agenda vazia** (`AgendaPage.tsx:385-387`): parágrafo + `Link` "Cadastrar profissional" (`font-medium
  text-primaria-600 hover:underline`, padrão de `ConfigPage.tsx:648`).
- **Ordem do menu de cima:** extrair a montagem de `abasDesktop` (`AppLayout.tsx:124-125`) para
  `lib/abasDesktop.ts` — `montarAbasDesktop({ abas, dono, moduloLiberado, pagamentos })`, inserindo Pagamentos antes de
  Recebimentos. Teste novo `abasDesktop.spec.ts` (hoje nenhum teste trava a ordem de cima). Atualizar o comentário da
  0053 em `AppLayout.tsx:37-44` e o de `abaPagamentos` (`:87-91`).
- **`RecursoTravado`** (da core/0053) ganha `variante?: "card" | "embutido"`: `embutido` sem `Card`, texto menor, mesmas
  ações (incluindo "Como funciona"). Fica **dentro do `<form>`** da ConfigPage (`:349-572`): os `type="button"` da
  core/0053 são pré-requisito (sem eles "Mudar para o Premium" e o demo enviam o form).
- Texto só leitura: reusa `minutosParaLinha`/o formato do campo ("24 h antes"), sem formatação nova.
- **ConfigPage** (`:488-545`): `const lembretes = useRecurso("lembretes")`. Com `!lembretes.carregando &&
  lembretes.moduloLiberado && !lembretes.liberado`: renderiza a lista guardada só para leitura (reusa
  `minutosParaLinha`, `:136`), o `SeloPlano`, "Pausados: só saem no plano Premium." e `<RecursoTravado
  recurso="lembretes" variante="embutido" retorno="config"?>`; **não** chama `aplicarLinhas`, então o valor do
  `reset` volta intacto no PUT e o `diffConfig` (`:114-121`) não lista lembretes. Enquanto carrega: os campos
  desabilitados (não pisca o convite).
  - `retorno`: conferir se `RetornoPortal` aceita um valor para Configurações; se não, sem `retorno` (volta para a
    Assinatura) — sem mexer no contrato só por isso.
- **Demo:** `comoFunciona/MiniaturasLembretes.tsx` (3 passos) + entrada `lembretes` no registro.

### Documentação
- `specs/system/invariantes.md:200-216` — "hoje só `promocoes`" ⇒ incluir `lembretes`, com a checagem no serviço do
  `PUT /config` e no worker; e `:197` ("o e-mail ao cliente continua na carve-out") ⇒ exceto o lembrete (D4).
- `specs/system/context-map.md` §4 — uma frase sobre os lembretes como 2º recurso de plano.

## Mudanças no contrato (@aurea/contracts)

Só a entrada `lembretes` em `RECURSOS_DE_PLANO`. Nenhum schema de entrada/saída muda.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Worker usa a situação do `job.tenantId` (já lida); a comparação da config lê `{ tenantId }` da sessão (`req.tenant!.id`). | `ProcessarNotificacaoService.ts:116`; `routes.ts:346-351` |
| Entitlement | Módulo: `PUT /config` atrás do portão do router privado (inalterado). Plano: `assertRecurso("lembretes")` no serviço quando a lista muda; `recursoLiberado` puro no worker. Gate por regex trava as duas chamadas. Carve-out nunca concede o recurso (D4, core/0039). | `EntitlementsService.ts:135-171`; `contracts/core/index.ts:127`; `promocoes.gate.spec.ts:190` (padrão) |
| Superfície pública endurecida | Nada público muda; o `402` só existe na rota privada; o worker não responde a ninguém. | `invariantes.md:200-206` |

## Verificação de premissas

| Premissa | Situação | Evidência |
|---|---|---|
| A situação lida no worker tem `estado` e `planoKey` | ✅ `SituacaoCompleta` de `situacaoDaLinha` | `EntitlementsService.ts:100-108` |
| `assertRecurso` lança `402 PLANO_INSUFICIENTE` | ✅ | `EntitlementsService.ts:152-171` |
| Só o worker envia lembrete | ✅ único caminho | `worker.ts:23-32` → `ProcessarNotificacaoService.ts:110` |
| Os jobs de lembrete existem para toda reserva (D3 depende disso) | ✅ `reprogramarLembretes` em confirmar/pagar/reagendar | `AgendarNotificacaoService.ts:42,91,115-141` |
| O painel tem `useRecurso` e `RecursoTravado` | ✅ | `useRecurso.ts:30-46`; `RecursoTravado.tsx` |
| Registro de demos existe | ⚠️ nasce na core/0053 — esta spec sai da branch dela | `core/0053` |
| Outro escritor da config não altera lembretes | ✅ `DefinirPagamentoOnlineService` só mexe nos campos de pagamento | `DefinirPagamentoOnlineService.ts:24,60` |
| Criar profissional não exige dono (link da Agenda para todos) | ✅ sem `ensurePapel` | `routes.ts:219` |

## Arquivos por app (criar/alterar)

### contracts
- `src/core/index.ts`, `src/core/recursoPlano.spec.ts`

### api
- `src/modules/agendamento/services/notificacoes/ProcessarNotificacaoService.ts`
- `src/modules/agendamento/services/config/AtualizarConfigService.ts`
- testes: `notificacoes.spec.ts` (ramo do lembrete), `config.spec.ts` / um `config.http.spec.ts` (402 e passagem),
  `lembretes.gate.spec.ts` (regex das duas chamadas)

### painel
- `src/pages/agendamento/AgendaPage.tsx`, `src/components/AppLayout.tsx`, `src/lib/abasDesktop.ts` (+ spec),
  `src/pages/agendamento/ConfigPage.tsx`, `src/components/RecursoTravado.tsx`,
  `src/components/comoFunciona/{registro.tsx,MiniaturasLembretes.tsx}`

## Ordem de execução

contracts → api (worker + config + testes + gate) → painel (Agenda, menu, RecursoTravado embutido, ConfigPage, demo)
→ docs (invariantes, context-map).

## Riscos / rollback

- Sem migration. Rollback = reverter o merge; os jobs programados nesse meio tempo saem normalmente depois.
- **Efeito no deploy:** todo estabelecimento sem o Premium deixa de mandar lembrete na hora (ver Riscos da spec).
- Jobs de lembrete já na fila no deploy passam pela regra nova (descartados sem o Premium) — coerente com D1.
