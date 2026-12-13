# Crítica — [0052] Pacote de polish dos tipos (#122, #123, #125)

- Veredito: **GO com ajustes** (ajustes ainda **não** aplicados em spec/plan/tasks)
- Confiança: **alta**
- Leitura: um leitor adversarial único sobre `api` (hold, lista, `AppError`/`errorHandler`, testes que montam o hold),
  `contracts` (`tipos.ts`, `index.ts`, `consumidor.ts`) e `agendar` (`AgendarPage`, `lib/escolhas.ts`, `lib/format.ts`,
  `lib/minhasReservas.ts`, `MinhasReservasPage`). Nada foi alterado além deste arquivo.

## Produto
Resolve os três itens. O D1 fecha o oráculo de opção em serviço inativo, e fecha mais do que a spec diz: as mensagens
de `OPCAO_UNICA`, `OPCAO_OBRIGATORIA` e `OBSERVACAO_OBRIGATORIA` levam o **nome do tipo/opção**
(`resolverEscolhas.ts:100,103,111`), então hoje um inativo vaza também "Escolha Cor." — o curto-circuito fecha isso.
Nenhuma premissa ❌ que mude produto ou invariante. Dois furos de execução (A1, A2) quebrariam o build/testes se o plano
fosse seguido ao pé da letra; os dois têm conserto simples.

## Achados

| # | Sev. | Achado | Evidência | Sugestão |
|---|------|--------|-----------|----------|
| A1 | ajuste (alta) | O D1 quebra **cinco suítes** que montam o hold com um serviço sem `ativo` no mock: `!undefined` ⇒ `409 SLOT_INDISPONIVEL` em tudo. Nenhuma está nas tasks. Em `reservas.http.spec.ts` os testes de `CARRINHO_CONFLITANTE` passariam a ver `SLOT_INDISPONIVEL`. | `hold.spec.ts:52,149,159,226`; `pagamento.http.spec.ts:254,821,882,1116`; `reservas.http.spec.ts:224,236-237`; `promocoesPublico.spec.ts:72,76,278-283`; `services/reservas/bancoOcupacaoFake.ts:113-118` (usado por `ocupacao.corrida.spec.ts:68`). `superficie.http.spec.ts:83-85` já traz `ativo: true`. | Task nova: `ativo: true` nesses mocks/fakes (manter o teste fechado: `!servico.ativo`, sem trocar por `=== false`). Rodar a suíte inteira da api, não só `hold.spec.ts`. |
| A2 | ajuste (alta) | `DetalhesErroItem` em `tipos.ts` com `MAX_ITENS_CARRINHO` não fecha: a constante mora em `index.ts`, e `tipos.ts` é proibido de importar o `index.ts` (ciclo com `const` na carga ⇒ `ReferenceError`, regra escrita no cabeçalho). | `contracts/.../tipos.ts:1-3,16-17`; `index.ts:14,24,611`; `limites.ts:1-7` | Declarar `DetalhesErroItem` no `index.ts`, ao lado do `CriarHoldInput` (`index.ts:641`) — é contrato do hold. Alternativa: mover `MAX_ITENS_CARRINHO` para `limites.ts` (e apagar a declaração do `index.ts`, senão o `export *` conflita). Corrigir plan D3, "Mudanças no contrato" e a task de contracts. |
| A3 | ajuste | O fake de "Minhas reservas" não carrega `escolhas` nos itens: o teste do D2 não tem como montar "Cor: Loiro" sem estender o fake. | `services/consumidor/prismaReservasFake.ts:38,200-235` (helper `reserva()` só aceita `inicioMin/duracaoMin/servicoId/profissionalId/valor`) | Task: `escolhas?: unknown` no `ItemFake` e no helper. |
| A4 | ajuste | A chave `${servico.id}-${inicio}` **não é única** no carrinho: com `permiteServicosRepetidos` e `permiteAtendimentoSimultaneo` ligados, o mesmo serviço no mesmo instante com dois profissionais passa no `itemQueColide` (profissionais diferentes) e o agendar não confere repetição. A marca acenderia nos dois itens (e o `key` do `<li>` já duplica hoje). | `agendar/src/lib/carrinho.ts:25-41`; `AgendarPage.tsx:257-291,825`; nenhuma menção a `permiteServicosRepetidos` em `apps/agendar/src`; `CriarHoldService.ts:121` (só o servidor confere) | Guardar a **referência** do `ItemCarrinho` (`itens[indice]`; o `filter` do remover preserva as outras referências) ou incluir `profissional.id` na chave. O **Refazer** deve remover por essa identidade, não por um índice capturado. |
| N1 | nota | "A resposta é a MESMA que a revalidação daria" não vale sempre: o motor confere o profissional **antes** do serviço, então hoje inativo + profissional inexistente dá `404 PROFISSIONAL_NOT_FOUND`; com o D1, `409`. Idem `CARRINHO_CONFLITANTE` (`409`) com um item inativo vira `SLOT_INDISPONIVEL`. Não abre oráculo (inativo × inexistente já era 409 × 404, como o plano diz) e só deixa o inativo mais uniforme. | `CalcularSlotsService.ts:102-108` vs `:110-123`; `CriarHoldService.ts:191-203` | Ajustar o comentário do D1 ("igual ao que a revalidação daria com um profissional válido"); opcional: um caso no `hold.spec.ts` com profissional inexistente ⇒ 409. |
| N2 | nota | Um `OPCAO_INVALIDA` também pode sair da **revalidação** (o motor relê o serviço e roda `resolverEscolhas` com `conferir: false`): se o lojista apaga a opção entre a leitura do hold e a do motor, o erro chega sem `detalhes` e cai no AC8 (só a mensagem geral). Raro e seguro. | `CalcularSlotsService.ts:150-153`; `CriarHoldService.ts:206-215` | Aceitar e registrar em Riscos; ou embrulhar também a chamada do motor com `item.ordem` (a posição no corpo). |
| N3 | nota | D3 confere: nenhuma subclasse de `AppError`, nenhum `new AppError` com 4 args; quem faz `instanceof AppError` só relança ou lê `code`/`message`. Com o spread condicional, nenhum outro corpo muda. O `i` do laço é a posição no corpo: a rota passa `input.itens` sem reordenar. | `AppError.ts:1-12`; `errorHandler.ts:9-15`; `publicRoutes.ts:166-169`; `CriarHoldService.ts:137-181` | Sem mudança. |
| N4 | nota | D2 confere: ninguém prende o texto antigo de `servicos` (`minhasReservas.spec.ts` do agendar só junta nomes; o gate do agendar não olha `servicos`); `ReservaResumida.servicos` é `z.array(z.string())` sem teto de tamanho; `lerEscolhas` repassa os nomes pelo `NomeTipoOuOpcao` e `descreverServicoComEscolhas` omite observação por padrão. A coluna `escolhas` é `Json @default("[]")`. | `consumidor.ts:158`; `tipos.ts:212-238,281-291`; `schema.prisma` (`ReservaServico.escolhas`); `agendar/src/lib/minhasReservas.ts:29` | Sem mudança. |
| N5 | nota | D4: `ehErroDeOpcao` já cobre exatamente os cinco códigos, e o texto geral deles já é "As opções deste serviço mudaram. Escolha de novo." — a linha do item repete o aviso do topo. `escolherDeNovo` faz o que o plano diz (invalida `["servicos", slug]`, zera o rascunho, passo `servico`). Os únicos `setItens` são o adicionar e o remover: a lista de limpezas do D4 cobre o AC9. | `agendar/src/lib/escolhas.ts:160-170`; `lib/format.ts:83-85`; `AgendarPage.tsx:270,295,339-357` | Sem mudança obrigatória; considerar um texto curto na linha do item ("Escolha de novo este serviço.") para não repetir o topo. |
| N6 | nota | O agendar não tem teste de página: o AC9 (quando a marca some) fica só no teste manual. | `apps/agendar/src/pages/` sem `*.spec` | Opcional: extrair "qual item marcar / limpar" para `lib/` com teste. |
| N7 | nota | Linhas citadas fora: o `SLOT_INDISPONIVEL` da revalidação está em `CriarHoldService.ts:220-222` (o plan diz 213-215). | `CriarHoldService.ts:220-222` | Corrigir a citação. |

## Direção cross-app
`contracts` (`DetalhesErroItem`, doc de `servicos`) → `api` (hold, lista, envelope de erro) → `agendar` (lê `detalhes`
por `safeParse`, mostra a escolha): coerente. Deploy em qualquer ordem se sustenta: `detalhes` é aditivo e opcional, e
`servicos` não muda de forma.

## Invariantes
- **Tenant:** nenhuma query nova; `ativo` entra no mesmo `findFirst({ id, tenantId })` (`CriarHoldService.ts:145-148`);
  a lista lê `escolhas` dos itens já filtrados por `tenantId` + e-mail (`ListarMinhasReservasService.ts:77-92`). ✅
- **Entitlement:** nenhuma rota nova; hold atrás do `comEntitlement` (`publicRoutes.ts:161-165`). ✅
- **Superfície pública:** o D1 fecha o oráculo (e o vazamento de nomes de tipo, ver Produto); `detalhes.item` é a
  posição que o próprio cliente mandou; rate-limit e `CriarHoldInput` intocados. ✅

## Escopo / tasks↔plano / rollback
Tasks cobrem D1–D4, mas faltam: os mocks quebrados (A1), o fake da lista (A3) e a localização do schema (A2). Rollback é
reverter os commits; nenhum dado migra.
