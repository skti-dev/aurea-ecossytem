# Crítica — [0039] Cancelar só antes do início

- Veredito: **GO com ajustes** — confiança **alta**
- Leitor adversarial independente (api + painel + agendar + contracts), 2026-10-10. Nenhuma premissa ❌; duas ⚠️
  (D6 e a do relógio falso nos testes), nenhuma invariante descoberta.

## Premissas conferidas que se sustentam

- **Só dois caminhos cancelam por ação humana.** Os únicos escritores de `status: "cancelada"` são
  `CancelarReservaPainelService.ts:97,125,217`, `CancelarReservaPorTokenService.ts:107` e o
  `EscritorPagamentoReserva.ts:445,472,516,549`; o escritor só é chamado por esses dois serviços e pelo
  `FinalizarPagamentoService.ts:200-299` (`devolver(..., { cancelarReserva: true })` — hold, sistema, com devolução;
  deve continuar fora da regra). Rotas: `routes.ts:426` e `publicRoutes.ts:265`. Não há `DELETE` de hold, o
  `POST /expediente/impacto` (`routes.ts:252`) só lê, salvar expediente/bloqueio não cancela (recusa com
  `AGENDAMENTO_AFETADO`, `CriarBloqueioService.ts:16`), a área administrativa só lê (`core/admin/routes.gate.spec.ts`),
  "Minhas reservas" não cancela (`MinhasReservasPage.tsx:24`) e o `ListarMinhasReservasService` não usa montador
  (`:145` é só comentário).
- **Itens carregados e relógio:** os dois serviços leem com `include: { itens: true }` (`:69-72`, `:55-58`); `Relogio`
  injetado em `CancelarReservaPainelService.ts:65` (o plano diz `:63`) e `CancelarReservaPorTokenService.ts:51`, com
  `agora` em `:62`.
- **Montadores são a única fonte do contrato.** Nenhuma construção inline de `ReservaPainel`/`ReservaPublica` na api.
  Callers: os seis do plano **mais** `RenderizarNotificacaoService.ts:164` e `RenderizarAvisoEstabelecimentoService.ts:169`
  (`{ pagamento: false }`, só leem `.itens`) — campo obrigatório inofensivo ali, pelo padrão `new Date()`.
- **Definição de "começou"** idêntica à 0038 (`descarteNoEnvio.ts:45`). Comparação `Date`×`Date` em instantes UTC —
  sem questão de fuso; o ISO com offset só existe na saída.
- **Gates:** `cobranca.gate.spec.ts` decide pelo grafo real de imports (`:124`, `:376`, `:415`) — helper que só importa
  `AppError` passa; `ocupacao.gate.spec.ts` (G1, `:43-45`, `PADRAO_ESCRITA`) — helper não escreve;
  `pagamentoWriters.gate.spec.ts:110` e `notificacoesPosCommit.gate.spec.ts:23-24` — inalterados; agendar
  `pagamento.gate.spec.ts:81` (mudança planejada), `:94-98` e `minhasReservas.gate.spec.ts:83-86` (bloco do hook —
  manter verdes); `reservaToken.gate.spec.ts` sem conflito.
- **Fixtures que quebram com o campo obrigatório:** só `painel/src/lib/mensagensWhatsApp.spec.ts:7-24` monta um
  `ReservaPainel` inteiro; o agendar não tem fixture de `ReservaPublica`; `publico.exposicao.spec.ts:159-185` não
  compara as chaves do topo (só `not.toHaveProperty`).
- **Telas:** `AgendaPage.tsx:98,364` deriva a reserva do sheet pelo id (relida pela query ⇒ o botão some ao invalidar);
  `mensagemErro` do painel usa a mensagem do servidor (`lib/erros.ts:2-5`).

## Achados

| # | Severidade | Achado | Evidência | Ajuste sugerido |
|---|-----------|--------|-----------|-----------------|
| CR1 | **média** | **Beco sem saída no fluxo de conflitos.** Carrinho com o 1º item em andamento e um item posterior (futuro) no caminho do novo expediente ou bloqueio: o guard o lista (só `inicio >= agora`), "Salvar expediente" fica desabilitado com pendências e a api recusa com 409. Hoje a saída é cancelar; com a 0039 sobra só reagendar, e se o picker não achar horário o texto `vazio` ainda diz "Você pode cancelar agora" — o lojista fica preso até o item começar. | `VerificarAgendamentosAfetadosService.ts:79-94,156`; `ConflitosExpedienteSheet.tsx:125` (`disabled={pendentes > 0 …}`), `:208-211`; `CriarBloqueioService.ts:16`; `DisponibilidadePage.tsx:263,530` | Na spec, registrar como **R-5 (aceito)** — raro (carrinho em andamento + mudança de expediente/bloqueio + sem horário) — e no T5 trocar o texto `vazio` quando `reserva.jaComecou` (sem "cancelar agora"). Alternativa mais cara (fora): deixar o lojista cancelar só o item futuro. |
| CR2 | ajuste | **"Relê no 409" mora em outro lugar.** No agendar a releitura está no hook `useCancelarReserva` (`onError` por código), não na página — e `hooks/useAgendamento.ts` não está nos arquivos do plano/T6. No painel, `cancelar` só invalida no `onSuccess`; no `ConflitosExpedienteSheet` a lista vem do estado da mutação de impacto, não da query `RESERVAS_KEY` — invalidar não a refaz. | `agendar/src/hooks/useAgendamento.ts:98-104`; `painel/src/hooks/useReservas.ts:46-50`; `painel/src/hooks/useConflitosExpediente.ts:20-29` | T6: incluir `hooks/useAgendamento.ts` (acrescentar `RESERVA_JA_COMECOU` ao `onError`, mantendo os regexes de `pagamento.gate.spec.ts:94-98` e `minhasReservas.gate.spec.ts:83-86`). T5: no `catch` do Conflitos, no 409 `RESERVA_JA_COMECOU`, chamar `onResolvido()` (reconsulta o impacto). |
| CR3 | ajuste | ⚠️ **"O `Relogio` falso que os specs já usam" não existe** nos specs HTTP do cancelamento: `reservasPainel`, `pagamentoPainel`, `pagamento` e `avisos` usam o `RelogioSistema` do container; só `superficie.http.spec.ts` registra um fixo (2026-09-24). Não há helper de relógio falso. As fixtures atuais são relativas a `Date.now()` ou em 2030 — continuam verdes —, mas os casos novos ("começou", "1 min antes") precisam de itens relativos a `Date.now()`, ou de um `Relogio` registrado com cuidado (a prévia do 0030 depende dele). | `container.ts:27`; `superficie.http.spec.ts:43`; `pagamentoPainel.http.spec.ts:419`; `pagamento.http.spec.ts:110`; `avisos.http.spec.ts:64`; `motor/Relogio.ts:12` | Corrigir a frase do plano (Testes) e do T4. |
| CR4 | baixa → risco aceito | ⚠️ **D6 vale só para devolução integral.** O `charge.refunded` só marca a sessão quando `cobranca.refunded === true`; devolução **parcial** pelo painel do Stripe (comum numa falta) é `ignorado` e não aparece na reserva. O 1% fica (decisão do lojista). | `ProcessarEventoPagamentoService.ts:139`, `:146-152`; `EscritorPagamentoReserva.ts:639-660` | Uma linha no R-4: "o registro automático cobre a devolução integral; parcial fica só no Stripe". |
| CR5 | baixa → risco aceito | **Motivação do lado do cliente superestimada.** Depois do início o cliente não consegue devolução pelo token: `prazoAte = primeiroInicio − prazoHoras`, com `prazoHoras ≥ 0` ⇒ a prévia é sempre `fora_do_prazo`. O dano real hoje é cancelar sem devolução + e-mails + horário liberado; o reembolso integral indevido é só do painel. | `previaCancelamento.ts:31`; `contracts/.../pagamento.ts:96` | Ajustar o texto do "Problema"; não muda nenhuma decisão. |
| CR6 | nota | Três callers não injetam `Relogio` (`ListarReservasPainelService`, `ListarImpactoExpedienteService`, `ConsultarReservaPorTokenService`) — o plano já prevê o padrão `new Date()`; sem efeito prático. | grep `@inject("Relogio")` | — |
| CR7 | nota | O `cancelamento` do contrato é `.optional()` "para api anterior"; `jaComecou` obrigatório é coerente com deploy conjunto do monorepo. O agendar não faz `parse` da resposta (`lib/api/agendamento.ts:118-126`): `undefined` cairia como "pode cancelar" e a api nova recusaria — fail-safe. | `contracts/.../agendamento/index.ts:658-662` | — |

## Dimensões

- **Produto:** resolve o relato (painel e token recusam a partir do 1º início; botão some pelo relógio do servidor).
  CR1 é o único efeito colateral de produto relevante.
- **Direção cross-app:** contracts → montadores → telas, coerente; nenhuma tela calcula hora.
- **Invariantes:** isolamento — a recusa usa a reserva já lida por `{ id, tenantId }`/`{ tenantId, token }`, sem
  consulta nova; entitlement — portão `routes.ts:98-102` intocado, carve-out do token continua sem alcançar o Stripe
  (helper só importa `AppError`); superfície pública — só um 409 novo, sem dado além dos horários que a página já mostra,
  limitadores (`publicRoutes.ts:267-269`) e zod intocados. **Garantidas.**
- **Padrões:** PT-BR, `AppError` com código, gates por regex atualizados à vista — ok.
- **Escopo / tasks↔plano:** coerentes, salvo `hooks/useAgendamento.ts` (CR2) e o texto `vazio` (CR1).
- **Riscos/rollback:** sem migration; reverter a branch. R-1 a R-4 bem colocados.

## Riscos aceitos sugeridos (regra do congelamento)

- **R-5** (de CR1): carrinho em andamento com item futuro no caminho de um expediente/bloqueio novo só se resolve
  reagendando; sem horário, espera.
- CR4 e CR5 entram como texto (R-4 e "Problema"), não como item de roadmap.
