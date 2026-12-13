# Crítica — [0026] Limitadores anônimos do núcleo por rede e reenvio sem oráculo

- Data: 2026-10-06 (rodada 1, sobre o rascunho; ajustes incorporados na rodada 2)
- Leitores: dois independentes, ambos na api — (L1) limitadores, gate e testes (#176); (L2) reenvio e varredura de
  oráculos (#177)
- **Veredito: GO com ajustes → ajustes incorporados (rodada 2). Confiança: alta.**
- Nenhuma premissa ❌; nenhum achado bloqueante.

## Achados e destino

| # | Sev. | Achado | Destino |
|---|---|---|---|
| L1-1 | MÉDIA | Regex do gate `chaveDoIp56?\b` não casa `chaveDoIp,` (o `?` vale só para o "6") | plan §5 / T8: nome a nome, `chaveDoIp\b` e `chaveDoIp56\b` |
| L1-2 | MÉDIA | Gate (a) não liga nome → chave → teto: um `…Agregado` com `chaveDoIp` nunca dispara e o /56 some calado | D5.1: `Agregado` ⇒ `chaveDoIp56` + `max: n * FATOR_AGREGADO_56` + mesma janela |
| L1-3 | MÉDIA | Gate (c) só olha 10 rotas nomeadas; rota anônima nova escapa (`POST /auth/logout` já existe sem limitador) | D5.3: enumera toda rota anônima dos três routers; lista fechada de 11 |
| L1-4 | BAIXA | Varredura (b) só casa `export const`; `const` local ou `rateLimit(opcoes)` escapa. `rateLimitCobranca` fica antes do `ensureAuthenticated` | D5.2: contagem de `\brateLimit\(`; cobrança ⇒ roadmap #189 |
| L1-5 | BAIXA | Justificativa do T5 meio errada: a rede já era zerada; o que quebra são os agregados e o `segundoFator` | plan (premissas) e T5 corrigidos |
| L1-6 | BAIXA | Critério do T2 (`grep` vazio) nunca fecha: specs históricas citam o caminho | T2: `grep` em `apps/api/src` |
| L1-7 | BAIXA | Comentário novo em `rateLimitPublico.ts` com o literal `rateLimit({` quebraria o gate do agendamento (conta 9) | D4 / T3 |
| L1-8 | BAIXA | Aviso D4 calado com `TRUST_PROXY=0`; texto sem o código `ERR_ERL_…`; a lib só valida a 1ª requisição | D4 / plan §1 / T3 |
| L1-9 | BAIXA | O D4 também emite aviso no agendamento (spies de `warn` do `pagamento.http.spec.ts` não contam — nada quebra) | D4 declara |
| L2-1 | MÉDIA | Trade-off do D6 falso: com o pendente vivo e 5 envios, `POST /onboarding` dá `429 LIMITE_DE_ENVIOS` e não limpa; cada reenvio empurra +24 h — ~4 cliques numa queda do Redis travam 24 h | D6: desfazer a rotação quando o e-mail não sai (falha ou `throttle`); E6a; T7(b)(c) |
| L2-2 | MÉDIA | Os moldes citados já vazam o e-mail: `console.warn(…, e)` imprime `cause` e `err.command.args` do ioredis (a chave tem o e-mail) | D6a: `semDestino` em `shared/infra/email/`, aplicado nos três; T7a |
| L2-3 | MÉDIA | D7 dizia procurar "tempo", mas o login (assinante e admin) tem oráculo de tempo pré-existente (sem `bcrypt` para usuário inexistente) | D7 restrita ao tipo do #177; roadmap #187 |
| L2-4 | BAIXA | `split(destino)` só pega a forma exata | D6a: regex escapada com `gi` |
| L2-5 | BAIXA | `update` pode dar `P2025` (500) só para quem tem pendente numa corrida | D6: `updateMany` condicional, `count 0` ⇒ silêncio |
| L2-6 | BAIXA | Sem registro de tarefas em voo no desligamento | D6 declara (igual ao esqueci-senha) |
| L2-7 | BAIXA | Redis pendurado não retém a promessa (prazos da 0025 e do SMTP) | premissa ✅ no plano |
| L2-8 | BAIXA | Testes do reenvio: restaurar canal compartilhado; `vi.spyOn` no `HoldStore` registrado | T7 |
| L2-9 | BAIXA | Painel: "o link acabou de sair" aparece também quando falhou (já era assim no throttle) | sem ação; com o desfazer, o link anterior segue valendo |

## Dimensões

- **Produto:** resolve #176 (o /64 e o /56 contam como um cliente) e #177 (resposta igual em todo desfecho, inclusive
  no tempo); o desfazer evita que o conserto piore a vida de quem realmente reenvia durante uma queda.
- **Direção cross-app:** só api; nenhum contrato muda; painel trata `429`/`202` genericamente
  (`VerifiqueEmailPage.tsx:37-44`).
- **Invariantes:** ver `invariantes-guard.md` (GO / GO / GO com ajustes, incorporados).
- **Padrões:** forma explícita dos limitadores igual à do `rateLimitPublico.ts`; gate no molde do
  `publicRoutes.gate.spec.ts`; envio disparado no molde do `AvisarSenhaAlteradaService`.
- **Escopo:** os achados pré-existentes (#186–#189) ficam fora e vão ao roadmap; a única extensão aceita é o
  `semDestino` nos dois moldes (mesmo defeito do log, três linhas).
- **Tasks ↔ plano:** T1–T9 cobrem D1–D8; cada decisão tem um teste que fica vermelho sem ela.
- **Rollback:** reverter o merge; nada persistente muda de formato (E4).
