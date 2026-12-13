# invariantes-guard — [0025] Redis pendurado e respostas passageiras

- Data: 2026-10-06
- **Veredito: Isolamento GO · Entitlement GO · Superfície GO com ajustes → GO (rodada 2)**

## 1. Isolamento por tenant — GO

- A compensação do D8 compara pelo segredo da própria chamada: o `segredoHold` (`CriarHoldService.ts:203`) ou um
  `randomUUID` (`comTrava.ts:58`, `ProcessarNotificacaoService.ts:182,214`). As chaves carregam o tenant ou um id
  global único. Não há como apagar a chave de outra pessoa.
- Pedidos concorrentes do mesmo cliente com o mesmo `segredoHold`: o efeito fica no próprio cliente e é coberto pela
  prova pelo hash. A ocupação continua no banco.
- As chaves sem tenant (`notif:destino:<email>`, `consumidor:entrar:<email>`, os globais) só inflam, ou seja, ficam
  mais restritivas.
- Logs novos: só `reservaId`/`tenantId`. O erro do prazo não carrega `args`. O `errorHandler.ts:53-60` não imprime a
  causa.

## 2. Entitlement — GO

Nenhuma rota, fluxo ou recurso novo. Os ganchos do D6 ficam atrás dos mesmos portões.

## 3. Superfície pública — GO com ajustes → GO

Cenários tentados e não furados:
- reserva, sessão ou hold sem a prova (`CriarHoldService.ts:217-223`, `IniciarPagamentoService.ts:136,520-541`,
  `PagarNoLocalService.ts:71-72`);
- teto devolvido a favor do atacante (só se devolve o que voltou número);
- oráculo novo (nenhum; o do `/onboarding/reenviar` é anterior, o #177);
- pendurado induzido pelo atacante (rate-limit em memória, scripts O(1));
- overbooking (`ocupacao.ts:102,121,152`).

| # | Ajuste | Destino |
|---|--------|---------|
| G1 | `liberarTodas` para no 1º erro ⇒ N-1 holds fantasmas por 5 min (contradiz o critério 3) | **D12**, T3b |
| G2 | `restaurar` para no 1º erro ⇒ chave com prazo longo aplicado tarde (até ~75 min) | **D12**, T3b |
| G3 | Faltavam testes de "pendurado no meio" | T3b, T7 modo (ii) |
| G4 | O aviso do D6 no cancelar por token não pode conter o token | T4 |
| G5 | Tetos inflam mais durante a queda; D8 sem garantia com várias instâncias | Riscos 5 e 6; #185 |
| G6 | O oráculo do reenvio de confirmação | já é o #177 |
