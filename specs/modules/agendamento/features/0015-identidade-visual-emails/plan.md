# Plano — [0015] Identidade visual nos e-mails (cor do tenant + espaço para o logo)

## Design técnico

### 1. Onde a cor entra (um único ponto)

`RenderizarNotificacaoService.execute` já é o lugar onde **tudo** do tenant é lido, sempre com
o `tenantId` do job:

```
linha 58  reserva  → prisma.reserva.findFirst({ where: { id, tenantId } })
linha 62  guarda   → if (!reserva) return null
linha 64  tenant   → prisma.tenant.findUnique({ where: { id: tenantId } })
linha 70  config   → obterConfig.execute({ tenantId })
     ←──  NOVO: personalizacao → obterPersonalizacao.execute({ tenantId })
```

A leitura nova entra **depois** da guarda `if (!reserva) return null` (linha 62): um job
envenenado (`tenantId` de A com `reservaId` de B) morre ali, sem gastar uma query sequer na
personalização.

A leitura nova segue **exatamente** o padrão do `ObterConfigService` já injetado no construtor
(linha 54): serviço `@injectable` do próprio módulo, resolvido pelo tsyringe, recebendo
`{ tenantId }`. Não há query solta nova — reusa `ObterPersonalizacaoService`
(`services/personalizacao/ObterPersonalizacaoService.ts:16`), que faz
`findUnique({ where: { tenantId }, select: personalizacaoSelect })` e devolve
`mapPersonalizacao(row)`.

**Por que reusar em vez de ler o Prisma direto:** o mapper já resolve os PADRÕES quando a linha
não existe (`selects.ts:125`), já limita o `select` à forma pública (nunca `tenantId`,
`midiaPrefixo`, timestamps — `selects.ts:87-95`) e é o mesmo caminho que o painel e o `agendar`
usam. Duplicar a query abriria uma segunda fonte de verdade para o fallback.

### 2. Resolução da cor (fallback em dois estágios)

```
corPrimaria (banco, tipo String)
  └─ mapPersonalizacao: linha ausente ⇒ COR_PRIMARIA_PADRAO          (estágio 1 — 0008)
       └─ CorHex.safeParse no render: valor ilegível ⇒ COR_PRIMARIA_PADRAO  (estágio 2 — 0015)
            └─ corTextoSobre(cor) ⇒ #FFFFFF | #111111
```

O estágio 2 é **defesa em profundidade**: `CorHex` (contracts `index.ts:406`) valida na
**escrita** via `PersonalizacaoInput`, mas a coluna é `String` (`schema.prisma:210`) — seed,
migration ou `UPDATE` manual podem gravar qualquer coisa. Como o valor vai parar dentro de um
atributo `style`, ele passa pelo regex `^#[0-9a-fA-F]{6}$` **imediatamente antes** de ser
interpolado. Um valor como `red;background:url(javascript:...)` não casa o regex ⇒ vira
`#6366F1`. **Nenhum caminho** leva um valor não-validado ao HTML.

### 3. Contraste do texto sobre a cor

Helper puro em `@aurea/contracts`, junto de `CorHex`/`COR_PRIMARIA_PADRAO`
(o pacote já hospeda helpers puros do mesmo tipo: `artigoDefinido`, `possessivo`,
`resolverRotulos`):

```ts
export const COR_TEXTO_CLARO = "#FFFFFF";
export const COR_TEXTO_ESCURO = "#111111";

/** Luminância relativa (WCAG 2.x) de uma cor #RRGGBB. */
function luminanciaRelativa(cor: string): number { /* sRGB linearizado, 0.2126/0.7152/0.0722 */ }

/**
 * Escolhe a cor de TEXTO legível sobre `cor` — compara o contraste WCAG do branco e do
 * quase-preto e devolve o maior. Cor inválida cai no padrão Aurea.
 */
export function corTextoSobre(cor: string): string;
```

Comportamento esperado (vira teste): `#6366F1` (padrão Aurea) → `#FFFFFF` (mantém o visual de
hoje); `#FFD700` (amarelo) → `#111111`; `#000000` → `#FFFFFF`; `#FFFFFF` → `#111111`.

**Por que em `contracts`** (justificativa reescrita após o critique falsificar a primeira):

- **Não pode ir para `@aurea/ui`**, que seria o endereço "natural" de cor: `apps/api` não tem
  `@aurea/ui` como dependência, e o pacote é ESM-only com peerDeps de React
  (`packages/ui/package.json:15,20-23`). A api não consegue importar de lá.
- **`ui` também não tem runner de teste** (`package.json:14-18`, sem script `test`), enquanto
  contracts tem (`package.json:21`, `vitest run`) e já roda `concordancia.spec.ts`.
- **Contracts é o único pacote que api, painel e agendar já consomem**, e já hospeda helpers
  puros do mesmo formato (`artigoDefinido:429`, `possessivo:440`, `resolverRotulos:501`) — o
  helper opera sobre `CorHex`, primitivo que **nasce** ali (`index.ts:406`).
- ⚠️ **O que NÃO vale como argumento:** "painel/agendar são consumidores naturais". O consumidor
  natural seria o `Button` de `@aurea/ui`, e `ui` **não depende de contracts**
  (`packages/ui/package.json:24-27` = só `clsx` + `tailwind-merge`) — importar o helper de lá
  exigiria uma aresta nova. Nesta spec o helper tem **um** consumidor: o render do e-mail.

Direção de dependência respeitada: contracts define → api consome.

Assinatura tipada (não `string` solto): entrada `CorHex`, retorno na união literal dos dois
tokens — coerente com o resto do arquivo, que é tipado por zod.

### 4. Template do e-mail

`renderizarHtml` passa a receber `{ estabelecimento, cor, corTexto, ... }` e ganha a **faixa de
identidade** no topo — o slot reservado do logo:

```html
<!-- Faixa de identidade (0015). ESPAÇO RESERVADO DO LOGO: hoje o nome em texto; quando o
     logo entrar, o <img> ocupa esta MESMA célula, sem rediagramar o e-mail. -->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
       style="max-width:520px;border-collapse:collapse">
  <tr>
    <td bgcolor="#RRGGBB" height="64"
        style="background:#RRGGBB;height:64px;padding:0 20px;color:#TEXTO;
               font:600 18px system-ui,Arial,sans-serif">NOME ESCAPADO</td>
  </tr>
</table>
```

`<table role="presentation">` + `bgcolor` porque o Outlook desktop (motor do Word) é instável
com `background` em `<div>` — e a faixa é justamente o elemento que **precisa** ter cor. O
corpo (`<div>` com os itens) e o botão continuam como estão hoje; o botão só troca o
`background:#6366F1;color:#fff` fixo por `background:${cor};color:${corTexto}`.

Os demais literais de cor do template — `color:#555` da data do item (linha 132) e `color:#111`
do corpo (linha 141) — **permanecem**: são neutros de legibilidade, não identidade de marca.
Não há rodapé hoje e nenhum é criado (recorte confirmado no critique).

### 4.1 Endurecimento do `escapar()` (achado do invariantes-guard)

`escapar` (`RenderizarNotificacaoService.ts:151-157`) cobre `& < > "` mas **não `'`**. Hoje isso
não é explorável — todos os atributos do template usam aspas duplas. Mas esta spec **introduz um
bloco novo com vários atributos**, e é justamente aí que um atributo com aspas simples entra por
descuido numa edição futura, transformando o nome do estabelecimento em vetor de injeção.
Ajuste de uma linha: acrescentar `.replace(/'/g, "&#39;")`. Custo zero, fecha a categoria.

`assunto` e `texto` do `ConteudoNotificacao` **não mudam** — a interface do canal
(`CanalNotificacao.ts:7-11`) segue idêntica, e o `LogCanal` (que só imprime assunto+texto)
é indiferente.

### 5. O que NÃO muda

Ordem de eventos, agendamento dos N lembretes (0014), `jobId`, entitlement, throttle,
destino, link self-service, ausência do link no cancelamento. `ProcessarNotificacaoService`
não é tocado.

## Mudanças no contrato (@aurea/contracts)

`packages/contracts/src/modules/agendamento/index.ts`, seção "Personalização (0008)", logo
após `COR_PRIMARIA_PADRAO` (linha 412):

| Símbolo | Tipo | Papel |
|---------|------|-------|
| `COR_TEXTO_CLARO` | `"#FFFFFF"` | texto sobre fundo escuro |
| `COR_TEXTO_ESCURO` | `"#111111"` | texto sobre fundo claro |
| `corTextoSobre(cor: string): string` | função pura | escolhe entre os dois por contraste WCAG |

Sem mudança de schema zod, sem mudança de payload de rota, sem migration. **Aditivo** — nenhum
consumidor existente quebra.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | A única leitura nova é a personalização, feita pelo `tenantId` **do job** — o mesmo já usado para reserva/tenant/config no render. O modelo tem `tenantId` como **chave primária**, então `findUnique({ where: { tenantId } })` não tem como cruzar tenant. O `select` nunca traz `tenantId`/`midiaPrefixo`/timestamps. O e-mail só ganha texto do **próprio** estabelecimento (nome), que já aparecia no assunto. | `RenderizarNotificacaoService.ts:58,64,70` (padrão existente); `ObterPersonalizacaoService.ts:16-21`; `schema.prisma:209` (`tenantId String @id`); `selects.ts:87-95` (select mínimo); `RenderizarNotificacaoService.ts:85` (nome já exposto hoje). Teste: `expect(obterPersonalizacao.execute).toHaveBeenCalledWith({ tenantId: "t1" })`. |
| Entitlement | Inalterado. O render só roda dentro do worker, **depois** de `assertAtiva(tenantId, "agendamento")`; 402 descarta o job antes de qualquer render. Não há rota nova que alcance este código — confirmado por grep exaustivo (único caller: `ProcessarNotificacaoService.ts:36`). | `ProcessarNotificacaoService.ts:41-51` (entitlement no passo 1, render no passo 2); `container.ts:42-45`; `worker.ts:20`. |
| Superfície pública endurecida | **Nenhuma rota nova** (pública ou privada). O que se aplica é **exposição mínima** no conteúdo enviado ao consumidor-final: entram apenas cor (apresentacional) e o nome do próprio estabelecimento; ficam de fora `tenantId`, `logoKey`, `midiaPrefixo` e ids internos — garantido pelo `personalizacaoSelect` + `mapPersonalizacao`. Anti-abuso de volume intacto (throttle por destino e por tenant). Anti-injeção: `CorHex` no render impede CSS arbitrário; `escapar()` cobre todo texto. | `selects.ts:82-95` (comentário de exposição mínima do 0008); `ProcessarNotificacaoService.ts:54-69` (throttle); `RenderizarNotificacaoService.ts:151-157` (`escapar`); contracts `index.ts:405-408` (`CorHex`). |

## Verificação de premissas

| # | Premissa | Verificação | Status |
|---|----------|-------------|--------|
| 1 | Não existe motor de e-mail em `core` (⇒ eixo é module) | `ls apps/api/src/core` = `auth/`, `onboarding/`, `subscriptions/`. `grep -ri nodemailer\|sendMail src` só acerta `modules/agendamento/services/notificacoes/*` e `container.ts`. | ✅ |
| 2 | A cor do tenant existe e é lida tenant-scoped | `PersonalizacaoAgendamento.corPrimaria` — `schema.prisma:210`; `ObterPersonalizacaoService.ts:16` (`findUnique where tenantId`). | ✅ |
| 3 | O fallback já é resolvido pelo mapper (e-mail nunca fica sem cor) | `mapPersonalizacao`: `row?.corPrimaria ?? COR_PRIMARIA_PADRAO` — `selects.ts:125`; `row` null ⇒ padrões (`ObterPersonalizacaoService.ts:21` chama com o resultado de `findUnique`, que é `null` quando o tenant nunca personalizou). | ✅ |
| 4 | `COR_PRIMARIA_PADRAO` = `#6366F1` = a cor hardcoded de hoje = default do banco | contracts `index.ts:412` vs. `RenderizarNotificacaoService.ts:138` vs. `schema.prisma:210` — os três batem byte-a-byte (maiúsculas inclusas) ⇒ tenant sem personalização mantém a **mesma cor**. **Correção do critique:** o e-mail **não** fica "idêntico" — a faixa é incondicional e muda o layout de **todos** os tenants (ver Riscos). | ✅ (com a ressalva) |
| 4b | A cor no banco pode chegar em minúsculas | `CorHex` aceita `a-f` (`index.ts:406`) e o painel só normaliza para maiúsculo na UI (`PersonalizacaoPage.tsx:259,269`) — um `PUT` por fora grava `#6366f1`. ⇒ asserções de teste comparam **case-insensitive**, como já faz `TemaTenant.tsx:37`. | ⚠️ (tratado na T9) |
| 5 | `CorHex` é regex estrito (anti-injeção de CSS) | contracts `index.ts:406-408`: `^#[0-9a-fA-F]{6}$`. | ✅ |
| 6 | O render tem `tenantId` disponível no ponto da leitura | `Entrada { tenantId, reservaId, tipo }` — `RenderizarNotificacaoService.ts:10-14`; job carrega `tenantId` (`ProcessarNotificacaoService.execute(job)`). | ✅ |
| 7 | `ObterPersonalizacaoService` é resolvível pelo tsyringe no worker | É `@injectable` e depende só do token `"PrismaClient"`, já registrado; o worker resolve pelo container (`worker.ts:20` → `container.resolve`). Mesmo mecanismo do `ObterConfigService`, que já é injetado no render sem registro explícito. | ✅ |
| 8 | O nome do estabelecimento já é exposto ao consumidor-final (a faixa não vaza nada novo) | `assunto = "${TITULO[tipo]} — ${estabelecimento}"` e `abertura(...)` — `RenderizarNotificacaoService.ts:31-42,85`. | ✅ |
| 9 | `logoUrl` existe mas depende de env opcional (⇒ justifica adiar o `<img>`) | `Personalizacao.logoUrl` (contracts `index.ts:529`); `urlPublicaImagem` devolve `null` sem `R2_PUBLIC_URL` (`selects.ts:109-112`); `R2_PUBLIC_URL` é `.optional()` (`env.ts:43`). | ⚠️ (motiva o recorte, não bloqueia) |
| 10 | Trocar o construtor do render quebra testes existentes | 3 construções manuais de `RenderizarNotificacaoService` em `notificacoes.spec.ts:267,286,294`. | ⚠️ (tarefa mecânica prevista) |

Nenhuma premissa ❌ — nada bloqueia.

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts` — **alterar**: `COR_TEXTO_CLARO`,
  `COR_TEXTO_ESCURO`, `luminanciaRelativa` (privada) e `corTextoSobre`, após a linha 412.
- `packages/contracts/src/modules/agendamento/contraste.spec.ts` — **criar**: testes do helper
  (segue o padrão de `concordancia.spec.ts`).

### api
- `apps/api/src/modules/agendamento/services/notificacoes/RenderizarNotificacaoService.ts` —
  **alterar**: injetar `ObterPersonalizacaoService`; resolver `cor`/`corTexto`; `renderizarHtml`
  com faixa de identidade + botão tingido.
- `apps/api/src/modules/agendamento/notificacoes.spec.ts` — **alterar**: atualizar as 3
  construções manuais + novo bloco de testes de identidade visual.

### painel
Nenhum arquivo.

### agendar
Nenhum arquivo.

## Ordem de execução

1. **contracts** — `corTextoSobre` + testes; `pnpm --filter @aurea/contracts build` (a api
   consome o pacote **buildado**).
2. **api** — injetar a personalização no render, reescrever `renderizarHtml`, atualizar e
   ampliar `notificacoes.spec.ts`.
3. **painel/agendar** — nada.
4. Typecheck/lint/test + entrega ao Augusto para o teste funcional (disparar um e-mail com
   `EMAIL_TRANSPORTE=ethereal` e conferir o preview).

## Riscos / rollback

- **Rollback:** reverter os commits. Não há migration, dado migrado nem mudança de contrato de
  rota; a mudança em contracts é puramente aditiva.
- **Regressão de COR em tenant sem personalização: impossível por construção** — o fallback é o
  mesmo `#6366F1` de hoje (premissa 4). Coberto por teste. **Mas o LAYOUT muda para 100% dos
  tenants** (achado do critique): a faixa é incondicional, o e-mail deixa de abrir em
  `<p>Olá, …</p>` e o *preview text* da caixa de entrada muda junto. É deliberado — a faixa é o
  slot do logo — e por isso o teste funcional do DoD confere **também** um tenant sem
  personalização, não só um com cor chamativa.
- **Erro de DB ao ler a personalização** propaga e o BullMQ re-tenta o job — mesmo
  comportamento das leituras de reserva/config que já existem no render. Não se adota
  fail-open silencioso aqui porque uma falha de DB nesse ponto provavelmente já teria
  derrubado a leitura da reserva, três linhas antes.
- **Outlook desktop:** faixa em `<table bgcolor>` mitiga o principal; o botão mantém a
  limitação que já existe hoje (fora de escopo, registrado na spec).
