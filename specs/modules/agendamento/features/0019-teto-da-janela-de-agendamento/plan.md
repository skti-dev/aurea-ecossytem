# Plano — [0019] Teto da janela de agendamento

## Design técnico

### D1 — Tetos no contrato, como `MAX_LEMBRETES`

Em `packages/contracts/src/modules/agendamento/index.ts`, ao lado de `MAX_LEMBRETES` (`:175`):

```ts
export const MAX_ANTECEDENCIA_DIAS = 365;
export const MAX_ANTECEDENCIA_MIN_HORAS = 720;
export const MAX_BUFFER_MIN = 1440;
```

`AgendamentoConfigInput` recebe as mensagens:

- `antecedenciaMinHoras: z.number().int().min(0).max(MAX_ANTECEDENCIA_MIN_HORAS, "…")`
- `antecedenciaMaxDias: z.number().int().positive().max(MAX_ANTECEDENCIA_DIAS, "…")`
- `bufferPadraoMin: z.number().int().min(0).max(MAX_BUFFER_MIN, "…")`

`AgendamentoConfig` é **o mesmo schema** (`:204`), mas **nenhum lado faz parse da saída**: o
`GET` devolve a linha do Prisma (`routes.ts:239-244`, `ObterConfigService.ts:14-19`), e o painel
só a tipa (`lib/api/agendamento.ts:113`). Por isso o teto não quebra leitura de linha antiga
(C4). A única exceção é `ObterConfigService.ts:19`, que faz `AgendamentoConfigInput.parse({})`
para os padrões, e os padrões estão abaixo dos tetos.

### D2 — Recorte no motor (C3)

Em `CalcularSlotsService.ts:102-105` e `:162`, uma variável local:

```ts
const antecedenciaMaxDias = Math.min(config.antecedenciaMaxDias, MAX_ANTECEDENCIA_DIAS);
```

usada no horizonte **e** passada ao `gerarSlots` (que refaz o limite em instantes,
`gerarSlots.ts:56`). Os dois precisam do mesmo valor, senão o recorte civil e o por instante
divergiriam. O comentário diz por que o recorte existe se o contrato já barra: uma linha gravada
antes do teto.

O `Math.min` roda **antes** do `plus({ days })`. É ele que fecha o horizonte `"Invalid
DateTime"` da spec (problema 4). Por defesa (O-A), se o horizonte ainda sair inválido, o serviço
devolve `dias: []` em vez de seguir: falha fechada. O cabeçalho do serviço (`:36`, "Superfície:
privada") é corrigido, porque ele também atende as rotas públicas (O-C).

**Testes do recorte (A1 do guard + achado 2 da crítica):** uma linha com
`antecedenciaMaxDias: 2147483647` e o relógio fixo:

- um dia muito além de 365 devolve `dias: []`, o que prova o recorte civil;
- o último dia do horizonte (hoje + 365) **não** tem slot depois da hora de `agora`, e o dia
  anterior tem. Isso prova que o `gerarSlots` recebeu o valor **recortado**. Sem isso, o teste
  passaria mesmo que só o recorte civil funcionasse.

Todo caminho que decide se um horário está disponível passa por aqui: `CriarHoldService`,
`HorariosReagendamentoService` e `ReagendarItemService` injetam `CalcularSlotsService`
(conferido por `grep`).

### D3 — Painel: validação pura, testada

`apps/painel/src/lib/validarConfig.ts` exporta `erroDaConfig(v: AgendamentoConfigInput):
string | null`, com as regras que hoje estão soltas no `onSubmit` (lembretes, `ConfigPage.tsx:
160-172`) **mais** os três tetos, lendo as constantes do contrato. O `onSubmit` chama a função e,
se ela devolver texto, mostra `toast.erro(texto)`.

Os inputs ganham `max={MAX_…}`. A validação nativa do navegador já barra antes do submit, porque
o form não tem `noValidate`. A função pura é a segunda linha, e também o que um teste consegue
exercitar. Ela:

- recusa com `Number.isInteger` (achado 4 da crítica): campo vazio chega como `NaN` pelo
  `valueAsNumber` e hoje escapa;
- mantém o fallback `?? []` dos lembretes, a ordem das checagens e os textos exatos de hoje
  (achado 5);
- **não** é espelhada nas regras do react-hook-form: uma regra que falha ali bloqueia o submit sem
  mensagem (achado 3).

Mensagens leigas:

- "A antecedência máxima vai de 1 a 365 dias."
- "A antecedência mínima vai de 0 a 720 horas."
- "O intervalo entre atendimentos vai de 0 a 1440 minutos."

A dica da antecedência máxima (`ConfigPage.tsx:276-278`) passa a ser "Até quantos dias à frente
dá para agendar (no máximo 365)".

### D4 — Comentários da carve-out (C6)

Os comentários de `core/assinatura.ts:39-43` (inclusive a frase de `:42-43`, que diz que o
lojista de boa-fé fica "inteiramente coberto" porque 90 > 60: com teto de 365 um lojista pode ter
reservas além dos 90, e a frase tem de dizer que essas perdem a carve-out, A3 do guard), `ProcessarNotificacaoService.ts:33-35` e
`notificacoes.spec.ts:218-222` passam a dizer que o horizonte tem teto de 365 (0019), maior que os
90 da carve-out, e que por isso o `DIAS_CARVE_OUT` continua sendo o limite operante. **Nenhuma
mudança de comportamento** na carve-out.

## Mudanças no contrato (@aurea/contracts)

Três constantes exportadas e três `.max()` em `AgendamentoConfigInput`. Forma inalterada. O
`index.ts` do pacote reexporta o módulo (conferir no build).

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Nada novo. `PUT`/`GET /config` usam `req.tenant!.id` (`routes.ts:239-252`), e a config é PK por `tenantId`. | `routes.ts:239-252`, `schema.prisma:243-244` |
| Entitlement | `/config` fica no `agendamentoRoutes`, sob `ensureEntitlement("agendamento")`. O teste HTTP novo trava 401/402 na rota. | teste HTTP do C2 |
| Superfície pública endurecida | O horizonte público (slots e hold anônimos) passa a ter teto por construção, no contrato **e** no motor. Nenhuma rota pública muda. | D2, `CalcularSlotsService.ts:102` |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| Nenhuma linha acima dos tetos hoje | ✅ Dev: 1 linha, `antecedenciaMaxDias = 60` (`/db-query`, 2026-09-24). Não há produção. | consulta read-only |
| O `GET /config` não faz parse da saída | ✅ | `routes.ts:239-244`, `ObterConfigService.ts` |
| Todo cálculo de disponibilidade passa por `CalcularSlotsService` | ✅ `grep` de `antecedenciaMaxDias` em `apps/api/src` mostra só `CalcularSlotsService` e o motor puro | busca |
| Inteiro acima de 2³¹ vira `500` hoje | ✅ Coluna `Int` (`schema.prisma:247`). O `errorHandler` não trata erro do Prisma e cai no genérico (`errorHandler.ts:46-50`). O teste HTTP prova o `400` depois. | C2 |
| O form do painel usa validação nativa (sem `noValidate`) | ✅ | `ConfigPage.tsx:206` |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts`

### api
- `src/modules/agendamento/services/slots/CalcularSlotsService.ts` (D2)
- `src/modules/agendamento/contracts.spec.ts`: tetos e limites, com borda exata e borda + 1.
- `src/modules/agendamento/slots.spec.ts`: linha antiga com 400 → horizonte recortado a 365.
- `src/modules/agendamento/config.http.spec.ts` (**novo**): `PUT /config` → 401 sem auth, 402 sem
  assinatura, 400 acima de cada teto (inclusive `3000000000`), 200 na borda. No 200, o corpo leva
  `tenantId: "t2"`, e o teste afirma que o `upsert` recebeu `where.tenantId` e `create.tenantId`
  iguais ao tenant da sessão (`"t1"`). Hoje o isolamento aí depende de o zod descartar chaves
  desconhecidas, e esta spec mexe nesse schema (A2 do guard).
- Comentários: `ProcessarNotificacaoService.ts`, `notificacoes.spec.ts` e (em contracts)
  `core/assinatura.ts`.

### painel
- `src/lib/validarConfig.ts` + `src/lib/validarConfig.spec.ts` (**novos**)
- `src/pages/agendamento/ConfigPage.tsx`

### agendar
Nenhum.

## Ordem de execução

contracts (build) → api (motor + testes) → painel (validação + tela) → typecheck/lint/test/build.

## Riscos / rollback

Os riscos R1/R2 estão na spec. **Rollback:** reverter o commit. Não há migration nem dado
alterado.
