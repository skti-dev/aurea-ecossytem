# invariantes-guard — [0028] Login sem oráculo de tempo

- Data: 2026-10-07 (rodada 1, sobre o plano)
- **Veredito geral: GO com ajustes.** Nenhum cenário de violação construído.

## 1. Isolamento por tenant — GO

- Todo caminho que não é o feliz lança antes de `emitirTokenSessao` (`AutenticarAssinanteService.ts:53`); acertar a
  senha fictícia (256 bits de `randomBytes`) ainda cai em `!user`/`!admin` ⇒ 401.
- `conta?.senhaHash ?? ficticio` não compara contra o hash de outra conta: `findUnique` por `email @unique`
  (`schema.prisma:63,689`), `senhaHash` não-nulo (`:64,692`) — o `??` só cai sem linha.
- O estreitamento do TS se sustenta (`tenant` é `const`); o tenant continua vindo da conta achada pelo e-mail.

## 2. Entitlement — GO

Nenhum dos logins monta `ensureEntitlement`, e a montagem não muda (`core/auth/routes.ts:62`,
`core/admin/routes.ts:80`). Rotas de conta (`invariantes.md` §2).

## 3. Superfície pública endurecida — GO com ajustes

Conferido antes da resposta, por ramo: `exigeConfiguracaoAdmin` só lê env; limitadores sem
`skipFailedRequests`/`store:` contam todo ramo igual (`authRateLimiter.ts:23-39`, `adminRateLimiter.ts:39-55`); zod
antes do serviço; um só `AppError`; auditoria `null × id` sem FK, `registrar` nunca lança — microssegundos;
`hashFicticio` aguardado antes do `findUnique` — custo da primeira chamada e rejeição (500) iguais em todo ramo; o
`compare` do bcryptjs não depende de acertar (`safeStringCompare`). Nenhum teto afrouxa; a CR1 fica; o bloqueio do
segundo fator não é tocado. Varredura completa (lista fechada `limitadoresAnonimos.gate.spec.ts:134-149` + logout +
webhooks; montagens `shared/http/routes.ts:19-63`). #198/#199: resíduo aceitável — a invariante 3 não exige tempo
constante; mas o #199 revela pendente, que a 0027 quis esconder.

## Ajustes

| # | Severidade | Ajuste |
|---|---|---|
| G1 | média | O `include: { tenant: true }` faz +1 SELECT só com usuário existente (~0,6 ms local; um round-trip ao banco em produção). D6 diz "microssegundos" — falso no assinante. Melhor igualar: sem `include`, `tenant.findUnique({ where: { id: user?.tenantId ?? <UUID zero> } })` sempre, e travar no gate |
| G2 | baixa | D6 sobre CPU: no admin, o bcrypt passa a ser alcançável sem pré-requisito (antes exigia saber o e-mail de um admin ativo) — de 10 bcrypt/15 min por /64 (com conta) para 15 (sem nada). Aceito pelos tetos, não por "não é novo" |
| G3 | baixa | A linha nova do `invariantes.md` §3 não pode dizer "sem oráculo de tempo" para a superfície inteira: nomear #198/#199, e corrigir a linha do reenviar ("202 igual" vale para a resposta, não para o relógio) |
| G4 | baixa | E6: entre a leitura e o `compare`, proibir também `if` e qualquer `await` que não seja a leitura — `if (!user) await auditoria…` seria um desvio de tempo sem `throw` |
| G5 | info | D1: o que garante é o `await hashFicticio()` antes do `findUnique` (E6), não o preaquecimento — que só corta latência |
| G6 | info | Afirmar o formato de 60 caracteres no hash comparado do ramo fictício: o bcryptjs pula o trabalho com hash de outro tamanho (`index.js:266,289`) |
