# Invariantes-guard — [0048] Repaginação do painel e fundos novos

- Alvo: `spec.md`, `plan.md` e `tasks.md` revisados depois da crítica da rodada 1, antes de implementar.
- Data: 2026-11-16.
- Método: tentei montar um cenário concreto de violação para cada invariante, olhando o código atual.

## 1. Isolamento por tenant — **GO**

A feature não cria rota, consulta, modelo nem coluna. O que entra são leituras que o painel já faz:

| Leitura | Como resolve o tenant | Evidência |
|---|---|---|
| `GET /estabelecimento` (nome no cabeçalho) | `ensureAuthenticated, withTenant`; serviço por `req.tenant!.id` | `apps/api/src/core/tenants/routes.ts:27-30` |
| `GET /agendamento/personalizacao` (logo no cabeçalho) | router com `ensureAuthenticated, withTenant, ensureEntitlement` | `apps/api/src/modules/agendamento/routes.ts:134-138`, `:422` |
| `GET /agendamento/config` (`timezone` do "agora") | mesmo router | `routes.ts:339-344` |

Tentativas de violação:

- **Ler o logo ou o nome de outro tenant.** Nenhuma das três rotas recebe tenant por parâmetro, header ou corpo. O
  front não passa identificador nenhum. Não consegui montar um cenário.
- **Cache do TanStack entre sessões.** As chaves `["estabelecimento"]` e `["agendamento","personalizacao"]` não levam
  tenant. Mas a árvore é remontada na troca de sessão (`AuthContext`, `<Fragment key={geracao}>`, travado por
  `sessao.gate.spec.ts`), e o plano não mexe nisso.
- **CSS vars no root depois de sair.** O `CabecalhoPainel` não escreve vars. O `TemaPainel` (já existente) limpa as
  dele no desmonte.

## 2. Entitlement — **GO**

- Nenhum recurso de módulo novo.
- A `personalizacao` e a `config` continuam atrás do `ensureEntitlement("agendamento")` do router (`routes.ts:134-138`).
- O plano **não** acrescenta `enabled` nem desvio que leia dado de módulo sem assinatura.

Tentativas de violação:

- **Ver o "agora", o fuso ou o logo com o módulo vencido.** A requisição responde 402 pelo middleware. O dado não
  chega, e a casca já redireciona para `/assinatura` (R6, comportamento que já existe e não muda).
- **Agenda com o módulo bloqueado.** As abas do módulo somem (`AppLayout.tsx:120-124`) e a rota passa pelo
  `ExigeAssinatura` (`routes.tsx:159`). A agenda continua inacessível.
- **Nota (não é violação):** o R6 é um defeito de **experiência**, não de entitlement. O bloqueio funciona bem até
  demais: manda para o paywall quem só queria ver a Conta. Ele vira item do roadmap (T27).

## 3. Superfície pública endurecida — **GO**

O que muda na pública é só CSS do agendar, desenhado a partir do `iconePreset` que a rota já devolve.

- **Rota, cadeia e resposta não mudam.**
  - O `GET /public/:slug/personalizacao` segue com `rateLimitPublicoLeitura`, `rateLimitPublicoLeituraAgregado`,
    `withTenant` e `comEntitlement` (`apps/api/src/modules/agendamento/publicRoutes.ts:89`, `:107`).
  - Nenhum campo novo é exposto.

Tentativa de violação 1 — **injeção de CSS pelo `iconePreset`**:

- O cenário: alguém grava `iconePreset = "x); background: url(https://evil/…"` direto no banco. A coluna é `String`, e
  o `mapPersonalizacao` só faz um cast (`apps/api/src/modules/agendamento/services/selects.ts:184`).
- Mesmo assim, o valor nunca é interpolado. O `fundoPreset` faz um `switch` contra literais, e o `default` devolve
  `{}` (o plano mantém isso). O `fundoEhCapa` compara com `"ondas"`.
- O T5 testa uma string arbitrária, que precisa dar `{}` e `false`.
- Não há caminho do valor até o CSS.

Tentativa de violação 2 — **injeção de CSS pela cor**:

- As camadas novas usam só `var(--cor-primaria-N, <literal>)`.
- As vars são escritas pelo `varsDaRampa`, que valida `CorHex` antes de qualquer saída (core/0047, C1). Isso não muda.

Tentativa de violação 3 — **requisição a terceiros e rastreio**:

- O grão é um `data:` constante no código.
- As fontes do painel vêm da própria origem (`@fontsource-variable`).
- O logo do agendar é o mesmo `logoUrl` de hoje.
- Nenhuma origem nova no link público.

Tentativa de violação 4 — **vazar dado de sessão na Capa**:

- O bloco "Você entrou como" só muda de lugar: vai para um cartão abaixo da faixa.
- A mesma condição de sessão e o mesmo dado de hoje continuam valendo, travados pelo `minhasReservas.gate.spec.ts`.

## Veredito

| Invariante | Veredito |
|---|---|
| Isolamento por tenant | **GO** |
| Entitlement | **GO** |
| Superfície pública | **GO** |

**GO**, com dois ajustes já incorporados ao plano e às tarefas:

- **T5** testa string arbitrária ⇒ `{}` e `false`.
- **R6** vai para o roadmap como defeito de experiência.

Nenhum cenário plausível de violação.
