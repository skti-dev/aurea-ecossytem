# Plano — [0042] Pacote de polish do painel

## Design técnico

Nove mudanças independentes, cada uma no menor lugar responsável. Nenhuma rota, modelo ou migration nova.

### C1 (#63) — textarea sem alça
- `ServicosPage.tsx:193`: `className={`${inputClass} resize-none`}` e `rows={3}`.
- `packages/ui/src/botao-whatsapp.tsx:129`: acrescentar `resize-none` (mantém `rows={6}`).
- O `AnotacoesCliente.tsx:110` já tem `resize-none`.
- **Gate** `apps/painel/src/lib/textarea.gate.spec.ts`: lê `apps/painel/src/**/*.tsx` e `packages/ui/src/**/*.tsx`
  (fs, a partir de `import.meta.url`, como o gate que o painel já tem), acha cada `<textarea` e exige `resize-none`
  dentro da tag de abertura. O fim da tag é o primeiro `>` ou `/>` **fora de chaves** (contar `{`/`}`), porque
  `onChange={(e) =>` vem antes do `className` em `botao-whatsapp.tsx:131` e `AnotacoesCliente.tsx:110` (M1 da
  crítica). Ignora comentários (linha começando com `*` ou `//`). O teste sintético do gate inclui um caso com `=>`.

### C2 (#68) — rótulo ligado ao controle
`components/campos.tsx`, `Campo`:
- ganha `id?: string`; `const idGerado = useId(); const idControle = id ?? idDoFilho ?? idGerado;`
  `const idRotulo = `${idControle}-rotulo``, `const idErro = `${idControle}-erro``.
- **Busca do controle na árvore** (A1 da crítica: na Configuração o input mora dentro de um `div` com o sufixo
  "horas" e vem seguido de um `<p>` de ajuda — `ConfigPage.tsx:382,404,427`, e `:623`, `:671`,
  `PersonalizacaoPage.tsx:325`): função pura `marcarControle(children, props)` que percorre os elementos React
  descendo **só** por elementos intrínsecos de layout (`typeof type === "string"` e não for um controle) e por
  fragmentos, sem entrar em componentes de função. Controles: `"input"` (exceto `type="hidden"`), `"select"`,
  `"textarea"` e os componentes da lista fechada `CONTROLES_COM_ID` (hoje só o `Combobox` de `@aurea/ui`, que aceita
  `id` desde a `core/0012`; `FusoSelect`/`TelefoneInput` não existem — B6). Conta os controles; se for **exatamente
  um**, devolve a árvore com aquele elemento clonado (`cloneElement` ao longo do caminho), senão devolve `null`.
- **Modo controle** — o clone recebe `id: idControle` (o `id` que o controle já tiver tem precedência e vira o
  `idControle`), `"aria-invalid": erro ? true : undefined` e `"aria-describedby"` concatenando o que o controle já
  tinha com `idErro` quando há erro. O `<label htmlFor={idControle} id={idRotulo}>`. Se o controle tem `aria-label`
  próprio (o "Prazo de devolução" da `ConfigPage`, o seletor de cor), ele segue valendo — não remover.
- **Combobox** (B4): conferir se repassa `aria-invalid`/`aria-describedby` ao input; se não, acrescentar as duas props
  ao `Combobox` em `packages/ui` (repasse simples, sem mudar comportamento).
- **Modo grupo** — qualquer outro conteúdo: o `<label>` vira `<span id={idRotulo}>` com a mesma classe, e o conteúdo é
  envolvido em `<div role="group" aria-labelledby={idRotulo} aria-describedby={erro ? idErro : undefined}>` (B3). (Um `<label>` sem controle associado é marcação
  inválida.)
- `<p id={idErro}>` no erro.
- `<label>` crus: `LoginPage` (e-mail, senha), `CardSenha` (3), `ConfirmarCadastroPage` (senha), `EsqueciSenhaPage`
  (e-mail), `AgendaPage:310` (profissional), `OnboardingPage.tsx:94,127,140,158,188`, `RedefinirSenhaPage.tsx:184,221`
  (B2) — `htmlFor` + `id` fixos e únicos na página (ou `useId`).
- **Teste** `components/campos.spec.tsx` com `renderToStaticMarkup` (`react-dom/server`, ambiente node do vitest):
  input simples → `for` = `id`; filho com `id` próprio → preserva; **input dentro de `div` com sufixo + `<p>` de ajuda →
  modo controle** (o caso da Configuração); `input type="hidden"` não conta; dois inputs → grupo; erro → `aria-invalid` + `aria-describedby` = id do
  `<p>`; grupo (`<div>` com botões) → `role="group"` + `aria-labelledby` = id do `<span>` e nenhum `<label>`.

### C3 (#76) — shades que existem
Troca nos sete usos (D1): `border-primaria-200` → `border-primaria-100`; `text-primaria-800`/`-900` →
`text-primaria-600`. Arquivos: `FaixaAssinatura.tsx:32`, `SeloAssinatura.tsx:39`, `SeloPlano.tsx:9`,
`AssinaturaPage.tsx:90,312`, `RecebimentosPage.tsx:147`.
- **Gate** `apps/painel/src/lib/rampa.gate.spec.ts`: varre `apps/{painel,agendar,admin}/src` e `packages/ui/src`
  (`.ts`/`.tsx`) por `/\bprimaria-(200|300|700|800|900)\b/` e reprova citando arquivo:linha. A lista de shades válidos
  sai lendo `packages/config/tailwind/preset.js` (as chaves de `primaria`), para o gate acompanhar se a rampa crescer.

### C4 (#80) — a mínima não engole a máxima
`packages/contracts/src/modules/agendamento/index.ts`:
```ts
const AgendamentoConfigCampos = z.object({ ...os campos de hoje... });
export const MENSAGEM_ANTECEDENCIA_ENGOLIDA =
  "A antecedência mínima precisa ser menor que a máxima — do jeito que está, nenhum horário fica disponível.";
/** Mesma conta do `gerarSlots` (minInstante < maxInstante). Fonte única para o contrato e o painel. */
export function antecedenciaDeixaJanela(minHoras: number, maxDias: number): boolean {
  return minHoras < maxDias * 24;
}
export const AgendamentoConfigInput = AgendamentoConfigCampos.superRefine((v, ctx) => {
  if (!antecedenciaDeixaJanela(v.antecedenciaMinHoras, v.antecedenciaMaxDias))
    ctx.addIssue({ code: "custom", path: ["antecedenciaMinHoras"], message: MENSAGEM_ANTECEDENCIA_ENGOLIDA });
});
export type AgendamentoConfigInput = z.infer<typeof AgendamentoConfigInput>;
export const AgendamentoConfig = AgendamentoConfigCampos.extend({ ... }); // leitura tolerante: SEM o refine
```
- ⚠️ O zod 3 roda o `superRefine` **mesmo quando** um campo falhou no `min`/`max` (A4 do guard, B1 da crítica —
  `zod/lib/types.js:3244-3249`). Por isso o refine **só age quando os dois valores são inteiros dentro das próprias
  faixas** (`0..MAX_ANTECEDENCIA_MIN_HORAS` e `1..MAX_ANTECEDENCIA_DIAS`); fora delas, a issue de faixa é a única.
  `parse({})` (0 e 60) segue válido e os usos `.parse`/`.safeParse` existentes não mudam.
- `ZodEffects` não tem `.extend`/`.shape` — conferido: o único `.extend` é o do `AgendamentoConfig`
  (`index.ts:385`), que passa a estender `AgendamentoConfigCampos`. Ninguém usa `.shape`/`.partial` do input.
- `apps/painel/src/lib/validarConfig.ts`, `erroDaConfig`: depois dos três `dentro(...)` da janela, `if
  (!antecedenciaDeixaJanela(...)) return MENSAGEM_ANTECEDENCIA_ENGOLIDA;`.

### C5 (#86) — nome do cliente limpo na exibição
- `apps/painel/src/lib/nomeCliente.ts`: `export function nomeDoCliente(nome: string | null | undefined): string | null`
  → `limparTextoExibivel(nome)` ou `null` se vazio depois de limpar. (`limparTextoExibivel` já existe em
  `packages/contracts/src/texto.ts`; conferir que é exportado pelo índice do pacote — senão exportar.)
- Aplicar em **todos** os pontos de exibição do nome do consumidor/cliente (lista fechada pela crítica, A2):
  `ReservaDetalheSheet.tsx:169`, `AgendaPage.tsx:180`, `EliminarClienteModal.tsx:66` (via `ClienteDetalheSheet.tsx:259`),
  `JuntarClienteModal.tsx:70,101`, `lib/juncaoClientes.ts:41`, `PagamentosPage.tsx:129`,
  `lib/pagamentoOnline.ts:432,442`; varrer também por `consumidorNome`, `c.nome`, `escolhido.nome`, `outro.nome` e pela
  `DevolverCortesiaModal` — o que achar entra no commit. E ainda:
  `ConflitosExpedienteSheet.tsx:70-71,169`, `ClientesPage.tsx:162`, `ClienteDetalheSheet.tsx` (título e o `nome` do
  WhatsApp, :270), `JuntarClienteModal.tsx:140`, e qualquer outro que o `grep -rn "consumidor?.nome\|cliente.nome\|
  resumo.nome\|\.nome}" apps/painel/src` revele na implementação (pagamentos, eliminar cliente, devolver cortesia).
- `mensagensWhatsApp.ts`: o nome entra por `nomeDoCliente` antes do `primeiroNome`.

### C6 (#100) — URL não vira saudação
`mensagensWhatsApp.ts`, `primeiroNome` passa a devolver `string | null`:
```ts
// Pontos que o IDNA trata como ponto (A3 do guard), escritos como ESCAPE no fonte, nunca literais.
const PONTO = "[.\u3002\uFF0E\uFF61]";
const PARECE_ENDERECO = new RegExp(`:\/\/|^www${PONTO}|[\p{L}\p{N}]${PONTO}[\p{L}\p{N}]`, "iu");
/** ZWJ/ZWNJ (aceitos pelo `nomeExibivel`) e marcas combinantes saem antes do teste, para não separar o ponto. */
const COLA = /[\u200C\u200D\p{M}]/gu;
function primeiroNome(nome: string): string | null {
  const p = nome.trim().split(/\s+/)[0];
  return p && !PARECE_ENDERECO.test(p.replace(COLA, "")) ? p : null;
}
```
Usado em `mensagensDaReserva` e `mensagensDoCliente`; `null` ⇒ "Olá!".

### C7 (#159) — volta ao destino
- `apps/painel/src/lib/destinoLogin.ts`:
  - `PREFIXOS_PRIVADOS = ["/agendamento/", "/assinatura", "/conta", "/recebimentos"]`,
    `DESTINOS_PROIBIDOS = ["/recebimentos/vinculo"]`;
  - `destinoSeguro(valor: unknown): string` — `"/"` a menos que: `typeof valor === "string"`, `length <= 512`, começa
    com `/` e não com `//` ou `/\`, sem `\`, sem controle (`/[\u0000-\u001F\u007F]/` escrito em escape), sem `:` antes
    da primeira `/` depois da inicial, e o *pathname* (antes de `?`/`#`), **decodificado (`decodeURIComponent` em `try`; falha ⇒ `/`) e em
    minúsculas** — como o React Router casa as rotas (M2 da crítica, A1 do guard) —, é `/` ou começa por um prefixo (com fronteira:
    `/conta` casa `/conta` e `/conta/...`, não `/contabil`) e não casa um proibido (`matchPath({ path, caseSensitive: false, end: false }, caminho)`, que pega
    `/recebimentos/vinculo/`, `/recebimentos/VINCULO` e `/recebimentos/%76inculo`).
- `routes.tsx`, `Protegida`: `const alvo = location.pathname + location.search;`
  `<Navigate to="/login" replace state={destinoSeguro(alvo) === alvo ? { destino: alvo } : undefined} />` — um caminho
  recusado (o vínculo com `code`) **não** é copiado para o `state` (A2 do guard).
- `SomenteDeslogado`: `if (user) return <Navigate to={destinoSeguro(location.state?.destino)} replace />;`. É aí que o
  login bem-sucedido leva (hoje vai a `/`). Conferir na implementação se o `LoginPage` também chama `navigate("/")`
  depois do login; se chamar, usar o mesmo `destinoSeguro`.
- Os links "Esqueci a senha" etc. não carregam o destino (fora).
- **Teste** `lib/destinoLogin.spec.ts`: aceita `/`, `/agendamento/agenda?dia=2026-11-13&reserva=abc`, `/conta`;
  recusa `//evil.com`, `/\evil.com`, `https://evil.com`, `javascript:alert(1)`, `/login`, `/onboarding`,
  `/recebimentos/vinculo?code=x`, `/recebimentos/VINCULO?code=x`, `/recebimentos/vinculo/?code=x`,
  `/recebimentos/%76inculo?code=x`, `/%2F%2Fevil.com`, `/contabil`, `/agendamento` (sem subcaminho — o painel não
  tem `/agendamento` puro), não-string, `"a".repeat(600)`, com `\n`.

### C8 (#191) e C9 (#195) — texto
- `ConfirmarCadastroPage.tsx:105`: a mensagem nova do C8 no `setError("senha", ...)`.
- `ConfirmarCadastroPage.tsx` (rodapé do formulário, junto do "Não lembra a senha…", que é o botão de descarte) e
  `VerifiqueEmailPage.tsx` (um terceiro aviso cinza): **um texto para cada tela** (C9) — a "Confirme seu e-mail" não
  tem descarte, porque ele exige o token do link (M3 da crítica).

## Mudanças no contrato (@aurea/contracts)

- `AgendamentoConfigCampos` (interno), `AgendamentoConfigInput` com `superRefine`, `antecedenciaDeixaJanela`,
  `MENSAGEM_ANTECEDENCIA_ENGOLIDA`; `AgendamentoConfig` estende os campos sem o refine.
- Garantir `limparTextoExibivel` exportado no índice.
- Espelho em `specs/system/contracts/` não muda (nenhum endpoint novo).

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Nenhuma query/rota nova. O C4 muda a validação de uma rota já tenant-scoped. O C7 só navega dentro do painel; a tela de destino lê pela sessão. | `routes.ts:347` (`PUT /config`, sob `withTenant`); `RenderizarAvisoEstabelecimentoService.ts:168-170` (o link só leva `dia` e `reserva`, ids que a api resolve por tenant) |
| Entitlement | Inalterado. `PUT /config` atrás de `ensureEntitlement("agendamento")`; telas atrás de `ExigeAssinatura`. O destino do C7 passa pelos mesmos `Route`/guardas. | `routes.tsx:127-164` (guardas aninhadas) |
| Superfície pública endurecida | Nenhuma rota pública muda. Redirecionamento aberto fechado: destino no `state` (não injetável por link), lista de destinos permitidos, `navigate` interno. | `lib/destinoLogin.ts` + `destinoLogin.spec.ts` (C7) |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| A janela vazia é exatamente `min ≥ max × 24` | ✅ | `gerarSlots.ts:55-56` (`minInstante = agora + min h`, `maxInstante = agora + max × 24 h`) |
| `AgendamentoConfigInput` não é estendido nem fatiado fora do `AgendamentoConfig` | ✅ | grep: só `index.ts:385` usa `.extend`; testes usam `.parse`/`.safeParse` |
| O `PUT /config` valida pelo contrato e devolve `issues` | ✅ | `routes.ts:347`; `mensagemErroConfig` já lê `issues` (`validarConfig.ts`) |
| `limparTextoExibivel` existe | ✅ | `packages/contracts/src/texto.ts` (0032) — export no índice a conferir |
| O `Combobox` aceita `id` | ✅ | `packages/ui/src/combobox.tsx:56` |
| O vitest do painel roda em node e aguenta `react-dom/server` | ✅ | `vite.config.ts` sem `environment` (padrão node); `renderToStaticMarkup` não precisa de DOM |
| Depois do login, quem redireciona é o `SomenteDeslogado` | ✅ (a confirmar se o `LoginPage` também navega) | `routes.tsx:47-55` |
| A rampa válida é 50/100/400/500/600 | ✅ | `packages/config/tailwind/preset.js` |
| O 600 tem contraste AA sobre 50/100 | ✅ | `cor.ts`, `c600Legivel` (referência `c100`) |

## Arquivos por app (criar/alterar)

### contracts
- `src/modules/agendamento/index.ts` (C4); `src/index.ts` se `limparTextoExibivel` não estiver exportado;
  `src/modules/agendamento/antecedencia.spec.ts` (novo).

### ui
- `src/botao-whatsapp.tsx` (C1).

### api
- Só teste: `src/modules/agendamento/config.spec.ts` ou `contracts.spec.ts` — `AgendamentoConfigInput` recusa
  `{ antecedenciaMinHoras: 48, antecedenciaMaxDias: 2 }`; aceita 47/2. Se houver suíte HTTP do `PUT /config`, um caso
  `400` com `issues[0].path = ["antecedenciaMinHoras"]`.

### painel
- `components/campos.tsx` + `components/campos.spec.tsx` (C2); `LoginPage`, `CardSenha`, `ConfirmarCadastroPage`,
  `EsqueciSenhaPage`, `AgendaPage` (labels crus).
- `FaixaAssinatura`, `SeloAssinatura`, `SeloPlano`, `AssinaturaPage`, `RecebimentosPage` + `lib/rampa.gate.spec.ts` (C3).
- `lib/validarConfig.ts` + `validarConfig.spec.ts` (C4).
- `lib/nomeCliente.ts` + spec; telas que exibem o nome (C5).
- `lib/mensagensWhatsApp.ts` + `mensagensWhatsApp.spec.ts` (C5, C6).
- `lib/destinoLogin.ts` + spec; `routes.tsx`; `LoginPage` se navegar (C7).
- `ConfirmarCadastroPage`, `VerifiqueEmailPage` (C8, C9).
- `pages/agendamento/ServicosPage.tsx` + `lib/textarea.gate.spec.ts` (C1).

### agendar
- Nenhum (o gate do C3 só lê).

## Ordem de execução

contracts (C4 + export) → rebuild de `contracts`/`ui` (memória: dist velho) → ui (C1) → api (teste do C4) → painel
(C1, C3, C4, C5/C6, C7, C2, C8/C9) → typecheck/lint/test de contracts, ui, api, painel.

## Riscos / rollback

- Cada item é um commit; reverter um não afeta os outros.
- O C4 é o único que muda comportamento de api: rollback = tirar o `superRefine`.
- O C2 toca todas as telas; o risco é um filho que quebra com `id` injetado (componente que espalha props num `div`).
  Mitigação: a lista `CONTROLES_COM_ID` é fechada, e o resto vai para o modo grupo.
