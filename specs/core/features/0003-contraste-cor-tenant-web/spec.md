# [0003] Contraste da cor do tenant na web (e cor como fonte única)

- Status: concluída
- Tipo: correção
- Eixo: core
- Apps afetados: [ ] api  [x] painel  [x] agendar  [x] contracts  [x] ui

> Fecha os itens **#22** e **#23** do grupo H de `specs/system/roadmap.md`. Os dois
> nasceram do critique da 0015 (`specs/modules/agendamento/features/0015-identidade-visual-emails/critique.md:95-105`)
> e se resolvem no mesmo lugar: o #22 precisa de `corTextoSobre()`, que mora em
> `@aurea/contracts`, e é exatamente a aresta `ui → contracts` que o #23 pede.

## Problema / motivação

A cor principal é escolhida pelo lojista e pode ser **qualquer** hex. Onde a web desenha
texto **por cima** dessa cor, a cor do texto é **fixa** — `text-white`
(`packages/ui/src/button.tsx:16`). E `derivarRampa` faz `c500 = base`
(`packages/ui/src/cor.ts:99`), ou seja o fundo do botão **é** a cor exata do tenant.

Com `#FFD700` (amarelo), **hoje**, em produção:

| Onde | Fundo | Texto | Contraste | AA (4.5:1) |
|---|---|---|---|---|
| Botão primário (repouso) | `#FFD700` | `#FFFFFF` | **1.40:1** | ❌ |
| Botão primário (hover, `c600`) | `#D1B000` | `#FFFFFF` | **2.12:1** | ❌ |
| Mesmo fundo, texto correto | `#FFD700` | `#111111` | 13.46:1 | ✅ |

A 0015 já resolveu isso **no e-mail**, com `corTextoSobre()`
(`packages/contracts/src/modules/agendamento/index.ts:455`) — o e-mail transacional sai
**mais correto que a própria tela**. Falta a web.

Há ainda o **espelho** do mesmo bug, que o #22 não nomeia mas mora no mesmo arquivo: a
cor do tenant também é usada como **texto sobre fundo branco** (`text-primaria-600` nas
variantes `outline`/`ghost`, `button.tsx:17-18`). O clamp de `c600` é feito em
**luminosidade HSL** (`L ≤ 0.42`, `cor.ts:101`), que não é luminância percebida:

| Cor do tenant | `c600` hoje | sobre branco | sobre `bg-primaria-100` | AA |
|---|---|---|---|---|
| `#6366F1` (padrão aurea) | `#1215C5` | 10.83:1 | 7.44:1 | ✅ |
| `#22C55E` (verde comum) | `#1B9E4B` | 3.48:1 | 3.00:1 | ❌ |
| `#FFD700` | `#D1B000` | 2.12:1 | 1.93:1 | ❌ |

E o #23: `packages/ui/src/cor.ts:20,23` guarda **cópias literais** do regex de `CorHex` e
do `#6366F1` que já existem em `@aurea/contracts`. Duas fontes para a mesma verdade —
e uma delas (`HEX`) é a **última barreira** antes de escrever no `style.setProperty` do
`document.documentElement`.

## Resultado esperado (critérios de aceite)

1. **Texto sobre a cor do tenant** — em `agendar` e no `painel`, com a cor `#FFD700`,
   nenhum texto desenhado sobre `bg-primaria-500` ou `bg-primaria-600` sai branco: sai
   `#111111`, com contraste ≥ 4.5:1. Com `#6366F1` (padrão), **nada muda** — pixel a
   pixel igual ao de hoje.
2. **Cobertura** — vale para os **7** pontos de texto vivos hoje (`button.tsx:16`,
   `seletor-dia.tsx:133,141,150`, `PreviaCalendario.tsx:136`,
   `PersonalizacaoPage.tsx:322,408,432`), incluindo a **prévia** dentro da
   `PersonalizacaoPage` (que tem rampa própria, escopada no container).
   `seletor-dia.tsx:160` e `AppLayout.tsx:99` usam `bg-primaria-500` **sem texto por
   cima** (ponto marcador e sublinhado) — fora da conta.
3. **Cor do tenant como texto** *(extensão do #22 — ver "Escopo")* — `text-primaria-600`
   atinge ≥ 4.5:1 sobre **todos** os fundos em que é usado: branco e os tints da própria
   rampa (`bg-primaria-50` em `grade-horarios.tsx:56`, `bg-primaria-100` em
   `GuiaAgendamento.tsx:94`). `#6366F1` e cores escuras ficam **inalteradas**; só cores
   claras escurecem. Nada é editado nesses arquivos — a correção mora na rampa.
4. **Fonte única de cor** — `packages/ui/src/cor.ts` não tem mais regex de hex nem
   `#6366F1` literais; importa de `@aurea/contracts`. `grep -n "#6366F1\|0-9a-fA-F" packages/ui/src/cor.ts`
   não retorna nada.
5. **Aplicação da rampa em um lugar só** — os três call-sites que hoje montam as CSS vars
   (`TemaTenant.tsx:39-45`, `TemaPainel.tsx:27-33`, `varsDaCor` em
   `PersonalizacaoPage.tsx:141-149`) passam a chamar **um** helper de `@aurea/ui`.
6. **Build e testes** — `pnpm build` verde com a aresta nova; `dist/index.js` de
   `@aurea/ui` mantém `@aurea/contracts` como import **externo** (não embutido); testes
   novos de contraste verdes em `@aurea/contracts`.

## Escopo

- **Dentro:**
  - #22 — cor do texto sobre a cor do tenant, via CSS var + token Tailwind, nos 7 pontos de texto.
  - #23 — aresta `ui → contracts`; `CorHex` e `COR_PRIMARIA_PADRAO` como fonte única.
  - Helper único de aplicação da rampa em `@aurea/ui` (elimina a 3ª cópia, **já divergida**:
    `varsDaCor` esqueceu `--cor-primaria-100`, `PersonalizacaoPage.tsx:143-148`).
  - Clamp de `c600` por **luminância WCAG** em vez de luminosidade HSL (critério 3).
- **Fora:**
  - **Critério 3 é destacável.** É a metade do bug que o #22 não nomeia; se o gate cortar,
    a spec entrega 1/2/4/5/6 e o critério 3 volta pro roadmap como item próprio. Os demais
    critérios **não** dependem dele.
  - Repensar a rampa inteira (`c50/c100/c400`) ou trocar HSL por OKLCH — outra spec.
  - Dark mode, i18n (#21), combobox (#19).
  - O e-mail — já resolvido na 0015; esta spec **consome** o mesmo helper, não o altera.
  - Auditoria AA de cores **não** derivadas do tenant (cinzas, `bg-green-600` dos toasts).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** nenhuma rota, query ou modelo novo. A cor já chega por
  caminhos existentes e já isolados: pública por `:tenantSlug`
  (`usePersonalizacao(tenantSlug)`, `TemaTenant.tsx:33`) e privada pela sessão
  (`usePersonalizacao()`, `TemaPainel.tsx:22`). A cor do texto é **derivada** da cor já
  em mãos, no cliente — não cria dado nem trafega nada novo.
- **Entitlement:** nenhum recurso novo. Os endpoints de personalização que servem a cor
  já passam por `ensureEntitlement("agendamento")`; esta spec não os toca.
- **Superfície:** ambas, só no **render**. O ponto sensível é que a cor vinda da API é
  escrita em CSS via `style.setProperty` — a validação estrita de hex é a barreira
  anti-injeção. Consolidar `HEX` → `CorHex` **não pode afrouxá-la**: os dois regex são
  hoje o mesmo literal (`/^#[0-9a-fA-F]{6}$/`), a troca é 1:1, e a spec exige teste que
  prove que entrada inválida cai no padrão aurea em vez de vazar para o CSS.

## Impacto por app

- **api:** nenhum. Nenhum arquivo de `apps/api` é tocado.
- **painel:** `TemaPainel.tsx` (usa o helper novo), `PersonalizacaoPage.tsx` (helper +
  3 pontos de texto), `PreviaCalendario.tsx` (1 ponto).
- **agendar:** `TemaTenant.tsx` (usa o helper novo). Os componentes de texto sobre a cor
  vêm de `@aurea/ui` — consertados na origem.
- **contracts (@aurea/contracts):** nenhuma mudança de schema. `corTextoSobre`,
  `CorHex` e `COR_PRIMARIA_PADRAO` passam a ter um segundo consumidor (`@aurea/ui`);
  avaliar movê-los de `modules/agendamento/` para `core/` — deixaram de ser de
  agendamento e viraram primitivo de plataforma. `index.ts` reexporta tudo (`export *`),
  então mover não quebra nenhum import.
- **ui (@aurea/ui):** `package.json` (dependência nova), `cor.ts` (fonte única + cor de
  texto na rampa + helper de vars), `button.tsx`, `seletor-dia.tsx`, `index.ts`.
- **config (@aurea/config):** `tailwind/preset.js` — tokens de cor de texto novos.

## Contratos de API envolvidos

Nenhum. Nenhuma rota, payload ou schema muda. `PersonalizacaoPublica` e
`AgendamentoPersonalizacao` seguem idênticos — a cor do texto é **derivada** no cliente
a partir da cor que já vem, e não um campo novo. (Derivar em vez de trafegar mantém a
exposição mínima da superfície pública e evita um campo que poderia divergir da cor.)

## Notificações (WhatsApp / e-mail)

Nada a fazer. O e-mail já escolhe a cor do texto por contraste desde a 0015
(`RenderizarNotificacaoService.ts:118`). Esta spec **alinha a web ao e-mail** usando o
mesmo helper — o resultado é que as duas superfícies passam a concordar por construção,
que era a divergência apontada no critique da 0015.

## Riscos / questões em aberto

1. **`text-white/80` e `text-white/90`** (`seletor-dia.tsx:141,150`): o modificador de
   opacidade do Tailwind **não funciona** sobre um token que é `var(--x, #hex)` (a var
   guarda um hex fechado, não canais) — e falha **em silêncio**: compilando o preset real,
   `text-sobre-primaria/80` não emite regra CSS nenhuma. Mitigação:
   `text-sobre-primaria opacity-80`. Sem isso, o dia selecionado perde a hierarquia visual.
2. **`zod` no bundle de `@aurea/ui`**: `tsup` externaliza `dependencies` por padrão, então
   `@aurea/contracts` deve sair como import externo — mas isso é **premissa a provar**, não
   a assumir (tarefa dedicada inspeciona o `dist`). As duas apps já dependem de contracts,
   então o custo real no bundle final é zero.
3. **Regressão visual em tenants com cor clara**: pelo critério 3, o hover deles fica mais
   escuro (`#FFD700`: `#D1B000` → `#8B7500`). É **de propósito** — hoje é ilegível. Cores
   escuras e o padrão aurea não mudam nada.
4. **A faixa de 3:1 a 4.5:1 fica com texto branco por decisão de produto.** O branco é o
   padrão e só cede abaixo de **3:1** (mínimo WCAG para texto grande/negrito e componentes
   de UI). Não é "o maior contraste": o ponto de virada matemático cai em luminância ~0.19,
   bem no meio dos **vermelhos** — `#FF0000` dá 4.00:1 com branco e 4.72:1 com escuro, e
   maximizar trocaria por 1.18× de margem, produzindo preto sobre vermelho. Os casos que a
   regra existe para pegar têm margem enorme (amarelo, 9.6×). O preço explícito: nessa
   faixa o branco fica abaixo do AA para texto normal — inclui o próprio `#6366F1` (4.47:1),
   que a 0015 já embarcou. Vale igual na web e no e-mail (mesmo helper). O piso é uma
   constante única (`CONTRASTE_MINIMO_TEXTO_CLARO`), fácil de calibrar.
5. **Achado colateral do critique (fora do escopo):** o mesmo mecanismo do risco 1 já
   quebra código vivo — `bg-primaria-100/50` (`AgendaCalendario.tsx:147,227`) e
   `ring-primaria-400/50` (`PreviaCalendario.tsx:189,205`) **não emitem CSS nenhum** hoje.
   Não entra nesta spec (a causa é outra: a rampa guarda hex fechado, não canais `R G B`);
   vira item novo de roadmap pela tarefa RM-1.
6. **Questão em aberto para o gate:** mover `CorHex`/`COR_PRIMARIA_PADRAO`/`corTextoSobre`
   de `modules/agendamento/` para `core/` — tecnicamente inócuo (`export *`) e
   conceitualmente certo, mas é um `git mv` num arquivo que a 0015 acabou de tocar.
   Recomendação: **fazer**, em commit isolado.
