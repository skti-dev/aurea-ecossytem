# Tarefas — [0049] Repaginação da área administrativa

> **Primeira tarefa:** criar a branch `feat/0049-repaginacao-do-admin` a partir de `staging` (não existe
> `sprint-NN`).
>
> **Regras dos blocos:** cada bloco termina com o typecheck e os testes do pacote verdes. Commits pequenos, em
> Conventional Commits PT-BR.
>
> **Admin em `node`:** componentes não têm teste de render; a lógica fica em `src/lib/visual.ts`, com teste.

## contracts (@aurea/contracts)
- [x] T1 — `MINUTOS_DESAFIO_ADMIN = 5` em `src/core/admin.ts`, exportada, com docstring.
  - Aceite: um caso no `admin.spec.ts` que fixa o valor em 5 e o tipo `number`.
- [x] T2 — Rebuild do `@aurea/contracts`.

## api
- [x] T3 — `tokenAdmin.ts` importa `MINUTOS_DESAFIO_ADMIN` e apaga o `MINUTOS_DESAFIO` local.
  - Aceite: `expiresIn` continua `"5m"`; os testes de login/desafio do `@aurea/api` verdes; nenhum outro uso do nome
    antigo (`grep`); o comentário de `contaDoDesafio.ts:14` cita a constante.
  - Aceite: teste novo `tokenAdmin.spec.ts` que emite um desafio, decodifica e afirma `exp - iat === 300` com o número
    **literal** (invariantes-guard).

## admin — base
- [x] T4 — Fontes: `@fontsource-variable/inter` e `inter-tight` em 5.3.0 no `package.json`, imports no `main.tsx`
  antes do `index.css`, `fontFamily.sans` no `tailwind.config.ts`.
  - Aceite: `pnpm install` sem mudar outra versão; build do admin com os `.woff2` no `dist`.
- [x] T5 — `index.css`: raios Suave + botão 12 px, `body` com `font-sans antialiased`, keyframes `admin-*` e as
  utilidades `.entra-tela`, `.toast-entra`, `.toast-tempo`, `.dialogo-entra`, `.veu-entra`, com o bloco de movimento
  reduzido.
  - Aceite: toda entrada usa `backwards`; nenhuma cor da rampa com `/opacidade`.
- [x] T6 — `campos.tsx` (`rounded-forma-sm` no `inputClass`, `rounded-forma-md` no `Card`) e `Selos.tsx` (ponto, menos
  no "Sem assinatura").
  - Aceite: cores e rótulos dos selos iguais aos de hoje.

## admin — helpers puros
- [x] T7 — `src/lib/visual.ts` com `iniciais`, `zerosDoMesmoFormato`, `fatiasDistribuicao`, `cobrancaForaDoStatus`,
  `deveFocarBusca`, `agruparPorDia`, `horaLocal`, `prazoDoDesafio`, `CODIGO_VAZIO`, `codigoCompleto`,
  `codigoParaEnvio`, `aplicarDigitos` e `apagarParaTras`.
  - Aceite: `src/lib/visual.spec.ts` cobre, no mínimo:
    - `iniciais`: "Barbearia do Zé" ⇒ "BZ"; "Clínica Vitta" ⇒ "CV"; "Espaço da Ana" ⇒ "EA"; "Studio" ⇒ "ST"; "" e só
      espaços ⇒ "?"; texto com caractere de controle sai limpo;
    - `fatiasDistribuicao`: ordem fixa, zeros fora, frações somam 1, total 0 ⇒ `[]`;
    - `cobrancaForaDoStatus`: suspenso + não pausada + ativa ⇒ `true`; ativo + pausada + ativa ⇒ `true`; suspenso +
      pausada ⇒ `false`; ativo + não pausada ⇒ `false`; `em_graca`, `em_teste`, `vencida`, `encerrada` ⇒ `false`;
      `cobranca: null` ou `assinatura: null` ⇒ `false`;
    - `deveFocarBusca`: "/" num `DIV` ⇒ `true`; com Ctrl, Alt ou Meta ⇒ `false`; `defaultPrevented` ⇒ `false`; alvo
      `INPUT`, `TEXTAREA`, `SELECT` ou editável ⇒ `false`; outra tecla ⇒ `false`; alvo `null` ⇒ `true`;
    - `agruparPorDia` (datas locais com `new Date(a, m, d, h, min)`): hoje, ontem e um dia antes com rótulos
      certos; outro ano com `dd/mm/aaaa`; ordem preservada; dois itens do mesmo dia num grupo só; virada à meia-noite;
    - `prazoDoDesafio`: `totalMs = 290000` e `expiraEm` = recebido + 290 s em ISO;
    - `codigoCompleto`/`codigoParaEnvio`: "123456" ⇒ completo; "12 456" ⇒ incompleto e envia "12456";
    - `aplicarDigitos`: digitar em 0..5 avança o foco; vazio esvazia só a posição (sem deslocar); **troca** numa caixa
      cheia ("3" + "9" em "39" ou "93" ⇒ grava "9"); colar "123456" na 0 preenche tudo; colar "12a3 4" na 0 grava
      "1234" nas quatro primeiras; colar com mais de 6 corta; colar na 3 grava da 3 em diante; letra sozinha não muda
      nada;
    - `apagarParaTras`: cheia ⇒ esvazia e o foco fica; vazia ⇒ esvazia a anterior e foca nela; na 0 vazia ⇒ nada.
- [x] T8 — `useMarcadorDeslizante` em `src/hooks/`.
  - Aceite: remede com `ResizeObserver` (com guarda), `document.fonts.ready` e as `deps`; sem ativo ou medida zero ⇒
    `visivel: false`; primeira medida sem transição; todo contêiner que o usa é `relative` com o marcador como filho
    direto (crítica 6).

## admin — componentes locais
- [x] T9 — `Dialogo`, `Avatar`, `BotaoCopiar`, `FiltroStatus` e `CodigoEmCaixas` (plano §4).
  - Aceite:
    - `Dialogo` sem `aoFechar` não fecha por Escape nem por fora; com `fecharDesabilitado`, também não; o
      `MotivoModal` passa `fecharDesabilitado={carregando}` (mudança declarada no C8);
    - `BotaoCopiar` chama `writeText` dentro do clique, tem `aria-label`, região `aria-live` e o fallback de seleção;
    - `FiltroStatus` usa `input type="radio"` nativo dentro de `fieldset` com `legend`;
    - `CodigoEmCaixas` usa `aplicarDigitos` e `apagarParaTras`, `preventDefault` no colar, seleciona no foco,
      `maxLength` 6 só na primeira e 2 nas outras, só a primeira com `autocomplete="one-time-code"`, todas com
      `aria-label` "Dígito n de 6"; as seis cabem a 375 px no cartão do login;
    - `Avatar` usa `iniciais`, é `aria-hidden` e tem os dois tamanhos.
- [x] T10 — Casca (`AdminLayout`) e toast (`ToastContext`), plano §5 e §6.
  - Aceite: C5, C6 e C7; o Sair faz o mesmo; o `main` tem `key` pelo `pathname`; nenhuma `--cor-primaria-*`.

## admin — telas
- [x] T11 — `ResumoPage` (C9, C10), `TenantsPage` (C9, C11, C12, C13), `TenantDetalhePage` (C9, C14, C15),
  `ListaAuditoria` + `AuditoriaPage` (C9, C16), `AdminsPage` (C9, C17), `Paginacao` e os três modais no `Dialogo`
  (C8), com o `CodigoEmCaixas` no `GestaoAdminModal` (C19).
  - Aceite:
    - `porPagina` fixo em 20 e o debounce de 350 ms intactos;
    - nenhum `import` novo de `lib/api/*`, nenhum `useQuery` novo e nenhum `prefetchQuery` (invariantes-guard);
    - o `keydown` do "/" com `removeEventListener` no cleanup;
    - a linha da tabela sem `tabIndex`, com `group`, ignorando o clique vindo do link ou com texto selecionado
      (crítica 5);
    - o detalhe mantém a linha "Plano"; as abas no padrão `tablist`/`tab`/`tabpanel` com setas (críticas 9 e 14);
    - um só `role="status"` de carregando por tela (crítica 12);
    - os selos locais do `AdminsPage` com o ponto (crítica 13);
    - C11, C13 e C15 não têm teste automático (a suíte é `node`): ficam no fluxo manual;
    - as frases de toast, avisos e rótulos de hoje mantidos (diff só de marcação e classes, mais os textos novos da
      spec);
    - o comentário da core/0012 no `TenantsPage` atualizado para a troca do `select`.
- [x] T12 — Login: `LoginPage` com `recebidoEm` e `ProgressoPassos`, `PassoTotp` com `CodigoEmCaixas` e
  `AnelTempo`, `PassoRecuperacao` com `AnelTempo` (C18, C19, C20).
  - Aceite: `recebidoEm` só no `useState` do `LoginPage`; ir de `totp` para `recuperacao` e voltar não renova o prazo;
    o expirar continua voltando ao passo 1 com o aviso de hoje, que interpola `MINUTOS_DESAFIO_ADMIN`; o botão do
    `PassoTotp` usa `codigoCompleto`.

## admin — guardas
- [x] T13 — Guardas novas no `guardas.gate.spec.ts` (endurecidas pelo invariantes-guard e pela crítica 1):
  - em código sem comentários de `src/**/*.{ts,tsx,css}`, nenhum dos tokens `--cor-primaria`, `--cor-texto-primaria`,
    `varsDaRampa`, `VARS_RAMPA` e `derivarRampa` (o admin não tem uso legítimo nem para ler);
  - em código sem comentários, nenhum identificador `BottomSheet` nem `LIMITE_ARRASTO` (pega `UI.BottomSheet` e import
    em várias linhas).
  - Aceite: o varredor de `.css` remove comentários `/* */`; casos-controle positivos mostram o detector acusando
    `setProperty("--cor-primaria-500"`, `setProperty('--cor-primaria-500'`, a crase com `${n}`, a chave computada
    `["--cor-primaria-500"]`, `:root { --cor-primaria-500: red }` em CSS, `varsDaRampa(cor)` e `UI.BottomSheet`, e
    **não** acusando comentário que cita os mesmos tokens.

## docs
- [x] T14 — `specs/system/roadmap.md`: marcar o #225 (▶ na implementação, ✅ no merge) e abrir, numa seção nova **BJ**
  a partir do #230 (conferir antes as branches abertas), os resíduos que a validação deixar.
- [x] T15 — `apps/admin/CLAUDE.md`: uma linha sobre a base visual (fontes, forma Suave fixa, movimento só CSS, helpers
  em `lib/visual.ts`); atualizar o comentário de `apps/painel/tailwind.config.ts` que diz que o admin não muda a
  `sans` (crítica 16).

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts, api e admin.
- [x] Testes verdes: `@aurea/contracts`, `@aurea/api` e `@aurea/admin`.
  *contracts 670, api 3525 (192 arquivos), admin 75.*
- [x] Build do admin.
- [x] Antes do fluxo manual: conferir com `/db-query` o estado da assinatura do `barbearia-do-ze` (o destaque da
  cobrança num suspenso "ativado" pelo script de dev não converge; D2).
  *Conferido em 2026-11-17: suspenso, assinatura em teste local vencida (sem id do Stripe). O destaque NÃO aparece
  nele (a regra D2 só acusa com a assinatura Ativa). Para ver o destaque é preciso um estabelecimento com assinatura
  Ativa vinda do Stripe e suspenso.*
- [x] Fluxo manual pelo Augusto, no computador e no celular (pelo túnel):
  - login com o código em caixas (digitar, colar, gerenciador de senha) e o anel; código de recuperação;
  - navegação lateral e a barra no topo abaixo de 1024 px;
  - Resumo; Estabelecimentos com a busca, o "/" e o filtro; o detalhe com copiar, os sinais e a Trilha;
  - suspender, reativar e ressincronizar (diálogo e toast);
  - Trilha agrupada com "ver tudo"; Administradores e o diálogo de gestão com o código;
  - o movimento reduzido ligado.
- [x] Reiniciar o `pnpm dev` depois do rebuild do contracts.
