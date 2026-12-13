# Crítica — [0043] Área de clientes — falta e busca

- Data: 2026-11-10 (kickoff)
- Leitores adversariais: api + contracts, painel (independentes). `agendar` não é afetado (conferido pelo leitor da api e
  pelo `invariantes-guard`).
- **Veredito: GO com ajustes** — confiança **alta**. Nenhuma premissa ❌; invariantes garantidas (ver
  `invariantes-guard.md`). Os ajustes abaixo já estão aplicados em spec, plan e tasks.

## Premissas conferidas
- SQL novo válido no Postgres 16 de dev (só leitura, `PREPARE` com parâmetros `text`/`timestamptz`): `comFalta` no CTE
  com `GROUP BY r.id`, `HAVING bool_or(...)`, `COUNT(*) OVER ()` depois do `HAVING`, `ORDER BY` com agregado,
  `translate` por parâmetro, `LIKE … ESCAPE '!'`, `regexp_replace`. "joao" acha "João", `%` e `_` literais.
- Prisma 5.22: `ReservaUpdateManyArgs.where` é `ReservaWhereInput` (aceita `itens: { some }`).
- `ReservaPainel` só nasce em `montarReservaPainel`; `montarReservaPublica` e "Minhas reservas" montam campo a campo;
  nenhum serviço espalha a linha da reserva. Nenhum consumidor de "realizada" no admin, jobs ou notificações.
- Gates com o reagendar gravando `tx.reserva.updateMany`: `ocupacao` (G2 só exige o helper), `cobranca`,
  `pagamentoWriters`, `notificacoesPosCommit`, `travas` seguem verdes. O `MarcarFaltaService` entra no G1 (D7) e não pode
  importar nada do cancelar (lista exata do `cobranca.gate`).
- Rotas sem conflito; CSRF cobre `PUT`; o painel manda o header próprio em `PUT` (`api.ts:43`).
- Painel: a `AgendaPage` deriva a reserva aberta do id e filtra `confirmada` (a falta não a tira da lista); o rodapé está
  livre com `jaComecou`; o `ReservaDetalheSheet` só é usado na agenda; a invalidação alcança a área de clientes.

## Ajustes (aplicados)
| # | Sev. | Achado | Ajuste |
|---|---|---|---|
| A1 | média | Corrida reagendar × marcar: o reagendar não acha a marca (ainda não gravada), o marcar grava sobre o horário velho; com a régua "`faltaEm` ∧ começou", a falta volta a valer quando o novo horário chega. | Régua (D2): falta ⇔ confirmada ∧ `faltaEm >= menor início atual`. Marca anterior ao início atual nunca conta. SQL e `montarReservaPainel` iguais. R3 reescrito. |
| A2 | média | `reagendarItem.spec.ts`: o fake não tem `reserva.updateMany` ⇒ `TypeError` em massa com a D4. | T-A7: acrescentar `reserva.updateMany` ao fake. |
| A3 | média | Painel: `placeholderData` de outra busca mostra o vazio errado (ou a lista inteira como resultado). | Placeholder só quando a busca é a mesma (troca de página); sem placeholder, nenhum dos dois vazios. |
| A4 | média | Painel: `jaComecou` velho (agenda aberta desde antes do horário) esconde o "Marcar falta" e mostra o "Cancelar". | Visibilidade também pelo relógio do aparelho (`jaComecou` ∨ início ≤ agora); o servidor segue decidindo (409). |
| A5 | média/baixa | Erro da mutação de falta deixa o botão velho. | `onError` invalida em `RESERVA_NAO_COMECOU`/`RESERVA_NAO_CONFIRMADA`/`RESERVA_NOT_FOUND`, como o cancelar. |
| A6 | baixa/média | Fixtures sem `faltaEm`/`faltas` dão `falta: true` ou `NaN`. | `r.faltaEm instanceof Date`; atualizar as fixtures existentes (api, contracts, painel). |
| A7 | baixa | G2d não sai só dos helpers. | Regex de `reservaServico` ausente no arquivo "anota"; `data` não literal = problema (fail-closed). |
| A8 | baixa | `filtroDaBusca` citado no gate e não definido. | Nome fixado na D5. |
| A9 | baixa | Telefone casa com dígitos de qualquer termo misto ("ana 2024"). | Predicado do telefone só quando o termo tem só dígitos, espaço e `()+-.` |
| A10 | baixa | Rotas de reserva não validam a saída. | `MarcarFaltaService` devolve `ReservaPainel.parse(...)`. |
| A11 | baixa | Selos no cartão da agenda espremem o nome; cor do selo igual à de "Realizada"; 4 contadores a 320 px; `maxLength`; `isPending`; página 1 junto com o termo; mapeamento `AgendaPage`/`AtendimentoBloco`. | "Falta" substitui o "Pago" e esmaece o cartão; selo âmbar; `grid-cols-2 sm:grid-cols-4`; `maxLength`; botão desabilitado ao gravar; termo e página no mesmo callback; T-P4 cita os dois arquivos. |
| A12 | baixa | Docs: comentário do `ClienteResumo`, cabeçalho do `ocupacao.gate`, `apps/api/CLAUDE.md`. | Na T-D1. |

## Riscos aceitos (abaixo de média — regra do congelamento)
- Busca sem rate-limit (custo no próprio tenant, R4); `reservaId` sem validação de formato (como cancelar/reagendar).
- Erro zod/Prisma no log sem o termo (consulta parametrizada).
- Os demais itens baixos do `invariantes-guard.md` viraram casos de teste nas tarefas, não itens de roadmap.
