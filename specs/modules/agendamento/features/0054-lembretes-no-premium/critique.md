# Crítica — [0054] Lembretes no Premium e ajustes do teste

- Data: 2026-11-18
- Veredito: **GO com ajustes** (confiança alta) — ajustes técnicos aplicados em spec/plan/tasks; resta a
  **confirmação de produto** do risco 1 no gate.

## invariantes-guard

| Invariante | Veredito | Por quê |
|---|---|---|
| Isolamento por tenant | GO | Worker usa a situação do `job.tenantId` já lida (`ProcessarNotificacaoService.ts:116`); a config compara por `{ tenantId }` da sessão (`routes.ts:346-351`, `req.tenant!.id` do `withTenant`). Nenhum modelo ou consulta por id solto. |
| Entitlement | GO | `PUT /config` segue atrás do portão do módulo; o plano é conferido no serviço (`assertRecurso`, `EntitlementsService.ts:152`, único chamador do `AtualizarConfigService` é a rota) e no uso (`recursoLiberado` puro sobre `SituacaoCompleta`, que tem `estado` e `planoKey`, `:65-75`). `situacao` nula ⇒ guarda `situacao &&` ⇒ descarta. Carve-out não concede plano. Gate por regex trava as chamadas e o `moduleKey`. Tentativa de furo: cliente omitindo o campo ⇒ contrato preenche `[1440]` ⇒ 402 se diferente (fecha, não abre). |
| Superfície pública | GO | Nada público muda; o 402 só existe na rota privada; nenhum gate exige rota para cada chave do catálogo (`recursos.gate.spec.ts:94-104`). |

## Achados (leitores adversariais api e painel)

| # | Achado | Tipo | Ajuste |
|---|---|---|---|
| 1 | Todo tenant sem Premium para de mandar lembrete no deploy, e o teste (Básico) nunca vê um lembrete sair; contraria a core/0039 D1 "nunca tirar recurso" | ⚠️ produto | Confirmação explícita no gate |
| 2 | Mock padrão da `situacao` sem `planoKey` (`notificacoes.spec.ts:271`) quebraria testes de lembrete existentes | ⚠️ | task nova |
| 3 | `config.spec.ts:13` e `config.http.spec.ts:21-27` quebram com o construtor/consulta novos | ⚠️ | task nova |
| 4 | Comentário `ProcessarNotificacaoService.ts:59-63` e `invariantes.md:197` contradizem a D4 | ⚠️ | tasks de doc/comentário |
| 5 | Botões do `RecursoTravado` embutido dentro do `<form>` da ConfigPage enviariam o form | ❌ (resolvido) | `type="button"` na core/0053, pré-requisito explícito |
| 6 | Desligar (`[]`) também é recusado sem o plano | ⚠️ | registrado na D5 |
| 7 | Formato "1 dia antes" não existe; o campo usa "24 h" | ⚠️ | AC7 alinhado ao formato do campo |
| 8 | Worker passa `"agendamento"` fixo | ⚠️ leve | gate afirma o `moduleKey` do catálogo |

## Confirmado

- `"lembrete"` é o único tipo de lembrete (`contracts/modules/agendamento/index.ts:512-519`).
- Só o worker envia; `ResultadoProcessamento` não tem switch exaustivo fora do service e do spec.
- D3 se sustenta: `reprogramarLembretes` agenda pela lista gravada sem olhar plano; BullMQ sem teto de atraso.
- O painel devolve a lista intacta no PUT (`reset(gerais)`, `ConfigPage.tsx:222-223`; nunca `register`ado).
- `RetornoPortal` não tem "config" (`contracts/core/index.ts:247`): o convite embutido vai sem `retorno`.
- Ordem nova do menu de cima não afeta `dividirAbasMobile`/`abasMobile.spec.ts` (operam sobre `abas`).
