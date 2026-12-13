# invariantes-guard — [0018] O servidor confere a sessão em que a aba acredita

- Data: 2026-09-24. Alvo: plano, antes de implementar. Leitor independente.

| Invariante | 1ª rodada | Depois do ajuste |
|---|---|---|
| 1 — Isolamento | **NO-GO** | GO com ajustes (AJ-1 e AJ-2 incorporados) |
| 2 — Entitlement | GO | GO |
| 3 — Superfície pública | GO | GO |

## Invariante 1 — o que se sustentava

- O header só pode fazer a api **recusar**. O tenant continua vindo de `req.user`, pela linha do
  banco (`ensureAuthenticated.ts:112-116`).
- Toda rota privada do assinante passa pelo `ensureAuthenticated`: `core/auth/routes.ts:98`,
  `subscriptions/routes.ts:58,76,84,109`, `tenants/routes.ts:23,38` e o router do módulo
  (`agendamento/routes.ts:82-86`). Anônimas: `/auth/*` (menos `/me`), `/onboarding`, `/public`.
  O admin tem portão próprio.
- Nenhuma requisição à api sai do painel por fora da instância `api`: o `window.location.assign`
  de `AssinaturaPage.tsx:246` vai para o Stripe; o logo é URL pública; o `fetch` de
  `useFeriados.ts:16` vai para a BrasilAPI; não há `<form action>` nem link para a api.
- Requisições encadeadas não furam: uma troca no meio da 1ª faz a época rejeitar a resposta
  (`RespostaDeOutraSessao`), e a corrente para. Entre duas requisições só há microtasks.

## Invariante 1 — a violação (NO-GO)

**A janela do cache ao commit.** O D4 original lia `AUTH_ME` ao carimbar.

1. Aba 1 mostra A, com a Configuração preenchida. Na aba 2, B entra: o cookie passa a ser B.
2. A mensagem chega na aba 1: `trocarSessao` faz `subirEpoca` (época, limpeza, `setGeracao`) e
   `setQueryData(AUTH_ME, B)`, tudo síncrono na task da mensagem.
3. O `setGeracao` fora de evento do React (React 18, `painel/package.json:29`) renderiza numa
   task seguinte. Um clique já na fila roda antes, nos handlers da árvore de A.
4. `salvar.mutate(valores de A)`: o interceptor lê `AUTH_ME` = B → `x-aurea-sessao: B`, na época
   nova (a resposta também não seria descartada).
5. A api vê header B e cookie B: `PUT /modules/agendamento/config` grava **os valores de A no
   tenant de B**. O mesmo em `POST /servicos`, na Personalização e no checkout.

A mesma janela existe em `buscarSessao` (caminho b). É a ordem de grandeza da janela (a), que a
spec dizia fechar por construção.

## Ajustes

- **AJ-1** — o carimbo lê a **sessão na tela**, gravada no commit por um `useLayoutEffect`, e não o
  cache. *Incorporado como D4 do plano, sem o sentinela sugerido (ver `critique.md`, "Decisão sobre
  a sugestão de sentinela").* Travado por P4 e G-p4.
- **AJ-2** — desvinculação condicional (`if (vinculado === qc) vinculado = null`), para uma limpeza
  velha não apagar o vínculo novo. *Incorporado; e o carimbo deixou de depender do vínculo, então
  a falta dele não faz a aba mandar requisições sem header.* P11.

## Fora de escopo (existiam antes, o plano não diz fechar)

- `POST /auth/logout` de outra sessão: declarado na spec, vai para o roadmap.
- Mutação pausada offline (`networkMode: "online"`), que sai depois com o header do momento em
  que sai: R5 da spec, vai para o roadmap.

## Invariante 2 — GO

A conferência mora no fim do `ensureAuthenticated`; a cadeia do módulo continua `ensureAuthenticated
→ withTenant → ensureEntitlement`. Nenhuma rota nova, nenhuma ordem muda, e um `409` não consulta
assinatura (H4/H10). A variante isenta só no `/me`, que não é rota de módulo (G-api1).

## Invariante 3 — GO

Nenhuma rota pública muda. O CORS reflete o header no preflight (H11), sem mudar o `maxAge`. O
header não é credencial. O `409` não carrega `id` de ninguém (H12), a mensagem é neutra e o valor
não vai para log. O `agendar` e `/public/:tenantSlug` não passam pela conferência.
