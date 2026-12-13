# Crítica adversarial — [0020] Validação no cliente do `agendar`

- **Veredito:** **GO com ajustes**
- **Confiança:** alta (premissas de zod, pnpm e alfabeto do token verificadas executando o código
  instalado, e não só lendo)
- **Alvo:** `spec.md`, `plan.md`, `tasks.md` desta pasta, na `staging` em 2026-09-24

> Nenhuma premissa da tabela do plano caiu. As três invariantes seguem garantidas: o servidor
> continua sendo a barreira (`publicRoutes.ts:127`, com `comEntitlement` em `:111`/`:125`). O que
> caiu é um **exemplo da motivação**, e dele depende o fluxo manual da DoD (achado 1). É um ajuste
> de escopo e de DoD. O desenho continua de pé, e por isso não dou NO-GO. Mesmo assim, o achado 1
> precisa de uma **decisão explícita** antes da aprovação.

## Verificações que PASSARAM (tentei falsificar e não consegui)

| Premissa | Evidência |
|---|---|
| zod aplica `.trim()` antes do `.min()`/`.email()`, na ordem declarada | Versão instalada: `zod@3.25.76` (única em `node_modules/.pnpm`). Em `v3/types.js:658-659`, `check.kind === "trim"` faz `input.data = input.data.trim()` dentro do laço de checks. Executado: `{nome:"  "}` → `too_small` em `nome`. `" a@b.com "` → `"a@b.com"` |
| Espaço interno é preservado | Executado: `" João  da Silva "` → `"João  da Silva"` |
| A ordem dos issues segue a ordem das chaves, e o zod reporta **todos** | Executado com tudo inválido: `nome:too_small, telefone:invalid_string, email:invalid_string, segredoHold:too_small` |
| `instanceof ZodError` funciona entre o agendar e o contracts | `apps/agendar/node_modules/zod` e `packages/contracts/node_modules/zod` são symlinks para o mesmo `.pnpm/zod@3.25.76`. O `dist` do contracts externaliza o zod (`packages/contracts/dist/index.js:2`, `import { z as z9 } from "zod"`). Resultado: uma única classe |
| Zod "como valor" no bundle não custa nada novo | Ele já está lá: `TemaTenant.tsx:3` e `AgendarPage.tsx:4-11` importam valores do contracts, e `apps/agendar/dist/assets/index-*.js` já contém `ZodError` |
| `encodeURIComponent` não quebra token nem `reservaId` válidos | `apps/api/src/modules/agendamento/services/reservas/tokens.ts:8`: `randomBytes(24).toString("base64url")`. O alfabeto `[A-Za-z0-9_-]` é invariante sob `encodeURIComponent`. O `reservaId` é uuid, também invariante |
| Só a rota pública consome `ConfirmarReservaInput` | `grep`: `publicRoutes.ts:127`, `contracts.spec.ts`, e `agendar` (tipo). O painel lê `consumidorNome` do banco, e `ReservaPublica`/`ReservaPainel` não mudam |
| Os testes existentes não quebram com o `trim` | As fixtures usam `nome: "João"` (`reservas.http.spec.ts:122`, `contracts.spec.ts:102`). Não há nome curto nem com espaços nas bordas |
| O vitest do agendar roda em ambiente compatível | Não há `vitest.config` e o `vite.config.ts` não define `test`, então o ambiente é `node`. O gate (`node:fs`) e a função pura rodam sem DOM, como o `retry.spec.ts` já faz |
| Não há outra escrita fora de `lib/api` | `grep "api\.\|fetch(\|axios"`: as únicas escritas são `criarHold`, `confirmarReserva` e `cancelarReservaPorToken` (`lib/api/agendamento.ts:65,76,98`), chamadas via `hooks/useAgendamento.ts:54-81` |
| Um `ZodError` na mutação não é re-tentado | `lib/retry.ts:136` define `mutations.retry: 0` |
| O servidor devolve `issues`, mas sem mensagem por campo | `apps/api/src/shared/http/errorHandler.ts:16-23` |

## Achados

### 1. 🟠 Médio: a validação nativa do form intercepta antes do `enviarDados`, e o fluxo manual da DoD não vai observar o que promete

`AgendarPage.tsx:432-436` tem `name="nome" required minLength={2}`, e `:456-459` tem
`name="email" type="email" required`. O form **não** tem `noValidate`. Com isso, o navegador bloqueia
o `submit` (o evento `onSubmit` nem dispara) em três casos:

- nome com 1 letra digitada (`minLength` vale para valor editado pelo usuário);
- e-mail vazio (`required`);
- `joao@` (inválido pela regra de e-mail do HTML).

Consequências:

- A motivação da spec (linhas 20-22, "Um nome com 1 letra … vai para o servidor") está **errada**
  para esse exemplo.
- A mensagem "Informe um e-mail para receber…" que o C2 promete preservar já é inalcançável hoje.
- A DoD (`tasks.md:30-31`) manda testar "nome com 1 letra → mensagem do nome; e-mail `joao@` →
  mensagem do e-mail". O Augusto vai ver o **balão nativo do navegador**, no idioma do navegador,
  e não o texto PT-BR.

O C2 ainda tem valor real nos casos que passam pelo navegador. Verifiquei cada um:

- `"  "` passa no `minLength`, que conta espaços;
- nome com mais de 120 caracteres (não há `maxLength` no input);
- e-mails que o HTML aceita e o zod recusa: `joao@gmail`, `a@b`, `joao@gmail.c`. Executado: os
  três dão `false` no `z.string().trim().email()`. O `joao@gmail` é justamente o erro de digitação
  mais comum.

**Ajuste (decisão obrigatória):**

- **(a) Recomendado:** `noValidate` no `<form>`. A mensagem PT-BR passa a ser a única, igual em
  todo navegador e celular, e as mensagens do C2 ficam alcançáveis.
- **(b) Alternativa:** manter a validação nativa, corrigir a motivação e trocar o roteiro da DoD
  para `"  "` no nome e `joao@gmail` no e-mail.

Em qualquer das duas, registre na spec.

### 2. 🟡 Médio-baixo: a "ordem visual" do D3 não se sustenta com o telefone tratado antes

O D3 (`plan.md:44-58`) trata `telefone === null` **antes** do `safeParse` e diz que "a ordem segue
a ordem visual do form (nome → telefone → e-mail)". Com nome inválido e telefone incompleto ao
mesmo tempo, o usuário recebe a mensagem do **telefone**, embora o nome esteja acima no form
(`AgendarPage.tsx:430-446`).

**Ajuste:** passar `telefone ?? ""` para o `safeParse` e mapear o issue de `telefone` para o
mesmo texto. A ordem dos issues é a ordem das chaves do schema (verificado), e essa ordem casa
com a visual. Outra saída é checar o nome antes do telefone. Acrescente o caso combinado
(nome e telefone inválidos) ao spec da função pura.

### 3. 🟡 Baixo: "e-mail vazio" não tem um issue próprio no zod

`z.string().trim().email()` com `""` emite `invalid_string` / `validation: "email"`, igual a
`joao@gmail`, e não `too_small` (executado). O D3 diz "`email` vazio (depois do trim)", mas não
diz **como** detectar isso.

**Ajuste:** fixar no plano que o vazio é decidido por `bruto.email.trim() === ""`, e não pelo
`code` do issue. Senão os dois textos de e-mail colapsam num só.

### 4. 🟡 Baixo: G1 e G2 têm furos que deixam o gate verde com a regra violada

- **G1** (`api.(post|put|patch|delete)(` fora de `lib/api/`) não pega `axios.post(`, `fetch(` nem
  `apiDoTenant(slug).post(`. Este último é uma segunda instância axios **exportada e sem uso**
  (`lib/api.ts:11-16`).
  **Ajuste:** proibir também `fetch(` e `.post(`/`.put(`/`.patch(`/`.delete(` em qualquer
  receptor fora de `lib/api/`. Também vale proibir o import de valor de `axios` fora de `lib/api.ts`
  e `lib/format.ts`; este usa `AxiosError` como valor em `format.ts:1`. Avalie remover o
  `apiDoTenant`.
- **G2** olha só `agendamento.ts`, e só `api.post`:
  - Um arquivo novo em `lib/api/` escaparia.
  - O C6 cita `put/patch`, e eles também escapariam.
  - Se o regex casar **zero** ocorrências, o gate passa vazio.
  - `\w+Input.parse(input)` aceita o schema errado. `criarHold` enviando
    `ConfirmarReservaInput.parse(input)` não quebra o typecheck, porque o corpo do `api.post` é
    `any`.

  **Ajuste:**
  - varrer todo `lib/api/**`;
  - afirmar `>= 3` chamadas encontradas (sanidade do varredor, como o `describe("o varredor")` do
    `apps/painel/src/sessao.gate.spec.ts:57-68`);
  - amarrar schema e função (`criarHold` com `CriarHoldInput`, `confirmarReserva` com
    `ConfirmarReservaInput`).

  O `{}` do `cancelarReservaPorToken` (`agendamento.ts:98-102`) casa sem falso positivo, desde que
  o regex tolere quebra de linha entre os argumentos (`confirmarReserva` já está em várias linhas,
  `:76-80`).

### 5. 🟡 Baixo: o texto da spec superestima o C4

- **O `encodeURIComponent` não escapa `.` nem `..`.** A spec (linhas 38-40) diz que ele
  neutraliza `..`, mas um token literal `..` continuaria virando segmento de ponto. Na prática
  isso é inalcançável: o parser de URL do navegador normaliza `..` e `%2E%2E` na URL da **página**
  antes do `useParams` (`ReservaTokenPage.tsx:21`). O que o C4 fecha de fato é o `/`
  (`%2F` decodificado pelo router).
- **O `/` sai do tenant, e não só "dentro do mesmo tenant".** Hoje, sem escape,
  `../../../<outro-slug>/servicos` troca o **slug** do path (spec, linha 79). O dano é nulo,
  porque só expõe leitura pública do outro tenant, que já é pública. Não quebra invariante, mas o
  texto deve dizer isso.

**Ajuste:** corrigir a redação. Opcional: recusar `token` `"."`/`".."` na camada de API.

### 6. 🟡 Baixo: a DoD roda os testes sem rebuild do contracts

`agendar` e `api` consomem `@aurea/contracts` pelo `dist`
(`packages/contracts/package.json:6-15`). O `turbo.json` tem `test.dependsOn: ["^build"]`, mas a
DoD roda `pnpm --filter … test` direto, que **não** passa pelo turbo. Com o `dist` velho, o teste
de paridade (`" João "` → `"João"`) e os testes de contrato da api rodam contra o schema **sem**
`trim`. Ver a memória "dist velho na troca de branch".

**Ajuste:** acrescentar `pnpm --filter @aurea/contracts build` como tarefa, antes dos testes de
api e agendar.

### 7. 🟡 Baixo: o teste HTTP "o serviço recebe aparado" precisa de um ponto de observação

O `prismaMock` de `reservas.http.spec.ts:12-20` não tem `reserva.update`/transação, então o
`ConfirmarReservaService` real não chega a gravar.

**Ajuste:** especificar
`vi.spyOn(ConfirmarReservaService.prototype, "execute").mockResolvedValue(...)` e afirmar
`nome: "João"`. A rota faz `container.resolve(...)` a cada request (`publicRoutes.ts:129`), então
o spy no protótipo pega.

### 8. ⚪ Info: `trim` não remove caractere de largura zero

`"​​"` passa em `z.string().trim().min(2)` (executado). `NBSP` e `　` são
removidos. É um resíduo menor do "nome vazio", fora do escopo. Registrar como questão em aberto,
ou exigir ao menos uma letra (`/\p{L}/u`) numa spec futura.

### 9. ⚪ Info: honeypot passa a morrer no cliente

`CriarHoldInput.parse` no cliente recusa `website` preenchido (`AgendarPage.tsx:141`, schema
`website: z.string().max(0)`) antes do request. A mensagem final é a mesma de hoje
("Confira os dados informados.", via o ramo `ZodError`), e o teste de servidor do honeypot
(`reservas.http.spec.ts`, "400 honeypot") continua valendo. Sem regressão. Vale citar no spec da
camada de API.

### 10. ⚪ Info: `ZodError` não tem status, e o `retry` o trata como transitório

`erroPermanente` (`lib/retry.ts:76-78`) devolve `false` sem status. Hoje é inócuo, porque só
mutações fazem `parse` e elas têm `retry: 0`. Se um dia uma **query** fizer `parse` no cliente
(o "validar token", que está fora do escopo agora), o `ZodError` seria re-tentado 2 vezes.

**Ajuste opcional:** um comentário no ramo `ZodError` do `format.ts`, ou tratar `ZodError` como
permanente em `erroPermanente`.

### 11. ⚪ Info: referências e status

- A spec cita `lib/api/agendamento.ts:77,92,99`. O `token` do GET está em `:88`, e não em `:92`.
- Os demais `arquivo:linha` conferem: `publicRoutes.ts:127`, `ConfirmarReservaService.ts:75`,
  `AgendarPage.tsx:69` e `:154-166`, `agendamento.ts:19-21`.
- A spec está com `Status: rascunho`. Pela regra de ouro, precisa ser aprovada antes da
  implementação.
- A frase do D5 ("Toda submissão **com corpo**") é compatível com o `{}` do cancelar.

## Dimensões

- **Produto:** resolve o problema. A frase do `CLAUDE.md` fica verdadeira, e o nome só de espaços
  é fechado no servidor. O valor de UX depende do achado 1.
- **Direção cross-app:** a sequência contracts → api (só testes) → agendar está coerente. Nenhum
  consumidor oculto.
- **Invariantes:**
  - tenant: inalterado (slug no path, `withTenant`);
  - entitlement: inalterado (`comEntitlement`);
  - superfície pública: **reforçada no servidor** pelo `trim`. O cliente é UX, e isso está dito.
- **Padrões:**
  - o gate segue o `sessao.gate.spec.ts`;
  - a lógica fica numa função pura com spec, como em `retry.ts`;
  - a UI está em PT-BR.
- **Escopo / tasks↔plano:** tudo do plano tem tarefa. Faltam três coisas: o rebuild do contracts
  (achado 6), a decisão sobre `noValidate` (achado 1) e o caso combinado nome+telefone (achado 2).
- **Rollback:** reverter o commit. Sem migration, e o `trim` não reescreve dados antigos.

## Ajustes exigidos para o GO

1. Decidir sobre `noValidate` e corrigir a motivação e o roteiro manual da DoD (achado 1).
2. Garantir a ordem nome → telefone → e-mail de verdade (achado 2), e fixar como o e-mail vazio é
   detectado (achado 3).
3. Endurecer o G1 e o G2: varredor com sanidade, `lib/api/**` inteiro, schema amarrado à função,
   `fetch`/`axios`/`apiDoTenant` (achado 4).
4. Rebuild do contracts antes dos testes (achado 6), e o spy do serviço no teste HTTP (achado 7).
5. Corrigir a redação do C4 sobre `..` e sobre a troca de tenant (achado 5).
