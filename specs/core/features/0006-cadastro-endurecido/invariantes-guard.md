# Veredito adversarial — [0006] Cadastro endurecido

> `/invariantes-guard` sobre spec+plan+tasks (**não** implementado). Mandato: falsificar.
> Data: 2026-08-18. Foco: as três rotas anônimas novas e o modelo sem `tenantId`.

## Resumo

| Invariante | Veredito |
|---|---|
| 1 — Isolamento por tenant | **GO com ajuste** (A2, preventivo) |
| 2 — Entitlement | **GO com ajuste** (A4, preventivo) |
| 3 — Superfície pública endurecida | **NO-GO → GO com ajustes** — 1 cenário **construído e confirmado** (A1), + A3, A5 |

O achado que justifica esta rodada é o **A1**: a spec afirma, em dois lugares, que existe um
teto anti-bombing que **não protege o que ela diz proteger**, porque o contador mora numa
linha que o atacante recria à vontade — e, no segundo caminho, numa linha que nem chega a
existir. É o mesmo formato do A1 da 0005: a defesa está escrita, o raciocínio está certo, e o
mecanismo escolhido não a implementa.

---

## Invariante 1 — Isolamento por tenant: **GO com ajuste**

### Ataque (a) — escrever na assinatura/tenant de terceiro por `POST /onboarding/confirmar` ⇒ **FALHOU**

É a rota mais parecida com o webhook da 0005: anônima e carregando um identificador. Fecham
o caso, em cascata:

1. O token resolve **um `CadastroPendente`**, e esse registro não tem `tenantId` — não existe
   o dado que permitiria apontar para um tenant existente.
2. O serviço só executa `create` (`plan.md` §1, tarefa a-10). Não há `update`/`upsert` de
   `Tenant`, `User` ou `Subscription` em caminho nenhum da rota.
3. O `tenantId` usado nos dois `create` seguintes é o **id recém-gerado dentro da própria
   transação**, recortado sem edição de `CriarEstabelecimentoService.ts:66-99`.

Para escrever em tenant existente seria preciso uma rota que aceitasse um tenant como
entrada. Ela não existe aqui.

### Ataque (b) — `CadastroPendente` sem `tenantId` ⇒ **sustenta como exceção declarada**

E é uma exceção mais forte que a da 0005: o `StripeWebhookEvent` *poderia* carregar
`tenantId` (e carrega, opcionalmente); o `CadastroPendente` **não pode** — o tenant não
existe. É lido por `tokenHash` e por `email`, nunca escopa consulta de dado de tenant, e é
destruído na confirmação. Declarado em `spec.md` §Invariantes 1 e no comentário `///` do
modelo (tarefa a-3). Não falsifiquei.

### Ataque (c) — enumerar tenants existentes pelo sufixo do slug ⇒ **não é vazamento novo**

`resolverSlugUnico` devolve `-2` quando o slug base existe, então o cadastro revela quais
slugs já foram tomados. Mas a existência de um slug **já é pública por construção**: é o link
que o lojista distribui, e a superfície pública do `agendar` já responde de forma distinta
para slug existente e inexistente. Não há informação nova aqui.

### 🟡 Ataque (d) — a confirmação virando login sem senha ⇒ **PROCEDENTE como risco de implementação**

A tarefa a-13 prevê o caso "e-mail foi tomado entre o pendente e a confirmação" e permite
mensagem específica. O atalho natural na hora de implementar é "o e-mail já tem conta ⇒
então loga essa conta" — afinal a pessoa acabou de provar que controla a caixa. Isso não é
tomada de conta (só o dono da caixa recebe o token), mas **criaria um mecanismo de
autenticação sem senha que ninguém especificou**, alcançável por rota anônima, fora do
`AutenticarAssinanteService` e fora do rate-limit de login (`core/auth/http/authRateLimiter.ts`).

> **Ajuste A2 (aplicar):** `ConfirmarCadastroService` **nunca** emite sessão para usuário
> pré-existente. E-mail tomado no intervalo ⇒ erro com orientação de login, jamais cookie.
> Critério explícito na tarefa e teste afirmando que nesse caminho **nenhum** `Set-Cookie` sai.

---

## Invariante 2 — Entitlement: **GO com ajuste**

### Ataque (a) — `planoPretendido` virando direito ⇒ **não falsifiquei, mas a superfície é larga**

O campo é preenchido pelo **próprio candidato, num POST anônimo**, e passa a existir no banco
ao lado de `planoKey`. Hoje nada o lê para decidir acesso. O risco é de erosão, e ele é
grande porque os dois campos são vizinhos, têm o mesmo tipo e nomes parecidos: quando as
travas por plano existirem (spec própria, registrada na 0005), `planoAtendeMinimo(plano, …)`
vai receber "o plano do tenant" de algum lugar — e escolher o campo errado seria conceder
premium a quem digitou "premium" num formulário público.

> **Ajuste A4 (aplicar):** além do teste da tarefa a-11, exigir (i) comentário `///` no schema
> dizendo que `planoPretendido` **nunca** entra em decisão de acesso, e (ii) teste afirmando
> que `EntitlementsService.situacao` não seleciona `planoPretendido` para nada além de
> repassar à tela — nomeadamente, que `derivarEstadoAssinatura` não o recebe.

> ✅ **Desfecho (2026-08-18): o A4 foi aplicado e depois perdeu o objeto.** O item 4 saiu da
> spec por decisão do Augusto (ver `spec.md` §Mudança de escopo) e, com ele, a coluna
> `planoPretendido`. O ataque descrito acima **deixa de ser possível por construção**: não
> existe mais nenhum campo de plano escrito por rota anônima, então não há campo errado a
> escolher quando as travas por plano chegarem.
>
> ⚠️ Note que a defesa saiu junto com a ameaça — o comentário `///` e o teste não estão mais
> lá. Isso é correto aqui e **seria um erro** se a coluna tivesse ficado no banco "por
> segurança": guardar o campo sem guardar a defesa reconstruiria exatamente a armadilha. Foi
> por isso que a migration de reversão faz `DROP COLUMN` declarado em vez de deixar a coluna
> morta (ver `plan.md` §Riscos/rollback).
>
> O que **sobrou de pé** e continua valendo: `Subscription.planoKey` nasce `PLANO_TRIAL` na
> transação da confirmação e só muda pelo `price_…` do evento do Stripe. É esse campo, e só
> ele, que as travas futuras devem ler.

### Ataque (b) — testes grátis ilimitados ⇒ **verdadeiro, e a 0006 melhora**

Registrar N tenants com N e-mails dá N trials de 14 dias. Já é assim hoje (0002), então não é
regressão — e a 0006 **encarece** o ataque, porque agora cada trial exige uma caixa de entrada
real e alcançável. Vira item de roadmap, não escopo.

### Ataque (c) — erosão da exceção migrada ⇒ **sustenta, com a trava existente**

A exceção não se multiplicou: migrou de `POST /onboarding` para `POST /onboarding/confirmar`,
e a rota de origem ficou **mais** longe do portão (não cria entitlement nenhum). O risco é
alguém pendurar rota nova no mesmo router. A tarefa a-26 (afirmar que `POST /onboarding` não
cria `Tenant`/`User`/`Subscription`) trava metade disso; mantida.

### Ataque (d) — `GET /onboarding/planos` servindo recurso de módulo sem entitlement ⇒ **FALHOU**

Não é rota de módulo (não vive sob `/modules/*`) e não serve recurso de módulo: serve o
catálogo de planos, que é tabela de preços. Mesma natureza do `GET /assinatura/planos`, que a
0005 já mantém fora do portão de propósito.

---

## Invariante 3 — Superfície pública endurecida: **cenário de violação CONSTRUÍDO**

### 🔴 Ataque (a) — e-mail-bombing pelo caminho de criação ⇒ **PROCEDENTE**

Cenário concreto, sem nenhum passo hipotético:

1. O teto por registro (`MAX_ENVIOS_CONFIRMACAO`) mora **na linha `CadastroPendente`**
   (`plan.md` §3, campo `envios Int @default(1)`) e é cobrado **só no `/reenviar`**
   (tarefa a-14).
2. `POST /onboarding` faz **upsert por e-mail e gera token novo** (tarefa a-9). Com
   `@default(1)`, cada POST **zera o contador**.
3. O atacante ignora o `/reenviar` e roda `POST /onboarding` em laço com `vitima@x.com`. Cada
   iteração dispara um e-mail de confirmação para a vítima. O teto por registro **nunca**
   dispara, porque o registro é recriado a cada volta.
4. Sobra o rate-limit de 5/h por IP — e o plano **já assume que ele não basta**: escreveu,
   com todas as letras, que "o rate-limit por IP não protege a VÍTIMA de um atacante que
   rotaciona IP" (`plan.md` §3; `spec.md` §Invariantes 3). Rotacionar IP é barato.
5. **A segunda porta é pior.** Para um endereço que **já tem conta**, o fluxo do critério E27
   manda o e-mail "você já tem conta" e **não cria linha nenhuma**. Ali não existe contador
   nem em princípio: qualquer endereço sabidamente cadastrado pode ser bombardeado sem teto,
   por design.

Ou seja: a defesa que a spec apresenta como o que fecha o e-mail-bombing não fecha, e falha
justamente no modelo de ameaça que ela mesma nomeou. É o formato do A1 da 0005 — o argumento
está certo, o mecanismo escolhido não o implementa.

Consequência lateral do mesmo passo 2: sobrescrever o pendente **invalida o token em voo da
vítima**. Um atacante mantém indefinidamente o cadastro de um endereço quebrado (a pessoa
clica e recebe "token inválido"). É uma **negação de registro** — versão temporária e mais
fraca, mas da mesma família do problema que motivou escolher "cadastro pendente" em vez de
"criar e barrar" (`spec.md` §(b)). A spec não pode rejeitar um desenho por esse motivo e
reintroduzir o mesmo efeito por outra porta sem dizer nada.

> **Ajuste A1 (aplicar) — o contador tem que ficar onde o atacante não alcança.**
>
> **(i) Teto por DESTINO, não por registro.** O mecanismo **já existe no repositório e foi
> construído exatamente para isto**: `ProcessarNotificacaoService.ts:75-90` faz
> `incrementarPorIp("notif:destino:${destino}", janela)` com INCR+TTL, e o docstring do
> serviço diz que ele "fecha e-mail-bombing da mesma vítima across tenants". Todo e-mail do
> core passa a atravessar esse mesmo teto, **inclusive** o de "conta existente" — que é a
> porta sem linha e por isso a mais exposta. Contador em Redis não é recriável por quem
> dispara o POST.
>
> **(ii) Consequência de escopo que o plano não previu:** o contador vive em `HoldStore`
> (`modules/agendamento/services/reservas/HoldStore.ts`), ou seja, **em `modules`**. Ligar o
> core nele reintroduz a aresta proibida `core → modules` — a mesma que a promoção do
> quarteto de e-mail existe para evitar, e a tarefa a-2 (`grep -rn "modules/"
> apps/api/src/core/`) passaria a falhar. O teto por destino tem que subir junto para
> `shared/infra/email/` (ou o `HoldStore` para `shared/infra/`), e isso entra no escopo da
> promoção, não depois dela.
>
> **(iii) Não zerar o que sobrou.** No re-POST para um e-mail com pendente vivo, `envios:
> { increment: 1 }` em vez de recriar, e `SEGUNDOS_ENTRE_ENVIOS` passa a valer para
> `/onboarding` também, não só para `/reenviar`.
>
> **(iv) Não destruir token em voo à toa:** sobrescrever o payload só quando ele de fato
> mudou, e registrar na spec que a negação de registro residual existe, é temporária (24h) e
> é limitada pelo teto por destino.

### 🟡 Ataque (b) — o token vazando por fora da API ⇒ **PROCEDENTE**

O critério E29 endurece o token nos logs **da API**. Só que o token é entregue ao **painel**
numa URL: `${PAINEL_URL}/confirmar-cadastro?token=…` (`plan.md` §7). Query string vai parar
no histórico do navegador, no cabeçalho `Referer` de qualquer recurso que a página carregue e
no log de acesso de quem serve o painel. É um portador que cria conta e emite sessão.

> **Ajuste A3 (aplicar):** (i) `Referrer-Policy: no-referrer` na rota de confirmação;
> (ii) remover o token da URL com `history.replaceState` assim que for lido; (iii) a página
> não carrega recurso de terceiro. Critério na spec + tarefa no painel.

### 🟡 Ataque (c) — oráculo por tempo em `POST /onboarding` ⇒ **PARCIAL**

O critério E28 iguala o `bcrypt.hash` nos dois caminhos, e isso mata o delta dominante
(~100ms). Mas depois do desvio o trabalho é assimétrico: o caminho "e-mail livre" ainda faz
`deleteMany(expirados)`, `planoCatalog.findUnique` e `upsert`; o caminho "e-mail ocupado" não
faz nada disso. Os dois terminam num envio SMTP que domina o tempo, então o resíduo é
pequeno — mas a spec afirma que o tempo "não denuncia a diferença", e isso é verdade **por
sorte da latência do SMTP**, não por construção.

> **Ajuste A5 (aplicar):** mover a validação do plano contra o catálogo para **antes** do
> desvio (ela precisa rodar de qualquer jeito) e rebaixar a afirmação da spec para o que é
> verdade: o delta dominante está fechado; o resíduo é dominado pelo envio.

> ✅ **Desfecho (2026-08-18):** o A5 já tinha ficado **sem propósito** quando o Augusto manteve
> o `409 EMAIL_IN_USE` (critério E27) — com a resposta declaradamente diferente nos dois
> caminhos, não há timing a igualar. A remoção do item 4 apaga também a **metade concreta** do
> ajuste: a `planoCatalog.findUnique` que criava o trabalho assimétrico não existe mais, e o
> caminho "e-mail livre" passa a fazer só `deleteMany(expirados)` + `upsert`.

### Ataque (d) — amplificação do Stripe por `GET /onboarding/planos` ⇒ **FALHOU** · rota removida em 2026-08-18

> ✅ **Desfecho:** a rota saiu com o item 4 (`spec.md` §Mudança de escopo). O ataque já tinha
> falhado por mérito do cache; agora não há superfície. Fica registrado porque a análise do
> cache vale para qualquer rota pública futura que consulte o `PlanosService`.

Era o ataque óbvio contra a superfície nova da decisão P4: rota anônima que fala com um
terceiro pago. Mas `PlanosService` cacheia **inclusive o fracasso** — `cachePreco.set(…)` roda
incondicionalmente depois de `buscarPrecoNoStripe` (`PlanosService.ts:267-273`), e o mesmo
vale para `cachePonteiro` (`:215-221`). Logo o volume de requisições anônimas **não** se
converte em volume de chamadas ao Stripe: no máximo uma por plano por minuto por processo.
Com o rate-limit da tarefa a-19 e servindo só tabela de preços (dado que qualquer página
pública de preços mostra), a superfície se paga. Sustenta.

### Ataque (e) — flood criando linhas até encher o banco ⇒ **FALHOU, com ressalva**

`email @unique` impede acúmulo por endereço; a limpeza oportunista (tarefa a-15) remove
expirados; o rate-limit por IP limita a taxa. Um atacante com IPs rotativos e e-mails
distintos cria uma linha por e-mail — mas cada uma custa a ele um envio real, e o teto por
destino do A1 não ajuda aqui (destinos diferentes). O limitante prático vira o custo de SES
por mensagem, que é o mesmo limite que já vale para as notificações do agendamento. Aceito e
registrado, não bloqueia.

### Ataque (f) — token previsível ou comparável por prefixo ⇒ **FALHOU**

256 bits de `crypto.randomBytes` (tarefa a-6) e busca por `findUnique({ tokenHash })`: ou o
hash inteiro casa, ou não há linha — não existe oráculo de prefixo, então comparação de tempo
constante é desnecessária. Guardado como SHA-256, então um dump não confirma cadastro de
ninguém. Uso único fechado por `deleteMany` condicional **dentro** da transação (tarefa a-10),
que também elimina a janela "token gasto e tenant não criado".

---

## Ajustes a aplicar antes do gate

| # | Invariante | Ajuste |
|---|---|---|
| **A1** | 3 | Teto por **destino** (Redis INCR+TTL) para todo e-mail do core, incluindo o de conta-existente; promover o contador para `shared` junto do quarteto; não zerar `envios` no re-POST; `SEGUNDOS_ENTRE_ENVIOS` também no `/onboarding` |
| **A2** | 1 | `ConfirmarCadastroService` nunca emite sessão para usuário pré-existente |
| **A3** | 3 | Token fora da URL: `Referrer-Policy`, `history.replaceState`, sem recurso de terceiro |
| **A4** | 2 | ~~`planoPretendido` fora de toda decisão de acesso — comentário no schema + teste~~ · **objeto removido em 2026-08-18**: a coluna saiu com o item 4 |
| **A5** | 3 | ~~Validação de catálogo antes do desvio~~ (sem objeto: não há mais catálogo a validar) · afirmação de timing rebaixada ao que é verdade — e já dispensada pelo `409` do critério E27 |

---

## Decisões do Augusto posteriores a este veredito (2026-08-18)

- **`409 EMAIL_IN_USE` mantido** em `POST /onboarding` (recusa da resposta não-enumerante que
  eu propunha). Efeito sobre este veredito: o **A1 continua valendo integralmente** para o
  e-mail de confirmação — o cenário construído no ataque (a) usa endereços **sem** conta, que
  são exatamente os que recebem e-mail. O que sai é a "segunda porta" (o e-mail de conta
  existente sem contador): ela deixa de existir, porque esse e-mail deixa de existir. O
  desenho fica **menor e mais seguro** nessa dimensão, não menos.
- **`GET /onboarding/planos` aprovada.** O ataque (d) já havia falhado (o cache do
  `PlanosService` cobre inclusive o fracasso), então a aprovação não reabre nada.
