# invariantes-guard — [0043] Pacote de polish da área administrativa

- Data: 2026-11-13 · Alvo: `spec.md`, `plan.md`, `tasks.md` e o código em que se apoiam.
- **Veredito: GO com ajustes.** Nenhum cenário construído consegue vazar dado de **outro** tenant, conceder entitlement
  ou abrir a superfície anônima. O que fura é mais estreito: **uma trava que o plano promete e não entrega** (G1, média):
  o gate "projeções travadas por chave" trava o **schema do contrato**, não o JSON que a api emite. Somado à porta que o
  próprio plano deixa aberta no C5 ("passar a linha inteira com `select` amplo"), uma implementação plausível alarga a
  projeção da L2 sem quebrar nenhum gate. O resto é baixo: travas do C7 com folgas (G2, G3, G6), um defeito pré-existente
  do serviço de billing que a E2 passa a disparar (G4), redação (G5, G9) e a lista de arquivos da documentação (G8).

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant (exceção do admin) | GO com ajustes (G1, G2, G3) |
| 2. Entitlement | GO com ajustes (G4, G5 — redação; nada concede acesso) |
| 3. Superfície endurecida (login do admin) | GO com ajustes (G6, G7) |
| D1 da 0008 (bearer em memória, zero `Set-Cookie`, nada de storage) | Não contradito |

## Cenários tentados

### Invariante 1 — a exceção alargada

- **L4 lê `tenant` (C2): não vaza fora da exceção.** O dado (`id`, `nome`) já sai cross-tenant na L1
  (`ListarTenantsService.ts:46-61`, projeção da 0008 §Invariantes). A consulta nova é por `id in [ids da página]`, com
  no máximo `MAX_POR_PAGINA` ids, o mesmo desenho da junção de assinaturas da L1 (`ListarTenantsService.ts:61`). O nome
  passa por `limparTextoExibivel` na tela, e o React já escapa. A folga está na trava: ver **G2**.
- **L2 lê `contaRecebimento` (C5): escopada certa, projeção mal travada.** A leitura é pela PK `tenantId`
  (`schema.prisma:1003`), com o tenant do path (`routes.ts:134-137`). Não há como pedir a conta de outro tenant. O
  furo é a projeção: ver **G1**.
- **L2 com `sincronizadoEm`/`reconciliadoEm` (C3): não fura.** São duas colunas a mais da mesma `findUnique` por
  `tenantId_moduleKey` (`DetalharTenantService.ts:63-73`).
- **E2 sobre o tenant do path: não fura.** `tenant.findUnique` pela PK, e o billing lê a linha por
  `(tenantId, moduleKey)` (`RessincronizarAssinaturaService.ts:91-99`). No gateway, a consulta é escopada pelo `sub_…`
  da nossa linha ou pelo `stripeCustomerId` do tenant. O passo 0 recusa sem customer, para o `list` nunca rodar sem
  filtro (`:114-116`). O dono do objeto é conferido com não-nulidade explícita (`:136-139`). `stripeCustomerId` e
  `stripeSubscriptionId` são `@unique` (`schema.prisma:46`, `:647`), então dois tenants não compartilham customer e
  a conferência de dono não pode ser satisfeita pelo customer de outro. A resposta (`statusStripe`, `fimDoPeriodo`) é
  desse mesmo tenant.
- **E2 como leitura não registrada:** é `POST`, e o `registrarLeituraAdmin` ignora (`registrarLeituraAdmin.ts:46`). A
  trilha é o registro, como na alavanca. Os desfechos sem trilha (400 do zod, 404, 503 sem cobrança) não entregam
  dado de tenant. Aceitável.

### Invariante 2 — a E2 concede acesso?

- **Por valor:** não. O `status` sai de `traduzirStatusStripe` sobre o que o Stripe devolveu. O plano só vira com a
  assinatura valendo (`AplicarAssinaturaStripeService.ts:112-117`). `suspensa` nunca é escrita (`:69-71`).
- **Por alvo:** não. A assinatura é a deste módulo (`escolherAssinatura`, `RessincronizarAssinaturaService.ts:186`), e
  o `moduleKey` é fixo `"agendamento"` no plano, sem entrada do cliente. Customer divergente é recusa
  (`:137-139`). A colisão de `sub_…` vira desfecho nomeado (`AplicarAssinaturaStripeService.ts:140-145`).
- **Tenant suspenso:** o freio do script (`scripts/ressincronizar.ts:130-135`) é replicado antes do Stripe. Uma
  corrida com a suspensão concorrente (check-then-act) só mexe no **espelho**, nunca no acesso, que o `withTenant`
  barra pelo `Tenant.status` (`TenantAtivoService.ts:13-16`). Ver **G4**.
- **Ordem:** aqui a E2 herda um defeito pré-existente (**G4**). Ele não concede acesso no cenário realista, mas pode
  apagar um aviso de cobrança recém-aplicado.

### Invariante 3 — `skipSuccessfulRequests`

- **Quem não tem a senha:** continua contando. Todo ramo de falha do login responde `401`
  (`AutenticarAdminService.ts:79-88`), sem `200` falso. Logo o "sucesso = `< 400`" do `express-rate-limit` (v7,
  `package.json:45`) não engole falha hoje. O R2 da spec e o teste HTTP do T6 travam o futuro.
- **Quem tem a senha:** passa a pedir desafios sem teto por IP, como o D3 declara. O TOTP continua fechado pelo
  bloqueio **por conta** (`contaDoDesafio.ts:92-93`, `:131-134`). Os erros de código continuam a contar no limitador de
  desafio. Uma consequência não está escrita no D3: ver **G6**.
- **Gate dos limitadores:** a P7 se confirma. O gate lê `max: (\d+),` e `windowMs` por regex
  (`limitadoresAnonimos.gate.spec.ts:93-98`), e uma chave a mais não o quebra. Mas também **nada trava a chave nova**:
  ver **G6**.
- **Rota nova:** fica depois do `ensureAdmin` (`routes.ts:119`). O gate de ordem (`routes.gate.spec.ts`, "`ensureAdmin`
  vem DEPOIS…") e o de rotas anônimas (`limitadoresAnonimos.gate.spec.ts:189-191`, 12 anônimas) seguem fechando. Bearer
  sem cookie, logo sem CSRF.

### D1 da 0008

O `beforeunload` (C6b) não persiste nada. A lista de proibidos (`guardas.gate.spec.ts:75`: `localStorage`,
`sessionStorage`, `document.cookie`) segue intacta, e nenhuma rota nova emite `Set-Cookie` (o gate "a sessão do admin não
é cookie" de `routes.gate.spec.ts` continua valendo). O refresh token fica corretamente fora (§Fora). **Não contradito.**

## Achados

### G1 — média — a trava de projeção do C7 trava o contrato, não a resposta da api (inv. 1)

**Cenário.** O C5 do plano deixa em aberto "tipar com `Pick` ou passar a linha inteira com `select` amplo — decidir na
implementação". A pressão vai para o segundo caminho, porque `entradaDaLinha` exige o `ContaRecebimento` inteiro
(`projetarContaRecebimento.ts:15`). A implementação plausível é:

```ts
const conta = await this.prisma.contaRecebimento.findUnique({ where: { tenantId } }); // linha inteira
recebimento: conta ? { ...conta, estado: estadoDaLinha(conta), podeCobrar: podeCobrar(estadoDaLinha(conta)) } : …
```

- **Typecheck: verde.** Propriedade vinda de *spread* não passa pela checagem de propriedade excedente do TS.
- **Gate do C7: verde.** `Object.keys(TenantAdminDetalhe.shape…recebimento.shape)` olha o **schema**, que não mudou.
- **Teste do T4: só pega o que nomeia.** Ele procura as quatro chaves nomeadas. Passam, por exemplo, `cadastroEnviado`,
  `cobrancasHabilitadas`, `recusada`, `desconectadaEm`, `semAcessoDesde`, `carimboStripeEm`, `verificadoEm`,
  `cobrancasHabilitadasDesde`, `vinculadaEm`, `criadoEm`/`atualizadoEm` e o `tenantId` (`schema.prisma:1002-1046`).
- **O caminho dos bytes.** A api não passa a saída pelo zod: `res.json(await …DetalharTenantService.execute(…))`
  (`routes.ts:136`). Só o `apps/admin` descarta as chaves no `.parse` (`lib/api/tenants.ts:44`). Os bytes atravessam a
  borda e ficam visíveis a qualquer cliente com o bearer (curl, devtools).

A frase do plano "faz verdade a frase 'alargar a projeção quebra o gate'" é falsa nesse cenário.

**Por que não é NO-GO.** O que vaza é do **mesmo** tenant do path, dentro da exceção, e não inclui as quatro chaves
sensíveis, que o T4 pega. É sobre-projeção, não cruzamento. Mas a trava que a spec vende como "provável" não trava.

**Ajuste.**
1. No C5, decidir agora, e não na implementação: `select` explícito só com os campos de `entradaDaLinha` mais
   `stripeContaId`, `origem` e `sincronizadoEm`. `entradaDaLinha` recebe um `Pick<ContaRecebimento, …>`, o que é
   mudança de tipo, não de comportamento, e o painel continua passando a linha inteira. E **objeto literal campo a
   campo** no `recebimento`, sem spread.
2. Nos testes HTTP do T3/T4, comparar `Object.keys` **exatos** do JSON com as listas literais do gate: raiz,
   `cobranca`, `recebimento` e cada `AuditoriaItem`. Não basta checar a ausência de quatro chaves. É isso que trava a
   resposta.
3. Opcional, mais forte: a rota responde `TenantAdminDetalhe.parse(…)`/`paginaDe(AuditoriaItem).parse(…)`. Com isso a
   trava por chave do contrato passa a valer também na api.

### G2 — baixa — a trava da L4 olha o `select`, não o `where` (inv. 1)

**Cenário.** `tenant.findMany({ select: { id: true, nome: true } })`, sem `where`, passa no regex proposto no C7 ("o
`select` é exatamente `{ id, nome }`"). Isso devolveria o nome de **todos** os tenants, sem paginação, na memória do
serviço. A resposta continua mapeada só para os ids da página, então nada sai pela borda. Mas é a consulta sem teto
que o `MAX_POR_PAGINA` existe para impedir (`contracts/core/admin.ts`, docstring do teto). O teste do T3 cobre isso
por comportamento (`in` com exatamente os 2 ids).

**Ajuste.** O regex do gate também exige `where: { id: { in:` na mesma chamada, além do `select`.

### G3 — baixa — a E2 não tem a lista fechada de imports externos que a E1 tem (inv. 1/2)

**Cenário.** O gate de imports de billing só casa `billing|infra/stripe` (`routes.gate.spec.ts:169`). A E1 tem, além
dele, a lista fechada de **tudo** que importa de fora de `core/admin` (`routes.gate.spec.ts:179-198`, G1 da
agendamento/0041). O C7 não estende essa lista à E2. Um
`import { ObterAssinaturaService } from "../../../subscriptions/services/…"` ou qualquer import de `modules/` no
arquivo novo passa calado. O `ObterAssinaturaService` também ressincroniza e lê `situacao`.

**Ajuste.** No T7, um `it` gêmeo para `escrita/RessincronizarAssinaturaTenantService.ts`. Externos permitidos:
`shared/errors/AppError`, `billing/services/RessincronizarAssinaturaService` e `shared/infra/stripe/StripeClient` (com
a asserção já planejada de "só `cobrancaConfigurada`"), e nenhum `modules/`. Melhor ainda: generalizar o `it`
existente para iterar sobre `SERVICOS_DE_ESCRITA` com um mapa arquivo → lista.

### G4 — baixa, pré-existente — a ressincronização aplica com a linha lida antes da ida ao Stripe (inv. 2, espelho)

**Cenário.** `RessincronizarAssinaturaService` lê `sincronizadoEm`/`cobrancaSincronizadaEm` no começo
(`RessincronizarAssinaturaService.ts:91-99`), vai ao Stripe (`:119-121`) e aplica com aquela linha
(`:146-152`, `:211-234`). A convergência resolveu o mesmo problema relendo antes de aplicar
(`ConvergirCobrancaDoTenantService.ts:137-145`, "C2"). Dois casos:

- **Pendência apagada.** Um `invoice.payment_failed` de proração é aplicado pelo webhook durante a ida ao Stripe e
  avança `cobrancaSincronizadaEm`. A E2 compara a trilha **velha** (`:221-225`), conclui "não recente" e grava
  `pagamentoPendente: false` sobre o aviso que acabou de nascer. É exatamente o caso que o docstring de `:189-209`
  existe para impedir.
- **Suspensão concorrente.** A E2 passou do passo 3 (tenant ativo). Logo depois, a E1 suspende e a convergência aplica
  `cobrancaPausada: true`. A E2 aplica o objeto pré-pausa contra o `sincronizadoEm` velho e regride o espelho para
  `false` até a próxima rodada.

Nenhum dos dois concede acesso: `status` só regride se um evento **criado depois** da resposta da E2 for aplicado nos
milissegundos antes do `update`, o que é implausível, e a suspensão barra pelo `Tenant.status`. O defeito já é
alcançável hoje pelo `GET` oportunista do painel (`ObterAssinaturaService.ts:109-140`) e pela varredura. A E2
acrescenta um gatilho humano.

**Ajuste.** O mais barato é reler a linha imediatamente antes do `aplicador.execute` e do `conciliarPendencia`, como o
C2 da convergência faz. Se ficar fora do pacote, registrar como risco aceito (R6) com o motivo "pré-existente, não
agravado de forma material".

### G5 — baixa — "o admin não escreve em `Subscription`" é verdade só no texto do gate (inv. 2, redação)

A E2 escreve `status`, `planoKey`, `fimDoPeriodo`, `cobrancaPausada` e `sincronizadoEm`
(`AplicarAssinaturaStripeService.ts:120-139`), além de `pagamentoPendente` **fora** do aplicador
(`RessincronizarAssinaturaService.ts:230-234`), tudo transitivamente. O gate "nenhum serviço de admin escreve em
`Subscription`" (`routes.gate.spec.ts:149-160`) fica verde **por construção**, porque só lê `core/admin`. É o mesmo
precedente da E1 desde a core/0035, e é seguro pelos motivos da inv. 2 acima. Mas a spec (C4, §Invariantes 2, §Fora)
diz "o admin **não** escreve em `Subscription`" e "aplica pelo caminho único", e o segundo também não é exato por causa
do `conciliarPendencia`.

**Ajuste.** Redigir como "não escreve **diretamente**; só pede ao Stripe e aplica pelo billing, com dono conferido".
Atualizar o comentário do gate (`:150-152`) e o `invariantes.md:81-84` ("o admin importa de `core/billing` só a
convergência" deixa de ser verdade).

### G6 — baixa — `skipSuccessfulRequests` sem trava, e um efeito não declarado no D3 (inv. 3)

1. Nenhum gate trava a chave nova. Um `skip: () => true`, um `skipFailedRequests: true` ou o mesmo
   `skipSuccessfulRequests` copiado para o `authRateLimiter` do assinante passa no `limitadoresAnonimos.gate.spec.ts`,
   que só olha `max`, `windowMs` e `keyGenerator` (`:81`, `:92-98`).
   **Ajuste:** no T6, uma asserção de que, nos limitadores anônimos do núcleo, a única chave `skip*` é
   `skipSuccessfulRequests: true` e ela aparece exatamente nos quatro do admin.
2. No ramo `totp_cadastro`, toda senha certa **regrava o segredo TOTP pendente** (`AutenticarAdminService.ts:100-104`).
   Sem teto para sucesso, quem tem a senha de um admin ainda não ativado pode girar o segredo sem limite e impedir a
   ativação legítima. Não é escalada: quem tem essa senha já poderia ativar o TOTP para si. Mas é efeito do D3 que o
   texto não menciona.
   **Ajuste:** uma linha no D3 e no docstring do limitador.

### G7 — baixa — a E2 espera o Stripe sem prazo (inv. 3 / disponibilidade)

O `RessincronizarAssinaturaService` chama `subscriptions.retrieve`/`list` sem `timeout`
(`RessincronizarAssinaturaService.ts:120`, `:180`). O cliente usa o padrão do SDK, de 80 s (`StripeClient.ts:42`). A
convergência, que a alavanca também espera, usa `PRAZO_STRIPE_MS = 10_000` exatamente por isso
(`ConvergirCobrancaDoTenantService.ts:16-21`, C7 do critique da 0035). Um Stripe lento segura a requisição do admin por
mais de um minuto. Sem cooldown (R1), um duplo clique dispara duas idas. Não há vazamento nem concessão; é a mesma classe
de problema que a 0035 já decidiu tratar.

**Ajuste.** Botão desabilitado enquanto a mutation está pendente, já previsto pelo padrão do `MotivoModal`, e o R1
passa a citar o prazo de 80 s como aceito. Ou aceitar um `opcoes?: { timeout }` no serviço de billing, que a varredura
e o painel ignoram.

### G8 — baixa — a troca "cinco → seis" do T13 não pega todos os lugares, e o aceite falha (documentação da exceção)

- `grep -rn "cinco leituras"` é sensível a caixa e **não** casa `routes.gate.spec.ts:37` ("As CINCO leituras").
- Lugares ausentes da lista do T13: `apps/api/src/shared/http/routes.ts:48`, `routes.gate.spec.ts:11` e `:37` (os
  docstrings do próprio gate), `invariantes.md:81-84` (imports de billing) e `invariantes.md:220-223` (os limitadores do
  admin, que ganham o `skip`).
- `specs/system/roadmap.md:235` contém a frase e está sob `specs/system`. O aceite do T13 falha enquanto o T14 não
  rodar.

**Ajuste.** Usar `grep -rni` no aceite, completar a lista e mover a linha do roadmap para o T13, ou aceitar o T13 só
depois do T14.

### G9 — baixa — "nunca pendências" não é literal: o `estado` carrega `pendências > 0` (inv. 1, redação)

`derivarEstadoContaRecebimento` usa `pendenciasAbertas` (`projetarContaRecebimento.ts:21`), então "com pendências"
revela o booleano. Isso é o mesmo que o painel já mostra ao operador não-dono (`projetarContaRecebimento.ts:45-47`), e
portanto aceitável. Já o `sincronizadoEm` da conta, que no painel é **só do dono** (`:49-55`), vai para o admin.
Também aceitável, porque o admin é a SeabraTech. Mas a spec diz "nunca pendências".

**Ajuste.** Redigir como "nunca a contagem, o prazo, Pix nem repasses; o estado `com_pendencias` é o mesmo que o
operador vê".

## Resumo dos ajustes por tarefa

| Tarefa | Ajuste |
|---|---|
| plan C5 / T4 | G1: `select` explícito + objeto literal sem spread; `Pick` em `entradaDaLinha` |
| T3, T4 | G1: `Object.keys` exatos do JSON (raiz, `cobranca`, `recebimento`, `AuditoriaItem`) |
| T7 | G2: `where: { id: { in` no regex da L4; G3: lista fechada de imports externos da E2 |
| T6 | G6: trava da chave `skip*`; D3/docstring com o efeito no `totp_cadastro` |
| T5 / riscos | G4: reler a linha antes de aplicar, ou R6 aceito; G7: botão travado + prazo no R1 |
| spec / T13 | G5, G9: redação; G8: `grep -rni`, lista completa, ordem T13/T14 |
