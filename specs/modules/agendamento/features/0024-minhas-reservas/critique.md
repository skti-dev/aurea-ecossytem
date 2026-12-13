# Crítica — [0024] Minhas reservas

- Data: 2026-09-24
- Leitores: api + contracts, agendar + produto (independentes, mandato de falsificar)
- **Veredito: GO com ajustes** · confiança **alta** (api ~85%, agendar ~80%). Dois bloqueantes na
  leitura do `agendar` (#G1, #G2), ambos corrigidos no plano e nas tasks antes do gate. Nenhum achado
  atinge as 3 invariantes; a superfície foi tratada no `invariantes-guard.md`.

## Leitor da api + contracts

Todas as premissas da tabela do plano conferem no código (único escritor de `consumidorEmail`,
token em claro, hold sem e-mail, `withTenant` com 404 no suspenso, nome do índice no padrão do
Prisma, `errorHandler` preserva cabeçalhos, container resolve `@injectable()` sem registro, rotas
novas não colidem, os outros specs de exposição não percorrem o stack do router,
`toLowerCase` não quebra testes existentes).

| # | Achado | Tratamento |
|---|---|---|
| A1 | Ciclo de import certo: `index.ts:902` reexporta `consumidor.ts`; `AbrirMinhaReservaResponse` com `TokenOpaco` em `consumidor.ts` daria TDZ no bundle | Contrato: a resposta mora em `index.ts` (T-C1) |
| A2 | `criadoEm` da sessão vem do `@default(now())`, não do `Relogio`: o teste do teto oscila com a data real | D5: `EntrarConsumidorService` grava `criadoEm: agora`; T-A2 |
| A3 | Um `take: 200` para as duas seções: histórico grande tira as futuras antigas da lista | D2: uma consulta por seção (`some`/`every` em `itens`), teto próprio; R5 reescrito |
| A4 | Ordem não determinística na fronteira do `take` e nas Anteriores | D2: `orderBy` com `id` e desempate por `id` nas duas seções |
| A5 | O `prismaConsumidorFake` não cobre `Reserva`; o HTTP atual espia o `ConfirmarReservaService` | T-A8: mocks que filtram; o "aparece na lista" fica no teste de serviço; premissa ⚠️ no plano |
| N6 | `--create-only` usa o UTC da hora: a pasta ordenaria antes da 0023 | Pasta `20260925000000_…` (T-A1) |
| N7 | `no-store` não cobre as respostas do middleware | D4: `semCache` antes do portão (também S3 do guard) |
| N8 | No teto de 180 d, a renovação continuaria gravando todo dia | D5: só grava se o novo `expiraEm` for maior |
| N9 | `.strict()` na query dá 400 a parâmetro acrescentado por proxy | Aceito: o `agendar` controla os parâmetros |
| N10 | O "abrir" não aplicava o recorte de 12 meses | D3: mesmo recorte (também S4 do guard) |
| N11 | Comentário de `publicRoutes.ts:51` cita um spec que não existe | T-A6 corrige |

## Leitor do agendar + produto

| # | Achado | Tratamento |
|---|---|---|
| **G1** | **Bloqueante.** C13 não era entregue: `/consumidor/sessao` está no portão padrão; com 402 a página caía em "Entre para ver", e a lista (desabilitada) nunca mostrava o 402 | D6: `ENTITLEMENT_REQUIRED` → `AgendamentoIndisponivel`; outro erro → "Tentar novamente"; "Entre" só com `null` confirmado. C13 reescrito; T-G4, T-G6 |
| **G2** | **Bloqueante.** O link na faixa aparece no passo "dados" e navega: perde carrinho e hold, e o próprio hold bloqueia o horário (A2 da 0023, pior) | C1 e D6: link só sem carrinho e sem hold; T-G5, T-G6 |
| G3 | Cache da lista sem o dono na chave; 401 e entrar não limpavam | Chave com e-mail; `limparDadosDoConsumidor` no Sair, no 401 e no Entrar (T-G3) |
| G4 | react-query v5: sem `onError` em query e `initialPageParam` obrigatório | D6: tratamento na `queryFn`; `initialPageParam: 1` |
| G5 | Refetch de todas as páginas no foco contra os 60/min do IP | `staleTime: 30_000`; invalidação no cancelar |
| G6 | Tokens abertos ficam no histórico e no cache `["reserva", slug]` depois do Sair | `removeQueries(["reserva", slug])`; R6 registra o histórico |
| G7 | G3 só pega variáveis chamadas `token`/`reservaId` | Parâmetro chamado `reservaId`; resposta validada |
| G8 | Formatação, extração do status e rota conferem | — |
| G9 | Invalidação no cancelar alcança a lista | Mantida (obrigatória com `staleTime`) |
| G10 | UI do "abrir" sub-especificada; vazio por seção; Sair ausente na lista | D6 e C7; T-G4 |
| G11 | Reserva pode mudar de seção entre páginas (duplicata) | `juntarPaginas` com dedup (T-G2) |
| G12 | Sem testes de comportamento no `agendar` | `minhasReservas.gate.spec.ts` estrutural (T-G6) |
| G13 | Produto: Q1–Q4 cobertos | — |

## Resíduos para o roadmap (a partir do #114)

Consolidados com os do guard na T-D2 (nenhuma branch aberta além de `staging`).
