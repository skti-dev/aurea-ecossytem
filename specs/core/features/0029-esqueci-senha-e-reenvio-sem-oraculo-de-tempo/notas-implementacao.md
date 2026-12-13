# Notas de implementação — [0029]

## Medição real (E9, T0/T7) — fora da suíte

Serviços reais contra o Postgres local (Docker, `aurea-db`), dentro de uma transação **desfeita no fim** (o token "no
intervalo" e o pendente elegível são criados dentro dela). `EnviarEmailService` trocado por um falso. 5 amostras de
aquecimento, depois N = 60 intercaladas por ramo, `hrtime` em volta do `execute`; entre amostras, **fora do relógio**,
o estado é refeito ("envia": apaga o token; "elegível": volta `envios`/`ultimoEnvioEm`) e as tarefas de depois da
resposta são esperadas. Windows 10, Node do repo.

**Antes** (`staging`, `bd32322`):

| Ramo | Mediana | p10 | p90 |
|---|---|---|---|
| esqueci — sem conta | 2,49 ms | 2,15 | 3,14 |
| esqueci — conta, no intervalo | 3,78 ms | 3,40 | 4,28 |
| esqueci — conta, envia | 5,74 ms | 5,17 | 7,00 |
| reenvio — sem pendente | 1,31 ms | 1,19 | 1,90 |
| reenvio — pendente elegível | 2,85 ms | 2,54 | 3,39 |

**Depois** (`8ddf57f`):

| Ramo | Mediana | p10 | p90 |
|---|---|---|---|
| esqueci — sem conta | 0,01 ms | 0,01 | 0,02 |
| esqueci — conta, no intervalo | 0,01 ms | 0,01 | 0,02 |
| esqueci — conta, envia | 0,02 ms | 0,02 | 0,03 |
| reenvio — sem pendente | 0,01 ms | 0,01 | 0,01 |
| reenvio — pendente elegível | 0,02 ms | 0,02 | 0,03 |

O `execute` passou a só normalizar e agendar: os ramos de cada rota ficam a ≤ 0,01 ms uns dos outros (critério do E9:
< 0,2 ms), com p10 sobrepostos. O que sobra entre eles é o custo de montar a closure, não banco.

O script **não é commitado** (menciona `cadastroPendente` — cairia na lista fechada do `cadastroPendente.gate` se
morasse em `src/`). Para repetir: salvar como `apps/api/medir-tmp.ts`, `N=60 npx tsx medir-tmp.ts` dentro de
`apps/api` e apagar depois. Funciona antes e depois da 0029 (espera as tarefas só se o módulo as exportar).

```ts
import "reflect-metadata";
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import * as redefinicao from "./src/core/auth/services/SolicitarRedefinicaoSenhaService";
import * as reenvio from "./src/core/onboarding/services/ReenviarConfirmacaoService";

const N = Number(process.env.N ?? 60);
const prisma = new PrismaClient();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const emailFalso = { execute: async () => "enviada" } as any;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tarefas = (m: any, nome: string) => m[nome] as { aguardarParaTestes(): Promise<void>; reiniciarParaTestes(): void } | undefined;

async function depois() {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  await tarefas(redefinicao, "tarefasRedefinicao")?.aguardarParaTestes();
  await tarefas(reenvio, "tarefasReenvio")?.aguardarParaTestes();
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  tarefas(redefinicao, "tarefasRedefinicao")?.reiniciarParaTestes();
  tarefas(reenvio, "tarefasReenvio")?.reiniciarParaTestes();
}

async function tempo(preparar: () => Promise<unknown>, fn: () => Promise<unknown>): Promise<number> {
  await preparar();
  const t0 = process.hrtime.bigint();
  await fn();
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  await depois(); // fora do relógio
  return ms;
}
function resumo(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.floor(p * (s.length - 1))]!;
  return `mediana ${q(0.5).toFixed(2)} ms  p10 ${q(0.1).toFixed(2)}  p90 ${q(0.9).toFixed(2)}`;
}

async function main() {
  await prisma
    .$transaction(
      async (tx) => {
        const t = tx as unknown as PrismaClient;
        const comConta = await t.user.findFirstOrThrow({ select: { id: true, email: true, tenantId: true } });
        const noIntervalo = await t.user.findFirstOrThrow({
          where: { id: { not: comConta.id } },
          select: { id: true, email: true, tenantId: true }
        });
        await t.tokenRedefinicaoSenha.deleteMany({ where: { userId: { in: [comConta.id, noIntervalo.id] } } });
        await t.tokenRedefinicaoSenha.create({
          data: { userId: noIntervalo.id, tenantId: noIntervalo.tenantId, tokenHash: "medicao-intervalo", expiraEm: new Date(Date.now() + 3600_000), envios: 1, ultimoEnvioEm: new Date() }
        });
        const elegivel = await t.cadastroPendente.create({
          data: { email: "pendente.medicao@x.local", nomeEstabelecimento: "x", nome: "x", senhaHash: "x", tokenHash: "medicao-pendente", expiraEm: new Date(Date.now() + 86400_000), envios: 1, ultimoEnvioEm: new Date(Date.now() - 3600_000) }
        });

        const svcRed = new redefinicao.SolicitarRedefinicaoSenhaService(t, emailFalso);
        const svcRee = new reenvio.ReenviarConfirmacaoService(t, emailFalso);
        const nada = async () => undefined;
        const ramos: Record<string, [() => Promise<unknown>, () => Promise<unknown>]> = {
          "esqueci — sem conta": [nada, () => svcRed.execute("nao.existe@x.local")],
          "esqueci — conta, intervalo": [nada, () => svcRed.execute(noIntervalo.email)],
          "esqueci — conta, envia": [
            () => t.tokenRedefinicaoSenha.deleteMany({ where: { userId: comConta.id } }),
            () => svcRed.execute(comConta.email)
          ],
          "reenvio — sem pendente": [nada, () => svcRee.execute("nao.existe@x.local")],
          "reenvio — pendente elegível": [
            () => t.cadastroPendente.update({ where: { id: elegivel.id }, data: { envios: 1, ultimoEnvioEm: new Date(Date.now() - 3600_000) } }),
            () => svcRee.execute(elegivel.email)
          ]
        };
        const res: Record<string, number[]> = Object.fromEntries(Object.keys(ramos).map((k) => [k, []]));
        for (const [p, fn] of Object.values(ramos)) for (let i = 0; i < 5; i++) await tempo(p, fn);
        for (let i = 0; i < N; i++) for (const [k, [p, fn]] of Object.entries(ramos)) res[k]!.push(await tempo(p, fn));
        for (const [k, xs] of Object.entries(res)) console.log(k.padEnd(30), resumo(xs));
        throw new Error("ROLLBACK");
      },
      { timeout: 600_000, maxWait: 10_000 }
    )
    .catch((e: Error) => {
      if (e.message !== "ROLLBACK") throw e;
    });
  await prisma.$disconnect();
}
void main();
```

## Varredura das rotas anônimas do núcleo (D8, T6)

Reconferida contra o código depois da mudança: a lista das 12 rotas anônimas do `limitadoresAnonimos.gate` não mudou, e
só o esqueci-senha e o reenvio foram tocados. Os dois agora fazem **zero** consulta antes do `202`
(`SolicitarRedefinicaoSenhaService.ts` e `ReenviarConfirmacaoService.ts`: `execute` = normalização + `disparar`,
travado pelo gate). As demais seguem como na tabela da 0028 (D8 da spec). O único desvio por existência ainda
alcançável sem segredo é o `409` do `POST /onboarding` (E27, declarado). Os canais que não são a resposta (atraso do
canário, freio do cadastro, cota do e-mail) estão em #205–#207.

## Durante a implementação

- **Quatro rodadas de planejamento.** O `invariantes-guard` derrubou três versões do freio (descarte com 32 vagas; fila
  de 1024; admissão por chegadas com teto físico da fila sob o bcrypt engasgando o processo). Histórico em
  `invariantes-guard.md`. A versão implementada não deixa nenhuma decisão de descarte ler a ocupação.
- **Os testes nasceram vermelhos.** Com o serviço de `staging` e os specs novos: esqueci `7 failed | 38 passed` (ordem
  nos 4 ramos, forma da resposta com o banco falhando, log da falha, freio); reenvio `5 failed | 61 passed` (ordem com
  e sem pendente, forma da resposta, banco falhando na leitura, freio).
- **O gate foi visto vermelho em 10 mutações**, uma por vez, com o arquivo restaurado depois: `await` antes do
  `disparar` (esqueci e reenvio); `const p = this.processar(email)` antes do `disparar`; argumento do `disparar` com
  efeito (`(void this.prisma.user.count(), () => …)`); valor padrão no parâmetro do `execute`; corpo no construtor;
  `if (this.fila.length > 5) return this.descartar()`; `if (this.emAndamento.size >= 8) return this.descartar()` no
  `entrar`; `if (this.estado().naFila > 5) return` no `disparar`; um `await` entre o `execute` e o `res.status(202)`.
- **Parse do gate.** Duas armadilhas achadas ao escrever: o tipo literal no retorno de `estado()` confundia o casamento
  de chaves (virou `EstadoTarefas` nomeado), e a regex do construtor cortava no `)` do `@inject("…")` (virou casamento
  de parênteses).
- **Reenvio, C13.** O `.catch` que antes envolvia o envio **e** o desfazer do `"throttle"` virou `.then(ok, erro)`: um
  desfazer que falha é logado uma vez como `falha ao desfazer`, sem segunda tentativa.
- **Testes do `POST /onboarding` (0027)**: nenhum mudou (o cadastro não migrou).
- **Suíte:** 140 arquivos, 2435 testes verdes; `tsc --noEmit` limpo; `eslint` sem erro nos arquivos tocados.

## Teste no browser

Feito pelo Augusto em 2026-10-07 ("esqueci minha senha" e "reenviar link", com e sem conta/pendente); mergeada em
`staging` no mesmo dia (`ab5cedb`).
