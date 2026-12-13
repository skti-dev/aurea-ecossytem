# [0002] Onboarding do estabelecimento — cadastro self-serve + slug automático

- Status: aprovada
- Tipo: feature
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

## Problema / motivação

Hoje **não existe** como criar um estabelecimento: o `Tenant` só nasce no `seed`
(`prisma.tenant.create` não aparece em lugar nenhum do código). A 0001 entregou só o
**login** do assinante — pressupõe uma conta que alguém criou à mão. Sem onboarding, não
há como um novo estabelecimento entrar no ecossistema por conta própria, nem como o slug
do link público (que a superfície pública já resolve via `withTenant`) passar a existir.

O assinante quer, numa tela só (self-serve), **criar o estabelecimento** informando o
nome, **ver o link público que vai ganhar** (`.../seu-slug`) sendo montado ao vivo, criar
sua conta de acesso e **já entrar no painel** com o módulo de agendamento em **trial** —
sem depender da SeabraTech cadastrar nada. A cobrança real (Stripe) fica para depois; o
entitlement já é modelado como `trial` (context-map §3).

## Resultado esperado (critérios de aceite)

- Existe uma rota **pública/anônima** de onboarding no `apps/painel` (ex.: `/onboarding`)
  — pré-auth, pois o assinante ainda não tem conta.
- **Geração de slug** a partir do nome do estabelecimento:
  - minúsculo; espaços → `-`; remove acentos (`ç`→`c`, `á`→`a`, …); descarta o que não
    for `[a-z0-9-]`; colapsa `--` repetidos; remove `-` das pontas.
  - **Unicidade:** se o slug já existe, acrescenta sufixo numérico (`-2`, `-3`, …).
  - **Reservados:** slugs que colidem com rotas/palavras do sistema (ex.: `onboarding`,
    `api`, `public`, `admin`, `painel`, `agendar`) são bloqueados/sufixados.
- **Preview ao vivo** na tela: ao digitar o nome, mostra "Seu link público será
  `.../seu-slug`" atualizando em tempo real (o valor final é confirmado pela API, que é a
  dona da unicidade).
- Ao concluir, a API cria **atomicamente**: `Tenant` (nome + slug) + `User` **owner**
  (e-mail único global + senha) + `Subscription` de `agendamento` com `status = trial`.
- O assinante **termina logado** (mesma sessão por cookie httpOnly da 0001) e cai no
  painel com o agendamento liberado (entitlement `trial`).
- **E-mail já em uso** (unicidade global de `User.email`) → erro claro, sem criar nada.
- **Gancho de billing:** o ponto de criação da `Subscription` fica isolado para que, no
  futuro, o Stripe entre aqui (checkout → webhook → `status = ativa`). Fora do escopo agora.

## Escopo
- Dentro: rota pública de onboarding (painel + api), utilitário de slug (com testes),
  criação atômica tenant+owner+trial, auto-login, preview de slug.
- Fora: cobrança/Stripe, escolha de plano/módulos além do agendamento, convite de outros
  usuários (papéis além do owner), recuperação de senha, verificação de e-mail.

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** o onboarding é o **ponto de origem** do tenant — na entrada
  ainda não há `tenantId`. A criação gera o `Tenant` e amarra `User` e `Subscription` a
  ele numa transação. Nenhuma leitura/escrita cruza tenants; após criado, tudo passa a ser
  resolvido pela sessão (invariante 1 padrão).
- **Entitlement:** é a **exceção legítima** — esta rota **não** passa por
  `ensureEntitlement` (ela é o que *cria* o entitlement `trial`). Nenhum recurso de módulo
  é consumido aqui além de gravar a `Subscription`.
- **Superfície:** **pública e anônima** → endurecimento obrigatório (invariante 3):
  rate-limit por IP, validação forte com zod (nome, e-mail, senha), **anti-abuso contra
  criação em massa** de tenants/contas (honeypot e/ou desafio; limite de criações por IP),
  mínimo de exposição nos erros (não revelar se um e-mail existe além do necessário).

## Impacto por app
- api: rota core pública `POST /onboarding` (nome, e-mail, senha) → cria tenant+owner+trial
  em transação; serviço `CriarEstabelecimentoService`; utilitário `slugify` + resolução de
  unicidade; endpoint auxiliar de preview/checagem de slug (opcional, read-only, hardened).
- painel: tela pública `/onboarding` (fora do guard de sessão), com preview de slug ao vivo
  e submit que já estabelece a sessão; redireciona para o painel logado.
- agendar: nenhum (só consome o slug resultante, já suportado).
- contracts (@aurea/contracts): `OnboardingInput` (nome, e-mail, senha), `OnboardingResponse`
  (tenant + sessão/estado), schema/utilitário de slug compartilhável se fizer sentido.

## Contratos de API envolvidos
- `OnboardingInput` / `OnboardingResponse` (novos).
- Reuso da sessão/auth da 0001 (cookie httpOnly) para o auto-login.
- Possível `ChecarSlugQuery`/preview (read-only) — a API continua dona da unicidade.

## Notificações (WhatsApp / e-mail)
- Fora do escopo v1. Futuro: e-mail de boas-vindas / verificação de conta (encaixa na 0006
  de notificações).

## Riscos / questões em aberto
- **Auto-login pós-cadastro:** confirmar o mecanismo exato da sessão da 0001 (emitir o
  mesmo cookie/JWT no fim da transação) para não duplicar lógica de auth.
- **Anti-abuso:** definir o limiar de criações por IP e se entra desafio (captcha) já na v1
  ou só honeypot + rate-limit.
- **Slugs reservados:** manter a lista de reservados junto às rotas para não divergir.
- **Corrida na unicidade do slug:** a checagem + criação precisam ser seguras sob corrida
  (constraint `@unique` no banco como rede de segurança + retry com novo sufixo).
- **Senha do owner:** política mínima (tamanho) e hashing já usados pela 0001 — reusar.
