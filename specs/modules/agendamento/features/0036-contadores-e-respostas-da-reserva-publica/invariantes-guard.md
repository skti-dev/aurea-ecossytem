# Invariantes-guard — [0036] Contadores e respostas da reserva pública

| Invariante | Veredito (rodada 1) | Depois da rodada 2 |
|------------|---------------------|--------------------|
| 1 — Isolamento por tenant | **GO** | GO |
| 2 — Entitlement | **GO** | GO |
| 3 — Superfície pública | **NO-GO** (A1) | **GO** — A1 decidido: opção (a), /64 + agregado /56; A2–A7 incorporados |

## Sustentou

- `holdsip:<tenantId>:<hash>` montado no servidor; a devolução usa a mesma chave. `liberar` segue compare-and-delete.
- Nenhum middleware antes do portão toca o `HoldStore`: o `503` só nasce no handler, depois do `comEntitlement`.
- Fail-closed: em toda rota a primeira chamada ao Redis vem antes de qualquer escrita.
- Devolução do D2: cada requisição devolve o que somou (`INCRBY`/`DECR` comutam); `OcupacaoIndisponivel`/`EmDisputa`
  nascem antes do `create`; incremento desconhecido não devolve.
- Chave NX que sobra depois da confirmação não é prova indevida (Confirmar/Iniciar exigem `status: "hold"`).
- `/consumidor/entrar` com o Redis fora responde igual para todo e-mail; `/consumidor/codigo` segue sem `await`.

## Achados

- **A1 — ALTA (NO-GO).** Agrupar só por /64 é contornável: o cliente recebe uma **delegação** /56 (comum no residencial)
  ou /48 (tunnelbroker gratuito), e roda por 256 ou 65 536 blocos /64, cada um com 15 slots e 10 criações/min zerados.
  A spec confundia o /64 da LAN com a delegação do cliente. Opções: (a) dois níveis — /64 nos tetos de hoje **e** um
  balde agregado maior; (b) /56 em tudo; (c) aceitar como resíduo. **Decidido (Augusto): (a)**, com /48 e o teto por estabelecimento no roadmap (R2).
- **A2 — MÉDIA.** O resíduo da virada de janela estava subdimensionado: devoluções concorrentes perto do fim da janela
  podem zerar a janela nova (limitado pelo rate-limit de criação); o `DECR` em laço, reenviado na reconexão, desconta duas
  vezes. **Incorporado:** devolução atômica num `EVAL` só, aplicada **só se a janela é a do incremento** (D2).
- **A3 — MÉDIA.** "Os limitadores do núcleo são por usuário/tenant" é falso: login, esqueci/redefinir senha, onboarding,
  confirmação, reenvio e login/desafio do admin são anônimos por `req.ip`. **Incorporado:** texto corrigido; item de
  roadmap (eixo core) para levar a chave agrupada a `shared/`.
- **A4 — BAIXA.** `/onboarding/reenviar` com o Redis fora: `503` com pendente elegível × `202` sem — oráculo (hoje
  500 × 202, pré-existente; o token já foi rotacionado). **Incorporado:** tabela corrigida; roadmap.
- **A5 — BAIXA.** No-local com o Redis fora: `404` imediato para reserva inexistente × `503` para existente sem prova pelo
  hash. Exige um uuid v4 válido de outra pessoa. **Registrado** como resíduo (aceito).
- **A6 — BAIXA.** O `console.error(err)` do `errorHandler` imprime o `command.args` que o ioredis anexa ao `ReplyError`
  (segredo do hold, e-mail na chave `consumidor:entrar:`). **Incorporado:** o handler apaga `command` antes de logar.
- **A7 — BAIXA.** `minhasReservas.http.spec.ts:83` (= CR5). **Incorporado.**
- Nota pré-existente: `consumidor:entrar:<email>` sem tenant (decisão da 0023) — tentativas num tenant gastam o teto do
  e-mail em todos. **Roadmap.**
