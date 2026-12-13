# Plano — [0028] Login sem oráculo de tempo

## Design técnico

### `shared/infra/cripto/senha.ts` (novo)

```ts
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";

/** Custo de todo hash de senha do sistema. ⚠️ Mudar pede spec com rehash no login (core/0028, D4). */
export const BCRYPT_CUSTO = 10;

let emVoo: Promise<string> | undefined;

/** Hash bcrypt válido, de custo BCRYPT_CUSTO, de uma senha aleatória que ninguém conhece. Um por processo. */
export function hashFicticio(): Promise<string> {
  emVoo ??= bcrypt.hash(randomBytes(32).toString("base64url"), BCRYPT_CUSTO).catch((erro) => {
    emVoo = undefined;
    throw erro;
  });
  return emVoo;
}

/** Chamado no boot: a primeira sonda não paga hash + compare. */
export function preaquecerHashFicticio(): void {
  hashFicticio().catch((e) => console.warn("[senha] falha ao preaquecer o hash fictício", e));
}
```

Mais um `__reiniciarHashFicticioParaTeste()`? **Não** — o teste de memoização usa `vi.resetModules()` + import
dinâmico, sem exportar nada só para teste.

### `AutenticarAssinanteService.execute`

```ts
const TENANT_INEXISTENTE = "00000000-0000-0000-0000-000000000000"; // nível do módulo

const ficticio = await hashFicticio();
const user = await this.prisma.user.findUnique({ where: { email } });
// D2a: o tenant é lido em TODO ramo — o `include` fazia um 2º SELECT só com usuário existente.
const tenant = await this.prisma.tenant.findUnique({ where: { id: user?.tenantId ?? TENANT_INEXISTENTE } });
// O compare roda em TODO ramo (core/0028) — o tempo não pode dizer se o e-mail tem conta.
const senhaConfere = await bcrypt.compare(senha, user?.senhaHash ?? ficticio);
if (!user || !tenant || tenant.status !== "ativo" || !senhaConfere) throw credenciaisInvalidas;
```

O resto (emitir token, saída) inalterado: `emitirTokenSessao(user, tenant)` já recebe os dois separados
(`emitirTokenSessao.ts:20`). O TS estreita `user` e `tenant` depois do `if`.

### `AutenticarAdminService.execute`

```ts
const ficticio = await hashFicticio();
const admin = await this.prisma.platformAdmin.findUnique({ where: { email } });
const senhaConfere = await bcrypt.compare(senha, admin?.senhaHash ?? ficticio);
if (!admin || !admin.ativo || !senhaConfere) {
  await this.auditoria.registrar({ adminId: admin?.id ?? null, adminEmail: email, acao: "admin.login", resultado: "recusado", ip });
  throw credenciaisInvalidas;
}
```

Os dois blocos de auditoria viram um, com exatamente o `adminId` de hoje em cada ramo. O comentário CR1 fica. O
docstring da classe ganha o parágrafo do tempo.

### `server.ts`

`preaquecerHashFicticio()` logo depois dos imports/antes do `listen`.

### `BCRYPT_CUSTO` único

`IniciarCadastroService.ts:24`, `RedefinirSenhaService.ts:15`, `TrocarSenhaService.ts:32`: apagam a constante local e
importam de `shared/infra/cripto/senha`. `scripts/admin.ts` e `prisma/seed.ts` ficam (autônomos) — o gate amarra.

## Mudanças no contrato (@aurea/contracts)

Nenhuma.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Inalterado: o tenant do login vem da conta do e-mail; o token é emitido só no caminho `user && tenant ativo && senhaConfere`. O fictício não tem tenant e nunca alcança `emitirTokenSessao` | `AutenticarAssinanteService.ts:53` (emissão depois do único desvio); D2 |
| Entitlement | Não se aplica: login é rota de conta (`invariantes.md` §2, "Rotas de CONTA ficam fora do portão") | — |
| Superfície pública endurecida | Fecha o oráculo de tempo nas duas rotas anônimas de login; nenhum teto/limitador/rota muda; a lista fechada do `limitadoresAnonimos.gate` fica igual; a auditoria do admin grava a tentativa com e-mail inexistente (CR1) | D1–D6; E2, E3, E6, E7; `core/auth/routes.ts:62`, `core/admin/routes.ts:80` (montagem intocada) |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| Todos os hashes reais têm custo 10 | ✅ | código (4 `bcrypt.hash` + seed com 10); `git log -S "bcrypt.hash"` — outros custos só em `*.spec.ts`; banco local: 5 hashes, todos `$2a$10$` |
| `bcryptjs` expõe `getRounds` | ✅ | `bcryptjs@2.4.3` (`package.json:37`), `bcrypt.getRounds(hash)` |
| `bcrypt.compare` contra hash válido de custo 10 custa o mesmo que contra outro de custo 10 | ✅ | o custo é o número de rodadas, lido do hash; medido: senha errada 74,7 ms (assinante) / 75,6 ms (admin) |
| A auditoria do admin roda nos dois ramos de falha hoje | ✅ | `AutenticarAdminService.ts:65,76` |
| `AuditoriaAdmin.adminId` sem FK | ✅ | `schema.prisma` modelo `AuditoriaAdmin`: `adminId String?`, sem `@relation` |
| Bloqueio por conta não toca o passo da senha | ✅ | `contaDoDesafio.ts:50-147` só é chamado pelos três serviços do segundo fator; `adminRateLimiter.ts:11-17` |
| As rotas do segundo fator exigem `desafioToken` emitido só depois do `compare` certo | ✅ | `contaDoDesafio.ts:21-37`, `tokenAdmin.ts:67-86`, `AutenticarAdminService.ts:87` |
| `server.ts` é o boot do processo e não roda nos testes HTTP | ✅ | testes usam `createApp` (`app.ts`); `server.ts:38` faz o `listen` |
| Nenhum gate existente lista quem chama `bcrypt` | ✅ | `cadastroPendente.gate.spec.ts` olha `bcrypt.compare(` só dentro do `ConfirmarCadastroService` (não tocado); vizinho: a lista de quem menciona `senhaHash` (`senhaAlterada.gate.spec.ts:36-58`) — `senha.ts` não menciona |
| O `include: { tenant: true }` vira 2º SELECT só com usuário existente | ✅ (motivo do D2a) | Prisma 5.20 sem `previewFeatures = ["relationJoins"]` (`schema.prisma:6-8`); medido 1,4 × 2,0 ms |
| Nenhum `Tenant.id` é o UUID nulo | ✅ | `Tenant.id @default(uuid())` (v4 aleatório) |

## Arquivos por app (criar/alterar)

### api
- **novo** `src/shared/infra/cripto/senha.ts` + `senha.spec.ts` (E4)
- `src/core/auth/services/AutenticarAssinanteService.ts` + `.spec.ts` (E1)
- `src/core/admin/services/auth/AutenticarAdminService.ts` + **novo** `AutenticarAdminService.spec.ts` (E1, E3)
- `src/server.ts` (E5)
- `src/core/onboarding/services/IniciarCadastroService.ts`, `src/core/auth/services/RedefinirSenhaService.ts`,
  `src/core/auth/services/TrocarSenhaService.ts` (import do `BCRYPT_CUSTO`)
- **novo** `src/core/auth/loginSemOraculo.http.spec.ts` (E2 — os dois logins, fake do Prisma)
- **novo** `src/core/auth/senhaSemOraculo.gate.spec.ts` (E5, E6)

### painel / agendar / contracts
Nada.

### docs
- `specs/system/invariantes.md` §3: uma linha "os dois logins fazem o mesmo trabalho caro em todo ramo (bcrypt contra
  hash fictício, leituras iguais), travado por `senhaSemOraculo.gate.spec.ts`" — **sem** prometer tempo constante à
  superfície inteira: nomeia os resíduos #198/#199, e a linha do `/onboarding/reenviar` ganha "a resposta é igual; o
  relógio ainda difere em ~1,5 ms (#199)" (G3)
- `specs/system/roadmap.md` (#187 ▶; seção AX com #198–#200)
- `notas-implementacao.md` (medição depois)

## Ordem de execução

api: `senha.ts` + testes → os três serviços com o import → assinante → admin → `server.ts` → HTTP → gate → suíte
inteira + typecheck + lint → medição real → docs.

## Riscos / rollback

- **R1 — Mock de `bcryptjs`:** conferido, nenhum `vi.mock("bcryptjs")`; o único `spyOn(bcrypt, "hash")
  .mockImplementation` (`onboarding.http.spec.ts:733`) não passa por login. Risco praticamente nulo.
- **R1b — Fakes do Prisma nos HTTP que passam pelo login** precisam de `tenant.findUnique` (D2a) — mudança de
  fixture, não de asserção (E7).
- **R1c — `senha.ts` não menciona `senhaHash`** em código: a lista fechada do G1 de `senhaAlterada.gate.spec.ts:36-58`
  quebraria (A5).
- **R2 — Custo por teste:** cada arquivo de teste que exercita um login paga um `bcrypt.hash` de custo 10 (~70 ms) uma
  vez por processo do vitest. Aceito.
- **R3 — CPU:** D6 — não é capacidade nova.
- **Rollback:** reverter o commit; sem migration, sem contrato, sem dado.
