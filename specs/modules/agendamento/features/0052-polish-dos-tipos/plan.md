# Plano — [0052] Pacote de polish dos tipos (#122, #123, #125)

## Design técnico

### D1 — #122: serviço inativo antes da escolha (api)

No `CriarHoldService`, o `findFirst` do serviço passa a ler `ativo` também:

```ts
select: { ativo: true, duracaoMin: true, valorCentavos: true, ...tiposDoServicoSelect(tenantId) }
```

Logo depois do `if (!servico) → 404`:

```ts
// 0052 (#122, A-S5 da 0025 no hold): serviço inativo não resolve a escolha. A resposta é a MESMA que a revalidação
// daria (o motor devolve `dias: []` para inativo) — sem distinguir opção vinculada, não vinculada ou obrigatória.
if (!servico.ativo) throw new AppError("Horário indisponível.", 409, "SLOT_INDISPONIVEL");
```

- Mesma mensagem, status e código do `SLOT_INDISPONIVEL` da revalidação (`CriarHoldService.ts:220-222`): de fora, um
  inativo responde igual com qualquer `opcoes`.
- Roda **antes** do conflito do carrinho e das travas, como a escolha hoje: nada é segurado.
- Inexistente/de outro tenant segue `404 SERVICO_NOT_FOUND` (o `findFirst` não muda de `where`). Distinguir inativo de
  inexistente já era possível antes (409 × 404) e não é o oráculo do #122 (que é sobre as **opções**).
- Profissional inativo ou par prof×serviço inválido com serviço **ativo**: a escolha continua resolvida antes. Não é
  oráculo: as opções de um serviço ativo já são públicas (`GET /servicos` traz os tipos).

### D2 — #123: a escolha no texto de `servicos` (api)

Em `ListarMinhasReservasService`, ao montar `servicos`:

```ts
servicos: ordenados.map((i) => {
  const nome = nomeServico.get(i.servicoId) ?? "";
  // 0052 (#123): a escolha congelada, SEM a observação (texto livre; fica na tela da reserva, pelo token).
  return nome ? descreverServicoComEscolhas(nome, lerEscolhas(i.escolhas)) : "";
}),
```

- **Sem mudar a forma do contrato**: `servicos` continua `string[]`. Escolhido contra um campo novo `escolhas` paralelo
  (arrays casados por índice) ou contra trocar `string` por objeto (quebra o agendar antigo na ordem de deploy). O
  agendar já junta com " + " (`lib/minhasReservas.ts:30`) e passa a mostrar "Pintar o cabelo (Cor: Loiro) + Barba" sem
  mudar código de montagem.
- `descreverServicoComEscolhas` (contracts, `tipos.ts:281`) é a mesma função da tela da reserva e do e-mail, com
  `comObservacao` no default `false`.
- `lerEscolhas` é a leitura tolerante (`tipos.ts:235`): JSON torto vira `[]` → só o nome. Os nomes de tipo e opção
  passam pelo `NomeTipoOuOpcao` (`nomeExibivel`) de novo.
- Nome ausente (serviço apagado) → `""` **antes** da escolha: a tela continua ignorando (`filter(trim)`), AC6. Sem isso
  sairia " (Cor: Loiro)".
- `include: { itens: true }` já traz a coluna `escolhas` (`ListarMinhasReservasService.ts:85,93`): nenhuma leitura nova.
- Doc de `ReservaResumida.servicos` passa a dizer "nome do serviço com a escolha, sem observação".

### D3 — #125: índice do item no erro de opção (api + contracts)

**AppError com `detalhes`** (aditivo, retrocompatível):

```ts
constructor(message: string, statusCode = 400, code?: string, public readonly detalhes?: DetalhesAppError)
// DetalhesAppError = { item: number } — união FECHADA (guard A1): um `detalhes` novo exige mudar o tipo, à vista na revisão.
```

`errorHandler` inclui `detalhes` no corpo **só quando definido** (`...(err.detalhes ? { detalhes: err.detalhes } : {})`):
nenhum outro erro da api muda de corpo.

**No hold**, em volta do `resolverEscolhas` de cada item (`i` é o índice do laço, a posição do item no corpo):

```ts
const CODIGOS_DE_OPCAO = new Set(["OPCAO_INVALIDA", "OPCAO_UNICA", "OPCAO_OBRIGATORIA", "OBSERVACAO_INVALIDA", "OBSERVACAO_OBRIGATORIA"]);
try { … resolverEscolhas(…) } catch (e) {
  if (e instanceof AppError && e.code && CODIGOS_DE_OPCAO.has(e.code)) {
    throw new AppError(e.message, e.statusCode, e.code, { item: i });
  }
  throw e;
}
```

- `resolverEscolhas` continua pura e sem saber do carrinho (o motor e a anotação de preço também a usam).
- Mesma mensagem, status e código: só o `detalhes` é novo.
- `OPCOES_EXCEDEM_LIMITE` fica fora (spec, Escopo).
- O índice é do **corpo do pedido** (o cliente o conhece); nada do servidor vaza.

**Contrato** (`packages/contracts/src/modules/agendamento/index.ts`, junto do `CriarHoldInput` — não em `tipos.ts`, que não pode importar `MAX_ITENS_CARRINHO` do `index.ts` sem ciclo; crítica A2):

```ts
/** 0052 (#125): o item do carrinho que o hold recusou por opção — a posição no corpo do pedido. */
export const DetalhesErroItem = z.object({ item: z.number().int().nonnegative().max(MAX_ITENS_CARRINHO - 1) });
```

Usado pela api para tipar o que monta (`satisfies`) e pelo agendar para ler com `safeParse`.

### D4 — #125: a marca no carrinho (agendar)

- `lib/escolhas.ts`: `itemDoErroDeOpcao(erro: unknown, totalItens: number): number | null` — `ehErroDeOpcao(código)` e
  `DetalhesErroItem.safeParse(response.data.detalhes)` e `item < totalItens`; senão `null` (AC8).
- `AgendarPage`: estado `itemInvalido: ItemCarrinho | null`, guardando a **referência** do item, não o índice (um
  índice apontaria outro item depois de um Remover) nem `${servico.id}-${inicio}` (não é única: serviço repetido no
  mesmo instante com dois profissionais — crítica A4). No `catch` do `finalizar`, grava `itens[indice]`. Refazer remove
  pela referência.
- Limpa (`null`) em: `removerItem`, `adicionarItem`, `finalizar` no começo (cada tentativa recomeça), sucesso do hold.
- Item marcado no carrinho: borda `border-amber-300 bg-amber-50`, linha "As opções deste serviço mudaram." em
  `text-amber-800` (o tom do `OpcoesMudaram`, `AgendarPage.tsx:1235`) e o botão **Refazer** ao lado do Remover.
- **Refazer** = remove o item + `escolherDeNovo()` (já invalida `["servicos", slug]`, zera o rascunho e vai ao passo
  `servico`). A pessoa escolhe o serviço na lista recarregada e as opções de novo. Os outros itens ficam.
- A mensagem geral (`setErro(mensagemDeErro(e))`) continua aparecendo: ela é o aviso no topo; a marca diz qual item.
- `MinhasReservasPage`: `truncate` → `line-clamp-2` na linha dos serviços (Tailwind 3.4, embutido) — AC5.

### D5 — #125: o que mudou, item a item (agendar; acrescentado depois do teste da 1ª versão)

O `ItemCarrinho` já guarda o `servico` **como estava** quando a pessoa escolheu (com os tipos e os nomes das opções), e a
recusa por opção já invalida `["servicos", slug]`. Comparar os dois diz o que mudou, sem api nova nem dado novo:

```ts
/** lib/escolhas.ts — puro. `[]` = nenhuma diferença achada (a tela fica no aviso geral). */
export function mudancasNaEscolha(
  antigo: Pick<ServicoPublico, "tipos">,
  atual: Pick<ServicoPublico, "tipos"> | undefined,
  opcoes: readonly string[],
  observacoes: readonly ObservacaoEscolhida[]
): string[]
```

Regras, pelo **id** (renomear uma opção não é mudança que recusa):
1. `atual` ausente (saiu da lista pública: inativo/apagado) → "Este serviço não está mais disponível." e para.
2. Id escolhido que não está em nenhum tipo do `atual` → "{opção} ({tipo}) não está mais disponível.", com os nomes do
   `antigo`.
3. Tipo do `atual` obrigatório sem escolha **e** que não era obrigatório no `antigo` (ou não existia) → "Agora é preciso
   escolher {tipo}." (se já era obrigatório, a regra 2 já explicou a perda).
4. Tipo do `atual` de uma opção com mais de uma escolhida → "Em {tipo}, agora só dá para escolher uma opção."
5. Opção escolhida com modo `obrigatoria` no `atual` e sem observação no item → "Agora é preciso escrever a observação
   de {opção}."; com observação no item e modo `desligada` → "{opção} não aceita mais observação."

Na `AgendarPage`: estado `revisarOpcoes` (liga numa recusa por opção no Finalizar; desliga no hold que passa). Com ele
ligado, cada item calcula `mudancasNaEscolha(item.servico, servicos.data?.find(id), item.opcoes, item.observacoes)`;
marcado = `item === itemInvalido` **ou** alguma mudança. Texto: as mudanças em lista; sem nenhuma, "As opções deste
serviço mudaram.". Enquanto a lista não recarregou, `servicos.data` ainda é a antiga e não há diferença: o aviso geral
aparece e é trocado pelo específico quando a lista chega. O aviso do topo vira "As opções mudaram desde que você
escolheu. Veja o que refazer no carrinho." **só com item apontado pela api**; sem ele, `mensagemDeErro` (AC8; revisão
do D5, A1). No passo de horário, `OpcoesMudaram` recebe as mudanças do rascunho (o
`servico` do rascunho é o antigo) e a recusa passa a invalidar `["servicos", slug]` também ali.

Invariantes: nada muda — só UI sobre dados que a tela já tem (`GET /servicos` público, já recarregado pelo fluxo de hoje).

## Mudanças no contrato (@aurea/contracts)

- Novo: `DetalhesErroItem` (+ tipo) em `modules/agendamento/tipos.ts`, exportado pelo index do módulo.
- `ReservaResumida.servicos`: só o comentário muda (forma igual).
- Hold: corpo de erro de opção ganha `detalhes` (aditivo; o agendar lê com `safeParse`).

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Nenhuma query nova. Hold: o mesmo `findFirst({ id, tenantId })`, `ativo` a mais no `select`. Lista: a coluna `escolhas` dos itens já lidos por `{ tenantId, consumidorEmail }`. | `CriarHoldService.ts:145-148`; `ListarMinhasReservasService.ts:83-97` |
| Entitlement | Nenhuma rota nova. Hold com `comEntitlement` e a lista com o portão do router do consumidor. | `publicRoutes.ts:161-165`; rota de `/consumidor/reservas` (gate de 0024) |
| Superfície pública endurecida | #122 fecha o oráculo de opção em serviço inativo. `detalhes.item` é a posição que o cliente mandou. A lista ganha só nomes de opções escolhidas pelo dono da sessão, pela leitura tolerante, sem observação, e segue validada pelo contrato estrito. Rate-limit e `CriarHoldInput` intocados. | `CriarHoldService.ts:150-159`; `tipos.ts:207-238`; `consumidor.ts:149-165` (`.strict()`) |

## Verificação de premissas

| Premissa | Status | Evidência |
|---------|--------|-----------|
| O hold lê o serviço sem `ativo` e resolve antes da revalidação | ✅ | `CriarHoldService.ts:145-159` |
| O motor devolve `dias: []` para serviço inativo, e o hold transforma isso em `409 SLOT_INDISPONIVEL` | ✅ | `CalcularSlotsService.ts:142-144`; `CriarHoldService.ts:200-216` |
| O motor resolve a escolha só depois do curto-circuito | ✅ | `CalcularSlotsService.ts:146-153` |
| As opções de serviço ativo já são públicas | ✅ | `TipoPublico` em `GET /servicos` (`tipos.ts:180-187`) |
| `AppError`/`errorHandler` só serializam `message` e `code` hoje | ✅ | `AppError.ts:1-12`; `errorHandler.ts:9-15` |
| O agendar lê o código do erro por `response.data.code` e pode ler `detalhes` igual | ✅ | `apps/agendar/src/lib/format.ts:120-122` |
| A lista já carrega `escolhas` dos itens | ✅ | `ListarMinhasReservasService.ts:85` (`include: { itens: true }`) |
| `descreverServicoComEscolhas` omite observação por padrão | ✅ | `tipos.ts:281-291` |
| Tailwind do agendar tem `line-clamp` embutido | ✅ | `apps/agendar/package.json:41` (`^3.4.13`; embutido desde 3.3) |

## Arquivos por app (criar/alterar)

### contracts
- `src/modules/agendamento/tipos.ts` — `DetalhesErroItem`.
- `src/modules/agendamento/consumidor.ts` — comentário de `servicos`.
- `src/modules/agendamento/tipos.spec.ts` (ou o spec de tipos existente) — `DetalhesErroItem` aceita 0..4, recusa
  negativo, fracionário, 5 e string.

### api
- `src/shared/errors/AppError.ts` — `detalhes` opcional.
- `src/shared/http/errorHandler.ts` — serializa `detalhes` quando definido.
- `src/modules/agendamento/services/reservas/CriarHoldService.ts` — D1 e D3.
- `src/modules/agendamento/services/consumidor/ListarMinhasReservasService.ts` — D2.
- Testes: `hold.spec.ts` (inativo ⇒ 409 nos quatro casos, sem travar; `detalhes.item` no 2º item; outros erros sem
  `detalhes`); `reservas.http.spec.ts` (o corpo HTTP traz `detalhes` no erro de opção e não traz em outro erro);
  `minhasReservas.servicos.spec.ts` (escolha no texto, sem observação, nome ausente com escolha ⇒ `""`, JSON torto ⇒
  só o nome, `ReservaResumida` estrita passa).

### agendar
- `src/lib/escolhas.ts` — `itemDoErroDeOpcao`.
- `src/lib/escolhas.spec.ts` — índice válido, fora do carrinho, sem `detalhes`, código que não é de opção.
- `src/pages/AgendarPage.tsx` — `itemInvalido`, marca, Refazer.
- `src/pages/MinhasReservasPage.tsx` — `line-clamp-2`.

## Ordem de execução

contracts (schema + teste) → api (AppError/handler → hold → lista + testes) → agendar (lib + página) →
typecheck/lint/test de contracts, api e agendar.

## Riscos / rollback

- `detalhes` vazar em outro erro: só o hold o passa, e só nos cinco códigos (teste prende).
- Rollback: reverter os commits; nenhum dado migra.

## Ajustes da crítica e do guard (aplicados)

- Crítica A1: os mocks de serviço sem `ativo` (`hold.spec.ts`, `pagamento.http.spec.ts`, `reservas.http.spec.ts`,
  `promocoesPublico.spec.ts`, `bancoOcupacaoFake.ts`) ganham `ativo: true`; a checagem fica fechada (`!servico.ativo`).
- Crítica A2: `DetalhesErroItem` no `index.ts`. Crítica A3: `prismaReservasFake` aceita `escolhas`. Crítica A4:
  referência do item. Crítica N1: serviço inativo com profissional inexistente passa de `404` a `409` — aceito, sem
  oráculo novo. N2: erro de opção vindo da revalidação do motor sai sem `detalhes` (AC8).
- Guard A1: `detalhes` com tipo fechado. A2/A3: o teste do inativo cobre `OPCAO_UNICA` e `OBSERVACAO_OBRIGATORIA`
  (mensagens com nome de tipo/opção) afirmando "Horário indisponível." e sem `detalhes`; o `try` envolve só o
  `resolverEscolhas`. A4: o teste da lista grava observação e afirma que nem o texto nem as aspas aparecem.

### Revisão adversarial do D5 (GO com ajustes, aplicados)

- A1: o aviso "veja no carrinho" só com item apontado; sem índice, a mensagem geral. N2: chave por índice na lista de
  mudanças. N3: AC9 reescrito (a marca da api some com o carrinho; as da comparação seguem até um hold passar).
- N1 (opção movida para outro tipo, saindo de um obrigatório) e N4 (obrigatório sem opções — anterior à 0052): a tela
  cai no aviso geral, sem texto enganoso. Aceito.
