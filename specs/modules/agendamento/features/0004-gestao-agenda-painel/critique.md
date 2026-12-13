# critique.md — [0004] Gestão da agenda no painel

- Confiança: **alta** (leitores adversariais independentes por app + leitura direta do código).
- Veredito: **GO com ajustes** — todos os ajustes **já aplicados** ao `plan.md`/`tasks.md`/`spec.md`.

## Método
Dois leitores adversariais (Explore) com mandato de falsificar cada premissa, um por `api` e um por
`painel`, citando `arquivo:linha`. Dimensões: produto, direção cross-app, 3 invariantes (ver
`invariantes-guard.md` → **GO**), padrões dos CLAUDE.md, escopo, tasks↔plano, riscos.

## Produto e escopo — OK
Resolve o problema real (o assinante não enxerga/gerencia reservas). Recorte v1 coerente com a
memória do módulo ("calendário, cancelar, adiantar, reagendar"). Fora-de-escopo explícito e
defensável (notificações→0006, criar reserva manual, trocar profissional/serviço, semana/mês,
override de antecedência, cancelar item isolado). Nenhuma migration (adição pura).

## Direção cross-app — OK
`contracts → api → painel`. Contrato do painel é **novo** (a visão existente é pública, esconde
consumidor e nunca expõe `tenantId`); correto criar `ReservaPainel`. `agendar` intacto.

## Achados que exigiram correção do plano (aplicados)

### api
1. **Método é `ocupados`, não `reservasOcupadas`** (`ReservasOcupadasProvider.ts:18`). Mudar a
   assinatura toca **4 pontos** (interface, `ContextoOcupados`, `ReservasOcupadasPrisma`,
   `ReservasOcupadasNoOp`), não só a impl. → plan §3 e arquivos corrigidos.
2. **`HoldStore` exige `segredo`:** `tentarSegurar(chave, segredo, ttlMs)` e
   `liberar(chave, segredo)` (compare-and-delete) — `HoldStore.ts:10,14`; `RedisHoldStore.ts:19,28-37`.
   O plano os chamava sem segredo (bug de compilação + vazamento de trava → falso `SLOT_EM_HOLD`).
   → gerar `segredo` via `gerarTokenOpaco()` (`tokens.ts:7`); plan §3.5-3.6 corrigido.
3. **Motor recebe DATA CIVIL `YYYY-MM-DD`, não datetime** (`ConsultarSlotsQuery.DataISO`,
   `contracts:188-209`; comparação lexical e `de.slice(0,4)` em `CalcularSlotsService.ts:99-108,168`).
   Passar `novoInicio`/`fim` datetime quebra o motor. → converter `novoInicio`→dia civil no fuso
   (`hojeNoFuso`) e filtrar o slot por **ms exato**; cuidar do cruzamento de meia-noite. Distinguido
   dos `de/ate` da listagem (que são instantes). plan §3.4 + contrato + testes corrigidos.
4. **`ReservaPainel.consumidor` vs colunas nullable** (`schema.prisma:236-237`): consumidor é
   `String?` (hold sem consumidor). → contrato `consumidor` **nullable** + query `status` restrita a
   `confirmada`/`cancelada`.
5. **`container.ts`:** services `@injectable` são **auto-resolvidos** por `container.resolve`
   (`routes.ts:81-83,189-191`); o arquivo é `src/container.ts` (só string-tokens), não
   `src/shared/container.ts`. → tarefa de registro **removida**.
6. **Código de erro do 404:** precedente é `RESERVA_NOT_FOUND` (`CancelarReservaPorTokenService.ts:33`).
   → alinhado (mantido `RESERVA_NAO_EDITAVEL` só para o 409 novo).

### painel
7. **(mais sério) Timeline exige o expediente — falta no plano.** `ReservaPainel[]` não traz horas
   de abertura/fechamento; o eixo de horas vinha só do expediente no `PreviaCalendario.tsx:57-68`.
   Sem ele: dia vazio em branco e "adiantar para buraco livre mais cedo" impossível. → buscar
   `useDisponibilidade(profissionalId)`; **visão por profissional selecionado** (eixo inequívoco);
   régua = **união(expediente, atendimentos do dia)**.
8. **Clipping fora do expediente:** `pct()` não é clampado (`PreviaCalendario.tsx:71`); reserva antes
   do início/depois do fim renderiza fora da grade. → régua por união resolve.
9. **Contraste sob white-label:** blocos com texto sobre `primaria-500` (cor arbitrária do tenant,
   sem garantia WCAG) podem ficar ilegíveis; só existem shades 50/100/400/500/600
   (`preset.js:23-29`). → bloco = card neutro + `border-l-4 border-primaria-500` + texto escuro.
10. **"Derivar" do `PreviaCalendario` é otimista:** é visão de **semana** e desenha **faixas de
    expediente**, não eventos. → `AgendaCalendario` é **componente novo** que empresta ~15 linhas de
    geometria; esforço do painel reescalado.
11. **Sem precedente de query string no painel** (todas as funções usam path params). → usar
    `axios { params }`; `queryKey` com primitivas estáveis. Factível, mas a alegação "encaixa no
    padrão" era falsa.

### Sólidos (sem correção)
- `grid-cols-5`→`6` em `AppLayout.tsx:80` (5 abas hoje; desktop `flex`) — só risco cosmético.
- `useConfirm`/`useToast`/`BottomSheet` existem com a API assumida (`titulo` obrigatório no confirm;
  toasts em PT-BR `sucesso/erro/info`).
- Cancelar por id espelha fielmente o cancel por token, sem efeito colateral (sem Redis/notificação).
- Sem migration: campos e índices já cobrem listagem/cancelamento/reagendamento.

## Invariantes
Ver `invariantes-guard.md`: **GO** nas três (isolamento por `{tenantId}`/`findFirst`, entitlement
herdado do router privado, nenhuma rota pública nova; exclusão e trava Redis sem efeito cross-tenant).

## Conclusão
**GO com ajustes — aplicados.** Plano tecnicamente aterrado no código real; riscos conhecidos com
mitigação e teste. Pronto para o gate.
