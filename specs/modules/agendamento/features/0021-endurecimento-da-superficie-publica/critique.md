# Crítica adversarial — [0021] Endurecimento da superfície pública do agendamento

- **Veredito:** **GO com ajustes**. Os ajustes já foram aplicados ao `spec.md`, `plan.md` e
  `tasks.md` desta pasta.
- **Confiança:** alta. O `500` do #82 foi reproduzido contra o `@prisma/client` instalado. O
  `datetime()` do zod 3.25.76 foi executado com datas impossíveis. O dado legado foi conferido no
  banco de dev com `/db-query`.
- **Alvo:** a primeira versão dos três artefatos, na `staging` em 2026-09-24.
- **Leitores:** três independentes (contracts+api, painel, agendar), com mandato de falsificar.

> Nenhuma invariante ficou sem garantia. Um achado bloqueante, mas mecânico: o B1 quebraria o
> import do pacote e se resolve com a ordem das declarações. Duas premissas do plano não se
> sustentaram como escritas, "o painel só envia faixas sem sobreposição" e "o resto do e-mail é
> texto confiável". Nenhuma das duas sustentava uma tarefa de segurança, e as duas foram
> corrigidas no desenho (D4, D5, D7). Por isso o veredito não é NO-GO.

## Achados e o que foi feito

| # | Sev. | Achado | Evidência | Aplicado |
|---|---|---|---|---|
| B1 | bloqueante | `.max(MAX_BUFFER_MIN)` dentro do `ServicoInput` (`index.ts:34`) com a constante declarada depois (`:189`): `ReferenceError` na carga do módulo | ordem de `const` na carga do ESM | D6 e T-C4: bloco "Limites do módulo" **acima** do `ServicoInput`, e `MAX_BUFFER_MIN` movido para lá |
| A1 (api) | ajuste | Unir faixas no motor (D5 original) diverge do guard e do `faixasCobrem`, que conferem cobertura por faixa única. O `409` falso do "voltar ao geral" levaria a um `400` no `/expediente/impacto` com o refine novo | `VerificarAgendamentosAfetadosService.ts:120-129`; `index.ts:759-779`; `DisponibilidadePage.tsx:533-536` | D5 **descartado**: o motor não muda. Regra só no `DefinirDisponibilidadeInput`. Dev sem nenhuma faixa sobreposta (`/db-query`) |
| A2 (api) | ajuste | "Comparar com o maior fim" não é necessário para detectar sobreposição (ordenado, basta o anterior) | `lib/expediente.ts:79-85` | D4 e T-C3 corrigidos |
| A3 (api) | ajuste | A ordem de execução contradizia o teste vermelho, porque a api lê o `dist` do contrato | `packages/contracts/package.json` (exports) | T-API-1 passa a ser a primeira tarefa |
| A4 (api) | ajuste | Com `segredoHold: "abc"`, os "400" de telefone, e-mail e `reservaId` passariam pelo motivo errado | `reservas.http.spec.ts:121-126` | T-API-4: fixture real e conferência do `path` |
| A5 (api) | ajuste | O teste de CARVE-OUT com token de 30 chars passaria a dar `VALIDATION_ERROR` | `assinatura.http.spec.ts:200-207` | T-API-4: trocar o token, **sem** afrouxar a asserção |
| P1 (painel) | ajuste | O balão nativo aparece antes do toast (o form não tem `noValidate`) | `ServicosPage.tsx:162`; `validarConfig.ts:17-19` | C8/D8 dizem isso com todas as letras, como na 0019 |
| P2 (painel) | ajuste | Um `max` nativo no intervalo, dentro de `<details>` fechado, bloqueia o envio sem mensagem visível | `ServicosPage.tsx:188-205` | Sem `max` nativo no intervalo; o toast barra |
| P6 (painel) | nota | "Voltar ao geral" reenvia o geral gravado, sem checagem, para `/expediente/impacto` | `DisponibilidadePage.tsx:533-536` | Absorvido no A1 (sem regra no `ImpactoExpedienteInput`) |
| G2 (agendar) | ajuste | O texto de "não encontrada" precisa de uma fonte só, para malformado e `404` não divergirem | `format.ts:61` | D9 e T-A2 |
| G5 (agendar) | ajuste | Os fixtures `segredoHold: "abc"` quebram dois testes do agendar; falta testar que "Link inválido." nunca aparece no formulário | `validarDadosConsumidor.spec.ts:16`; `lib/api/agendamento.spec.ts:43`; `validarDadosConsumidor.ts:50-51` | T-A3 |
| G6 (agendar) | ajuste opcional | Schemas de saída do token ainda `z.string()` | `index.ts:361,447` | D3: passam a `TokenOpaco` (sem efeito em runtime) |
| N1 (api) | nota | O `refine` do zod 3 roda mesmo com o regex falhando | zod 3 "dirty" | D1: `diaExiste` nunca joga exceção |
| N5 (api) | nota | O "288 por dia" ignora que faixas encostadas recomeçam a grade | `gerarSlots.ts:79-94` | R2 da spec corrigido |

## Verificações que PASSARAM (tentei falsificar e não consegui)

| Premissa | Evidência |
|---|---|
| `DataISO` virar `ZodEffects` não quebra consumidor | só campo de objeto (`index.ts:272-273,290`) e `.parse` (`routes.ts:331-332`); nenhum `.shape`/`.extend` sobre ele |
| Os chamadores internos do motor passam `YYYY-MM-DD` | `hojeNoFuso` → `toFormat("yyyy-MM-dd")`; `CriarHoldService.ts:117,151-152`; `ReagendarItemService.ts:77,83-84` |
| `!(larguraDias <= 62)` é à prova de `NaN` | `NaN <= 62` é `false` |
| `randomBytes(24).toString("base64url")` tem sempre 32 caracteres | 24 bytes = 32 caracteres base64 sem padding; único gerador (`tokens.ts:7-9`), sem default no schema |
| O token na URL chega cru ao `useParams` | `AgendarPage.tsx:174`; `RenderizarNotificacaoService.ts:88`; React Router tira a barra final e a query |
| Early return depois dos hooks respeita as regras de hooks | hooks em `ReservaTokenPage.tsx:21-24` |
| Nem seed nem onboarding criam serviço | `servico.create` só em `CriarServicoService.ts:17` |
| 5 × `MAX_VALOR_CENTAVOS` < 2³¹ | 5 × 10⁸ < 2.147 × 10⁹ |
| Nenhum teste afirma "Olá, <nome>" | `notificacoes.spec.ts:390-400` |
| Os scripts da DoD existem | `test`, `typecheck` e `lint` em contracts, api, painel e agendar |

## Dimensões

- **Produto:** resolve os cinco itens. A decisão de produto do #85 foi tomada pelo Augusto antes do
  plano (tirar o nome do e-mail).
- **Direção cross-app:** contracts → api → painel/agendar. O painel e o agendar só consomem
  constantes e schemas do contrato.
- **Invariantes:** ver `invariantes-guard.md`. Isolamento GO, entitlement GO, superfície GO com
  ajustes (aplicados).
- **Padrões:** o painel segue o molde da 0019 (função pura + toast, `max` nativo) e o agendar segue
  o da 0020 (contrato em runtime, gate textual).
- **Escopo:** coeso. Tudo o que é de outra natureza (texto do lojista no e-mail, paginação do
  admin, janela em UTC, bloqueios no motor, WhatsApp) foi para o roadmap (T-F1).
- **Rollback:** sem migration e sem mudança de forma de API.
