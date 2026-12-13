# Plano — [0028] Todos os fusos no seletor da configuração

## Design técnico

**D1 — a fonte é o navegador, e a barreira é o contrato.** A lista vem de
`Intl.supportedValuesOf("timeZone")` (0,1 ms, sem rede). Servir a lista pela api garantiria que só
aparecem fusos que o servidor conhece, mas custaria rota, cache e o peso de uma lista a mais no
carregamento, para cobrir um caso raro (navegador com ICU mais nova que o Node 22). Esse caso é
fechado no contrato (C7), com mensagem legível no painel (C8).

**D2 — `fusoValido` no contrato, sem dependência nova:**

```ts
/** Fuso IANA que o runtime reconhece. É a mesma pergunta que o Luxon faz (`IANAZone.isValidZone`). */
export function fusoValido(tz: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}
timezone: z.string().min(1).max(64).refine(fusoValido, "Fuso horário desconhecido.").default(…)
```

`AgendamentoConfig = AgendamentoConfigInput` (`index.ts:308`), mas nenhum consumidor faz `parse`
da **saída**: o painel faz cast (`ConfigPage.tsx`, comentário "obterConfig é cast"), e a api só
faz `parse` da entrada (`routes.ts:302`). O refine não roda sobre o que já está gravado.

**D3 — `lib/fusos.ts` passa a ser um módulo de dado com cache:**

- `FUSOS` (os 14 curados) perde o `offset` fixo: o offset é calculado para todos, pela mesma
  função, o que também sobrevive a uma eventual volta do horário de verão.
- `offsetDe(tz, quando)`: `formatToParts` com `timeZoneName: "shortOffset"` ("GMT-3"); `""` se
  lançar.
- `minutosDoOffset("GMT+5:30")` → 330 (para ordenar).
- `REGIOES_PT`: os 10 prefixos do runtime (Africa, America, Antarctica, Arctic, Asia, Atlantic,
  Australia, Europe, Indian, Pacific) → PT-BR. Prefixo desconhecido → o próprio prefixo.
- `rotuloFuso(tz)`: curado → `Cidade — região` (como hoje); com `/` → `Cidade (Região PT-BR)`;
  sem `/` → o próprio id.
- `opcaoDoFuso(tz, quando)` → `{ chave, rotulo, busca, detalhe }`.
- `opcoesIniciais(selecionado, quando)`: os 14 + o salvo, se for outro (≈ 15 formatters, barato).
- `montarOpcoesFuso({ zonas, quando, agendar, fatia = 40 })` → `Promise<OpcaoCombobox[]>`:
  curados primeiro, o resto (sem repetir) ordenado por `minutosDoOffset` e depois `rotulo`
  (`localeCompare("pt-BR")`), processado em fatias com `agendar` entre elas.
- `opcoesFusoDaSessao()`: a promessa acima guardada em módulo (uma vez por sessão), com
  `agendar` = `requestIdleCallback(cb, { timeout: 500 })` ou `setTimeout(cb, 0)`, e um `catch` que
  devolve `opcoesIniciais` — a promessa guardada nunca rejeita. Os testes exercitam
  `montarOpcoesFuso` com `zonas`/`agendar`/`quando` injetados, não o cache.
- `zonasDoRuntime()`: `Intl.supportedValuesOf?.("timeZone") ?? []`.

**D4 — `hooks/useOpcoesFuso(selecionado)` → `{ opcoes, completa }`:** começa sem a lista completa,
dispara `opcoesFusoDaSessao()` no mount e guarda o resultado quando ele resolve. `opcoes` é
`useMemo` sobre `[lista, selecionado]` — o `ConfigPage` re-renderiza a cada `watch`, e o `Combobox`
zera o índice ativo a cada troca de identidade de `opcoes` (`combobox.tsx:96-98`). A composição
(`comSelecionado(lista, selecionado, quando)`, pura, em `lib/fusos.ts`) põe o salvo no topo **só
se a chave não existir** (senão `key={o.chave}` duplicaria, `combobox.tsx:282`). O `ConfigPage`
passa `opcoes` ao `Combobox` no lugar de `OPCOES_FUSO` e, enquanto `!completa`,
`textoSemResultado="Carregando mais fusos…"`.

**D5 — mensagem do C8:** `lib/validarConfig.ts` ganha `mensagemErroConfig(e)`: se o `code` é
`VALIDATION_ERROR` e alguma `issue.path[0] === "timezone"`, devolve o texto do C8; senão,
`mensagemErro(e)`. O `onError` do `confirmar` passa a usá-la.

**D6 — sem virtualização.** Ver a medição na spec.

## Mudanças no contrato (@aurea/contracts)
`packages/contracts/src/modules/agendamento/index.ts`: `fusoValido` exportado + `timezone` com
`max(64)` e `refine`.

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência |
|-----------|-------------------------------|-----------|
| Isolamento por tenant | Rota de config inalterada (privada, tenant da sessão) | `routes.ts:302` |
| Entitlement | Inalterado | rotas de config sob `ensureEntitlement("agendamento")` |
| Superfície | O fuso salvo alimenta o motor da rota **pública**; agora é validado ao salvar | `CalcularSlotsService.ts:127` deixa de ser a primeira barreira |

## Verificação de premissas
| # | Premissa | Status | Evidência |
|---|---|---|---|
| P1 | O navegador expõe `Intl.supportedValuesOf` (Chrome 99+, Firefox 93+, Safari 15.4+) | ✅ c/ fallback | C5: sem ele, 14 + salvo |
| P2 | `timeZoneName: "shortOffset"` existe (Chrome 95+, Firefox 91+, Safari 15.4+) | ✅ c/ fallback | `offsetDe` devolve `""` se lançar; a opção fica sem detalhe |
| P3 | O motor valida fuso com `IANAZone.isValidZone`, que é `Intl` por baixo | ✅ | `CalcularSlotsService.ts:127`; Luxon usa `Intl.DateTimeFormat` com `timeZone` |
| P4 | Ninguém faz `parse` da saída `AgendamentoConfig` | ✅ | grep: só `AgendamentoConfigInput.parse` em `routes.ts:302` e specs |
| P5 | O `Combobox` aceita troca de `opcoes` com a lista aberta sem quebrar o índice | ✅ | `combobox.tsx` (efeito com deps `[busca, opcoes]`) |
| P6 | O erro de validação da api traz `issues` com `path` | ✅ | `errorHandler.ts:16-22` |
| P7 | Node 22 do servidor tem as 418 zonas | ✅ | `node -e` → 418 |

## Arquivos por app (criar/alterar)
### contracts
- `src/modules/agendamento/index.ts` — `fusoValido`, `timezone`.
### api
- `src/modules/agendamento/config.http.spec.ts` — `PUT /config` com fuso desconhecido e com mais
  de 64 caracteres → 400 `VALIDATION_ERROR` com issue em `timezone`, nada gravado; `Europe/Lisbon`
  → aceito (padrão dos tetos da 0019, linhas 56–116).
### painel
- `src/lib/fusos.ts` — D3. `OPCOES_FUSO` sai.
- `src/lib/fusos.spec.ts` (novo).
- `src/hooks/useOpcoesFuso.ts` (novo).
- `src/lib/validarConfig.ts` (+ spec) — `mensagemErroConfig`.
- `src/pages/agendamento/ConfigPage.tsx` — usa o hook e a mensagem.

## Testes
- **contracts:** `fusoValido` (Sao_Paulo, Lisboa, apelido `America/Buenos_Aires` ✅; `Marte/Olympus`,
  `""` ❌); `AgendamentoConfigInput` recusa fuso desconhecido e > 64; default segue válido.
- **api (`config.http.spec.ts`):** `PUT /config` com fuso desconhecido → 400 `VALIDATION_ERROR`, nada
  gravado.
- **painel (`fusos.spec.ts`, Node — `quando` FIXO em todo assert de offset, por causa do horário
  de verão):** toda zona de `supportedValuesOf` tem região mapeada (nenhum prefixo em inglês no
  rótulo); `comSelecionado` não duplica e põe o ausente no topo; rótulo curado igual ao de hoje; `Europe/Lisbon` →
  `Lisbon (Europa)` + `GMT`/`GMT+1`; `America/Argentina/Buenos_Aires` → `Buenos Aires (América)`;
  `minutosDoOffset` (`GMT`, `GMT-3`, `GMT+5:30`, `GMT-9:30`); `montarOpcoesFuso` com `agendar`
  espião: curados primeiro, sem repetição, ordenado por offset, `agendar` chamado
  ⌈resto/40⌉ vezes; zona sem `/` → id; busca contém região PT-BR, inglês e id; fallback sem
  `supportedValuesOf`.
- **painel (`validarConfig.spec.ts`):** `mensagemErroConfig` com issue de `timezone` → texto do
  C8; outro erro → mensagem do servidor.

## Ordem de execução
contracts (+ build) → api (testes) → painel (lib → hook → página) → typecheck/lint/test.

## Riscos / rollback
Ver a spec. Rollback: reverter os commits; nenhuma migration. Reverter só o contrato volta a
permitir fuso inválido.
