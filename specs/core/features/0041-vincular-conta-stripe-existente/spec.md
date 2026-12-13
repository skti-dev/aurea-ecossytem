# [0041] Vincular a conta Stripe que o lojista já tem

- Status: concluída
- Tipo: feature
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui
- Origem: item **#132** do `specs/system/roadmap.md` (seção AF), da **Trilha 2**, escolhido pelo Augusto em 2026-11-13.
  Decisões dele no kickoff: **seguir com o OAuth** apesar de o Stripe não recomendá-lo para plataformas novas, e
  **pode trocar** uma conta criada pelo Aurea por uma vinculada enquanto a criada nunca cobrou.

## Problema / motivação

A `core/0020` sempre **cria** uma conta Stripe nova para o lojista receber (cadastro hospedado, `accounts.create` com
propriedades de controlador). Quem já vende pelo Stripe fica com duas contas, refaz o cadastro (identidade, banco,
às vezes dias de análise) e divide o dinheiro em dois painéis. Para esse lojista, o natural é **ligar ao Aurea a conta
que ele já tem**.

O único caminho que o Stripe oferece para isso é o **OAuth do Connect** (`connect.stripe.com/oauth/authorize`): o
lojista entra no Stripe dele, escolhe a conta e autoriza a plataforma; o Stripe devolve um código de uso único, que o
servidor troca pelo id da conta (`stripe_user_id`).

### O que o Stripe diz sobre o OAuth (pesquisa de 2026-11-13)

- Continua documentado e suportado, sem data de fim, mas **"não é recomendado para plataformas novas"**: o Stripe
  prefere o cadastro hospedado (o que a 0020 já faz). As contas Standard aparecem como tipo legado. Decisão do
  Augusto: seguir mesmo assim, porque é o único jeito de atender quem já tem conta.
- O escopo tem de ser `read_write`. Desde 2021, uma plataforma com `read_write` **não conecta** conta Standard
  controlada por OUTRA plataforma: o próprio Stripe guia o usuário a criar uma conta nova, que já volta conectada.
- O código de autorização vale **5 minutos** e é de **uso único**. ⚠️ **Trocar o mesmo código duas vezes REVOGA a
  conexão.** Isso dita o desenho do retorno (C5, C6).
- O `redirect_uri` precisa estar cadastrado no Stripe (por modo: teste e produção) e, em produção, ser HTTPS.
- Recusa do usuário volta com `?error=access_denied`.
- A desconexão pelo lado do lojista gera o mesmo `account.application.deauthorized` que a 0020 já trata.

### O modelo de dinheiro não muda

A conta vinculada é uma conta Standard do próprio lojista: painel Stripe completo, tarifas e chargeback do lojista,
saldo negativo com o Stripe. É o mesmo modelo D1 da 0020 (que é a versão com propriedades de controlador da conta
Standard). Cobrança direta com `application_fee` de 1% (agendamento/0029) funciona igual. A diferença é de
**cadastro**: a conta não foi criada pela plataforma, então o link de cadastro hospedado (Account Link) não serve
para ela; pendências são resolvidas pelo lojista no Stripe dele.

## Resultado esperado (critérios de aceite)

**A) Vincular**

1. **C1:** na tela Recebimentos, o dono vê duas saídas quando não tem conta (ou ela foi desconectada): **"Criar conta
   no Stripe"** (o cadastro hospedado da 0020, inalterado) e **"Já tenho conta no Stripe"**.
2. **C2:** "Já tenho conta no Stripe" pede à api a URL de autorização (`POST /recebimentos/vinculo`) e leva o dono ao
   Stripe. A URL é montada **no servidor**, só com dado de env (`client_id`, `redirect_uri`) e um `state` novo. O
   `state` é aleatório (32 bytes), guardado **só pelo hash**, preso ao estabelecimento **e ao usuário** que pediu,
   vale **10 minutos** e é de **uso único**. Um pedido novo substitui o anterior (um pendente por estabelecimento).
3. **C3:** o Stripe devolve o dono a uma página própria do painel (`/recebimentos/vinculo`, fora do paywall). Com
   `?error=access_denied`, ela mostra "Você cancelou no Stripe. Nada foi alterado." e volta para Recebimentos, sem
   chamar a api.
4. **C4:** com `code` e `state`, a página tira os dois da URL (`replaceState`) **antes** de qualquer chamada e manda
   **um** `POST /recebimentos/vinculo/confirmar { code, state }`. Depois, vai para Recebimentos com o estado novo.
5. **C5 (uso único do code, no servidor):** a api **consome o `state` antes de trocar o código**: um `deleteMany`
   pelo hash, pelo estabelecimento e pelo usuário da sessão, não vencido, e só segue com `count === 1`. Um segundo
   envio do mesmo `state` (duplo clique, F5, efeito duplo do React, aba duplicada) recebe `400 VINCULO_EXPIRADO` **sem
   chamar o Stripe**, e a conexão não é revogada.
6. **C6 (uso único do code, no painel):** além do servidor, a página guarda os códigos já enviados (em memória de
   módulo, não só num `useRef`, porque a árvore remonta na troca de sessão) e não reenvia. É defesa em profundidade:
   quem garante é o C5.
7. **C7:** a troca do código no Stripe é feita com `maxNetworkRetries: 0` (o SDK ainda repete uma vez sozinho num
   `ECONNRESET`/`EPIPE`; se a primeira tinha chegado, a repetição revoga e volta `invalid_grant` ⇒ `400`, nada gravado —
   risco R7) e só aceita a resposta com `stripe_user_id` no formato `acct_…`, `scope === "read_write"` e `livemode`
   igual ao modo da chave da plataforma (`chaveDeProducao`: `sk_live_` **e** `rk_live_` são produção). Fora disso:
   recusa, log, e desfaz a conexão (C10).
8. **C8:** os tokens que o OAuth ainda devolve (`access_token`, `refresh_token`, `stripe_publishable_key`, todos
   obsoletos) **nunca** são lidos, guardados nem registrados em log. A plataforma fala com a conta só pela chave dela e
   o id da conta, como na 0020.

**B) Onde dá para vincular**

9. **C9:** a api decide, e a tela só mostra o botão quando a api diz `podeVincular`. Pode vincular quando:
   - o estabelecimento **não tem** conta de recebimento; ou
   - a conta foi **desconectada** pelo evento assinado (terminal: o Stripe nem entrega mais eventos dela); ou
   - a conta **nunca cobrou** (decisão do Augusto, D2): sem o carimbo `cobrancasHabilitadasDesde`, sem cobranças
     habilitadas agora **e** sem nenhuma sessão de pagamento do Aurea com aquele `acct_` (conferida por uma porta do
     núcleo que o agendamento implementa). Vale para a criada e para uma vinculada que o dono quer trocar por engano.
   A marca **sem acesso** (inferida e reversível) **não** basta sozinha: uma conta que já cobrou nunca é trocada (os
   reembolsos e contestações das reservas antigas dependem dela). Nos outros casos, `409 VINCULO_NAO_PERMITIDO`.
10. **C10:** a mesma regra é conferida de novo **na confirmação**, numa escrita condicional (a regra no `where`), porque
    o estado pode ter mudado nos minutos em que o dono estava no Stripe. Se a escrita não acontecer (regra não vale
    mais) ou a conta Stripe já estiver ligada a **outro** estabelecimento do Aurea, a api responde `409` e **desfaz a
    conexão no Stripe** (`oauth.deauthorize`) **somente se aquele `acct_` não estiver em nenhuma conta de recebimento**
    do Aurea **viva** (sem `desconectadaEm`): desfazer a conexão de uma conta que outro estabelecimento usa cortaria o
   recebimento dele.
11. **C11:** conta Stripe já ligada a outro estabelecimento ⇒ `409 CONTA_STRIPE_EM_USO`, "Esta conta do Stripe já
    está ligada a outro estabelecimento no Aurea." Uma conta não aponta para dois estabelecimentos (o `@unique` da 0020
    continua, e é ele que o webhook usa para achar o estabelecimento). Quem autorizou entrou no Stripe dessa conta, então
    a informação é dele.
12. **C12:** "nunca teve cobranças habilitadas" é um **carimbo novo e monotônico** na conta de recebimento
    (`cobrancasHabilitadasDesde`): gravado na primeira leitura do Stripe com `charges_enabled` (na MESMA transação da
    escrita da leitura), nunca apagado enquanto a conta for a mesma (zerado só quando a linha passa a ser OUTRA conta).
    A migration preenche as contas que hoje estão habilitadas **ou** que já têm sessão de pagamento.
12b. **C12b:** autorizar de novo a **mesma** conta que já está na linha (a vinculada desconectada, ou a própria conta
    que o Aurea criou, que tem painel completo) não troca nada: limpa as marcas de desconexão, mantém a `origem` e o
    carimbo, e relê. Uma conta criada continua criada (o link hospedado continua servindo para ela).
12c. **C12c:** um `account.application.deauthorized` **anterior** ao vínculo atual (reentrega atrasada da conexão
    passada) é ignorado: a linha guarda `vinculadaEm`, e o webhook só desconecta com `event.created` ≥ `vinculadaEm`.

**C) Depois de vinculada**

13. **C13:** a conta vinculada segue o mesmo ciclo da 0020: estado pelos mesmos sete valores, `podeCobrar`, webhook,
    releitura sob demanda, desconexão. A api relê a conta logo depois do vínculo (fail-open), e a tela mostra o estado.
14. **C14:** com **pendências** ou cadastro incompleto, a conta vinculada **não** usa o link de cadastro hospedado:
    a ação é "Abrir meu Stripe", com o texto "Resolva no seu Stripe". Se alguém chamar `POST /recebimentos/cadastro` para
    uma conta vinculada que não foi desconectada pelo evento, a api responde `409 CONTA_VINCULADA` — conferido em TODO
    ponto em que o serviço da 0020 devolveria o `acct_` da linha (também depois da releitura), nunca chamando o
    `accountLinks` para ela.
15. **C15:** o dono vê na tela de onde veio a conta ("Conta criada pelo Aurea" / "Conta que você já tinha no Stripe").
    Nenhum `acct_` sai na resposta.
16. **C16:** desconectada, a conta vinculada oferece de novo as duas saídas (C1). Criar conta nova continua sendo o
    caminho da 0020.

**D) Operação**

17. **C17:** sem `STRIPE_CONNECT_CLIENT_ID` (ou sem a chave do Stripe), a api sobe; o botão "Já tenho conta" não
    aparece (`podeVincular` falso) e as rotas de vínculo respondem `503 RECEBIMENTOS_INDISPONIVEL`.
18. **C18:** o `.env.example` e o `deploy.md` dizem o que configurar no Stripe: ativar o OAuth no Connect, cadastrar o
    `redirect_uri` (`<APP_PAINEL_URL>/recebimentos/vinculo`) em teste e em produção, e copiar o `client_id` (`ca_…`)
    de cada modo.
19. **C19:** os `state` vencidos entram na limpeza periódica da core/0037 (só por `expiraEm`).

## Escopo
- **Dentro:** contrato (estado do painel com `origem` e `podeVincular`; entradas e saídas do vínculo); migration
  (`origem`, `cobrancasHabilitadasDesde` com backfill, tabela de `state`); as duas rotas de vínculo; o escritor único
  com os métodos novos; a regra do `POST /cadastro` para conta vinculada; limpeza dos `state`; a página de retorno e os
  botões no painel; gates; envs e documentação; testes.
- **Fora:**
  - **Desvincular pelo Aurea** (um botão nosso que chama `deauthorize`). O lojista desconecta pelo Stripe, e o webhook
    da 0020 trata.
  - **Accounts v2** (#134, congelado) e **cadastro embutido** (#135).
  - **Trocar uma conta que já cobrou** por outra (os reembolsos e contestações das reservas antigas dependem dela).
  - **Uma conta Stripe para vários estabelecimentos** (fica proibido, C11).
  - **Conta de recebimento na área administrativa** (#133).

## Decisões

- **D1: OAuth, apesar da recomendação do Stripe** (Augusto). Registrado como risco R1.
- **D2: pode trocar a conta criada que nunca cobrou** (Augusto). A regra é a do C9, conferida no início e de novo na
  escrita (C10).
- **D3: o `state` mora numa tabela, não no Redis.** É o padrão de portador de uso único da casa (`tokenOpaco`, como a
  redefinição de senha): hash, expiração, consumo por `deleteMany` condicional. O Redis da casa é fail-closed e a
  `tentarSegurar` direta é lista fechada (`travas.gate`); o `state` não é trava.
- **D4: retorno numa página própria do painel,** e não numa rota GET da api. Um GET que muda estado com cookie
  furaria a proteção de CSRF da core/0034 (que só olha métodos não seguros). A página manda um POST com o header da
  casa.
- **D5: a origem é guardada** (`criada` | `vinculada`). Não dá para inferir com segurança do objeto do Stripe, e é ela
  que decide entre o link hospedado e "Abrir meu Stripe".
- **D6: desfazer a conexão só para `acct_` que não está em linha nenhuma** (C10). Uma conexão OAuth é da
  **plataforma**, não do estabelecimento.

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** as rotas novas são privadas, `ensureAuthenticated → withTenant → ensurePapel("owner")`.
  O `state` guarda `tenantId` e `userId` do servidor, e o consumo exige os **dois da sessão** (um `state` iniciado por
  outro estabelecimento ou por outro usuário não serve). O `acct_` vem **só** da resposta do Stripe à troca do código,
  feita com a chave da plataforma; o corpo traz só `code` e `state`, `.strict()`. A escrita é do escritor único, com
  `tenantId` no `where`. O `@unique` do `stripeContaId` impede uma conta em dois estabelecimentos (C11). O `deauthorize`
  só toca `acct_` que não está em linha nenhuma (D6).
- **Entitlement:** não se aplica, como toda a 0020: conta de recebimento é dado de conta, não recurso de módulo. Cobrar
  continua atrás de `ensureEntitlement("agendamento")` e de `podeCobrar`.
- **Superfície:** privada, só. A única superfície anônima da 0020 (o webhook Connect) não muda. O redirecionamento do
  Stripe chega a uma página do painel, e a api só recebe o POST autenticado. Sem redirecionamento aberto: a URL do
  Stripe é montada com `client_id` e `redirect_uri` de env. Rate-limit por estabelecimento nas rotas novas.

## Impacto por app
- contracts: `ContaRecebimentoPainel` ganha `origem` (`criada` | `vinculada` | `null` sem conta) e `podeVincular`
  (sempre `false` para quem não é dono); `VincularRecebimentoInput`
  (`{}`), `ConfirmarVinculoRecebimentoInput` (`{ code, state }`), resposta `{ url }`.
- api: migration; `EscritorContaRecebimento` (vínculo e troca); `IniciarVinculoRecebimentoService`,
  `ConfirmarVinculoRecebimentoService`; `IniciarCadastroRecebimentoService` (409 para vinculada); projeção do painel;
  `LimparExpiradosService`; envs; gates; testes.
- painel: botões na tela Recebimentos, a página `/recebimentos/vinculo`, textos por origem, lib pura + testes.
- agendar: nenhum.

## Contratos de API envolvidos
- **Novo:** `POST /recebimentos/vinculo` (corpo `{}`) → `200 { url }`. Só `owner`. Erros: `403`, `404`, `409
  VINCULO_NAO_PERMITIDO`, `429`, `503 RECEBIMENTOS_INDISPONIVEL`.
- **Novo:** `POST /recebimentos/vinculo/confirmar` (`{ code, state }`) → `200 ContaRecebimentoPainel`. Só `owner`.
  Erros: `400 VALIDATION_ERROR`, `400 VINCULO_EXPIRADO`, `409 VINCULO_NAO_PERMITIDO`, `409 CONTA_STRIPE_EM_USO`, `429`,
  `503 RECEBIMENTOS_INDISPONIVEL`.
- **Muda:** `GET /recebimentos` → `origem` e `podeVincular` na raiz (os `detalhes` são `null` sem conta, e é justamente
  aí que o botão precisa aparecer). `podeVincular` é `false` para `admin`/`operador`; a `origem` não é dado financeiro.
- **Muda:** `POST /recebimentos/cadastro` → `409 CONTA_VINCULADA` para conta vinculada viva.

## Notificações (WhatsApp / e-mail)
Nenhuma nossa. O Stripe avisa o titular sobre a conexão de uma plataforma.

## Riscos / questões em aberto
- **R1: o Stripe desaconselha o OAuth para plataformas novas** e pode restringi-lo no futuro. Se isso acontecer, o
  vínculo para de funcionar e a criação da 0020 continua. Contas já vinculadas seguem funcionando pela chave da
  plataforma. Aceito pelo Augusto.
- **R2: premissas a conferir no modo de teste** antes de liberar: a chave restrita (`rk_`) tem permissão para
  `oauth/token` e `oauth/deauthorize`; autorizar sem trocar o código não deixa conexão; o `redirect_uri` de teste aceita o túnel HTTPS do dev;
  a releitura (`accounts.retrieve`) de uma conta vinculada traz `requirements` e `capabilities` como a de uma criada
  (se não trouxer, o código não quebra: 0 pendências e Pix desligado); a cobrança direta com `application_fee` numa
  conta vinculada. Vira passo do `deploy.md` e do teste funcional.
- **R3: a conta criada trocada fica parada no Stripe** (risco 1 da 0020). Inerte, sem custo no modelo D1.
- **R4: sessão que cai durante o OAuth.** O painel manda ao login sem guardar o destino (#159), e o `code` se perde.
  O dono vincula de novo; nada fica pela metade (o `state` vence sozinho).
- **R5: o dono escolhe no Stripe uma conta controlada por outra plataforma.** O Stripe o guia a criar uma conta nova,
  que volta conectada: o Aurea recebe essa conta nova, em cadastro pendente.
- **R6: conexão pendurada.** Se a troca do código der certo no Stripe e a resposta se perder (timeout), a api não sabe
  o `acct_` e não desfaz: a conexão fica no Stripe sem linha no Aurea (log de alerta). Inofensiva (sem cobrança possível
  sem linha); o lojista pode removê-la no Stripe. O mesmo para erro de banco com o banco fora do ar.
- **R7: o SDK repete a troca do código sozinho num `ECONNRESET`/`EPIPE`,** mesmo com `maxNetworkRetries: 0`. Se a
  primeira tinha chegado, a repetição revoga a conexão e volta `invalid_grant`: o dono vê "o pedido expirou" e vincula
  de novo. Nada é gravado pela metade.
- **R8: uma linha desconectada segura o `acct_` para sempre** (`@unique`). Se o titular ligar essa conta a OUTRO
  estabelecimento, recebe `CONTA_STRIPE_EM_USO` (e a conexão recém-feita é desfeita, porque nenhuma linha VIVA a usa):
  caso de suporte. Liberar o `acct_` de uma linha morta é decisão própria, fora daqui.
- **R9: o backfill não vê cobrança feita fora do Aurea** (pelo painel do lojista) numa conta criada que hoje está com
  cobranças desabilitadas. Aceito: o Aurea só responde pelas reservas dele, e essas a porta (C9) enxerga.
- **R10: corrida no desfazer.** Entre "nenhuma linha viva usa o `acct_`" e o `deauthorize`, outro estabelecimento
  poderia gravar a mesma conta — exige o mesmo titular autorizando dois estabelecimentos no mesmo instante. Aceito.
