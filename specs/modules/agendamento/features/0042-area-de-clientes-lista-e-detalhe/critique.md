# Crítica — [0042] Área de clientes no painel — lista e detalhe

- Data: 2026-11-10 (kickoff)
- Leitores adversariais: api + contracts, painel (independentes). `agendar` não é afetado.
- **Veredito: GO com ajustes** — confiança **alta**. Nenhuma premissa ❌; invariantes garantidas.

## Premissas conferidas
- Tabelas/colunas do SQL sem `@map` (`schema.prisma:374-423`); SQL válido no Postgres (CTE com `GROUP BY r.id`,
  `FILTER`, `array_agg(... ORDER BY)[1]`, `COUNT(*) OVER ()` conta grupos). Rodado só leitura no banco de dev
  (`BEGIN READ ONLY … ROLLBACK`): 3 clientes no `demo`, `total = 3`.
- Prisma 5.22: `$queryRaw(Prisma.sql)` com fragmentos e `Prisma.empty`; `COUNT` volta `BigInt`.
- Portão herdado do `agendamentoRoutes.use(...)` (`routes.ts:96-102`); CSRF só barra cookie sem header
  (`exigeCabecalhoProprio.ts:30-35`); painel manda o header sempre (`lib/api.ts:43`).
- `consumidor.ts` só importa `pagamento.js`: sem ciclo ao usar `EmailConsumidor` no `index.ts`.
- `ReservaPainel` não é `.strict()`; `jaComecou` = `agora >= menor início` (mesma regra do SQL).
- Painel: rotas do módulo dentro de `ExigeAssinatura` (`routes.tsx:147-156`); `Contact` existe no lucide 1.24;
  `BottomSheet` rola conteúdo longo; prefixo `["agendamento","reservas"]` cobre as chaves novas sem colisão;
  nenhum gate do painel quebra (`sessao.gate`, `estabelecimento.gate`).

## Ajustes (aplicados no plan/tasks/spec)
| # | Sev. | Achado | Ajuste |
|---|---|---|---|
| A1 | média | `agora` como `Date` contra `TIMESTAMP(3)` sem fuso: depende do `TimeZone` da sessão do banco. | `(${agora}::timestamptz AT TIME ZONE 'UTC')` num fragmento único; T-A8 confere `SHOW timezone` e a fronteira. |
| A2 | média | Saída estrita (`EmailConsumidor`/`TelefoneE164` na chave) derruba a lista inteira com uma reserva antiga "suja". | Chave da **saída** com strings simples; a **entrada** aceita o que a saída devolve (strings aparadas, com teto). Teste com linha suja. |
| A3 | média | `ocupacao.gate` (G1) trata como escritor o arquivo com `$queryRaw` perto do nome da tabela. | Registrado: o SQL fica em `consultaClientes.ts` (sem `$queryRaw`); `ocupacao.gate` e `cobranca.gate` no DoD. |
| A4 | média | "Ver mais" acumulando páginas em `useState` duplica/mistura com os refetches. | `useInfiniteQuery` sem `pagina` na chave. |
| A5 | baixa | `total = 0` numa página além do fim. | Sem linhas e `pagina > 1`: relê a 1ª linha só para o `total`. |
| A6 | baixa | Desktop do dono: Pagamentos entra no índice 1. | C1 reescrito: no desktop do dono, Agenda · Pagamentos · Clientes. |
| A7 | baixa | `abasMobile.spec.ts` descreve 8 abas. | Atualizar para 9 em T-P5. |
| A8 | baixa | "Última visita" sem ano engana para datas antigas; plurais; vazio por `total`. | `lib/clientes.ts` + testes. |
| A9 | baixa | Itens do detalhe sem `tenantId`; reserva sem item quebra o `min(1)`. | `itens: { where: { tenantId } }` + `itens: { some: { tenantId } }` (também no guard). |
| A10 | baixa | Gate D5 por substring dá falso positivo. | Regex de acessor + nomes de tabela, com positivo/negativo plantados. |

## Riscos aceitos (abaixo de média — regra do congelamento)
- Custo do detalhe (até 500 reservas relidas + ~60 consultas por página) — R1/R4.
- SQL sem teste automatizado contra Postgres real (Prisma mockado); coberto pela T-A8 manual.
- 404 do detalhe usa a mensagem da api via `mensagemErro`.
