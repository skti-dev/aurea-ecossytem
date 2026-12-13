# Tarefas — [0044] Gestão de super-admins pela interface

> Branch `feat/0044-gestao-de-admins-pela-interface`, a partir de `staging` (não existe `sprint-NN`).

## contracts (@aurea/contracts)
- [x] C1 — `CodigoTotpReautenticacao`, `AdminConta`, `GerirAdminInput` (strict), `CriarAdminInput` (strict),
  `SenhaGeradaAdminSaida`, `AdminContaSaida` em `core/admin.ts` — exportados pelo pacote; `pnpm --filter @aurea/contracts build` verde.
- [x] C2 — `AcaoAuditoria` + `admin.reativado`; `AuditoriaItem` + `alvoAdminEmail: string | null`.
- [x] C3 — testes de schema: `.strict()` recusa chave a mais; código fora de `^\d{6}$` recusado; e-mail normalizado.

## api
- [x] A1 — migration `…_0044_alvo_admin_na_trilha` (`ADD COLUMN "alvoAdminEmail" TEXT`) + `schema.prisma` com docstring;
  `prisma generate`. — invariante: isolamento (coluna sem tenant, trilha de plataforma)
- [x] A2 — `RegistrarAuditoriaService`: `alvoAdminEmail` opcional, normalizado e truncado a 160;
  `ListarAuditoriaService` projeta o campo; `admin.http.spec.ts` (chaves exatas da L4) atualizado.
- [x] A3 — `services/contas/senhaGerada.ts`, `travarContas.ts` (`FOR UPDATE` ordenado por id, ids deduplicados),
  `reautenticarAdmin.ts` (reserva no contador por conta → confere → zera; falha audita `recusado`). — superfície
- [x] A4 — `ListarAdminsService` (projeção fechada, `take: 200`, sem hash/segredo/contador no `select`).
- [x] A5 — `CriarAdminService` (reautentica, trava o ator, cria com relógio da aplicação, `registrarNa` na transação,
  `P2002 → 409 EMAIL_EM_USO`).
- [x] A6 — `AlterarContaAdminService` (`senha|desativar|reativar`; auto-desativação recusada **antes** do TOTP e
  auditada; trava ator+alvo; ator inativo ⇒ 401; alvo ausente ⇒ 404; estados ⇒ 409; hash fora da transação;
  `registrarNa` com alvo).
- [x] A7 — rotas em `routes.ts` (5, depois do `ensureAdmin`, `uuid` no path, `.parse` estrito no corpo) e docstring
  do arquivo (categoria G1–G5 separada da lista cross-tenant).
- [x] A8 — `routes.gate.spec.ts`: listas de rotas autenticadas (+5, total 16); bloco novo "gestão de contas":
  arquivos exatos de `contas/`; só `platformAdmin` como modelo; `$queryRaw` só sobre `platform_admins`; sem imports de
  billing/stripe/tenants/modules; chaves exatas de `AdminConta`; listas cross-tenant **inalteradas**. — isolamento
- [x] A9 — testes de serviço `contas.spec.ts`: D3 (auto-desativação 409 sem consumir TOTP e auditada); D5 (ator
  inativo sob trava ⇒ 401, nada escrito); D2 (código errado ⇒ 401 `CODIGO_INVALIDO` + falha contada + trilha
  `recusado`; bloqueio ⇒ 429 sem conferir); D6 (reativar gera hash novo e carimba `senhaAlteradaEm`); G3 não toca
  `totpSecretCifrado`/`totpAtivadoEm`/códigos; P2002 ⇒ 409; ordem do lock por id.
- [x] A10 — testes HTTP `contas.http.spec.ts` pela cadeia real: as 5 rotas exigem bearer (401) e recusam token do
  painel; desafio não é sessão; `.strict()` ⇒ 400; `:adminId` não-uuid ⇒ 400; código errado ⇒ 401 `CODIGO_INVALIDO`;
  `GET` devolve chaves exatas (sem `senhaHash`/`totpSecretCifrado`/`falhasTotp`); senha gerada só no corpo e sem
  `Set-Cookie`; `admin.http.spec.ts` `ROTAS_PROTEGIDAS` inclui as novas.
- [x] A11 — CLI `scripts/admin.ts`: importa `gerarSenhaAdmin`; grava `alvoAdminEmail`; docstring aponta a UI.

## admin
- [x] M1 — `lib/rotasAdmin.ts` (+ as rotas novas, contagem e docstring) e `guardas.gate.spec.ts` coerentes.
- [x] M2 — `lib/api/admins.ts` (toda resposta por `.parse`) e `hooks/useAdmins.ts` (invalida `admins` e `auditoria`;
  senha nunca no cache de query).
- [x] M3 — `GestaoAdminModal` (motivo + código; nome/e-mail no criar; validação pelos schemas do contrato; avisos por
  operação; "você vai precisar entrar de novo" na própria conta).
- [x] M4 — `SenhaGeradaModal` (mostra uma vez, copiar, aviso; fechar após operação na própria conta ⇒ logout).
- [x] M5 — `AdminsPage` (tabela densa → cartões abaixo de `md:`; selos; ações à direita; sem Desativar na própria
  linha; "Novo administrador"), rota `/administradores` e item no `AdminLayout`.
- [x] M6 — `ListaAuditoria`: rótulo `admin.reativado` e alvo; `textosErro.ts` com os códigos novos (+ spec).

## Docs
- [x] D1 — `specs/system/invariantes.md` e `CLAUDE.md` (raiz): a exceção cross-tenant segue com 6; a superfície
  ganha a categoria G1–G5 sem tenant; `apps/admin/CLAUDE.md` (contagem de rotas).
- [x] D2 — roadmap: #49 e #59 ▶ ("falta o teste no browser"); itens novos: aviso por e-mail aos admins, anti-replay
  do TOTP, troca da própria senha escolhida, troca obrigatória da senha no primeiro acesso (R1).

## Ajustes da validação (feitos)
- [x] V1 — anti-replay: `totpUltimoPasso` (migration `20261113160000_0044_gestao_de_admins`) + `passoDoCodigoTotp`
- [x] V2 — auto-desativação depois da reautenticação (CR5/G7)
- [x] V3 — `Cache-Control: no-store` nas quatro escritas, travado no gate
- [x] V4 — `senhaAlterada.gate.spec.ts`: os dois serviços em `NAO_TROCAM`; CLI com gerador próprio (CR3)
- [x] V5 — app: `efeitoDaGestao` (testado), `gcTime: 0` + `reset()`, `SenhaGeradaModal` no `AppRoutes` com "copiei"
- [x] V6 — gate da pasta endurecido (G1–G3, CR9)

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/contracts test` / `build` verdes
- [x] `pnpm --filter @aurea/api test` verde; `typecheck` e `lint` limpos
- [x] `pnpm --filter @aurea/admin test`, `typecheck` e `lint` limpos
- [x] Fluxo manual no browser (Augusto, 2026-11-13): criar, primeiro login do criado, redefinir, desativar/reativar, auto-desativação
  ausente, duas abas A↔B
