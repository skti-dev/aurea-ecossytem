# [0019] Teto na página da área administrativa

- Status: concluída
- Tipo: correção
- Eixo: core
- Apps afetados: [ ] api  [ ] painel  [ ] agendar  [x] contracts  [ ] ui  (api: só testes)

> Item **#97** do roadmap (seção X). Mesma classe do **#81** (inteiro sem teto), achada na
> varredura da `agendamento/0021`.

## Problema / motivação

`PaginacaoQuery.pagina` (`packages/contracts/src/core/admin.ts:82`) é
`z.coerce.number().int().positive()` **sem `.max()`**. O `porPagina` tem teto (`MAX_POR_PAGINA`,
100), mas a página não, e as duas leituras paginadas fazem `skip: (pagina - 1) * porPagina`
(`ListarTenantsService.ts:55`, `ListarAuditoriaService.ts:46`).

- `?pagina=1e20` passa no zod (`Number.isInteger(1e20)` é `true` no zod 3) e vira um `skip` de
  2·10²¹, que o Prisma recusa como erro de validação → **500** em vez de 400.
- Mesmo abaixo do estouro, um `OFFSET` gigante obriga o Postgres a percorrer e descartar as
  linhas até ali: custo sem teto, numa superfície que não filtra por tenant por desenho.

Só o super-admin autenticado (com TOTP) chega lá, então o risco é baixo — mas a regra da casa é
que todo inteiro de entrada tem teto (agendamento/0019, agendamento/0021/#81, agendamento/0024 com
`MAX_PAGINA_MINHAS_RESERVAS`).

## Resultado esperado (critérios de aceite)

- **C1.** `PaginacaoQuery` recusa `pagina` acima de uma constante exportada `MAX_PAGINA_ADMIN`
  (400 pela cadeia zod já existente) e aceita exatamente o teto.
- **C2.** O teto vale para **as duas** queries que estendem `PaginacaoQuery`
  (`ListarTenantsQuery`, `ListarAuditoriaQuery`) — herdado, não redeclarado.
- **C3.** O maior `skip` possível (`(MAX_PAGINA_ADMIN - 1) × MAX_POR_PAGINA`) é inteiro seguro e
  cabe em `Int` de 32 bits — travado por teste, que quebra se subir alguma das constantes levar
  o produto além de 2³¹ − 1.
- **C4.** Teste HTTP: `GET /admin/tenants?pagina=<teto+1>` e `GET /admin/auditoria?pagina=1e20`
  respondem **400 `VALIDATION_ERROR`** com sessão de admin válida, e o serviço não é chamado
  (nem `findMany` nem `count`).
- **C5.** O teto não corta uso real: com o padrão da tela (`porPagina` 20) cobre 200 mil linhas.

## Escopo
- Dentro: constante + `.max()` no contrato; testes no contrato e na api (HTTP).
- Fora: mudar os serviços (o `skip` fica como está, agora limitado pela entrada); paginação por
  cursor; o `apps/admin` (ver R1).

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** inalterado. A superfície é a exceção declarada (0008): L1 e L4 são
  leituras cross-tenant nomeadas; esta mudança só estreita a entrada delas.
- **Entitlement:** não se aplica (área administrativa não serve módulo).
- **Superfície:** privada de plataforma (`/admin/*`, bearer + TOTP). O endurecimento é o próprio
  objetivo: validação forte do inteiro na entrada, que é onde o teto tem efeito.

## Impacto por app
- api: nenhum código; testes HTTP novos em `admin.http.spec.ts`.
- painel / agendar: nenhum.
- admin: nenhum (ver R1).
- contracts: `MAX_PAGINA_ADMIN` + `.max()` em `PaginacaoQuery.pagina`.

## Contratos de API envolvidos
`GET /admin/tenants`, `GET /admin/auditoria` — só a validação da query muda (um valor antes
aceito passa a dar 400).

## Notificações (WhatsApp / e-mail)
Nenhuma.

## Riscos / questões em aberto
- **R1.** O `Paginacao.tsx` do admin calcula `ultima = ceil(total / porPagina)` sem conhecer o
  teto. Com mais de 200 mil linhas na trilha (padrão 20 por página), o "Próxima" levaria a um 400.
  Distante (a trilha só cresce com escrita e autenticação de admin); vira resíduo no roadmap
  em vez de mexer no admin nesta spec, que é só contrato.
- **R2.** Rollback trivial: reverter o `.max()`.
