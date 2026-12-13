# Crítica — [0032] Avisos por e-mail para o estabelecimento

- Rodada 1 sobre a rev. 1 (três leitores independentes: api+contracts, painel+agendar, invariantes-guard).
- Os ajustes estão incorporados na **rev. 2** de spec/plan/tasks.
- A 2ª passada do guard (sobre a rev. 2) gerou a **rev. 3**.
- **Veredito final (rev. 3): GO com ajustes incorporados.** Confiança: **alta**.

## Leitor api + contracts — GO com ajustes (sem bloqueante)

**Se sustentou:**
- três caminhos de confirmação, uma vez cada;
- únicos chamadores de `aoCancelar` são o token e o painel;
- "Minhas reservas" cancela pela rota de token;
- `job.timestamp` estável no BullMQ 6.1.0 (`storeJob.lua:29-30`);
- `HoldStore` serve para a marca;
- os campos do banco existem;
- o contrato com `default(true)` não quebra consumidores.

| # | Achado | Resolução (rev. 2) |
|---|---|---|
| A1 | Marca só liberada na falha do canal: um erro no contador perdia o e-mail | D9/T14: qualquer erro depois da marca libera e relança; teste do contador |
| A2 | Queda entre marcar e enviar perde o e-mail | Declarado como **R5** (janela de milissegundos; preço de fechar o duplicado) |
| A3 | `situacao` nula passaria pelo padrão atual | D7/T14: `!situacao?.liberado`; teste com `null` |
| A4 | Testes da 0015/0031 casam fragmentos, não o HTML exato | T10: teste de caracterização antes da extração |
| A5 | Texto de pagamento: "aberta" errado para `consulta`/`perdida`, taxa R$ 0,00, ramos sem exigir `paga`, residual da releitura | D10 reescrito; ramos 2–3 exigem `paga`; taxa só > 0; **R6** declarado |
| A6 | Bidi e invisíveis em linhas antigas; URL no nome autolinkificada | `limparTextoExibivel` + `pareceEndereco` (D12, junto com o B1 do guard) |
| A7 | Falha nos lembretes impedia o aviso | Blocos independentes (T8), com teste |
| N1 | Texto de rollback errado: o processador antigo lança e não envia nada | Riscos/rollback corrigidos; comentário no `switch` (T11) |
| N2 | Consequências do D7 (webhook pós-vencimento, carve-out) | Declaradas no D7 |
| N3 | Caminho do teste de contrato; `.env.example` | T4/T6 |
| N4 | 200/h × teto por destino de 5/h | Teto revisto para 40/h (B2 do guard) |

## Leitor painel + agendar — GO com ajustes (sem bloqueante)

**Se sustentou:**
- o `PUT` manda o objeto inteiro;
- deep link isolado por tenant;
- `SeletorDia` rola até o dia;
- `agendar` sem mudanças.

| # | Achado | Resolução (rev. 2) |
|---|---|---|
| A1 | A Agenda só lista `confirmada`: o link do cancelamento nunca abriria o detalhe | D11: cancelamento só com `?dia=`, botão "Ver a agenda do dia" |
| A2 | Janela no fuso do navegador × dia no fuso do tenant perde a borda | `janelaParaDia` com folga de 1 dia (T18) |
| A3 | Ordem de inicialização: piscar, busca dupla, StrictMode, refetch abrindo gaveta | Inicializadores lazy, limpeza em efeito separado, `resolverPendente` descarta na 1ª resposta (T18/T19) |
| A4 | `obterConfig` é cast: campo ausente ⇒ checkbox desmarcado e diff fantasma | `?? true` num ponto que alimenta `reset` e a base do diff (T20) |
| A5 | Seção fora do `<form>`; rótulos divergentes; spec dos campos | Dentro do form, rótulos fixos, asserção em `configPage.campos.spec.ts` (T20) |
| A6 | Painel sem teste de componente | Lógica em funções puras testadas (`linkAgenda.ts`) |
| N1 | Reserva reagendada depois do e-mail | Posiciona o dia pelo 1º item ao abrir |
| N2 | Login/paywall: onde o link cai | Declarado no D11 |
| N3 | R2 superestimado | R2 reescrito |
| N4–N7 | T18 da rev. 1 vazia; dica para não-dono teórica; convenções atendidas | Absorvidos (T20; R1 cita que só há o dono hoje) |

## invariantes-guard

Ver `invariantes-guard.md`.
- **1ª passada:** NO-GO na invariante 3 (B1 phishing, B2 volume/ciclo), mais E1 e S3.
- Incorporados na rev. 2 (D6, D7, D8, D12).

## Dimensões

- **Produto:** resolve #151/#152. O atraso de 2 min na "nova reserva" é custo aceito pelo anti-abuso.
- **Direção cross-app:** contracts → api → painel coerente. O agendar não muda (premissa provada).
- **Invariantes:** ver tabela do plan.md e `invariantes-guard.md`.
- **Padrões:** fila/DI/fakes como a 0006. Painel com convenções de UI (form, diff, toast). PT-BR.
- **Escopo:** o #157 entra (mesmo trecho). Login com destino e restrição por papel ficam fora, registrados.
- **Tasks↔plano:** T1–T21 cobrem cada arquivo do plano, e cada achado tem tarefa ou risco declarado.
- **Rollback:** colunas com padrão. Job `aviso_*` no código antigo falha sem enviar.
