# invariantes-guard — [0041] Excluir a conta do consumidor e apagar as sessões na suspensão

- Alvo: `spec.md`, `plan.md`, `tasks.md` (sem código ainda), confrontados com o código de `staging` no worktree.
- Data: 2026-11-10.
- Regra do congelamento: achado abaixo de **MÉDIA** é risco aceito sugerido e não bloqueia.

## Veredito

| Invariante | Veredito | Achados |
|---|---|---|
| 1. Isolamento por tenant | **GO com ajustes** | G1 (MÉDIA), G4 (BAIXA) |
| 2. Entitlement | **GO** | nenhum |
| 3. Superfície pública endurecida | **GO** | G2, G3, G5 (BAIXA) |
| **Geral** | **GO com ajustes** | aplicar G1 antes de implementar (é só gate e doc, sem mudar o desenho) |

---

## 1. Isolamento por tenant

### Cenários tentados que se sustentam

- **Sessão de outro tenant apaga conta no slug B.** O tenant vem só do slug (`publicRoutes.ts:84`,
  `withTenant.ts:20,34-39`). `LerSessaoConsumidorService.ts:66-73` devolve `null` se `sessao.tenantId` ou
  `consumidor.tenantId` diverge do tenant do slug, então `req.consumidor` fica vazio e D2 responde `401` antes de
  qualquer escrita. O cookie com `path` por slug (`cookieConsumidor.ts:28-33`) é a segunda camada. **Não falsificado.**
- **Apagar a conta de outra pessoa do mesmo tenant.** O corpo é `{ confirmacao: true }` estrito (contrato do plano),
  sem campo de identidade. `consumidorId` e `email` vêm só de `req.consumidor` (`comSessaoConsumidor.ts:45`). Para
  apagar terceiros é preciso o token de sessão dele (256 bits, só no hash `tokenHash`). **Não falsificado.**
- **Os três `deleteMany` de D1** levam `tenantId` + dono: `{ tenantId, consumidorId }`, `{ tenantId, email }`,
  `{ id, tenantId }`. O mesmo e-mail em outro tenant é outra linha (`@@unique([tenantId, email])`,
  `schema.prisma:445`). **Não falsificado.**
- **A exclusão leva reservas junto por cascata.** `Reserva` não tem FK para `Consumidor` (`schema.prisma:431-432`); a
  única relação com `onDelete: Cascade` é `SessaoConsumidor → Consumidor` (`schema.prisma:480`), que é o efeito
  desejado. `PagamentoReserva.consumidorId` é `String?` sem FK (`schema.prisma:1018`). **P1 se sustenta.**
- **Pagamento em voo recria o cadastro (C10).** Os escritores são `updateMany({ id, tenantId })`
  (`FinalizarPagamentoService.ts:352-353`, `confirmarReservaDoHold.ts:59-61`): linha apagada ⇒ 0 linhas, nada recriado.
  O único `upsert` é o `EntrarConsumidorService.ts:106`, que exige um código válido. **Não falsificado.**
- **Corrida `entrar` × exclusão (R6).** Se o `entrar` cria a sessão antes do `DELETE` do consumidor, o FK prende a linha
  e a cascata leva a sessão nova; se depois, o `INSERT` falha no FK (500 para quem tem o código). Não sobra sessão órfã
  e só quem tem o código consegue a corrida. Aceito como na spec.
- **A porta da alavanca apaga fora do tenant-alvo.** `tenantId` vem do path com `UuidParam` (`core/admin/routes.ts:158`,
  `:174`). O serviço confirma que o tenant existe antes (`AlterarStatusTenantService.ts:107-114`). O
  `deleteMany({ where: { tenantId } })` alcança só esse tenant. A porta devolve `void` (C15): o admin não recebe
  linha nem contagem. **Não é leitura cruzada nova.** A lista fechada das cinco leituras não cresce.
- **Sessão que nasce durante a suspensão.** Um `entrar` que passou pelo `withTenant` antes do commit da suspensão
  pode criar a sessão **depois** do `deleteMany`. Ela fica inerte (o `withTenant` dá `404` em toda rota pública) e
  **morre na reativação com efeito** (C13). A janela "reativado com sessão viva" fecha por construção. **Não
  falsificado.** Vale escrever isso no docstring do D3: é o motivo real de o C13 existir além do legado pré-deploy.

### G1 — MÉDIA — o gate do admin fica cego à escrita em modelo de módulo pela porta

**Cenário.** `core/admin/routes.gate.spec.ts:134-147` ("nenhum serviço de admin toca modelo de MÓDULO") é uma varredura
**textual** das fontes de `core/admin/`, e o regex de `:139-140` não lista nenhum modelo do consumidor
(`consumidor`, `sessaoConsumidor`, `codigoAcessoConsumidor`). Com a 0041:

1. a alavanca passa a **escrever numa tabela do módulo** (`agendamento_sessoes_consumidor`) por uma porta de DI que
   recebe o `Prisma.TransactionClient` **inteiro** da transação do admin (D3). O código que roda está em
   `modules/agendamento/`, fora da varredura. Uma evolução da implementação (por exemplo "aproveitar e apagar os
   códigos", ou um `reserva.updateMany` para "cancelar as futuras") ganharia o `tx` do admin e **passaria em todos os
   gates**. O propósito da guarda, impedir que a superfície mais sensível mexa em dado de módulo em silêncio, fica
   furado por indireção;
2. pior: se a implementação pular a porta e escrever `tx.sessaoConsumidor.deleteMany(...)` direto no
   `AlterarStatusTenantService` (um atalho plausível), o gate também passa, porque o regex não conhece o modelo.

Não há vazamento entre tenants **hoje** (a escrita é escopada ao tenant-alvo). O achado é a erosão da garantia
estrutural que o `CLAUDE.md` raiz chama de "travada por `core/admin/routes.gate.spec.ts`". Por isso fica em MÉDIA e
não em ALTA.

**Ajuste proposto (só gate e doc, o desenho D3 não muda):**
- (a) No `core/admin/routes.gate.spec.ts`: acrescentar ao regex `proibidos` os modelos do consumidor
  (`consumidor\.\w+|sessaoConsumidor\.\w+|codigoAcessoConsumidor\.\w+`) e, como no teste de imports de `billing`
  (`:162-177`), travar a **lista exata** das dependências que o `AlterarStatusTenantService` injeta de fora de
  `core/admin` (auditoria, convergência, aviso e o `TOKEN_REVOGAR_SESSOES_PUBLICAS`). Uma porta nova na alavanca
  passa a ser decisão de spec.
- (b) Um gate no agendamento (no `publicRoutes.gate.spec.ts` ou num `revogarSessoes.gate.spec.ts` próprio) que lê a
  fonte de `RevogarSessoesConsumidorDoTenantService.ts` sem comentários e exige que a **única** chamada a `db.` seja
  `sessaoConsumidor.deleteMany` com `where: { tenantId }`, sem leitura nem retorno de valor.
- (c) T11: registrar no `invariantes.md` §1 (bloco da alavanca, `:48-51`) e no §Invariantes da
  `core/0008` que a alavanca **escreve** uma tabela de módulo do tenant-alvo por porta, e que isso é travado pelos
  gates (a) e (b).
- Encaixe nas tasks: (a) e (b) em T5/T6, (c) em T11.

### G4 — BAIXA — `deleteMany` com filtro indefinido apaga o banco inteiro

O Prisma trata `where: { tenantId: undefined }` como **sem filtro**. Na porta, `revogar(db, undefined)` apagaria as
sessões de **todos** os tenants, e no D1 um `email` indefinido apagaria todos os códigos do tenant. Hoje não acontece:
os tipos são `string`, o path passa por `UuidParam` e o `findUnique` do tenant (`AlterarStatusTenantService.ts:107`)
falha antes. Mas a porta é um ponto de extensão genérico (R5).

**Sugestão (risco aceito se não fizer):** na implementação da porta, `if (!tenantId) throw new Error(...)` antes do
`deleteMany`, com um caso no teste unitário de T5.

---

## 2. Entitlement

### Cenários tentados que se sustentam

- **A carve-out crescendo vira tier grátis.** `excluir` só destrói dado da própria pessoa. Não serve catálogo, slot
  nem ocupação e não alcança o Stripe. Uma assinatura vencida não ganha nada com ela. A carve-out expira
  (`ensureCarveOutOuEntitlement.ts:85-88`) e o `withTenant` barra o suspenso antes (`publicRoutes.ts:84`). O
  `ALLOWLIST_CARVE_OUT` (`publicRoutes.gate.spec.ts:47-51`) cresce por decisão escrita (spec §Invariantes, C8), como
  pede o comentário do gate. **Não falsificado.**
- **Rota sem portão.** O gate de `:130-140` exige um dos dois portões em toda rota, e o de `:142-149` exige que a
  allowlist bata exatamente. T4 atualiza os dois. **Não falsificado.**
- **Sessão lida antes do 402.** A ordem portão → leitor está travada em `:173-182`, e D2 monta `comCarveOut` antes de
  `comSessaoConsumidorSemRenovar`. Fora da carve-out, o 402 sai sem ler nem apagar (T3). **Não falsificado.**
- **Classificação errada como "rota que cria ocupação".** O filtro de `:151-162` olha `"confirmar"` na
  **assinatura**. `POST /consumidor/excluir` não casa (o campo `confirmacao` está no corpo), então a contagem de 2 não
  quebra. Sem efeito colateral.
- **Alavanca do admin.** Não é rota de módulo e continua sem `withTenant`/portão (`routes.gate.spec.ts:179-188`).
  Inalterada.

**Veredito: GO.**

---

## 3. Superfície pública endurecida

### Cenários tentados que se sustentam

- **Exclusão acionada por outro site (CSRF).** Há três camadas independentes:
  1. o `exigeCabecalhoProprio` global (`app.ts:93`, `exigeCabecalhoProprio.ts:26-31`): com cookie, uma mutação sem
     `x-aurea-cliente` leva `403`. O header força o preflight, e o CORS só o libera para `CORS_ORIGINS`
     (`cors.ts:74-76`);
  2. `exigeJson` como primeira camada da rota (`exigeJson.ts:15-20`, travado em `publicRoutes.gate.spec.ts:221-234`):
     um `<form>` não manda `application/json`;
  3. `SameSite=Lax` (`cookieConsumidor.ts:27`): um `fetch` cross-site não leva o cookie.

  Além disso, o corpo exige `confirmacao: true` literal. **Não falsificado.**
- **Clickjacking** (enquadrar o `agendar` e induzir os dois toques, link e modal). Não há `frame-ancestors` nem
  `X-Frame-Options` em lugar nenhum (grep vazio em `apps/agendar` e `apps/api/src`). Mesmo assim, dentro de um iframe
  com o topo em outro site, o XHR do `agendar` para a api é cross-site para fins de cookie: o `Lax` não vai e a api
  responde `401`. **Não falsificado** (ver G5).
- **Oráculo de existência de conta.** A rota não recebe identidade. A única resposta discriminante (`204` contra
  `401`) diz se **o cookie de quem chama** é válido, que é o que o `GET /consumidor/sessao` já diz. Não há caminho
  para sondar o e-mail de terceiro. **Não falsificado.**
- **DoS / abuso barato.** A pilha é a do `sair`: limitador de leitura + agregado no router (`publicRoutes.ts:84`),
  depois o de criação + agregado na rota. Sem cookie válido, o custo é o de sempre (tenant + entitlement + um
  `findUnique` por hash, que nem roda com token mal formado, `LerSessaoConsumidorService.ts:49`). Para apagar de
  verdade é preciso uma sessão nova, e cada uma custa um código por e-mail, com os tetos da 0023. **Não falsificado.**
- **Exposição.** A resposta é `204` sem corpo. O 401 é o mesmo `CONSUMIDOR_SEM_SESSAO` das rotas da 0024
  (`publicRoutes.ts:380-382`). O admin não recebe dado de consumidor (porta `void`, C15). **Não falsificado.**
- **Ordem sessão → parse.** Sem sessão sai sempre o mesmo `401`, sem diferença pelo corpo. Com sessão e corpo
  errado, `400` sem apagar (C7). Coerente com a 0024.

### G2 — BAIXA — T3 não lista o 429 nem o 403 do CSRF como aceite

A tabela do plano cita "testes HTTP de 400/401/415/429", mas o aceite de T3 não tem o `429` nem o
`403 REQUISICAO_SEM_CABECALHO` (cookie sem `x-aurea-cliente`). O filtro é global e já tem gate, então isso não abre
nada. Mesmo assim, a memória do projeto pede cobertura HTTP de anti-abuso por rota.
**Sugestão:** em T3, acrescentar "balde de criação esgotado ⇒ 429 sem apagar" e "cookie válido sem o header próprio ⇒
403 sem apagar".

### G3 — BAIXA — a premissa "como uma falha da auditoria hoje" no `semEfeito` está errada

D3 diz que uma falha do `revogar` no ramo sem efeito "vira erro da requisição, como uma falha da auditoria hoje". Não
é assim: nesse ramo o serviço usa o `registrar` **tolerante** (`AlterarStatusTenantService.ts:117`,
`RegistrarAuditoriaService.ts:80-84` engole a falha). Com o plano, uma falha do `revogar` (que vem **antes** da
auditoria) responde `500` **sem** linha de auditoria da tentativa. Isso não fere invariante, porque o status já é
suspenso e nada abre.
**Sugestão:** corrigir a frase do D3. Ou registrar a auditoria `sem_efeito` antes do `revogar`, para a tentativa
ficar na trilha mesmo quando a limpeza falha. Teste em T6.

### G5 — BAIXA — a defesa contra clickjacking depende só do `SameSite=Lax`

Com a primeira ação destrutiva da tela, a proteção contra enquadramento passa a depender só do atributo do cookie
(e do comportamento do navegador). **Sugestão (risco aceito, fora do escopo):** um `frame-ancestors 'none'` no deploy
do `agendar`, como linha no checklist do `deploy.md` (#118).

### Risco aceito registrado (não é achado)

- **A alavanca passa a depender do módulo.** Com o `revogar` dentro da transação (D3), uma falha persistente na
  exclusão das sessões **impede a suspensão**, que é o freio anti-abuso da plataforma. Não achei como alguém de fora
  forçaria essa falha: criar sessão custa um código por e-mail, e a tabela é indexada por `tenantId`
  (`schema.prisma:482`). A troca (sem janela de "suspenso com sessão viva") é a do plano. Também resolve o
  container sem a porta registrada falhando fechado (500), o que é aceitável.

---

## Notas de citação (sem efeito no veredito)

- O plano cita `publicRoutes.ts:91` para o `use` do router. Hoje é `:84`. O `sair` está em `:351-370` e o
  `semSessaoConsumidor` em `:380-382` (o plano diz `379-381`).
- D2 pede que a rota seja declarada "depois da função". `semSessaoConsumidor` é uma `function` declaration e sofre
  hoisting, então a ordem no arquivo não importa.
