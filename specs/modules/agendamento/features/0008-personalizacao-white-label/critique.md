# Critique — [0008] Personalização white-label

- Confiança: **média-alta**
- Classificação: **GO com ajustes** — os ajustes já foram **incorporados** ao `plan.md` e
  ao `tasks.md`. (Antes da incorporação, o mecanismo de tema era **NO-GO**.)
- Método: 3 leitores adversariais independentes (invariantes/api, painel+produto,
  agendar+ui+cross-app), cada um com mandato de falsificar, citando `arquivo:linha`. As
  âncoras do plano foram verificadas contra o código real (batem).

## Dimensões

- **Produto:** resolve o problema da spec. Ressalva fechada: sem logo (passo 3), a tela
  não tinha "a cara do cliente" → agora `PersonalizacaoPublica` expõe o `nome` do tenant
  (identidade textual desde o passo 3).
- **Direção cross-app:** `contracts → api → painel/agendar` coerente. `PersonalizacaoPublica`
  suficiente para renderizar (após incluir `nome`).
- **Invariantes:** ver abaixo — as 3 garantidas (com os ajustes de R2).
- **Padrões:** moldes do painel (`ConfigPage`, `campos.tsx`, `ConfirmarAlteracoesModal`,
  `AppLayout.tabs`, `useAgendamentoConfig`) confirmados como reais; API/rotas seguem o
  padrão do módulo.
- **Escopo / tasks↔plano:** furos de subdimensionamento corrigidos (página fatiada, assets
  de preset como task, ReservaTokenPage incluída).

## Invariantes (veredito por invariante, pós-ajuste)

- **1 — Isolamento por tenant → GO.** Núcleo DB à prova (PK = `tenantId`, upsert/find por
  tenant, sem rota por `:id` cruzado). Ajustes incorporados: `PersonalizacaoInput.strict()`
  + `tenantId` pinado após o spread (anti body-injection); chave R2 com **prefixo opaco**
  (`midiaPrefixo`) em vez do `tenantId` cru na URL (fecha a auto-contradição "público
  nunca vê tenantId"); bucket **nega `ListBucket`** (senão censo de tenants).
- **2 — Entitlement → GO.** Ambas as superfícies herdam `ensureEntitlement("agendamento")`
  do `Router.use`; `GET public/.../personalizacao` de tenant inativo ⇒ 402. Condição virou
  critério de aceite: rotas novas **registradas após** o `.use` nos dois arquivos.
- **3 — Superfície pública → GO.** Leitura pública sob rate-limit + exposição mínima (via
  `select`+mapper). Upload endurecido reforçado: validação de tipo **pelos bytes**
  (`image-size`), não pelo `mimetype` declarado (evita SVG/HTML polyglot → stored-XSS no
  bucket público); objeto gravado com Content-Type validado; `:tipo` do POST/DELETE pelo
  enum; `<ext>` do mime validado.

## Achados que mudaram o plano (rastro)

| # | Achado | Origem | Resolução no plan/tasks |
|---|--------|--------|--------------------------|
| B1 | Token `primaria` plano não cobre os 4 shades do Button (500/600/400/50) | agendar+ui | Rampa por shade `primaria-{50,400,500,600}` + `derivarRampa` |
| B2 | Fallback errado (aurea-600); base do Button é aurea-500 `#6366f1` | painel + agendar+ui | Fallback = valor aurea **exato por shade**; default do modelo = `#6366F1` |
| A1 | "Molde ConfigPage" escondia controles greenfield (picker/preset/preview/upload) | painel | Página **fatiada** em (a)–(e); controles marcados como novos |
| A2 | Preview ao vivo exige `--cor-primaria` no painel (tensão com "painel intocado") | painel | Vars **escopadas a um container de preview**; preview = amostra |
| A3 | Upload persiste imediato vs fluxo diferido com diff | painel | **Dois modos de salvar** explícitos; badge cobre só cor/preset/rótulos |
| N1 | Diff em hex/enum fere "linguagem leiga" | painel | `diffPersonalizacao` com amostra de cor + nome do preset |
| Inv1a | `tenantId` cru na URL R2 contradiz "público nunca tenantId" | invariantes | Prefixo opaco `midiaPrefixo` |
| Inv1b | Bucket público sem negar `ListBucket` → censo de tenants | invariantes | Policy: `GetObject` só; `ListBucket` negado |
| Inv3a | MIME por header é spoofável → stored-XSS | invariantes | Validação **por bytes** + grava Content-Type validado |
| Inv3b | `<ext>`/`:tipo` do POST podiam reabrir traversal | invariantes | `<ext>` do mime; `:tipo` pelo enum no POST e DELETE |
| Inv1c | Body-injection de `tenantId` no PUT | invariantes | `.strict()` + `tenantId` pinado pós-spread |
| A4 | ReservaTokenPage (pública por slug) ficava sem tema | agendar+ui | Incluída na tematização |
| A5 | Assets `ondas/grade/folhas` não existem | agendar+ui | Task explícita de criação dos assets |
| N8 | Sem `nome` do tenant, passo 3 não tem identidade | agendar+ui | `nome` em `PersonalizacaoPublica` |

## Follow-ups aceitos (não bloqueiam)

- Rótulos parciais: títulos sem chave (ex. "Seus dados", "horário") ficam fixos no set v1.
- Upload autenticado **sem rate-limit** — teto de uploads/min por tenant fica como
  follow-up opcional.
- Validação zod do `:tenantSlug` (pré-existente) — opcional, fora do escopo da 0008.
- Harness HTTP (supertest) ainda não existe no repo — montá-lo é task da 0008 (o que a
  0007 deixou como follow-up); se inviável nesta sessão, registrar explicitamente.
