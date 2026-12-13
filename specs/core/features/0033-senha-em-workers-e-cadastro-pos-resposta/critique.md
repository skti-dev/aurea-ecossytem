# spec-critique — [0033] (plano, antes de implementar)

**Veredito: GO com ajustes** · confiança média-alta (~0,8). Leitor adversarial único (só `api` afetada), com
protótipos no scratchpad (`node` puro e Vitest 2.1.9).

## Premissas conferidas

- Worker por `eval` tem `require`; `hashSync` roda nele, inclusive sob o Vitest (devolveu `$2a$10$…`).
- `__filename` existe no Vitest 2.1.9 (vite-node), no ts-node transpile-only e no `dist` CJS
  (`packages/config/tsconfig/node.json:5`).
- A lista de usos do bcrypt (spec, "Usos de hoje") é completa; o resto em `src/` é docblock (`cifraSimetrica.ts:12`,
  `tokenOpaco.ts:55`, rate-limiters). Nenhum teste conta hash no ramo "nos limites": o hash em todo ramo não quebra spec.
- Pool × nativo: bem justificado (o DNS no pool do libuv procede; o passo de build fica fora).

## Ajustes (todos incorporados no plano/spec/tasks)

- **A1.** O gate D8 não fechava com os helpers: o `corpo()` (`posResposta.gate.spec.ts:65-75`) pegaria a chave de
  `Promise<{ email: string }>`, e o `comandos()` (`:78-92`) junta o `if { throw }` com o `disparar` (sem `;` depois do
  `}`). ⇒ Corpo ancorado depois do tipo de retorno; **quatro** comandos exatos, o 3º = `if … throw … } disparar(…)`.
- **A2.** `unref` ocioso + pedido em voo ⇒ o processo sai com a promessa pendente (protótipo). ⇒ `ref` ao entregar,
  `unref` ocioso; teste de `node` filho com pedido em voo.
- **A3.** O D11 ("nenhum `reject` fora de queda/encerrar") contradizia a validação de tipo e o `{erro}` do D1. ⇒ Lista
  de permitidos dos pontos de rejeição; proibida rejeição/descarte sob `.length`/`ocupados`/`size`.
- **A4.** Justificativa errada do `const` no `acompanhar`, e extrair a escrita quebraria o `pendenteTeto.gate`
  (`:103,171`). ⇒ `let` mantidos, não reatribuídos depois do `acompanhar`.
- **A5.** `senha.spec.ts` usa `vi.resetModules` (`:5-8`): um pool por import, workers vazando, espião da instância
  errada (`:46-55`). ⇒ Espiar `PoolBcrypt.prototype.executar` (ou por instância), `encerrarParaTestes` no `afterEach`,
  `hashFicticio` pela propriedade, `senhas` mutável.
- **A6.** R1 situava a memória no lugar errado (a fila de fundo do pool fica ≤ 8; o acúmulo é no `tarefasCadastro`), e
  a prioridade estrita não tinha limite de inanição. ⇒ R1/R2 reescritos; envelhecimento (G2 do guard).
- **A7.** Freio invertido escrevível com `vi.useFakeTimers({ toFake: ["Date"] })`; conferir por `estado()`. O `tomada`
  congela `Date` — mais de N cadastros num caso seriam descartados em silêncio.
- **A8.** `loginNormalizaEmail.http.spec.ts` só usa `hashSync` de fixture: sai do D14. Teste de ordem `:763` endurece.
- **A9.** `codigoDoWorker` travado pelo gate fora do pool e dos specs.
- **A10.** O gate da rota fixa o objeto exato (`input.*`, nunca `req.body`).
- **A11.** Aquecer o pool antes do teste do E5.
- **A12.** Docblock de `redefinicaoTeto.gate.spec.ts:14` (cita o cadastro aguardando o envio) atualizado.

## Dimensões

- **Produto:** resolve #206 (laço livre; medido) e #205 (descarte só pelas chegadas).
- **Direção cross-app:** só `api`; nenhum contrato.
- **Invariantes:** ver `invariantes-guard.md`.
- **Padrões:** `apps/api/CLAUDE.md` respeitado (PT-BR, gates por forma, sem `process.on` novo).
- **Tasks ↔ plano:** coerentes; a DoD com `node dist/server.js` é o teste certo para o `eval` com caminho resolvido.
- **Rollback:** sem migration, sem rehash — revert trivial.
