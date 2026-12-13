# invariantes-guard — [0049] Repaginação da área administrativa

- Data: 2026-11-17. Alvo: `plan.md` e `tasks.md`, antes de implementar. Leitor independente, sem editar arquivos.

| Invariante | Veredito | Resumo |
|-----------|----------|--------|
| 1. Isolamento por tenant (exceção do admin) | **GO** | Nenhum campo novo nas projeções; copiar só põe na área de transferência o que a tela já mostra; nenhuma requisição nova (o `key={pathname}`, as abas, o spinner, o "/", o `NumeroRolante` e a trilha agrupada foram testados como cenário de linha extra no log e não se sustentam). |
| 2. Entitlement | **GO** | Não se aplica: nenhuma rota de módulo, nenhuma rota nova. |
| 3. Superfície pública endurecida | **GO com ajustes** | Login e desafio iguais. Risco: a validade do desafio passa a morar num pacote compartilhado com o front; um "ajuste do anel" alargaria em silêncio a janela entre senha e segundo fator. |
| Regras do admin (D1, CR4, N4, 16 rotas) | **GO com ajustes** | Prazo do desafio só em `useState`; fontes da própria origem. A guarda nova de `--cor-primaria` seria vazia na prática (só `.ts/.tsx`, não pega `varsDaRampa`, nem aspas simples/crase). |

## Ajustes obrigatórios (todos incorporados)

1. **T3** — teste na api que emite o desafio, decodifica e afirma `exp - iat === 300`, com o número literal.
2. **T13** — guarda de `--cor-primaria` sobre a substring, também em `.css`, proibindo `varsDaRampa`, `VARS_RAMPA` e
   `derivarRampa`, com casos-controle positivos; guarda do `BottomSheet` por identificador.
3. **T11** (recomendado) — nenhum `useQuery`/`prefetchQuery` novo; `removeEventListener` no atalho "/".

Observação aceita: o `FiltroStatus` em rádio dispara uma leitura L1 por opção percorrida com as setas, o mesmo do
`select` no Windows; é intenção de quem opera.
