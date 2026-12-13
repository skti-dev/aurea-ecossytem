# Tarefas — [0043] Pacote de polish da área administrativa

> Primeira tarefa: criar a branch `feat/0043-polish-do-admin` a partir de `staging` (não existe `sprint-NN`).
> Um commit por item (Conventional Commits em PT-BR), na ordem abaixo. Escritas assumindo D1–D5 como recomendados;
> uma decisão diferente no gate tira ou ajusta as tarefas marcadas com ela.

## contracts (@aurea/contracts)
- [x] **T1 (C2, C3, C4, C5; D1/D2/D5)** — em `core/admin.ts`: `AuditoriaItem.tenantNome`; `cobranca.sincronizadoEm` e
  `cobranca.reconciliadoEm`; `TenantAdminDetalhe.recebimento` (`EstadoContaRecebimento`, `podeCobrar`,
  `OrigemContaRecebimento.nullable()`, `stripeContaId`, `sincronizadoEm`); `AcaoAuditoria` +
  `tenant.assinatura_ressincronizada`; `ResultadoRessincronizacaoAdmin`; `RessincronizarAssinaturaSaida`; tabela da lista
  fechada do docstring com **E2** e "seis" — invariante: 1 (a projeção é a exceção) — aceite: build verde;
  `TenantAdminDetalhe.parse` de um objeto com `pendenciasAbertas` dentro de `recebimento` descarta a chave.
- [x] **T2** — `pnpm --filter @aurea/contracts build` e `pnpm --filter @aurea/ui build` (dist velho).

## api
- [x] **T3 (C2; D1)** — `ListarAuditoriaService`: segunda consulta `tenant.findMany({ where: { id: { in } }, select:
  { id, nome } })` só com os ids distintos da página (pulada sem ids) e `tenantNome` no item — invariante: 1 — aceite:
  teste HTTP [0043] com três linhas (dois tenants + uma sem alvo) prova uma consulta só, `in` com exatamente os 2 ids,
  e `tenantNome` certo/`null`; página sem alvo, ou com filtro `tenantId`, não consulta `tenant`; `Object.keys` do item
  exatamente iguais à lista do contrato.
- [x] **T4 (C3, C5; D2)** — `DetalharTenantService`: `sincronizadoEm`/`reconciliadoEm` no `select` da `subscription`;
  `contaRecebimento.findUnique({ where: { tenantId } })` no `Promise.all`, projetado por `estadoDaLinha` + `podeCobrar`
  — invariante: 1 — aceite: testes [0043] — sem conta ⇒ `estado: "nao_conectada"`, `podeCobrar: false`; com conta
  ativa ⇒ `ativa`/`true` + `acct_…`; `Object.keys` do `recebimento` e do corpo inteiro **exatamente** iguais às listas do
  contrato (nada de `pendenciasAbertas`, `prazoPendencias`, `pixAtivo`, `repassesHabilitados`); `select` explícito e
  literal sem spread; `entradaDaLinha`/`estadoDaLinha` com parâmetro `Pick` dos seis campos; o `where` da conta é o
  tenant do path.
- [x] **T5 (C4; D5)** — `escrita/RessincronizarAssinaturaTenantService.ts` (E2) + rota `POST
  /tenants/:tenantId/ressincronizar` depois de `reativar` — invariantes: 1, 2, 3 — aceite: os casos do C4 do plano em
  `admin.http.spec.ts` (401; 400 corpo vazio/chave extra/id inválido; 404; 503 sem auditoria; suspenso sem chamar o
  billing e com `sem_efeito`; `aplicado`; `customer_divergente` → `recusado`; `StripeError` → 502
  `COBRANCA_INDISPONIVEL` + `recusado`; falha da auditoria (`registrarNa`) depois de `aplicado` → 500; alvo do billing
  = tenant do path + `"agendamento"`); cobertura do enum do contrato **por tipo** dentro da E2 (mapa exaustivo +
  `Exclude<…>` = `never`).
- [x] **T6 (C6; D3)** — `skipSuccessfulRequests: true` nos quatro limitadores do admin, com o docstring do que afrouxa
  — invariante: 3 — aceite: teste HTTP — 6 logins certos da mesma rede sem `429`; 5 errados + 1 ⇒ `429`; o S13 do
  `segundoFator.http.spec.ts` reescrito só com erros e um caso novo de acertos seguidos nas rotas de desafio sem `429`;
  `limitadoresAnonimos.gate.spec.ts` ganha a trava "`skipSuccessfulRequests` só nos quatro do admin, nenhum `skip*`
  nos outros"; `limitadoresAnonimos.http.spec.ts` verde.
- [x] **T7 (C7)** — `routes.gate.spec.ts`: 2 escritas, 11 rotas, imports de billing/stripe (com a asserção de que do
  `StripeClient` só entra `cobrancaConfigurada`), lista fechada de imports externos da E2, projeções do contrato
  travadas por chave, `where: { id: { in` + `select` da L4 — invariante: 1, 2 —
  aceite: suíte verde; **provar** cada trava nova quebrando de propósito uma vez (acrescentar uma chave ao
  `AuditoriaItem`, um `slug: true` no `select` da L4, um `obterStripe` no import) e desfazer.

## admin
- [x] **T8 (C1)** — `lib/paginacao.ts` (`ultimaPagina`, `passouDoTeto`) + `paginacao.spec.ts`; `Paginacao.tsx` com a
  linha do aviso — aceite: specs verdes (0, exato, acima do teto, `porPagina` 100); o "Próxima" fica desabilitado na
  página 10 000.
- [x] **T9 (C2; D1)** — `ListaAuditoria`: nome limpo (`limparTextoExibivel`) como link com o id no `title`, fallback
  do id abreviado / "—"; docstring reescrito — aceite: typecheck; na tela, a trilha mostra nomes.
- [x] **T10 (C3, C5; D2)** — `TenantDetalhePage`: "Última notícia do Stripe", "Última conferência", cartão
  "Recebimentos" com rótulos locais dos sete estados — aceite: typecheck (o `Record` exaustivo); linguagem leiga.
- [x] **T11 (C4, C7; D5)** — `rotasAdmin.ts` (`ressincronizar`, 11), `guardas.gate.spec.ts` (11, lista literal),
  `lib/api/tenants.ts` (`.parse(RessincronizarAssinaturaSaida)`), `hooks/useRessincronizar.ts` (invalida `tenant`,
  `auditoria`, `tenants` e `resumo`), botão travado durante o envio + `MotivoModal` + toasts por resultado (textos da
  spec), `ROTULOS_ACAO` da ação nova, texto do admin para `COBRANCA_INDISPONIVEL` em `textosErro.ts` (+ caso no
  `.spec.ts`) — aceite: `pnpm --filter @aurea/admin test` verde; nenhum literal `/admin/...` fora da allowlist.
- [x] **T12 (C6; D3)** — `SessaoAdminContext`: `beforeunload` enquanto há sessão, removido ao sair — aceite:
  `guardas.gate.spec.ts` verde sem mudança na parte de storage; docstring diz que não é persistência.

## docs
- [x] **T13 (C7)** — "cinco leituras" → "seis" (L1–L4, E1, E2) e as frases que ficam falsas sem dizer "cinco" — a
  lista exata está no plano, C7 (CLAUDE.md raiz e do admin, `invariantes.md` §1 e o login do admin, `context-map.md`,
  contrato, os dois `routes.ts`, o gate e o título `:162`) — aceite: `grep -rni "cinco leituras" CLAUDE.md apps
  packages specs/system/invariantes.md specs/system/context-map.md` vazio; as frases de entitlement e de imports
  dizem "não escreve direto; escreve pelo caminho único do billing".
- [x] **T14** — `roadmap.md`: #56, #72, #128, #133 → ✅ `core/0043`; #57 → mitigado (refresh token segue ☐); #49/#59 →
  fora do pacote, spec própria (D4); item novo para o R6 (o `RessincronizarAssinaturaService` reler a linha logo antes
  de aplicar); linha da Trilha 2 — aceite: o pacote do admin riscado com a spec.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts, api e admin (eslint do app — não rodar
  `prettier --write`)
- [x] `pnpm --filter @aurea/contracts test`, `@aurea/api test`, `@aurea/admin test` verdes
- [x] Fluxo manual (Augusto, no browser — 2026-11-13): trilha com nomes; detalhe com carimbos e Recebimentos; ressincronizar um
  tenant de teste (com motivo) e ver a linha na trilha; recarregar a página pede confirmação; recarregar + logar
  várias vezes seguidas não dá `429`
