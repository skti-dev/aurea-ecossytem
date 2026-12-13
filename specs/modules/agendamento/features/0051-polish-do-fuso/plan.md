# Plano — [0051] Pacote de polish do fuso (#101, #130, #131)

## Design técnico

### D1 — #101: janela com folga de um dia, datas na chave (agendar)

O servidor já resolve o "hoje" no fuso do tenant e recorta `de` para cima (`CalcularSlotsService.ts:175-176`) e `ate`
ao horizonte. Então o cliente não precisa saber o fuso do tenant — basta **nunca pedir `de` depois do hoje do tenant**.

Qualquer fuso civil fica entre UTC−12 e UTC+14, então o dia civil do tenant é sempre o dia UTC −1, o próprio ou +1.
`janela()` passa a ser:

```ts
/** Exportada para teste. `agora` injetável. */
export function janela(agora = new Date(), dias = 21): { de: string; ate: string } {
  const diaUTC = (n: number) => new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), agora.getUTCDate() + n, 12)).toISOString().slice(0, 10);
  return { de: diaUTC(-1), ate: diaUTC(dias + 1) };
}
```

- `de = UTC−1` ≤ hoje do tenant, sempre → o servidor recorta para o hoje certo (corrige o 21h–23h59).
- `ate = UTC+dias+1` ≥ hoje do tenant + `dias` → a vista continua com ao menos 21 dias.
- Largura pedida 23 dias; efetiva até 23 (com o hoje do tenant em UTC−1, ex.: Brasil depois das 21h) — longe do
  teto de 62 (`JANELA_MAX_DIAS`). A UI pode mostrar 1–2 dias a mais que hoje, se o horizonte deixar: inofensivo,
  `slotsParaCalendario` só desenha do 1º ao último dia com horário.
- Âncora ao meio-dia UTC: sem salto de horário de verão (mesmo padrão do `somarDiasCivil` do painel).
- Não depende do fuso do aparelho: a conta é toda em UTC.

`useSlots` **mantém a chave como está** e continua chamando `janela()` dentro da `queryFn` — cada busca (inclusive o
refetch em foco/montagem, default em `lib/retry.ts:71`) recalcula a janela. Pôr as datas na chave (ideia inicial)
foi descartado na crítica: a chave mudaria na virada do dia UTC (21h em Brasília), `isPending` voltaria a `true` sem
`placeholderData` e a grade piscaria "Carregando" com um clique ignorado em silêncio (`AgendarPage.tsx:259-260,779`).
Com o dia de folga do `de`, uma janela calculada antes da virada continua cobrindo o hoje do tenant.

### D2 — #130: UTC no seletor (painel)

`UTC_OPCAO` fixa, sem `Intl` (não está na lista do runtime): chave `"UTC"`, rótulo `"UTC — Tempo Universal Coordenado"`,
detalhe `"GMT"`, busca `"UTC GMT Tempo Universal Coordenado Etc/UTC"`. Entra em `opcoesIniciais` logo depois dos 14 do
Brasil (a lista enquanto a completa monta e a de navegador antigo) e, portanto, também na completa; `montarOpcoesFuso`
tira `"UTC"` do resto para não duplicar a chave. `rotuloFuso("UTC")` devolve o mesmo rótulo (diff de confirmação).

### D3 — #131: rótulos em PT-BR (painel)

- `NOMES_PT: Record<string, string>`, chaveado pelo **id completo** (não pela cidade — evita colisão e deixa explícito
  qual zona), só com as cidades que têm exônimo em português de uso corrente. Exemplos: `America/New_York` → Nova York,
  `Europe/Lisbon` → Lisboa, `Europe/London` → Londres, `America/Mexico_City` → Cidade do México,
  `Atlantic/Azores` → Açores, `Atlantic/Canary` → Canárias, `Atlantic/Cape_Verde` → Cabo Verde, `Africa/Cairo` → Cairo
  (igual, não entra), `Asia/Tokyo` → Tóquio, `Asia/Calcutta` → Calcutá, `America/Santarem` → Santarém,
  `America/Eirunepe` → Eirunepé. Os aliases que o Chrome lista (`Asia/Calcutta`, `Asia/Saigon`, `Asia/Rangoon`,
  `Asia/Katmandu`, `Europe/Kiev`, `America/Godthab`…) entram com o nome português da cidade — **e os ids novos
  também** (`Asia/Kolkata`, `Europe/Kyiv`, `Asia/Ho_Chi_Minh`, `Asia/Yangon`, `Asia/Kathmandu`, `America/Nuuk`), que o
  Chrome/Node não listam mas um fuso salvo pode ter (entram pelo `comSelecionado`). A validade de cada chave é
  conferida por `fusoValido`, não por `zonasDoRuntime().includes`.
- `SUBREGIOES_PT`: `Argentina` → Argentina, `Indiana` → Indiana, `Kentucky` → Kentucky, `North_Dakota` → Dakota do
  Norte. Um segmento do meio desconhecido aparece como veio, sem `_`.
- `partesDoId` passa a devolver `cidade` (PT se houver, senão o último segmento sem `_`), `cidadeOriginal`, `subregiao`
  (PT) e `subregiaoOriginal`. Rótulo: `"Cidade (Sub-região, Região)"` com 3 segmentos, `"Cidade (Região)"` com 2.
- Busca: cidade PT + cidade original + sub-região (PT e original) + região (PT e original) + offset + id. Assim
  "lisbon", "lisboa", "europe/lisbon" e "gmt" acham a mesma zona.
- A ordenação segue offset e depois rótulo (`localeCompare` pt-BR) — agora pelo rótulo em português.
- Custo: só lookup em objeto; nada muda na medição da 0028 (o caro é o `Intl.DateTimeFormat` do offset).

### D4 — #131 (de quebra): fuso canônico na gravação (contracts)

```ts
export function canonicalizarFuso(tz: string): string
```

1. Resolve com `new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone`; se lança, devolve `tz`
   (o `refine(fusoValido)` já recusou antes; isto é só defesa).
2. Resolvido `"UTC"` → `"UTC"` (cobre `Etc/UTC`, `etc/utc`, `GMT`, `Etc/GMT0`, `Zulu` — a mesma zona, offset zero).
3. Resolvido igual a `tz` sem diferenciar caixa → o resolvido (`america/sao_paulo` → `America/Sao_Paulo`).
4. Senão, a grafia do `Intl.supportedValuesOf("timeZone")` que casa sem caixa, se houver.
5. Senão, se `tz` está **bem grafado** (cada segmento começa por maiúscula ou dígito, como todo id IANA, ex.:
   `Asia/Kolkata`, `Etc/GMT+3`), `tz` como veio. **Alias válido não vira outro id:** no Node 26, `Asia/Kolkata` resolve
   para `Asia/Calcutta` (medido); trocar o que o lojista escolheu mudaria o rótulo que ele vê.
6. Senão (alias mal grafado: `asia/kolkata`, `us/eastern`, `brazil/east`), o resolvido. Minúsculas não ficam no banco;
   quem manda grafia errada pela api aceita o id canônico do runtime.

No campo: `timezone: z.string().min(1).max(MAX_FUSO).refine(fusoValido, …).transform(canonicalizarFuso).default(…)`.
O `transform` roda depois do `refine` (só sobre valor válido) e o `default` continua `America/Sao_Paulo` (já canônico).
O tipo de saída segue `string`. `AgendamentoConfig` (resposta) estende os mesmos campos e só é parseada em
`ObterConfigService.ts:19` (`AgendamentoConfig.parse({})`, o default de quem não tem linha) — já canônico, sem efeito.
Com zod 3.23 o `transform` não roda se o `refine` falhou, e o erro segue apontando `timezone`.

## Mudanças no contrato (@aurea/contracts)

- Novo: `canonicalizarFuso(tz)` exportado ao lado de `fusoValido` (`modules/agendamento/index.ts:281`).
- `AgendamentoConfigCampos.timezone` ganha o `.transform(canonicalizarFuso)`. Mesmas recusas, mesmo `path`.
- `ConsultarSlotsQuery`: inalterado.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Nenhuma query nova. O fuso continua gravado pelo `PUT /config` com o tenant do autenticado; o `transform` é puro. | `apps/api/src/modules/agendamento/routes.ts:347` (`AgendamentoConfigInput.parse(req.body)` dentro da rota privada) |
| Entitlement | Nenhum recurso novo; rotas e gates intactos. | `publicRoutes.ts:133` (`comEntitlement` no `/slots`); config sob o router privado com `ensureEntitlement` |
| Superfície pública endurecida | Só o cliente muda as datas pedidas, dentro do que o contrato e o servidor já aceitam: `de` recortado ao hoje, `ate` ao horizonte, largura ≤ 62. Nada novo exposto; rate-limit intacto. | `CalcularSlotsService.ts:169-192`; `publicRoutes.ts:89` (rate-limit + `withTenant`) |

## Verificação de premissas

| Premissa | Status | Evidência |
|---------|--------|-----------|
| O servidor recorta `de < hoje` (fuso do tenant) para `hoje` | ✅ | `CalcularSlotsService.ts:165,171` (`hojeNoFuso(agora, tz)`; `deEfetivo`) |
| A largura é medida depois do recorte e o teto é 62 | ✅ | `CalcularSlotsService.ts:181-192`, `:45` |
| O calendário do agendar usa as datas do servidor, não as pedidas | ✅ | `apps/agendar/src/lib/slotsParaCalendario.ts:9-13` (regra de fuso) |
| `Intl.supportedValuesOf` não lista `UTC` (Node 26 e Chrome) | ✅ | medido: 418 zonas, `includes("UTC") === false` |
| `resolvedOptions().timeZone` corrige caixa e troca alias | ✅ | medido no Node 26.10: `america/sao_paulo`→`America/Sao_Paulo`, `etc/utc`→`UTC`, `Asia/Kolkata`→`Asia/Calcutta` |
| Não há linha de dev com fuso não canônico | ✅ | `SELECT timezone, count(*) FROM agendamento_config` → só `America/Sao_Paulo` |
| O `transform` na resposta `AgendamentoConfig` não muda leitura | ✅ | único parse: `ObterConfigService.ts:19`, sobre `{}` → default já canônico (corrigido na crítica: a 1ª versão dizia "nenhum parse") |
| As 418 zonas do runtime passam inalteradas por `canonicalizarFuso` | ✅ | medido na crítica (Node 26.10): nenhuma muda, nenhuma vira `UTC` |

## Arquivos por app (criar/alterar)

### api
- Nenhum arquivo de produção. Teste HTTP opcional não é necessário: o contrato é o mesmo objeto do `parse` da rota;
  o teste do contrato cobre.

### painel
- `src/lib/fusos.ts` — `NOMES_PT`, `SUBREGIOES_PT`, `UTC_OPCAO`, `partesDoId`/`rotuloFuso`/`opcaoDoFuso`,
  `opcoesIniciais`, `montarOpcoesFuso`.
- `src/lib/fusos.spec.ts` — rótulos novos, UTC, busca, 3 segmentos, tabela válida.

### agendar
- `src/hooks/useAgendamento.ts` — `janela()` exportada com `agora` injetável; chave de `useSlots` inalterada.
- `src/hooks/janela.spec.ts` (novo) — fusos-limite (UTC+14 e UTC−12 nos cantos do dia) e o caso das 21h30 em Brasília.

### contracts
- `src/modules/agendamento/index.ts` — `canonicalizarFuso` + `transform`.
- `src/modules/agendamento/fuso.spec.ts` — canonicalização.

## Ordem de execução

contracts (função + transform + testes) → painel (fusos) → agendar (janela) → typecheck/lint/test dos três + api test.

## Riscos / rollback

- Exônimo errado ou faltando: cosmético; corrige-se na tabela.
- Um runtime cujo `supportedValuesOf` passe a listar `UTC`: o filtro de D2 tira do resto, sem duplicar.
- Rollback: reverter os commits; nenhum dado migra (só a grafia gravada a partir daqui, que continua válida).
