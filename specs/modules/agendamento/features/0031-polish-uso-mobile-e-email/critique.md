# Crítica — [0031] Polish de uso: ajuda e menu no celular, cabeçalho da reserva e botão do e-mail

- Data: 2026-10-05
- Leitores: três subagentes independentes na 1ª rodada (contracts/ui/api, painel, agendar) e um na
  2ª, só sobre as partes revisadas — todos com mandato de falsificar.
- **1ª rodada: NO-GO** (dois bloqueantes). **2ª rodada: GO com ajustes (aplicados).** Confiança: alta.

## Dimensões

| Dimensão | Resultado |
|---|---|
| Produto | ✅ Fecha #149, #150, #153 e #154 como o Augusto descreveu. |
| Direção cross-app | ✅ contracts (`ehBrancoNeutro`, `COR_PRIMARIA_MONOCROMATICA`) → ui (reexport) → api (e-mail); agendar e painel só front. |
| Invariantes | ✅ Ver `invariantes-guard.md` (GO nas três). |
| Padrões | ✅ Lógica pura em `src/lib` com spec em node (padrão do painel, sem jsdom — #58); kit iOS do `agendar` em `VoltarIOS.tsx`; texto do link igual ao dos e-mails do core; PT-BR. |
| Escopo / tasks↔plano | ✅ Depois dos ajustes. |
| Riscos / rollback | ✅ Só apresentação; reverter por app. R3–R8 registrados. |

## Achados

| # | Sev. | Achado | Tratamento |
|---|---|---|---|
| 1 | **bloqueante** | O limiar de borda `contraste < 3:1` contornaria de preto marcas médias comuns: `#0EA5E9` 2,77, `#22C55E` 2,28, `#F97316` 2,80. O aceite "`#0ea5e9` ⇒ sem borda" era falso. A WCAG 1.4.11 não exige contorno num botão identificado pelo rótulo. | Limiar `1,6:1` (só quase-brancos: `#FFD700` 1,40, `#FACC15` 1,53, cremes, pastéis). C2, D2 e T3 reescritos com os números. |
| 2 | **bloqueante** | Balão: hover/foco abrem e o clique alterna ⇒ o toque (que emula `mouseenter`/`focus` antes do `click`) abriria e fecharia no mesmo gesto — o próprio #149. | Máquina de estados `{ aberto, fixo }` em função pura (`proximoEstadoBalao`) com tabela no D4; hover só com `pointerType === "mouse"`; clique em balão aberto **fixa**, não fecha. Testada em node com as sequências reais. |
| 3 | ajuste | "Fora" sem excluir o próprio "?" faria o segundo toque dar `fora` + `clique` e reabrir. | "Fora" medido contra o wrapper; aceite em T11. |
| 4 | ajuste | Ordem das propriedades do `<a>`: testes da 0015 casam `background:…;color:…` contíguo. | Ordem fixada no D2/T3 (`display` antes, borda depois do `color`). |
| 5 | ajuste | Botão `<a>` inline: borda e padding vazam sobre as linhas. | `display:inline-block`, como os e-mails do core. |
| 6 | ajuste | Link em texto com texto/marcação inventados, divergindo dos e-mails do core. | Texto e marcação do core + fallbacks do Outlook (`overflow-wrap`, `word-wrap`). |
| 7 | ajuste | O parágrafo do link precisa ficar no ternário do botão (link nulo, cancelamento, reembolso). | Explícito no D2; teste em T4. |
| 8 | ajuste | T2 ("ui test verde") só passa depois do build do contracts (a ui resolve pelo `dist`). | Build dentro de T1/T2; ordem de execução com os builds. |
| 9 | ajuste | Hooks novos da tela da reserva precisam ficar antes dos `return` antecipados (regra dos hooks). | D3 + gate em T9. |
| 10 | ajuste | `GRUPO`/`LINHA` são locais de `MinhasReservasPage`. | Sobem para `VoltarIOS.tsx` (kit iOS), as duas telas importam. |
| 11 | ajuste | Logo com `alt={nome}` ao lado do nome escrito: o leitor de tela lê duas vezes. | `alt=""` quando o nome está escrito. |
| 12 | ajuste | "Agendar outro horário" numa reserva em `hold` (pagamento em andamento) sugere que ela não vale. | Escondido em `hold` (C6). |
| 13 | nota | "#000000" em dois lugares (ui e api) contrariaria o "uma fonte só". | `COR_PRIMARIA_MONOCROMATICA` no contracts; `RAMPA_BRANCO.c500` usa. |
| 14 | nota | "Minhas reservas" aparece para quem nunca entrou (a tela não lê a sessão). | Aceito, R5. |
| 15 | nota | Cache de 5 min da personalização pode mostrar as ações logo depois de a assinatura vencer. | Aceito, R6 (o servidor segue respondendo 402). |
| 16 | nota | `RetornoPagamentoPage` mostra "Fazer uma nova reserva" mesmo no 402 — o D3 é mais estrito. | Registrado no D3; fora do escopo. |
| 17 | nota | "Disponibilidade" ainda trunca em 320 px; folha sem área segura do iPhone; balão posicionado só na abertura. | R4, R7, R8. |
| 18 | nota | `TemaTenant.tsx:40` cita `publicRoutes.ts:71`; a linha é `:98`. | Corrigido de passagem (T8). |

## Premissas

Todas ✅ (tabela do `plan.md`). A única ⚠️ da 1ª versão — `Ellipsis` no lucide — foi confirmada
(lucide-react 1.24.0).
