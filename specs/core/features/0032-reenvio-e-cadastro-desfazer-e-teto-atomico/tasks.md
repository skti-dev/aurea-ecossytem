# Tarefas — [0032] Reenvio e cadastro: desfazer que distingue destino gasto e limites dentro da escrita

> Branch `fix/0032-reenvio-e-cadastro-desfazer-e-teto-atomico` a partir de `staging` (não existe `sprint-NN`).

## api
- [x] **T1.** `ReenviarConfirmacaoService`: leitura com `select` (D1); rotação com `expiraEm`, teto e intervalo no
  `where` (D3); `desfazer(…, destinoGasto)` e a classificação no `acompanhar` (D4) — invariante: superfície —
  critério: typecheck verde; `posResposta.gate` verde sem edição.
- [x] **T2.** `IniciarCadastroService`: teto e intervalo no `where` da sobrescrita (D5); `P2002` pelo alvo `email`, sem
  `instanceof` (D6); `ultimoEnvioEm: agora` no `create` (D6b); desfazer em método com a distinção só na sobrescrita
  — a criação que falha sempre apaga —, envio ainda aguardado (D7) — invariante: superfície —
  critério: typecheck verde; `cadastroPendente.gate` verde sem edição.
- [x] **T3.** `onboarding.http.spec.ts`, casos existentes: reenvio "SMTP recusando" (`:992`) ⇒ desfaz **sem**
  `envios`; Redis fora (`:962`) e throttle (`:1006`) ⇒ com `envios`; cadastro "SMTP recusando" (`:812`) ⇒ sem
  `envios`; `where` da rotação (`:882`, `:1123`/`:1138`) e da sobrescrita (`:311`) com as condições novas;
  `desfezPara` (`:947-951`) parametrizável com e sem `decrement`. `cadastroPendente.tomada.http.spec.ts`: o fake
  `casa` (`:51-54`) com `lt`/`lte`/`gt` de número e `Date`; o caso de `:349-363` espera `envios` 2; comentário de
  `:41` — critério: os dois arquivos verdes.
- [x] **T4.** Casos novos:
  - reenvio E1/E2/E3b: throttle e `RedisIndisponivel` devolvem `envios`; SMTP e erro desconhecido não; o desfazer
    pelo `id` + token novo;
  - reenvio E4: SMTP que entrega e lança, reenvios espaçados com o banco simulado ⇒ canal chamado no máximo
    `MAX_ENVIOS_CONFIRMACAO − 1` vezes;
  - reenvio E10: `where` da rotação com as cinco condições, `tokenHash` igual ao do mock; `count: 0` ⇒ sem envio;
  - cadastro E5–E8: sobrescrita gasto/não gasto; criação + SMTP **e** criação + throttle ⇒ apagada pelo `id` + token
    novo (casar pelo argumento: o mock é o mesmo da limpeza); E8b `ultimoEnvioEm` no `create`;
  - R5: `ReplyError` (`OOM`) no `INCR` ⇒ tratado como gasto (sem decremento);
  - cadastro E9: `where` da sobrescrita com teto e intervalo; `count: 0` ⇒ sem envio, sem desfazer;
  - cadastro E11: `P2002` em `["email"]` ⇒ sem log `falha`; `P2002` em `["tokenHash"]` ⇒ log `falha`;
  - E12 (ABA), nos dois: A rotaciona e desfaz (throttle) devolvendo o token; B, que leu antes, escreve dentro de 60 s
    ⇒ `count: 0` com o banco simulado; um envio só;
  - E16: forma idêntica da resposta com gasto, não gasto e `count: 0`.
  Invariante: superfície — critério: arquivo verde.
- [x] **T5.** Gate `core/onboarding/pendenteTeto.gate.spec.ts` (D9) — critério: verde; vermelho, conferido à mão sem
  commitar, se: o `upsert` voltar; o `tokenHash` sair do `select`; o teto ou o intervalo sair do `where` (ou o
  intervalo virar `lte: agora`); o decremento virar incondicional; o `deleteMany` da criação ficar sob
  `!destinoGasto`; a senha sair do desfazer da sobrescrita; o envio do reenvio virar `await` no `processar`.
- [x] **T6.** `posResposta.gate`, `cadastroPendente.gate` e `redefinicaoTeto.gate` verdes **sem edição**.
- [x] **T7.** Comentários (D8), incluindo o do `schema.prisma`, sem migration.

## docs
- [x] **T8.** Roadmap #208 e #194 ▶ (✅ no merge), itens novos a partir do #209; `invariantes.md` — critério: diff.

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/api typecheck` e `lint` sem novos erros
- [x] `pnpm --filter @aurea/api test` verde (143 arquivos, 2505 testes); 14 mutações conferidas, todas vermelhas (teto, intervalo e prazo fora do `where`, intervalo `lte: agora`, `tokenHash` fora do `select`, decremento incondicional, classificação sempre gasto/nunca gasto, envio do reenvio aguardado, criação mantida com o destino gasto, senha fora do desfazer, `ultimoEnvioEm` fora do `create`, `P2002` de qualquer alvo)
- [x] Fluxo manual (Augusto, 2026-10-09): reenvio e cadastro com o SMTP fora ⇒ o link anterior ainda confirma; com tudo de pé ⇒
  link novo chega
