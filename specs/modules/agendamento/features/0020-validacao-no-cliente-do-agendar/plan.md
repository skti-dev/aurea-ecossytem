# Plano — [0020] Validação no cliente do `agendar`

## Design técnico

### D1 — Contrato: a regra do nome, uma só (NO-GO → A1 do guard)

`packages/contracts/src/texto.ts` (novo) recebe o que hoje é privado de
`core/estabelecimento.ts:33-37` (`PROIBIDOS`, `TEM_LETRA_OU_DIGITO`) e expõe um construtor:

```ts
export function nomeExibivel(min: number, max: number): z.ZodEffects<…>
// .trim().min(min, "Informe um nome com ao menos {min} caracteres.")
//        .max(max, "O nome pode ter no máximo {max} caracteres.")
//        .refine(sem proibidos, "O nome não pode ter quebras de linha, tabulações nem caracteres invisíveis.")
//        .refine(tem letra/dígito, "O nome precisa ter ao menos uma letra ou número.")
```

- `NomeEstabelecimento = nomeExibivel(NOME_ESTABELECIMENTO_MIN, NOME_ESTABELECIMENTO_MAX)`,
  com as **mesmas** mensagens de hoje. A suíte `core/estabelecimento.spec.ts` da 0016 tem de
  continuar verde **sem mudança**: é a prova de que a extração é movimentação pura.
- `ConfirmarReservaInput.nome = nomeExibivel(2, 120)`, com os mesmos limites de hoje.
- O docstring (o porquê de cada faixa proibida) muda-se junto para `texto.ts`, citando os dois
  consumidores.

```ts
email: z.string().trim().email().max(160),
```

No zod 3 (`3.25.76`, única cópia no pnpm, conferida pela crítica), o `.trim()` transforma
**antes** das checagens seguintes (`v3/types.js:658-659`), então `"  "` vira `""` e cai no `min`. A saída do `parse` (`req.body` → `input`, `publicRoutes.ts:127`) já é o valor
aparado, e o `ConfirmarReservaService` grava o que recebe: o contrato não pede código novo na
api (a única mudança de produção lá é a chave do throttle, D2b).
`telefone` não entra: o regex E.164 já recusa espaço. Nenhum outro consumidor de
`ConfirmarReservaInput` (`grep`: só a rota pública).

### D2 — Camada de API: o corpo é o contrato, por construção

Em `apps/agendar/src/lib/api/agendamento.ts`:

- os imports de `CriarHoldInput`/`ConfirmarReservaInput` deixam de ser `type`;
- `api.post(…, CriarHoldInput.parse(input), …)` e `api.post(…, ConfirmarReservaInput.parse(input), …)`;
- `reservaId` e `token` passam por `encodeURIComponent`, como o `slug` em `base()`.

O `parse` joga um `ZodError` se a entrada for inválida. O `mensagemDeErro` (`format.ts`) ganha um
ramo que reconhece o erro de validação **pela forma** (`name === "ZodError"` e `issues` sendo
array, O5 do guard), e não por `instanceof`, que quebraria em silêncio se um dia houvesse duas
cópias do zod. Ele devolve o mesmo texto do `VALIDATION_ERROR` ("Confira os dados informados."),
para que o R1 da spec nunca vire "Algo deu errado". O `erroPermanente` do `retry.ts` também o
reconhece: não adianta re-tentar um corpo inválido.

### D2b — Throttle por destino sem contorno por caixa (C7)

Em `ProcessarNotificacaoService.ts:79`, a chave do contador por destino usa
`destino.trim().toLowerCase()`. O e-mail **enviado** continua o gravado. Teste: dois jobs para
`"A@b.com"` e `"a@b.com"` incrementam a **mesma** chave.

### D3 — Tela: tradução por campo, numa função pura

`apps/agendar/src/lib/validarDadosConsumidor.ts`:

```ts
type Resultado =
  | { ok: true; dados: ConfirmarReservaInput }
  | { ok: false; mensagem: string };

export function validarDadosConsumidor(bruto: {
  nome: string; telefone: string | null; email: string; segredoHold: string;
}): Resultado
```

1. `ConfirmarReservaInput.safeParse({ ...bruto, telefone: bruto.telefone ?? "" })`. O telefone
   `null` (o `TelefoneInput` só emite E.164 quando o número fecha) entra como `""` e falha **no
   lugar dele** da ordem (achado 2 da crítica). A ordem dos `issues` é a das chaves do schema
   (nome → telefone → e-mail), que é a ordem da tela.
2. Em caso de falha, o **primeiro** `issue` decide, pelo `path[0]`:
   - `nome` → a **mensagem do próprio issue** (as quatro da regra compartilhada já são PT-BR e
     dizem o que corrigir: curto, longo, caractere proibido, sem letra);
   - `telefone` → "Informe um telefone válido para a confirmação." (texto de hoje);
   - `email` → se o valor **aparado** estiver vazio, "Informe um e-mail para receber a
     confirmação e o lembrete." (texto de hoje; o zod não tem código próprio para vazio, então
     a decisão é pelo valor, achado 3); senão, "Confira o e-mail: ele parece incompleto.";
   - outro (`segredoHold`) → "Confira os dados informados.".
3. Em caso de sucesso → `{ ok: true, dados: r.data }`, a saída **aparada**, que é o que vai para
   a mutação.

O `<form>` ganha `noValidate` (achado 1): sem ele, o navegador barra antes com o balão dele, e a
mensagem da tela nunca aparece nos casos que ele pega. `required`, `minLength` e `type="email"`
ficam (teclado do celular, leitor de tela). `minLength` passa a não barrar nada.

`AgendarPage.enviarDados` passa a ser: monta o bruto do `FormData` → valida → se falhar,
`setErro(mensagem)`; se passar, `confirmar.mutateAsync({ reservaId, input: dados })`.

### D4 — Gate estrutural (`src/submissoes.gate.spec.ts`)

No padrão do `sessao.gate.spec.ts` do painel (lê o fonte, sem comentários):

- **G1:** nenhuma escrita fora de `src/lib/api/`: `\.(post|put|patch|delete)\s*\(` (qualquer
  instância, inclusive `axios.` e a `apiDoTenant`), e `fetch(`, não aparecem em outro arquivo.
- **G2:** varre `src/lib/api/**`. Cada escrita encontrada envia `\w+Input\.parse\(input\)` ou
  `{}`, e o gate exige que **pelo menos 3** tenham sido encontradas (senão o regex perdeu o alvo
  e o teste passaria vazio). E amarra o schema à função: `criarHold` envia
  `CriarHoldInput.parse`, e `confirmarReserva` envia `ConfirmarReservaInput.parse` (achado 4). O
  corpo é `any` para o axios, então o typecheck não pegaria a troca.
- **G3:** não existe `${token}` nem `${reservaId}` cru num template de URL.

Comportamento (`lib/api/agendamento.spec.ts`, com adapter axios falso): com os vetores **reais**
do A2 (`"..\\..\\x"`, `"%2e%2e%2fx"`, `"a/b"`), a URL pedida tem o valor como **um** segmento
(sem `/` nem `\` crus), e um corpo inválido rejeita **sem** chamar o adapter.

### D5 — `CLAUDE.md` do `agendar`

A linha 16 passa a ser:

> Toda submissão com corpo passa pelo **schema de `@aurea/contracts`** no cliente, **por
> construção** em `src/lib/api/` (`XInput.parse(input)`, travado por `submissoes.gate.spec.ts`),
> e a tela traduz o primeiro erro por campo (`lib/validarDadosConsumidor.ts`). O servidor faz o
> mesmo `parse` e é a **barreira real**: o cliente é UX, não segurança.

## Mudanças no contrato (@aurea/contracts)

`nomeExibivel` (novo, em `texto.ts`) compartilhado por `NomeEstabelecimento` e
`ConfirmarReservaInput.nome`; `.trim()` em `email`. Formas inalteradas.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência |
|---|---|---|
| Isolamento por tenant | Tenant pelo slug (inalterado, já escapado). O `encodeURIComponent` em `reservaId`/`token` impede trocar de rota dentro do path do tenant. | `lib/api/agendamento.ts:19-21`, D2 |
| Entitlement | Inalterado: `comEntitlement` em hold/confirmar. | `publicRoutes.ts:122-127` |
| Superfície pública endurecida | **Servidor:** o nome do consumidor com a regra da 0016 (sem controles, quebras, bidi, invisíveis; com letra ou dígito), aplicada pelo `parse` que a rota já faz. Isso fecha a forja de linhas no e-mail em texto puro. O teto por destino deixa de ser contornado por caixa. **Cliente:** o mesmo schema antes de enviar, e o path escapado. | D1, D2b, D2, D3; `RenderizarNotificacaoService.ts:92`; `ProcessarNotificacaoService.ts:79` |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| O servidor faz `ConfirmarReservaInput.parse(req.body)` e usa a saída | ✅ | `publicRoutes.ts:127` |
| O serviço grava o `nome` recebido | ✅ | `ConfirmarReservaService.ts:75` |
| O zod 3 aplica o `trim` antes do `min` | ✅ `3.25.76`, única cópia; o check `trim` roda na ordem declarada | `v3/types.js:658-659`, crítica |
| A regra da 0016 pode sair de `core/estabelecimento.ts` sem mudar comportamento | ✅ `PROIBIDOS`/`TEM_LETRA_OU_DIGITO` são constantes privadas do módulo, e os testes da 0016 são a trava | `estabelecimento.ts:33-54`, `estabelecimento.spec.ts` |
| O nome do consumidor vai para o corpo do e-mail em texto puro | ✅ | `RenderizarNotificacaoService.ts:92` |
| A chave do throttle por destino usa o e-mail cru | ✅ | `ProcessarNotificacaoService.ts:79` |
| O `agendar` tem vitest | ✅ `retry.spec.ts`, script `test` | `package.json` |
| O `TelefoneInput` emite `null` quando incompleto | ✅ | `AgendarPage.tsx:69`, `TelefoneInput.tsx` |
| Só o `agendar` consome `ConfirmarReservaInput` no front | ✅ `grep` | busca |

## Arquivos por app

### contracts
- `packages/contracts/src/texto.ts` (novo), `core/estabelecimento.ts` (passa a usar),
  `modules/agendamento/index.ts`, e o `index.ts` do pacote se o `texto.ts` precisar de reexport.

### api
- `src/modules/agendamento/services/notificacoes/ProcessarNotificacaoService.ts` (D2b)
- `src/modules/agendamento/contracts.spec.ts`: o nome do consumidor recusa `"  "`,
  `"\u200B\u200B"`, `"a\nb"`, `"a\rb"`, `"\u202Eab"` e `"--"`, e aceita `"João"`, `"Zé 👨‍👩‍👧"`
  e `"Mª José"`; `" João "` → `"João"`; `" a@b.com "` → `"a@b.com"`.
- `src/modules/agendamento/reservas.http.spec.ts` (ou vizinho): `POST confirmar` com nome
  `"a\nb"` e `"   "` → `400` **sem chamar o serviço**; com `" João "` → o serviço recebe `"João"`
  (espiando `ConfirmarReservaService.prototype.execute`, achado 7).
- `src/modules/agendamento/notificacoes.spec.ts`: `"A@b.com"` e `"a@b.com"` usam a mesma chave de
  throttle.

### agendar
- `src/lib/api/agendamento.ts`, `src/lib/format.ts` (ramo `ZodError`)
- `src/lib/validarDadosConsumidor.ts` + `.spec.ts`
- `src/pages/AgendarPage.tsx`
- `src/submissoes.gate.spec.ts`
- `CLAUDE.md`

## Ordem de execução

contracts (**build**: os testes da api e do agendar leem o `dist`, e `pnpm --filter … test` não
passa pelo turbo, achado 6) → api → agendar → typecheck/lint/test/build.

## Riscos / rollback

O R1 da spec é mitigado pelo ramo `ZodError` do D2. **Rollback:** reverter. Não há migration.
