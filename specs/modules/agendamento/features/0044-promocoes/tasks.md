# Tarefas — [0044] Promoções por serviço, data e hora (#212)

> Branch: `feat/0044-promocoes` a partir de `feat/0039-recurso-por-plano` (depende do portão de recurso; não existe
> `sprint-NN`). Commits Conventional em PT-BR, pequenos.

## contracts (@aurea/contracts)
- [x] T0 — `primitivos.ts` (folha) com `DiaSemana`, `HoraMinuto`, `DataISO`, reexportados pelo `index.ts` (A2).
- [x] T1 — `promocoes.ts`: `TipoDesconto`, `DescontoPromocao`, `PromocaoInput` (estrito, limites da spec),
  `Promocao`, `SituacaoPromocao`, `LIMITE_PROMOCOES`, `PISO_PRECO_PROMOCIONAL` — testes de cada limite (nome, 1..90%,
  R$ 1..teto, ids únicos, período ≤ 366 e fim ≥ início, dias 1..7 únicos, faixa início < fim).
- [x] T2 — regra pura: `promocaoValeNoInicio`, `aplicarDesconto` (piso), `melhorPromocao` (menor preço; empate pela mais
  antiga), `situacaoDaPromocao` — testes: bordas do período e da faixa (`[início, fim)`), dia da semana fora, pausada,
  serviço fora, "todos", piso abaixo de R$ 1,00 e preço cheio menor que o piso, duas sobrepostas (% × R$), empate.
- [x] T3 — `Slot.promocao?`, `ServicoPublico.emPromocao`, itens de reserva com `valorCheioCentavos`/`promocaoNome`
  (anuláveis), `ReservaPainel.descontoCentavos`, `HoldCriado.itens[]` + `valorTotalCentavos`. Build do `contracts`.

## api
- [x] T4 — schema + migration aditiva (gerada por `prisma migrate diff` sem banco: o Docker não subiu; **aplicar com `migrate deploy` quando o banco estiver de pé**) (`Promocao`, `PromocaoServico`, enum, colunas do item) com `tenantId` e índices
  (migrate com `--skip-generate` e generate depois — memória "Migrations no dev") — invariante: isolamento.
- [x] T5 — CRUD (`Listar`, `Criar`, `Atualizar`, `Alternar`, `Excluir`): `{ id, tenantId }` em tudo; serviços conferidos
  do tenant e teto de 50 na transação; no PUT, posse (`updateMany {id, tenantId}`) ANTES de trocar os vínculos (G1); situação no fuso do tenant — invariante:
  isolamento.
- [x] T6 — rotas privadas: GET sem portão de recurso; POST/PUT/pausar/retomar/DELETE com `ensureRecurso("promocoes")`;
  `:id` uuid — invariante: entitlement. O `recursos.gate` passa a ver as rotas reais (sanidade continua verde).
- [x] T7 — `PromocoesVigentesService` (sem `recursoLiberado` ⇒ `[]` sem ler promoções; filtro por serviço; sem cache)
  + `inicioLocal.ts` (do instante + tz).
- [x] T8 — `/slots` público anotado (`AnotarPrecoNosSlotsService`: sem slot/sem vigente ⇒ devolve; só então relê o
  serviço por tenant e calcula o cheio — A3), `/servicos` com `emPromocao`; `/slots` privado intacto — invariante: superfície (só valores, nada da promoção).
- [x] T9 — hold: desconto no `ItemResolvido` com `melhorPromocao` sobre o início local; vigentes do menor ao maior dia
  e dos serviços do carrinho, fora da transação de ocupação; grava `valorCentavos`, `valorCheioCentavos`,
  `promocaoNome`; `HoldCriado` com `itens` e `valorTotalCentavos`; ajustar `hold.spec.ts` e `ocupacao.corrida.spec.ts` — invariante: superfície
  (preço nunca do cliente).
- [x] T10 — montadores (painel: cheio + nome + `descontoCentavos`; público: cheio).
- [x] T11 — `promocoes.http.spec.ts`: CRUD feliz; **cada uma das 5 rotas de escrita** sem Premium ⇒ 402
  `PLANO_INSUFICIENTE`; GET com o básico ⇒
  200 (D5); módulo vencido ⇒ 402 `ENTITLEMENT_REQUIRED`; serviço de outro tenant ⇒ 404; promoção de outro tenant
  (PUT/DELETE/pausar) ⇒ 404; 51ª ⇒ 409; corpo inválido ⇒ 400.
- [x] T12 — `promocoesPublico.http.spec.ts`: slot dentro/fora da faixa e do dia; fuso (slot 23:30 local num dia, UTC no
  outro); sobreposição; piso; opções somadas antes do desconto; selo; hold grava o desconto; carrinho com dois
  horários e preços diferentes; tenant Básico com promoção guardada ⇒ respostas iguais às de um Premium sem promoção (G6) e hold cheio; o mesmo
  instante em `Z` e em `-03:00` dá o mesmo preço (G4); `/slots` com serviço inativo segue `200` vazio (A3); campo de preço no corpo do hold
  não muda nada; resposta pública sem nome/id/regra da promoção.
- [x] T13 — `promocoes.gate.spec.ts` (a)–(e): lista fechada de quem toca os modelos, `recursoLiberado` antes, grafo de
  imports transitivo a partir de `publicRoutes.ts` e do hold, portão nas 5 rotas de escrita, fixtures que reprovam; casos em `isolamento.spec.ts` e `publico.exposicao.spec.ts`.
- [x] T14 — `pnpm --filter @aurea/api test` verde (a falha anterior do #218 à parte), typecheck e lint.

## ui
- [x] T15 — `HorarioSelecionavel.detalhe?: ReactNode` na grade (texto pequeno sob o rótulo); build do `ui`.

## painel
- [x] T16 — `lib/api/promocoes.ts`, `hooks/usePromocoes.ts`.
- [x] T17 — `PromocoesPage` (formulário + lista + diff/confirmação + pausar/retomar/excluir com confirmação; sem Premium
  ⇒ `RecursoTravado` e lista só leitura); `lib/validarPromocao.ts` e `lib/promocoes.ts` com specs.
- [x] T18 — aba "Promoções" e rota (+ `abasMobile.spec`); detalhe da reserva com o cheio riscado e o nome; área de
  clientes com "com promoção" (A4); a página espera o `carregando` (A12).
- [x] T19 — typecheck, lint e test do painel.

## agendar
- [x] T20 — `promocaoPorInicio` em `slotsParaCalendario` (+ spec); grade com o preço promocional; item do carrinho com o
  preço do horário; selo no serviço; resumo pelo `hold.valorTotalCentavos` e pelos `hold.itens`, com "O preço foi atualizado." se mudou.
- [x] T21 — typecheck, lint e test do agendar.

## docs
- [x] T22 — invariantes, glossário, context-map, deploy (migration aditiva; api primeiro), roadmap (#212 ▶/✅).

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros (contracts, api, ui, painel, agendar)
- [x] testes de contracts, api, painel e agendar verdes (api: só a falha anterior do #218)
- [x] Fluxo manual (Augusto, no browser, 2026-11-11): tenant Premium cria promoção → agendar mostra o preço no horário → reserva com
  desconto (com e sem pagamento online) → detalhe no painel; tenant Básico vê a tela travada e o agendar sem promoção
