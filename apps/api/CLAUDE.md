# CLAUDE.md — apps/api (backend Aurea)

Backend **monólito modular** do ecossistema Aurea. Fonte de verdade dos contratos.
Antes de codar, leia a `spec.md`/`plan.md` da feature e `../../specs/system/invariantes.md`.

## Stack

Express + Prisma (PostgreSQL) + tsyringe (DI) + zod (validação) + JWT. TypeScript
estrito. Testes com Vitest.

## As 3 invariantes (obrigatórias em todo módulo)

1. **Isolamento por tenant** — toda query filtra por `tenantId`. Em rota privada, o
   tenant vem do **usuário autenticado** (`withTenant` usa `req.user.tenantId`), nunca
   de header/param. Ver `src/shared/http/middlewares/withTenant.ts`.
2. **Entitlement** — todo recurso de módulo passa por `ensureEntitlement("<key>")`
   (checa assinatura ativa/trial via `EntitlementsService`). Ver
   `src/core/subscriptions/services/EntitlementsService.ts`.
3. **Endurecimento da superfície pública** — rotas `public/*` são anônimas e expostas:
   rate-limit (`express-rate-limit`), validação forte com zod, anti-abuso. Detalhado
   por módulo na spec.

**CSRF (core/0034):** mutação com cookie sem o header `x-aurea-cliente` (`HEADER_REQUISICAO_PROPRIA`) é recusada com
`403` pelo filtro global `exigeCabecalhoProprio`, montado no `app.ts` antes do `express.json()` e das rotas. Não
monte rota antes dele (o gate `requisicaoPropria.gate.spec.ts` quebra), e todo cliente de navegador manda o header.
Teste HTTP que autentica por cookie faz `.set(CABECALHO_PROPRIO)` (`shared/testing/cabecalhoProprio.ts`).

Ordem dos middlewares:
- **Pública:** `withTenant` (slug do link) → `ensureEntitlement` → handler.
- **Privada:** `ensureAuthenticated` → `withTenant` (do usuário) → `ensureEntitlement` → handler.

## Estrutura

```
src/
  env.ts                 # env validado por zod
  app.ts / server.ts     # bootstrap Express
  container.ts           # registros tsyringe
  shared/
    errors/AppError.ts
    http/{routes,errorHandler}.ts
    http/middlewares/    # ensureAuthenticated, withTenant, ensureEntitlement
    infra/prisma/client.ts
    types/express.d.ts
  core/                  # NÚCLEO: tenants, auth, catalog, subscriptions
    <dominio>/services/<Acao>Service.ts
  modules/               # módulos de negócio (agendamento, ...)
    <key>/routes.ts + services/ + dtos/
prisma/schema.prisma     # modelos do núcleo (módulos acrescentam os seus)
```

## Padrão de slice (estilo GoStack, herdado do Iara)

- Um serviço por ação: `services/<Acao>Service.ts`, `@injectable`, único `execute()`.
- Acesso a dados via repositório: interface `repositories/I<Nome>Repository.ts` + impl
  Prisma. (No scaffold o `EntitlementsService` usa o Prisma direto por simplicidade —
  ao crescer o núcleo, extraia o repositório.)
- DTOs em `dtos/<Dominio>/`. Validação de entrada com **zod** (schemas de
  `@aurea/contracts` quando existirem).
- Erros com `AppError` (mensagens **PT-BR**).
- Registre serviços/repos no `container.ts`.

## Contratos

Tipos/enums compartilhados com o front vêm de **`@aurea/contracts`**. O contrato nasce
lá; não duplique tipos aqui.

## Comandos

```bash
pnpm --filter @aurea/api dev              # runner de dev (scripts/dev-servidor.mjs, core/0024) + tunnel; requer .env + @aurea/contracts buildado
pnpm --filter @aurea/api prisma:generate
pnpm --filter @aurea/api migrate:dev
pnpm --filter @aurea/api seed             # catálogo + tenant demo
pnpm --filter @aurea/api test             # vitest
```

## Regras

- **PT-BR** em código, comentários, erros.
- Toda mutação e todo acesso a dados de módulo respeitam as 3 invariantes — sem exceção.
- Não gere novos erros de lint. Migrations versionadas para toda mudança de schema.
- **Trava de negócio (agendamento/0033):** serializar um trecho sobre uma chave Redis é `comTrava`
  (`shared/infra/contadores/comTrava.ts`), nunca `tentarSegurar` direto — prazo fixo cai num salto de relógio do Redis.
  O corpo só **decide**; reembolso, notificação e releitura que tomaria a mesma trava rodam depois de soltar. O gate
  `travas.gate.spec.ts` trava a lista de quem chama `tentarSegurar`.
- **Ocupação da agenda (agendamento/0034):** escrita que ocupa a agenda (cria reserva, move item, confirma ou estende
  um hold) grava dentro de `comTransacaoDeOcupacao` e começa por `garantirOcupacaoLivre`
  (`modules/agendamento/services/reservas/ocupacao.ts`): trava consultiva do Postgres por (tenant, profissional) e
  releitura por intervalo. O predicado "ocupa" é o `ocupacaoAtivaWhere` (o mesmo do motor). Nada com efeito fora do
  banco dentro do corpo — ele pode ser repetido. O gate `ocupacao.gate.spec.ts` trava a lista de quem escreve
  `Reserva`/`ReservaServico`, em quatro classes: "ocupa", "libera", "anota" (agendamento/0043: só grava uma marca na
  reserva, como a `faltaEm`, sem mexer na ocupação) e "anonimiza" (agendamento/0046: só apaga os campos do cliente na
  reserva e reescreve as `escolhas` dos itens, sempre `updateMany` com `tenantId`).
- **Anotações do cliente (agendamento/0045):** só `modules/agendamento/services/anotacoes/` toca `AnotacaoCliente`, e só
  o roteador privado do módulo importa esses serviços (nada de público, notificação, worker, script ou admin; nada de
  import dinâmico). O `anotacoes.gate.spec.ts` trava; um serviço novo que leia notas entra nessa pasta. Exceções
  nomeadas: a eliminação dos dados do cliente (agendamento/0046) importa de lá o `apagarAnotacoesDoCliente` (a trava por
  cliente mudou para `services/clientes/travaCliente.ts` na 0048); a lista, o detalhe e o cliente da reserva (agendamento/0047) importam SÓ o `anotacoesDosClientes`
  (contagem e busca pelo texto, sem devolver texto) — e esses três só o roteador privado importa. A exportação da lista
  (`ExportarClientesService`/`csvClientes`) nunca alcança as notas.
- **Eliminação dos dados do cliente (agendamento/0046):** `services/eliminacao/EliminarClienteService` — só o dono
  (`ensurePapel("owner")`), uma transação, sob a trava por cliente (`services/clientes/travaCliente.ts` desde a 0048, a
  mesma da criação de nota). Anonimiza reservas e pagamentos, apaga anotações e o cadastro do consumidor, grava o registro
  append-only `agendamento_eliminacoes_cliente` (sem dado da pessoa; trigger no banco). O
  `EscritorPagamentoReserva.anonimizarConsumidor` é o único método do Escritor que recebe a `tx` do chamador, e só a
  eliminação o chama. Travado por `eliminacao.gate.spec.ts` (e pelos gates da ocupação, das anotações e das trilhas).
- **Juntar e separar clientes (agendamento/0048):** o vínculo `VinculoCliente` (chave juntada → principal) só é tocado
  por `services/juncao/` — sempre com `tenantId` e as colunas por `colunasDaChave`/`colunasDaPrincipal` (lançam com
  valor vazio). A área de clientes agrupa pelo vínculo no SQL (`consultaClientes.ts`, `LEFT JOIN` com o tenant no `ON`);
  toda entrada por chave resolve a principal no servidor (`resolverPrincipal`/`chavesDoGrupo`), e as notas, a contagem e
  a eliminação leem o grupo inteiro. A trava por cliente mora em `services/clientes/travaCliente.ts` (neutra): juntar,
  separar, eliminar e criar nota travam a PRINCIPAL e a reconferem dentro da trava. `services/juncao/` não importa
  `services/anotacoes/`. Travado por `juncao.gate.spec.ts`.
- **Desligamento (core/0024):** `process.on` só em `shared/infra/desligamento/gatilhos.ts`. Worker novo passa por
  `vigiarWorker`, `Queue` nova por `vigiarFila`, conexão Redis por `criarConexaoRedis` — é assim que entram no
  registro que o desligamento fecha (os gates `workers.gate.spec.ts` e `desligamento.gate.spec.ts` travam).
