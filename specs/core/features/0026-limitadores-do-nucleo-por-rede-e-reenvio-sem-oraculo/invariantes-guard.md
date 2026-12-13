# invariantes-guard — [0026] (planejamento, rodada 1; ajustes incorporados na rodada 2)

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** |
| 2. Entitlement | **GO** |
| 3. Superfície pública endurecida | **GO com ajustes** (G1, G2, G4–G7) → **incorporados** |

Nenhum cenário de violação criado ou permitido pelo plano. O G3 é pré-existente, grave e fora do escopo: roadmap #186.

## 1. Isolamento — GO

- O agregado é montado **na rota**, não por `use`: `exigeConfiguracaoAdmin` segue `camadas[0]`
  (`core/admin/routes.ts:60`), `ensureAdmin` segue depois das 4 anônimas (`:113`); `routes.gate.spec.ts:186-209`
  compara assinaturas e nomes, não contagem.
- A trilha do admin segue com o IP real: `ipDe(req.ip)` (`routes.ts:63`) intocado; `chaveDoIp` e o `conferirProxy` só
  leem `req`.

## 2. Entitlement — GO

- O agendamento só troca imports (`rateLimitPublico.ts:2`, `publicRoutes.ts:34`, `pagamento.http.spec.ts:98`); o
  `publicRoutes.gate.spec.ts:251,281` lê arquivos que não se movem.
- `hashIpAgrupado` (chaves persistentes do hold) com saída travada pelo T1; o aviso do proxy só faz `console.warn`.

## 3. Superfície — GO com ajustes

| # | Sev. | Cenário | Destino |
|---|---|---|---|
| G1 | MÉDIA | Gate contornável: rota anônima nova com só o de rede, ou sem limitador; `const` sem `export`; `rateLimit(opcoes)` | D5 reescrito (nome→chave→teto, contagem de `\brateLimit\(`, toda rota anônima numa lista fechada, todo `resetKey` conhecido) |
| G2 | BAIXA | `Promise.resolve().then` roda antes da continuação do `await` do controller: montagem do e-mail e parte síncrona do envio ainda antes do `202`, só com pendente | D6: `setImmediate` envolvendo o encadeamento |
| G3 | **ALTA (pré-existente)** | Tomada de conta: o atacante refaz `POST /onboarding` com o e-mail da vítima e outra senha; o `upsert` sobrescreve `senhaHash` (`IniciarCadastroService.ts:102-121`); a vítima confirma e a conta nasce com a senha do atacante (`ConfirmarCadastroService.ts:106`). Também: o `429` do cadastro revela pendente com o Redis no ar | **Fora do escopo** — roadmap #186 (prioritário) e #188; D7 corrigida |
| G4 | BAIXA | `split(destino)` só pega a forma exata | D6a: regex escapada `gi` |
| G5 | BAIXA | `P2025` numa corrida ⇒ `500` só com pendente | D6: `updateMany` condicional + `try/catch` |
| G6 | BAIXA | DoS pelo /56: atacante com ≥4 /64 no /56 da vítima trava login/cadastro da vizinhança 15 min / 1 h | R1 ampliado; aceito como na 0036 (D1) |
| G7 | BAIXA | Aviso calado com `TRUST_PROXY=0` | D4: `!confia` |

**Sem achado:** chave nova não separa o que era junto (zona, caixa e zeros normalizados; mapeado junta ao IPv4;
`undefined` ⇒ `"desconhecido"` como antes); cabeçalhos `RateLimit-*` do reenvio idênticos com e sem pendente; memória
sob rajada limitada (`commandTimeout` 1 s/`socketTimeout` 3 s do hold, SMTP 10 s, 1 envio/60 s e 5 no total por
pendente); `/health`, `/auth/logout` e webhooks não são oráculos.
