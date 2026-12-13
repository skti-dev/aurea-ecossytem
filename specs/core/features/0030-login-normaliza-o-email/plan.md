# Plano — [0030] Login do assinante normaliza o e-mail

## Design técnico

- **D1. Normalizar no contrato, não no serviço.** `LoginInput.email` vira `z.string().trim().toLowerCase().email()`.
  O contrato é o único ponto que a rota (`auth/routes.ts:63`) e o painel (`LoginPage.tsx:20`, `zodResolver`) já
  atravessam. Um conserto só no serviço deixaria o painel recusando `" dono@x.co"` no cliente. Os irmãos (esqueci,
  reenvio, admin) normalizam no serviço porque os contratos deles não normalizam. Igualar todos fica fora (spec,
  Escopo).
- **D2. Ordem das verificações.** No zod 3 (`^3.23.8`), `trim` e `toLowerCase` são passos do `ZodString` aplicados na
  ordem da chamada. O `email` vem depois e valida o valor já transformado. É o padrão de
  `modules/agendamento/index.ts:610`.
- **D3. Serviço intocado.** `AutenticarAssinanteService` continua recebendo `email` e usando direto. A normalização
  acontece no parse, antes do `hashFicticio()`, igual em todo ramo. Nada entra entre o `hashFicticio()` e o `compare`
  (aviso do serviço, `:36-37`). Por isso o gate da 0028 segue valendo sem edição.

## Mudanças no contrato (@aurea/contracts)

```ts
export const LoginInput = z.object({
  email: z.string().trim().toLowerCase().email(),
  senha: z.string().min(1)
});
```

`z.infer` continua `{ email: string; senha: string }`. Os consumidores de tipo (`AuthContext.tsx:12`,
`painel/lib/api/auth.ts:1`) não mudam. O docstring ganha uma linha explicando a normalização e citando a 0030.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | O tenant sai da conta, e a conta sai do e-mail único. Normalizar não junta duas contas: toda escrita grava minúsculo | `IniciarCadastroService.ts:94`, `ConfirmarCadastroService.ts:173` (cria com o e-mail do pendente, já normalizado), `seed.ts:71`; banco local 4/4 normalizados; nenhum `user.update*` toca `email` |
| Entitlement | Não se aplica (núcleo, sem módulo) | — |
| Superfície pública endurecida | Limitadores por rede, não por e-mail: variar caixa não ganha tentativas. Tempo igual em todo ramo: CPU pura no parse | `authRateLimiter.ts:28,37` (`chaveDoIp`, `chaveDoIp56`); `AutenticarAssinanteService.ts:49-56`; gate `senhaSemOraculo.gate.spec.ts` |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| Toda conta gravada tem e-mail minúsculo e sem espaço | ✅ (local) / ⚠️ produção a conferir (R1) | Escritas acima; `e6a4c8d` (0002) já normalizava; `SELECT` local: 0 fora da regra |
| A rota passa o resultado do parse ao serviço | ✅ | `auth/routes.ts:63-66` |
| `zodResolver` entrega o valor transformado | ✅ | `@hookform/resolvers/zod` usa o `data` do `parse` quando `raw` não é `true`. `LoginPage.tsx:20` não passa `raw` |
| `trim().toLowerCase().email()` valida o valor transformado no zod 3 | ✅ | Executado no `zod@3.25.76` instalado: `"  Dono@X.Co "` → `"dono@x.co"`; `"   "` recusado. Padrão já em uso em `packages/contracts/src/modules/agendamento/index.ts:610` e `consumidor.ts:42-43` |
| Nenhum teste existente depende de maiúscula recusada | ✅ | Fixtures de `loginSemOraculo.http.spec.ts` e `AutenticarAssinanteService.spec.ts` são minúsculas |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/core/index.ts` — `LoginInput.email` normaliza; docstring.
- `packages/contracts/src/core/login.spec.ts` (novo) — E2, E6 e a saída normalizada.

### api
- `apps/api/src/core/auth/loginNormalizaEmail.http.spec.ts` (novo) — mesmo arranjo de `loginSemOraculo.http.spec.ts`
  (prisma mock, `HASH_REAL`): E1, E2, E3 (argumento do `findUnique`), E5 (três ramos com maiúscula dão o mesmo 401).

### painel
- Nada. E7 vale pelo contrato. Teste funcional no browser feito pelo Augusto.

### agendar
- Nada.

## Ordem de execução

contracts (schema + spec, rebuild) → api (spec HTTP; suítes da 0028 sem edição) → roadmap/invariantes.

## Riscos / rollback

- **R1** (spec): checar produção com o `SELECT` antes do deploy. Se der mais que `0`, normalizar essas linhas numa
  migration de dados antes deste deploy. Seria outra spec.
- **Rollback:** reverter o commit do contrato. Não há estado gravado.
