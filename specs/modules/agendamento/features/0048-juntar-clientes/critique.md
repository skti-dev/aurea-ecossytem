# Crítica — [0048] juntar e separar clientes

- Data: 2026-11-12
- Leitores adversariais independentes: **api + contracts**, **painel**, e o **invariantes-guard** (em
  `invariantes-guard.md`). `agendar` não é afetado (conferido: nada lá lê a área de clientes).
- **Veredito: GO com ajustes** — confiança **alta**. Nenhuma premissa ❌; as três invariantes se sustentam (o
  isolamento com o ajuste G1). Os ajustes abaixo entram no `plan.md` (seção "Ajustes da crítica") e no `tasks.md`.

## Achados e decisão

| # | Sev. | Achado | Decisão |
|---|---|---|---|
| A1 | bloqueante (de plano) | `juncao/` importaria `anotacoes/travaCliente.ts`, fora dos importadores que o `anotacoes.gate` (b) permite, e criaria ciclo `anotacoes ↔ juncao` | **Ajustado:** a trava por cliente muda para `services/clientes/travaCliente.ts` (neutra); `anotacoes`, `eliminacao` e `juncao` importam de lá. `anotacoes.gate` (a)/(b) atualizados |
| A2 | alta | O painel esconde o campo de nota com `notas.length >= 50`; com o grupo lido inteiro isso diverge do teto contado na principal | **Ajustado:** o teto de 50 passa a ser **do grupo** (a criação conta as notas de todas as chaves). A listagem lê até 50 × 5; o painel continua coerente sem mudar contrato. R4 reescrito |
| A3 | média | Asserções do `clientes.gate` e de `clientesAcoes.spec.ts` travam strings que o D4 muda (`${chavesDaBusca.emails}`, `${porEmail}`/`${porTelefone}`, `GROUP BY email, …`) | **Ajustado:** a A9 lista cada asserção reescrita |
| A4 / G8 | média | Filtro do detalhe só pela expressão do grupo agrega o tenant inteiro; `v."chaveTipo"::text = CASE` impede o índice | **Ajustado:** comparar no tipo do enum (`(CASE … END)::"TipoChaveCliente"`); no detalhe, pré-filtro no CTE com um fragmento fixo por chave do grupo (≤ 5, sem `= ANY`), além do filtro externo pelo grupo |
| A5 | média | Eliminar resolve o grupo atual: um contato juntado entre abrir o modal e confirmar seria eliminado sem o dono ver | **Ajustado:** `EliminarClienteInput` ganha `contatos: ChaveCliente[]` (os que o modal mostrou, `default([])`); dentro da trava, grupo diferente ⇒ `409 CLIENTE_EM_ALTERACAO` sem escrever |
| A6 | média | `take` no `contatosJuntados` poderia deixar contato fora da eliminação | **Ajustado:** leitura do grupo sem `take`; mais de 4 contatos ⇒ erro (falha fechada); `take` só na exibição |
| G1 | média (obrigatório) | `principalValor: undefined` no `where` do Prisma alcançaria todos os vínculos do tenant (eliminação anonimizaria quem não pediu) | **Ajustado:** helpers únicos `colunasDaChave`/`colunasDaPrincipal` que lançam com valor vazio, usados em todo `where`/`data` do vínculo; gate (c) exige; testes com `undefined` e `""` |
| G3 | baixa | Comparar chaves por referência levaria o pedido ao `CHECK`/único do banco e o erro cru (com e-mail) ao log | **Ajustado:** comparar por `chaveDoMapa`; `P2002`/violação do `CHECK` viram `409` sem logar o erro cru |
| G4 | baixa | `...whereDoGrupo` espalharia um `OR` | **Ajustado:** `AND: [{ OR: … }]` |
| G2 | baixa | `juncao.gate` sem prova de alcance a partir de público/notificação/admin | **Ajustado:** (c) do `juncao.gate` reusa a busca de alcance do `anotacoes.gate` |
| G5 | baixa | `VinculoTipo`/`VinculoLido` já existem em `services/tipos/` | Gate casa `vinculoCliente` e o nome da tabela, nunca só "vinculo" |
| G6 | baixa | Eliminar um grupo leva o principal e os contatos | Modal: "Para eliminar só um contato, separe-o antes." |
| G7 | baixa | O quadro de notas da reserva não filtra status: um hold com o e-mail de um contato mostra as notas do grupo | Aceito (dentro do tenant, como hoje) |
| P1 | alta | Chave de cache errada no D10 (`["agendamento","clientes"]` não existe; é `["agendamento","reservas","clientes"]`) | **Ajustado:** invalidar `["agendamento","reservas"]` e `["agendamento","anotacoes"]`, como o `useEliminarCliente` |
| P2 | alta | `contatosJuntados` só chega com o detalhe; o rodapé aparece antes (resumo da lista) | **Ajustado:** "Juntar" e "Eliminar" desabilitados até o detalhe chegar |
| P3 | média | Esc fecha o detalhe junto com o modal | **Ajustado:** guarda `!juntando && !eliminando` no `onFechar` do sheet |
| P4 | média | Sem debounce reaproveitável; `useClientes` sem `enabled` | **Ajustado:** extrair `useBuscaComEspera`; `useClientes` ganha `enabled` |
| P5 | média | Rodapé não cabe em 320 px | **Ajustado:** `flex-wrap gap-2` |
| P6 | média | Modal deve usar `resumo.chave` (a principal do servidor), não a prop | **Ajustado** |
| P7 | baixa | Eliminar pela chave da prop (B) refaria o detalhe e mostraria 404 na saída | **Ajustado:** remover também o detalhe da chave da prop |
| P8 | baixa | `useConfirm` já existe no `@aurea/ui` | **Ajustado:** "Separar" usa `useConfirm`; a confirmação do juntar fica no próprio modal |
| P9 | baixa | A tarefa P4 não fazia nada | **Ajustado:** helpers puros em `lib/clientes.ts` (`rotuloContato`, `semOProprio`, `textoIncluiTambem`) com teste |
| P10 | baixa | Erros do juntar devem ficar no modal; 404/409 relêem | **Ajustado:** erro dentro do modal; invalidação no erro |
| A7 | baixa | C10 falso para contato de telefone (reserva nova sempre tem e-mail); comentário do `ClienteResumo.email` | **Ajustado** na spec e no contrato |
| A8 | baixa | `juncao.gate` sem excluir `*.spec.ts`; nomes de índice no padrão do Prisma; `chaveDoMapa` no painel | **Ajustado** |

## Riscos aceitos dos validadores

G7 (quadro de notas de um hold), desempenho da lista (R3 da spec).
