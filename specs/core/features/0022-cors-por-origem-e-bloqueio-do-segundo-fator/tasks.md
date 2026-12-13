# Tarefas — [0022] CORS por origem e bloqueio do segundo fator inteiro

> Branch `feat/0022-cors-por-origem-e-bloqueio-do-segundo-fator`, saindo de `staging`.
> Rodada 2 — após `invariantes-guard` (NO-GO A1) e `critique` (GO com ajustes).

## contracts (@aurea/contracts)
- (nada)

## api — #54 CORS por origem
- [x] T1 `env.ts`: `CORS_ORIGINS_ADMIN` (default vazio, vazios descartados), `schemaEnv` exportado com `superRefine` (forma canônica `new URL(o).origin === o` e sobreposição derrubam o boot) — aceite: `env.cors.spec.ts` verde — invariante: superfície
- [x] T2 `vitest.config.ts`: fixar `CORS_ORIGINS` e `CORS_ORIGINS_ADMIN` — aceite: suíte não depende do `.env` local
- [x] T3 `shared/http/cors.ts`: `PREFIXO_ADMIN`, `ehRotaAdmin`, `politicaCors` (`/admin` exclusivo do admin, sem credenciais), `corsPorOrigem` (`Vary: Origin` sempre; preflight recusado ⇒ 204 sem CORS); conferir no `node_modules/cors` — invariante: superfície
- [x] T4 `app.ts` usa `corsPorOrigem` (mesma posição); `routes.ts` usa `PREFIXO_ADMIN`; grep confirma que painel/agendar não chamam `/admin` — aceite: `routes.gate.spec.ts` verde sem diff
- [x] T5 `cors.http.spec.ts` (C1–C9) — aceite: admin **sem** ACAC só em `/admin`; painel/agendar **com** ACAC fora de `/admin` e sem CORS dentro
- [x] T6 `.env.example`/`.env.dev.example`/`.env.prod.example` (api) + `.env.example` (raiz); migrar `.env.dev` e depois `.env` locais

## api — #55 segundo fator
- [x] T7 `contaDoDesafio.ts`: `reservarTentativaSegundoFator`, `registrarFalhaSegundoFator`, `aplicarBloqueioNoTeto` (todos `updateMany` condicionais) — invariante: superfície
- [x] T8 os três serviços: reserva **antes** de conferir (depois das checagens de estado); falha registrada fora da transação na recuperação (transação devolve booleano); `registrarFalha` privado removido; comentários atualizados
- [x] T9 `admin.http.spec.ts`: `updateMany` no mock e configurado explicitamente nos blocos do segundo fator e da recuperação (CR3); teste do incremento afirma a reserva
- [x] T10 `segundoFator.http.spec.ts` (S1–S14), com `updateMany` simulando a condição atômica e `resetKey` do limitador por constante nomeada — aceite: errar na ativação e na recuperação bloqueia; 10 concorrentes ⇒ 5 conferências; rate-limit 10/15 min compartilhado intacto

## admin
- [x] T11 `CLAUDE.md` regra 2 (defesa em profundidade); comentários de `src/lib/api.ts` e `src/guardas.gate.spec.ts` — só texto

## docs
- [x] T12 `README.md` (CORS do admin), comentário de `exigeJson.ts`, `roadmap.md` (#54/#55 ▶ + item novo de CSRF same-site), `invariantes.md` se citar o cors global

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/api typecheck` e `lint` sem novos erros (e `@aurea/admin` se os comentários tocarem lint)
- [x] `pnpm --filter @aurea/api test` verde (e `@aurea/admin test`, pelo `guardas.gate.spec.ts`)
- [x] Fluxo manual (Augusto): login do admin pelo túnel e local; painel e agendar logando normal

## Notas de implementação (2026-10-05)

- api: 1747 testes verdes (102 arquivos), incluindo `cors.http.spec.ts` (21), `env.cors.spec.ts` (16) e
  `segundoFator.http.spec.ts` (16); admin: 35 verdes. Typecheck e lint limpos nos dois.
- Prova de que os testes do #55 pegam a regressão: sem a reserva no `AtivarTotpAdminService`, 7 dos 16 caem.
- R2-2 conferido contra o Postgres local (SQL anotado no plano).
- `.env.dev` e `.env` locais da api migrados (não versionados). ⚠️ A api em execução precisa **reiniciar** para
  ler as listas novas — até lá, o admin perde o CORS (a origem saiu de `CORS_ORIGINS`).
