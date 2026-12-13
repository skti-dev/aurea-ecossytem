# invariantes-guard — [0003] Contraste da cor do tenant na web

- Alvo: `plan.md` + `tasks.md` (antes da implementação)
- Data: 2026-08-17

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** |
| 2. Entitlement | **GO** |
| 3. Superfície pública endurecida | **GO com ajustes** (um aceite a acrescentar) |

Nenhum cenário de violação plausível foi construído. Abaixo, as tentativas — o que
importa aqui é **o que não deu certo**.

## 1. Isolamento por tenant — **GO**

**Superfície de ataque desta spec:** nenhuma query, mutação, modelo, rota ou middleware
entra no diff. O único dado tocado é a cor, que a app **já tem em mãos**; a cor do texto é
derivada dela no cliente. Um plano que não abre caminho de dado não pode vazar dado por
caminho novo — mas testei dois caminhos indiretos.

**Cenário A — carregar a marca do tenant A na página do tenant B (SPA).**
Navegar `/{slugA}` → `/{slugB}` sem recarregar. As vars ficam no
`document.documentElement`, que sobrevive à navegação. **Não vaza:** enquanto B carrega,
`data` é `undefined` e o componente cai em `PERSONALIZACAO_PADRAO`
(`TemaTenant.tsx:34`), a cor volta ao padrão aurea, `custom` fica falso e as vars são
**removidas** (`TemaTenant.tsx:46`). E, mesmo se persistissem, seria a marca pública de um
tenant que aquele browser acabou de visitar — não dado privado.

**Observação a favor do plano:** hoje a lista de limpeza é **manual e duplicada** por app
(`TemaTenant.tsx:12-19`, `TemaPainel.tsx:7-12`) e a terceira cópia **já divergiu**
(`varsDaCor` seta 4 das 5 vars, `PersonalizacaoPage.tsx:143-148`). Uma var setada e
ausente da lista de limpeza **sobreviveria** à troca de tenant. O `VARS_RAMPA` +
`varsDaRampa` da D4 fecha esse buraco por construção — as chaves setadas e as chaves
limpas passam a ser **a mesma lista**. A spec **fortalece** esta invariante; a UI-3 já
exige `Object.keys(varsDaRampa(c)) === VARS_RAMPA` como aceite.

**Cenário B — a cor do texto virar campo de API e vazar algo.** Não se aplica: o plano
decidiu **derivar** no cliente em vez de trafegar (`plan.md`, "Contratos de API
envolvidos"). `PersonalizacaoPublica` não ganha campo. Exposição mínima intacta.

## 2. Entitlement — **GO**

**Cenário C — servir branding a um tenant sem assinatura ativa.** Impossível *por esta
spec*: ela não cria rota nem toca middleware. Verifiquei a rota de que ela depende — a
ordem exigida está lá, e nenhuma tarefa a altera:

```
apps/api/src/shared/http/routes.ts:24   /modules/agendamento/public/:tenantSlug
apps/api/src/modules/agendamento/publicRoutes.ts:41-45
  rateLimitPublicoLeitura → withTenant → ensureEntitlement("agendamento")
```

`GET /personalizacao` (`publicRoutes.ts:56`) herda os três do `Router.use`. Não há
`ensureEntitlement` sendo adicionado, removido ou reordenado em nenhuma tarefa — as
tarefas de `api` são **zero**.

## 3. Superfície pública endurecida — **GO com ajustes**

Esta é a única invariante com pele em jogo: a cor vinda da API é escrita **em CSS**
(`root.style.setProperty`, `TemaTenant.tsx:40-44`), e a spec mexe justamente no regex que
é a última barreira antes disso.

**Cenário D — injeção de CSS por `corPrimaria`.** Tentativa: gravar
`#fff; background:url(//evil)` ou `red}body{display:none` como cor do tenant. Barrado
**duas vezes**, independentemente:

1. **Na escrita** — `PersonalizacaoInput.parse(req.body)` (`routes.ts:250`) e
   `corPrimaria: CorHex` (`contracts/.../index.ts:563,574`).
2. **Na leitura, no cliente** — `derivarRampa` descarta o que não casa com o hex estrito e
   cai no padrão aurea (`ui/src/cor.ts:99`).

**A troca do #23 não afrouxa nada:** os dois regex são o **mesmo literal**,
`/^#[0-9a-fA-F]{6}$/` — `ui/src/cor.ts:20` e `contracts/.../index.ts:408`. Substituição
1:1, verificada caractere a caractere.

**Argumento de fechamento (o que realmente garante):** depois da mudança, **todo** valor
escrito em CSS por `varsDaRampa` é de uma destas três origens — (a) `c500`, que é a cor
**já validada** por `CorHex`; (b) `c50/c100/c400/c600`, saídas de `rgbParaHex`, que só
produz `#` + 6 hex por construção (`cor.ts:36-39`); (c) as duas cores de texto, que são
constantes do contrato (`COR_TEXTO_CLARO`/`COR_TEXTO_ESCURO`). Não existe caminho por onde
uma string arbitrária chegue ao `setProperty`.

**Cenário E — burlar a escrita e envenenar direto no banco.** Mesmo assim a barreira do
cliente segura (defesa em profundidade), e a CT-4 passa a **provar** isso em teste.

### Ajuste exigido

A CT-4 testa o helper de contracts, mas **nada** testa que o `derivarRampa` do `ui`
continua descartando lixo depois de trocar `HEX.test()` por `CorHex.safeParse()` — e é o
`derivarRampa` que fica no caminho do `setProperty`. Um refactor futuro que troque o
`safeParse` por um `parse` otimista, ou que remova o fallback, mata a barreira **sem
quebrar teste nenhum**.

**Ajuste:** acrescentar à **UI-2** o aceite — `derivarRampa("#fff; background:url(x)")`,
`derivarRampa("red")` e `derivarRampa("")` devolvem a rampa do padrão aurea, e **todos** os
valores de `varsDaRampa(<lixo>)` casam com `/^#[0-9a-fA-F]{6}$/`. Como `@aurea/ui` não tem
runner (premissa P7 ✅), o teste vive em `@aurea/contracts` importando de `@aurea/ui`
**ou**, se a aresta invertida incomodar (`contracts` testando `ui`), o `@aurea/ui` ganha
`vitest` só para este arquivo — decisão de implementação, o **aceite** é inegociável.

> Nota: a barreira anti-injeção do lado do cliente hoje **não tem teste nenhum**. Com este
> ajuste a spec sai com a superfície mais dura do que entrou.

## Veredito final

**GO com ajustes.** Nenhuma invariante é violável pelo plano; a invariante 1 sai
**fortalecida** (lista de limpeza única) e a 3 sai fortalecida **desde que** o aceite acima
entre na UI-2. Combinado com o `critique.md` (ajustes A1-A5), o planejamento está pronto
para o gate.
