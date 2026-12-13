# Tarefas — [0025] Tipos que complementam o serviço

> Branch: `feat/0025-tipos-que-complementam-o-servico`, a partir de `staging` (não existe
> `sprint-NN`). O merge é do Augusto.

## contracts (@aurea/contracts)

- [x] **T-C1 — `limites.ts`.** Aceite: `MIN_DURACAO_MIN`, `MAX_DURACAO_MIN`, `MAX_VALOR_CENTAVOS`
  e `MAX_BUFFER_MIN` saem de `index.ts` e vão para `limites.ts`, reexportados com o mesmo nome. Os
  testes existentes do contrato passam sem mudança.
- [x] **T-C2 — `tipos.ts` (D2).** Contém limites, `OpcaoTipoInput`, `TipoInput`, `OpcaoTipo`,
  `Tipo`, `DefinirTiposDoServicoInput`, `TipoPublico`, `Escolha`, `EscolhasGravadas`, `lerEscolhas`,
  `OpcoesIds` e `descreverServicoComEscolhas`. Aceite (`tipos.spec.ts`):
  - nome com quebra de linha é recusado;
  - opção repetida (maiúscula ou minúscula) é recusada;
  - 0 ou 21 opções são recusadas;
  - acréscimo negativo, fracionado ou acima do teto é recusado;
  - vínculo com 6 tipos ou com `tipoId` repetido é recusado;
  - `lerEscolhas(lixo)` devolve `[]`;
  - `descreverServicoComEscolhas` dá "Corte" sem escolhas e "Pintar (Cor: Loiro; Adicionais: A, B)"
    com escolhas.
- [x] **T-C3 — `index.ts`.** Mudam `Servico.tipos`, `ServicoPublico.tipos`, `ItemHoldInput.opcoes`
  (default `[]`), `ConsultarSlotsQuery.opcoes` (string com teto, dividida por vírgula, validada como
  uuid, até 20) e `escolhas` nos itens público e do painel. Aceite:
  - um hold sem `opcoes` segue válido e vira `[]`;
  - `opcoes=a,b` vira array;
  - uma string de mais de 800 caracteres é recusada;
  - um id que não é uuid é recusado.
- [x] **T-C4 — build do pacote e testes do contracts verdes.**

## api

- [x] **T-API-1 — schema e migration (D1).** Aceite:
  - `migrate dev` gera `…_0025_tipos_do_servico` com três tabelas (todas com `tenantId` e índice)
    e `escolhas JSONB NOT NULL DEFAULT '[]'`;
  - `prisma generate` ok.
  
  Invariante: isolamento.
- [x] **T-API-2 — `resolverEscolhas` puro e `tiposDoServicoSelect` (D3).** A função roda sempre.
  Casos de teste:
  - **tipo obrigatório com `opcaoIds = []` → `OPCAO_OBRIGATORIA`** (guard S1);
  - sem tipo e sem ids, devolve a duração e o valor base e escolhas vazias;
  - id repetido → `OPCAO_INVALIDA`;
  - opção de tipo não vinculado → `OPCAO_INVALIDA`;
  - opção cujo `tenantId`, ou cujo `tipo.tenantId`, é outro → `OPCAO_INVALIDA`;
  - duas opções em tipo de "uma opção" → `OPCAO_UNICA`;
  - várias opções em tipo de "várias" passam;
  - os acréscimos somam;
  - acima de 720 min ou de R$ 1.000.000,00 → `422 OPCOES_EXCEDEM_LIMITE`;
  - a ordem segue vínculo e depois opção.

  O fragmento tem `where: { tenantId, tipo: { tenantId } }` e `where: { tenantId }` nas opções.
  Invariantes: isolamento e superfície.
- [x] **T-API-3 — CRUD de tipos (D8).** Os quatro serviços, com testes:
  - criar acima de `MAX_TIPOS` → `422 LIMITE_TIPOS`;
  - criar com `id` de opção → `400`;
  - editar tipo de outro tenant → `404 TIPO_NOT_FOUND`;
  - editar com `id` de opção de outro tipo ou tenant → `404 OPCAO_NOT_FOUND`, sem gravar nada;
  - `P2003` na gravação, ou tipo sumido na releitura → `404 TIPO_NOT_FOUND` (guard A-I3);
  - editar remove as ausentes, atualiza as presentes e cria as novas, sempre com
    `{ tipoId, tenantId }`;
  - excluir de outro tenant → `404`.
  
  Invariante: isolamento.
- [x] **T-API-4 — vínculo e `mapServico` (D8).** Casos de teste:
  - serviço de outro tenant → `404`;
  - tipo de outro tenant, na contagem → `400 TIPO_INVALIDO`, sem gravar;
  - `P2003` na gravação (tipo excluído no meio) → `400 TIPO_INVALIDO`;
  - a gravação substitui por `{ servicoId, tenantId }` com `ordem`;
  - listar, criar, editar e alternar serviço devolvem `tipos`;
  - o select de `tipos` filtra `tenantId`;
  - `isolamento.spec.ts` segue verde (`s.tipos ?? []`).
  
  Invariante: isolamento.
- [x] **T-API-5 — motor (D4).** Casos de teste:
  - com `opcoes` cujo acréscimo é de 30 min, os slots têm 60 min e o passo muda;
  - **sem `opcoes`, num serviço com tipo obrigatório → `400 OPCAO_OBRIGATORIA`**;
  - `duracaoMin` substitui a duração;
  - `duracaoMin` 0 ou fracionado → erro, e o laço não roda; acima de 720 passa (item antigo);
  - `opcoes` e `duracaoMin` juntos → erro;
  - par inativo → vazio **sem** resolver as opções (guard A-S5).

  O select do motor ganha `valorCentavos`. Os fakes de `slots.spec.ts`, `slots.http.spec.ts` e
  `superficie.http.spec.ts` ganham `tipos: []` e `valorCentavos`. Invariante: superfície.
- [x] **T-API-6 — hold com snapshot (D5).** Casos de teste:
  - a reserva grava `escolhas`, `duracaoMin` e `valorCentavos` com acréscimos, e `fim` estendido;
  - o conflito do carrinho (0022) usa a duração estendida;
  - **hold sem `opcoes`, num serviço com tipo obrigatório → `OPCAO_OBRIGATORIA`, sem lock**
    (guard S1);
  - a escolha inválida recusa **antes** de qualquer lock;
  - acima do teto → `422 OPCOES_EXCEDEM_LIMITE`;
  - o motor recebe `opcoes`;
  - `ItemEntrada.opcoes` é opcional e vira `[]`.

  O `prismaFake` de `hold.spec.ts` ganha `tipos: []` no serviço, e os testes antigos seguem com a
  mesma asserção. Invariantes: superfície e isolamento.
- [x] **T-API-7 — reagendamento com duração congelada (D6).** Casos de teste:
  - `ReagendarItemService` e `HorariosReagendamentoService` passam `duracaoMin: item.duracaoMin`
    ao motor;
  - o `update` não contém `escolhas`.

  Invariante: isolamento.
- [x] **T-API-8 — montadores, e-mail e listagem pública (D7, D8).** Casos de teste:
  - os itens público e do painel trazem `escolhas`;
  - um JSON inválido na coluna vira `[]`, e um nome com quebra de linha também (guard A-S4);
  - o e-mail em texto e em HTML mostra "Pintar (Cor: Loiro)";
  - `publico.exposicao.spec.ts` trava as chaves novas, os dois `where` aninhados com `tenantId` e a
    ausência de `tenantId` na saída.
  
  Invariante: superfície (exposição mínima).
- [x] **T-API-9 — rotas (D8, D4).** Mudanças: `GET/POST /tipos`, `PUT/DELETE /tipos/:id`,
  `PUT /servicos/:id/tipos`; as duas rotas de `/slots` montam a chamada **campo a campo** (sem
  `...q`), com `opcoes`. Teste HTTP:
  - sem sessão → 401;
  - sem assinatura → 402;
  - o corpo inválido → 400;
  - o `tenantId` vem da sessão e não do corpo;
  - no `/slots` público, `opcoes` inválido → 400;
  - uma chave extra na query (`duracaoMin=1`) não chega ao motor (guard A-S2).
  
  O `publicRoutes.gate.spec.ts` segue verde sem mudar. Invariantes: entitlement e isolamento.
- [x] **T-API-10 — typecheck, lint e `pnpm --filter @aurea/api test` verdes.**

## painel

- [x] **T-P1 — api e hooks.** Mudanças:
  - funções de tipos e de vínculo em `lib/api/agendamento.ts`, com `XInput.parse` antes de enviar;
  - `useTipos`;
  - invalidações sempre com `queryKey` (`sessao.gate.spec.ts`); excluir tipo e vincular invalidam
    `servicos`.
- [x] **T-P2 — `lib/validarTipo.ts` e spec.** Contém:
  - mensagens leigas para nome vazio, opção sem nome, opção repetida, acréscimo fora da faixa e mais
    de 20 opções;
  - `diffTipo` com o formato plano do `ConfirmarAlteracoesModal` (opção adicionada, removida e
    alterada, forma, nome).
- [x] **T-P3 — `TiposSecao` (D9).** Aceite:
  - listar, criar e editar com diff e toast;
  - excluir com `const confirmar = useConfirm()` e `perigo: true`;
  - editor de opções com adicionar e remover (teto de 20);
  - classes `primaria-*` e ações à direita.
- [x] **T-P4 — `TiposDoServico` e o card do serviço (D9).** Aceite:
  - o card vira coluna, com `<details>` "Tipos deste serviço (N)";
  - marcar e desmarcar, com "obrigatório" por tipo marcado;
  - o teto de 5 avisa;
  - "Salvar tipos" só aparece com alteração;
  - com nenhum tipo cadastrado, aparece a dica;
  - a seleção local ignora tipo que não existe mais, e o componente remonta por `key` quando o
    servidor muda.
- [x] **T-P5 — a escolha onde o serviço aparece (C11).** `ReservaDetalheSheet`, `ReagendarPicker`
  (resumo), `ConflitosExpedienteSheet`, o rótulo da `AgendaPage` e `mensagensWhatsApp` (dentro da
  função, sem mudar a chamada que o `estabelecimento.gate.spec.ts` trava) usam
  `descreverServicoComEscolhas`, com `item.escolhas ?? []`.
- [x] **T-P6 — typecheck, lint e test do painel.**

## agendar

- [x] **T-A1 — `lib/escolhas.ts` e spec (D10).** Casos de teste:
  - trocar num tipo de "uma opção";
  - desmarcar tocando na mesma;
  - acumular num tipo de "várias";
  - `faltaObrigatorio`;
  - `escolhasDoItem` na ordem do servidor;
  - `totaisDoItem` soma os acréscimos.
- [x] **T-A2 — slots e hold com opções.** Aceite:
  - o tipo inline dos parâmetros ganha `opcoes?: string[]`;
  - `useSlots` com `opcoes` na key;
  - a chamada manda `opcoes` unido por vírgula só quando não está vazio;
  - `criarHold` tipado com `z.input<typeof CriarHoldInput>`;
  - o spec de `lib/api/agendamento` cobre os dois casos;
  - o `submissoes.gate.spec.ts` segue verde.

  Invariante: superfície (o servidor valida).
- [x] **T-A3 — `AgendarPage` (D10).** Aceite:
  - o passo `opcoes` aparece só para serviço com tipo, e o Voltar respeita isso;
  - Continuar só com os obrigatórios escolhidos;
  - o rascunho de opções é zerado ao clicar num serviço, em `adicionarItem` e em `adicionarOutro`;
  - o item guarda `opcoes` e `escolhas`;
  - as linhas do carrinho e dos dados mostram a duração e o valor com acréscimos e as escolhas;
  - os totais somam os acréscimos;
  - o hold manda `opcoes`;
  - erro `OPCAO_*` nos horários mostra "Escolher de novo", que invalida `["servicos", slug]` e volta
    para o passo `opcoes`, em vez de "Tentar novamente"; no `finalizar`, o mesmo erro também
    invalida os serviços.

  Invariante: superfície (o servidor é a barreira).
- [x] **T-A4 — `ReservaTokenPage` e `format.ts`.** Aceite:
  - a linha do item, o `resumoItens` e o título de compartilhar mostram as escolhas
    (`?? []`);
  - os quatro códigos novos têm mensagem.
- [x] **T-A5 — typecheck, lint e test do agendar.**

## Docs

- [x] **T-D1 — glossário e roadmap.** Aceite:
  - "Tipo", "Opção" e "Escolha" entram no glossário;
  - o #87 fica ▶ e depois ✅ com a spec;
  - os resíduos da 0025 (FKs compostas, épocas misturadas, R1–R4) entram na seção **AB** do
    roadmap, com numeração a partir do **120**.

## Observação por opção (C12–C16, D11)

- [x] **T-O1 — contrato.** Mudanças: `textoExibivel` com spec (quebra de linha, bidi e invisível
  recusados; texto sem letra aceito), `ModoObservacao`, os campos novos, `ObservacaoEscolhida`,
  `ItemHoldInput.observacoes` com default `[]`, e `descreverServicoComEscolhas` com
  `comObservacao` (padrão sem). Build do pacote.
- [x] **T-O2 — api.** Casos de teste:
  - migration do enum e do campo;
  - o select traz `observacao`;
  - `resolverEscolhas` com as quatro regras;
  - o motor sem observação não cobra a obrigatória;
  - o hold grava o texto na cópia;
  - o e-mail **não** traz o texto (texto e HTML);
  - `publico.exposicao` com o campo novo.

  Invariante: superfície.
- [x] **T-O3 — painel.** Mudanças: o `select` de modo por opção, o `diffTipo` com o modo e o
  `comObservacao` nas telas e no `wa.me`, com spec.
- [x] **T-O4 — agendar.** Mudanças: o campo sob a opção marcada, `faltaObservacao`,
  `observacoesDoItem`, o hold e as telas, com spec.
- [x] **T-O5 — typecheck, lint e test de todos.**

## Validação final (Definition of Done)

- [x] `pnpm typecheck` e `pnpm lint` sem novos erros nos apps afetados
- [x] `pnpm --filter @aurea/api test` verde, e os testes do contracts, do painel e do agendar
- [ ] Fluxo manual validado pelo Augusto:
  - no painel, criar o tipo "Cor" com acréscimos e vinculá-lo a um serviço como obrigatório;
  - no agendar, escolher a opção, ver os horários com a duração estendida, o total e finalizar;
  - de volta ao painel, ver a escolha no detalhe e no `wa.me`, e reagendar mantendo a duração;
  - no e-mail, ver a escolha.

## Notas da implementação

- **T-P1:** o painel **não** faz `XInput.parse` antes de enviar. É o padrão do app, cuja camada
  `lib/api/` manda o objeto cru (só o `agendar` tem a regra do parse, travada por
  `submissoes.gate.spec.ts`). A validação leiga fica no `erroDoTipo`, e o servidor é a barreira.
- **Contrato:** entrou `CriarHoldInputEntrada` (`z.input`), no molde de
  `ListarMinhasReservasQueryEntrada`, para o `agendar` montar o hold sem ser obrigado a mandar
  `opcoes`.
- **Motor:** o erro de programação (`opcoes` e `duracaoMin` juntos, ou `duracaoMin` inválido) é
  `AppError 500 ERRO_INTERNO`, e é conferido antes de qualquer consulta.
- **Migration:** `20260925121915_0025_tipos_do_servico` (três tabelas e `escolhas JSONB NOT NULL
  DEFAULT '[]'`), aplicada no banco de dev. O `prisma generate` pediu que o api dev fosse parado.
- **Observação por opção (C12–C16):** migration `20260925131417_0025_observacao_da_opcao` (enum
  `ModoObservacao` e `OpcaoTipo.observacao`). O `resolverEscolhas` recebe a regra das observações
  explícita (`{ conferir: true, observacoes }` no hold, `{ conferir: false }` no motor), sem padrão.
  A observação **não** vai no e-mail nem no `wa.me` (G-2), e aparece no painel e na página da reserva.
