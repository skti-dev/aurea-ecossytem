# Aurea

Ecossistema SaaS modular e multi-tenant da **SeabraTech**. Clientes (estabelecimentos)
assinam **módulos** e os consomem mediante assinatura (entitlement). O primeiro módulo é
o de **agendamento**.

> Antes de escrever qualquer código de feature, leia [`CLAUDE.md`](../CLAUDE.md) e o
> fluxo de Spec-Driven Development em [`specs/README.md`](../specs/README.md).

## Arquitetura (v1)

- **Multi-tenancy:** DB PostgreSQL compartilhado, isolamento por linha (`tenantId`).
- **Empacotamento:** monólito modular — um backend (`apps/api`), módulos ligados por
  entitlement de assinatura.
- **Front:** só web, mobile-first — `apps/painel` (assinante) e `apps/agendar` (público).
- **Monorepo:** pnpm workspaces + Turborepo.

```
apps/
  api/        # backend monólito modular (Express + Prisma + tsyringe)
  painel/     # web do assinante logado (privado)
  agendar/    # web pública de agendamento (link compartilhável, anônimo)
packages/
  config/     # tsconfig / eslint / tailwind compartilhados
  contracts/  # tipos e schemas (zod) canônicos back <-> front
  ui/         # design system compartilhado
specs/        # Spec-Driven Development (system + core + modules)
```

## Requisitos

- Node >= 20
- pnpm 9
- PostgreSQL (dev via Docker)

## Como rodar (dev)

### URLs dos serviços

| App | URL pública (Cloudflare Tunnel) | Local |
|-----|---------------------------------|-------|
| api (backend) | `https://seabratech-api.exemplo.dev` | `http://localhost:3333` |
| painel (assinante) | `https://seabratech-painel.exemplo.dev` | `http://localhost:5173` |
| agendar (público) | `https://seabratech-agendar.exemplo.dev` | `http://localhost:5174` |
| admin (SeabraTech) | `https://seabratech-admin.exemplo.dev` | `http://localhost:5175` |

> A página pública do agendar abre no slug do tenant, ex.: `/demo`.
>
> ⚠️ O **admin** é a área administrativa da SeabraTech (super-admin cross-tenant), não do
> lojista. Ela exige senha **+ segundo fator (TOTP)** e a conta é criada por CLI — ver
> "Área administrativa" abaixo.

### Primeira vez (setup)

```bash
# 1. Dependências + build dos pacotes compartilhados (contracts, ui)
pnpm install
pnpm build

# 2. Banco Postgres via Docker (localhost:5433, usuário/senha/db: aurea)
docker compose up -d db

# 3. .env de dev dos fronts (o apps/api/.env.dev já vem pronto)
cp apps/painel/.env.dev.example  apps/painel/.env.dev
cp apps/agendar/.env.dev.example apps/agendar/.env.dev
cp apps/admin/.env.dev.example   apps/admin/.env.dev

# 4. Migrations + seed (catálogo + tenant demo com trial de agendamento)
pnpm --filter @aurea/api env:dev
pnpm --filter @aurea/api migrate:dev
pnpm --filter @aurea/api seed
```

### No dia a dia (subir os servidores)

Cada `dev` sobe o app **e** o seu Cloudflare Tunnel juntos (via `concurrently`) e já
ativa o `.env.dev` automaticamente:

```bash
pnpm dev                             # tudo de uma vez: os 4 apps + os 4 tunnels

# ou app por app:
pnpm --filter @aurea/api dev         # api  (3333) + tunnel
pnpm --filter @aurea/painel dev      # painel (5173) + tunnel
pnpm --filter @aurea/agendar dev     # agendar (5174) + tunnel
pnpm --filter @aurea/admin dev       # admin (5175) + tunnel
```

> `pnpm dev` roda `turbo run dev`, que hoje sobe **7 tasks**: os 4 apps mais os watchers de
> `@aurea/contracts`, `@aurea/ui` e `@aurea/config`. Confira com `turbo run dev --dry`.

**Sem tunnel** (dev local rápido, não exige Cloudflare):

```bash
pnpm --filter @aurea/api dev:server    # só a api
pnpm --filter @aurea/painel dev:app    # só o painel
pnpm --filter @aurea/agendar dev:app   # só o agendar
pnpm --filter @aurea/admin dev:app     # só o admin
```

> Migrations/seed só na primeira vez (ou quando o schema/seed mudar). O dia a dia é só
> um dos comandos acima.

### Restart e desligamento da api

O `dev:server` roda o **runner próprio** `apps/api/scripts/dev-servidor.mjs` (core/0024), não mais o
`ts-node-dev`. Mudou um arquivo de `apps/api/src` (ou o `tsconfig.json`, ou o `index.cjs` do
`@aurea/contracts`)? O runner **pede** à api que desligue e espera ela sair sozinha. Só mata à força
depois de `DESLIGAMENTO_PRAZO_MS` + 2 s. Assim um job ativo do BullMQ termina, em vez de virar stall e
voltar só depois de até 150 s.

No log, um restart sem trabalho em andamento fica assim:

```
[dev] src/server.ts mudou — reiniciando.
[desligamento] pedido do runner de dev recebido — encerrando (prazo de 8 s).
[desligamento] HTTP fechado.
[desligamento] workers fechados: notificacoes, reconciliacao, pagamentos.
[desligamento] filas fechadas (2).
[desligamento] conexões Redis fechadas (3).
[desligamento] banco desconectado.
[desligamento] concluído em 140 ms.
```

| Como roda | Ctrl+C |
|-----------|--------|
| `pnpm --filter @aurea/api dev:server` (só a api) | desligamento gracioso |
| `pnpm dev` / `pnpm --filter @aurea/api dev` (com o tunnel, `concurrently -k`) | à força, como sempre: o `concurrently` mata a árvore |

- **Prazo:** `DESLIGAMENTO_PRAZO_MS` (padrão 8 000). Estourado, a api sai assim mesmo, e o job em
  andamento volta à fila pela trava.
- **Deploy (quando existir):** o orquestrador precisa dar à api uma carência de **≥ prazo + 2 s** entre o
  `SIGTERM` e o kill. O padrão do `docker stop` (10 s) serve para os 8 s.
- **Para achar os processos:**
  - a api é o `node` com `ts-node/register/transpile-only` e o caminho de `src/server.ts` na linha de
    comando;
  - o runner é o que tem `scripts/dev-servidor.mjs`.
  - Matar só a api (ex.: para o `prisma generate` destravar a DLL) não derruba o tunnel. O runner fica
    esperando, e um `touch apps/api/src/server.ts` sobe a api de novo.

### Ambientes (.env por app)

Cada app tem `env:dev` / `env:prod`, que copiam `.env.dev` / `.env.prod` para `.env` (os
comandos de dev já rodam `env:dev` sozinhos). Os `.env` reais **não são versionados** —
parta dos arquivos `*.example`. Para dev 100% local (sem tunnel), troque o `VITE_API_URL`
dos fronts por `http://localhost:3333` no respectivo `.env.dev`.

> **Cloudflare Tunnel:** os configs reais ficam em `%USERPROFILE%\.cloudflared\`
> (`config-seabratech{api,painel,agendar,admin}.yml`), fora do repo. O formato esperado está
> versionado em cada `apps/<app>/cloudflared/config.example.yml`. Rodar o tunnel exige a
> credencial do Cloudflare — sem ela, use os comandos "sem tunnel" acima.

### Área administrativa (SeabraTech)

O `admin` (`localhost:5175`) é a superfície do **super-admin cross-tenant** — a única do Aurea
que cruza tenants de propósito. Ela lista os estabelecimentos, mostra a plataforma em números,
tem a trilha de auditoria e a alavanca de suspender/reativar.

**A conta é criada por CLI**, não por cadastro. São quatro comandos:

```bash
pnpm --filter @aurea/api admin listar                   # lista as contas
pnpm --filter @aurea/api admin criar <email> "<nome>"   # cria e imprime a senha UMA vez
pnpm --filter @aurea/api admin senha <email>            # senha nova; DERRUBA as sessoes abertas
pnpm --filter @aurea/api admin desativar <email>        # tira o acesso sem apagar a trilha
```

⚠️ A senha do `criar` e do `senha` é impressa **uma única vez** e não fica em lugar nenhum —
copie na hora.

No **primeiro acesso** a tela pede a ativação do segundo fator: escaneie o QR e guarde os **10
códigos de recuperação**, que aparecem uma única vez.

⚠️ **Três coisas que confundem, e nenhuma é bug:**

- **Recarregar a página desloga.** A sessão é um bearer em memória, de propósito — a área
  administrativa não guarda credencial no navegador.
- **`POST /admin/login` aceita 5 tentativas por IP a cada 15 minutos.** Somando com o item
  acima, é fácil estourar desenvolvendo, e a resposta é um `429`.
- **O QR muda a cada tentativa** enquanto o segundo fator não estiver ativado. Se você escaneou
  e o desafio expirou (5 minutos), apague a entrada antiga do autenticador antes de escanear a
  nova — elas ficam com o mesmo nome.

#### Destravar no dev

**Perdi o segundo fator (ou o segredo do TOTP se perdeu).** ⚠️ `admin senha` **não** zera o
TOTP — ele troca a senha e nada mais. A saída é apagar a conta e recriar:

```bash
docker exec -i aurea-db psql -U aurea -d aurea -c "DELETE FROM platform_admins WHERE email = '<email>';"
```

```bash
pnpm --filter @aurea/api admin criar <email> "<nome>"
```

A trilha **sobrevive**: `auditoria_admin.adminId` é uma coluna solta, sem FK para
`platform_admins`, e o `adminEmail` é desnormalizado de propósito. Apagar a conta não apaga o
que ela fez.

**Estourei os 5 logins por IP (`RATE_LIMITED`).** O `adminLoginRateLimiter` não configura
`store`, então usa o `MemoryStore` do `express-rate-limit` — que vive **no processo**. Como o
`dev:server` reinicia a api a cada mudança em `apps/api/src` (runner de dev, core/0024), tocar um
arquivo de lá zera o contador, sem derrubar o resto do stack:

```bash
touch apps/api/src/server.ts
```

**A conta travou por 5 códigos errados (`ADMIN_BLOQUEADO`).** Esse é **por conta** e mora no
banco — respawn não resolve:

```bash
docker exec -i aurea-db psql -U aurea -d aurea -c "UPDATE platform_admins SET \"falhasTotp\" = 0, \"bloqueadoAte\" = NULL WHERE email = '<email>';"
```

⚠️ Os três são atalhos de **desenvolvimento**. Em produção o caminho do primeiro é o mesmo, mas
os outros dois são justamente as defesas — esperar é o comportamento correto.

**Se a tela de login "não faz nada":** confira o `CORS_ORIGINS_ADMIN` do `apps/api/.env`. Ele
precisa de `http://localhost:5175` **e** `https://seabratech-admin.exemplo.dev`, e o erro no navegador
não parece de CORS. ⚠️ A origem do admin vai **só** em `CORS_ORIGINS_ADMIN` — em `CORS_ORIGINS` ela
ganharia o direito de mandar o cookie do lojista (core/0022), e `/admin` não responde CORS a ela
ali. Se estiver nas duas, a api **não sobe** e diz qual tirar. São **quatro** arquivos que carregam
essas variáveis: `.env`, `.env.dev`, `.env.example` e `.env.dev.example` (o `.env.dev` primeiro —
o env-switch copia ele por cima do `.env`).

**Se toda rota de `/admin` responde `503`:** falta `ADMIN_JWT_SECRET` ou `ADMIN_TOTP_KEY` no
`.env` da api — ou os dois segredos de JWT estão iguais, que a api recusa de propósito.

### Credenciais demo (após o seed)

- **Estabelecimento (tenant):** `demo`
- **Login (painel):** `owner@demo.local` / `demo1234`
- Assinatura de **agendamento** em trial; página pública do agendar em `/demo`.

## As 3 invariantes (não negociáveis)

Todo código de módulo respeita: **(1)** isolamento por tenant, **(2)** checagem de
entitlement, **(3)** endurecimento da superfície pública. Detalhes em
[`specs/system/invariantes.md`](../specs/system/invariantes.md).
