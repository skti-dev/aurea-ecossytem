# invariantes-guard — [0015] Cor branca monocromática e prévia fiel

- Alvo: `spec.md`, `plan.md`, `tasks.md` desta pasta (plano; ainda não há código).
- Data: 2026-09-24
- **Veredito geral: GO**

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** |
| 2. Entitlement | **GO** |
| 3. Superfície pública endurecida | **GO** (com uma recomendação que não bloqueia) |

## 3. Superfície pública: tentativas de injeção

**Caminho do dado:** API → `usePersonalizacao` (agendar, anônimo) → `TemaTenant.tsx:61-72` →
`varsDaRampa(cor)` → `derivarRampa` → `root.style.setProperty(nome, valor)`. O mesmo vale para
o `TemaPainel.tsx:19-20` e para o `style` do container da prévia (`PersonalizacaoPage.tsx:171`).

**A validação vem antes do ramo.** O plano põe o `if (ehBrancoNeutro(base))` **depois** de
`CorHex.safeParse` (`cor.ts:158-159`) e o aplica sobre `base`, que já é o valor validado (em
maiúsculas) ou `COR_PRIMARIA_PADRAO`. `CorHex` é `^#[0-9a-fA-F]{6}$` (`contracts/src/core/cor.ts:17-19`),
ancorado nas duas pontas.

**Entradas tentadas:**

| Entrada | O que acontece |
|---|---|
| `#FFFFFF;background:url(//x)` | Reprova no `CorHex` → `base = #6366F1` → rampa padrão. Nunca chega ao ramo. |
| `#FFFFFF\n` / ` #FFFFFF` / `#FFFFFFFF` / `#FFF` | Idem: `$` sem flag `m` e `{6}` exato barram. |
| `#FEFEFE` (válido) | Entra no ramo e devolve só constantes `RAMPA_BRANCO` + `corTextoSobre(...)`, que devolve uma de duas constantes do contrato (`COR_TEXTO_CLARO`/`COR_TEXTO_ESCURO`). Nada da entrada é ecoado. |
| `#ffffff` (minúsculas) | Normalizado por `toUpperCase()` antes; o ramo não depende da caixa (T5). |

O ramo novo é, na verdade, **mais restritivo** que o caminho atual: ele não ecoa nem a entrada
válida (o `c500` deixa de ser a cor do lojista). Não há como uma saída não `#RRGGBB` sair dele.
O teste `cor.spec.ts:35` ("todo valor é `#RRGGBB`, mesmo para entrada hostil") segue cobrindo e
ganha `#FEFEFE` (T4).

**`ehBrancoNeutro` isolada.** Se fosse chamada com entrada crua, `parseInt("FFFFFF;x", 16)` daria
`0xFFFFFF` e ela devolveria `true` para lixo. Isso **não é uma violação**: ela devolve só um
booleano e não escreve nada em CSS; e `packages/ui/src/index.ts:3-8` reexporta por **nome**
(`derivarRampa`, `varsDaRampa`, `VARS_RAMPA`, `RampaCor`), então ela não sai do pacote sem
alguém a acrescentar ali.

> **Recomendação (não bloqueia):** fazer `ehBrancoNeutro` começar por
> `if (!CorHex.safeParse(hex).success) return false;`, ou manter o comentário dizendo que ela
> pressupõe entrada já validada. Custa uma linha e impede um uso futuro fora de `derivarRampa`
> de confiar num `true` para entrada hostil. Um caso a mais no T5 (`ehBrancoNeutro("#FFFFFF;x") === false`)
> travaria isso.

**Nada novo sai pela superfície pública.** O `agendar` não muda uma linha e `PersonalizacaoPublica`
não ganha campo. O `TemaTenant` continua comparando `cor.toUpperCase()` com o padrão só para
decidir se seta ou limpa; o valor escrito sempre vem de `varsDaRampa`.

## 1. Isolamento por tenant

- `derivarRampa` é função pura, sem consulta nem estado compartilhado entre tenants.
- A prévia lê `atual.logoUrl` de `usePersonalizacao()` (`apps/painel/src/hooks/usePersonalizacao.ts:12-14`),
  rota privada do tenant autenticado, sem parâmetro de tenant. A mudança do cabeçalho só troca
  classes e o rótulo (`rotuloPreview("agendarAcao")`, texto local, `PersonalizacaoPage.tsx:38`).
  Não entra dado novo na tela.
- O cache do painel é isolado por sessão desde a 0014, então a prévia não herda personalização
  de outra conta.

Nenhum cenário de vazamento encontrado.

## 2. Entitlement

Nenhuma rota nova nem alterada (api fora dos apps afetados). A prévia continua dentro da página
de personalização, cujo `GET`/`PUT` já passa pelo portão do módulo `agendamento`; o `agendar`
continua atrás do `GET /personalizacao` com entitlement (`publicRoutes.ts:71`, citado em
`TemaTenant.tsx`). Nada a falsificar.
