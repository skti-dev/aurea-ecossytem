# Tarefas — [0048] Área de clientes — juntar e separar clientes

> Ajustes da `critique.md` (A1–A8, G1–G6, P1–P10) entram nas tarefas abaixo.
>
> Primeira tarefa: criar a branch `feat/0048-juntar-clientes` a partir de `staging` (não existe `sprint-NN`).

## contracts (@aurea/contracts)
- [x] C1. `MAX_CONTATOS_POR_CLIENTE`, `JuntarClientesInput`, `SepararContatoInput` (estritos),
  `ClienteDetalhe.contatosJuntados` (teto 4) — critério: teste (estrito recusa campo; teto); `pnpm --filter
  @aurea/contracts build`.

## api
- [x] A1. Migration `0048_vinculos_cliente` (tabela, único, índice, `CHECK`) + modelo `VinculoCliente`; `prisma
  generate` — critério: `migrate diff` limpo contra o schema — invariante: isolamento (coluna `tenantId`).
- [x] A2. `services/juncao/grupoDoCliente.ts` (`resolverPrincipal`, `contatosJuntados`, `chavesDoGrupo`,
  `gruposDasPrincipais`, `whereDoGrupo`, `chaveDoVinculo`) — critério: `tenantId` em todo `where`, vazio lança antes de
  consultar; testes puros e com mock.
- [x] A3. `consultaClientes.ts`: `LEFT JOIN` do vínculo com `tenantId` no `ON`, chave do grupo, `GROUP BY` do grupo,
  filtro da chave depois do CTE, busca por nota no `bool_or`, `LinhaCliente`/`chaveDaLinha` novos — critério: testes do
  SQL gerado (posições, parâmetros) e lista/detalhe sem vínculo idênticos à 0047.
- [x] A4. `ConsultarClienteService` (grupo, `contatosJuntados`, notas somadas), `ListarClientesService` (notas por
  grupo), `ClienteDaReservaService` (principal) — critério: chave juntada abre o grupo (C9); mock confere `tenantId`.
- [x] A5a. Mover a trava por cliente para `services/clientes/travaCliente.ts` (+ `comTravaDosClientes`) e atualizar os
  importadores e o `anotacoes.gate` (A1).
- [x] A5. Anotações (teto de 50 por grupo — A2): listar/resumo/da reserva pelo grupo; criar resolve e trava a principal e reconfere
  (`CLIENTE_EM_ALTERACAO`); `apagarAnotacoesDoCliente(tx, tenantId, chaves[])`; `comTravaDosClientes` — critério: testes
  (nota de contato aparece no grupo; criação com chave juntada grava na principal).
- [x] A6. `JuntarClientesService` e `SepararContatoService` (D7) + `apagarVinculosDoGrupo` — critério: C4, C5, C7;
  outro tenant ⇒ 404 sem escrita; limite; já juntos; achatamento; log sem chave — invariante: isolamento.
- [x] A7. `EliminarClienteService` pelo grupo (D8), com `contatos` esperados (A5) e grupo sem `take` (A6) — critério: C11 (pendência em contato bloqueia; notas, cadastros de
  cada e-mail e vínculos apagados; contagens somadas).
- [x] A8. Rotas `POST /clientes/juntar` e `/clientes/separar` (`ensurePapel("owner")` antes do parse, `204`) + testes
  HTTP: 401, 402, 403 não-dono sem chamar o serviço, 403 sem header, 400 campo extra, `tenantId`/`autorId` do usuário.
- [x] A9. Gates: `juncao.gate.spec.ts` novo (D11) e ajustes de `clientes.gate`, `anotacoes.gate`, `eliminacao.gate` —
  critério: verdes, com fixtures que reprovam.
- [x] A10. `apps/api/CLAUDE.md`: regra da junção.

## painel
- [x] P1. `lib/api/agendamento.ts` (`juntarClientes`, `separarContato`) e hooks `useJuntarClientes`, `useSepararContato`
  (invalidam clientes, anotações e reservas).
- [x] P2. `JuntarClienteModal` (busca, sem o próprio cliente, confirmação, toast) — critério: C1–C3.
- [x] P3. `ClienteDetalheSheet`: "Também aparece como" (equipe) + "Separar" (dono, confirmação) + "Juntar com outro
  cliente" (dono) — critério: C6, C7; `EliminarClienteModal` com "Inclui também" (C11).
- [x] P4. Helpers puros em `lib/clientes.ts` (`rotuloContato`, `semOProprio`, `textoIncluiTambem`) com teste; chaves de
  cache certas, Esc, `flex-wrap`, `resumo.chave`, botões desabilitados sem detalhe, `useBuscaComEspera` (P1–P10).

## docs
- [x] D1. `context-map.md`, `invariantes.md`, `glossario.md`, `roadmap.md` (#155 6ª fatia ▶/✅).

## Definition of Done
- `pnpm --filter @aurea/contracts build`; `typecheck` + `lint` sem erro novo em api e painel; `pnpm --filter @aurea/api
  test` e `pnpm --filter @aurea/painel test` verdes.
- SQL conferido contra o Postgres local (lista, detalhe e busca com e sem vínculo).
- Fluxo manual no browser pelo Augusto (C1–C13).
