# [0054] Lembretes no Premium e ajustes do teste

- Status: em implementação (aprovada pelo Augusto em 2026-11-18)
- Tipo: melhoria
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

## Problema / motivação

Rodada de ajustes das telas do estabelecimento em teste (pedido do Augusto, 2026-11-18, itens 1, 3 e 4; os itens 2, 5
e 6 estão na `core/0053`, de que esta depende):

1. A Agenda vazia diz "Cadastre um profissional para ver a agenda." e não leva a lugar nenhum: o lojista tem de achar
   Profissionais no menu.
2. No menu de cima, **Pagamentos** é a segunda aba (0030; mantida na 0053), à frente de Serviços e Clientes. Não é
   essencial para o dia a dia: só serve a quem liga a cobrança online.
3. Os **lembretes antes do atendimento** (0006, até 3 desde a 0014) passam a ser recurso do plano **Premium**.

## Decisões (do Augusto, 2026-11-18)

- **D1 — Lembretes guardam e pausam** (a D2 da core/0039). Sem o Premium, a configuração fica salva e os lembretes
  **não saem**; voltando ao Premium, voltam a sair, sem o lojista refazer nada.
- **D2 — Pagamentos vai para o fim das abas do módulo**: depois de Configurações, logo antes de Recebimentos e
  Assinatura (vizinha natural de Recebimentos). No celular nada muda (Pagamentos segue como link no topo da Agenda).

## Decisões técnicas (propostas no plano, a confirmar no gate)

- **D3 — O plano é conferido na hora do envio, não do agendamento do job.** Os jobs de lembrete continuam sendo
  programados para toda reserva, como hoje. O worker descarta o lembrete sem o Premium. Assim, quem assina o Premium
  **depois** de receber reservas passa a ter os lembretes delas também (os jobs já existem). Conferir também na
  programação quebraria isso (nada reprograma ao trocar de plano).
- **D4 — Na carve-out (assinatura vencida, até 90 dias), lembrete não sai.** A core/0039 já diz que a carve-out nunca
  concede recurso de plano. Confirmação, remarcação e cancelamento ao cliente seguem saindo na carve-out, como hoje: só
  o lembrete passa a depender do plano.
- **D5 — Mudar os lembretes sem o Premium é recusado; manter, não.** O `PUT /config` é uma rota só para todas as
  configurações, então não leva o `portaoRecurso` (barraria as gratuitas). O serviço compara a lista que chega com a
  gravada (ou o padrão `[1440]` sem linha) e responde `402 PLANO_INSUFICIENTE` só se ela mudou. Salvar outras
  configurações com a lista intacta passa. Isso inclui **desligar** (`[]`): quem caiu de plano não desliga nem liga —
  é o "travado, sem ligar nem apagar" da core/0039 D2, e os lembretes já estão pausados de qualquer jeito.

## Resultado esperado (critérios de aceite)

1. **Link na Agenda vazia.** Sem profissional cadastrado, a Agenda mostra o texto de hoje e um link "Cadastrar
   profissional" para `/agendamento/profissionais`, para qualquer papel (criar profissional não exige dono).
2. **Ordem do menu de cima (dono, acesso liberado):** Agenda · Serviços · Clientes · Disponibilidade · Promoções ·
   Profissionais · Personalização · Configurações · **Pagamentos** · Recebimentos · Assinatura. Não-dono e acesso
   bloqueado: como hoje. Celular: como hoje.
3. **Recurso `lembretes` no catálogo** (`RECURSOS_DE_PLANO`): módulo agendamento, mínimo Premium, nome "Lembretes antes
   do atendimento", descrição leiga ("Um e-mail para o cliente antes do horário, para ele não esquecer.").
4. **Envio:** um job de lembrete de um estabelecimento sem o recurso liberado (Básico, Standard, teste, vencido na
   carve-out, sem assinatura) é descartado com o resultado `fora_do_plano`, **sem** marca de enviado e sem gastar o
   teto. Com o Premium liberado, sai como hoje. Confirmação, remarcação, cancelamento e avisos ao estabelecimento não
   mudam.
5. **Volta ao assinar:** reserva feita no Básico, com o Premium assinado antes do horário do lembrete ⇒ o lembrete sai.
6. **Config:** sem o Premium, `PUT /config` com `lembretesMinutosAntes` diferente do gravado ⇒ `402
   PLANO_INSUFICIENTE`, nada gravado. Com a lista igual (em qualquer ordem) ⇒ salva as outras configurações. Com o
   Premium ⇒ como hoje. `GET /config` não muda (devolve a lista guardada).
7. **Painel, sem o Premium:** em Configurações, o campo "Lembretes antes do atendimento" mostra os lembretes guardados
   **só para leitura**, no mesmo formato do campo editável (ex.: "24 h antes"), com o selo Premium, a frase "Pausados: só saem no plano Premium." e o
   convite embutido (sem card dentro do card) com "Como funciona" e a ação do convite. Sem lembrete guardado: "Nenhum
   lembrete". Salvar as outras configurações funciona e o diff de confirmação não lista lembretes.
8. **Painel, com o Premium:** o campo como hoje.
9. **Demo dos Lembretes** no registro da core/0053 (3 passos): escolher "1 dia antes" e "2 horas antes"; o e-mail de
   lembrete chegando ao cliente ("Lembrete: amanhã, 15h — Corte"); a agenda com menos faltas. Só e-mail (WhatsApp
   ainda não existe).
10. **Ícone na aba:** Configurações **não** ganha o ícone do Premium (a tela é quase toda gratuita); o selo fica no
    campo.

## Escopo

- Dentro: contracts (catálogo), api (worker de notificações e `AtualizarConfigService`), painel (AgendaPage, ordem do
  menu de cima, campo de lembretes na ConfigPage, variante embutida do `RecursoTravado`, demo dos Lembretes).
- Fora: canal WhatsApp; programar/desprogramar jobs ao trocar de plano; mudar o padrão `[1440]` de quem nunca salvou a
  configuração; avisar por e-mail os lojistas que perdem os lembretes (ver Riscos).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** o worker lê a situação por `job.tenantId` (já lida hoje, `ProcessarNotificacaoService.ts:116`);
  o `AtualizarConfigService` lê a config gravada por `{ tenantId }` da sessão. Nenhum dado novo.
- **Entitlement:** o `PUT /config` segue atrás do portão do módulo; o recurso de plano é conferido **no serviço**
  (escrita que muda lembrete ⇒ `assertRecurso`, `402 PLANO_INSUFICIENTE`) e **no uso efetivo** (worker ⇒
  `recursoLiberado` puro do contrato sobre a situação já lida). Mesma função pura da api e do painel. Desvio
  documentado da convenção "escrita ⇒ `portaoRecurso` na rota": a rota é compartilhada com configurações gratuitas,
  então o portão vai no serviço, travado por teste (gate por regex, como o `promocoes.gate.spec.ts` (b)).
- **Superfície:** privada (`/config`) e worker. Nada público muda: o agendar não sabe se há lembrete (o `402` não
  aparece em rota pública).

## Impacto por app

- contracts: `RECURSOS_DE_PLANO.lembretes`; `recursoPlano.spec.ts`.
- api: `ProcessarNotificacaoService` (ramo do lembrete + `fora_do_plano`), `AtualizarConfigService` (comparação +
  `assertRecurso`), testes; `invariantes.md` (a frase "hoje só `promocoes`").
- painel: `AgendaPage`, `AppLayout` (ordem do menu de cima, por função pura testada), `ConfigPage` (campo travado),
  `RecursoTravado` (variante embutida), `comoFunciona/MiniaturasLembretes.tsx` + registro.
- agendar: nenhum.

## Contratos de API envolvidos

- `PUT /modules/agendamento/config` — novo erro `402 PLANO_INSUFICIENTE` quando a lista de lembretes muda sem o plano.
- `GET /modules/agendamento/config`, `GET /assinatura` — sem mudança.

## Notificações (WhatsApp / e-mail)

O e-mail de lembrete ao cliente passa a sair só para estabelecimento com o Premium liberado. Os demais e-mails não
mudam.

## Riscos / questões em aberto

- ⚠️ **Tira um recurso de quem já tem.** Hoje todo estabelecimento tem lembrete (padrão `[1440]`). Com esta spec,
  todos os que estão no teste, no Básico, no Standard ou sem assinatura **param de mandar lembrete** no dia do deploy,
  e **cadastro novo nunca vê um lembrete sair durante o teste** (o teste roda no Básico, core/0039 D1) — a função fica
  escondida justo na experimentação. A core/0039 D1 registrou a regra "nunca tirar recurso de ninguém" (2026-08-18).
  **Precisa de confirmação explícita do Augusto no gate.** Se houver assinante pagante no Básico/Standard em produção,
  avaliar uma carência ou um aviso antes do deploy (fora desta spec).
- **Carve-out (D4)** muda o comportamento para um Premium vencido: antes o lembrete saía nos 90 dias; agora não.
- Jobs de lembrete continuam ocupando a fila para quem não tem o Premium (descartados no worker). Volume baixo; aceito.
