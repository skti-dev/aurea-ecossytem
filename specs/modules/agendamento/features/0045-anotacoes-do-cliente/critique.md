# Crítica — [0045] Área de clientes — anotações sobre o cliente

- Data: 2026-11-11 (kickoff)
- Leitores adversariais: api + contracts (direto no código) e painel (independente). `agendar` não é afetado:
  nenhuma rota pública nova, `ReservaPublica`/"Minhas reservas" não mudam.
- **Veredito: GO com ajustes** — confiança **alta**. Nenhuma premissa ❌ e nenhuma invariante sem garantia. Há dois
  ajustes de severidade média: um no painel, que do jeito que está escrito viola a regra dos hooks, e um que fecha
  mais o gate. Os itens abaixo de média seguem a regra do congelamento e ficam em "Riscos aceitos".

## Premissas conferidas
| Premissa do plano | Status | Evidência real |
|---|---|---|
| `req.user.id` existe | ✅ | `shared/types/express.d.ts:9`; `ensureAuthenticated.ts:110-114` |
| `User` tem `nome` + `tenantId` | ✅ | `schema.prisma:56-86`. Ler `user` dentro do módulo não fere nenhum gate; precedente em `RenderizarAvisoEstabelecimentoService.ts:145` |
| Predicado "cliente existe" reaproveitável sem SQL cru | ✅ (ressalva) | A prova de existência da 0042 é o `$queryRaw` (`ConsultarClienteService.ts:46-49`). O `findMany` citado (`:51-58`) só lê as reservas. O `findFirst` proposto equivale ao CTE: mesmo `status`, `nome`/`telefone` não nulos, item no tenant (`consultaClientes.ts:122-129`) |
| Chave = e-mail, senão telefone | ✅ | `consultaClientes.ts:132-144` (`GROUP BY email, CASE WHEN email IS NULL THEN telefone END`), `:154-158` (`whereDaChave`), `:161-165` (`mapearCliente`). As linhas citadas no plano (`:239-244`) estão velhas: o arquivo tem 178 linhas |
| Normalização da chave bate com o gravado | ✅ | `ChaveCliente` apara e põe o e-mail em minúsculas (`contracts/.../index.ts:1117-1120`). A escrita faz o mesmo (`:595`, `trim().toLowerCase().email()`), e a 0024 fez backfill. O telefone vem de `TelefoneE164`, sem espaços. Um `""` é impossível no e-mail (`.email()`), então o `IS NULL` do SQL e o "há e-mail" do `chaveDaReserva` só divergem se o código usar *truthiness* (ver riscos) |
| Seis montadores de `ReservaPainel` | ✅ | 6 chamadores de `montarReservaPainel(` (Consultar, Impacto, Cancelar, Listar, MarcarFalta, Reagendar) |
| `clientes.gate` com lista exata da pasta | ✅ | `clientes.gate.spec.ts:32-36`. As funções novas entram em `consultaClientes.ts` sem mudar a lista |
| Tabela nova não dispara o `ocupacao.gate` | ✅ | `ocupacao.gate.spec.ts:66-69`: só escrita/SQL cru de reserva. O resumo só lê `reserva.findFirst` |
| Sem FK para `Tenant`; nada apaga tenant/reserva/usuário | ✅ | `schema.prisma:250-251`. Nenhum `tenant.delete`/`reserva.delete`/`user.delete` em `src`, `scripts` ou `seed`. A `core/limpeza` só apaga `cadastroPendente`/`tokenRedefinicaoSenha` |
| 0041 não apaga dado preso à chave | ✅ | `ExcluirContaConsumidorService.ts:39-43` |
| CSRF cobre `POST`/`PUT`/`DELETE` | ✅ | `exigeCabecalhoProprio.ts:6,27-29`. O painel manda o header em toda requisição (`painel/lib/api.ts:39-44`) |
| `{ id, tenantId }` + `count = 0` ⇒ 404 | ✅ | `AtualizarPromocaoService.ts:29`, `ExcluirPromocaoService.ts:16-17`. Teto em transação: `CriarPromocaoService.ts:25-26` |
| `instanteISO` sai com o offset do tenant | ✅ | `motor/tempo.ts:92-93` (Luxon `toISO` na zona). Combina com `rotuloDataCliente`, que corta o dia da própria string (`painel/lib/horario.ts:8`) |
| `useConfirm`/`useToast`/`mensagemErro`/`inputClass` | ✅ | `packages/ui/src/confirm.tsx:13-18` (`titulo`, `textoConfirmar`, `perigo`); `ToastContext.tsx:80`; `lib/erros.ts:9`; `campos.tsx:5-6` |
| Painel sem teste de componente | ✅ (nuance) | Nem testing-library nem jsdom. Já existem specs fora de `lib/`, como `src/estabelecimento.gate.spec.ts` |
| `rotuloDataCliente` serve à ISO com offset | ✅ (ressalva) | `painel/lib/clientes.ts:53-58`. O formato real é "qui., 12 de nov.", não "12 nov" (ver riscos) |

**Rotas.** Não há conflito. `POST /clientes/anotacoes/listar` e `POST /clientes/anotacoes` não colidem entre si nem
com `/clientes/consultar` e `/clientes/buscar` (`routes.ts:506,517`): não existe `/clientes/:param`.
`GET /reservas/:reservaId/anotacoes` não colide com `/reservas/:reservaId/pagamento/historico` (`:364`) nem com
`/itens/:itemId/...` (`:460-490`). Todas as rotas herdam `routes.ts:112-116`. `line-clamp` é nativo no Tailwind 3.4.
A chave `["agendamento","anotacoes"]` não colide com prefixo nenhum, ninguém invalida `["agendamento"]` inteiro, e o
logout faz `removeQueries` (`lib/sessao.ts:128`).

## Ajustes
| # | Sev. | Achado | Ajuste |
|---|---|---|---|
| A1 | média | **Regra dos hooks no `ReservaDetalheSheet`.** O D6 manda chamar `useResumoAnotacoesReserva(reserva.id)` "depois do bloco de telefone/WhatsApp". Mas `reserva` é `ReservaPainel \| null` (`ReservaDetalheSheet.tsx:40`), e o corpo está dentro de `{!reserva ? null : (...)}` (`:146`). Um hook ali é condicional e quebra com `reserva` nula. Além disso, o `hold` não tem consumidor (`:148-150`) e geraria um GET à toa. | Criar um subcomponente `QuadroAnotacoesCliente({ reservaId })` no molde de `<HistoricoPagamento reservaId={reserva.id} />` (`:195`), renderizado só com `reserva.consumidor` e com o hook dentro dele. Corrigir D6 e T-P5. |
| A2 | média | **Alcance do `anotacoes.gate`.** (a) varre só `apps/api/src`, mas o `ocupacao.gate` já varre `src` + `scripts/` + `prisma/seed.ts` (`ocupacao.gate.spec.ts:104-108`), e `scripts/admin.ts`/`reconciliar.ts` são pontos de entrada fora de `src`. (b) enumera três raízes (público, notificações, admin), mas há outros pontos de entrada: workers `core/avisos/worker.ts`, `core/limpeza/worker.ts`, `core/subscriptions/.../reconciliacao/worker.ts` e os scripts. A prova que dispensa enumerar raízes é a cadeia de importadores diretos. As funções do `promocoes.gate` são locais ao spec (não exportadas): importar o `.spec.ts` registraria os testes dele de novo. | (a) Varrer `src` + `scripts` + `seed`, como o `ocupacao.gate`. (b) Exigir que os importadores diretos de `services/anotacoes/*` sejam só `modules/agendamento/routes.ts` **e** que os importadores diretos de `routes.ts` sejam só `shared/http/routes.ts`. Assim workers, jobs e scripts ficam fechados sem lista. Manter o grafo transitivo a partir de `publicRoutes.ts`, `services/notificacoes/` e `core/admin/` como segunda prova. As funções (`importsDeValor`, `resolverArquivo`, `alcancaveis`) são **copiadas**, não importadas. Corrigir D5 e T-A9. |

## Riscos aceitos (abaixo de média — regra do congelamento)
Sugestões baratas para quem implementar. Nenhuma bloqueia.
- **`chaveDaReserva` por `!== null`**, não por *truthiness*, para espelhar o `email IS NULL` do SQL e o `mapearCliente`
  (`:163`). Hoje `""` não chega ao banco (`.email()`), então não há impacto real.
- **Formato do rótulo:** reaproveitar `rotuloDataCliente` dá "Ju · qui., 12 de nov." e não "Ju · 12 nov". O
  `.spec.ts` da T-P2 deve esperar o formato real. Na api, um teste fixa que `criadaEm` sai com o offset do tenant e
  não com `Z`: o contrato aceita os dois, mas o painel corta o dia da string.
- **`onError` do painel por código** (`codigoErro`, `lib/erros.ts:21-23`) com o conjunto `ANOTACAO_NAO_ENCONTRADA`,
  `LIMITE_ANOTACOES` e `CLIENTE_NAO_ENCONTRADO`, no molde de `CODIGOS_RECUSA_FALTA` (`useReservas.ts:82-83`). Não usar
  o status 404/409 cru, para não pegar o 409 de sessão divergente (`api.ts:3`). Invalidar a mais é inofensivo.
- **Query key do painel:** derivar `valor` de `chave.email`/`chave.telefone`, como em `useClientes.ts:36-37`. A
  `ChaveCliente` é união discriminada, não `{ tipo, valor }`. Na seção do detalhe, buscar só com o sheet aberto,
  como o `useCliente` (`ClienteDetalheSheet.tsx:45-47`).
- **Desempate da "última" no resumo:** usar `orderBy: [{ criadaEm: "desc" }, { id: "desc" }]`, igual à lista, para o
  quadro e o topo da lista não divergirem.
- **Editar relê a nota depois do `updateMany`.** Se uma exclusão concorrente acontecer no meio, a releitura volta
  nula: responder `404`, não `500` de parse.
- **R6 + `take: 50`:** se a corrida gravar a 51ª nota, a mais antiga some da lista até alguém excluir outra.
  Aceitável.
- **Contador `n/500`:** o painel não tem um para reaproveitar (o `MotivoModal` é do admin). Escrever no componente.
- **Linhas da tabela de premissas do plano** (`consultaClientes.ts:239-244`) estão velhas. A tabela acima traz as
  linhas atuais.
