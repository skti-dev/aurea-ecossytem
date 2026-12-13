# Tarefas — [0027] Cadastro pendente sem tomada de conta e sem oráculo de pendente

> Branch `fix/0027-cadastro-pendente-sem-tomada-de-conta` a partir de `staging` (não há `sprint-NN`).
> Rebuild de `contracts` depois de mexer no pacote (memória: dist velho na troca de branch).
> Rodada 2: incorpora o `critique.md` e o `invariantes-guard.md` desta pasta.

## contracts (@aurea/contracts)

- [x] **T1 — Contratos (D1, D3, D8, D9).** `ConfirmarCadastroInput.senha`, `DescartarCadastroInput`,
  `MAX_FALHAS_CONFIRMACAO`, `CODIGO_SENHA_CADASTRO_INCORRETA`, `OnboardingInput.nome` com `nomeExibivel(2, 120)`;
  docstrings. — critério: `cadastro.spec.ts` com os casos do plano §1; build do pacote. — invariante: superfície.

## api

- [x] **T2 — E1 vermelho primeiro.** `cadastroPendente.tomada.http.spec.ts` com o fake com estado e o E1. Rodar contra
  o código atual. — critério: **falha** (conta criada com a senha do atacante, login dele `200`); saída em
  `notas-implementacao.md`. — invariante: 1 e 3.
- [x] **T3 — E-mail sem texto do requerente (D9).** `montarEmailConfirmacao({ link })` e os dois chamadores. — critério:
  E10. — invariante: 3.
- [x] **T4 — Confirmação com senha (D1–D3).** Plano §2.2 + rota. — critério: E1 verde; E3, E4, E8; casos de confirmação
  existentes passam com `senha` sem afrouxar asserção. — invariante: 1 e 3.
- [x] **T5 — Descartar (D8).** `tokenInvalido.ts` compartilhado, `DescartarCadastroService`, rota com o par da
  confirmação, acréscimo no `limitadoresAnonimos.gate/http`. — critério: E2, E2b, E7 (inclusive vencido com linha presente ⇒ `400`); contador compartilhado no
  `limitadoresAnonimos.http.spec.ts`; gates verdes só com acréscimo (título do `:185` para 12).
  — invariante: 3.
- [x] **T6 — `POST /onboarding` depois da resposta (D4, D5).** Plano §2.5, com o freio de 32 tarefas (R2-2). — critério: E5 (inclusive freio cheio), E6; caso D5 de ponta a ponta;
  casos antigos de 429/`upsert` reescritos. — invariante: 3.
- [x] **T7 — Gate do cadastro pendente (E9).** `cadastroPendente.gate.spec.ts`. — critério: verde; prova manual
  revertida de que quebra com (a) `compare` depois do `$transaction`, (b) `senhaHash: undefined` no `deleteMany`,
  (c) `prisma["cadastroPendente"]` num arquivo fora da lista, (d) `nome` voltando ao e-mail.
- [x] **T8 — Regressão (E12).** `pnpm --filter @aurea/api test`, `typecheck`, `lint`; N9 de passagem.

## painel

- [x] **T9 — Tela de confirmação (E11).** `lib/api/onboarding.ts`, `lib/confirmarCadastro.ts` + spec,
  `ConfirmarCadastroPage.tsx` com o estado de fase. — critério: spec do mapeamento verde; typecheck/lint/build; nenhuma
  chamada à API ao carregar.
- [x] **T10 — "Verifique seu e-mail".** As duas linhas do plano §3. — critério: build.

## docs

- [x] **T11 — Invariantes, roadmap, notas.** `specs/system/invariantes.md` (`:92` ganha o `POST /onboarding` ao lado do `/reenviar`; o princípio do cadastro; `POST /onboarding`
  `202` igual fora do 409/400, resposta só depende do 409; descarte pelo link); roadmap: #186 e #188 ▶, seção **AW** com
  R1–R8 a partir do **#190** (conferir branches abertas antes); `notas-implementacao.md` com o vermelho do T2 e a ordem
  de deploy (painel antes, sintomas). — critério: links e números conferidos.

## Definition of Done

- typecheck/lint sem erros novos em contracts, api e painel; `@aurea/api` e `@aurea/painel` test verdes; build do painel.
- E1 nasceu vermelho e ficou verde (registrado).
- Teste funcional no browser é do Augusto (cadastro → refazer → senha errada/certa → descartar).
- Sem merge: o merge em `staging` é do Augusto.
