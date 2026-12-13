# [0041] Excluir a conta do consumidor e apagar as sessões na suspensão

- Status: concluída — testada no browser pelo Augusto e mergeada em `staging` em 2026-11-10 (aprovada no kickoff de 2026-11-10: critique e invariantes-guard GO com ajustes, ajustes aplicados)
- Tipo: feature
- Eixo: module:agendamento (com uma porta de DI no núcleo, sem o núcleo importar o módulo)
- Apps afetados: [x] api  [ ] painel  [x] agendar  [x] contracts  [ ] ui
- Origem: fatia **1d — LGPD** da Trilha 1 (`specs/system/roadmap.md`, "Próximo passo"): **#109** e **#108**.

## Problema / motivação

A `agendamento/0023` deu ao consumidor-final uma identidade **por estabelecimento** (código por e-mail,
sessão de 30 dias, nome e telefone lembrados). A `0024` pôs em cima dela o histórico de reservas. Faltam duas
coisas, e as duas tratam do dado pessoal desse cadastro:

- **#109.** Não existe como apagar o cadastro: o e-mail, o nome e o telefone lembrados ficam para sempre na
  `agendamento_consumidores`. A LGPD (art. 18, VI) dá ao titular o direito de pedir a eliminação.
- **#108.** As sessões do consumidor de um estabelecimento **suspenso** ficam no banco, inertes, e voltam a
  valer se ele for reativado dentro dos 30 dias (R6 da 0023). A suspensão corta o estabelecimento, mas não o
  acesso que as pessoas tinham a ele.

### Por que uma spec só, no eixo do módulo

A fatia 1d nasceu na Trilha 1, pensada como eixo `core`, mas **todo dado tocado é do módulo de agendamento**
(`Consumidor`, `SessaoConsumidor`, `CodigoAcessoConsumidor`). O #108 encosta no núcleo num ponto só, a alavanca
do admin (`AlterarStatusTenantService`). Ali o núcleo declara uma **porta** e o agendamento a implementa: é o
mesmo padrão do `ProcessadorPagamentoConnect` (0029), e o núcleo continua sem importar o módulo. Os dois itens
são pequenos, compartilham os modelos e os testes, e cabem numa branch.

## Decisões de produto (do Augusto, no kickoff de 2026-11-10)

- **P1. Excluir apaga a conta, não as reservas.** Some o cadastro do consumidor naquele estabelecimento (e-mail,
  nome e telefone lembrados), todas as sessões dele ali e o código de acesso vivo. **As reservas ficam
  intactas** (futuras e passadas, com o nome, o telefone e o e-mail gravados nelas), assim como os pagamentos,
  as contestações e as trilhas append-only (core/0034). Elas são registro do estabelecimento. As futuras
  continuam valendo e canceláveis pelo link do e-mail.
- **P2. Basta a sessão, com confirmação.** Excluir não pede um código novo: a sessão válida daquele
  estabelecimento e um modal de confirmação bastam. Com a P1, quem pega um aparelho logado só consegue apagar
  os dados lembrados e as sessões, e a dona desfaz entrando de novo pelo código.
- **P3. Nenhum e-mail.** A tela confirma a exclusão; nada sai por e-mail.

## Resultado esperado (critérios de aceite)

**Excluir a conta (#109)**
- **C1.** Com sessão, a tela **Minhas reservas** mostra, no rodapé, o link **"Excluir minha conta"**. Tocar
  nele abre a confirmação: "Excluir sua conta neste estabelecimento? Apagamos seu cadastro, o nome e o telefone
  lembrados e as sessões em todos os aparelhos. Suas reservas continuam valendo e podem ser canceladas pelo
  link do e-mail." com **Cancelar** e **Excluir** (destrutivo).
- **C2.** Confirmada, a api apaga, **numa transação** e só **naquele estabelecimento**: as sessões do
  consumidor, o código de acesso vivo do e-mail dele e a linha do `Consumidor`. A resposta é `204` e o cookie
  da sessão é apagado.
- **C3.** O `agendar` esquece tudo que guardava do consumidor (o mesmo que o "Sair" limpa: sessão, lista e
  reservas abertas em memória) e troca a tela por "Sua conta foi excluída." com o botão **Voltar para o
  agendamento** (a página do estabelecimento, já anônima). Se a exclusão falhar (`402`, `404`, `429`, rede,
  `5xx`), **nada** é limpo (a conta ainda existe) e a tela mostra a mensagem de erro; só o `401` limpa, como já
  acontece em toda rota com sessão.
- **C4.** As reservas **não mudam**: nenhuma é cancelada, nenhum dado delas é apagado, nenhum aviso sai. O
  estabelecimento continua vendo tudo no painel.
- **C5.** O mesmo e-mail em **outro** estabelecimento é outro cadastro (P1 da 0023) e não é tocado.
- **C6.** Sem sessão válida daquele estabelecimento (nunca entrou, saiu, venceu, é de outro slug, ou já foi
  excluída em outro aparelho) a api responde `401 CONSUMIDOR_SEM_SESSAO` e não apaga nada. O `agendar` trata
  como sessão encerrada (volta a anônimo, como hoje).
- **C7.** A rota exige o corpo `{ "confirmacao": true }` (estrito). Corpo diferente dá `400` sem apagar nada:
  nenhuma chamada acidental exclui uma conta.
- **C8.** Excluir funciona com a assinatura do estabelecimento vencida **durante a carve-out** (90 dias), como
  o "Sair": o direito de apagar não pode depender de o lojista pagar. Depois disso, ou com o estabelecimento
  suspenso, a rota responde `402`/`404` como as outras (ver R2). ⚠️ Vale **na api**: com a assinatura vencida
  a leitura da sessão (`GET /consumidor/sessao`, portão padrão) responde `402` e o `agendar` mostra
  `AgendamentoIndisponivel` antes do botão, como já acontece com o "Sair" (M1 da crítica). Na UI, durante a
  carve-out, o caminho é o pedido manual (R2).
- **C9.** Depois de excluir, a pessoa pode entrar de novo pelo código: nasce um cadastro novo, vazio. As
  reservas com aquele e-mail voltam a aparecer em "Minhas reservas", porque o vínculo é o e-mail (P3 da 0023).
- **C10.** Um pagamento em andamento feito com a sessão (0029) e finalizado depois da exclusão **não recria**
  o cadastro nem grava nome e telefone em lugar nenhum além da reserva.

**Sessões na suspensão (#108)**
- **C11.** Suspender um estabelecimento pelo admin apaga **todas** as sessões de consumidor daquele
  estabelecimento, **na mesma transação** da mudança de status e da linha de auditoria. Se a exclusão falhar, a
  suspensão inteira desfaz (como a auditoria).
- **C12.** Suspender de novo um estabelecimento já suspenso (`semEfeito`) também apaga as sessões que houver.
  É como o admin repara um estabelecimento suspenso antes desta spec. Aqui a exclusão roda **depois** da
  auditoria e é tolerante a falha (log): suspender de novo também é o reparo da cobrança (core/0035), e uma
  falha nas sessões não pode impedir a convergência nem apagar a tentativa da trilha.
- **C13.** Reativar (com efeito) também apaga as sessões que houver. Nenhuma sessão nasce com o
  estabelecimento suspenso (`withTenant` dá `404`), então isso só alcança as sessões que sobreviveram de uma
  suspensão anterior ao deploy, ou a de um `entrar` que passou pelo `withTenant` antes de a suspensão comitar e
  gravou a sessão depois do `deleteMany` (B3 da crítica). Depois de reativado, quem quiser entra de novo pelo código.
- **C14.** Só as sessões daquele estabelecimento. Cadastros de consumidor, códigos e reservas não mudam; outros
  estabelecimentos não são tocados.
- **C15.** A resposta da alavanca ao admin não muda de forma (`AlterarStatusTenantSaida`): o admin não recebe
  dado de consumidor nenhum, nem a contagem.

## Escopo

- **Dentro:** contrato da exclusão; serviço e rota `POST /consumidor/excluir`; allowlist da carve-out e lista
  de rotas com sessão no gate; porta do núcleo e implementação do agendamento para apagar as sessões na
  alavanca; testes de invariante, anti-abuso e HTTP; link e modal no `agendar`; docs (invariantes, context-map)
  e roadmap.
- **Fora:**
  - Apagar ou anonimizar dados **das reservas** (P1). Quem quiser isso fala com o estabelecimento, que é quem
    guarda o registro (R1).
  - Excluir a conta com o estabelecimento suspenso ou depois da carve-out (R2).
  - Reautenticação por código antes de excluir (P2) e e-mail de aviso (P3).
  - Apagar as sessões quando a assinatura **vence** (o R6 da 0023 também cita o vencido): o portão já as deixa
    inertes, e a renovação da assinatura é do lojista, não uma decisão da plataforma. Fica como está.
  - Os contadores no Redis chaveados pelo e-mail (tetos do código, R4).
  - O painel e o admin (a tela do admin não muda).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** o tenant vem **só do slug** (`withTenant`); o consumidor, **só** de
  `req.consumidor`, já conferido contra o tenant do slug pelo `LerSessaoConsumidorService`. As três escritas da
  exclusão filtram `tenantId` **e** o dono: `sessaoConsumidor.deleteMany({ tenantId, consumidorId })`,
  `codigoAcessoConsumidor.deleteMany({ tenantId, email })`, `consumidor.deleteMany({ id, tenantId })`. Nenhum
  campo do corpo identifica quem apagar. Na alavanca, o `deleteMany` é por `{ tenantId }` do path do admin,
  igual à mudança de status que ele acompanha; não lê nem devolve linha nenhuma (C15). Não é uma sexta leitura
  cruzada do admin: é escrita sobre o tenant-alvo, como a própria alavanca.
- **Entitlement:** a exclusão entra na allowlist da **carve-out** (`ensureCarveOutOuEntitlement`), como o
  "Sair": não serve recurso de módulo e não pode morrer com o vencimento (C8). Mudança consciente do
  `publicRoutes.gate.spec.ts`. A alavanca do admin não é rota de módulo (inalterada).
- **Superfície:** **pública com sessão**. Endurecimento: `exigeJson` (`415`, e o `403` da core/0034 com
  cookie), rate-limit de criação por IP e o agregado; corpo zod estrito com `confirmacao: true` (C7); `401`
  uniforme sem sessão (C6); leitura da sessão **sem renovar** e **depois** do portão (ordem travada no gate);
  resposta `204` sem corpo (não devolve nada da pessoa).

## Impacto por app

- **contracts:** `ExcluirContaConsumidorInput` (`{ confirmacao: z.literal(true) }`, estrito).
- **api:** `ExcluirContaConsumidorService`; rota `POST /consumidor/excluir`; gate atualizado; porta
  `RevogarSessoesPublicasDoTenant` no núcleo, implementada por `RevogarSessoesConsumidorDoTenantService` no
  agendamento e registrada no `container.ts`; `AlterarStatusTenantService` chama a porta; testes.
- **agendar:** função de api e mutação de exclusão; link "Excluir minha conta" no rodapé de
  `MinhasReservasPage`; modal de confirmação; limpeza igual à do "Sair"; aviso de conta excluída.
- **painel:** nada.

## Contratos de API envolvidos

Sob `/modules/agendamento/public/:tenantSlug`:

| Rota | Portão | Resposta |
|---|---|---|
| `POST /consumidor/excluir` `{ confirmacao: true }` (nova) | carve-out + sessão sem renovar | `204` + cookie apagado · `401 CONSUMIDOR_SEM_SESSAO` · `400` · `415` |
| `POST /admin/tenants/:id/suspender` e `/reativar` (existentes) | admin | inalteradas na forma; passam a apagar as sessões de consumidor do tenant |

## Notificações (WhatsApp / e-mail)

Nenhuma (P3).

## Riscos / questões em aberto

- **R1. Os dados das reservas ficam.** Nome, telefone e e-mail gravados em cada reserva (e no
  `PagamentoReserva`) não são apagados (P1). A leitura é que o estabelecimento é o controlador desse registro e
  a Aurea, a operadora; o pedido de eliminação dele é com o estabelecimento, e hoje o lojista não tem ferramenta
  para isso no painel. A futura área de clientes (#155) é o lugar natural. Aceito pela P1.
- **R2. Estabelecimento suspenso ou fora da carve-out:** a rota responde `404`/`402` e a pessoa não consegue
  excluir pelo `agendar` (e, com a assinatura vencida, a UI não chega ao botão mesmo dentro da carve-out — C8).
  Com a suspensão, as sessões já foram apagadas (C11); o cadastro fica até a pessoa
  pedir pela SeabraTech. Raro, e o pedido manual é a saída. Aceito.
- **R3. Aparelho compartilhado:** quem pega um aparelho logado pode excluir a conta da dona (P2). O dano é o
  cadastro lembrado e as sessões; as reservas ficam (P1) e ela entra de novo pelo código. Aceito.
- **R4. Contadores do Redis com o e-mail** (tetos do código e das entradas erradas, 0023) sobrevivem à exclusão
  até expirar (≤ 24 h). Não guardam o e-mail em claro além do que a chave já usava. Aceito.
- **R5. Uma porta, um módulo.** A porta da alavanca tem uma implementação só (`container.register`). Um segundo
  módulo com sessão pública precisaria de uma lista (`registerAll`/`injectAll`). Fica para quando existir.
- **R7. A alavanca do admin escreve numa tabela de módulo** (G1 do guard): pela porta, só
  `sessaoConsumidor.deleteMany({ where: { tenantId } })`, sem leitura nem retorno. Travado por dois gates: o do
  admin (modelos do consumidor proibidos em `core/admin` e lista exata das dependências externas do
  `AlterarStatusTenantService`) e um de fonte no agendamento (a implementação só faz aquele `deleteMany`). A
  porta recusa `tenantId` vazio (G4: um `undefined` no `where` do Prisma apagaria de todos).
- **Riscos aceitos dos validadores (abaixo de média, regra do congelamento):** sem `frame-ancestors` no `agendar`
  (clickjacking do botão; o `SameSite=Lax`, o header próprio e o modal seguram — G5); o texto do `401` na
  exclusão é o de "Minhas reservas" (B7); citações de linha do plano aproximadas.
- **R6. Corrida com uma entrada em voo.** Um `entrar` com um código já conferido antes da exclusão pode recriar
  o cadastro logo depois dela. Só acontece com quem tem o código, isto é, com a própria pessoa. Aceito.
