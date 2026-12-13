# [0010] Polish de UX: confirmações destrutivas e layout de botões

- Status: concluída
- Tipo: melhoria
- Eixo: module:agendamento
- Apps afetados: [ ] api  [x] painel  [x] agendar  [ ] contracts  [x] ui

## Problema / motivação

Lote de ajustes pequenos de UX levantado no backlog (`specs/system/roadmap.md`),
sem mudança de dados nem de contrato:

- **#4 (agendar):** na tela de reserva confirmada, os botões "Compartilhar"/"Copiar link"
  ficam com largura por conteúdo (parecem ~50%), destoando do botão "Cancelar reserva"
  que é full-width. Fica visualmente desalinhado.
- **#5 (agendar):** "Cancelar reserva" dispara o cancelamento **direto no clique**, sem
  confirmação — ação destrutiva e irreversível para o consumidor-final.
- **#12 (painel/personalização):** "Remover" logo dispara a remoção **direto no clique**,
  sem confirmação — ação destrutiva.
- **#8 (painel/agenda):** ao reagendar um atendimento, clicar no novo horário confirma
  **direto**, sem mostrar um resumo "de → para" — fácil errar o horário.

Habilitador comum: o padrão de confirmação (`BottomSheet` + `useConfirm`) existe **só no
painel**. Para reusar no `agendar` (#5) e no futuro (ex.: #3 login do cliente), promovê-lo
para `packages/ui`.

## Resultado esperado (critérios de aceite)

- **#4:** na reserva confirmada, "Compartilhar" e "Copiar link" têm a **mesma largura**
  do botão "Cancelar reserva" (full-width do card), visualmente consistentes; o
  comportamento (Web Share / clipboard, rótulo "Link copiado ✓") permanece.
- **#5:** clicar "Cancelar reserva" no `agendar` abre um **modal de confirmação**
  (`perigo`), com texto leigo avisando que a ação é irreversível; só cancela após o
  "Confirmar". "Voltar/Cancelar" fecha sem efeito. A mutation e o resultado (tela
  "cancelada") permanecem iguais.
- **#12:** clicar "Remover" logo no painel abre confirmação (`perigo`) antes de remover;
  só remove após o "Confirmar". Toast de sucesso ("Logo removido.") permanece.
- **#8:** ao escolher o novo horário no reagendamento, abre um resumo "de → para"
  (serviço, profissional, horário atual → novo) antes de confirmar; só reagenda após o
  "Reagendar". "Voltar" fecha sem efeito.
- Componentes de diálogo/confirmação disponíveis em `@aurea/ui` e consumidos por painel e
  agendar sem duplicação.

## Escopo
- Dentro: layout dos botões (#4); confirmação destrutiva no cancelar do agendar (#5) e no
  remover imagem do painel (#12); resumo "de → para" antes de confirmar reagendamento no
  painel (#8); promoção de `BottomSheet` + `ConfirmProvider/useConfirm` para `packages/ui`,
  com painel e agendar passando a consumir de lá.
- Fora: **#7** (filtro "todos" — adiado pro #6, exige reconstrução da agenda); **#9** (já
  implementado no painel); **#10** (reagendamento estilo Calendly — o #8 aqui é só o passo
  de resumo/confirmação, não a reconstrução da tela); qualquer mudança de API, contrato,
  dados ou lógica de cancelamento/remoção/reagendamento em si.

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** inalterado. Nenhuma query/mutação nova. O cancelamento no
  agendar continua resolvendo o tenant pelo `:tenantSlug`/`x-tenant-slug` (pública) e a
  remoção de imagem pelo usuário autenticado (privada). Só é adicionado um passo de
  confirmação **client-side** antes de chamadas já existentes.
- **Entitlement:** inalterado. Nenhuma rota nova; as mutations já passam pelos guards
  atuais.
- **Superfície:** ambas. O `agendar` (#4/#5) é **pública**; porém não há nova entrada,
  endpoint ou dado exposto — apenas um confirm dialog antes de uma mutation já endurecida.
  O `painel` (#12) é privada. Sem alteração no endurecimento existente.

## Impacto por app
- api: nenhum.
- painel: `PersonalizacaoPage.onRemoverLogo` passa a confirmar antes de remover (#12);
  `ReagendarPicker.escolher` mostra resumo "de → para" antes de reagendar (#8); troca
  imports de `BottomSheet`/`useConfirm` para `@aurea/ui`.
- agendar: layout dos botões da reserva confirmada (#4); confirmação no "Cancelar reserva"
  (#5); passa a consumir dialog/confirm de `@aurea/ui`; envolver a árvore com
  `ConfirmProvider`.
- contracts (@aurea/contracts): nenhum.
- ui (packages/ui): recebe `BottomSheet` e `ConfirmProvider`/`useConfirm` (movidos do
  painel), exportados no índice do pacote.

## Contratos de API envolvidos
Nenhum novo. Reusa, sem alterar:
- `POST /modules/agendamento/public/:slug/reservas/token/:token/cancelar` (agendar, #5).
- `DELETE /modules/agendamento/personalizacao/imagem/:tipo` (painel, #12).

## Notificações (WhatsApp / e-mail)
Nenhuma.

## Riscos / questões em aberto
- Mover `ConfirmProvider` para `@aurea/ui` exige que **ambos** os apps montem o provider no
  topo da árvore. No painel já está montado (usado por `ReservaDetalheSheet`); no agendar
  precisa ser adicionado — validar em `apps/agendar/src/main.tsx`/`App.tsx`.
- `BottomSheet`/`Confirm` dependem só de React + `Button` (`@aurea/ui`) — promoção barata,
  sem ciclo de dependência.
- Risco de regressão puramente visual/UX; sem dados. Rollback = reverter o commit.
