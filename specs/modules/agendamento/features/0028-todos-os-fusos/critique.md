# Crítica — [0028] Todos os fusos no seletor da configuração

- Data: 2026-09-25
- Leitores: um subagente independente (contracts + api + painel + `Combobox`), com mandato de
  falsificar. O agendar não muda.
- **Veredito: GO com ajustes (aplicados).** Confiança: alta.

## Dimensões

| Dimensão | Resultado |
|---|---|
| Produto | ✅ Fecha o #20 e a lacuna que a lista curada escondia (fuso inválido salvo derrubava o link). |
| Direção cross-app | ✅ contracts (validação) → api (aplica no `PUT`) → painel (lista e mensagem). |
| Invariantes | ✅ Ver `invariantes-guard.md`. |
| Padrões | ✅ Dado no `lib/`, hook para o estado, textos PT-BR, contrato como barreira. |
| Escopo / tasks↔plano | ✅ Depois dos ajustes. |
| Riscos / rollback | ✅ R1 (medição estimada) com saída registrada (virtualizar). |

## Premissas

P1–P7 confirmadas.
- Luxon 3.7.2 da api: `isValidZone` é `new Intl.DateTimeFormat("en-US", { timeZone }).format()` em
  try/catch (`luxon/src/zones/IANAZone.js:104-114`) — a mesma regra do `fusoValido`; nada passa no
  contrato e dá 422 no motor, nem o contrário.
- Refine **no campo**: o objeto segue `ZodObject`; nenhum `.shape/.extend/.pick/.partial` sobre ele;
  `.refine().default()` valida o default. `ObterConfigService.ts:19` só faz `parse({})` sem config
  gravada. Ninguém revalida dado gravado.
- `issues` com `path: ["timezone"]` chega ao painel em `e.response.data.issues`.
- `semAcento` sobre 418 strings por tecla: < 1 ms no desktop.

## Achados

| # | Sev. | Achado | Tratamento |
|---|---|---|---|
| 1 | ajuste | O teste HTTP pertence ao `config.http.spec.ts` (supertest, padrão da 0019), não ao `contracts.spec.ts`. | T3/plano corrigidos. |
| 2 | ajuste | O runtime tem **10** prefixos de região, não 5. | C2 lista os 10; teste percorre `supportedValuesOf`. `UTC` não é listado → resíduo. |
| 3 | ajuste | O exemplo de apelido estava invertido: o Chrome lista `Asia/Calcutta`/`America/Buenos_Aires` (antigos). | C5 corrigido; teste cobre salvo ausente da lista. |
| 4 | ajuste | Hook sem `useMemo` recriaria `opcoes` a cada `watch` e zeraria o índice; salvo presente duplicaria `key`. | D4: `useMemo` + `comSelecionado` que não duplica. |
| 5 | ajuste | Buscar "lisbon" antes da lista completa diria "Nenhum fuso encontrado." (falso). | C4: "Carregando mais fusos…" enquanto `!completa`. |
| 6 | ajuste | Promessa do cache não pode rejeitar; `requestIdleCallback` sem prazo pode não rodar. | `catch` → `opcoesIniciais`; `timeout: 500`. |
| 7 | ajuste | Asserts de offset dependem da data (horário de verão). | `quando` fixo nos testes. |
| 8 | nota | O contrato aceita formas não canônicas (`america/sao_paulo`, `EST`, `+03:00`) — o motor também; só o rótulo sai de fallback, e só para quem grava pela api. | Fora do escopo, registrado. |
| 9 | nota | 18 zonas de três segmentos perdem a região intermediária no rótulo ("Salta (América)"). | Resíduo junto dos nomes em PT-BR. |
| 10 | nota | O painel não tem jsdom: o hook fica sem teste unitário (convenção: teste no browser pelo Augusto). | A lógica mora em funções puras testadas; o hook só as compõe. |
| 11 | nota | `horaNoFuso` do agendar lançaria com fuso desconhecido pelo navegador; não é usado. | Registrado no R4. |
