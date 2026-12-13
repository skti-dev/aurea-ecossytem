# Crítica — [0031] Esqueci-senha: desfazer quando o envio não sai e teto por conta atômico

- Veredito: **GO com ajustes** (ajustes A1–A7 incorporados em spec/plan/tasks)
- Confiança: alta
- Leitor: api (único app afetado), mandato de falsificar

## Dimensões

- **Produto.** Resolve #201 (o link anterior volta a valer quando o envio não sai) e #204 (rotação condicional fecha a
  corrida: no Postgres em READ COMMITTED o segundo `UPDATE` reavalia o `WHERE` e dá `count: 0`). Interleavings
  testados no papel: `create` concorrente (`P2002`), limpeza ou uso do link entre leitura e rotação (`count: 0`), envio
  pendurado > 60 s com outra rotação (desfazer pelo token novo dá `count: 0`). Nenhum manda dois e-mails nem passa do
  teto.
- **Direção cross-app.** Só api. Sem contrato.
- **Invariantes.** Ver `invariantes-guard.md`.
- **Padrões.** Espelha o reenvio (`ReenviarConfirmacaoService.ts:131-155`) e o cadastro (`IniciarCadastroService.ts:175-189`,
  apagar-no-create).
- **0029.** `posResposta.gate.spec.ts` trava `execute`, construtor, rotas e mecanismo, não o corpo de `processar`
  (`:94-199`); fica sem edição. Gate novo fica fora da lista fechada (ignora `.spec.`, `:54`).

## Ajustes

- **A1.** D3 não dizia o que acontece com erro do `updateMany`. ⇒ sobe ao `onErro` (mantém `[senha:redefinicao] falha`,
  testado em `senha.http.spec.ts:562`).
- **A2.** Detecção do `P2002` no padrão array-ou-string de `AplicarAssinaturaStripeService.ts:180-194` com
  `includes("userId")`; não engolir `P2002` de `tokenHash`.
- **A3.** Mocks de `findUnique` sem `tokenHash` (`senha.http.spec.ts:299,319,357,472,481,513,518`): `tokenHash:
  undefined` some do `where` no Prisma e a guarda desaparece com os testes verdes. ⇒ mocks com `tokenHash`, E6 confere
  a string, gate D7 trava o `select`.
- **A4.** `deleteMany` é um mock só para a limpeza e o desfazer do E3. ⇒ casar pelo argumento.
- **A5.** Lista explícita dos testes atuais que mudam (T3).
- **A6. (R4)** Com o desfazer devolvendo `envios` também quando o canal foi chamado, numa queda só do SMTP cada pedido
  gasta 1 do teto por destino (5) e o teto por conta (3) deixa de limitar esse gasto (`schema.prisma:649-651`). ⇒
  incorporado como distinção gasto/não gasto (E1–E3b, D5): `envios` só volta com `"throttle"` ou `RedisIndisponivel`.
  O reenvio tem a mesma propriedade hoje ⇒ roadmap #208.
- **A7.** Notas como riscos: falha ambígua do SMTP (R5), desfazeres fora de ordem (R6), justificativa do intervalo só
  no ramo de rotação (Escopo), precedente do cadastro citado.

## Riscos residuais aceitos

R1, R2, R5, R6, R7 da spec; R3 do plano (corrida provada por mock, não por Postgres real).
