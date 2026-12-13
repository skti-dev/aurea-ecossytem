# Crítica — [0046] Eliminar os dados de um cliente a pedido dele

- Veredito: **GO com ajustes** — confiança **alta**
- Leitores: api + agendar (adversarial), painel + contracts (adversarial). O `invariantes-guard.md` é separado (também GO
  com ajustes).
- Nenhuma premissa ❌; nenhuma invariante não garantida. Os ajustes abaixo foram aplicados no `plan.md` (seção
  "Ajustes da crítica e do guard") e no `tasks.md`.

## Achados — api / agendar

| # | Sev. | Achado | Ajuste |
|---|---|---|---|
| A1 | alta | `reembolso_falhou` com `reembolsoFalha = "contestacao_perdida"` é estado final (`EscritorPagamentoReserva.ts:792-798`, `ReembolsoManualService.ts:45-51`); contá-lo como `devolucao_pendente` bloquearia a eliminação para sempre. | Mesmo `where` do `PendenciasPagamentoService.ts:28-32`: `reembolso_pendente` OU (`reembolso_falhou` E NÃO `contestacao_perdida`). Teste. |
| M1 | média | `lerEscolhas` descarta observação inválida (`tipos.ts:222`) e devolve `[]` com JSON malformado (`:233-236`): o texto ficaria no JSON cru. | `semObservacoes(raw: unknown)` percorre o JSON cru e remove toda chave `observacao`; a decisão de reescrever olha o cru. Testes com observação inválida e JSON malformado. |
| M2 | média | Corrida com `CriarAnotacaoClienteService` (confere a existência fora da transação, `:36-62`): uma nota criada durante a eliminação sobrevive invisível. | Trava curta por cliente (`comTrava`, agendamento/0033) com a mesma chave (`tenant` + hash da chave) no Criar e no Eliminar. |
| M3 | média | Transação interativa com o padrão do Prisma (5 s; `client.ts:4` sem opções) e `updateMany` por item: cliente pesado estoura. | `$transaction(fn, { timeout: 15_000, maxWait: 5_000 })`; teste com muitos itens no fake. |
| M4 | média | `PendenciasPagamentoService.ts:74` também devolveria `""`. | Helper `nomeOuNulo` nos dois serviços, com teste. |
| B1 | baixa | Reserva em andamento não pode ser cancelada (`CancelarReservaPainelService.ts:84`), mas o texto manda cancelar. | Texto: "Tem reservas futuras ou em andamento. Cancele as futuras na agenda ou espere terminarem." |
| B2 | baixa | Reagendar uma reserva passada para o futuro em corrida com a eliminação. | Riscos aceitos. |
| B3 | baixa | Itens de holds achados pelo ramo do pagamento manteriam observação. | Passo 6 também visita os `reservaId` desses pagamentos. |
| B4 | baixa | O link do e-mail (token) continua abrindo a reserva anonimizada. | Declarado no D10 (não é vazamento: mostra a reserva sem dado da pessoa). |
| B5 | baixa | Fakes e fixtures de `Reserva` pedirão `anonimizadaEm` no typecheck. | Previsto na A6. |

## Achados — painel / contracts

| # | Sev. | Achado | Ajuste |
|---|---|---|---|
| P-A1 | alta | `BottomSheet` não usa portal e o painel tem `transform` (`bottom-sheet.tsx:76`): um modal dentro do detalhe ficaria preso nele. | `EliminarClienteModal` renderizado como **irmão** do `BottomSheet` no `ClienteDetalheSheet` (fragmento). |
| P-M2 | média | ESC fecha as duas folhas (listener por folha, `:51-54`). | Modal com `fecharAoTocarFora={false}` e `onFechar` ignorado durante o envio; ESC fechando as duas fora do envio é aceito. |
| P-M3 | média | Invalidar no `onSuccess` refaz o detalhe e as anotações abertos ⇒ 404 visível na animação; `setSelecionado(null)` esvazia a folha durante a saída (`ClientesPage.tsx:112`). | `removeQueries` do detalhe e das anotações daquela chave, depois invalidar; `ClientesPage` só `setAberto(false)`. |
| P-M4 | média | `clienteRemovido: r.anonimizadaEm !== null` dá `true` com `undefined` (mocks e fakes). | `r.anonimizadaEm != null`. |
| P-M5 | média | No painel, `??` não pega `""` (`PagamentosPage.tsx:124`, `pagamentoOnline.ts:410,420`). | Trocar por `||` como segunda proteção (a api já manda `null`). |
| P-B6 | baixa | Não há variante destrutiva no `Button` (`button.tsx:4`). | Classes do precedente (`ReservaDetalheSheet.tsx:134-137`, `confirm.tsx:66`) com `text-white`. |
| P-B7 | baixa | `ConflitosExpedienteSheet` só vê itens futuros; anonimizada nunca tem. | Fora da P5. |
| P-B8 | baixa | Rodapé só para o dono. | `rodape={dono ? … : undefined}`. |

## Dimensões

- **Produto:** resolve o R1 da 0041 com as decisões do Augusto (P1–P4).
- **Direção cross-app:** contracts → api → painel coerente; agendar sem mudança (confirmado).
- **Invariantes:** ver `invariantes-guard.md`.
- **Padrões:** um `execute()`, PT-BR, `updateMany`/`deleteMany` com `tenantId`, gates no molde dos existentes.
- **Escopo / tasks↔plano:** coerentes após os ajustes.
