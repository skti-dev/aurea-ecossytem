# Critique — [0028] Login sem oráculo de tempo

- Data: 2026-10-07 (rodada 1, sobre spec/plan/tasks em rascunho)
- Leitor adversarial: api (+ contracts e painel para o #200)
- **Veredito: GO com ajustes** — confiança **alta**. Nenhum bloqueante.

## Premissas conferidas (todas ✅)

`bcryptjs@2.4.3` com `getRounds` (`dist/bcrypt.js:324`); todo `bcrypt.hash` de produção com custo 10
(`IniciarCadastroService.ts:24,166`, `RedefinirSenhaService.ts:15,126`, `TrocarSenhaService.ts:32,140`,
`scripts/admin.ts:37,95,129`, `prisma/seed.ts:78`), nenhum `hashSync` fora de spec; `AuditoriaAdmin.adminId` sem
`@relation`; `falhasTotp`/`bloqueadoAte` só no segundo fator; `server.ts` não é importado por teste
(`desligamento.gate.spec.ts:86` só o lê como texto); nenhum `vi.mock("bcryptjs")`; linhas citadas corretas; nada por
conta roda antes dos serviços (`exigeConfiguracaoAdmin` só lê env; middlewares globais `app.ts:40-88`); o código
proposto mantém os caminhos felizes e as linhas de auditoria; o #200 é real (`LoginInput` sem `trim`/minúsculas,
`apps/painel/src/lib/api/auth.ts:5` manda cru). D7 e D8 bem justificados.

## Achados

| # | Severidade | Achado | Ajuste |
|---|---|---|---|
| A1 | ajuste | O `include: { tenant: true }` (`AutenticarAssinanteService.ts:35-38`) faz um **segundo SELECT** só quando o usuário existe (Prisma 5.20 sem `relationJoins`) — a própria tabela mostra 1,4 × 2,0 ms. D6 diz "microssegundos": falso no assinante | igualar (ler o tenant sempre) ou declarar resíduo |
| A2 | ajuste | E1 "em todos, `getRounds === BCRYPT_CUSTO`" falha com a fixture de custo 8 (`AutenticarAssinanteService.spec.ts:18`) e testa a fixture, não o código | restringir ao ramo do fictício (+ E4) |
| A3 | ajuste | E6(ii) contradiz a si mesma: `senha.ts` declara e usa a constante sem importá-la | exceção explícita para `senha.ts` |
| A4 | ajuste | E6(i) precisa tirar comentários antes de contar `bcrypt.compare(` (o docstring vai ganhar o parágrafo do tempo); ancorar o `hashFicticio()` na chamada, não no import | `semComentarios` (`senhaAlterada.gate.spec.ts:46`) |
| A5 | nota | `senha.ts` não pode mencionar `senhaHash` (lista fechada do G1 de `senhaAlterada.gate.spec.ts:36-58`) | citar nos riscos |
| A6 | nota | `import { hash } from "bcryptjs"` escaparia do E6(ii) | afirmar que todo import de `bcryptjs` em `src/` é `import bcrypt from "bcryptjs"` |
| A7 | nota | `tenant: null` não acontece em produção (relação obrigatória, cascade) | manter o teste como defensivo, sem chamá-lo de ramo real |
| A8 | nota | `admin.http.spec.ts:183` usa hash malformado (não 60 caracteres) — o bcryptjs devolve `false` na hora (`dist/bcrypt.js:289`) | o HTTP novo usa hashes reais de custo 10 |
| A9 | nota | T9/E8 não dizem onde fica o script de medição | dizer |
| A10 | nota | a varredura é do núcleo; o código de acesso do consumidor (`codigoAcesso.ts`, HMAC + `timingSafeEqual`) não foi revisto | mencionar |

## Dimensões

- **Produto:** resolve — o oráculo de ~70 ms some nos dois logins; com A1, também o round-trip do tenant.
- **Direção cross-app:** só api; sem contrato. Coerente.
- **Invariantes:** ver `invariantes-guard.md` (GO com ajustes).
- **Padrões:** `shared/infra/cripto/` já existe (`cifraSimetrica.ts`); serviço único, PT-BR, gate no molde dos outros.
- **Escopo / tasks↔plano / rollback:** coerentes; rollback é um revert.
