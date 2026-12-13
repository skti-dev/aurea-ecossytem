# Crítica — [0018] O servidor confere a sessão em que a aba acredita

- Data: 2026-09-24
- Leitores: dois subagentes independentes (api+contracts, painel), com mandato de falsificar.
- **Veredito da 1ª rodada: NO-GO** (bloqueante F1, no painel). Confiança: alta.
- **Depois dos ajustes: GO com ajustes aplicados**, com a reverificação do D4/D5 registrada no fim.

## Dimensões

| Dimensão | Resultado |
|---|---|
| Produto | Resolve as três janelas da 0017 **só depois do F1**. Na 1ª versão, a janela (a) trocava de lugar em vez de fechar. |
| Direção cross-app | ✅ contracts (nome do header e `code`) → api (confere) → painel (carimba e reage). O admin e o agendar ficam de fora. |
| Invariantes | Ver `invariantes-guard.md`: NO-GO na 1, GO na 2 e na 3. |
| Padrões | ✅ PT-BR, `AppError`, gate estrutural nos dois lados, portas únicas (`sessao.ts`, `ensureAuthenticated`). |
| Escopo / tasks↔plano | Ajustado: as tasks passaram a refletir D4/D5 reescritos e os testes corrigidos. |
| Riscos / rollback | ✅ Rollback independente nos dois lados (C3). Acrescentados os R5 (mutação offline) e R6 (cota de cobrança, upload). |

## Achados — api / contracts (GO com ajustes)

Premissas confirmadas: toda rota privada passa por `ensureAuthenticated`; o admin usa portão próprio
(`ensureAdmin.ts:50`); a ordem das cadeias está certa; o CORS reflete o header
(`cors/lib/index.js:94-100`, `app.ts:26`); `req.header()` é `string | undefined`; nenhum log grava
headers; o corpo do erro é `{status, message, code}`.

| # | Sev. | Achado | Tratamento |
|---|---|---|---|
| A1 | ajuste | H3 apontava `PUT /estabelecimento`, que não existe: a rota é `PUT /estabelecimento/nome` (`tenants/routes.ts:36-37`). | Corrigido no plano e nas tasks. |
| A2 | ajuste | O C6 promete precedência sobre `403` e `404`, mas nenhum teste a travava. | H14 novo (tenant suspenso; operador no `/nome`). |
| A3 | ajuste | O H10 devia provar também que a assinatura não foi lida. | `subscription.findUnique` não chamado, no H4 e no H10. |
| A4 | ajuste | O G-api2 por regex era frágil e redundante; o G-api1 textual deixava passar import com alias. | Os dois passam a varrer a pilha do `createApp()` pelos handles. |
| A5 | nota | No checkout e no portal, o `rateLimitCobranca` roda antes e o `409` gasta a cota. | R6 da spec. |
| A6 | nota | Upload multipart: o `409` sai antes do corpo, e o navegador pode ver erro de rede. Igual ao `401`/`402` de hoje. | R6 da spec. |
| A7 | nota | O U4 só vale no unitário: pelo HTTP o Node apara as pontas do valor. | U4 anotado; H13 (duplicado real) acrescentado. |
| A8 | nota | Citação de `ensureAuthenticated.ts:106-114` imprecisa (é `:112-116`). | Corrigida. |

## Achados — painel (NO-GO → ajustado)

| # | Sev. | Achado | Tratamento |
|---|---|---|---|
| F1 | **bloqueante** | O carimbo lia `AUTH_ME`, que vira B de forma síncrona (`sessao.ts:163-166`) antes do commit. O `setGeracao` (`AuthContext.tsx:74`) fora de evento do React roda numa task seguinte, e os observers são avisados por `setTimeout(0)`. Um clique na árvore de A nesse intervalo sairia com header B e cookie B: **aceito**, valores de A no tenant de B. | D4 reescrito: o header é o `id` registrado por um `useLayoutEffect` no primeiro filho do `<Fragment key={geracao}>`. P4 e G-p4 travam. |
| F2 | nota | Ordem dos efeitos; na desvinculação do StrictMode/HMR, um efeito velho podia apagar um vínculo novo. | Desvinculação condicional (P11). O carimbo deixou de depender do vínculo. |
| F3 | ajuste | Com `cancelRefetch: false`, um `409` pode se juntar a um `me` **velho** (saiu com o cookie A), e nada troca. | `me` extra quando havia um em voo, com a flag `reconciliacaoAgendada` (P9). |
| F4 | nota | `refetchQueries` já engole a rejeição por query. | `sessaoDivergente` devolve `void`; P12. |
| F5 | ajuste | P6/P8/P9 eram inviáveis: uma query criada só por `setQueryData` não tem `queryFn`, e o "Missing queryFn" seria engolido. Um teste de contagem passaria sem testar nada. | Os testes montam um `QueryObserver` inscrito com `queryFn: () => buscarSessao(qc, meFalso)`, e o `me` adiado nos P8/P9. |
| F6 | ok | Os gates G1/G4/G6 não conflitam; nenhum ciclo de import novo; o `409` numa época nova vira `RespostaDeOutraSessao` antes, o que está certo. | — |
| F7 | ok | axios 1.18: `config.headers` é `AxiosHeaders`, com `set`/`delete`. | — |
| F8 | nota | "Em outra aba… nada foi feito" soava estranho em leitura, e pode ser outra janela. | Mensagem: *"A conta conectada mudou. Nada foi feito; a tela vai ser atualizada."* |

## Decisão sobre a sugestão de sentinela (AJ-1 do guard)

O `invariantes-guard` propôs que `subirEpoca` gravasse um sentinela que nunca bate. **Não adotado:**
com o `id` gravado só no commit, na janela o header é A, que é a verdade da tela. Com o cookie de B,
leva `409`. No R5 (mensagem B com o cookie ainda A), o clique na tela de A com o cookie de A é
legítimo e passa, e o sentinela o recusaria à toa. O fechamento é o mesmo, com menos falso positivo.

## Reverificação do D4/D5 ajustado (leitor independente)

- **Veredito: "não fecha"** na primeira versão do ajuste. O `user = B` (via `useSyncExternalStore`,
  SyncLane, depois de `setTimeout(0)`) e a `geracao + 1` (DefaultLane, task do Scheduler) podem
  cair em **commits separados**. No commit intermediário, `<SessaoNaTela>` é a mesma instância
  (sem remonte), o layout effect gravaria B, e a árvore de A continuaria interativa até a task
  seguinte. Um clique ali sairia com header B e cookie B.
- **Conserto aplicado:** `geracao` passa a ser a própria época, e `registrarSessaoNaTela(id,
  epocaDaArvore)` ignora o registro de uma árvore de época velha. Travado por P4b e G-p4.
- **Confirmado sem problema:** nenhum `startTransition`/`Suspense`/`lazy`/`createPortal`/
  `flushSync` no painel ou no `packages/ui`; o `ConfirmProvider` fica dentro do `Fragment`; os
  toasts (fora dele) só têm texto e fechar; as cadeias com `await` só esperam a api (barrada pela
  época) ou um `confirm` (morto no remonte); o ciclo `409 → me` termina; `null → B` sem remonte não
  tem árvore de ninguém para receber o header.
- **Resultado:** GO com os ajustes aplicados. Os vereditos foram reavaliados no plano, não no código.
