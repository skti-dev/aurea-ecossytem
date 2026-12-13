# Critique — [0030] Login do assinante normaliza o e-mail

- Data: 2026-10-07
- Leitores: dois independentes, com mandato de falsificar — um em contracts + api, outro em painel (+ admin/agendar).
- **Veredito: GO com ajustes** — confiança **alta**. Nenhuma premissa ❌; ajustes já incorporados aos artefatos.

## Premissas testadas

| Premissa | Resultado | Evidência |
|---|---|---|
| Toda escrita de `User.email` é normalizada | ✅ | Único `user.create` em `ConfirmarCadastroService.ts:173` (`pendente.email`, nascido em `IniciarCadastroService.ts:94,180`); `seed.ts:71-78` minúsculo; `RedefinirSenhaService.ts:148-151` e `TrocarSenhaService.ts:147-150` não tocam `email`; `scripts/admin.ts` só mexe em admin; migrations sem `INSERT`/`UPDATE` de `email` |
| A rota passa o parse ao serviço; nenhum outro consumidor no backend | ✅ | `auth/routes.ts:63-66`; admin usa `AdminLoginInput` (`admin/routes.ts:81`) |
| `trim().toLowerCase().email()` valida o valor transformado | ✅ executado | `zod@3.25.76`: `"  Dono@X.Co "` → `"dono@x.co"`; `"   "`/`"nao-e-email"` recusados; senha intacta; 400 pelo `errorHandler.ts:17-23` |
| Sem oráculo de tempo nem contorno de rate-limit | ✅ | Limitadores por `chaveDoIp`/`chaveDoIp56` (`authRateLimiter.ts:28,37`); gate `senhaSemOraculo.gate.spec.ts:29-32` lê só o fonte dos serviços |
| Painel herda pelo `zodResolver` | ✅ | `@hookform/resolvers@3.10.0` devolve `raw ? values : data`; `react-hook-form` passa isso ao `onSubmit` (`index.esm.mjs:2528-2531`); `LoginPage.tsx:22-25` → `AuthContext.tsx:119-120` → `lib/api/auth.ts:4-5` |
| Nenhum uso do e-mail digitado no painel além do envio | ✅ | `lib/sessao.ts` e `lib/api.ts` sem `email`; sessão por id (`AuthContext.tsx:51`) |
| Testes existentes não dependem de maiúscula recusada | ✅ | Fixtures todas minúsculas |

## Ajustes (incorporados)

- **A1.** T3 ganhou o caso HTTP do E6 (`400 VALIDATION_ERROR`).
- **A2.** T3 e DoD explicitam `pnpm --filter @aurea/contracts build` antes dos testes da api e do teste no browser
  (api e painel leem o `dist`).
- **A3.** Spec: caminho completo do `consumidor.ts`; "mesmo padrão, sem o `.max(160)`".
- **A4.** Spec: argumento do teclado do celular trocado por autofill/colagem (`type="email"` não capitaliza e já tira
  os espaços das pontas).

## Riscos que seguem abertos

- **R1** — produção com e-mail fora da regra. Mitigado pelo `SELECT` na DoD antes do deploy.
