# Plano — [0014] Múltiplos lembretes antes do atendimento (até 3)

## Design técnico

### Modelo do dado
`lembreteHorasAntes: Int` (escalar) vira `lembretesHorasAntes: Int[]` (lista) na config do
tenant. Semântica:
- `[]` = **desligado** (nenhum lembrete). Substitui o antigo `0`.
- `[24]` = comportamento padrão atual (1 lembrete 24h antes) — **default** de linhas novas.
- Até **`MAX_LEMBRETES = 3`** elementos, cada um inteiro em `1..720`, **sem duplicatas**.

**Normalização** (no `AtualizarConfigService`, antes de persistir): **só ordena
decrescente** (lembrete mais distante primeiro). O **dedupe NÃO fica aqui** — o contrato já
rejeita duplicata no `.refine` (roda no `route.parse` **antes** do service; ver A1 da crítica),
então deduplicar no service seria código morto. Ordenar é cosmético para o diff/leitura; a
corretude do agendamento não depende da ordem (ver slots abaixo).

### Agendador — N jobs com `jobId` por slot de índice
Hoje o lembrete tem `jobId` único por reserva (`lembrete:${reservaId}`), o que **impede** mais
de um (o segundo sobrescreveria o primeiro pelo dedupe do BullMQ). Passa a haver **um slot por
índice**:

```
jobIdLembrete(reservaId, i) => `lembrete:${reservaId}:${i}`   // i ∈ 0..MAX_LEMBRETES-1
```

`MAX_LEMBRETES` é **importado de `@aurea/contracts`** (fonte única) tanto na validação quanto
no laço de limpeza da api — nunca duplicado. Se as duas fontes divergissem (contrato aceita 5,
laço limpa só 3), `PUT /config` com 5 lembretes agendaria slots `:3`/`:4` que o cancelamento
(`0..MAX-1`) nunca varreria → **órfão que dispara após cancelar** (A3 da crítica).

`reprogramarLembretes(tenantId, reservaId)`:
1. **Remove sempre os `MAX_LEMBRETES` slots** (`i = 0..MAX-1`) — limpa qualquer lembrete
   anterior **independente de quantos** havia (idempotência + trata encolhimento da lista;
   remover slot inexistente é no-op, como já é hoje em `FilaNotificacoes.remover`).
2. Lê `lembretesHorasAntes` da config. Se vazia → termina (fica desligado).
3. Lê o item mais cedo (`reservaServico.findFirst orderBy inicio asc`, por `tenantId`) — **uma
   vez** para os N.
4. Para cada `horas[i]` da lista (já normalizada): calcula `delayMs`; **só agenda se futuro**
   (`delayMs > 0`), no slot `i`. Instante já passado é pulado (regra 0006, agora por-lembrete).

`aoConfirmar`/`aoReagendar` chamam `reprogramarLembretes`. `aoCancelar` chama uma
`removerLembretes(reservaId)` que remove os `MAX` slots (loop limitado).

Por que **índice** e não valor (`lembrete:${reservaId}:${horas}`): para limpar por valor eu
precisaria conhecer a **config anterior**, que pode ter mudado entre agendar e reagendar. Slot
por índice é limpável por um loop `0..MAX-1` sem estado externo. `MAX` é pequeno e fixo (3).

O **payload** do job de lembrete continua `{ tenantId, reservaId, tipo: "lembrete" }` —
idêntico para todos os slots; o render relê tudo. Só o `jobId` distingue os slots. Sem mudança
no worker nem no `ProcessarNotificacaoService` nem no `RenderizarNotificacaoService`.

### Migration (Postgres)
Aditiva → backfill → converte → **dropa o DB default** → dropa a antiga:
```sql
-- 1) coluna nova com default SÓ para backfillar linhas existentes
ALTER TABLE "agendamento_config"
  ADD COLUMN "lembretesHorasAntes" INTEGER[] NOT NULL DEFAULT ARRAY[24]::integer[];
-- 2) converte o escalar: 0 (desligado) -> []; N>0 -> [N]
UPDATE "agendamento_config"
  SET "lembretesHorasAntes" =
    CASE WHEN "lembreteHorasAntes" = 0 THEN ARRAY[]::integer[]
         ELSE ARRAY["lembreteHorasAntes"] END;
-- 3) remove o DB default: o schema Prisma NÃO declara @default no array, então
--    deixar default no banco geraria DRIFT (A2 da crítica). O default [24] de linha
--    nova vem do contrato (@aurea/contracts), que sempre envia o campo no upsert.
ALTER TABLE "agendamento_config" ALTER COLUMN "lembretesHorasAntes" DROP DEFAULT;
-- 4) dropa a coluna antiga
ALTER TABLE "agendamento_config" DROP COLUMN "lembreteHorasAntes";
```
**Schema Prisma:** `lembretesHorasAntes Int[]` **sem** `@default` (o default vive no contrato;
evita drift e o suporte irregular de default de scalar-list entre versões do Prisma). Como
`AtualizarConfigService` sempre envia o campo (o zod injeta `[24]`), a coluna nunca fica ausente
no `create`.

Rollback (documental): recriar `lembreteHorasAntes INTEGER NOT NULL DEFAULT 24` e setar do 1º
elemento (`COALESCE(lembretesHorasAntes[1], 0)`), depois dropar o array.

## Mudanças no contrato (@aurea/contracts)
`packages/contracts/src/modules/agendamento/index.ts`:
- Nova constante exportada: `export const MAX_LEMBRETES = 3;`
- Em `AgendamentoConfigInput`, trocar o campo escalar por:
  ```ts
  lembretesHorasAntes: z
    .array(z.number().int().min(1).max(720))
    .max(MAX_LEMBRETES, `No máximo ${MAX_LEMBRETES} lembretes.`)
    .refine((v) => new Set(v).size === v.length, "Lembretes duplicados.")
    .default([24])
  ```
- `AgendamentoConfig = AgendamentoConfigInput` (mesma forma) permanece.
- Comentário PT-BR explicando `[]` = desligado, teto 3, ancorado no item mais cedo.

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Config lida por `tenantId`; job carrega só `tenantId`/`reservaId`; item mais cedo lido com `where {tenantId, reservaId}`; render relê por `tenantId`. Nada novo sem `tenantId`. | `AgendarNotificacaoService.ts:56-74` (findFirst já filtra `tenantId`); `ObterConfigService.ts:15`; `RenderizarNotificacaoService.ts:58` |
| Entitlement | Inalterado: worker revalida `assertAtiva(tenantId,"agendamento")` por job; vale para cada um dos N lembretes. | `ProcessarNotificacaoService.ts:42-47` |
| Superfície pública endurecida | Não há superfície pública nova — só config **privada** (`ensureAuthenticated→withTenant→ensureEntitlement`). Anti-abuso: teto 3 na config (validação zod forte) + throttle por destino/tenant já existente. | `invariantes.md:35-38`; `ProcessarNotificacaoService.ts:54-69`; contrato `.max(MAX_LEMBRETES)` |

## Verificação de premissas
| Premissa | Prova | Status |
|---|---|---|
| A config já tem rota privada de leitura/escrita reusável | `Obter`/`AtualizarConfigService` + `configSelect` já existem e passam por `configSelect` | ✅ |
| Postgres suporta `Int[]` e Prisma mapeia | Prisma `Int[]` sobre Postgres é nativo; migration SQL manual (padrão do repo) | ✅ |
| A fila deduplica/cancela por `jobId` e tolera remover inexistente | `BullMqFilaNotificacoes.agendar/remover` (remove-then-add; `.catch(()=>undefined)`) e `FilaNotificacoesMemoria` | ✅ (`FilaNotificacoes.ts:22-27`, `BullMqFilaNotificacoes.ts:37-45`) |
| O render/worker não precisam saber "qual" lembrete | payload de lembrete idêntico entre slots; render relê a reserva | ✅ (`RenderizarNotificacaoService.ts:57-116`) |
| `0` (desligado) → `[]` sem perder tenants existentes | `UPDATE` na migration converte por linha | ✅ (migration acima) |

## Arquivos por app (criar/alterar)
### contracts
- `packages/contracts/src/modules/agendamento/index.ts` — `MAX_LEMBRETES` + campo array
  (substitui o escalar). Build de `@aurea/contracts` antes dos apps.

### api
- `apps/api/prisma/schema.prisma` — `lembretesHorasAntes Int[]` no `AgendamentoConfig`.
- `apps/api/prisma/migrations/<ts>_multiplos_lembretes/migration.sql` — conversão (acima).
- `apps/api/src/modules/agendamento/services/selects.ts` — `configSelect`: trocar campo.
- `apps/api/src/modules/agendamento/services/notificacoes/FilaNotificacoes.ts` —
  `jobIdLembrete(reservaId, i)`; **importar `MAX_LEMBRETES` de `@aurea/contracts`** (não duplicar).
- `apps/api/src/modules/agendamento/services/notificacoes/AgendarNotificacaoService.ts` —
  `reprogramarLembretes` (N slots) + `removerLembretes` no `aoCancelar`.
- `apps/api/src/modules/agendamento/services/config/AtualizarConfigService.ts` — normalizar
  (dedupe + ordena desc.) antes do upsert.
- `apps/api/src/modules/agendamento/notificacoes.spec.ts` — adaptar mocks (`lembretesHorasAntes`)
  + casos novos.
- `apps/api/src/modules/agendamento/reservasPainel.http.spec.ts` — ajustar referência ao campo.

### painel
- `apps/painel/src/pages/agendamento/ConfigPage.tsx` — editor de até 3 lembretes. **Detalhes
  travados pela crítica de painel:**
  - **Estado via `useState<number[]>`** + `.map`/`.filter` para add/remover linha (padrão de
    `DisponibilidadePage.tsx` — o repo **não** usa `useFieldArray`, que ademais não casa com
    `number[]` de primitivos). Sincronizar com o form por `setValue("lembretesHorasAntes", ...,
    { shouldDirty: true })`, como já se faz com `FusoSelect`.
  - **Validação manual** antes de `setPendente` (o `useForm` desta tela **não tem `zodResolver`**;
    acoplar um mudaria o comportamento dos outros campos): barrar >3, duplicata e fora de `1..720`
    com mensagem PT-BR leiga. O servidor continua sendo a barreira real (contrato no `route.parse`).
  - **Fallback `?? []`** ao ler `config.lembretesHorasAntes` no `reset`/editor/`diffConfig` — o
    `obterConfig` é **cast**, não parse zod, então o `.default([24])` do contrato não roda no
    cliente; sem o fallback, `.map` sobre `undefined` quebra (mesma cautela do `?? 24` atual).
  - **`diffConfig`**: comparar por **conteúdo ordenado** (ex.: `[...v].sort` + `join`), nunca
    `!==` (compararia referência → alteração-fantasma sempre). Renderizar "de → para" como texto
    (`24 h, 2 h`); lista vazia = `Desligado`. O tipo `Mudanca` só aceita string em `de`/`para`.
  - **Cópia:** trocar "use 0 para desligar" / `0 desliga` (`ConfigPage.tsx:243,260-261`) por
    "sem lembretes = desligado"; input de cada linha com `min=1`.

### agendar
- Nenhum.

## Ordem de execução
contracts → api (contrato + schema/migration + agendador + config + testes) → painel

## Riscos / rollback
- **Re-envio ao reagendar dentro da janela `removeOnComplete` (A4):** um lembrete **já enviado**
  fica retido ~1h (`removeOnComplete: { age: 3600 }`, `BullMqFilaNotificacoes.ts:29`). Se o lojista
  reagendar nesse intervalo e o novo instante do lembrete ainda for futuro, o `remove`+`add` recria
  o slot → o cliente pode receber aquele lembrete **duas vezes**. **Já existe na 0006** (1 lembrete);
  a 0014 multiplica a superfície por até 3 slots. **Decisão v1:** aceitar (reagendar minutos antes do
  atendimento é raro) e **documentar**; não é bloqueador. Endereçamento futuro possível: não reprogramar
  slot cujo instante já passou. Não inflar o escopo desta spec.
- **Migração:** aditiva-backfill-converte-drop default-drop antiga; rollback documental restaura o
  escalar do 1º elemento.
- **Idempotência ao encolher:** remover todos os `MAX` slots antes de reagendar (teste dedicado
  "de 3 para 1 lembrete não deixa órfão").
- **Renome do campo:** quebra em tempo de compilação quem referencia `lembreteHorasAntes`
  (bom: o typecheck aponta todos). Buscar por `lembreteHorasAntes` antes de fechar.
- **Migrations no dev (Windows):** parar o api dev server p/ rodar `prisma migrate/generate`
  (memória `seabratech-dev-env-migrations`).
