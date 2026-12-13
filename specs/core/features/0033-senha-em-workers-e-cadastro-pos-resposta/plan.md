# Plano — [0033] Senha fora da thread principal e o cadastro no trabalho de depois da resposta

## Design técnico

### Pool de senha — `shared/infra/cripto/poolBcrypt.ts` (novo)

- **D1. `PoolBcrypt`**, classe sem import de `senha.ts` (evita ciclo): `new PoolBcrypt({ tamanho, custo })`.
  - **Workers por `eval`.** O código do worker é uma string curta (CommonJS) passada a `new Worker(codigo, { eval:
    true, workerData: { caminho, custo } })`, com `caminho = createRequire(__filename).resolve("bcryptjs")`. Funciona
    igual no `ts-node` do dev (um `.ts` como worker pediria loader), no Vitest e no `dist/` (o `tsc` não copia `.js`).
    O worker faz `require(workerData.caminho)` e responde `{ id, ok, valor }` ou `{ id, erro: mensagem }`:
    `op: "hash"` ⇒ `hashSync(senha, workerData.custo)`; `op: "conferir"` ⇒ `compareSync(senha, hash)`. O custo vem
    do `workerData`, nunca da mensagem.
  - **Partida preguiçosa**: os workers nascem no primeiro pedido (o `preaquecerHashFicticio` do boot já o dispara).
  - **`ref()` ao entregar um pedido, `unref()` quando o worker fica ocioso** (E8, A2 da crítica): ocioso, o pool não
    segura o processo; com pedido em voo, segura — senão um script/CLI sairia com a promessa pendente e o pedido se
    perderia em silêncio. Teste: um `node` filho com um pedido em voo termina o pedido e sai sozinho; ocioso, sai já.
  - **Queda (E7, G4 do guard):** `error`/`exit` de um worker ⇒ rejeita o pedido que estava com ele (`Error("pool de
    senha: worker caiu")`, sem a senha). O substituto só nasce quando há pedido na fila (ou no próximo pedido), e
    quedas seguidas sem nenhum pedido concluído esperam em dobro entre recriações (100 ms … 5 s): um worker que morre
    ao nascer (`require` falhando no `dist`) não vira laço de recriação. Os pedidos na fila esperam a recriação; ela
    falhando, o pedido da vez rejeita (login ⇒ 500 em todo ramo, igual).
  - **Entrada validada na thread principal:** `senha` e `hash` precisam ser `string` (o `bcryptjs` lança "Illegal
    arguments"; aqui o mesmo erro, sem cruzar a thread).
- **D3. Prioridade com vez garantida ao fundo (G2 do guard).** `executar(op, args, prioridade: "interativa" |
  "fundo")`. Duas filas FIFO (arrays, só `push` e `shift`). Um worker livre escolhe pelo método `proximo()`:
  ```ts
  private proximo(): Pedido | undefined {
    if (this.fundo.length > 0 && (this.interativa.length === 0 || this.seguidas >= INTERATIVAS_POR_FUNDO)) {
      this.seguidas = 0;
      return this.fundo.shift();
    }
    this.seguidas += 1;
    return this.interativa.shift();
  }
  ```
  `INTERATIVAS_POR_FUNDO = 3`: com as duas filas cheias, o fundo leva ≥ 1 de cada 4 hashes (≥ ~3,5/s por worker),
  e a interativa ≥ 3 de 4. A escolha olha só o tamanho das filas — o fundo é hash em todo ramo do cadastro e a
  interativa tem custo igual em todo ramo do login, então nenhum dos tamanhos carrega segredo. Nada descarta:
  rejeição só nos pontos da lista de permitidos (validação síncrona de tipo antes de entrar na fila, resposta `{erro}`
  do worker, queda, encerrar — G3/A3). `estado()` devolve `{ workers, ocupados, interativa, fundo }`.
- **D3b. Tamanho:** `TAMANHO_POOL_SENHA = Math.max(1, Math.min(4, availableParallelism() - 1))`, exportado de
  `poolBcrypt.ts`.
- **D3c. Opção `codigoDoWorker`** só para testes (queda): o gate D11 prende que ela não aparece fora de `*.spec.ts`.
- `encerrarParaTestes()`: `terminate` dos workers e rejeição dos pendentes; só testes.

### Ponto único — `shared/infra/cripto/senha.ts`

- **D2.** Mantém `BCRYPT_CUSTO = 10` (fonte única), `hashFicticio`, `preaquecerHashFicticio`. Ganha:
  ```ts
  const pool = new PoolBcrypt({ tamanho: TAMANHO_POOL_SENHA, custo: BCRYPT_CUSTO });
  export const senhas = {
    /** Hash de custo BCRYPT_CUSTO. `fundo` só para trabalho de depois da resposta (cadastro). */
    gerarHash: (senha: string, prioridade: Prioridade = "interativa") => pool.executar("hash", [senha], prioridade),
    conferir: (senha: string, hash: string) => pool.executar("conferir", [senha, hash], "interativa")
  };
  ```
  Um objeto mutável (não `Object.freeze`) para os testes espiarem `vi.spyOn(senhas, "conferir")` — hoje espiam o
  default do `bcryptjs`. `hashFicticio` chama `senhas.gerarHash(randomBytes(32).toString("base64url"))` **pela
  propriedade** (nunca uma referência capturada), memorizado (como hoje).
- `import bcrypt from "bcryptjs"` sai de `senha.ts`; o único arquivo de `src/` com `bcryptjs` é o `poolBcrypt.ts`.

### Os chamadores (troca mecânica, sem mudar ordem nem ramos)

| Arquivo | Hoje | Depois |
|---|---|---|
| `AutenticarAssinanteService.ts:56` | `await bcrypt.compare(senha, user?.senhaHash ?? ficticio)` | `await senhas.conferir(senha, user?.senhaHash ?? ficticio)` |
| `AutenticarAdminService.ts:74` | idem com `admin` | idem |
| `TrocarSenhaService.ts:126,138` | `bcrypt.compare` / `bcrypt.hash(senha, BCRYPT_CUSTO)` | `senhas.conferir` / `senhas.gerarHash(senha)` |
| `RedefinirSenhaService.ts:124` | `bcrypt.hash(senha, BCRYPT_CUSTO)` | `senhas.gerarHash(senha)` |
| `ConfirmarCadastroService.ts:136` | `if (!(await bcrypt.compare(senha, senhaConferida)))` | `if (!(await senhas.conferir(senha, senhaConferida)))` |
| `IniciarCadastroService.ts:174` | `bcrypt.hash(senha, BCRYPT_CUSTO)` | `senhas.gerarHash(senha, "fundo")` — e movido (D5) |

Os imports de `BCRYPT_CUSTO` nos serviços saem (só o `senha.ts` e o gate o usam). Docblocks que citam
`bcrypt.compare` passam a citar a conferência (o texto do porquê não muda).

### Cadastro — `IniciarCadastroService` no `TarefasPosResposta`

- **D4. `execute`** (E9), com a forma que o gate prende:
  ```ts
  async execute(entrada: Entrada): Promise<{ email: string }> {
    const emailNormalizado = entrada.email.trim().toLowerCase();
    const jaCadastrado = await this.prisma.user.findUnique({ where: { email: emailNormalizado }, select: { id: true } });
    if (jaCadastrado) { throw new AppError("Este e-mail já está em uso.", 409, "EMAIL_IN_USE"); }
    tarefasCadastro.disparar(() => this.processar(emailNormalizado, entrada), (e) => semDestino(e, emailNormalizado));
    return { email: emailNormalizado };
  }
  ```
  `export const tarefasCadastro = new TarefasPosResposta({ admissoesPorSegundo: ADMISSOES_POR_SEGUNDO, concorrencia:
  CONCORRENCIA_POS_RESPOSTA, rotulo: "cadastro:inicio" })` — **com uma ressalva (G1 do guard):** a admissão é
  `ADMISSOES_CADASTRO_POR_SEGUNDO = 2 * TAMANHO_POOL_SENHA` (exportada do serviço), e não os 50/s do reenvio. Cada
  tarefa do cadastro aguarda um hash de fundo (~74 ms), então a vazão do `tarefasCadastro` é a do fundo garantida
  pelo D3 (≥ ~3,5/s por worker). Admitindo abaixo dela, a fila do `tarefasCadastro` escoa mesmo sob ataque contínuo
  com logins saturando a interativa; com 50/s ela cresceria ~36/s pelo tempo do ataque, cada closure com uma senha em
  claro, até o OOM. Continua descartando **só pelas chegadas**, contra uma constante sem segredo. Cadastro legítimo
  fica muito abaixo disso. Margem de propósito: 2W/s contra ≥ ~3,4W/s garantidos ao fundo aguenta hashes até ~50% mais lentos que os 74 ms medidos. Saem `MAX_CADASTROS_EM_ANDAMENTO`, `emVoo`,
  `reiniciarFreioCadastroParaTestes`, `aguardarCadastrosParaTestes` (os testes usam `tarefasCadastro.*ParaTestes`).
  `entrada` vem do objeto que a rota monta a cada pedido; nenhum valor é lido depois da resposta além dele.
- **D5. `processar`** — primeiro comando: `const senhaHash = await senhas.gerarHash(senha, "fundo");` (E11), antes de
  `agora`, da limpeza, da leitura e dos limites. Fora dos limites, o hash é descartado. Depois, tudo como a 0032 até a
  escrita (sobrescrita condicional, `create` com `P2002`, `antes`).
- **D6. Envio e desfazer no `acompanhar`** (E12), cópia do encadeamento do reenvio:
  ```ts
  tarefasCadastro.acompanhar(
    Promise.resolve()
      .then(() => this.email.execute(emailNormalizado, montarEmailConfirmacao({ link: … })))
      .then(
        (resultado) => resultado === "throttle" ? this.desfazer(id, tokenHashNovo, antes, false) : undefined,
        async (e) => {
          console.warn("[cadastro:inicio] falha no envio", semDestino(e, emailNormalizado));
          await this.desfazer(id, tokenHashNovo, antes, !(e instanceof RedisIndisponivel));
        }
      )
      .catch((e) => console.warn("[cadastro:inicio] falha ao desfazer", semDestino(e, emailNormalizado)))
  );
  ```
  `desfazer` não muda (C1 da 0032). `id`/`antes` seguem `let` no `processar` (o gate da 0032 exige o `if (count === 0)
  return;` e o `if (ehPendenteJaCriado(e)) return;` ali): o closure vê o valor final, e nenhum dos dois é reatribuído
  depois do `acompanhar` (A4).
- **D7. Docblocks** do serviço e da rota: o freio é o `TarefasPosResposta` (0029); o hash em todo ramo (por quê); a
  forma "aguarda o envio" sai.

### Gates

- **D8. `core/posResposta.gate.spec.ts`** — `SERVICOS` (forma do reenvio/esqueci) segue com dois; a lista fechada de
  quem importa o mecanismo passa a ter **três** (`IniciarCadastroService` incluído, com comentário do porquê). Bloco
  próprio do cadastro, sobre a fonte sem comentários:
  - uma assinatura `async execute(entrada: Entrada): Promise<{ email: string }>`; o corpo ancorado na chave que vem
    depois de `Promise<{ email: string }>` (o `corpo()` de hoje pegaria a chave do tipo de retorno — A1);
  - o `comandos()` corta em `;` de profundidade 0, então o `if { throw … }` e o `disparar` saem juntos: o corpo é
    EXATAMENTE **quatro** comandos, comparados por igualdade depois de `normalizar`: (1) a normalização de
    `entrada.email`; (2) o `findUnique` do `User` com `select: { id: true }`; (3) `if (jaCadastrado) { throw new
    AppError("Este e-mail já está em uso.", 409, "EMAIL_IN_USE"); } tarefasCadastro.disparar(() =>
    this.processar(emailNormalizado, entrada), (e) => semDestino(e, emailNormalizado))`; (4) `return { email:
    emailNormalizado }`;
  - o `tarefasCadastro` construído com `admissoesPorSegundo: ADMISSOES_CADASTRO_POR_SEGUNDO` e
    `ADMISSOES_CADASTRO_POR_SEGUNDO = 2 * TAMANHO_POOL_SENHA` (G1);
  - construtor só com propriedades de parâmetro; nenhum `setImmediate` no serviço;
  - a rota, com o objeto exato (A10): `const out = await container.resolve(IniciarCadastroService).execute({
    nomeEstabelecimento: input.nomeEstabelecimento, nome: input.nome, email: input.email, senha: input.senha });
    res.status(202).json(out);`.
- **D9. `core/onboarding/pendenteTeto.gate.spec.ts`** — o `describe` "envio e desfazer só no `acompanhar`" vira
  `describe.each` com reenvio e cadastro (`tarefasReenvio`/`tarefasCadastro`); o comentário "o cadastro ainda aguarda
  o envio" sai. A classificação (`"throttle" ? this.desfazer(…false)`) já casa a forma nova.
  Novo caso no bloco do cadastro: o primeiro comando do `processar` é `const senhaHash = await
  senhas.gerarHash(senha, "fundo")` (E11).
- **D10. `core/auth/senhaSemOraculo.gate.spec.ts`** — E6(i): `senhas.conferir(` no lugar de `bcrypt.compare(`, mesmas
  condições (um só, aguardado, `conta?.senhaHash ?? ficticio`, nada entre o hash e ele). E6(ii): o varredor de "quem
  gera hash" troca `bcrypt.hash` por `senhas.gerarHash` (anti-vacuidade: senha.ts, cadastro, redefinir, trocar);
  "todo hash usa `BCRYPT_CUSTO`" vira "o pool recebe `custo: BCRYPT_CUSTO` em `senha.ts` e o worker usa
  `workerData.custo`"; o teste do import default vira o do D11. E6(iv): `senhas.gerarHash(randomBytes(32)…`.
- **D11. Gate novo `core/senhaPontoUnico.gate.spec.ts`** (E1, E6):
  - em `src/` (sem specs), o único arquivo que menciona `bcryptjs` é `shared/infra/cripto/poolBcrypt.ts`;
  - nenhum `hashSync`/`compareSync`/`genSalt` fora dele; nenhum `bcrypt.` chamado em `src/`;
  - `new PoolBcrypt(` só em `senha.ts`, uma vez, com `custo: BCRYPT_CUSTO`;
  - no código do worker: `hashSync(` com `workerData.custo`;
  - prioridade: as filas só com `push`/`shift`, fora de `estado`/`encerrarParaTestes`; o corpo do `proximo()` igual
    ao do D3, com `INTERATIVAS_POR_FUNDO = 3`; rejeição só nos pontos permitidos (validação síncrona de tipo antes do
    `push`, resposta `{erro}`, queda, encerrar), e nenhuma rejeição/descarte sob condição de `.length`, `ocupados`
    ou `size` (G3, A3);
  - `codigoDoWorker` não aparece em nenhum arquivo de `src/` fora de `poolBcrypt.ts` e `*.spec.ts` (A9);
  - `senhas.gerarHash(…, "fundo")` só no `IniciarCadastroService` (lista fechada); `conferir` sempre interativa.
- **D12. `cadastroPendente.gate.spec.ts` (G2):** `senhas.conferir(` no lugar de `bcrypt.compare(` nas três
  regexes; a condição (`if (!(await …))`, o mesmo identificador no `deleteMany` e no `user.create`) não muda.

### Testes

- **D13. `poolBcrypt.spec.ts`/`senha.spec.ts`:** o `senha.spec` usa `vi.resetModules` (cada import é um pool novo):
  espiar `PoolBcrypt.prototype.executar` (ou o `senhas` da instância importada) e `encerrarParaTestes()` no
  `afterEach`; o caso de `:46-55` reescrito (A5). compatibilidade nos dois sentidos com o `bcryptjs` na thread
  principal (E3); `getRounds === 10`; prioridade (pool de 1 worker ocupado: uma interativa enfileirada depois
  de três de fundo sai antes delas) e vez do fundo (com 20 interativas e 2 de fundo na fila, a 1ª de fundo sai até a
  4ª escolha — não-sufocamento, G2); recriação com espera em dobro e só com pedido na fila (G4); queda de worker (E7: um `PoolBcrypt` de teste com a opção `codigoDoWorker`, só
  para testes, cujo worker sai no meio de um pedido ⇒ aquele pedido rejeita, o seguinte roda num worker novo); laço
  livre (E5), com o pool **aquecido** antes de medir (A11): 6 hashes de custo 10 com um `setTimeout(0)`
  em cadeia, intervalo máximo < 150 ms (hoje ≥ 444 ms); `node` filho com o pool sai sozinho (E8).
- **D14. Espiões:** os specs que fazem `vi.spyOn(bcrypt, "compare"|"hash")` passam a espiar `senhas`
  (`onboarding.http.spec.ts:601,667,765,798`, `loginSemOraculo.http.spec.ts:78,118`, `senha.spec.ts`,
  `AutenticarAssinanteService.spec.ts`, `AutenticarAdminService.spec.ts`, `trocaSenha.http.spec.ts`; o
  `loginNormalizaEmail.http.spec.ts` só usa `hashSync` de fixture e fica — A8). O teste de ordem (`:763`) endurece
  para `ordem` = `[resposta, hash, banco…]` exato.
- **D15. Cadastro:** `aguardarCadastrosParaTestes`/`reiniciarFreio…` ⇒ `tarefasCadastro.aguardarParaTestes()`/
  `reiniciarParaTestes()` (`onboarding.http.spec.ts`, `cadastroPendente.tomada.http.spec.ts`). O teste do freio
  (`:796`) inverte, com `vi.useFakeTimers({ toFake: ["Date"] })` (o `disparar` lê `Date.now` a cada pedido — A7):
  N = `ADMISSOES_CADASTRO_POR_SEGUNDO` cadastros com o hash pendurado no mesmo segundo ⇒ `tarefasCadastro.estado()`
  = `{ emAndamento: min(8, N), naFila: max(0, N − 8), descartados: 0 }`; o N+1º ⇒ `descartados: 1`, mesma resposta;
  no segundo seguinte, admitido de novo. ⚠️ O `cadastroPendente.tomada.http.spec.ts` congela `Date`: mais de N
  cadastros num caso seriam descartados em silêncio — conferir os casos de lá. Novo: hash chamado em todo ramo
  (sem pendente, nos limites, fora dos limites); ordem `hash` antes de qualquer `cadastroPendente.*`; envio com o
  SMTP pendurado não segura a vaga (a 9ª tarefa roda com 8 envios pendurados).

### Medição

- **D16.** Script de medição (não commitado; scratchpad) rodado antes e depois sobre o `senha.ts` real: hashes/s com
  rajada de 40 e o atraso de um `setTimeout(20)` durante ela. Números na seção "Fechamento" da spec.

## Verificação das invariantes

| Invariante | Como é garantida | Onde |
|---|---|---|
| Isolamento por tenant | Pool sem banco; serviços com os mesmos `where` | `poolBcrypt.ts`, serviços inalterados nas queries |
| Entitlement | n/a (núcleo) | — |
| Superfície pública | Borda intocada; cadastro com descarte só por chegadas; login com custo igual em todo ramo | `posResposta.gate`, `senhaSemOraculo.gate`, `pendenteTeto.gate`, gate novo |

## Verificação de premissas

| Premissa | Conferida | Evidência |
|---|---|---|
| `bcryptjs` cede só a cada 100 ms via `setImmediate` | ✅ | `node_modules/bcryptjs/dist/bcrypt.js:351-352,714` |
| Um hash de custo 10 cabe num pedaço (bloco contínuo) | ✅ | medido: 74 ms; rajada de 40 = um bloco de 2,78 s |
| Hashes do pool conferem com os da thread principal | ✅ | protótipo: `compare` do principal sobre hash do worker = `true` |
| Nativo aceita `$2a$` do `bcryptjs` | ✅ | protótipo no scratchpad |
| Nativo tem pré-compilado win32-x64 e roda no Node 26 | ✅ | `node_modules/bcrypt/prebuilds` (sem musl) |
| `eval` worker tem `require` | ✅ | protótipo |
| `unref` antes dos ouvintes não solta o processo | ⚠️ | protótipo pendurou; D1 faz depois e testa |
| `UsarCodigoRecuperacaoService` chama o bcrypt | ❌ | só docblock (`:28`); fica fora da troca |
| O 409 é a única leitura antes da resposta | ✅ | `IniciarCadastroService.ts:107-116` |
| `__filename` existe no Vitest e no CJS | a conferir em T1 | gates já usam `__dirname` |

## Arquivos

- **Novos:** `apps/api/src/shared/infra/cripto/poolBcrypt.ts`, `poolBcrypt.spec.ts`,
  `apps/api/src/core/senhaPontoUnico.gate.spec.ts`, `specs/core/features/0033-…/{spec,plan,tasks}.md`.
- **Alterados:** `redefinicaoTeto.gate.spec.ts` (só o docblock `:14`, A12); `senha.ts`, `senha.spec.ts`; `AutenticarAssinanteService.ts`, `AutenticarAdminService.ts`,
  `TrocarSenhaService.ts`, `RedefinirSenhaService.ts`, `ConfirmarCadastroService.ts`, `IniciarCadastroService.ts`,
  `onboarding/routes.ts` (docblock); specs listados no D14/D15; gates do D8–D10, D12; `specs/system/roadmap.md`,
  `specs/system/invariantes.md`.

## Ordem de execução

1. Pool + `senha.ts` + `poolBcrypt.spec`/`senha.spec` (T1–T2).
2. Troca dos chamadores + espiões + gates da senha (T3–T4).
3. Cadastro no `TarefasPosResposta` + testes + gates do cadastro (T5–T7).
4. Medição, docs, DoD (T8–T9).
