# Notas de implementação — [0028]

## Medição real (E8, T9) — fora da suíte

Serviços reais contra o Postgres local (Docker, `aurea-db`), dentro de uma transação **desfeita no fim** (nada fica
gravado; o admin inativo é criado dentro dela). 5 amostras de aquecimento, depois N intercaladas por ramo
(`hrtime` em volta do `execute`). Windows 10, Node do repo, `bcryptjs@2.4.3`.

**Antes** (`staging`, `0b3d2ea`), N = 40:

| Ramo | Mediana | p10 | p90 |
|---|---|---|---|
| assinante — e-mail inexistente | 1,4 ms | 1,3 | 1,8 |
| assinante — tenant suspenso | 2,0 ms | 1,9 | 3,2 |
| assinante — senha errada | 74,7 ms | 73,0 | 88,6 |
| admin — e-mail inexistente | 3,2 ms | 2,9 | 4,3 |
| admin — inativo | 3,1 ms | 2,9 | 3,8 |
| admin — senha errada | 75,6 ms | 74,6 | 91,8 |

**Depois** (`f247488`), N = 60:

| Ramo | Mediana | p10 | p90 |
|---|---|---|---|
| assinante — e-mail inexistente | 75,6 ms | 74,1 | 80,3 |
| assinante — tenant suspenso | 75,7 ms | 74,4 | 80,7 |
| assinante — senha errada | 75,5 ms | 74,5 | 88,0 |
| admin — e-mail inexistente | 75,9 ms | 74,9 | 89,4 |
| admin — inativo | 76,4 ms | 74,8 | 97,0 |
| admin — senha errada | 76,0 ms | 74,6 | 85,7 |

As medianas de cada login ficam a menos de 0,5 ms umas das outras (critério do E8: ~2 ms), com p10 sobrepostos. A
auditoria `adminId: null × id` (D5) não aparece acima do ruído. O que sobra é o D6: o índice achar ou não a linha.

Os números do esqueci-senha e do reenvio (D8, #198/#199) saíram de um segundo script no mesmo molde, que não vai
transcrito aqui (menciona `cadastroPendente` e cairia na lista fechada do `cadastroPendente.gate` se alguém o copiasse
para `src/` ou `scripts/`).

O script do login **não é commitado** (cria `platformAdmin` e cairia nas listas fechadas dos gates se morasse em
`scripts/`). Para repetir: salvar como `apps/api/medir-tmp.ts`, `N=60 npx tsx medir-tmp.ts` dentro de `apps/api` (lê o
`DATABASE_URL` do `.env`) e apagar depois.

```ts
import "reflect-metadata";
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { AutenticarAssinanteService } from "./src/core/auth/services/AutenticarAssinanteService";
import { AutenticarAdminService } from "./src/core/admin/services/auth/AutenticarAdminService";
import { RegistrarAuditoriaService } from "./src/core/admin/services/RegistrarAuditoriaService";

const N = Number(process.env.N ?? 40);
const prisma = new PrismaClient();

async function tempo(fn: () => Promise<unknown>): Promise<number> {
  const t0 = process.hrtime.bigint();
  try { await fn(); } catch { /* 401 esperado */ }
  return Number(process.hrtime.bigint() - t0) / 1e6;
}
function resumo(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.floor(p * (s.length - 1))];
  return `mediana ${q(0.5).toFixed(1)} ms  p10 ${q(0.1).toFixed(1)}  p90 ${q(0.9).toFixed(1)}`;
}

async function main() {
  await prisma.$transaction(async (tx) => {
    const t = tx as unknown as PrismaClient;
    const adminAtivo = await t.platformAdmin.findFirst({ where: { ativo: true } });
    await t.platformAdmin.create({
      data: { email: "inativo.medicao@x.local", nome: "x", senhaHash: await bcrypt.hash("qualquer", 10), senhaAlteradaEm: new Date(), ativo: false }
    });
    const ass = new AutenticarAssinanteService(t);
    const adm = new AutenticarAdminService(t, new RegistrarAuditoriaService(t));
    const ramos: Record<string, () => Promise<unknown>> = {
      "assinante inexistente": () => ass.execute({ email: "nao.existe@x.local", senha: "errada123" }),
      "assinante tenant suspenso": () => ass.execute({ email: "teste@ze.com", senha: "errada123" }),
      "assinante senha errada": () => ass.execute({ email: "owner@demo.local", senha: "errada123" }),
      "admin inexistente": () => adm.execute({ email: "nao.existe@x.local", senha: "errada123", ip: "1.2.3.4" }),
      "admin inativo": () => adm.execute({ email: "inativo.medicao@x.local", senha: "errada123", ip: "1.2.3.4" }),
      "admin senha errada": () => adm.execute({ email: adminAtivo!.email, senha: "errada123", ip: "1.2.3.4" })
    };
    const res: Record<string, number[]> = Object.fromEntries(Object.keys(ramos).map((k) => [k, []]));
    for (const fn of Object.values(ramos)) for (let i = 0; i < 5; i++) await tempo(fn); // aquecimento
    for (let i = 0; i < N; i++) for (const [k, fn] of Object.entries(ramos)) res[k].push(await tempo(fn));
    for (const [k, xs] of Object.entries(res)) console.log(k.padEnd(28), resumo(xs));
    throw new Error("ROLLBACK");
  }, { timeout: 600_000, maxWait: 10_000 }).catch((e) => { if (e.message !== "ROLLBACK") throw e; });
  await prisma.$disconnect();
}
main();
```

## Durante a implementação

- **Uma asserção mudou, de propósito (desvio do E7).** O teste "resolve o usuário pelo e-mail e carrega o tenant junto
  (isolamento)" de `AutenticarAssinanteService.spec.ts` afirmava o `include: { tenant: true }` — exatamente o que o D2a
  tira. Passou a afirmar o par que o substitui: `user.findUnique({ where: { email } })` e
  `tenant.findUnique({ where: { id: "t1" } })`, o `tenantId` **do usuário**. O isolamento continua provado, com uma
  consulta a mais por login. O fake do Prisma ganhou `tenant.findUnique`; nenhum outro teste precisou (o
  `cadastroPendente.tomada.http.spec.ts` já tinha o modelo `tenant` no fake).
- **Os testes nasceram vermelhos.** Com os dois serviços de `staging` e os specs novos: `10 failed | 5 passed` (os 5
  verdes são os do caminho feliz e da senha errada, que já chamavam o `compare`).
- **O gate foi visto vermelho em 13 mutações**, uma por vez, com o arquivo restaurado depois: `throw` antes do
  `compare` (assinante); `if (!admin) await auditoria…` antes do `compare`; ternário no lugar do `??`; `include` de
  volta; sem `hashFicticio()` (admin); `.then` na leitura; custo literal 12 num `bcrypt.hash`; `BCRYPT_CUSTO` local
  num serviço; `import bcrypt, { hash } from "bcryptjs"`; seed com custo 8; `scripts/admin.ts` com 12; senha fictícia
  literal; boot sem `preaquecerHashFicticio()`.
- **Extração das chamadas no gate.** A primeira versão cortava cada chamada no `;` seguinte e quebrou no seed (o
  `bcrypt.hash` mora dentro de um objeto); passou a casar parênteses, o que também cobre o `randomBytes(32).toString(…)`
  aninhado do `senha.ts`.
- **Suíte:** 138 arquivos, 2396 testes verdes; `tsc --noEmit` limpo; `eslint` sem erro nos arquivos tocados.

## Teste no browser

Feito pelo Augusto em 2026-10-07 (login do painel e do admin); mergeada em `staging` no mesmo dia.
