# Plano — [0037] Avisos do núcleo com retentativa, limpeza periódica, documento de deploy e nome do estabelecimento no remetente

## Design técnico

### A. Fila de avisos de conta (D1)

Pasta nova `apps/api/src/core/avisos/`:

- `FilaAvisosConta.ts`: o tipo do job e a interface.
  ```ts
  export const FILA_AVISOS_CONTA = "core-avisos-conta"; // sem ":" (BullMQ 6)
  export type AvisoContaJob =
    | { tipo: "senha_alterada"; tenantId: string; userId: string; via: ViaTrocaSenha }
    | { tipo: "status_tenant"; tenantId: string; userId: string; novoStatus: TenantStatus; categoria?: CategoriaSuspensao };
  export interface FilaAvisosConta { enfileirar(job: AvisoContaJob): Promise<void>; }
  ```
- `tentativas.ts`: `TENTATIVAS_AVISO = 6`, `ESPERA_INICIAL_AVISO_MS = 30_000`.
- `BullMqFilaAvisosConta.ts`: `@injectable`, conexão `criarConexaoRedis("avisos-conta", { maxRetriesPerRequest: null })`
  — ⚠️ **sem `lazyConnect`** (CR1: com ele, a fila que nasce com o Redis fora fica com a inicialização rejeitada até o
  restart) —, `Queue` com `defaultJobOptions` (`attempts`, `backoff` exponencial, `removeOnComplete: { age: 3600, count:
  1000 }`, `removeOnFail: { age: 24 * 3600 }`), `vigiarFila(fila, "avisos-conta")`.
- `FilaAvisosContaMemoria.ts`: fake para os testes. Guarda os jobs; `drenar(processar)` roda cada um.
- `ProcessarAvisoContaService.ts`: recebe o job e chama `AvisarSenhaAlteradaService.enviar` ou
  `AvisarStatusTenantService.enviar` pelo `tipo`. Devolve o desfecho (`enviada | throttle | ausente | desatualizado`).
- `worker.ts`: `iniciarWorkerAvisosConta(container)`. `new Worker(FILA_AVISOS_CONTA, job => processar,
  opcoesDoWorker({ connection, concurrency: 2 }))`, `vigiarWorker(worker, "avisos-conta", descrever)` com
  `descrever = j => "tenant <id>, tipo <tipo>"`. O processador do worker: desfecho `"throttle"` com
  `job.attemptsMade > 0` ⇒ `throw new UnrecoverableError(...)` (CR2/G3 — o teto foi gasto pelas próprias tentativas).
  O `failed`: se `attemptsMade >= TENTATIVAS_AVISO` **ou** `err instanceof UnrecoverableError` (ou `err.name ===
  "UnrecoverableError"`), `console.error` + `AlertarOperacaoService.execute({ chave: "aviso-conta:<tipo>:<tenantId>",
  assunto, linhas })` com `userId` nas linhas (CR3); senão `console.warn`. A mensagem do erro já vem sem o destino (G2).
  Nem e-mail nem nome no log ou no alerta.

Serviços de aviso:

- `AvisarSenhaAlteradaService`
  - `execute({ tenantId, userId, via }): void` — `void Promise.resolve().then(() => fila.enfileirar({...}))
    .catch(log)`. Corpo inteiro protegido, como hoje (A3 da 0021).
  - `enviar({ tenantId, userId, via }): Promise<ResultadoAviso>` — `prisma.user.findFirst({ where: { id: userId,
    tenantId }, select: { nome, email } })`; sem linha ⇒ `"ausente"`; senão o envio de hoje
    (`montarEmailSenhaAlterada`, `ORCAMENTO_AVISO_SENHA`). Erro do canal **propaga** como `new
    Error(semDestino(e, email))`, sem `cause` (G2), e o worker re-tenta. Comentário: uma futura troca de e-mail de
    conta decide para onde vai o aviso (R-12).
  - Os dois chamadores passam `{ tenantId: user.tenantId, userId: user.id, via }` em vez de `{ email, nome, via }`. O
    G1 do `senhaAlterada.gate.spec.ts` só exige `this.aviso.execute(` — continua igual. O G2 também (o render segue
    importado só aqui).
- `AvisarStatusTenantService`
  - `execute({ tenantId, novoStatus, categoria }): void` — destacado: lê os donos (`findMany({ where: { tenantId,
    role: "owner" }, select: { id: true } })`) e enfileira um job por dono. Falha de leitura ou de enfileiramento ⇒
    log `[aviso-conta]`.
  - `enviar({ tenantId, userId, novoStatus, categoria }): Promise<ResultadoAviso>` — relê o tenant (`nome`,
    `status`) e o dono (`findFirst({ where: { id: userId, tenantId, role: "owner" } })`). Sem tenant ou sem dono ⇒
    `"ausente"`. `tenant.status !== novoStatus` ⇒ `"desatualizado"`. Senão monta e envia como hoje
    (`ORCAMENTO_AVISO_CONTA`), propagando o erro sem o destino (G2).

`container.ts`: `registerSingleton("FilaAvisosConta", BullMqFilaAvisosConta)`. `server.ts`:
`iniciarWorkerAvisosConta(container)` ao lado do das notificações.

### B. Limpeza periódica (D3)

Pasta nova `apps/api/src/core/limpeza/`:

- `LimparExpiradosService.ts`: `execute(agora = new Date())` faz os dois `deleteMany({ where: { expiraEm: { lt:
  agora } } })` e devolve `{ cadastrosPendentes, tokensRedefinicao }`. `linhaDeLog(resumo)`.
- `worker.ts`: `iniciarWorkerLimpeza(container): Promise<Worker | null>`, cópia estrutural da reconciliação (0013):
  `FILA_LIMPEZA = "core-limpeza"`, `AGENDAMENTO = "rodada-periodica"` (id fixo), `INTERVALO_LIMPEZA_MS = 6 h`,
  `attempts: 3` com backoff de 15 s, `aguardarRedis` com 5 s no arranque, `estaEncerrando()` no registro pendente,
  `vigiarWorker(worker, "limpeza")`, `vigiarFila(fila, "limpeza")`. Não depende do Stripe (sem o `cobrancaConfigurada`).
  O `failed` final só loga: é limpeza, não perde nada.

`server.ts`: `void iniciarWorkerLimpeza(container)`.

### C. Remetente com o nome do estabelecimento (D5)

- `shared/infra/email/CanalNotificacao.ts`: `ConteudoNotificacao.remetente?: string` — "nome do estabelecimento para o
  nome de exibição; já neutralizado por quem renderiza".
- `shared/infra/email/remetente.ts` (novo, puro): `montarRemetente(emailFrom, nome?)`.
  - Lê o `EMAIL_FROM` com o `addressparser` do nodemailer (`Nome <x>`, `"Nome" <x>`, `x`; CR11); marca = nome do
    `EMAIL_FROM` ou `"Aurea"`.
  - Sem `nome` ⇒ devolve o `emailFrom` como string (o de hoje).
  - Com `nome` (já neutralizado pelo renderizador) ⇒ `{ name: "<nome> via <marca>", address }`; por defesa, passa de
    novo pelo `limparTextoExibivel`.
- A **neutralização inteira** mora no renderizador, num lugar só e nesta ordem (G1/CR10): `nomeParaRemetente(n)` =
  `limparTextoExibivel(n)` → `Array.from(...).slice(0, 60).join("")` → `trim` → vazio ou `pareceEndereco(final)` ⇒
  `undefined`, senão o final.
- `EmailCanal`: `from: montarRemetente(env.EMAIL_FROM, conteudo.remetente)`. `LogCanal`: imprime `de="…"` quando há
  remetente.
- `modules/agendamento/services/notificacoes/RenderizarNotificacaoService.ts`: o `conteudo` ganha `remetente:
  nomeParaRemetente(tenant?.nome)` (acima). `pareceEndereco` já é exportado por `RenderizarAvisoEstabelecimentoService.ts` (mesmo módulo). O ramo do
  reembolso (`destino` do pagamento) usa o mesmo `conteudo`, então também leva.
- Não mexe: `RenderizarAvisoEstabelecimentoService` (dono), `montarEmailCodigoAcesso` (consumidor anônimo, D5), nada
  do núcleo.

### D. Documento de deploy (D4) e correções de documentação

- `specs/system/deploy.md` (novo), nas cinco seções da D4, montado a partir do inventário do kickoff (cada item com a
  spec de origem). Inclui as filas novas desta spec: `core-avisos-conta` e `core-limpeza`.
- `apps/api/.env.prod.example`: `REDIS_URL`, `ADMIN_JWT_SECRET`, `ADMIN_TOTP_KEY`, `DESLIGAMENTO_PRAZO_MS`,
  `NOTIF_AVISO_*` (comentados, com o default), `APP_PAINEL_URL` com domínio de exemplo, `charge.dispute.created` na
  lista do Billing e os eventos de disputa do Connect na lista principal.
- `.env.example` (raiz): remove `WHATSAPP_*`, `RESEND_API_KEY`, `MAIL_FROM` e aponta para os `.env.example` de cada
  app.
- `apps/api/package.json`: `"migrate:deploy": "prisma migrate deploy"`.
- `apps/api/prisma/seed.ts`: com `NODE_ENV=production`, cria só o catálogo e pula o tenant demo, com uma linha de log
  dizendo isso (CR5).
- `specs/system/context-map.md` §6 (jobs repetíveis e a fila nova) e §7 (aponta para `deploy.md`);
  `specs/system/invariantes.md` §1 (limpeza entre as varreduras de sistema).
- `specs/core/features/0035-…/spec.md` R-7: `#126` → `#146` (D6), com a data.
- `specs/system/roadmap.md`: #118, #126, #146, #38, #44 ✅ (core/0037); #24 ✅ com a nota de que o domínio por
  estabelecimento ficou 🧊; fatia 1c fechada na tabela do "Próximo passo".

## Mudanças no contrato (@aurea/contracts)

Nenhuma. `ViaTrocaSenha`, `TenantStatus` e `CategoriaSuspensao` já existem (o primeiro na api, os outros nos
contracts) e são só reusados no tipo do job, que é interno da api.

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Job com `tenantId` do servidor; worker relê por `{ id, tenantId }` (dono também por `role: "owner"`); limpeza é varredura de sistema que só apaga por prazo; remetente vem do tenant que o renderizador já relê por `tenantId` | `TrocarSenhaService.ts:73-74` (par do servidor), `RedefinirSenhaService.ts:55-64` (usuário do token), `AvisarStatusTenantService.ts:64-68` (donos por `tenantId`), `invariantes.md` §1 "Varreduras de sistema" |
| Entitlement | Nada novo: avisos de conta sem portão (gestão de conta funciona vencida, G3 do `senhaAlterada.gate`); e-mail da reserva com a carve-out | `ProcessarNotificacaoService.ts` (carve-out intocada) |
| Superfície pública endurecida | Nenhuma rota nova. A redefinição (anônima) continua destacada: `execute(): void`; o teto por destino segue no `EnviarEmailService`; o nome do remetente é neutralizado (`limparTextoExibivel`, `pareceEndereco`, 60 caracteres) | `AvisarSenhaAlteradaService.ts:43-58`, `EnviarEmailService.ts:122-140`, `texto.ts` (`limparTextoExibivel`), `RenderizarAvisoEstabelecimentoService.ts` (`pareceEndereco`) |

## Verificação de premissas

| # | Premissa | Status | Evidência |
|---|----------|--------|-----------|
| P1 | A alavanca só chama o aviso quando o status mudou de fato | ✅ | `AlterarStatusTenantService.ts:58,94` (docstring + injeção) |
| P2 | Os dois chamadores do aviso de senha têm `user.id` e `user.tenantId` em mão | ✅ | `RedefinirSenhaService.ts:55-64` (`include: { user }`); `TrocarSenhaService.ts:70-74` (`{ userId, tenantId }` da entrada) |
| P3 | `EnviarEmailService.execute` devolve `"throttle"` sem lançar e propaga erro do canal e do Redis | ✅ | `EnviarEmailService.ts:122-140` |
| P4 | `AlertarOperacaoService.execute` é `void`, com dedupe de 24 h por `chave` livre | ✅ | `AlertarOperacaoService.ts:15,59` |
| P5 | O padrão do repetível com id fixo e arranque sem Redis existe e é reaproveitável | ✅ | `core/subscriptions/services/reconciliacao/worker.ts` |
| P6 | As duas tabelas têm índice por `expiraEm` | ✅ | `schema.prisma` (`CadastroPendente` e `TokenRedefinicaoSenha`: `@@index([expiraEm])`) |
| P7 | O nodemailer aceita `from: { name, address }` e codifica o nome | ✅ | API pública do nodemailer (objeto de endereço) |
| P8 | `pareceEndereco` é exportado e está no mesmo módulo do renderizador do consumidor | ✅ | `RenderizarAvisoEstabelecimentoService.ts:56` (`export function pareceEndereco`) |
| P9 | Os gates da senha não exigem o envio dentro do `execute` | ✅ | `senhaAlterada.gate.spec.ts:80-93` (G1: `this.aviso.execute(`; G2: quem importa o render) |
| P10 | Worker novo entra na lista fechada do `workers.gate.spec.ts`, e a `Queue` pelo `vigiarFila` | ✅ | `workers.gate.spec.ts:23-30`, `apps/api/CLAUDE.md` (Desligamento) |
| P11 | Nenhum código desta spec chama `tentarSegurar` (o `travas.gate` não muda) | ✅ | design (sem marca de "já enviado" — R-1) |
| P12 | Os testes que resolvem os dois serviços de aviso conseguem trocar a fila por um fake | ✅ | padrão `container.registerInstance("FilaNotificacoes", new FilaNotificacoesMemoria())` em `trocaSenha.http.spec.ts:69` |
| P14 | `UnrecoverableError` do BullMQ falha o job sem novas tentativas e emite `failed` | ✅ | API pública do BullMQ (exportada por `bullmq`) |
| P15 | O `cadastroPendente.gate` e o `desligamento.gate` são listas fechadas que o código novo precisa entrar | ✅ | `cadastroPendente.gate.spec.ts:28-38`, `desligamento.gate.spec.ts:23-30` (CR4) |
| P13 | O e-mail do código de acesso não recebe o nome do estabelecimento de propósito | ✅ | `montarEmailCodigoAcesso.ts:13-24` |

## Arquivos por app (criar/alterar)
### api
- Criar: `src/core/avisos/{FilaAvisosConta,BullMqFilaAvisosConta,FilaAvisosContaMemoria,ProcessarAvisoContaService,tentativas,worker}.ts` + specs
- Criar: `src/core/limpeza/{LimparExpiradosService,worker}.ts` + spec
- Criar: `src/shared/infra/email/remetente.ts` + spec
- Alterar: `src/core/auth/services/{AvisarSenhaAlteradaService,RedefinirSenhaService,TrocarSenhaService}.ts`
- Alterar: `src/core/tenants/services/AvisarStatusTenantService.ts` (+ spec)
- Alterar: `src/shared/infra/email/{CanalNotificacao,EmailCanal,LogCanal}.ts`
- Alterar: `src/modules/agendamento/services/notificacoes/RenderizarNotificacaoService.ts`
- Alterar: `src/container.ts`, `src/server.ts`, `src/shared/infra/redis/workers.gate.spec.ts`,
  `src/shared/infra/desligamento/desligamento.gate.spec.ts`, `src/core/onboarding/cadastroPendente.gate.spec.ts` (CR4)
- Alterar: testes que resolvem os avisos — `senha.http.spec.ts`, `trocaSenha.http.spec.ts` e
  `AvisarStatusTenantService.spec.ts` (o `admin.http` mocka o serviço inteiro) — registram `FilaAvisosContaMemoria`
  (CR15)
- Alterar: `package.json` (`migrate:deploy`), `.env.prod.example`, `prisma/seed.ts` (CR5)
### raiz / specs
- `.env.example`, `specs/system/{deploy (novo),context-map,invariantes,roadmap}.md`, `specs/core/features/0035-…/spec.md`
### painel / agendar / admin / contracts
- Nada.

## Ordem de execução
api: remetente (C) → fila de avisos (A) → limpeza (B) → gates e testes → documentação (D).

## Riscos / rollback
- Rollback é reverter o commit: nenhuma migration, nenhum contrato. Jobs que ficarem na fila `core-avisos-conta`
  depois do rollback (`waiting`/`delayed`) não têm consumidor e **não** somem pela retenção, que só vale para concluídos
  e falhos (CR13): o `deploy.md` manda `obliterate` na fila. O repetível `core-limpeza` fica registrado no Redis sem
  worker; removível com `fila.removeJobScheduler("rodada-periodica")` (anotado no `deploy.md`).
- Deploy: nenhuma ordem especial; Redis é o mesmo das outras filas.
- Riscos aceitos: R-1 a R-14 da spec.
