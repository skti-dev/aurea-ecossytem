# Crítica — [0011] Calendário compartilhado (agendar #1, painel #6 e #10)

- Confiança: **alta**. Dois leitores adversariais por app (agendar/ui e reúso #6/#10) +
  invariantes-guard na versão inicial; a expansão de escopo para o painel foi aterrada
  lendo os serviços reais da api. Todas as evidências em `arquivo:linha`.
- Classificação: **GO com ajustes** — os ajustes foram **aplicados** antes deste veredito.

## Evolução do escopo (decisão do gate)
A versão inicial entregava só o #1 e afirmava (erroneamente) que a faixa serviria os três
usos. A revisão adversarial mostrou que #6/#10 navegam por setas + refetch por dia, e que
`disponivel` só é calculável recebendo a janela inteira. Diante disso, Augusto optou por
**unificar de fato**: construir `SeletorDia` como seletor de dia único e **aplicá-lo nas
três telas**, migrando o fetch de #6/#10 de "por dia" para "por janela". Spec/plan/tasks
reescritos para esse escopo.

## Invariantes — GO nas três (reanálise com o painel dentro)
Nenhuma rota/contrato novo; nenhuma mudança em resolução de tenant, entitlement ou teto
anti-abuso.
- **Isolamento por tenant:** agendar segue pelo slug. No painel, a janela maior reusa
  rotas **privadas** que resolvem o tenant do usuário (`withTenant`); o item do reagendar
  é buscado por `{ id, reservaId, tenantId }` (`HorariosReagendamentoService.ts:31`) e as
  reservas por `tenantId` (`ListarReservasPainelService`). Filtro inalterado. **GO.**
- **Entitlement:** sem rota nova; slots (pública) e horários-reagendar/reservas (privadas)
  já passam por `ensureEntitlement("agendamento")`. **GO.**
- **Superfície pública endurecida:** agendar não expõe dado novo; seleção de dia é estado
  de cliente. Ampliar a janela do painel continua **sob** o teto já existente
  (`JANELA_MAX_DIAS = 62`, `CalcularSlotsService.ts:28,115`) — nada afrouxado. **GO.**

## Achados adversariais e tratamento
1. **(FURO — resolvido pela decisão)** "`SeletorDia` é comum aos três": era falso para o
   código atual (setas + refetch por dia; `disponivel` só no #1). Resolvido **fazendo** a
   unificação de verdade (migrar #6/#10 para janela), não mais só afirmando.
2. **(Correção obrigatória)** Chave de dia UTC vira o dia na meia-noite
   (`useAgendamento.ts:11-14` vs `gerarSlots.ts:68`). Regra fixada: chaves de
   `d.dia`/`inicio.slice(0,10)`; teste de borda. Vale para agendar e #10.
3. **(Risco de dados)** Janela > 1 dia no painel aumenta payload — fica sob os 62 dias;
   janela ~21–30 + cache por janela.
4. **(Menores)** Exemplar `primaria-*` é o `Button` (não `BottomSheet`); classes literais
   estáticas; o bloco que sai no agendar é o loop `:271-290` (não `:257-292`) — corrigidos.

## Premissas — todas ✅ (com evidência no plan.md)
Rotas de reagendar e reservas já aceitam janela `de/ate`
(`apps/painel/src/lib/api/agendamento.ts:147,131`); serviço de reagendar reusa o motor
(`HorariosReagendamentoService.ts:39`); motor omite dias vazios (`gerarSlots.ts:95`).

## Riscos abertos ao gate (não bloqueantes)
- Semântica "atual" vs "indisponível" no #10 colapsa num só `desabilitado` — tolerável
  (há só um "atual"); validar no fluxo manual.
- Escolha fina da largura de janela do painel (perf vs. quantos dias na faixa).
- Sem re-spawn de leitor adversarial para a migração de janela do painel: a análise de
  invariante foi feita lendo os serviços reais (isolamento por tenant e teto de 62 dias
  são pré-existentes e intactos). Se quiser rigor extra, dá para rodar `/invariantes-guard`
  de novo sobre o diff do painel na implementação.
