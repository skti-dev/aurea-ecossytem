# [0050] Aplicar de novo a alavanca quando a cobrança não acompanha o status

- Status: concluída (aprovada pelo Augusto em 2026-11-17; validadores rodados, ajustes incorporados e marcados
  "(crítica n)" e "(invariantes-guard)"; validada no browser pelo Augusto e mergeada em `staging` em 2026-11-17)
- Tipo: melhoria
- Eixo: core
- Apps afetados: [x] api (a L2 ganha um booleano; a E1 ganha a trava da repetição)  [ ] painel  [ ] agendar
  [x] contracts (um campo na L2, um campo opcional na entrada da E1)  [ ] ui  [x] admin

- Origem: o **#230** do `specs/system/roadmap.md` (seção BJ), resíduo da validação da `core/0049`. Fecha também a
  parte do **#231** que aparece na tela (o destaque falso no dev). A correção do script fica de fora; ver "Fora".
- Base: a `core/0049` em `staging` (a caixa "Cobrança pausada" com destaque, `cobrancaForaDoStatus` em
  `apps/admin/src/lib/visual.ts:70-75`).

## Problema / motivação

| O que acontece hoje | Onde |
|---|---|
| A caixa "Cobrança pausada" fica âmbar quando a cobrança não acompanha o status (suspenso com a cobrança correndo, ou ativo com ela pausada), mas a tela não oferece o que conserta. Os botões são só a ação **oposta** (suspenso ⇒ "Reativar"). | `TenantDetalhePage.tsx:318-331, 376-390` |
| O que conserta na hora é **repetir** a alavanca. A E1 sem efeito no status ainda chama a convergência da cobrança, que aplica o estado do Stripe ao espelho. | `AlterarStatusTenantService.ts:135-152`, `ConvergirCobrancaDoTenantService.ts:112-134`, `AplicarAssinaturaStripeService.ts:136` |
| O "Ressincronizar com o Stripe" não serve: num suspenso responde `tenant_suspenso` sem falar com o Stripe. | `RessincronizarAssinaturaTenantService.ts:134-135` |
| O destaque só acusa com a assinatura **Ativa** (D2 da 0049): a L2 não diz se a assinatura tem cobrança no Stripe. Ficam de fora o pagante **em carência** e o pagante **vencido** com o Stripe ainda retentando, que a varredura da reconciliação converge. | `visual.ts:73`, `core/subscriptions/services/ReconciliarAssinaturasService.ts:269-283` |
| No dev, o `scripts/assinatura.ts` grava `status: "ativa"` sem escrever `stripeSubscriptionId`: uma linha que nunca passou pelo checkout fica sem id, e um suspenso nela mostra o destaque que nada converge (#231). | `apps/api/scripts/assinatura.ts:107-113, 235-238` |

## Resultado esperado (critérios de aceite)

**C1 — O destaque segue o critério da varredura.** A caixa "Cobrança pausada" acusa exatamente quando a reconciliação
selecionaria aquela linha: a assinatura tem cobrança no Stripe (id da assinatura gravado **e** espelho
`status = ativa`) **e** `(status do estabelecimento = suspenso) ≠ cobrancaPausada`. Com isso:
- o pagante **Ativo**, **Em carência** ou **Vencido** que ainda tem a assinatura viva no Stripe passa a ser destacado;
- o teste local (`trial`) e a assinatura encerrada continuam sem destaque;
- a linha do dev sem id do Stripe **deixa** de ser destacada (#231, a parte da tela). A linha do dev que já passou
  por um checkout de teste guarda o id (o script não o zera) e continua destacável, porque ali existe uma assinatura
  de teste de verdade no Stripe.

**C2 — O botão da repetição.** Com o destaque aceso, a caixa mostra a ação que conserta, com o nome dela: "Suspender de
novo" (suspenso com a cobrança correndo) ou "Reativar de novo" (ativo com a cobrança pausada). Sem destaque, o botão
não existe.

**C3 — O mesmo diálogo de motivo, com o aviso certo.** O botão abre o `MotivoModal` da alavanca, com motivo
obrigatório (e a categoria ao suspender, porque a rota exige). Título e botão de confirmar dizem a ação ("Suspender de
novo" / "Reativar de novo"). O aviso diz o que acontece **nesta** repetição:
- comum: o status não muda e o dono **não** recebe e-mail; a api confere a cobrança no Stripe e acerta para
  acompanhar o status; a tentativa fica na trilha;
- ao suspender de novo: a categoria fica só na trilha (a legenda e o erro do campo deixam de falar em e-mail)
  (crítica 1); as sessões do link público são apagadas de novo, sem efeito num suspenso (invariantes-guard 8);
- ao reativar de novo: se o ciclo atual ficou sem cobrança durante a pausa, o Stripe **cobra um ciclo novo a partir
  de hoje** (`billing_cycle_anchor: "now"`, `ConvergirCobrancaDoTenantService.ts:121-127`) (crítica 5).

**C4 — O toast diz o desfecho da cobrança.** Depois da repetição:
- `pausada` / `retomada` ⇒ sucesso: "Cobrança pausada no Stripe." / "Cobrança retomada no Stripe.";
- `inalterada` ⇒ informação: "O Stripe já estava certo; o registro daqui foi atualizado.";
- `sem_cobranca` ⇒ informação: "O Stripe não tem assinatura cobrando este estabelecimento; nada a acertar por aqui.
  Se o aviso continuar, fale com o suporte técnico." (crítica 7; ver R5);
- `pendente` ⇒ "Não conseguimos falar com o Stripe agora; a cobrança será ajustada sozinha na próxima verificação."
  (a mesma frase de hoje, sem o prefixo "Nada mudou no status.").
As frases da cobrança passam a ter uma fonte só (`FRASE_COBRANCA` vai para `lib/visual.ts`). Os toasts das ações
primeiras (os botões de cima) **não mudam**.

**C5 — A repetição nunca vira a ação oposta (invariantes-guard V1, crítica 3).** A tela pode estar velha: o admin
não relê ao voltar o foco (`refetchOnWindowFocus: false`). Se outro admin (ou outra aba) mudou o status, "Reativar de
novo" num tenant que acabou de ser suspenso por fraude **reativaria de verdade** e mandaria e-mail ao dono. Por isso a
repetição leva `repeticao: true` à E1, e a api responde **`409 STATUS_MUDOU`** sem escrever nada quando o status
atual não é o pedido. A tela mostra "O status deste estabelecimento mudou desde que a tela foi aberta. Confira e tente
de novo." e relê o detalhe. Sem `repeticao`, a E1 se comporta como hoje.

**C6 — A tela se atualiza.** Depois do sucesso, o detalhe, a trilha, a lista e o resumo recarregam, como hoje na
alavanca. Com a convergência aplicada ao espelho, o destaque se apaga sozinho (com as exceções de R5).

## Escopo

- Dentro:
  - `@aurea/contracts`: `cobravelNoStripe: boolean` em `TenantAdminDetalhe.cobranca` (L2); `repeticao: true`
    opcional em `AlterarStatusTenantInput` (vale também para o `SuspenderTenantInput`, que o estende).
  - api: a L2 calcula o campo a partir da própria linha da assinatura, sem devolver o id nem o status cru. A E1 recusa
    a repetição com status diferente (`409 STATUS_MUDOU`), antes de qualquer escrita. Testes e gates.
  - admin: `cobrancaForaDoStatus` pelo campo; o botão; o `MotivoModal` com o texto da categoria ajustável; o aviso e o
    toast da repetição; o texto do `STATUS_MUDOU`; os comentários da tela que deixam de ser verdade.
  - docs: `invariantes.md` e `context-map.md` registram o alargamento da L2; o roadmap marca o #230 e anota o #231.
- Fora:
  - Teto de taxa nas escritas autenticadas do admin. **Não existe hoje** (o `adminRateLimiter` só está nas rotas de
    login, `routes.ts:98-131`) e a E1 já é chamável sem efeito; a 0050 não muda esse vetor. Vira item de roadmap
    (invariantes-guard V2).
  - Gravar o desfecho da cobrança na trilha: a E1 sem efeito grava `sem_efeito` antes da convergência, pelo
    `registrar` tolerante a falha (`RegistrarAuditoriaService.ts:85-89`). Item de roadmap (invariantes-guard V3).
  - Tornar a categoria opcional na repetição do suspender.
  - O aviso no `scripts/assinatura.ts` (#231 continua, menor).
  - Ensinar o Ressincronizar a falar com o Stripe num suspenso.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** a exceção da área administrativa é **alargada** em um campo, e só na L2 (que já é de um
  tenant, por id). O campo é um **booleano derivado** da linha `Subscription` que a L2 já lê com
  `tenantId_moduleKey`; nem o `stripeSubscriptionId` nem o `status` cru saem na resposta. Como a api não passa a
  saída pelo zod, a trava do lado dela é o literal campo a campo, o teste HTTP com o id no mock (chaves exatas e "o
  corpo não contém `sub_`") e uma trava de texto no gate contra spread (invariantes-guard 3, 4). O gate de chaves do
  schema trava o contrato. O alargamento entra no `invariantes.md`. Nenhuma rota nova: 16 rotas, seis leituras.
  A trava da repetição (C5) só **recusa**; a E1 continua relendo o tenant pelo id do path.
- **Entitlement:** não se aplica. O admin não consome módulo.
- **Superfície:** só a administrativa (bearer em memória, `ensureAdmin`, auditoria de leitura). Nada público. A
  escrita usada é a E1 que já existe, com motivo obrigatório e trilha. Sem teto de taxa nas escritas (ver "Fora").

## Impacto por app

- contracts: os dois campos, com docstring; `admin.spec.ts` acompanha (crítica 2).
- api: `DetalharTenantService`; `AlterarStatusTenantService` + `routes.ts` (repassar `repeticao`); testes e gate.
- admin: `visual.ts`, `textosErro.ts`, `MotivoModal.tsx`, `useAlterarStatus.ts`, `TenantDetalhePage.tsx`; testes.
- painel / agendar: nada.

## Contratos de API envolvidos

- `GET /admin/tenants/:tenantId` (L2): `cobranca.cobravelNoStripe: boolean` a mais.
- `POST /admin/tenants/:tenantId/suspender` e `/reativar` (E1): entrada aceita `repeticao: true` (opcional, estrito);
  com ela e o status atual diferente do pedido ⇒ `409 STATUS_MUDOU`, sem escrita, sem auditoria, sem Stripe. Saída
  igual.

## Notificações (WhatsApp / e-mail)

Nenhuma nova. A E1 com o status igual ao atual não chama `AvisarStatusTenantService`
(`AlterarStatusTenantService.ts:135-152`, `admin.http.spec.ts:960-962`). Com C5, a repetição nunca chega ao caminho
que manda e-mail.

## Decisões para o gate

- **D1 — Incluir o pagante em carência e o vencido (alargar a L2).** Um único booleano,
  `cobravelNoStripe = stripeSubscriptionId ≠ null ∧ status = "ativa"`: o mesmo filtro da varredura. Menor alargamento
  que torna o destaque exato, e acaba com o destaque falso do dev (#231). *Recomendado.*
- **D2 — O rótulo diz a ação.** "Suspender de novo" / "Reativar de novo" no botão, no título e no confirmar. O botão
  fica dentro da caixa âmbar, embaixo da nota, com contorno âmbar. *Recomendado.*
- **D3 — A categoria continua pedida ao suspender de novo** (a rota exige, a trilha grava), com o texto dizendo que
  ela fica só na trilha. *Recomendado.*
- **D4 — O botão não é vermelho.** Com C5, a repetição não corta acesso nem manda e-mail. *Recomendado.*
- **D5 — A trava da repetição mora na api** (invariantes-guard V1). Um campo opcional na entrada da E1 e um `409`
  antes de qualquer escrita. A alternativa só no admin (reler antes de confirmar) deixa uma janela de corrida e não
  protege outro cliente da E1. *Recomendado.*

## Riscos / questões em aberto

- **R1 — Conflito com a branch aberta `feat/0045-polish-da-cobranca`** (4 linhas em `TenantDetalhePage.tsx`,
  `contracts/src/core/admin.ts` e no serviço da E2). Áreas diferentes; resolve no merge.
- **R2 — Espelho atrasado.** Se o webhook se perdeu, o destaque pode acusar algo que o Stripe já acertou. A repetição
  resolve do mesmo jeito (`inalterada` aplica o estado).
- **R3 — Clique repetido.** Cada repetição grava uma linha `sem_efeito` na trilha e pergunta ao Stripe. O botão trava
  enquanto a mutação corre; **não há teto no servidor** (ver "Fora").
- **R4 — A trilha não grava o desfecho da cobrança**, e a linha da repetição é tolerante a falha (ver "Fora").
- **R5 — Onde o destaque não some** (crítica api 3): sem `stripeCustomerId`, Stripe em `incomplete`, aplicação
  recusada (`fora_de_ordem`, `sub_de_outra_linha`) ou cobrança não configurada no servidor. Nesses casos a convergência
  devolve `sem_cobranca` (ou falha) sem acertar o espelho, e a varredura também volta à linha toda rodada (defeito que
  já existe). O toast do `sem_cobranca` manda falar com o suporte técnico.
