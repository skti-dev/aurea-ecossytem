# Plano — [0038] E-mail de reserva depois do horário

## Design técnico

1. **Regra pura** — `services/notificacoes/descarteNoEnvio.ts`:
   ```ts
   export interface SituacaoDoAtendimento {
     status: StatusReserva;           // do Prisma
     primeiroInicio: Date | null;     // menor `inicio` dos itens; null = reserva sem itens
     ultimoFim: Date | null;          // maior `fim` dos itens
   }
   export type MotivoDescarte = "atendimento_passou" | "reserva_nao_confirmada";
   export function motivoDescarte(tipo: TipoEventoNotificacao, s: SituacaoDoAtendimento, agora: Date): MotivoDescarte | null
   ```
   Tabela da D2: `EXIGE_CONFIRMADA = { lembrete, confirmacao, reagendamento }`; âncora `primeiroInicio` para `lembrete`,
   `ultimoFim` para `confirmacao`/`reagendamento`/`cancelamento` (CR3); `reembolso` ⇒ sempre `null`. Status é conferido antes do
   tempo. Âncora `null` ⇒ sem descarte por tempo. `switch` exaustivo sem `default` (tipo novo quebra o typecheck). Usa
   `TipoEventoNotificacao` de `@aurea/contracts` — não o `TipoCliente` local do Processar, que criaria ciclo de import
   (CR5). Comentário com a premissa de ordem do R4 (G2).
2. **Renderizador** — `NotificacaoRenderizada` ganha `atendimento: SituacaoDoAtendimento`, montado da reserva que o
   `execute` já lê (`reserva.status`, menor `inicio` e maior `fim` de `reserva.itens`). Nenhuma consulta nova; comentário de que os
   itens vêm pela FK da reserva já filtrada por tenant (G1).
3. **Worker** — `ProcessarNotificacaoService` ganha o `Relogio` injetado (token `"Relogio"`, o mesmo do
   `AgendarNotificacaoService`, G5/CR4); no ramo do cliente, `agora = this.relogio.agora()` capturado uma vez e usado
   também na carve-out (que hoje faz `new Date()` próprio); depois do `render` e do `sem_destino`, antes do
   `comMarca`:
   ```ts
   const descarte = motivoDescarte(job.tipo as TipoCliente, render.atendimento, agora);
   if (descarte) return descarte;
   ```
   `ResultadoProcessamento` ganha os dois desfechos. O ramo do aviso ao dono não muda (D3). Docstring: o descarte vem
   depois da carve-out e do portão estrito e só reduz envios (G4).

Ordem final do ramo do cliente: tenant ativo → carve-out → render (null ⇒ `reserva_ausente`) → `sem_destino` →
**descarte (novo)** → marca → tetos → canal.

`sem_destino` antes do descarte: os dois descartam sem efeito; a ordem só muda o rótulo. Mantido o `sem_destino`
primeiro para não mexer nos testes existentes.

## Mudanças no contrato (@aurea/contracts)

Nenhuma. `TipoEventoNotificacao` já existe; `StatusReserva` vem do `@prisma/client`.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Nenhuma leitura nova; a situação vem da reserva lida por `{ id, tenantId }` com `include: { itens: true }` — os itens são da própria reserva | `RenderizarNotificacaoService.ts:131-134`; teste "ISOLAMENTO" existente (`notificacoes.spec.ts:689`) |
| Entitlement | Inalterado: carve-out (cliente) e portão estrito (dono) seguem antes do render; o descarte só retira envios | `ProcessarNotificacaoService.ts:99-136`; spec D3/D4 |
| Superfície pública endurecida | Sem rota nova/alterada; worker interno. Descarte antes da marca e dos tetos: não gasta contador de ninguém | `ProcessarNotificacaoService.ts:144-168`; teste novo "descartado não conta nem marca" |

## Verificação de premissas

| Premissa | Status | Evidência |
|----------|--------|-----------|
| O render já tem `status` e os itens com `inicio` | ✅ | `findFirst({ where: { id, tenantId }, include: { itens: true } })`, `:131-134`; `Reserva.status`, `ReservaServico.inicio` (`schema.prisma:377,409`) |
| `StatusReserva` = `hold \| confirmada \| cancelada` | ✅ | `schema.prisma:363-367` |
| Tipos do cliente = `confirmacao \| lembrete \| cancelamento \| reagendamento \| reembolso` | ✅ | `TITULO` exaustivo em `RenderizarNotificacaoService.ts:27-33` |
| Todo `aoConfirmar`/`aoReagendar` enfileira depois do commit (o status já é `confirmada`) (G2) | ✅ | `confirmarReservaDoHold.ts:73`; `FinalizarPagamentoService.ts:287,301` → `:362`; `ReagendarItemService.ts:114` |
| Não há criação/reagendamento retroativo (item no passado) | ✅ | reagendar exige slot livre do motor (`ReagendarItemService.ts:167`); o painel não cria reserva |
| Nenhum outro caminho manda e-mail ao cliente sobre a reserva | ✅ | `EnviarEmailService` só serve o core e o código de acesso (`SolicitarCodigoConsumidorService.ts:40`) |
| O lembrete é ancorado no item mais cedo | ✅ | `AgendarNotificacaoService.ts:121-125` (`orderBy: { inicio: "asc" }`) |
| O reembolso passa pelo mesmo render e precisa continuar saindo | ✅ | `RenderizarNotificacaoService.ts:125-129`; D2 |
| O aviso ao dono tem ramo próprio que retorna antes | ✅ | `ProcessarNotificacaoService.ts:107-127` |
| Ninguém além do Processar consome `NotificacaoRenderizada` | ✅ | `grep RenderizarNotificacaoService` (só o Processar e os specs) |

## Arquivos por app (criar/alterar)

### api
- criar `src/modules/agendamento/services/notificacoes/descarteNoEnvio.ts` (+ `descarteNoEnvio.spec.ts`)
- alterar `services/notificacoes/RenderizarNotificacaoService.ts` (campo `atendimento`)
- alterar `services/notificacoes/ProcessarNotificacaoService.ts` (desfechos, `agora` único, chamada da regra, docstring)
- alterar `src/modules/agendamento/notificacoes.spec.ts` (fábrica `renderOk` com `atendimento` futuro no mock padrão e
  nos mocks avulsos de `:409` e `:489` — CR2; `status` na fixture do render — CR6; `Relogio` na montagem; casos novos)
- alterar `src/modules/agendamento/notificacoes.caracterizacao.spec.ts`: o snapshot compara o render inteiro (CR1) —
  passa a comparar `{ destino, conteudo }`, mantendo a intenção "o layout não muda" sem regravar o `.snap`
### painel / agendar / contracts
- nada

## Ordem de execução

api: regra pura + testes → render → worker → testes do Processar → suíte inteira, typecheck, lint.

## Riscos / rollback

- Rollback = reverter o commit; não há migration nem contrato. Jobs na fila não mudam de formato.
- Deploy: só a api. Um worker antigo rodando junto (deploy em rolagem) apenas deixa de descartar — o estado de hoje.
