# Tarefas — [0041] Excluir a conta do consumidor e apagar as sessões na suspensão

> Branch: `feat/0041-excluir-conta-e-sessoes-do-consumidor`, a partir de `staging` (não existe `sprint-NN`).

## contracts (@aurea/contracts)
- [ ] **T1.** `ExcluirContaConsumidorInput` (`{ confirmacao: z.literal(true) }`, `.strict()`) em
  `modules/agendamento/consumidor.ts`; build do pacote — aceite: `{}`, `{ confirmacao: false }` e campo extra
  falham no parse; `{ confirmacao: true }` passa.

## api
- [ ] **T2.** `ExcluirContaConsumidorService` (D1): `$transaction` com os três `deleteMany` por `tenantId` +
  dono — invariante: isolamento — aceite (unit): apaga sessões, código e cadastro do consumidor no tenant; não
  toca o mesmo e-mail em outro tenant, outras pessoas do tenant, nem reservas/pagamentos; repetir não erra.
- [ ] **T3.** Rota `POST /consumidor/excluir` (D2) — invariantes: entitlement (carve-out), superfície (JSON,
  limitador, zod, 401) — aceite (HTTP): com sessão ⇒ 204 + cookie apagado + serviço chamado com o
  `consumidorId`/`email` da sessão; sem cookie, cookie inválido ou sessão de outro slug ⇒ 401 sem apagar;
  corpo `{}` ⇒ 400 sem apagar; sem JSON ⇒ 415; vencida dentro da carve-out ⇒ 204; fora ⇒ 402 sem apagar;
  identidade no corpo é ignorada (estrito ⇒ 400); com cookie e sem `x-aurea-cliente` ⇒ 403; rajada acima do
  limitador ⇒ 429 (G2). Docstrings da carve-out em `publicRoutes.ts` e no gate citam a exclusão (B6).
- [ ] **T4.** `publicRoutes.gate.spec.ts`: `POST /consumidor/excluir` na allowlist da carve-out, nas rotas com
  sessão e nas escritas com JSON — aceite: gate verde; tirar a rota de uma das listas quebra.
- [ ] **T5.** Porta `RevogarSessoesPublicasDoTenant` (`core/tenants`) + `RevogarSessoesConsumidorDoTenantService`
  (agendamento) + registro no `container.ts` — invariante: isolamento — aceite (unit): `deleteMany({ where:
  { tenantId } })` no cliente recebido; `tenantId` vazio lança sem tocar o banco (G4); gate de fonte
  `revogarSessoes.gate.spec.ts` (G1b).
- [ ] **T6.** `AlterarStatusTenantService` chama a porta (D3): dentro do `tx` com efeito (suspender e
  reativar), com `this.prisma` no suspender sem efeito **depois** da auditoria e tolerante a falha; docstring
  atualizado — aceite (HTTP admin): suspender ⇒ `__tx.sessaoConsumidor.deleteMany({ where: { tenantId } })`;
  reativar idem (B3); suspender sem efeito ⇒ `sessaoConsumidor.deleteMany` no cliente raiz, e uma falha nele
  ainda responde 200 com a convergência feita; reativar sem efeito ⇒ nada; falha no `deleteMany` com efeito ⇒
  500 e nenhum aviso nem convergência; a resposta tem a mesma forma de antes. `core/admin/routes.gate.spec.ts`:
  modelos do consumidor no regex proibido + lista exata de imports externos do serviço (G1a).
- [ ] **T7.** Suíte da api verde (`pnpm --filter @aurea/api test`), typecheck e lint.

## agendar
- [ ] **T8.** `excluirConta(slug, input)` em `lib/api/agendamento.ts` com `ExcluirContaConsumidorInput.parse(input)`
  e `headers(slug)`; caso no `submissoes.gate.spec.ts` e teste de URL/corpo em `lib/api/agendamento.spec.ts` —
  superfície: o corpo sai validado.
- [ ] **T9.** `useExcluirConta` (limpa no sucesso; no erro só com `CONSUMIDOR_SEM_SESSAO`) e
  `lib/excluirConta.ts` (`perigo: true`) — aceite: gate estrutural em `minhasReservas.gate.spec.ts`.
- [ ] **T10.** `MinhasReservasPage`: rodapé "Excluir minha conta", confirmação, erro inline, tela "Sua conta foi
  excluída." antes do "Entre para ver" — aceite: gate estrutural; typecheck/lint/test do agendar.

## docs
- [ ] **T11.** `invariantes.md` (§1: a alavanca escreve a tabela de sessões do tenant-alvo por porta, G1c; §2:
  carve-out cresce), `core/0008` (nota da porta), `context-map.md`, `apps/agendar/CLAUDE.md`, `roadmap.md` (#108/#109 ✅, 1d
  fechada, 1e a próxima); spec → `concluída` só depois do merge.

## Validação final (Definition of Done)
- [ ] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts, api e agendar
- [ ] `pnpm --filter @aurea/api test` verde
- [ ] `pnpm --filter @aurea/agendar test` verde
- [ ] Fluxo manual no agendar (Augusto): entrar → Minhas reservas → Excluir minha conta → tela de conta
  excluída → entrar de novo nasce cadastro vazio; suspender pelo admin derruba a sessão
