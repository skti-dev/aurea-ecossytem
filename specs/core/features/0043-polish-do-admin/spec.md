# [0043] Pacote de polish da área administrativa

- Status: concluída (aprovada pelo Augusto em 2026-11-13, com D1–D5 como recomendados; testada no browser e mergeada em `staging` em 2026-11-13)
- Tipo: melhoria (com uma correção pequena: #128)
- Eixo: core (área administrativa — `core/admin` na api e `apps/admin`)
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [x] admin  [x] contracts  [ ] ui

- Origem: o pacote "polish do admin" da **Trilha 2** do `specs/system/roadmap.md` — itens **#49, #56, #57, #59, #72,
  #128, #133** —, na sequência do pacote do painel (`core/0042`, mergeado em `staging` em 2026-11-13). Uma spec para o
  pacote, como a Trilha 2 prevê.

## Problema / motivação

Sete arestas da área administrativa, levantadas pela 0008/0010/0013/0019/0020 e nunca atacadas porque nenhuma
justificava uma spec sozinha. ⚠️ Diferente do pacote do painel, **cinco delas encostam na única exceção à invariante 1**
(o admin cruza tenants por uma lista fechada de leituras nomeadas, travada por `core/admin/routes.gate.spec.ts`). Cada
alargamento abaixo é uma decisão do gate (§Decisões), não detalhe de implementação.

| # | O que acontece hoje | Onde |
|---|---|---|
| **#128** | `ultima = ceil(total / porPagina)` não conhece `MAX_PAGINA_ADMIN` (10 000). Com mais de 200 mil linhas no padrão de 20 por página, "Próxima" passa do teto e recebe `400`. Distante, mas é o R1 da 0019. | `apps/admin/src/components/Paginacao.tsx:14` (3 telas) |
| **#56** | A trilha mostra `tenantId` abreviado (`a1b2c3d4…`) como link, não o nome do estabelecimento. Para saber quem foi suspenso é preciso abrir linha por linha. | `ListaAuditoria.tsx:96-104`, `AuditoriaItem` (`contracts/core/admin.ts`) |
| **#72** | "O lojista ligou dizendo que perdeu o acesso" se resolve por **script via SSH** (`pnpm --filter @aurea/api ressincronizar <slug>`) — o `psql` da operação que a 0008 aboliu, com outro nome. E o operador **não vê** que um tenant está dessincronizado sem abrir o terminal: L2 não mostra quando ouvimos o Stripe pela última vez. | `scripts/ressincronizar.ts`, `DetalharTenantService.ts` |
| **#133** | A SeabraTech só vê a conta de recebimento (Connect) de um lojista pelo dashboard do Stripe. O detalhe do tenant não diz se ele pode cobrar na reserva. | `TenantAdminDetalhe`, `TenantDetalhePage.tsx` |
| **#57** | Recarregar desloga (consequência declarada do **D1** da 0008: bearer em memória). Somado ao limite de 5 logins por rede a cada 15 min — que conta também os logins **certos** —, cinco F5 esgotam a cota e o operador fica 15 min fora. | `adminRateLimiter.ts`, `SessaoAdminContext.tsx` |
| **#49 / #59** | Criar, desativar e rotacionar super-admin só pelo CLI (`pnpm --filter @aurea/api admin`). A tela torna a ausência visível. | `scripts/admin.ts` |

## Resultado esperado (critérios de aceite)

1. **C1 (#128):** a paginação do admin nunca oferece uma página acima de `MAX_PAGINA_ADMIN`: `ultima =
   min(ceil(total / porPagina), MAX_PAGINA_ADMIN)` (função pura `ultimaPagina`, testada). Quando o total passa do que
   o teto alcança, a linha da paginação diz "Mostrando até a página 10 000 — use os filtros para chegar ao resto." Vale
   para as três telas (estabelecimentos, trilha, trilha dentro do estabelecimento).
2. **C2 (#56):** cada linha da trilha com alvo mostra o **nome** do estabelecimento como link para o detalhe (o id
   completo no `title`). A api devolve o nome no próprio `AuditoriaItem` (`tenantNome: string | null`), resolvido com
   **uma** consulta por página (`tenant.findMany({ where: { id: { in: ids distintos da página } }, select: { id: true,
   nome: true } })`) — zero requisição a mais da tela, zero linha a mais no log de leitura. Sem alvo, ou com alvo que
   não existe mais, a célula cai no id abreviado de hoje (ou "—"). O nome passa por `limparTextoExibivel`.
3. **C3 (#72, leitura):** o bloco "Assinatura e cobrança" do detalhe mostra **"Atualizada a partir do Stripe em"**
   (`sincronizadoEm`: a última vez que um estado do Stripe foi **aplicado** à assinatura — por webhook, pela
   reconciliação, pela releitura oportunista ou pelo botão do C4; `AplicarAssinaturaStripeService.ts:137`) e **"Última
   conferência"** (`reconciliadoEm`: a última vez que a reconciliação **perguntou** ao Stripe, mesmo sem mudança), com
   data e hora. Os dois entram em `TenantAdminDetalhe.cobranca`. ⚠️ Nenhum dos dois diz "o webhook está mudo" (o
   rodízio da reconciliação mantém o `sincronizadoEm` fresco mesmo sem webhook): esse sinal continua sendo a idade do
   ledger, no `ressincronizar diagnostico` (CR2 da critique).
4. **C4 (#72, ação):** o detalhe do tenant tem **"Ressincronizar com o Stripe"**, que pede um **motivo** (mesmo
   `MotivoModal`, 3–500 caracteres) e chama `POST /admin/tenants/:tenantId/ressincronizar`. A api:
   - recusa com `404` tenant inexistente e com `503 COBRANCA_INDISPONIVEL` quando o Stripe não está configurado
     (código e status da casa: `CriarCheckoutSessionService`);
   - **não** toca tenant suspenso (mesmo freio do script: "um tenant suspenso não tem a assinatura mexida por nós —
     nem para corrigir"), respondendo `200` com `resultado: "tenant_suspenso"`;
   - senão roda o `RessincronizarAssinaturaService` existente (0013) para `(tenantId, "agendamento")` — o Stripe
     continua o único dono do estado; o admin **não** escreve em `Subscription`;
   - grava na trilha `tenant.assinatura_ressincronizada` com o motivo e o resultado (`aplicado` → `aplicado`;
     `fora_de_ordem`, `sem_linha`, `sem_cobranca`, `sem_assinatura`, `tenant_suspenso` → `sem_efeito`;
     `customer_divergente`, `sub_de_outra_linha` → `recusado`), numa transação própria (`registrarNa`) **depois** da
     aplicação — se a auditoria falhar, a resposta é `500` e o operador vê (a ação é idempotente e pode ser repetida);
     exceção na ida ao Stripe grava `recusado` (pelo `registrar`, que nunca lança) e **relança** — o `errorHandler` já
     mapeia `StripeError` para `502 COBRANCA_INDISPONIVEL` (`shared/http/errorHandler.ts:38-45`);
   - devolve `{ tenantId, resultado, statusStripe, fimDoPeriodo }` (`RessincronizarAssinaturaSaida`).
   A tela mostra um toast por resultado em linguagem leiga ("Assinatura conferida com o Stripe." — `aplicado` sai
   mesmo quando nada mudou —, "Já tínhamos uma informação mais nova do Stripe; nada mudou.", "Estabelecimento
   suspenso: a assinatura não é mexida.", "A assinatura no Stripe é de outro cliente — fale com o suporte técnico."),
   trava o botão enquanto a requisição corre e recarrega detalhe, trilha, lista e resumo.
5. **C5 (#133):** o detalhe do tenant ganha o cartão **"Recebimentos"**: estado da conta (os sete de
   `EstadoContaRecebimento`, com rótulo próprio do admin: não criada, cadastro pendente, em análise, ativa, com
   pendências, recusada, desconectada), "Conta do Stripe pronta para cobrar" (sim/não — é o `podeCobrar` da conta,
   que **não** substitui entitlement nem o status do estabelecimento: `recebimentos.ts:67-69`; CR4),
   origem (criada por nós / vinculada), o `acct_…` (ponteiro para o dashboard, mesma classe do `stripeCustomerId` que
   L2 já mostra) e a última sincronização. Sem conta, "Não criada". Entra em `TenantAdminDetalhe.recebimento`,
   lido por `contaRecebimento.findUnique({ where: { tenantId } })` (PK) e projetado por `estadoDaLinha`/`podeCobrar` —
   **nunca** a contagem nem o prazo de pendências, Pix ou repasses (verificação financeira do titular; o painel não
   mostra nem ao operador do lojista). O estado `com_pendencias` revela que há pendência, como já revela ao operador no
   painel (G9). O `select` é explícito e o objeto é montado campo a campo, sem spread: a api **não** passa a saída
   pelo zod (`routes.ts:136`), então a projeção é o `select` + o literal, e os testes HTTP afirmam as chaves exatas do
   JSON (G1, CR8).
6. **C6 (#57, mitigação sem storage):** (a) os limitadores de login e de desafio do admin (rede e agregado) passam a
   **não contar respostas de sucesso** (`skipSuccessfulRequests: true`): só erro gasta a cota, e recarregar a página
   deixa de esgotar o login; (b) com sessão aberta, fechar ou recarregar a aba pede confirmação do navegador
   (`beforeunload`). **Nada** vai para `localStorage`/`sessionStorage`/cookie — `guardas.gate.spec.ts` continua
   verde sem mudança. O refresh token com cookie restrito a `/admin` segue no roadmap (#57 fica ☐, marcado como
   mitigado).
7. **C7 (travas):** os dois gates mudam **de propósito** e só no que esta spec decide:
   - `core/admin/routes.gate.spec.ts`: 11 rotas (acrescenta `post /tenants/:tenantId/ressincronizar`); dois serviços de
     escrita (`RessincronizarAssinaturaTenantService.ts`); a lista de imports de `core/billing`/`infra/stripe` ganha só
     o `RessincronizarAssinaturaService` e o `cobrancaConfigurada`; a E2 ganha a **lista fechada de imports externos**
     que a E1 tem; e **novas** asserções que travam as projeções — as chaves dos schemas `TenantAdminDetalhe`
     (incluindo `recebimento` e as de `cobranca`) e `AuditoriaItem` (incluindo `tenantNome`), **e** as chaves exatas do
     JSON nos testes HTTP de L2 e L4 (o schema sozinho não trava a api, que não faz parse da saída) — e a forma da
     leitura do nome na L4 (`tenant.findMany` com `where: { id: { in` e `select` só de `id` e `nome`);
   - `core/limitadoresAnonimos.gate.spec.ts`: `skipSuccessfulRequests` só nos quatro limitadores do admin, e nenhum
     `skip*` em outro;
   - `core/admin/segundoFator.http.spec.ts` S13 (`:369-386`): reescrito só com respostas de erro (com o D3, acertos não
     contam mais), e um caso novo do D3 nas rotas de desafio (CR3);
   - `apps/admin/src/guardas.gate.spec.ts` e `lib/rotasAdmin.ts`: 11 rotas.
   A frase "lista fechada de cinco leituras nomeadas" é atualizada para **seis** (L1–L4, E1, E2) em todos os lugares
   onde aparece (CLAUDE.md da raiz e do admin, `invariantes.md`, `context-map.md`, docstrings do contrato, dos dois
   `routes.ts` e do gate), junto com as frases que ficam falsas sem dizer "cinco" (lista no plano, C7).

## Escopo

### Dentro
- C1–C7 acima.
- Documentação: `invariantes.md` §1 (a exceção agora com E2 e as projeções alargadas), `context-map.md` §2b/§6,
  CLAUDE.md da raiz e de `apps/admin`, docstrings; `roadmap.md` (itens e Trilha 2).

### Fora (declarado, com motivo)
- **#49 / #59 — gerenciar admins pela UI.** Não cabe como polish (ver **D4**): criar admin pela tela é dar à superfície
  mais sensível do sistema a capacidade de **gerar novas credenciais que veem todos os tenants**, e exige decidir
  hierarquia (um admin cria outro? desativa outro? a si mesmo?), como a senha inicial chega à pessoa (não há e-mail de
  admin), o primeiro acesso com TOTP de outra pessoa, e a proteção contra "o último admin se desativa". Cada uma é
  decisão de segurança; juntas são uma spec própria. Os itens voltam ao roadmap como fatia própria.
- **Refresh token do admin** (a saída de verdade do #57) — muda o D1 da 0008 (primeiro `Set-Cookie` da superfície,
  CSRF, path `/admin`); spec própria.
- **Escrever em `Subscription` por fora** (cortesia, corte) — continua proibido; a ressincronização não escreve: pede
  ao Stripe e aplica pelo caminho único (`AplicarAssinaturaStripeService`).
- **Ressincronizar a conta de recebimento** pelo admin — só leitura aqui; o Connect tem a própria releitura (0020).
- **Idade do ledger de webhooks na L3** ("há quantos dias a plataforma não recebe webhook") — é dado de plataforma, não
  do tenant; o `ressincronizar diagnostico` segue cobrindo. Se fizer falta, item novo.

## Decisões a confirmar no gate

- **D1 (#56) — como o nome chega à trilha.** Recomendado: **alargar `AuditoriaItem` com `tenantNome`**, resolvido numa
  consulta por página. O nome de todo tenant **já** sai cross-tenant na L1 (a lista), então o dado não é novo para a
  superfície — o que muda é a projeção da L4, que passa a ler `tenant` (só `id`/`nome`). Alternativas: uma rota de
  resolução em lote `ids → nomes` (uma **sétima** leitura, rota nova e uma linha a mais no log por página — mais
  superfície pelo mesmo dado), ou manter o id-link de hoje.
- **D2 (#133) — o que da conta de recebimento entra na L2.** Recomendado: estado, pode cobrar, origem, `acct_…` e
  `sincronizadoEm`. Alternativa mais estreita: sem o `acct_…` (o operador busca pelo `cus_…` no dashboard). Alternativa
  mais larga: com o número de pendências abertas (ajudaria o suporte, mas é a verificação do titular que o painel
  esconde até do operador).
- **D3 (#57) — a mitigação.** Recomendado: as duas metades — só erro conta no limitador **e** confirmação ao
  recarregar. Alternativas: só uma delas, ou nenhuma (o #57 fica como está).
  ⚠️ O que `skipSuccessfulRequests` afrouxa: quem **já tem a senha** pode pedir desafios sem limite por IP — mas não
  ganha sessão sem o TOTP, cujo erro continua contando (10/15 min por rede) e cujo bloqueio **por conta** (D9 da 0008)
  é o que de fato fecha. Quem não tem a senha recebe `401`, que continua contando como hoje (todo ramo de falha do
  login responde `401`: `AutenticarAdminService.ts:79-88`). Também deixa sem teto por IP, para quem tem a senha de uma
  conta **sem** TOTP ativado, a rotação do segredo pendente a cada login (`AutenticarAdminService.ts:100-104`) — sem
  sessão, e a conta já está no primeiro acesso (G6).
- **D4 (#49/#59) — tirar do pacote.** Recomendado: **tirar** e registrar no roadmap como spec própria (motivo em
  §Fora). Alternativa: uma fatia só de **leitura** aqui — a tela "Administradores" (nome, e-mail, ativo, TOTP ativado),
  rota nova `GET /admin/admins` — que torna visível quem tem acesso, mas não resolve o #49 (o problema é operar, não
  ver).
- **D5 (#72) — a ação entra.** Recomendado: entra (C4), porque é o incidente recorrente e voltado ao cliente, e o
  serviço já existe e é testado desde a 0013. Isso acrescenta **uma rota e um serviço de escrita (E2)** à exceção —
  a lista fechada passa de cinco para seis. Alternativa: só a metade de leitura (C3), deixando a ação no script.

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** a superfície é a exceção declarada (0008). Esta spec a **alarga, de propósito e por
  decisão do gate**: (1) a L2 lê mais duas coisas do **mesmo** tenant do path — `contaRecebimento` pela PK
  (`tenantId`) e dois carimbos da `Subscription` que ela já lê; (2) a L4 lê `tenant` (`id`, `nome`) dos alvos da
  própria página; (3) nasce **E2**, escrita sobre o tenant do path (PK), como a E1. Nenhuma leitura sem `tenantId` /
  PK; nenhum dado de consumidor, reserva ou configuração de módulo. As projeções passam a ser travadas por teste de
  chaves (C7) — hoje elas só são "fechadas" por convenção do `select`.
- **Entitlement:** a área administrativa não monta `ensureEntitlement` e continua não montando. A E2 **não concede
  acesso**: o `RessincronizarAssinaturaService` só aplica o que o Stripe disser, para a assinatura **deste módulo**,
  conferindo o customer do tenant (0013). ⚠️ Redação exata (G5): `core/admin` continua sem **escrever direto** em
  `Subscription` (gate inalterado); a E2 escreve **transitivamente**, pelo caminho único do billing
  (`AplicarAssinaturaStripeService`), como a E1 já faz pela convergência. As frases "não há caminho por onde ele
  conceda entitlement" (`routes.ts:48-51`) e "importa de `core/billing` só a convergência" (`invariantes.md:83-84`)
  são reescritas para dizer isso.
- **Superfície:** privada de plataforma (`/admin/*`, bearer + TOTP). A rota nova fica **depois** do `ensureAdmin`,
  valida o path (`uuid`) e o corpo (`AlterarStatusTenantInput`, estrito). O endurecimento do login muda só no que o D3
  decide (sucesso não conta); erro continua contando, com os mesmos tetos, e o gate `limitadoresAnonimos` continua
  valendo.

## Impacto por app
- contracts: `AuditoriaItem.tenantNome`; `TenantAdminDetalhe.cobranca.{sincronizadoEm, reconciliadoEm}` e
  `.recebimento`; `AcaoAuditoria` + `tenant.assinatura_ressincronizada`; `ResultadoRessincronizacaoAdmin` e
  `RessincronizarAssinaturaSaida`; docstring da lista fechada.
- api: `ListarAuditoriaService`, `DetalharTenantService`, serviço novo `escrita/RessincronizarAssinaturaTenantService`,
  rota nova, `adminRateLimiter` (D3), gate de rotas.
- admin: `Paginacao` + `lib/paginacao.ts`, `ListaAuditoria`, `TenantDetalhePage` (carimbos, cartão Recebimentos, ação
  de ressincronizar), hook `useRessincronizar`, `lib/api/tenants.ts`, `rotasAdmin.ts` (11), `SessaoAdminContext`
  (`beforeunload`), rótulo da ação nova na trilha.
- painel / agendar / ui: nenhum.
- Banco: **nenhuma migration** (`acao` da auditoria é coluna livre; os campos lidos já existem).

## Contratos de API envolvidos
- `GET /admin/auditoria` — `AuditoriaItem` + `tenantNome`.
- `GET /admin/tenants/:tenantId` — `TenantAdminDetalhe` + `cobranca.sincronizadoEm`, `cobranca.reconciliadoEm`,
  `recebimento`.
- **Novo:** `POST /admin/tenants/:tenantId/ressincronizar` — entrada `AlterarStatusTenantInput` (`{ motivo }`,
  estrito), saída `RessincronizarAssinaturaSaida`.

## Notificações (WhatsApp / e-mail)
Nenhuma. A ressincronização não avisa o lojista (ela não muda nada que ele não veja sozinho no painel).

## Riscos / questões em aberto
- **R1:** a ressincronização chama o Stripe a cada clique. Não há cooldown: é ação autenticada, com motivo obrigatório,
  registrada na trilha e com o botão travado durante o envio; o volume é o de um humano. A espera usa o prazo padrão
  do SDK (até ~80 s, `StripeClient.ts:42`), não os 10 s da convergência (G7). Se virar problema, o freio é o `reconciliadoEm` (que esta spec
  **não** carimba a partir do admin, porque escrever na `Subscription` de dentro de `core/admin` é o que o gate
  proíbe).
- **R2:** `skipSuccessfulRequests` decide "sucesso" pelo status `< 400`. Se um dia o login passar a responder `200`
  para senha errada (por exemplo, para esconder oráculo), o limitador deixa de contar o erro em silêncio. Mitigação:
  teste HTTP que prova que o 6º login errado da mesma rede recebe `429`, e o 6º certo, não.
- **R3:** `beforeunload` só mostra o texto genérico do navegador, e alguns navegadores móveis o ignoram. É conforto,
  não garantia — a garantia continua sendo "recarregar desloga".
- **R4:** o nome do estabelecimento na trilha é o **atual**, não o da época do evento (a trilha não guarda nome).
  Um tenant renomeado aparece com o nome novo em linhas antigas. Aceito: o histórico de nomes existe (core/0040) e o
  link leva ao detalhe.
- **R5 (CR1):** a auditoria da E2 vai numa transação própria **depois** da aplicação (a escrita é do billing, com a
  transação dele). Se ela falhar, o estado já é o do Stripe e a resposta é `500`: o operador vê e repete (idempotente).
  O que não existe é atomicidade entre "aplicou" e "registrou".
- **R6 (G4, pré-existente):** o `RessincronizarAssinaturaService` aplica com a linha lida **antes** da ida ao Stripe
  (`:91-99`, `:146`); um webhook ou uma suspensão concorrente nesse intervalo pode ter `pagamentoPendente` apagado ou
  `cobrancaPausada` regredida até o próximo evento/rodada. Não concede acesso. O script tem o mesmo comportamento desde
  a 0013; o conserto (reler logo antes de aplicar, como a convergência faz em `ConvergirCobrancaDoTenantService.ts:137-145`)
  é do billing e fica no roadmap como item próprio.
- **R7 (CR12):** depois de um rollback desta spec, as linhas `tenant.assinatura_ressincronizada` da trilha aparecem como
  "Entrada (senha)" (o `safeParse` cai no genérico, `ListarAuditoriaService.ts:61`). Aceito: o rollback é improvável e a
  linha continua no banco com a ação certa.
- **R8 (G2, G3, G6, CR7, CR9 — travas):** endereçados no C7 (forma do `where` da L4, imports externos da E2, `skip*` só
  nos limitadores do admin, cobertura do enum por tipo). Registrados aqui porque são baixos e a forma exata das
  asserções é de implementação.

## Validação (2026-11-13)
- `critique.md`: **GO com ajustes** (confiança média-alta). Médios aplicados: CR1 (auditoria da E2 por `registrarNa`,
  falha ⇒ 500), CR2 (o que o `sincronizadoEm` significa e o rótulo), CR3 (S13 do `segundoFator.http.spec.ts`), CR4
  (rótulo da conta de recebimento), CR5 (frases falsas além de "cinco leituras"). Baixos aplicados no plano/tarefas:
  CR6, CR7, CR8, CR9, CR10, CR11, CR13, CR14, CR15; CR12 vira R7.
- `invariantes-guard.md`: **GO com ajustes** nas três invariantes; D1 da 0008 não contradito. Aplicados: G1 (projeção
  da L2 por `select` explícito + literal sem spread + chaves exatas do JSON nos testes), G2, G3, G5, G6, G7, G8, G9; G4
  vira R6 (pré-existente no billing, item novo no roadmap).
