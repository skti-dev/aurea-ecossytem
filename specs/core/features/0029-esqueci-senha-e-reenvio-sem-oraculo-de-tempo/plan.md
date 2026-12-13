# Plano — [0029] Esqueci-senha e reenvio sem oráculo de tempo

> Rodada 4 (2026-10-07). Escopo: as duas rotas do #198/#199. O `IniciarCadastroService` (0027) **não** é tocado (D4).

## Design técnico

### `shared/infra/posResposta/tarefasPosResposta.ts` (novo) — D4

```ts
export const ADMISSOES_POR_SEGUNDO = 50;
export const CONCORRENCIA_POS_RESPOSTA = 8;

interface Opcoes { admissoesPorSegundo: number; concorrencia: number; rotulo: string; agora?: () => number }
type Trabalho = { trabalho: () => Promise<void>; descreverFalha: (e: unknown) => string };

export class TarefasPosResposta {
  private janela = -1;   // segundo corrente
  private chegadas = 0;  // pedidos desta janela — a ÚNICA entrada do descarte
  private readonly emAndamento = new Set<Promise<void>>();
  private readonly fila: Trabalho[] = [];             // sem teto: nenhuma decisão lê o tamanho dela
  private readonly acompanhadas = new Set<Promise<unknown>>();
  private descartados = 0;
  private avisouNaJanela = false;
  constructor(private readonly o: Opcoes) {}

  /** Síncrono. Descarta só pela contagem de chegadas; admitido, sempre roda. Nunca lança. */
  disparar(trabalho: () => Promise<void>, descreverFalha: (e: unknown) => string): void {
    const s = Math.floor((this.o.agora ?? Date.now)() / 1000);
    if (s !== this.janela) { this.janela = s; this.chegadas = 0; this.avisouNaJanela = false; }
    this.chegadas += 1;
    if (this.chegadas > this.o.admissoesPorSegundo) return this.descartar();
    this.entrar({ trabalho, descreverFalha });
  }

  /** A cadeia do envio, fora das vagas: só para os testes esperarem. Não conta em nada. */
  acompanhar(p: Promise<unknown>): void { this.acompanhadas.add(p); void p.finally(() => this.acompanhadas.delete(p)); }

  private descartar(): void {
    this.descartados += 1;
    if (this.avisouNaJanela) return; // um log por janela: acima de 50/s, um por pedido amplificaria o log
    this.avisouNaJanela = true;
    console.warn(`[${this.o.rotulo}] freio cheio (${this.o.admissoesPorSegundo}/s) — descartando nesta janela`);
  }

  private entrar(t: Trabalho): void {
    if (this.emAndamento.size < this.o.concorrencia) this.comecar(t);
    else this.fila.push(t);
  }

  private comecar(t: Trabalho): void {
    const tarefa: Promise<void> = new Promise((pronto) => {
      setImmediate(() => {
        void Promise.resolve()
          .then(t.trabalho)
          .catch((e) => { try { console.warn(`[${this.o.rotulo}] falha`, t.descreverFalha(e)); } catch { /* C12 */ } })
          .finally(() => {
            this.emAndamento.delete(tarefa);
            pronto();
            const proxima = this.fila.shift();
            if (proxima) this.comecar(proxima);
          });
      });
    });
    this.emAndamento.add(tarefa); // a vaga é tomada já, de forma síncrona
  }

  estado() { return { emAndamento: this.emAndamento.size, naFila: this.fila.length, descartados: this.descartados }; }
  async aguardarParaTestes(): Promise<void> {
    while (this.emAndamento.size + this.fila.length + this.acompanhadas.size > 0)
      await Promise.allSettled([...this.emAndamento, ...this.acompanhadas]);
  }
  reiniciarParaTestes(): void {
    this.emAndamento.clear(); this.fila.length = 0; this.acompanhadas.clear();
    this.descartados = 0; this.chegadas = 0; this.janela = -1;
  }
}
```

- `descreverFalha` devolve a linha já sem destino — cada serviço passa `(e) => semDestino(e, email)`; o mecanismo
  nunca recebe o e-mail. O `try` em volta do log é o C12.
- A ocupação (`emAndamento.size`) só decide **começar agora × esperar na fila** — nunca descartar. O gate prende isso.
- Sem tsyringe: instância de módulo, como o `emVoo` da 0027.

### `SolicitarRedefinicaoSenhaService` — D2

```ts
export const tarefasRedefinicao = new TarefasPosResposta({
  admissoesPorSegundo: ADMISSOES_POR_SEGUNDO, concorrencia: CONCORRENCIA_POS_RESPOSTA, rotulo: "senha:redefinicao"
});

async execute(emailBruto: string): Promise<void> {
  const email = emailBruto.trim().toLowerCase();
  tarefasRedefinicao.disparar(() => this.processar(email), (e) => semDestino(e, email));
}

private async processar(email: string): Promise<void> {
  const agora = new Date();
  await deleteMany(vencidos);            // (1) limpeza — primeiro passo da tarefa
  const user = await user.findUnique;    // (2) sem conta: sai
  const existente = await token.findUnique;
  if (intervalo || teto) return;         // ANTES do upsert e do envio (comentário mantido)
  await upsert(...);                     // incrementa, nunca recria; tenantId do user
  tarefasRedefinicao.acompanhar(         // envio fora da vaga, NÃO aguardado
    Promise.resolve()
      .then(() => this.email.execute(email, montarEmailRedefinicaoSenha({ ... })))
      .catch((e) => console.warn("[senha:redefinicao] falha no envio", semDestino(e, email)))
  );
}
```

- `execute` continua `async`/`Promise<void>` (a rota faz `await`; nada muda lá). O `agora` é tomado na tarefa.
- Falhas de banco da tarefa saem pelo genérico `"[senha:redefinicao] falha"`; a do envio, por `"… falha no envio"`;
  ambas com `semDestino`. `"throttle"` do envio: ignorado como hoje (#201).
- Comentários do serviço reescritos: o (1) explica que a limpeza não tem mais objeto de timing e por que segue na
  tarefa; o (3) diz que o envio segue não aguardado, fora da vaga, e que o que fecha o oráculo é a tarefa inteira estar
  depois da resposta (D1); o aviso da ordem teto → `upsert` → envio fica.

### `ReenviarConfirmacaoService` — D3

```ts
export const tarefasReenvio = new TarefasPosResposta({
  admissoesPorSegundo: ADMISSOES_POR_SEGUNDO, concorrencia: CONCORRENCIA_POS_RESPOSTA, rotulo: "cadastro:reenvio"
});

async execute(email: string): Promise<void> {
  const emailNormalizado = email.trim().toLowerCase();
  tarefasReenvio.disparar(() => this.processar(emailNormalizado), (e) => semDestino(e, emailNormalizado));
}

private async processar(emailNormalizado: string): Promise<void> {
  // leitura → limites (silêncio) → rotação condicional { id, tokenHash: antes } (try/catch, "falha ao rotacionar")
  // → count 0 sai → tarefasReenvio.acompanhar(cadeia de hoje: envio → "throttle" ⇒ desfazer;
  //   erro ⇒ "falha no envio" + desfazer; erro do desfazer ⇒ "falha ao desfazer") — NÃO aguardada
}
```

- O `setImmediate` interno sai (a tarefa já roda depois da resposta). `where` da rotação e do desfazer idênticos (E5).
- A cadeia de hoje (`ReenviarConfirmacaoService.ts:107-128`) é mantida como está, só trocando o `setImmediate` pelo
  `acompanhar(Promise.resolve().then(...))`; a única diferença é o C13 (desfazer falho logado uma vez, como
  `"falha ao desfazer"`): o primeiro `.catch` passa a envolver só o envio.

### Rotas

Sem mudança: `await container.resolve(X).execute(input.email); res.status(202).json({});`. O gate prende essa forma.

### Gate `core/posResposta.gate.spec.ts` (novo) — D6

Varredura sem comentários (`semComentarios`/`fontes` do `cadastroPendente.gate`; corpo de método por casamento de
chaves, molde do `chamadas()` do `senhaSemOraculo.gate.spec.ts:56-70`):

1. Arquivos sob `src/` (fora `.spec.`) que importam `posResposta/tarefasPosResposta` = exatamente os dois serviços.
2. Em cada um: `/\basync\s+execute\s*\(\s*\w+\s*:\s*string\s*\)/` (sem `=`); construtor só com `@inject(...) private
   readonly` e corpo `{}`.
3. Corpo do `execute`: dividido em comandos no nível zero, é exatamente
   `[const \w+ = \w+\.trim\(\)\.toLowerCase\(\), \w+\.disparar\(\(\) => this\.processar\(\w+\), \(e\) => semDestino\(e, \w+\)\)]`.
4. Nenhum `setImmediate` nos dois serviços; o mecanismo contém `setImmediate(` e `Promise.resolve()`.
5. Mecanismo: `descartar(` é chamado **uma** vez, dentro de `disparar`, sob `if (this.chegadas > this.o.admissoesPorSegundo)`;
   o corpo de `disparar` não menciona `emAndamento`, `fila`, `estado`, `naFila`, `.size` nem `.length`; `entrar` é
   exatamente `if (this.emAndamento.size < this.o.concorrencia) this.comecar(t); else this.fila.push(t);` e `comecar`
   contém `.then(t.trabalho)` sem `return` antes; `fila` só aparece com `.push(`, `.shift(` e `.length` dentro de
   `estado`/`aguardarParaTestes`/`reiniciarParaTestes` — nenhuma comparação com o tamanho dela. Regex com espaços
   normalizados (`\s*`) e vírgula final opcional.
6. `auth/routes.ts` e `onboarding/routes.ts`: `await container\.resolve\((SolicitarRedefinicaoSenhaService|
   ReenviarConfirmacaoService)\)\.execute\(input\.email\);\s*res\.status\(202\)\.json\(\{\}\);`.
7. Anti-vacuidade: cada regra acha o que procura (corpos não vazios, os dois serviços, o mecanismo).

## Mudanças no contrato (@aurea/contracts)

Nenhuma.

## Verificação das invariantes (evidências)

| Invariante | Garantida? | Evidência |
|---|---|---|
| 1. Isolamento por tenant | sim | `tenantId: user.tenantId` no `upsert` intacto (`SolicitarRedefinicaoSenhaService.ts:94`); teste "INVARIANTE 1" mantido, esperando a tarefa; pendente sem tenant |
| 2. Entitlement | n/a | rotas de conta/cadastro, fora do portão por desenho (`invariantes.md` §2) |
| 3. Superfície pública | sim | limitadores /64+/56 intocados (`authRateLimiter.ts`, `onboardingRateLimiter.ts`, `limitadoresAnonimos.gate`); tetos por conta antes do `upsert`/envio (E4); teto por destino intacto; zero consulta antes do `202` (E1/E2, gate); descarte só por chegadas, nunca pela ocupação (D4, gate item 5, E6) |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| A rota do esqueci só faz `await execute` e responde 202 | ✅ | `apps/api/src/core/auth/routes.ts:83-89` |
| A rota do reenvio idem | ✅ | `apps/api/src/core/onboarding/routes.ts:113-119` |
| Nenhum outro chamador dos dois serviços | ✅ | `grep`: só as rotas, os próprios arquivos e o `cadastroPendente.gate` |
| O molde setImmediate + Promise.resolve existe | ✅ | `IniciarCadastroService.ts:113-124`; `ReenviarConfirmacaoService.ts:107-128` |
| `LimiteEmVoo` não serve | ✅ | `modules/agendamento/services/consumidor/semaforo.ts:25-41` (módulo; descarta por ocupação; síncrono até o 1º `await`) |
| O envio já sai da resposta hoje nas duas rotas | ✅ | `SolicitarRedefinicaoSenhaService.ts:114-127` (`void`), `ReenviarConfirmacaoService.ts:107` (`setImmediate`) |
| `cadastroPendente.gate` só prende `senhaHash` e o render no reenvio | ✅ | `cadastroPendente.gate.spec.ts:28-37,114-140`; exclui `.spec.` (`:50`) |
| `senhaSemOraculo.gate` não olha esses serviços | ✅ | só logins e quem gera hash (`:126-135`) |
| Desligamento não conhece tarefas de depois da resposta | ✅ | `shared/infra/desligamento/desligamento.ts` — resíduo #202 |
| `bcryptjs` roda na thread principal | ✅ | `IniciarCadastroService.ts:3,164`; `BCRYPT_CUSTO` em `shared/infra/cripto/senha.ts:14` — resíduo #206 |
| `esperarEnvio` do `onboarding.http.spec.ts` aguarda só o freio do cadastro | ✅ | `:118-122` — passa a aguardar também `tarefasReenvio` |

## Arquivos por app (criar/alterar)

### api
- **criar** `src/shared/infra/posResposta/tarefasPosResposta.ts` + `tarefasPosResposta.spec.ts`.
- **alterar** `src/core/auth/services/SolicitarRedefinicaoSenhaService.ts` (D2).
- **alterar** `src/core/onboarding/services/ReenviarConfirmacaoService.ts` (D3).
- **criar** `src/core/posResposta.gate.spec.ts` (D6).
- **alterar** `src/core/auth/senha.http.spec.ts` (D7, E1, E3, E4, E6, E7).
- **alterar** `src/core/onboarding/onboarding.http.spec.ts` — só o bloco do reenvio e o `esperarEnvio`/`beforeEach`.

### painel / agendar / contracts
Nada.

### docs
- `specs/system/invariantes.md` §3: tirar "#199" da linha da 0026 e "#198, #199" da linha da 0028; nova linha
  "Esqueci-senha e reenvio sem oráculo de tempo (core/0029)".
- `specs/system/roadmap.md`: #198 e #199 ▶ (✅ no merge); seção **AY** com #201–#207.
- `notas-implementacao.md` com a medição (D9) e a varredura (D8).

## Ordem de execução

1. Mecanismo + unitário. 2. Esqueci-senha + testes. 3. Reenvio + testes. 4. Gate. 5. Medição antes (em `staging`) ×
depois. 6. Docs.

## Riscos / rollback

- **R1 — Asserção negativa vazia.** Mitigação: D7 (todo caso negativo espera a tarefa) e contagem de chamadas antes ×
  depois nos testes de freio.
- **R2 — Tarefa de um caso vazando no seguinte.** `beforeEach` com `aguardarParaTestes` (com `Promise.race` de 1 s) +
  `reiniciarParaTestes`.
- **R3 — `500` do banco fora some** (D5). Aceito, igual à 0027.
- **R4 — Fila sem teto** (D4, #203): memória ≤ 50/s × duração do engasgo (~9 MB por rota em 10 min). Sinal: log e
  `estado().naFila`.
- **R5 — Contador de admissão compartilhado entre testes**: `reiniciarParaTestes` zera; testes que mandam muitos
  pedidos na mesma rota ficam abaixo de 50 por janela, ou usam relógio falso no unitário.
- Rollback: reverter a branch; sem migration nem contrato.
