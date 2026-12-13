# CLAUDE.md — apps/admin (área administrativa da SeabraTech)

A **quarta superfície** do Aurea: nem pública anônima (`agendar`), nem privada de tenant
(`painel`). É privada de **plataforma** — o super-admin da SeabraTech olhando o ecossistema
inteiro. Antes de codar, leia a spec da feature (`specs/core/features/0010-*`) e a **0008**, que
é a documentação da API que este app consome.

## Stack

Vite + React 18 + TypeScript + Tailwind (preset de `@aurea/config`) + shadcn (via `@aurea/ui`) +
TanStack Query + react-router-dom + react-hook-form + zod. HTTP via `src/lib/api.ts` (axios).
Testes com **Vitest** em ambiente `node` — é o primeiro app web do monorepo com suíte.

## As cinco regras que só valem aqui

### 1. A sessão é um bearer **em memória**. Nunca cookie, nunca storage.

Decisão **D1** da 0008. O cookie do assinante é gravado pela api e o navegador o anexa pelo
**destino** da requisição — então um app separado usando cookie **não** reduziria o raio de um
XSS no painel. É a metade *bearer* que fecha a fronteira, não a metade *app novo*.

⚠️ **Recarregar a página desloga, de propósito.** Quem "consertar" isso com `localStorage`
desfaz a decisão inteira: `localStorage` é legível por qualquer script daquela origem, e a
origem é a única barreira que sobrou. **`guardas.gate.spec.ts` quebra a suíte** se
`localStorage`, `sessionStorage` ou `document.cookie` aparecerem em `src/` — inclusive num
`.tsx`.

### 2. ⚠️ Nunca `credentials: "include"`, em fetch nenhum.

Até a **core/0022**, o cors da api era `credentials: true` **global**: a origem deste app herdou o
direito de fazer requisições **com o cookie do lojista** à api e ler a resposta. A 0022 estreitou
isso de verdade (`apps/api/src/shared/http/cors.ts`): a origem do admin fica em
**`CORS_ORIGINS_ADMIN`** — **nunca** em `CORS_ORIGINS` —, recebe CORS **sem**
`Access-Control-Allow-Credentials` e **só em `/admin`**. Um `fetch` com `credentials: "include"`
daqui não consegue mais ler resposta nem passar de um preflight.

A regra continua, como **defesa em profundidade**: CORS não impede o navegador de *enviar* uma
requisição simples (um `GET`, um `POST` sem corpo JSON) com o cookie — só de ler a resposta. E o
`withCredentials: false` do nosso axios nunca foi o que fechava isso: é opção do cliente; quem
concede é o navegador, a partir do header que a api devolve.

### 3. O app **nunca** seta `--cor-primaria-*`.

Ajuste **CR4**. Sem tenant resolvido não há cor de tenant: a rampa cai no fallback Aurea do
preset (`packages/config/tailwind/preset.js:24-28`) e o app fica índigo, pixel a pixel.

⚠️ A regra é sobre as **CSS vars**, não sobre as classes. `@aurea/ui` usa `primaria-*` por
dentro (`button.tsx:21-24`) e **deve continuar usando** — proibir a classe exigiria forkar o
design system.

⚠️ **O modificador de opacidade não funciona sobre `primaria-*` nem `sobre-primaria`**, e falha
**em silêncio**: a var guarda um hex fechado, então `bg-primaria-500/5` não emite regra CSS
nenhuma (achado #27 do roadmap, documentado em `preset.js:38-40`). Numa tabela densa é
exatamente onde dá vontade de escrever isso. Use `bg-gray-*` ou `opacity-*`.

### 4. **Desktop-first.** É a exceção do ecossistema.

Decisão **N4**. Todo o resto do produto é mobile-first porque é usado no telefone; esta é
ferramenta interna, usada de um computador. Listas em **tabela densa**, colapsando em cartões
abaixo de `md:`. O app tem túnel, então o telefone é alcançável e nada pode quebrar em 375px —
mas o caso otimizado é a tela grande.

Consequência prática: o `BottomSheet` de `@aurea/ui` **não** é o componente certo aqui (448px
fixos colados na borda inferior, alça de arrastar, e o `travarScroll` desloca a página no
desktop). Modais deste app são dialogs centralizados locais.

### 5. Nunca segredo numa `VITE_*`.

Tudo que começa com `VITE_` vai para o **bundle público**. O `.env` deste app guarda uma coisa
só: `VITE_API_URL`.

## Padrões

- **Base visual (core/0049):** Inter e Inter Tight da própria origem (`@fontsource-variable`), forma Suave fixa
  (`--raio-*` no `index.css`, como o painel), movimento só CSS com os tokens da 0047 e entradas que terminam sem
  `transform`. A lógica das telas que dá para testar em `node` mora em `lib/visual.ts` (com `visual.spec.ts`); os
  diálogos usam o `Dialogo` local. O `guardas.gate.spec.ts` trava também a rampa (nenhum token das variáveis de cor,
  nem em `.css`) e o `BottomSheet`.
- Tipos/schemas vêm de **`@aurea/contracts`** — não redeclare, não estenda.
- ⚠️ **Toda resposta passa por `.parse()` do schema do contrato** em `lib/api/*`. Não é zelo:
  as datas das projeções são `z.coerce.date()`, então `z.infer` diz `Date` mas o que vem no
  `res.json()` é **string ISO** — sem o parse, `criadoEm.toLocaleDateString()` quebra em runtime
  com o typecheck verde. E o efeito colateral é a garantia: o zod **descarta chave
  desconhecida**, então a projeção fechada vira barreira de runtime.
- **O app conhece exatamente 16 rotas** (a 11ª, `ressincronizar`, é da core/0043; as cinco de gestão das contas de
  super-admin, da core/0044 — `admins` e `criarAdmin` são o mesmo caminho, dois verbos, porque o teste conta chaves e
  call-sites contra o mesmo total), todas em `lib/rotasAdmin.ts`. Acrescentar uma exige
  spec — e `guardas.gate.spec.ts` quebra se um caminho `/admin/...` aparecer fora da allowlist,
  ou se um call-site usar literal em vez do identificador.
- ⚠️ **A tela não pode alargar a exceção à invariante 1.** Faltou um dado? A resposta **não** é
  acrescentar campo ao `select` da api — é uma spec. O `core/admin/routes.gate.spec.ts` da api
  quebra se alguém tentar, e quebra de propósito.
- Dados do servidor via TanStack Query (`hooks/use<Dominio>.ts`), chamadas em
  `lib/api/<dominio>.ts`.
- ⚠️ O `QueryClient` tem `retry: false` e **`refetchOnWindowFocus: false`**. O segundo não é
  performance: `registrarLeituraAdmin` registra **toda** leitura cross-tenant em log
  estruturado, e com o padrão ligado cada alt-tab gravaria linhas que ninguém pediu — o log
  passaria a medir foco de janela em vez de intenção.
- ⚠️ **Senha gerada (core/0044):** só em memória (`SessaoAdminContext.senhaParaMostrar`), mostrada pelo
  `SenhaGeradaModal` montado no `AppRoutes` — acima das rotas protegidas, porque redefinir a **própria** senha encerra
  a sessão. A mutação usa `gcTime: 0` + `reset()`; nunca guarde a saída em query, storage ou log. Depois de uma escrita
  na própria conta, **não** releia nada (`efeitoDaGestao`): o token já morreu no servidor.
- PT-BR em UI, textos e comentários.

## Comandos

```bash
pnpm --filter @aurea/admin dev:app     # http://localhost:5175 (sem tunnel)
pnpm --filter @aurea/admin dev         # app + tunnel
pnpm --filter @aurea/admin test
pnpm --filter @aurea/admin typecheck
```

⚠️ **`POST /admin/login` aceita 5 tentativas ERRADAS por IP a cada 15 minutos**, e pela regra 1 cada
recarga da página exige um login inteiro. Desde a core/0043 (#57) o acerto não conta (`skipSuccessfulRequests`),
então recarregar não tranca mais o operador — mas errar a senha cinco vezes ainda dá um `429` que não parece bug
de código. Com sessão aberta, recarregar pede confirmação ao navegador (`beforeunload`): é aviso, não
persistência — a regra 1 continua inteira.
