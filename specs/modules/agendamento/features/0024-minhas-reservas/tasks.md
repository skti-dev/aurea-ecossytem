# Tarefas — [0024] Minhas reservas

> Branch `feat/0024-minhas-reservas` a partir de `staging` (não existe `sprint-NN`).

## contracts (@aurea/contracts)
- [x] **T-C1** Em `consumidor.ts`: constantes (`DIAS_MAXIMOS_SESSAO_CONSUMIDOR`,
  `MESES_HISTORICO_CONSUMIDOR`, `MINHAS_RESERVAS_POR_PAGINA`, `MAX_MINHAS_RESERVAS_POR_PAGINA`,
  `MAX_RESERVAS_LIDAS_CONSUMIDOR`, `MAX_PAGINA_MINHAS_RESERVAS`), `SecaoMinhasReservas`,
  `ListarMinhasReservasQuery` (`.strict()`), `ReservaResumida` (`.strict()`),
  `MinhasReservasResponse`. Em `index.ts`: `AbrirMinhaReservaResponse` (usa `TokenOpaco`; **não** em
  `consumidor.ts`, ciclo de import). — aceite: build do pacote; tudo exportado pelo barril.
- [x] **T-C2** `ConfirmarReservaInput.email` com `.toLowerCase()`. — aceite: `" Ana@X.com "` →
  `"ana@x.com"`.
- [x] **T-C3** Testes: query recusa `pagina` 11, `porPagina` 51, `pagina` 0, `secao` inválida e
  **chave extra** (`email`, `tenantId`); aplica os padrões; `ReservaResumida` recusa
  `token`/`tenantId`/`consumidor` (strict); e-mail minúsculo. — invariante: superfície.

## api
- [x] **T-A1** Migration `20260925011631_0024_email_reserva_minusculo` (`migrate dev --create-only`,
  pasta renomeada para depois da 0023, SQL do D1) e `@@index([tenantId, consumidorEmail])` no
  schema. Parar o api dev server antes (Windows trava a engine). — aceite: `migrate diff` vazio;
  `/db-query` mostra 0 linhas com `consumidorEmail <> lower(btrim(...))`. — invariante: isolamento
  (índice começa por `tenantId`).
- [x] **T-A2** Teto absoluto (D5): `EntrarConsumidorService` grava `criadoEm: agora`;
  `LerSessaoConsumidorService` corta em 180 d e só renova se o novo `expiraEm` for maior. — aceite
  (relógio fixo, `criadoEm` derivado de `s.agora()`): 180 d → `null` mesmo com `expiraEm` futuro;
  renovação a 170 d → `expiraEm` = limite, não `+30 d`; no limite, nenhuma escrita nova; sessão nova
  segue renovando `+30 d`. — invariante: superfície.
- [x] **T-A3** `SairConsumidorService` encerra todas as sessões do consumidor no tenant (D7); a rota
  passa `req.consumidor.id`. — aceite: serviço — duas sessões do mesmo consumidor somem, a sessão de
  outro consumidor do mesmo tenant e a do mesmo e-mail em **outro** tenant ficam; `where` com
  `tenantId` e `consumidorId`. HTTP — depois do Sair na sessão A, a sessão B do mesmo consumidor
  recebe `401` na lista e `null` no `/consumidor/sessao`. — invariante: isolamento, superfície (S1).
- [x] **T-A4** `ListarMinhasReservasService` (D2). — aceite (testes de serviço com mocks que
  **filtram de verdade** por `tenantId`, `consumidorEmail`, `status`, `itens.some/every`):
  - só reservas do `tenantId` **e** do e-mail (outro tenant com o mesmo e-mail e outro e-mail no
    mesmo tenant ficam de fora); assert de que o `where` leva `tenantId` e `consumidorEmail`;
  - `hold` nunca aparece; `cancelada` aparece;
  - próximas: `fim > agora`, em andamento conta; ordem por início asc; anteriores: todas terminadas,
    corte de 12 meses, ordem desc; desempate por `id`;
  - carrinho de vários itens: início = o mais cedo, fim = o mais tarde, serviços em `ordem`,
    profissionais sem repetição, valor somado;
  - por seção, **duas leituras explícitas** (confirmadas com `take: 200`, depois canceladas só com as
    vagas que sobrarem — nunca `orderBy` por `status`, guard S7): 200 canceladas + 1 confirmada →
    a confirmada aparece;
  - paginação e `temMais`;
  - nomes lidos com `{ id: { in }, tenantId }`; saída validada por `MinhasReservasResponse`, com as
    chaves exatas da `ReservaResumida`. — invariante: isolamento, superfície.
- [x] **T-A5** `AbrirMinhaReservaService` (D3). — aceite: `{ token }` para a reserva do e-mail;
  `404 RESERVA_NOT_FOUND` idêntico para inexistente, outro tenant, outro e-mail, hold e fora do
  recorte (terminada há mais de 12 meses); `where` com `id`, `tenantId`, `consumidorEmail`.
  — invariante: isolamento.
- [x] **T-A6** `http/semCache.ts` (função nomeada) e as duas rotas (D4) em `publicRoutes.ts`:
  `semCache → comEntitlement → comSessaoConsumidor`, `401 CONSUMIDOR_SEM_SESSAO` antes do parse,
  e-mail só de `req.consumidor`. `semCache` também em `GET /consumidor/sessao` e
  `GET /reservas/token/:token` (primeiro da cadeia). Corrigir o comentário de `publicRoutes.ts:51`.
  — invariante: entitlement (portão padrão), superfície.
- [x] **T-A7** Gate: `ROTAS_COM_SESSAO` com as duas rotas (comentário da 0024); assert de ordem
  portão → leitor de sessão em todas as rotas com sessão (E1); assert de `semCache` nas rotas
  `GET /consumidor/reservas*`, `GET /consumidor/sessao` e `GET /reservas/token/:token` (guard N1;
  as duas últimas ganham o `semCache` na T-A6). — aceite: suíte verde; tirar uma rota da lista, inverter a ordem ou
  tirar o `semCache` quebra.
- [x] **T-A8** Testes HTTP (`minhasReservas.http.spec.ts`, cadeia real; `reserva.findMany/findFirst`,
  `servico/profissional.findMany` e a config mockados com implementação que filtra):
  - sem cookie → `401`; header `Cookie` **forjado** com a sessão de **outro** estabelecimento → `401`
    (exercita a comparação do `LerSessaoConsumidorService`, não o `path`);
  - reserva no tenant B com o **mesmo** e-mail não aparece na lista de A;
  - com sessão → `200`, corpo com chaves exatas `{ itens, temMais }`, e o token da reserva não
    aparece em lugar nenhum do JSON (busca textual);
  - `Cache-Control: no-store` em `200`, `400`, `401`, `402` e no `404 RESERVA_NOT_FOUND`;
  - query com `email=` de outra pessoa → `400` (strict), não muda o dono;
  - `pagina=11` / `porPagina=51` → `400`;
  - abrir: `200 { token }` só a própria; reserva de outro e-mail no mesmo tenant → `404`; `id` não
    uuid → `400`;
  - assinatura vencida **dentro da carve-out** → `402` nas duas (portão padrão, Q4); tenant suspenso
    → `404` do `withTenant`;
  - confirmar anônimo com `"Ana@X.com"`: espiar o `ConfirmarReservaService` e conferir que o `email`
    chega `"ana@x.com"` (C11). O "aparece na lista" fica no teste de serviço (T-A4).
  — invariante: as três.

## agendar
- [x] **T-G1** `lib/api/agendamento.ts`: `listarMinhasReservas` (query por `parse`) e
  `abrirMinhaReserva(slug, reservaId)` (parâmetro **chamado `reservaId`**, `uuid` +
  `encodeURIComponent`, resposta validada por `AbrirMinhaReservaResponse`). Spec: parâmetros
  inválidos não saem (adapter não chamado); id escapado; G1–G3 verdes. — endurecimento da superfície
  pública.
- [x] **T-G2** `lib/statusReserva.ts` (rótulo + classes da pílula, tirados do `ReservaTokenPage`) e
  `lib/minhasReservas.ts` (`resumoReserva`: dia, hora, serviços " + ", profissionais, valor;
  `juntarPaginas`: dedup por `id`) com spec (carrinho, profissional repetido, dia pelo offset do
  tenant, item repetido entre páginas).
- [x] **T-G3** Hooks (D6): `useMinhasReservas(slug, email, secao)` (infinite v5, `initialPageParam`,
  `getNextPageParam`, `staleTime: 30_000`, chave com o e-mail); `limparDadosDoConsumidor` chamado no
  `401` (dentro da `queryFn`), no `useSair` e — só os `removeQueries` — no `useEntrar`;
  `useAbrirMinhaReserva` (navega para o token; `401` limpa); `useCancelarReserva` invalida a lista;
  `CONSUMIDOR_SEM_SESSAO` no mapa de mensagens.
- [x] **T-G4** `MinhasReservasPage` + rota em `App.tsx` (D6): `402` → `AgendamentoIndisponivel`;
  outro erro → "Tentar novamente"; "Entre para ver" **só** com sessão `null` confirmada; seções com
  `h2`, "Ver mais", vazio por seção; item-botão com `aria-busy`/desabilitado em voo; erro em
  `role="alert"`; "Sair" no cabeçalho com confirmação. — aceite: typecheck, lint, build do `agendar`.
- [x] **T-G5** `AgendarPage`: link "Minhas reservas" na faixa **só sem carrinho e sem hold**; "Sair"
  com confirmação "Sair em todos os aparelhos?".
- [x] **T-G6** `src/minhasReservas.gate.spec.ts` (estrutural, D6): condição do link; `402` antes do
  "Entre"; e-mail na chave; `limparDadosDoConsumidor` em `useSair`/`useEntrar`/`queryFn`;
  invalidação no `useCancelarReserva`.

## docs
- [x] **T-D1** `apps/agendar/CLAUDE.md` (tela nova, link fora do carrinho, lista sem token, Sair de
  todos), `invariantes.md` (rotas com sessão, ordem portão → sessão), `glossario.md` ("Minhas
  reservas"; "Sair" encerra todos os aparelhos), `context-map.md` se couber.
- [x] **T-D2** `roadmap.md`: F-3b ▶ spec 0024; #106 absorvido; #107 parcial (sair de todos); #112
  absorvido; resíduos a partir do #114 (ver `critique.md` e `invariantes-guard.md`), incluindo rodar
  o backfill de novo depois do deploy (R4).

## Validação final (Definition of Done)
- [x] `pnpm build` (contracts/ui) e `pnpm typecheck` + `pnpm lint` sem novos erros
- [x] `pnpm --filter @aurea/api test` e os testes do `agendar` verdes (api 811, agendar 119, contracts 340)
- [x] Migration aplicada no banco de dev; `/db-query` confirma o backfill (11 com e-mail, 0 fora do padrão)
- [x] Fluxo manual (Augusto, validado em 2026-09-24; pediu o "← Minhas reservas" na tela da reserva e o visual iOS, entregues): entrar → Minhas reservas → abrir → cancelar → voltar e ver "Cancelada";
  reserva anônima antiga com o mesmo e-mail (com maiúsculas) aparece; Sair em um aparelho derruba o
  outro; o link some com carrinho montado
