# Tarefas — [0032] Avisos por e-mail para o estabelecimento: nova reserva e cancelamento pelo cliente

> Rev. 3. Branch `feat/0032-avisos-email-estabelecimento` a partir de `staging` (não há `sprint-NN`).

## contracts (@aurea/contracts)
- [x] **T1.** `avisoNovaReserva` e `avisoCancelamentoCliente` (`z.boolean().default(true)`) em
  `AgendamentoConfigInput`, com docstring (D1, D5). — `parse({})` devolve os dois `true`; `"sim"` ⇒ erro.
- [x] **T2.** `TipoAvisoEstabelecimento` (`aviso_nova_reserva`, `aviso_cancelamento_cliente`). —
  `TipoEventoNotificacao` inalterado.
- [x] **T3.** `limparTextoExibivel` em `texto.ts` (remove `PROIBIDOS`). — U+202E, U+200B e `\n` somem; texto
  normal intacto.
- [x] **T4.** Testes de T1–T3 (config em `apps/api/.../contracts.spec.ts`/`config.spec.ts`, texto no spec do
  contracts); `pnpm --filter @aurea/contracts build`.

## api
- [x] **T5.** Migration (`Boolean NOT NULL DEFAULT true` × 2) + `configSelect`. — linhas existentes leem `true`;
  `GET /config` devolve os dois. — invariante: isolamento (PK `tenantId`).
- [x] **T6.** `env.ts` + `.env.example`: `NOTIF_AVISO_TENANT_LIMITE` (40), `NOTIF_AVISO_GLOBAL_LIMITE` (3000), com o
  porquê de D6. — sobe sem as variáveis.
- [x] **T7.** Fila: `NotificacaoJob.tipo` aceita `TipoAvisoEstabelecimento`; `jobIdAvisoNovaReserva` (sem `:`);
  `ATRASO_AVISO_NOVA_RESERVA_MS = 120_000`; `removerSePendente(jobId)` ⇒ `true` só com estado
  `delayed`/`waiting`/`prioritized` **e** `remove` = 1 (concluído, ativo ou ausente ⇒ `false`); fake com estados.
  — teste: job concluído ⇒ `false` e nada removido.
- [x] **T8.** `AgendarNotificacaoService`: `aoConfirmar` agenda o aviso (atraso, jobId) em bloco independente dos
  lembretes; `aoCancelarPeloCliente` = `aoCancelar` + (`removerSePendente` ? nada : enfileira
  `aviso_cancelamento_cliente`), também independente. — testes: lembrete lança ⇒ aviso agendado; aviso lança ⇒
  confirmação e lembretes ok; cancelar com aviso pendente ⇒ nenhum aviso; aviso já **concluído** ou ausente ⇒ aviso de cancelamento.
  — invariante: isolamento (job só com chaves), superfície (C3b).
- [x] **T9.** `CancelarReservaPorTokenService` chama `aoCancelarPeloCliente` só quando `cancelou`; painel intocado.
  — invariante: superfície (rota inalterada, fail-open; `cobranca.gate.spec.ts` verde).
- [x] **T10.** Teste de **caracterização** do e-mail do cliente: HTML e texto **exatos** de confirmação, lembrete,
  cancelamento, reagendamento e reembolso, com cor padrão, branca e quase branca. — verde no código atual.
- [x] **T11.** Extrair `layoutEmail.ts` (`corSegura`, `estiloDoBotao`, `escapar`, faixa, botão + link em texto);
  `RenderizarNotificacaoService` importa dele; comentário no `switch` de `abertura()` (sem `default`, de
  propósito — rollback). — T10 e os testes da 0015/0031 verdes **sem editar**.
- [x] **T12.** `RenderizarAvisoEstabelecimentoService`: ordem config ⇒ reserva ⇒ `reserva_cancelada` (só nova
  reserva) ⇒ dono (mais antigo, `{ tenantId, role: "owner" }`) ⇒ conteúdo de D8: itens sem observação, fuso,
  assunto sem dado do cliente, `blocoCliente` (D12), `paragrafoPagamentoAviso` (D10), links de D11, rodapé, cor e
  botão do layout. — invariante: isolamento.
- [x] **T13.** Funções puras `pareceEndereco`, `blocoCliente`, `paragrafoPagamentoAviso`. — testes:
  - `pareceEndereco`: `golpe.com`, `aurea-conta.com.br`, `t.ly/abc`, `x.io`, `golpe．com`, `golpe。com`,
    `golpe․com`, `golpe.рф clique`, `www.x`, `http://x`, `a@b` ⇒ true; `J. Silva`, `Sr. Ana`, `Dr. João`,
    `A. B. Souza`, `José da S. Lima`, `Pe. Antônio`, `Ana Maria`, `D'Ávila` ⇒ false;
  - `blocoCliente`: bidi/invisível/quebra removidos; endereço ⇒ texto fixo; sem e-mail;
  - pagamento: motivo do cliente com e sem taxa retida (sem "R$ 0,00"); `paga` + contestação (`consulta`,
    `aberta`, `perdida`) ⇒ "há uma contestação"; `paga` sem contestação ⇒ fora do prazo; `reembolsada` sem
    motivo do cliente (devolução do lojista) ⇒ sem parágrafo; sem pagamento ⇒ sem parágrafo.
- [x] **T14.** `ProcessarNotificacaoService` + `worker.ts`: `execute(job, meta?: { id, criadoEm })`; ramo do aviso
  (`!situacao?.liberado` ⇒ `sem_entitlement`; render do aviso; `aviso_desligado`/`reserva_cancelada`); marca
  `notif:enviado:<id>:<criadoEm>` (24 h) depois do render e antes dos tetos, com `try/catch` que libera e relança
  em **qualquer** erro posterior; tetos do aviso na ordem: tenant (40; estourou ⇒ e-mail de pausa uma vez por janela + log) ⇒ só então, e só além do
  10º aviso do tenant, o global (log de alerta ao estourar);
  ramo do cliente inalterado; resultados novos; docstring (carve-out × aviso). — invariantes: entitlement,
  superfície.
- [x] **T15.** Testes do processador:
  - sem assinatura (`null`) e vencida **na** carve-out ⇒ aviso `sem_entitlement`; o job de cliente na carve-out ⇒
    `enviada`; tenant suspenso ⇒ nada;
  - `aviso_desligado` e `reserva_cancelada` sem marca e sem contador;
  - aviso não incrementa `notif:destino:*`/`notif:tenant:*`; cliente não incrementa `notif:aviso:*`; teto do
    cliente estourado não corta o aviso e vice-versa;
  - 41º aviso ⇒ um e-mail de pausa (só uma vez na janela) e `throttle`; teto global ⇒ `throttle`;
  - aviso barrado pelo teto do tenant **não** incrementa o global; os 10 primeiros avisos do tenant não contam no
    global (global estourado ainda deixa passar o aviso de um tenant de movimento normal);
  - reprocessamento (mesmo `id`+`criadoEm`) ⇒ `ja_enviada`, canal e contadores uma vez;
  - erro do canal **e** erro do contador ⇒ marca liberada, retentativa envia;
  - mesmo `id` com `criadoEm` diferente ⇒ envia; sem `meta` ⇒ envia sem marcar.
- [x] **T16.** Testes do renderizador do aviso (`avisosEstabelecimento.spec.ts`):
  - ISOLAMENTO: `where` de reserva, dono, pagamento, sessão e contestação com o `tenantId` do job; dono mais antigo
    de **outro** tenant não é escolhido; reserva de outro tenant ⇒ `null`; sem dono ⇒ `destino: null`;
  - conteúdo das duas variantes (itens, fuso, escolhas sem observação, links com `dia` no fuso; `reserva=` só na
    nova reserva; botões "Ver no painel"/"Ver a agenda do dia");
  - ANTI-INJEÇÃO/EXPOSIÇÃO: nome com tag/aspas/URL ⇒ escapado ou fixo; nada do cliente no assunto; sem e-mail do
    cliente, token, URL do `agendar`, `tenantId`, `acct_`/`cs_`/`pi_`;
  - identidade 0015 e botão 0031.
- [x] **T17.** Teste HTTP (supertest) com a fila em memória: confirmar ⇒ `confirmacao` + aviso **agendado** com 2 min;
  `POST …/token/:token/cancelar` logo depois ⇒ `cancelamento`, aviso removido, **nenhum** aviso de cancelamento;
  cancelar com o aviso já concluído ⇒ `aviso_cancelamento_cliente`; `POST /reservas/:id/cancelar` no painel ⇒
  só `cancelamento`. — invariante: superfície.

## painel
- [x] **T18.** `lib/linkAgenda.ts` + spec: `lerLinkAgenda`, `janelaParaDia` (folga de 1 dia), `resolverPendente`
  (descarta na primeira resposta da janela-alvo). — inválidos ignorados; borda de fuso coberta.
- [x] **T19.** `AgendaPage`: parâmetros nos inicializadores lazy do `useState`; limpeza da URL em efeito separado
  com `replace`; abre o detalhe via `resolverPendente`, posicionando o dia pelo 1º item. — sem parâmetros ⇒ como
  hoje; reserva ausente ⇒ só o dia; uma busca só na entrada.
- [x] **T20.** `ConfigPage`: seção "Avisos para você por e-mail" **dentro** do formulário geral (dois checkboxes,
  dica leiga "Enviamos para o e-mail do dono da conta (<seu e-mail>)"), normalização `?? true` num ponto que
  alimenta `reset` e a base do `diffConfig`, rótulos do diff fixos. `configPage.campos.spec.ts`: os campos de aviso
  seguem em `camposGerais`. — padrão ligado; modal "Sim → Não"; selo de alterações e toast como hoje.

## docs
- [x] **T21.** Roadmap: #151, #152, #157 ▶ (spec 0032); seção nova a partir do #159 (conferindo branches abertas):
  voltar ao destino depois do login; o ciclo hold→confirmar→cancelar queimando `notif:tenant:*` do cliente.
  Glossário: "Aviso ao estabelecimento". `invariantes.md` §2: o aviso ao dono não usa a carve-out.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts, api e painel
- [x] `pnpm --filter @aurea/api test` e `pnpm --filter @aurea/painel test` verdes
- [x] Fluxo manual (Augusto, no browser): reservar ⇒ e-mail ao dono ~2 min depois (transporte `log`/`ethereal`);
  cancelar pelo token depois disso ⇒ e-mail com o parágrafo do pagamento; reservar e cancelar em seguida ⇒ nada
  ao dono; desligar cada interruptor ⇒ some o respectivo; "Ver no painel" abre a reserva
