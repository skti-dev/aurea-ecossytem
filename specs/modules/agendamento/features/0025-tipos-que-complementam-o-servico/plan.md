# Plano — [0025] Tipos que complementam o serviço

## Design técnico

### D1 — Modelo de dados (api/prisma)

```prisma
/// Tipo reaproveitável (0025): uma pergunta ("Cor") vinculada a vários serviços.
model Tipo {
  id        String   @id @default(uuid())
  tenantId  String
  nome      String
  multipla  Boolean  @default(false) // false = uma opção; true = várias
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  opcoes   OpcaoTipo[]
  servicos ServicoTipo[]

  @@index([tenantId])
  @@map("agendamento_tipos")
}

/// Resposta possível de um tipo, com acréscimo de preço e de duração (0025).
model OpcaoTipo {
  id                String @id @default(uuid())
  tenantId          String
  tipoId            String
  tipo              Tipo   @relation(fields: [tipoId], references: [id], onDelete: Cascade)
  nome              String
  acrescimoCentavos Int    @default(0)
  acrescimoMin      Int    @default(0)
  ordem             Int

  @@index([tenantId])
  @@index([tipoId])
  @@map("agendamento_tipo_opcoes")
}

/// Vínculo serviço × tipo (0025). `obrigatorio` mora aqui: a mesma "Cor" pode ser obrigatória num
/// serviço e opcional em outro.
model ServicoTipo {
  tenantId    String
  servicoId   String
  tipoId      String
  obrigatorio Boolean @default(false)
  ordem       Int

  servico Servico @relation(fields: [servicoId], references: [id], onDelete: Cascade)
  tipo    Tipo    @relation(fields: [tipoId], references: [id], onDelete: Cascade)

  @@id([servicoId, tipoId])
  @@index([tenantId])
  @@index([tipoId])
  @@map("agendamento_servico_tipos")
}
```

- `Servico` ganha `tipos ServicoTipo[]`.
- `ReservaServico` ganha `escolhas Json @default("[]")`, a cópia congelada (D5).
- A migration `…_0025_tipos_do_servico` cria três tabelas e uma coluna. Em Postgres 11 ou
  superior, `ADD COLUMN … NOT NULL DEFAULT '[]'` só mexe em metadado e não reescreve
  `agendamento_reserva_servicos`.
- **FKs com cascade** já existem no módulo (`ProfissionalServico`, `DisponibilidadeSemanal` e
  `ReservaServico`). Com elas, "excluir tipo" e "remover opção" são uma operação só, sem órfão.
  Nenhuma FK aponta para `Tenant`, como nos demais modelos.

### D2 — Contrato (`packages/contracts/src/modules/agendamento/tipos.ts`, novo, exportado pelo barril do módulo)

Limites, declarados antes dos schemas:

| Constante | Valor |
|---|---|
| `MAX_TIPOS` | 50 |
| `MAX_OPCOES_POR_TIPO` | 20 |
| `MAX_TIPOS_POR_SERVICO` | 5 |
| `MAX_OPCOES_POR_ITEM` | 20 |
| `MAX_ACRESCIMO_MIN` | 480 |

O acréscimo de preço usa o `MAX_VALOR_CENTAVOS` que já existe.

Schemas:

- **`OpcaoTipoInput`:**
  - `id?: uuid`, que diz qual opção atualizar;
  - `nome: nomeExibivel(1, 60)`;
  - `acrescimoCentavos: int 0..MAX_VALOR_CENTAVOS`, com padrão 0;
  - `acrescimoMin: int 0..MAX_ACRESCIMO_MIN`, com padrão 0.
- **`TipoInput`:** `{ nome: nomeExibivel(1, 60), multipla: boolean, opcoes: OpcaoTipoInput[] 1..20 }`.
  Um refine recusa nome de opção repetido (comparação `toLocaleLowerCase("pt-BR")`) e `id` repetido.
- **`OpcaoTipo` / `Tipo`** (saída do painel): `Tipo = { id, nome, multipla, opcoes: OpcaoTipo[] }`,
  com `OpcaoTipo = { id, nome, acrescimoCentavos, acrescimoMin }`.
- **`DefinirTiposDoServicoInput`:** `{ tipos: { tipoId: uuid, obrigatorio: boolean }[] 0..5 }`,
  com refine contra `tipoId` repetido.
- **`TipoPublico`:** `{ id, nome, multipla, obrigatorio, opcoes: OpcaoTipo[] }`.
- **`Escolha`** (a cópia congelada): `{ tipo: string, opcoes: { nome, acrescimoCentavos, acrescimoMin }[] }`.
- **`EscolhasGravadas`:** `z.array(Escolha)`. A **leitura é tolerante**: quem lê a coluna usa
  `lerEscolhas(json)`, que devolve `[]` quando o parse falha. É a mesma assimetria de escrita
  estrita e leitura tolerante do `email` (0016). O `Escolha` usado na leitura valida os nomes com
  `nomeExibivel` (guard A-S4). Um JSON gravado fora da aplicação, com quebra de linha, vira `[]` em
  vez de chegar ao e-mail em texto puro. É o mesmo cuidado da `corSegura` (0015).
- **`OpcoesIds`:** `z.array(z.string().uuid()).max(MAX_OPCOES_POR_ITEM)`.
- **`descreverServicoComEscolhas(nome, escolhas)`** (função pura): sem escolhas devolve `"Corte"`;
  com escolhas, `"Pintar o cabelo (Cor: Loiro; Adicionais: Hidratação, Selagem)"`. Um helper só,
  usado pelo e-mail (api), pelo painel e pelo agendar (C11).

Alterações em `index.ts`:

- **`Servico`** ganha `tipos: { tipoId, obrigatorio }[]`, no mesmo molde de `Profissional.servicoIds`.
- **`ServicoPublico`** ganha `tipos: TipoPublico[]`.
- **`ItemHoldInput`** ganha `opcoes: OpcoesIds.default([])`. Um cliente antigo, que não manda o
  campo, segue válido.
- **`ConsultarSlotsQuery`** ganha `opcoes`. Vem pela query string, então é a string `"id1,id2"`,
  com `z.string().max(800).optional()` transformado em array por `split(",")` e passado por
  `OpcoesIds`. O `max(800)` corta a string antes do `split`: 20 uuids com vírgulas dão 739
  caracteres.
- **`ItemReservaPublica` e `ItemReservaPainel`** ganham `escolhas: z.array(Escolha)`.
  `servico.duracaoMin` e `servico.valorCentavos` continuam sendo o snapshot do item, que agora
  inclui os acréscimos.
- **O `agendar` não usa `ConsultarSlotsQuery` como tipo.** O tipo dos parâmetros é declarado inline
  em `apps/agendar/src/lib/api/agendamento.ts:68-77` (critique 🟡5). Ele ganha `opcoes?: string[]`,
  que é unido por vírgula na chamada.
- **`criarHold` no agendar** passa a tipar a entrada com `z.input<typeof CriarHoldInput>`. Com
  `.default([])`, o `z.infer` deixaria `opcoes` obrigatório para quem chama (critique 🟡6).

### D3 — Validar e calcular a escolha (api, `services/tipos/resolverEscolhas.ts`)

> **Ajustado depois do NO-GO dos dois validadores** (critique 🔴1, guard S1). A versão anterior
> não consultava os vínculos quando não vinham ids, e um `hold` sem `opcoes` contornava o tipo
> obrigatório. Agora a regra roda **sempre**.

Não há serviço nem consulta nova. Os vínculos vêm **no mesmo `servico.findFirst`** que o hold
(`CriarHoldService.ts:103-106`) e o motor (`CalcularSlotsService.ts:81-84`) já fazem, por meio de
um fragmento de select compartilhado:

```ts
// services/tipos/selectTiposDoServico.ts
export const tiposDoServicoSelect = (tenantId: string) => ({
  tipos: {
    where: { tenantId, tipo: { tenantId } },
    orderBy: { ordem: "asc" },
    select: {
      obrigatorio: true,
      tipo: {
        select: {
          id: true, tenantId: true, nome: true, multipla: true,
          opcoes: {
            where: { tenantId },
            orderBy: { ordem: "asc" },
            select: { id: true, tenantId: true, nome: true, acrescimoCentavos: true, acrescimoMin: true }
          }
        }
      }
    }
  }
}) satisfies Prisma.ServicoSelect;
```

**Função pura**, chamada **sempre**, inclusive com `opcaoIds = []`:

```ts
export function resolverEscolhas(
  tenantId: string,
  servico: { duracaoMin: number; valorCentavos: number; tipos: VinculoLido[] },
  opcaoIds: string[]
): { escolhas: Escolha[]; duracaoMin: number; valorCentavos: number }
```

Regras, na ordem:

1. **Id repetido:** `400 OPCAO_INVALIDA`.
2. **Pertença:** cada id tem de estar numa opção de um vínculo cujo `tipo.tenantId` e
   `opcao.tenantId` sejam o `tenantId`. A conferência no código é defesa em profundidade sobre o
   `where`. Se não estiver, `400 OPCAO_INVALIDA`, com a mesma mensagem para id inexistente e de
   outro tenant ("Uma das opções escolhidas não vale para este serviço.").
3. **Forma:** num tipo com `!multipla`, mais de uma escolhida dá `400 OPCAO_UNICA`.
4. **Obrigatório:** um vínculo `obrigatorio` sem escolhida dá `400 OPCAO_OBRIGATORIA`
   ("Escolha {tipo}."). Isso vale também quando `opcaoIds` vem vazio ou ausente.
5. **Tetos** (guard A-S3, critique 🟡4): `duracaoMin = base + Σ acréscimos`, e acima de
   `MAX_DURACAO_MIN` dá `422 OPCOES_EXCEDEM_LIMITE`. O mesmo vale para `valorCentavos` acima de
   `MAX_VALOR_CENTAVOS`. Como o motor e o hold chamam a mesma função, oferta e checagem recusam
   igual.
6. **Resultado:** `escolhas` na ordem do vínculo e, dentro dele, na ordem da opção. Só entram os
   tipos com ao menos uma escolhida. Duração e valor saem com os acréscimos.

Um serviço sem tipo passa pela função com `tipos: []` e `ids: []` e sai com a duração e o valor
base, sem custo além do `LEFT JOIN` do select.

### D4 — Motor: duração estendida e duração congelada (`CalcularSlotsService`)

`Entrada` ganha dois campos opcionais, e **não se usam juntos**. Se os dois vierem, o serviço
lança um erro de programação, `500`.

- **`opcoes?: string[]`** (superfície pública e `hold`), com o mesmo nome do contrato.
  - O `servico.findFirst` passa a incluir `valorCentavos` (que `resolverEscolhas` recebe) e
    `tiposDoServicoSelect(tenantId)`.
  - **Depois** do curto-circuito do par profissional × serviço inativo (guard A-S5: quem sabe o
    uuid de um serviço inativo não consegue sondar as opções dele), a duração passa a ser
    `resolverEscolhas(tenantId, servico, opcoes ?? []).duracaoMin`.
  - A resolução roda **também quando `opcoes` não vem**. Assim uma consulta sem escolha, num
    serviço com tipo obrigatório, dá `400 OPCAO_OBRIGATORIA` em vez de devolver uma grade com a
    duração base.
- **`duracaoMin?: number`**, só para uso interno (reagendamento, R4). Substitui a resolução e usa
  a duração **congelada** do item.
  - Guard A-S2: o valor é validado como `Number.isInteger(d) && d >= 1`, e o contrário é
    `AppError 500`. **Sem teto**: itens anteriores à 0021 podem ter mais de 720 min e hoje reagendam
    normalmente (revalidação). Sem isso, um passo 0 travaria o laço de `gerarSlots.ts:85`.
  - Itens anteriores à 0021, de 1 a 4 min, continuam reagendáveis com a grade deles. Só o painel
    autenticado chega nesse caminho.

O `intervaloMin` continua sendo o do serviço ou o padrão.

**As duas rotas de `/slots` passam a montar a chamada campo a campo** (guard A-S2, critique 🟡3).
Hoje elas espalham a query (`...q`, `publicRoutes.ts:124` e `routes.ts:211`). Com o campo
`duracaoMin` no motor, um contrato futuro com essa chave deixaria um anônimo escolher a duração.
A forma nova é:

```ts
.execute({ tenantId, profissionalId: q.profissionalId, servicoId: q.servicoId, de: q.de, ate: q.ate, opcoes: q.opcoes })
```

A rota privada também passa `opcoes`. Ela não tem consumidor no painel, mas como a resolução
agora roda sempre, sem o campo ela ficaria inutilizável para serviços com tipo obrigatório.

### D5 — Hold: snapshot (`CriarHoldService`)

Para cada item, na leitura do serviço por `{ id, tenantId }` (`CriarHoldService.ts:103-106`):

- o select ganha `...tiposDoServicoSelect(tenantId)`;
- `ItemEntrada` ganha `opcoes?: string[]`, e `resolverEscolhas(tenantId, servico, it.opcoes ?? [])` roda **sempre** e já devolve a duração e o
  valor com os acréscimos, ou lança `400`/`422`. Tudo isso acontece **antes** do conflito do
  carrinho, da revalidação e das travas;
- os tetos por item garantem que 5 itens cabem no `Int` (5 × 10⁸ < 2³¹);
- `fimMs` usa a duração estendida, então o conflito dentro do carrinho (0022) já a considera;
- a revalidação no motor passa `opcoes: it.opcoes`. O motor resolve de novo com a mesma função
  pura e chega ao mesmo instante de slot;
- o `create` grava `duracaoMin`, `valorCentavos` e `escolhas`.

O vínculo é lido duas vezes por item, uma no hold e outra no motor, sempre no `findFirst` do
serviço que já existia. Não há consulta a mais.

### D6 — Reagendamento com a duração congelada (C10, R4)

- `ReagendarItemService` passa `duracaoMin: item.duracaoMin` ao motor. O `update` continua
  gravando só `inicio` e `fim`, e as `escolhas` não são tocadas.
- `HorariosReagendamentoService` seleciona `duracaoMin` do item e o passa ao motor.

### D7 — Montadores, e-mail e minhas reservas

- `montarReservaPublica` e `montarReservaPainel`: cada item ganha `escolhas: lerEscolhas(item.escolhas)`.
- `RenderizarNotificacaoService`: texto e HTML usam `descreverServicoComEscolhas(it.servico.nome, it.escolhas)`
  no lugar de `it.servico.nome`. O HTML já passa a linha pelo escape (`RenderizarNotificacaoService.ts:164,207`,
  confirmado pelos dois validadores).
- `ListarMinhasReservasService` e `ReservaResumida`: **nada muda** (fora de escopo).
- **Épocas misturadas** (critique ⚪9): o nome do serviço continua lido ao vivo e as escolhas vêm
  congeladas. Uma reserva antiga de "Pintar" cujo serviço virou "Coloração" mostra
  "Coloração (Cor: Loiro)". É o comportamento que já existe para o nome, e fica registrado.

### D8 — CRUD de tipos e vínculo (api, `services/tipos/`)

| Serviço | Rota | Regra |
|---|---|---|
| `ListarTiposService` | `GET /tipos` | `findMany({ where: { tenantId }, orderBy: { nome }, include opcoes where tenantId orderBy ordem })` |
| `CriarTipoService` | `POST /tipos` (201) | `count({ tenantId }) >= MAX_TIPOS` dá `422 LIMITE_TIPOS`. Opção com `id` na criação dá `400 OPCAO_INVALIDA`. Cria o tipo e as opções com `tenantId` e `ordem` = índice. |
| `AtualizarTipoService` | `PUT /tipos/:id` | Lê `{ id, tenantId }` (`404 TIPO_NOT_FOUND`). Cada `id` de opção tem de estar entre as opções `{ tipoId, tenantId }` (`404 OPCAO_NOT_FOUND`). Na `$transaction`: `deleteMany` das que não vieram (`{ tipoId, tenantId, id: { notIn } }`), `updateMany` de cada uma que veio (`{ id, tipoId, tenantId }`, com nome, acréscimos e ordem), `create` das novas e `updateMany` do tipo. |
| `ExcluirTipoService` | `DELETE /tipos/:id` (204) | `deleteMany({ id, tenantId })`. Se `count === 0`, `404`. A cascade leva as opções e os vínculos. |
| `DefinirTiposDoServicoService` | `PUT /servicos/:id/tipos` | Serviço `{ id, tenantId }` (`404 SERVICO_NOT_FOUND`). `tipo.count({ tenantId, id in })` tem de ser igual ao número pedido (`400 TIPO_INVALIDO`, no molde de `DefinirServicosDoProfissionalService.ts:38-49`). Na `$transaction`: `deleteMany({ servicoId, tenantId })` e `createMany` com `ordem` = índice. Se um tipo for excluído entre a contagem e a gravação, a violação de FK (`P2003`) vira `400 TIPO_INVALIDO` em vez de `500` (guard A-I3). Devolve o `Servico`. |

- **Corrida na edição de tipo** (guard A-I3): `AtualizarTipoService` trata `P2003` (opção nova com o
  tipo já excluído) como `404 TIPO_NOT_FOUND`. O `updateMany` não lança `P2025`, então a releitura
  depois da transação trata `null` também como `404`.
- **`selects.ts`:** `servicoSelect` ganha `tipos: { where: { tenantId }, select: { tipoId, obrigatorio }, orderBy: { ordem } }`
  (vira uma função do `tenantId`), com um mapper `mapServico` que lê `s.tipos ?? []`. É leitura
  privada, sem peso de segurança, e a tolerância evita quebrar os mocks de `isolamento.spec.ts:20-22`
  (critique 🟡2). Os serviços de criar, editar, alternar e listar passam a usá-lo.
- **`ListarServicosPublicoService`:** o select ganha `...tiposDoServicoSelect(tenantId)` (D3), cujo
  `where` na lista de vínculos já filtra `tenantId` **e** `tipo: { tenantId }` (guard A-I1; o
  to-one não aceita `where` próprio, critique ⚪10). O resultado é achatado para `TipoPublico`, e
  o `tenantId` lido para a conferência é descartado. O `publico.exposicao.spec.ts` é atualizado
  **de propósito**, com a lista nova de chaves, a asserção dos dois `where` aninhados com `tenantId`
  e a de que a saída não tem `tenantId`.

### D9 — Painel

- **`lib/api/agendamento.ts` e `hooks/useTipos.ts`:**
  - `useTipos` com key `["agendamento","tipos"]` e mutações de criar, editar e excluir.
  - Toda invalidação passa `queryKey` explícita, como exige o `sessao.gate.spec.ts`.
  - Excluir invalida também `["agendamento","servicos"]` (a cascade remove vínculos) e
    `definirTiposDoServico` invalida `servicos`.
- **`components/TiposSecao.tsx`** (novo), abaixo da lista de serviços na `ServicosPage`:
  - **Lista:** um card por tipo, com o nome, "uma opção" ou "várias opções" e as opções com os
    acréscimos; ações Editar e Excluir à direita.
  - **Formulário** (criar/editar, estado local no molde do editor de lembretes de
    `ConfigPage.tsx:336-378`): nome, rádio de forma, linhas de opção (nome, acréscimo em R$ e em
    min, "Remover"), "+ Adicionar opção" até 20.
  - **Validação leiga:** `lib/validarTipo.ts` com spec.
  - **Diff:** `diffTipo(antes, depois): Mudanca[]` em `lib/validarTipo.ts`, com spec, achata as
    mudanças para o formato plano de `ConfirmarAlteracoesModal.tsx:3-12` (critique 🟡7). Exemplos:
    "Opção Loiro: acréscimo R$ 30,00 → R$ 40,00", "Opção Ruivo: adicionada", "Opção Preto:
    removida".
  - **Salvar:** criar grava direto. Editar abre o diff quando há mudança e mostra o toast "Nenhuma
    alteração para salvar." quando não há, como os serviços.
  - **Excluir:** `const confirmar = useConfirm(); await confirmar({ …, perigo: true })`. O hook não
    recebe argumento (`confirm.tsx:82`). O texto é "Os serviços que usam este tipo deixam de
    perguntar. Reservas já feitas não mudam."
- **`components/TiposDoServico.tsx`** (novo), no molde de `ServicosDoProfissional`
  (`ProfissionaisPage.tsx:174-259`):
  - um checkbox por tipo e um "obrigatório" ao lado de cada marcado;
  - "Salvar tipos" só quando algo foi alterado;
  - teto de 5 com aviso;
  - sem tipo cadastrado, mostra "Cadastre tipos na seção Tipos, abaixo.";
  - **Estado velho** (critique 🟡7): a seleção local é filtrada pelos tipos que ainda existem
    (`useTipos`), e o componente é remontado por `key` quando o `servico.tipos` do servidor muda.
    Assim excluir um tipo não deixa um id órfão que daria `400` ao salvar.
- **`ServicosPage.tsx`:** o card do serviço, hoje uma linha só (`:249`), vira coluna. A linha atual
  fica em cima e o `TiposDoServico` embaixo, num `<details>` "Tipos deste serviço (N)" para a lista
  não crescer demais.
- **Onde o nome do serviço aparece com a escolha** (C11; critique 🟡7 listou os que faltavam):
  - `ReservaDetalheSheet.tsx:111`;
  - `ReagendarPicker.tsx:118`, no resumo "de → para";
  - `ConflitosExpedienteSheet.tsx:69,142`;
  - o rótulo do bloco na `AgendaPage.tsx:131`.
  
  Todos usam `descreverServicoComEscolhas(item.servico.nome, item.escolhas)`.
- **`lib/mensagensWhatsApp.ts`:** `servico` passa a ser `descreverServicoComEscolhas(...)` **dentro**
  da função. A assinatura e a chamada `mensagensDaReserva(reserva, estabelecimento)` ficam
  idênticas, como trava o `estabelecimento.gate.spec.ts:46-52`. A mensagem continua usando só o
  primeiro item.
- **Menu:** não muda. A barra inferior já tem 7 abas (`AppLayout.tsx:130`).

### D10 — Agendar

- **`lib/escolhas.ts`** (novo, puro, com spec). Trabalha com **arrays**, nunca com `Set` mutável,
  para não esbarrar no G1 do `submissoes.gate.spec.ts` (critique 🟡6).
  - `alternarOpcao(tipo, selecionadas, opcaoId)`: num tipo de "uma opção", trocar substitui e
    tocar na mesma desmarca.
  - `faltaObrigatorio(tipos, selecionadas)`: devolve o primeiro tipo obrigatório sem escolha, ou
    `null`.
  - `escolhasDoItem(tipos, selecionadas)`: devolve `Escolha[]` para exibir, na mesma ordem do
    servidor.
  - `totaisDoItem(servico, selecionadas)`: devolve valor e duração com os acréscimos, usados só
    **antes** do hold (carrinho e dados).
  
  O servidor continua sendo a barreira. Isto só guia a tela.
- **`AgendarPage.tsx`:**
  - `Passo` ganha `"opcoes"`, e o rascunho ganha `opcoes: string[]`.
  - O rascunho de opções é zerado em **todos** os lugares que zeram o rascunho: clicar num serviço
    (`:353-357`), `adicionarItem` (`:148-153`) e `adicionarOutro` (`:161-166`) (critique 🟡6).
  - Clicar num serviço com `(servico.tipos ?? []).length > 0` vai para `"opcoes"`; sem tipos vai
    para `"profissional"`, como hoje.
  - O Voltar do profissional volta para `"opcoes"` quando o serviço tem tipos.
  - `ItemCarrinho` ganha `opcoes: string[]` e `escolhas: Escolha[]`.
  - `totalValor` e `totalDuracao` somam `totaisDoItem`. As linhas do carrinho (`:466,471`) e do
    passo dados mostram **a duração e o valor do item com os acréscimos** e
    `descreverServicoComEscolhas` (C6).
  - O `hold` manda `opcoes` por item.
  - **Erro de opção nos horários** (critique 🟡6): 4xx é permanente para o `retry.ts:82`. Quando a
    consulta de slots falhar com um código `OPCAO_*`, a tela não oferece "Tentar novamente". Ela
    mostra a mensagem e um botão "Escolher de novo", que **invalida `["servicos", slug]`** (senão
    a tela voltaria com os tipos velhos e entraria em laço), zera o rascunho e volta para `"opcoes"`.
    O mesmo vale no `finalizar`: um `OPCAO_*` no hold mostra a mensagem, e o carrinho segue
    editável (remover o item e refazer).
- **`hooks/useAgendamento.ts` e `lib/api/agendamento.ts`:**
  - `useSlots` recebe `opcoes`, com key `["slots", slug, prof, serv, opcoes.join(",")]`.
  - A chamada manda `opcoes` unido por vírgula só quando não está vazio.
  - `criarHold` tipa a entrada com `z.input` (D2).
- **Tela do passo opções:** a mesma `Secao` dos outros passos; botões de alternar com
  `aria-pressed`, usando o `CARTAO`, borda `primaria` quando marcado, e o acréscimo em
  `text-sm text-gray-600`.
- **`ReservaTokenPage.tsx`:**
  - a linha do item (`:96-111`) usa `descreverServicoComEscolhas(it.servico.nome, it.escolhas ?? [])`;
  - o `resumoItens` (`:73-80`) usa o mesmo;
  - o título de compartilhar (`:121`), que a critique apontou como omitido, também.
- **`lib/format.ts`:** mensagens para `OPCAO_INVALIDA`, `OPCAO_UNICA`, `OPCAO_OBRIGATORIA` e
  `OPCOES_EXCEDEM_LIMITE`. As três primeiras dizem, em linguagem leiga, "As opções deste serviço
  mudaram. Escolha de novo." (R2).
- **Compatibilidade na leitura** (critique ⚪12): `servico.tipos ?? []` e `item.escolhas ?? []` nos
  dois fronts, para o caso de o front ser publicado antes da api. A ordem certa de deploy continua
  sendo **api primeiro**.

### D11 — Observação por opção (C12–C16)

**Modelo.** Um enum Prisma `ModoObservacao { desligada opcional obrigatoria }` e o campo
`OpcaoTipo.observacao ModoObservacao @default(desligada)`, criados na migration
`…_0025_observacao_da_opcao`. As opções existentes ficam desligadas. O texto do cliente mora
**só** na cópia congelada (`ReservaServico.escolhas`), sem coluna nova.

**Contrato:**
- `texto.ts` ganha `textoExibivel(min, max)`, com a MESMA regra de caracteres proibidos de
  `nomeExibivel`, mensagens de texto e não de nome, e sem a exigência de letra ou dígito.
- Em `tipos.ts`:
  - `ModoObservacao`;
  - `MAX_OBSERVACAO = 200`;
  - `OpcaoTipoInput.observacao` com default `desligada`;
  - `OpcaoTipo.observacao` na saída do painel e da vitrine pública;
  - `ObservacaoEscolhida = { opcaoId: uuid, texto: textoExibivel(1, 200) }`;
  - `OpcaoEscolhida.observacao?: string`, e o mesmo campo em `EscolhasGravadas`, validado na
    leitura com `textoExibivel`.
- Em `index.ts`, `ItemHoldInput.observacoes: z.array(ObservacaoEscolhida).max(MAX_OPCOES_POR_ITEM).default([])`.
- `descreverServicoComEscolhas(nome, escolhas, { comObservacao })`: com `comObservacao: true`,
  sai "Cor: Colorido — azul e rosa". **O padrão é SEM observação.** O e-mail chama sem a opção,
  e esquecer a opção em outro lugar só esconde o texto, nunca o vaza.

**Servidor** (`resolverEscolhas`). Ganha um quarto parâmetro, `observacoes?: { opcaoId, texto }[]`.
- **Ausente (`undefined`):** a regra de observação não roda. É o caminho do **motor**: a
  observação não muda a duração, e a consulta de horários não carrega texto.
- **Presente (sempre no hold, por causa do default `[]`):**
  1. `opcaoId` repetido → `OBSERVACAO_INVALIDA`;
  2. `opcaoId` que não está entre as opções escolhidas no item → `OBSERVACAO_INVALIDA`;
  3. opção com modo `desligada` e com texto → `OBSERVACAO_INVALIDA`;
  4. opção escolhida com modo `obrigatoria` sem texto → `OBSERVACAO_OBRIGATORIA`
     ("Escreva a observação de {opção}.");
  5. o texto entra na cópia congelada da opção.
- A ordem das checagens põe as regras de opção (C7) **antes** das de observação.

O `select` dos tipos (`tiposDoServicoSelect`) traz `observacao` da opção. A vitrine pública expõe
o modo, que é o mínimo para a tela saber se abre o campo.

**E-mail.** `RenderizarNotificacaoService` segue com `descreverServicoComEscolhas(nome, escolhas)`,
sem `comObservacao`. Um teste trava que o texto do cliente não aparece no texto nem no HTML.

**Painel:**
- `TiposSecao` ganha, em cada opção, um `<select>` nativo "Observação" com Desligada, Opcional e
  Obrigatória. São três opções fixas, então vale o critério da 0012 para ficar nativo.
- O `diffTipo` mostra a mudança de modo.
- O detalhe, o reagendamento, os conflitos, a agenda e o `wa.me` passam `{ comObservacao: true }`.

**Agendar:**
- O estado `observacoes: Record<opcaoId, string>` fica no rascunho.
- Na opção marcada com modo ligado aparece um `<input type="text" maxLength={200}>`, de uma linha
  (o contrato recusa quebra de linha), com rótulo "Observação" e "(opcional)" quando for o caso.
- `faltaObservacao(tipos, selecionadas, observacoes)` bloqueia Continuar.
- O item do carrinho guarda `observacoes` e a escolha com o texto, e o hold manda só as das
  opções escolhidas com texto não vazio (`observacoesDoItem`).
- A tela da reserva, o carrinho e o compartilhar mostram com observação.
- `format.ts` ganha os dois códigos novos.

**Ajustes da validação do acréscimo** (critique e guard, GO com ajustes):
- **A-1:** `observacao` entra também em `tipoSelect`/`mapTipo` (painel), `VinculoLido`, na
  montagem campo a campo da vitrine (`ListarServicosPublicoService`), em
  `CriarTipoService`/`AtualizarTipoService` e em `formDoTipo`/`paraTipoInput`. Teste: renomear um
  tipo preserva o modo das opções.
- **A-2 / G-1:** sem "`undefined` = não confere". `resolverEscolhas` recebe
  `{ observacoes, conferirObservacoes }`. O hold passa `conferirObservacoes: true` e
  `it.observacoes ?? []`; o motor passa `false` explicitamente. A regra fica fechada por padrão.
- **A-3:** `ehErroDeOpcao` passa a reconhecer `OBSERVACAO_INVALIDA` e `OBSERVACAO_OBRIGATORIA`,
  e o fluxo "Escolher de novo" vale para eles.
- **A-4:** na leitura, uma observação inválida vira `undefined` (`.catch(undefined)`) sem apagar
  a escolha.
- **A-5:** o front apara o texto e o confere com o mesmo `textoExibivel` antes de habilitar
  Continuar.
- **A-6:** o helper cerca o texto com aspas tipográficas (`Colorido — “azul e rosa”`), para ele
  não se passar por estrutura.
- **A-7:** o rótulo do bloco na agenda trunca.
- **G-2:** a observação **não** entra no `wa.me`. Lá vai só "Cor: Colorido". O lojista vê o texto
  no detalhe da reserva. Mandar 200 caracteres de um anônimo, do número do lojista, para um
  telefone que o anônimo digitou amplia o #100, e o corte em 1000 caracteres comeria o horário.
- **G-3:** resíduo no roadmap, junto do #96/#98. O link da reserva mostra a observação a quem
  recebe o e-mail. A observação nunca vira link (React, texto puro).

## Mudanças no contrato (@aurea/contracts)

Ver D2. Arquivo novo `modules/agendamento/tipos.ts`, com spec `tipos.spec.ts`. Alterações em
`modules/agendamento/index.ts`: `Servico`, `ServicoPublico`, `ItemHoldInput`, `ConsultarSlotsQuery`,
`ItemReservaPublica` e `ItemReservaPainel`.

**Sem ciclo de importação.** A versão anterior deste parágrafo descrevia um ciclo
(critique 🟡5). A direção fica assim:

- `limites.ts` recebe os limites de serviço (`MIN_DURACAO_MIN`, `MAX_DURACAO_MIN`,
  `MAX_VALOR_CENTAVOS`, `MAX_BUFFER_MIN`) e não importa nada do módulo;
- `tipos.ts` importa só de `limites.ts` e de `../../texto.js`;
- `index.ts` importa de `limites.ts` e de `tipos.ts`, e reexporta os dois.

Nenhum dos arquivos novos importa do `index.ts`, pelo mesmo aviso de `index.ts:906-911` e
`:37-39`.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Três modelos novos com `tenantId` e `@@index([tenantId])`. Todo CRUD filtra por `tenantId`; edição de opção por `{ id, tipoId, tenantId }`; vínculo confere serviço e **cada** tipo por contagem, no molde de `DefinirServicosDoProfissionalService.ts:38-49`. A resolução da escolha lê os vínculos no `findFirst` do serviço por `{ id, tenantId }`, com `where: { tenantId, tipo: { tenantId } }` nos vínculos e `where: { tenantId }` nas opções, e a função pura confere de novo `tipo.tenantId` e `opcao.tenantId` (defesa contra uma linha corrompida entre tenants). A leitura pública usa o mesmo fragmento (guard A-I1). A cópia congelada fica na linha do item, que já tem `tenantId`. | D1, D3, D8; testes T-API-3, T-API-4, T-API-6 |
| Entitlement | Rotas privadas novas no router `agendamentoRoutes`, que aplica `ensureAuthenticated, withTenant, ensureEntitlement("agendamento")` no router inteiro (`routes.ts:82-86`). Nenhuma rota pública nova; `/servicos`, `/slots` e `/reservas/hold` seguem com `comEntitlement` (`publicRoutes.ts:102,120,129`). O `publicRoutes.gate.spec.ts` continua verde sem mudança. | D8; teste HTTP de `402` em `/tipos` (T-API-7) |
| Superfície pública endurecida | Nenhuma rota nova. Entrada nova só de ids (`uuid`, teto de 20 por item, 5 itens; string da query com teto antes do `split`). Pertença, forma e obrigatório conferidos no servidor, **sempre**, também quando `opcoes` não vem (guard S1, critique 🔴1). As rotas de `/slots` montam a chamada ao motor campo a campo, e a `duracaoMin` do motor é só interna e validada (guard A-S2). Preço e duração **nunca** vêm do cliente. Tetos de duração e valor por item, iguais no motor e no hold. Rate-limit (`rateLimitPublicoCriacao` no hold, leitura no router) e honeypot inalterados. Exposição: `TipoPublico` só com id, nome, forma, obrigatório e opções (id, nome, acréscimos). Nomes do lojista com `nomeExibivel`, que recusa quebra de linha e invisíveis no e-mail em texto puro (R3). | D2, D3, D5, D8; `publico.exposicao.spec.ts` atualizado |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| O motor usa a duração como passo e como tamanho do slot, por parâmetro | ✅ | `gerarSlots.ts:57-58` (`dur`, `passo`); `CalcularSlotsService.ts:190` passa `servico.duracaoMin` |
| A ocupação usa `inicio/fim` gravados no item | ✅ | `ReservasOcupadasProvider.ts:62-79`; guard em `VerificarAgendamentosAfetadosService.ts:99,111-112` |
| Totais e visões usam o snapshot do item | ✅ | `montarReservaPublica.ts:43-53`, `montarReservaPainel.ts:44-56` |
| O reagendamento grava o `fim` com a duração congelada, mas consulta o motor com a ao vivo | ✅ (R4) | `ReagendarItemService.ts:72` × `:98-108`; `HorariosReagendamentoService.ts:39-46` |
| A timeline do painel desenha por `inicio/fim` | ✅ | `AgendaPage.tsx:128-132`, `AgendaCalendario.tsx:165-166` |
| O carrinho do agendar usa o `fim` que o servidor manda | ✅ | `AgendarPage.tsx:140` (`fimPorInicio`), `lib/carrinho.ts:3-7` |
| O router privado aplica o entitlement a toda rota | ✅ | `routes.ts:82-86` |
| O gate público não trava query strings; o select público está travado por teste | ✅ | `publicRoutes.gate.spec.ts`; `publico.exposicao.spec.ts:15-23` |
| O e-mail monta cada item a partir de `montarReservaPublica` | ✅ | `RenderizarNotificacaoService.ts:77-84,161-168` |
| A mensagem `wa.me` mora no painel | ✅ | `apps/painel/src/lib/mensagensWhatsApp.ts:37-48` |
| O agendar só submete com `XInput.parse` dentro de `lib/api` | ✅ | `apps/agendar/CLAUDE.md:44-48`, `submissoes.gate.spec.ts` |
| Existe `nomeExibivel(min, max)` reutilizável | ✅ | `packages/contracts/src/texto.ts:48` |
| Não há infra de teste de componente (painel/agendar) | ✅ | leitores; a lógica vai para `lib/*.ts` puro com spec |

## Arquivos por app (criar/alterar)

### contracts
- `src/modules/agendamento/limites.ts` (novo): os limites de serviço que hoje estão em `index.ts:45-54`
  são movidos para cá e reexportados, sem mudar o nome público.
- `src/modules/agendamento/tipos.ts` e `tipos.spec.ts` (novos).
- `src/modules/agendamento/index.ts`: reexporta; `Servico`, `ServicoPublico`, `ItemHoldInput`,
  `ConsultarSlotsQuery`, `ItemReservaPublica`, `ItemReservaPainel`.

### api
- `prisma/schema.prisma` e a migration `…_0025_tipos_do_servico`.
- `services/tipos/resolverEscolhas.ts` e `resolverEscolhas.spec.ts`; `services/tipos/selectTiposDoServico.ts` (sem serviço novo: D3).
- `services/tipos/{Listar,Criar,Atualizar,Excluir}TipoService.ts`, `DefinirTiposDoServicoService.ts`.
- `services/selects.ts` (`servicoSelect` e `mapServico`); `services/servicos/*.ts` (usam `mapServico`).
- `services/publico/ListarServicosPublicoService.ts`.
- `services/slots/CalcularSlotsService.ts` (D4).
- `services/reservas/CriarHoldService.ts` (D5), `ReagendarItemService.ts` e
  `HorariosReagendamentoService.ts` (D6), `montarReservaPublica.ts` e `montarReservaPainel.ts` (D7).
- `services/notificacoes/RenderizarNotificacaoService.ts` (D7).
- `routes.ts` (rotas novas e `/slots` campo a campo com `opcoes`), `publicRoutes.ts` (`/slots`
  campo a campo com `opcoes`).
- Testes novos: `tipos.http.spec.ts`, `services/tipos/*.spec.ts`.
- **Testes existentes que precisam de ajuste** (critique 🟡2):
  - `hold.spec.ts:41-49` e `slots.spec.ts`: o `servico` falso ganha `tipos: []`;
  - `slots.http.spec.ts:17-29` e `superficie.http.spec.ts:108-113,156-166`: os mocks de
    `servico.findFirst` ganham `tipos: []`;
  - `reagendarItem.spec.ts`: confere que `duracaoMin` chega ao motor;
  - `publico.exposicao.spec.ts`: as chaves novas;
  - `notificacoes.spec.ts`: as escolhas no e-mail.
  
  `isolamento.spec.ts:20-22` não muda, por causa do `s.tipos ?? []` no `mapServico`.

### painel
- `src/lib/api/agendamento.ts`, `src/hooks/useTipos.ts` (novo), `src/hooks/useServicos.ts`.
- `src/lib/validarTipo.ts` e `validarTipo.spec.ts` (novos).
- `src/components/TiposSecao.tsx` e `TiposDoServico.tsx` (novos); `src/pages/agendamento/ServicosPage.tsx`.
- `src/components/ReservaDetalheSheet.tsx`, `ReagendarPicker.tsx`, `ConflitosExpedienteSheet.tsx`,
  `src/pages/agendamento/AgendaPage.tsx`, `src/lib/mensagensWhatsApp.ts`.

### agendar
- `src/lib/escolhas.ts` e `escolhas.spec.ts` (novos).
- `src/pages/AgendarPage.tsx`, `src/hooks/useAgendamento.ts`, `src/lib/api/agendamento.ts` (e o spec dele).
- `src/pages/ReservaTokenPage.tsx`, `src/lib/format.ts`.

## Ordem de execução

contracts (limites → tipos → index → spec → build) → api (migration → resolução pura → CRUD e
vínculo → motor → hold → reagendamento → montadores e e-mail → rotas → testes) → painel → agendar
→ typecheck, lint e test de todos.

## Riscos / rollback

- **Rollback:** a migration só **acrescenta** (três tabelas e uma coluna com default). Reverter o
  código deixa a coluna `escolhas` ignorada e as tabelas órfãs, sem quebrar nada. Um `down` manual
  é `DROP TABLE` × 3 mais `DROP COLUMN`.
- **Compatibilidade de cliente:** `opcoes` tem default `[]` no hold e é opcional nos slots. Uma aba
  do `agendar` antiga, aberta durante o deploy, segue funcionando para serviços sem tipo. Para um
  serviço com tipo obrigatório ela recebe `OPCAO_OBRIGATORIA`, que o fallback de mensagem mostra
  (R2).
- **Ordem de deploy:** api primeiro, depois o **agendar**, depois o **painel**. Sem essa ordem, um
  lojista marca um tipo obrigatório enquanto o agendar antigo não o oferece, e o serviço fica
  impossível de reservar. Os fronts também toleram `?? []`.
- **Resíduos para o roadmap** (seção AB, a partir do #120):
  - FKs compostas `(id, tenantId)` nos três modelos novos, para o banco recusar um vínculo cruzado
    (guard A-I2);
  - "épocas misturadas" entre o nome do serviço ao vivo e a escolha congelada (critique ⚪9).
- **Build do contracts:** depois de mexer no pacote, rebuildar `contracts` antes dos apps (memória
  do dist velho).
- **R1–R4** da spec.
