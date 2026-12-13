# Plano — [0015] Cor branca vira tema monocromático e a prévia fica fiel à tela do cliente

## Design técnico

### `packages/ui/src/cor.ts`

```ts
/** Rampa monocromática do branco (C1) — constantes, nunca derivadas da entrada. */
const RAMPA_BRANCO = {
  c500: "#000000", c600: "#1F1F1F", c400: "#1F1F1F", c100: "#E5E5E5", c50: "#F5F5F5"
} as const;

/**
 * Branco neutro (C2): todo canal ≥ 0xF0 e diferença entre canais ≤ 0x0A.
 * Valida com `CorHex` antes (recomendação do guard): `parseInt` ignoraria lixo depois dos
 * dígitos, e `"#FFFFFF;x"` daria `true` se a função fosse chamada crua.
 */
export function ehBrancoNeutro(hex: string): boolean;
```

Em `derivarRampa`, **depois** da validação `CorHex` (a entrada já é segura e está em maiúsculas):

```ts
if (ehBrancoNeutro(base)) {
  return {
    ...RAMPA_BRANCO,
    textoSobre500: corTextoSobre(RAMPA_BRANCO.c500),
    textoSobre600: corTextoSobre(RAMPA_BRANCO.c600)
  };
}
```

O resto da função não muda (C3). `ehBrancoNeutro` é exportada para o teste e fica fora do
`index` público do pacote, a menos que o `index` reexporte tudo; conferir no `packages/ui/src/index.ts`.

### `apps/painel/src/pages/agendamento/PersonalizacaoPage.tsx`

O cabeçalho da prévia (`:442-453`) sai de cima da área com padrão e vai para **dentro** dela
(`:456`), como **cartão** (achado 2 da crítica). Fica acima do cartão de texto que já existe,
igual à tela real (`AgendarPage.tsx:194-195`: `<main>` com padrão → `<header className={CARTAO}>`):

```tsx
<div className="space-y-3 p-4" style={fundoPreset(presetSel)}>
  <div className="rounded-xl border border-gray-100 bg-white p-3 shadow-sm">
  <div className="flex items-center gap-3">
    {atual?.logoUrl && (
      <img src={atual.logoUrl} alt="" className="h-12 w-12 shrink-0 rounded-lg object-contain" />
    )}
    <div className="min-w-0">
      <p className="text-xs font-semibold uppercase tracking-wide text-primaria-600">{rotuloPreview("agendarAcao")}</p>
      <p className="text-lg font-bold text-primaria-600">Seu estabelecimento</p>
    </div>
  </div>
</div>
  {/* cartão de texto existente */}
</div>
```

Somem a faixa `bg-primaria-500`, o `text-sobre-primaria` e o `bg-white/90 p-0.5` do logo. O
rótulo de cima passa a ser o `agendarAcao`, como na tela real (`AgendarPage.tsx:205-207`).

## Mudanças no contrato (@aurea/contracts)
Nenhuma. `CorHex`, `COR_PRIMARIA_PADRAO` e `corTextoSobre` são consumidos como estão.

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Não se aplica: função pura de cor. A prévia usa `usePersonalizacao`, que já é do tenant logado | `usePersonalizacao.ts:13` |
| Entitlement | Não se aplica: nenhuma rota | — |
| Superfície pública endurecida | A validação `CorHex` continua antes de tudo. O ramo novo devolve só constantes `#RRGGBB` e a saída de `corTextoSobre`, que são duas constantes do contrato | `cor.ts:158-159`; teste `cor.spec.ts:35` estendido |

## Verificação de premissas
| Premissa | Status | Evidência |
|---|---|---|
| P1: painel e `agendar` aplicam o tema só via `varsDaRampa` → `derivarRampa` | ✅ | `TemaPainel.tsx:19`, `TemaTenant.tsx:64`, prévia `PersonalizacaoPage.tsx:171` |
| P2: branco não é o padrão (então o painel não pula a aplicação das vars) | ✅ | `COR_PRIMARIA_PADRAO = #6366F1`; os dois temas só pulam quando `cor === padrão` |
| P3: nenhum componente usa a cor crua do tenant como fundo na web (só a rampa) | ✅ | `grep corPrimaria` em `apps/*/src` e `packages/ui/src`: só leitura para a rampa e o formulário |
| P4: o cabeçalho real do `agendar` é cartão branco com logo sem fundo | ✅ | `AgendarPage.tsx:36` (`CARTAO`), `:197-212` |
| P5: as asserções atuais de `cor.spec.ts` com `#FFFFFF` continuam válidas com a rampa preta | ✅ a conferir no teste | contraste 500/texto = 21:1; 600 `#1F1F1F` sobre 100 `#E5E5E5` ≈ 13:1 |

## Arquivos por app (criar/alterar)
### ui
- `src/cor.ts`: `RAMPA_BRANCO`, `ehBrancoNeutro` e o ramo em `derivarRampa`, com o porquê (D2/D3).
- `src/cor.spec.ts`:
  - T1: `#FFFFFF`, `#FEFEFE`, `#F0F0F0` e `#FFFFF5` (diferença de 0x0A, no limite) dão a rampa
    monocromática exata (C1), com texto sobre o 500 **branco**.
  - T2: fronteira do C2. `#EFEFEF` (canal abaixo de 0xF0), `#FFFFF4` (diferença de 0x0B, logo
    depois do limite), `#FFF8E7` (creme) e `#F0FFF0` (verde-claro) **não** são branco neutro, e o
    `c500` deles continua sendo a própria cor. Entrada inválida (`"#FFFFFF;x"`, `"#FFF"`,
    `"white"`) dá `false` em `ehBrancoNeutro`.
  - T3 (C3): para as amostras já usadas na suíte (`#6366F1`, `#FFD700`, `#22C55E`, `#F97316`,
    `#00FF00`, `#111827`, `#000000`, `#FF0000`, `#EC4899`) mais as claras de fronteira (`#EFEFEF`,
    `#FFFFF4`, `#FFF8E7`), a rampa **inteira** (os 7 valores) é igual a um gabarito gerado com o
    `derivarRampa` de `staging` **antes** da mudança e colado como literal no teste (achado 3).
  - T4: `#FEFEFE` entra na lista de entradas do teste "todo valor é `#RRGGBB`".
  - T5: `ehBrancoNeutro` aceita minúsculas (`#ffffff`), já que `derivarRampa` normaliza antes.
### painel
- `src/pages/agendamento/PersonalizacaoPage.tsx`: o cabeçalho da prévia.

## Ordem de execução
ui (`cor.ts` + testes) → build de `@aurea/ui` → painel (prévia) → typecheck/lint/test/build de
ui, painel e agendar.

## Riscos / rollback
- Rollback por revert. Nada é persistido.
- Lojista que já escolheu branco verá o tema mudar de cinza para preto **sem ação dele**. É
  exatamente o pedido, mas vale saber.
