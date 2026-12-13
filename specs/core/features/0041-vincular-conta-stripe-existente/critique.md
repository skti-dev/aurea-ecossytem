# Crítica — [0041] Vincular a conta Stripe que o lojista já tem

- Data: 2026-11-13
- Leitores: api + contracts, painel (independentes, com mandato de falsificar). O agendar não é afetado.
- **Veredito: GO com ajustes** — confiança **média-alta** (as premissas de comportamento do Stripe que a documentação
  não cobre viraram o R2, conferido no modo de teste antes de liberar). Todos os ajustes procedentes entraram no
  `plan.md` (**Emendas E1–E20**), na `spec.md` (C7, C9, C10, C12–C12c, C14, R2, R6–R10) e no `tasks.md`.

## Premissas
✅ stripe-node 22.5 tem `oauth.authorizeUrl` (local; precisa de `client_id` explícito), `oauth.token` (aceita
`maxNetworkRetries`/`timeout` por chamada) e `oauth.deauthorize`; `StripeInvalidGrantError` cobre código usado, vencido
ou de modo trocado; `state` base64url de 43 caracteres cabe no contrato; a tabela de sessões é
`agendamento_sessoes_pagamento` (backfill viável); gates viáveis (rotas e pilhas exatas, `sessaoEsperada`, escritores com
padrão próprio para a tabela nova, G5 sem conflito); o webhook já trata `deauthorized`; a rota nova do painel não
colide e acende a aba; StrictMode + `replaceState` + guarda por ref seguem o padrão de `RedefinirSenhaPage`.

❌ que caíram e foram corrigidas:
- **`livemode` por `startsWith("sk_live_")`** cortaria todo vínculo em produção com a chave restrita `rk_live_` ⇒ E9.
- **"Sem retry" com `maxNetworkRetries: 0`**: o SDK repete num `ECONNRESET` ⇒ texto do C7 e R7.
- **"Única leitura por `stripeContaId` fora do webhook"**: o `ReconciliarPagamentosService` também lê ⇒ E8 (texto).

## Achados e o que foi feito
| # | Sev. | Achado | Ajuste |
|---|---|---|---|
| A1 | alta | `livemode` com `rk_live_` | `chaveDeProducao` movido para `shared/infra/stripe` (E9); R2 confere a permissão da `rk_` no OAuth |
| A2 | alta | `semAcessoDesde` sozinho deixava trocar uma conta que cobrou | regra E1 (só desconectada ou nunca cobrou) |
| M1 | média | retry implícito do SDK | C7, R7, E11 |
| M2 | média | todo `P2002` virava `CONTA_STRIPE_EM_USO` | E6 (por alvo) |
| M3 | média | carimbo: `reconectar` não zerava; troca para a mesma conta zerava; escrita não atômica | E3, E4 |
| M4 | média | a própria conta criada autorizada por OAuth virava "vinculada" | E4 (mesma conta mantém a origem) |
| M5 | média | `CONTA_VINCULADA` só no começo do `resolverConta` | E14 |
| M6 | média | `deauthorized` atrasado derrubando conta revinculada | E5 (`vinculadaEm`) |
| M7 | média | erro de banco depois do token sem tratamento | E7, R6 |
| B1–B8 | baixa | órfã = sem linha viva; rate-limit; desvio do `tokenOpaco`; URL https em produção; tipo do erro; backfill parcial; autorização sem troca | E8, E13, E15, E10, E12, R9, R2 |
| P-M1 | média | remonte por troca de sessão com o POST em voo dessincroniza a URL | E16 |
| P-M2 | média | página sem parâmetros (F5 depois do sucesso) mostraria erro | E17 |
| P-M3 | média | flag de cancelamento no cleanup trava no StrictMode | E16 |
| P-M4 | média | `abrir_stripe` sem tratamento viraria POST; link duplicado | E18 |
| P-M5 | média | trocar a conta criada sem confirmação | E19 |
| P-M6 | média | fixtures `.strict()` quebram o typecheck | E20 |
| P-B1–B6 | baixa | rótulos, botões no celular, reconsulta curta, guarda testável, época, 429 leigo | E17, E18, E20, E13 |

## Dimensões
- **Produto:** resolve o #132 para quem já vende pelo Stripe; o caminho de criar continua igual. A recomendação do
  Stripe contra o OAuth é decisão aceita pelo Augusto (R1).
- **Direção cross-app:** contracts → api → painel, coerente; a porta E2 mantém o core sem importar o módulo.
- **Invariantes:** ver `invariantes-guard.md`.
- **Escopo / tasks↔plano / rollback:** coerentes; migration aditiva; sem `STRIPE_CONNECT_CLIENT_ID` nada muda.
