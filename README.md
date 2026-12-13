# Aurea

SaaS multi-tenant em monólito modular: estabelecimentos assinam módulos e o primeiro deles é um sistema de agendamento completo, com página pública de reservas, painel do lojista e área administrativa.

![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178c6?logo=typescript&logoColor=white)
![Node.js 20](https://img.shields.io/badge/Node.js-20-339933?logo=nodedotjs&logoColor=white)
![React 18](https://img.shields.io/badge/React-18-61dafb?logo=react&logoColor=black)
![Prisma 5](https://img.shields.io/badge/Prisma-5-2d3748?logo=prisma)
![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16-4169e1?logo=postgresql&logoColor=white)
[![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue)](LICENSE)

![Agenda do painel com os atendimentos do dia por profissional](docs/images/agenda.png)

[Ver outros projetos no hub](https://skti-dev.github.io/portfolio-vue-3/)

## Sobre

É o maior projeto do hub: quatro apps (api, painel do lojista, página pública de agendamento e área administrativa), cerca de 580 arquivos de código, mais de 300 arquivos de teste, 43 migrações de banco e 102 specs de funcionalidade em `specs/`. Projeto grande para estudar arquitetura de SaaS: isolamento por tenant, assinatura por módulo (entitlement), cobrança e endurecimento de superfície pública. Roda localmente com Docker (Postgres e Redis) e um seed de demonstração; cobrança e recebimentos precisam de chaves de teste do Stripe. Não há demo online.

| Facilidade de uso | Status |
|---|---|
| Código pra estudo | Em andamento |

## Funcionalidades

- **Núcleo:** cadastro de estabelecimento com confirmação por e-mail, login, recuperação e troca de senha, sessão sincronizada entre abas.
- **Assinaturas:** planos (básico, standard, premium) com cobrança no Stripe, trial, suspensão e reativação; recursos liberados por plano.
- **Recebimentos:** conta Stripe Connect do estabelecimento para cobrar o cliente final na reserva, com reembolso e reconciliação.
- **Agendamento (painel):** agenda de todos os profissionais, serviços e tipos complementares, expediente e folgas, promoções, personalização visual (cor e imagem), lembretes por e-mail.
- **Área de clientes:** lista, busca, anotações, faltas, junção de cadastros duplicados, exportação e eliminação de dados.
- **Agendamento (público):** página por slug do estabelecimento, carrinho com vários serviços, reserva temporária do horário, pagamento opcional, acesso às próprias reservas por código.
- **Área administrativa:** visão entre tenants com resumo da plataforma, trilha de auditoria, suspensão e gestão de admins; login com senha e segundo fator (TOTP).
- **Robustez:** limitadores de requisição por rede, filas BullMQ para e-mails com retentativa, encerramento gracioso dos workers, fusos horários.

## Imagens

Capturas do ambiente local, com o estabelecimento de demonstração e clientes fictícios.

### Painel do lojista

| Agenda | Atendimento |
|---|---|
| ![Agenda do dia com atendimentos por profissional](docs/images/agenda.png) | ![Detalhe de um atendimento com WhatsApp, reagendar e cancelar](docs/images/agenda-atendimento.png) |

| Clientes | Ficha do cliente |
|---|---|
| ![Lista de clientes com próximas reservas, realizadas, canceladas e faltas](docs/images/clientes.png) | ![Ficha do cliente com contadores, anotações e histórico de reservas](docs/images/cliente.png) |

| Personalização | Promoções |
|---|---|
| ![Personalização da página com logo, cor, fundo e forma, com prévia](docs/images/personalizacao.png) | ![Criação de promoção por serviço, período, dias da semana e horário](docs/images/promocoes.png) |

### Página pública de agendamento

| Serviço | Profissional | Horário | Carrinho |
|---|---|---|---|
| ![Escolha do serviço com preços promocionais](docs/images/agendar-1-servico.png) | ![Escolha do profissional](docs/images/agendar-2-profissional.png) | ![Escolha do dia e do horário](docs/images/agendar-3-horario.png) | ![Carrinho com o serviço escolhido e opção de adicionar outro](docs/images/agendar-4-carrinho.png) |

### Área administrativa

| Resumo da plataforma | Estabelecimentos |
|---|---|
| ![Resumo com estabelecimentos ativos, suspensos, agendamentos e assinaturas](docs/images/admin-resumo.png) | ![Lista de estabelecimentos com status, assinatura e plano](docs/images/admin-estabelecimentos.png) |

## Como usar

### Rodar localmente

Requisitos: [Node.js](https://nodejs.org/) 20+, [pnpm](https://pnpm.io/) 9 e Docker (para Postgres e Redis).

```bash
git clone https://github.com/skti-dev/aurea-ecossytem.git
cd aurea-ecossytem
pnpm install
pnpm build
docker compose up -d
```

Crie os `.env` a partir dos exemplos (veja [Configuração](#configuração)) e prepare o banco:

```bash
pnpm --filter @aurea/api migrate:dev
pnpm --filter @aurea/api seed
```

Suba cada app sem túnel:

```bash
pnpm --filter @aurea/api dev:server    # api em http://localhost:3333
pnpm --filter @aurea/painel dev:app    # painel em http://localhost:5173
pnpm --filter @aurea/agendar dev:app   # página pública em http://localhost:5174/demo
pnpm --filter @aurea/admin dev:app     # área administrativa em http://localhost:5175
```

O seed cria o estabelecimento `demo` com trial de agendamento e o login `owner@demo.local` / `demo1234` no painel. A conta da área administrativa é criada por linha de comando (`pnpm --filter @aurea/api admin criar <email> "<nome>"`).

| Comando | O que faz |
|---|---|
| `pnpm dev` | Sobe todos os apps com o Turborepo (inclui túneis do Cloudflare; ver nota abaixo) |
| `pnpm build` | Build de todos os pacotes e apps |
| `pnpm test` | Testes (Vitest) de todos os pacotes |
| `pnpm typecheck` | Checagem de tipos |
| `pnpm --filter @aurea/api seed` | Popula o catálogo e o estabelecimento demo |
| `pnpm --filter @aurea/api admin <listar\|criar\|senha\|desativar>` | Gerencia contas da área administrativa |

O guia completo de desenvolvimento (túneis, reinício da api, destravar a área administrativa) está em [`docs/desenvolvimento.md`](docs/desenvolvimento.md).

## Configuração

Cada app tem o seu `.env.example` (dev local), `.env.dev.example` e `.env.prod.example`. Para rodar localmente:

```bash
cp apps/api/.env.example apps/api/.env.dev
cp apps/painel/.env.example apps/painel/.env.dev
cp apps/agendar/.env.example apps/agendar/.env.dev
cp apps/admin/.env.example apps/admin/.env.dev
```

Os comandos `dev` copiam o `.env.dev` para `.env`. Nos fronts, aponte `VITE_API_URL` para `http://localhost:3333`.

| Variável | Obrigatória | Para que serve |
|---|---|---|
| `DATABASE_URL` | Sim | Conexão com o Postgres |
| `JWT_SECRET` | Sim | Assinatura da sessão do painel |
| `REDIS_URL` | Sim | Filas e travas (BullMQ) |
| `CORS_ORIGINS` / `CORS_ORIGINS_ADMIN` | Sim | Origens dos fronts (painel e agendar) e da área administrativa |
| `EMAIL_TRANSPORTE`, `EMAIL_FROM` | Sim | Envio de e-mails (em dev pode ser o transporte de log) |
| `STRIPE_*` | Para cobrança | Chaves, webhooks e preços dos planos no Stripe |
| `ADMIN_JWT_SECRET`, `ADMIN_TOTP_KEY` | Para a área administrativa | Sessão e segundo fator dos admins |
| `VITE_API_URL` | Sim (fronts) | Endereço da api |

A lista completa e comentada está em `apps/api/.env.example`.

## Stack

- Monorepo com pnpm workspaces e Turborepo
- **api:** Node.js, Express, Prisma (PostgreSQL), tsyringe, Zod, BullMQ e ioredis, Stripe, Nodemailer, otplib
- **painel, agendar e admin:** React 18, Vite, React Router, TanStack Query, Tailwind CSS
- **pacotes compartilhados:** contratos em Zod entre back e front, design system próprio
- Vitest

## Estrutura

```
apps/
├── api/        # backend (monólito modular): núcleo + módulo de agendamento
├── painel/     # web do assinante logado
├── agendar/    # página pública de agendamento
└── admin/      # área administrativa entre tenants
packages/
├── contracts/  # tipos e schemas Zod compartilhados
├── ui/         # design system
└── config/     # tsconfig, eslint e tailwind compartilhados
specs/          # Spec-Driven Development: visão, invariantes e uma pasta por feature
docs/           # guia de desenvolvimento
```

## Créditos e avisos

- Pagamentos via [Stripe](https://stripe.com/) (modo de teste em desenvolvimento).
- Projeto de estudo; não há instância em produção.

## Licença

Código sob a licença MIT. Veja [`LICENSE`](LICENSE).

---

Feito por [Augusto Seabra](https://github.com/skti-dev) · parte do [hub de projetos](https://skti-dev.github.io/portfolio-vue-3/)
