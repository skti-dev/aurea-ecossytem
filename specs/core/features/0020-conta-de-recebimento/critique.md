# Crítica adversarial — [0020] Conta de recebimento

- Data: 2026-09-25 (kickoff do épico #18)
- Método: dois leitores independentes (lado **api** e lado **painel/produto**), com mandato de
  falsificar premissas e decisões citando `arquivo:linha`, mais uma **revalidação** do leitor da api
  sobre a revisão 2.
- **Veredito final: GO com ajustes** — confiança **média-alta**. Os ajustes já estão incorporados
  (revisão 3 do `plan.md`).

## Rodada 1 (sobre a revisão 1)

| Leitor | Veredito |
|---|---|
| api | **NO-GO** (~80%), um bloqueante |
| painel / produto | GO com ajustes (média-alta) |

### Bloqueante

- **B1. Desconexão sem evento prendia o dono para sempre.** A spec prometia que "mesmo sem nenhum
  evento, o estado se corrige na primeira vez que o dono abre a tela". Não se corrigia para a
  **desconexão**. Com o endpoint Connect ausente (o incidente da 0013), o `deauthorized` não chegava,
  a releitura batia em erro de permissão, o fail-open mantinha "ativa", o `POST` devolvia `409
  CONTA_JA_ATIVA`, e não havia saída sem `UPDATE` no banco.
  ➜ Corrigido na revisão 2 (T4.3) e refeito na revisão 3 (ver rodada 2).

### Ajustes (todos incorporados)

| # | Achado | Leitor |
|---|---|---|
| 2 | duas releituras simultâneas se desfaziam sem carimbo de ordem | api |
| 3 | a volta do cadastro caía no cooldown e a tela dizia "atualizado" | api · painel 1 |
| 4 | fail-open só para erro do Stripe (503 sem chave e `ContaDivergenteError` viravam erro na tela) | api |
| 5 | conta **recusada** ficava em "em análise" para sempre | api |
| 6 | o "escritor único" nascia com exceção por arquivo | api |
| 7 | extrair o verificador podia mudar o 503 do Billing sem teste pegar | api |
| 8 | spec e plano divergiam no caminho do webhook | api |
| 9 | as entradas da 18a prometiam uma cobrança que não existe | painel 2 |
| 10 | `IniciarCadastroService` já existe (onboarding 0006) | painel 3 |
| 11 | `409 CONTA_JA_ATIVA` decidido por dado de até 15 min | painel 9 |

Notas incorporadas: concorrência só provável no Postgres (aceites reescritos); timeout no webhook;
chave de idempotência com parâmetros variáveis (`email` saiu); `sem_conta` na criação; lacunas de
arquivo/teste; desvio do `execute()`; `export type`; aviso que sumia ao limpar a URL; card dentro do
formulário; link do Stripe só para o dono; script da fumaça no `package.json`.

## Rodada 2 (revalidação da revisão 2, leitor da api)

**GO com ajustes** (~80%). O B1 estava resolvido e não formava laço. Restavam:

- **Falso positivo irreversível** (o mesmo achado do `invariantes-guard`). A confirmação por
  `GET /v1/account` não prova a permissão de ler contas **conectadas**. O ramo aceitava qualquer erro
  de permissão, e a desconexão era terminal. Uma chave restrita mal configurada desconectaria **todos**
  os lojistas, e o "reconectar" criaria conta nova do zero.
  ➜ Revisão 3:
  - só o código `account_invalid` dispara o ramo;
  - a confirmação é por `accounts.list({ limit: 1 })`, a mesma permissão que falhou;
  - a marca `semAcessoDesde` é **reversível** (a releitura continua e a limpa);
  - a troca de conta exige a ação do dono e uma segunda confirmação.
- `retrieve()` sem id não compila ➜ a chamada saiu.
- `carimboStripe Int` estoura em 2038 ➜ passou a `DateTime`.
- a regra "Billing ignora `event.account`" rodava depois de reivindicar e gravava no ledger do Billing
  ➜ passou para antes.
- o cache `["recebimentos"]` entre sessões ➜ risco 5, tarefa P5.

## Dimensões

- **Produto:** confere. Não é módulo novo: `ModuleKey` só tem `agendamento`, `PlanoCatalog` é por
  `moduleKey`, e `planoAtendeMinimo` não tem uso (D7). O fatiamento 18a (core) / 18b-18c
  (agendamento) se sustenta, e a 18a não entrega valor sozinha. A recomendação de liberá-la junto com
  a 18b está registrada (spec 5b).
- **Direção cross-app:** contracts → api → painel, correta. O contrato é `.strict()`, as datas são
  string e nenhum `acct_` sai.
- **Invariantes:** ver `invariantes-guard.md`.
- **Padrões:**
  - segue o `apps/api/CLAUDE.md`, com o desvio do escritor declarado;
  - segue o `apps/painel/CLAUDE.md`, sem aba nova, com lógica testável em `lib/`;
  - não fere o `sessao.gate.spec.ts`.
- **Escopo:** enxuto. Cadastro embutido, OAuth, Accounts v2 e a conta na área administrativa ficaram
  fora, com item de roadmap.
- **Tasks × plano:** coerentes depois da revisão 3.
- **Riscos / rollback:** migration aditiva, envs opcionais, extração do verificador isolada com a
  suíte da 0005 como rede.

## Riscos abertos (não bloqueiam)

1. **P7, P9, P10 e P15** dependem da conta Stripe do Augusto (Connect ativado, comportamento do
   `account_invalid`). A tarefa A12 confere. Se falharem, o estado exibido denuncia; nada é silencioso.
2. **Accounts v1 × v2:** decisão deliberada, registrada.
3. **A 18a sozinha não gera valor:** a liberação fica com o Augusto (merge em `main`).
