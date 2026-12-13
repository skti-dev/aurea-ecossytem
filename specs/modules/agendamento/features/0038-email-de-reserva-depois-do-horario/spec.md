# [0038] E-mail de reserva depois do horário: o worker descarta o que chegou tarde ou perdeu o sentido

- Status: concluída (mergeada em `staging` em 2026-10-10; testada no browser em 2026-10-10)
- Tipo: correção
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui
- Roadmap: item **#214** (seção BC, bug do teste funcional do Augusto em 2026-10-10); absorve o **#129** (seção AD,
  R2 da 0027). Branch `fix/0038-email-de-reserva-depois-do-horario`, a partir de `staging`.

> **Rodada 2** — incorpora `critique.md` (GO com ajustes, CR1–CR7) e `invariantes-guard.md` (GO nas três, G1–G5).
> Principal mudança: confirmação, remarcação e cancelamento passam a ser descartados só quando o atendimento
> **terminou** (fim do último item), não quando ele começou — senão quem reserva em cima da hora e confirma/paga com o
> horário já iniciado ficaria sem a confirmação e sem o link (CR3).

## Problema / motivação

O cliente recebe e-mail sobre a reserva **depois que o horário já passou** — visto no teste funcional.

O worker (`ProcessarNotificacaoService.execute`, `ProcessarNotificacaoService.ts:99-169`) confere tenant, assinatura
(carve-out), existência da reserva, destino e tetos, e envia. **Não confere a data do atendimento nem o status da
reserva.** A data só é olhada uma vez, quando o lembrete é agendado (`AgendarNotificacaoService.reprogramarLembretes`,
`:114-141`: `delay = (primeiro.inicio − minutos) − agora`, e pula o que já passou).

O lembrete é um job BullMQ com `delay`. Se o worker não está consumindo quando o prazo vence — processo parado (o
`pnpm dev` desligado à noite), deploy, Redis fora —, o job fica `delayed` vencido, e o BullMQ promove **todos** os
vencidos quando o worker volta: saem na hora, inclusive os de atendimentos que já aconteceram. O mesmo vale para
confirmação, remarcação e cancelamento enfileirados nesse intervalo, e para as retentativas com backoff de um envio
que falhou.

O #129 é o irmão do mesmo ponto: cancelar a reserva no meio de um reagendamento deixa o `aoReagendar` enfileirar
"remarcado" e reprogramar os lembretes **depois** de o `aoCancelar` tê-los removido (e o `aoCancelar` é fail-open:
com o Redis fora na hora, os lembretes nunca são removidos). O worker manda lembrete de reserva cancelada.

## Decisões (propostas no chat em 2026-10-10, aceitas pelo Augusto ao pedir o kickoff)

### D1 — A conferência é feita no envio, pelo worker, com a reserva relida

A regra mora no **worker**, no momento do envio, sobre o estado relido do banco — é o único ponto que vê o atraso,
seja qual for a causa (worker parado, Redis fora, backoff, fila cheia). Agendar com mais cuidado não resolve: o atraso
acontece depois do agendamento.

### D2 — O que é descartado, por tipo (e-mails ao CLIENTE)

"Começou" = `agora >= primeiroInicio` (menor `inicio` dos itens). "Terminou" = `agora >= ultimoFim` (maior `fim` dos
itens).

| Tipo | Descarta se a reserva não está `confirmada` | Descarta por tempo |
|------|---------------------------------------------|--------------------|
| `lembrete` | sim | o atendimento **começou** (o lembrete é ancorado no primeiro item) |
| `confirmacao` | sim | o atendimento **terminou** |
| `reagendamento` | sim (o #129) | o atendimento **terminou** |
| `cancelamento` | não (o status é `cancelada` por definição) | o atendimento **terminou** |
| `reembolso` | não | **nunca** — é dinheiro devolvido, o cliente precisa saber |

- Confirmação de reserva já cancelada: hoje o cliente receberia "confirmado" e depois "cancelado"; descartar deixa só o
  "cancelado", que é o estado verdadeiro.
- Confirmação de última hora (CR3): a antecedência mínima padrão é 0 h e o hold dura 5 min; quem confirma ou paga com
  o horário já iniciado ainda recebe a confirmação e o link, porque o atendimento não terminou.
- Carrinho com itens em dias diferentes: a confirmação/remarcação/cancelamento ainda sai enquanto algum item não
  terminou (o e-mail lista todos).
- Reserva sem itens (não acontece pelo fluxo): sem descarte por tempo — o comportamento de hoje.

### D3 — Avisos ao DONO não mudam

`aviso_nova_reserva` e `aviso_cancelamento_cliente` seguem como estão: servem de registro para o estabelecimento, e o
`RenderizarAvisoEstabelecimentoService` já descarta o aviso de nova reserva cancelada (`reserva_cancelada`).

### D4 — O descarte é silencioso para o cliente e não gasta nada

Vem antes da marca "já enviado" (#157) e dos tetos: job descartado não marca, não conta em `notif:destino`/
`notif:tenant` e não chama o canal — como `reserva_ausente` e `sem_destino` hoje. Dois desfechos novos:
`atendimento_passou` e `reserva_nao_confirmada`.

## Resultado esperado (critérios de aceite)

1. Lembrete processado com o primeiro item já começado ⇒ `atendimento_passou`; nenhum e-mail, nenhum contador, nenhuma
   marca.
2. Lembrete, confirmação ou remarcação de reserva `cancelada` (ou `hold`) ⇒ `reserva_nao_confirmada`.
3. Confirmação, remarcação ou cancelamento com o fim do último item já passado ⇒ `atendimento_passou`.
4. Confirmação/remarcação/cancelamento com o atendimento em andamento (começou, não terminou) ⇒ envia.
5. Reembolso com o atendimento passado ⇒ envia.
6. Avisos ao dono: comportamento idêntico ao de hoje (testes da 0032 intactos).
7. Lembrete no futuro, reserva confirmada ⇒ envia como hoje (carve-out, tetos e marca intactos).

## Escopo

- Dentro: a regra no worker (D1–D4), o renderizador devolvendo o status e os instantes da reserva que já lê, testes.
- Fora: mudar o agendamento dos lembretes, a retenção ou o backoff da fila; avisar o dono sobre o descarte; métricas de
  descarte; o caminho do reembolso (que não muda).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** nenhuma leitura nova. O status e os instantes vêm da reserva que o
  `RenderizarNotificacaoService` **já** lê por `{ id, tenantId }` (`:131-134`) com os itens.
- **Entitlement:** inalterado. A carve-out de 90 dias do e-mail ao cliente e o portão estrito do aviso ao dono seguem
  como estão; a mudança só **reduz** o que sai.
- **Superfície:** nenhuma rota nova nem alterada. Só um worker interno; envia menos e-mails, nunca mais.

## Impacto por app

- api: `ProcessarNotificacaoService` (ramo do cliente), `RenderizarNotificacaoService` (devolve os dados), função pura
  nova da regra, testes.
- painel / agendar / contracts: nada.

## Contratos de API envolvidos

Nenhum.

## Notificações (WhatsApp / e-mail)

E-mail ao cliente: menos envios (os obsoletos). Aviso ao dono: igual.

## Riscos / questões em aberto

- **R1 — relógio da api.** "Agora" é o `Relogio` injetado (o mesmo do `AgendarNotificacaoService`), relógio do processo. Um relógio adiantado
  descartaria um lembrete válido perto do horário; atrasado, deixaria passar um obsoleto por alguns segundos. Mesma
  classe do #169 (congelado).
- **R2 — o lembrete muito atrasado mas ainda antes do horário sai** ("lembrete de 24 h" chegando 1 h antes). É útil e
  verdadeiro; não descartamos.
- **R3 — ordem confirmação/cancelamento.** Com o worker parado, os dois jobs ficam na fila; ao voltar, a confirmação vê
  `cancelada` e é descartada — o desejado (D2).
- **R4 — premissa de ordem (G2).** Todo `aoConfirmar`/`aoReagendar` enfileira **depois** do commit
  (`confirmarReservaDoHold.ts:73`, `FinalizarPagamentoService.ts:362`). Um enfileiramento futuro dentro da transação
  faria a confirmação ler `hold` e ser descartada em silêncio — comentado em `descarteNoEnvio.ts`.
