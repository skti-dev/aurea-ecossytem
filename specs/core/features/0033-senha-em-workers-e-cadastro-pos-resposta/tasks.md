# Tarefas — [0033] Senha fora da thread principal e o cadastro no trabalho de depois da resposta

> Branch `fix/0033-senha-em-workers-e-cadastro-pos-resposta`. Depende da 0032 (o `processar`/`desfazer` do cadastro):
> sai de `staging` depois do merge da 0032, ou empilhada sobre a `fix/0032-…` (decisão no gate).

## api — pool e ponto único
- [x] **T1.** `shared/infra/cripto/poolBcrypt.ts` (D1, D3, D3b, D3c): workers por `eval` com `caminho` resolvido e
  `custo` no `workerData`; partida preguiçosa; duas filas sem teto com o `proximo()` que dá vez ao fundo (1 de 4);
  `ref` com pedido em voo e `unref` ocioso; queda ⇒ rejeita o pedido do worker e recria só com fila, com espera em
  dobro; validação de tipo síncrona antes da fila; `estado()`, `encerrarParaTestes()`, opção `codigoDoWorker` só
  para testes — invariante: superfície (login com custo igual) — critério: typecheck verde.
- [x] **T2.** `senha.ts` (D2): `senhas.{gerarHash, conferir}` sobre o pool; `hashFicticio` pelo pool; sem
  `bcryptjs`. `poolBcrypt.spec.ts` e `senha.spec.ts` (D13): compatibilidade nos dois sentidos, `getRounds` 10,
  memorização do fictício, prioridade e vez do fundo, queda e recriação, laço livre (pool aquecido, < 150 ms com 6
  hashes), `node` filho termina o pedido em voo e sai sozinho; `senha.spec` com `encerrarParaTestes` no `afterEach` —
  critério: verdes; o teste do laço **vermelho** com o `senhas` apontado para o `bcryptjs` na principal (conferido à
  mão, sem commitar).

## api — chamadores e gates da senha
- [x] **T3.** Troca nos seis serviços (tabela do plano), imports de `BCRYPT_CUSTO`/`bcryptjs` fora, docblocks;
  espiões dos specs (D14) — invariante: superfície (0028) — critério: specs de auth, admin, troca, redefinição e
  confirmação verdes.
- [x] **T4.** Gates: `senhaSemOraculo` (D10), `cadastroPendente` G2 (D12), novo `senhaPontoUnico` (D11) — critério:
  verdes; vermelhos, conferido à mão, se: um serviço importar `bcryptjs`; um `compare` só num ramo do login; o worker
  usar custo da mensagem; uma fila ganhar `if (… .length > N)`; o `proximo()` virar prioridade estrita ou preferir
  `fundo`; o cadastro usar prioridade interativa ou outro serviço usar `"fundo"`; `codigoDoWorker` aparecer fora do
  pool e dos specs.

## api — cadastro no `TarefasPosResposta`
- [x] **T5.** `IniciarCadastroService` (D4–D7): `tarefasCadastro` com `ADMISSOES_CADASTRO_POR_SEGUNDO = 2 ×
  TAMANHO_POOL_SENHA` (G1); `execute` com a forma fechada; hash primeiro, em
  todo ramo, de fundo; envio e desfazer no `acompanhar`; freio antigo fora; docblocks do serviço e da rota —
  invariante: superfície — critério: typecheck verde.
- [x] **T6.** Testes do cadastro (D15) em `onboarding.http.spec.ts` e `cadastroPendente.tomada.http.spec.ts`: espera
  e reinício pelo `tarefasCadastro`; freio invertido com `Date` falso (N admitidos na fila, o N+1º descartado);
  casos do `tomada` com mais de N cadastros no mesmo `Date` conferidos; hash em todo ramo e antes do banco;
  envio pendurado não segura a vaga; E13 (casos da 0032) e E14 (resposta idêntica) seguem verdes — critério: verdes.
- [x] **T7.** Gates do cadastro: `posResposta` (D8, lista com três + forma do `execute` do cadastro + rota) e
  `pendenteTeto` (D9) — critério: verdes; vermelhos, conferido à mão, se: um `await` a mais antes do `disparar`; o
  `return` sair ou mudar; um `if (… emAndamento.size …)` voltar ao serviço; o envio do cadastro voltar a ser
  aguardado no `processar`; o hash sair do primeiro comando; o `deleteMany` da criação ficar sob `!destinoGasto`.
  a admissão do cadastro voltar a `ADMISSOES_POR_SEGUNDO`; a rota passar `req.body`. `redefinicaoTeto.gate` verde
  (só o docblock `:14` atualizado).

## docs
- [x] **T8.** Medição depois (D16) na spec (seção "Fechamento"); roadmap #205 e #206 ▶ (✅ no merge), item novo
  **#211** (filas do pool sem teto — R1); `invariantes.md` (seção da 0029: o cadastro entra no mecanismo; a linha
  "o freio do `POST /onboarding` ainda descarta pela ocupação" sai; a da 0028: conferência pelo ponto único no pool)
  — critério: diff.

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/api typecheck` e `lint` sem novos erros
- [x] `pnpm --filter @aurea/api test` verde (146 arquivos, 2571 testes); mutações dos T2/T4/T7 conferidas, todas vermelhas (10, ver "Fechamento" na spec)
- [x] `pnpm --filter @aurea/api build`; o `senha.js` do `dist` roda o pool e o processo sai sozinho (o servidor inteiro sobe no teste do Augusto) (o worker por `eval` acha o `bcryptjs` no `dist`)
- [x] Fluxo manual (Augusto, 2026-10-10): login do painel e do admin; cadastro novo recebe o link e confirma; troca e
  redefinição de senha; uma conta criada antes da 0033 entra com a senha de sempre
