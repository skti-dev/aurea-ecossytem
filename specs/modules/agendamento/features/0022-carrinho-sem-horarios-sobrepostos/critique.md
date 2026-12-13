# Crítica adversarial — [0022] Carrinho sem horários sobrepostos

- **Veredito:** **GO com ajustes** (aplicados ao `spec.md`, `plan.md` e `tasks.md`).
- **Confiança:** alta. O `diaLongo` foi executado no node; as premissas da api foram conferidas no
  código e nos testes.
- **Alvo:** a primeira versão dos três artefatos, na branch `feat/0022-…` (base `staging`),
  2026-09-24.

Nenhuma premissa caiu e nenhuma invariante ficou sem garantia. Os ajustes são de tela e de texto.

## Achados e o que foi feito

| # | Sev. | Achado | Evidência | Aplicado |
|---|---|---|---|---|
| A1 | ajuste | O motivo do horário desabilitado é só o atributo `title`, que não aparece no toque, e o agendar é mobile-first | `grade-horarios.tsx:50-51` | C2/D5: linha visível abaixo da grade quando há horário apagado no dia |
| A2 | ajuste | O `diaLongo` produz `sex., 10 de jul.` (com pontos), e não `sex, 10 de jul` | `format.ts:22-30`, executado | Exemplos corrigidos; o teste monta o esperado com `diaLongo(...)` |
| A3 | ajuste | Somar a duração ao `HH:mm` local erra num fuso com horário de verão | `gerarSlots.ts:86,92` calcula o `fim` em instante real | D4: o item do carrinho guarda o `fim` do slot, sem aritmética de hora local |
| A4 | ajuste | A defesa no clique não dizia o que acontece | — | D5: `setErro("Você já tem {nome} nesse horário.")` e não adiciona |
| N6 | nota | No reagendamento, a sobreposição com item do mesmo profissional muda de `SLOT_INDISPONIVEL` para `ITEM_CONFLITA_NA_RESERVA` | `ReagendarItemService.ts:91-92`; o painel não trata `SLOT_*` (`ReagendarPicker.tsx:149`) | Registrado em C4/D3 |
| N7 | nota | Corrida entre dois reagendamentos simultâneos de itens da mesma reserva | travas por profissional e instante (`:97`) | R3 da spec, aceito na v1 |
| N8 | nota | O dia inicial pode abrir com todos os horários apagados | `primeiroDisponivel` não sabe do carrinho | Aceito; a linha do A1 explica |

## Verificações que passaram

- A condição a remover está em `CriarHoldService.ts:133`, depois dos `servico.findFirst` (que já
  existiam) e antes do motor e dos locks. Nenhum teste depende de sobreposição entre
  profissionais diferentes.
- `ReservaServico` não tem status por item; com a reserva `confirmada`, todos os itens contam.
- `<button disabled>` não gera clique: a grade não dispara `onEscolher` para desabilitado.
- O agendar não edita o horário de um item (só remove), e `reserva.create` só existe no hold: nada
  fura a regra.
- O painel mostra a mensagem do servidor no toast, inclusive no fluxo de conflitos da 0017.
