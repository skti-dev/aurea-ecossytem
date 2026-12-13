# Plano — [0049] Atendimento simultâneo pelo link (flag por estabelecimento)

## Design técnico

**Uma regra, escrita uma vez.** Hoje a mesma pergunta ("estes dois atendimentos conflitam?") é respondida em quatro
lugares: `CriarHoldService.ts:178-190` e `ReagendarItemService.ts:141-152` (api, por `intervalosSobrepoem` de
`motor/tempo.ts`), `agendar/src/lib/carrinho.ts` (`itemQueColide`) e `painel/src/lib/reagendar.ts`
(`outroItemQueColide`). A 0049 acrescenta uma condição a essa pergunta. Para os quatro não divergirem, a regra vira uma
função pura no contrato, ao lado de `faixasSobrepostas` (`contracts/.../index.ts:176`):

```ts
/** 0049 — dois atendimentos do MESMO cliente (carrinho ou reserva) conflitam? Semiaberto: encostar não conflita. */
export function atendimentosConflitam(
  a: { inicioMs: number; fimMs: number; profissionalId: string },
  b: { inicioMs: number; fimMs: number; profissionalId: string },
  permiteSimultaneo: boolean
): boolean {
  const sobrepoem = a.inicioMs < b.fimMs && b.inicioMs < a.fimMs;
  if (!sobrepoem) return false;
  return !permiteSimultaneo || a.profissionalId === b.profissionalId;
}
```

Os quatro lados passam a chamá-la: o servidor com a opção da config lida na hora; o painel com a config do
`useAgendamentoConfig`; o agendar com a personalização pública.

**api**

1. `AgendamentoConfig.permiteAtendimentoSimultaneo Boolean @default(false)` + migration
   `*_0049_atendimento_simultaneo` (`ALTER TABLE … ADD COLUMN … NOT NULL DEFAULT false`). Aditiva: linhas antigas
   ficam `false` (= 0022), sem backfill.
2. `configSelect` (`services/selects.ts:111-125`) ganha o campo. `AtualizarConfigService` já grava `...dados` do
   `AgendamentoConfigInput` (`AtualizarConfigService.ts:26-27`), então o `PUT /config` passa a salvar sem mudança no
   serviço. `ObterConfigService` devolve o default do contrato quando não há linha.
3. `CriarHoldService`: o laço da linha 178 troca `intervalosSobrepoem(...)` por
   `atendimentosConflitam(x, y, config.permiteAtendimentoSimultaneo)` (a `config` já é lida na linha 101). Mesmo código e
   mensagem (`409 CARRINHO_CONFLITANTE`). O comentário de 0022 ganha a exceção da 0049.
4. `ReagendarItemService.moverItem`: a leitura da config (hoje na linha 154, depois do conflito) **sobe** para antes da
   checagem, e o `some` da linha 141 usa `atendimentosConflitam` com `{ profissionalId: item.profissionalId }` e
   `outro.profissionalId` (os dois de `reserva.itens`, lida por `{ id: reservaId, tenantId }`). Custa uma leitura a mais
   antes do `409` (a config é lida de qualquer jeito no caminho feliz). Mesmo código e mensagem.
5. `ObterPersonalizacaoPublicaService`: um terceiro `findUnique` no `Promise.all` —
   `agendamentoConfig.findUnique({ where: { tenantId }, select: { permiteAtendimentoSimultaneo: true } })` — e devolve
   `permiteAtendimentoSimultaneo: cfg?.permiteAtendimentoSimultaneo ?? false`. Não usa o `ObterConfigService` (traria a
   config inteira para um serviço público; o `select` de um campo é a exposição mínima no próprio acesso).

**painel**

6. `ConfigPage`: a caixa nova logo depois da do serviço repetido (`ConfigPage.tsx:448-462`), mesmo `Campo`, e a linha no
   diff do modal (`:86-91`), rótulo "Atendimentos ao mesmo tempo". Os defaults do form vêm do contrato.
7. `lib/reagendar.ts`: `outroItemQueColide` e `decorarHorariosReagendar` recebem `permiteSimultaneo` e comparam por
   `atendimentosConflitam` (o item carrega `profissional.id`, `ItemReservaPainel`, `contracts index.ts:905`).
   `ReagendarPicker` lê `useAgendamentoConfig()` (o `GET /config` não tem `ensurePapel`, `routes.ts:337` — a equipe
   alcança). **Enquanto a config carrega, `permiteSimultaneo = false`** (o lado mais estrito: apaga a mais, nunca oferece o
   que o servidor recusaria).

**agendar**

8. `PERSONALIZACAO_PADRAO` (`contexts/PersonalizacaoContext.tsx:10`) ganha `permiteAtendimentoSimultaneo: false`.
9. `lib/carrinho.ts`: `itemQueColide(horario, itens, permiteSimultaneo)`, com `horario` e itens carregando
   `profissional.id`; compara por `atendimentosConflitam` (instantes por `Date.parse`, como hoje).
10. `AgendarPage`: lê `usePersonalizacaoTenant().permiteAtendimentoSimultaneo` e passa à `itemQueColide` nos dois
    lugares (`horariosDoDia`, linha ~204, com o `profissional` do passo; `adicionarItem`, linha ~256). O lembrete (C1 da
    0022) não muda.

### Ajustes da validação (spec-critique + invariantes-guard, 2026-11-12)

Valem sobre os itens acima; onde divergem, vale isto.

- **AJ-1 (hold, A1 do guard) — id do profissional canônico.** A 0049 é a primeira regra que decide pela igualdade de
  string entre dois `profissionalId` do carrinho (`ABC…` e `abc…` passariam como "diferentes" e dariam overbooking do
  mesmo profissional, se o banco achasse os dois). Hoje o banco não acha (coluna `TEXT`, `404` no motor), mas a garantia
  é implícita. O hold **canoniza** `profissionalId` em minúsculas ao montar `resolvidos` (e a chave NX usa o canônico),
  com comentário na regra; e teste de trava: opção ligada + mesmo uuid em caixa diferente ⇒ nunca `201`.
- **AJ-2 (reagendar) — mesmo profissional antes da config.** O `409` contra item do **mesmo** profissional sai antes de
  ler a config (preserva `reagendarItem.spec.ts:279-295`, "sem config, motor nem trava", no caso do mesmo profissional).
  Só quando a sobreposição é com **outro** profissional a config é lida e decide. O comentário de
  `ReagendarItemService.ts:135-140` é reescrito. A asserção `not.toHaveBeenCalled` do caso de outro profissional muda
  (passa a ler a config), e o teste diz por quê.
- **AJ-3 (api, testes que quebram) — fakes da personalização.** `personalizacao.http.spec.ts:13-19` e
  `personalizacao.spec.ts:111-121` ganham `agendamentoConfig: { findUnique }` no fake e a chave nova nas listas de
  chaves exatas (`:58-68`, `:132-142`). Sem linha de config ⇒ `false`.
- **AJ-4 (api, A2 do guard)** — teste: item com profissional de outro tenant e opção ligada ⇒ `404`, sem chamada ao
  `HoldStore` e sem teto incrementado.
- **AJ-5 (painel) — o form não usa os defaults do contrato.** `useForm` sem resolver, valores por `reset(camposGerais(config))`
  e `obterConfig` é cast, não parse (`ConfigPage.tsx:156-219`, `lib/api/agendamento.ts:144`). `camposGerais` normaliza
  `permiteAtendimentoSimultaneo ?? false` (como os avisos da 0032), com caso novo em `configPage.campos.spec.ts`; senão o
  diff mostraria "Não → Não".
- **AJ-6 (painel) — parâmetro obrigatório.** `outroItemQueColide` e `decorarHorariosReagendar` recebem
  `permiteSimultaneo` **sem default** (o TypeScript aponta os 2 usos do `ReagendarPicker`); os genéricos ganham
  `profissional: { id }`; o fixture `item()` do `reagendar.spec.ts` aceita o id do profissional.
- **AJ-7 (agendar)** — `useMemo` do `horariosDoDia` com `profissional` e a opção nas dependências; a opção lida com
  `=== true` (o `obterPersonalizacao` não faz parse: resposta sem o campo vira o lado estrito); os comentários de
  `AgendarPage.tsx:198-199`, `lib/carrinho.ts:17` e `lib/format.ts:77` acompanham a regra nova.

## Mudanças no contrato (@aurea/contracts)

- `AgendamentoConfigInput` (`index.ts:~320`): `permiteAtendimentoSimultaneo: z.boolean().default(false)`, com docstring
  (0049; mesmo profissional nunca; lida na hora). Entra também na config devolvida (que estende a entrada).
- `PersonalizacaoPublica` (`index.ts:867`): `.extend({ nome, permiteAtendimentoSimultaneo: z.boolean() })`; o docstring
  diz que é a única regra de funcionamento exposta, de propósito (R-4 da spec).
- `atendimentosConflitam` exportada, com teste no `expediente.spec.ts` ou num `carrinho.spec.ts` novo do contrato.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | A opção é coluna da `AgendamentoConfig` (PK `tenantId`). Privado: `ObterConfigService`/`AtualizarConfigService` com `req.tenant!.id` do usuário (`routes.ts:337-350`). Público: personalização com `{ tenantId }` do slug (`publicRoutes.ts:107-112`). Hold: `config` pelo tenant do slug (`CriarHoldService.ts:101`); profissional de cada item conferido pelo motor com `{ id, tenantId }` (`CalcularSlotsService.ts:102-108`) e `profissionalServico` com `tenantId` (`:138`) **depois** do conflito — o conflito só compara ids e recusa, nunca lê por eles. Reagendar: profissionais de `reserva.itens`, lida por `{ id, tenantId }` (`ReagendarItemService.ts:107-110`). | Sem modelo novo; `select` de um campo na pública. Teste: a personalização pública de A não reflete a opção de B. |
| Entitlement | Nenhuma rota nova. `GET/PUT /config` no roteador privado atrás de `ensureEntitlement`; personalização e hold com `comEntitlement` (`publicRoutes.ts:107`, hold). Não é recurso de plano (P5): nada de `portaoRecurso`, e o `recursos.gate` não muda. | `publicRoutes.gate.spec.ts` sem mudança na lista. |
| Superfície pública endurecida | O hold mantém validação zod, tetos e rate-limit (0036); a regra só deixa de recusar sobreposição **entre profissionais diferentes** quando o lojista ligou. Cada item continua revalidado pelo motor (expediente, bloqueio, ocupação real) e gravado sob `garantirOcupacaoLivre` por (tenant, profissional) — ocupação real nunca sobrepõe (0034). Exposição: um booleano a mais na personalização; teste de chaves exatas da resposta pública. | Teste HTTP do hold com/sem a opção; teste das chaves da personalização pública. |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| A config já é lida no hold antes da checagem do carrinho | ✅ | `CriarHoldService.ts:101` |
| O `PUT /config` grava qualquer campo do `AgendamentoConfigInput` sem listar campo a campo | ✅ | `AtualizarConfigService.ts:26-27` (`...dados`) — conferir no T de api que não há `pick` antes |
| Itens da reserva no painel trazem o id do profissional | ✅ | `ItemReservaPainel.profissional: { id, nome }` (`contracts index.ts:905`) |
| O carrinho do agendar guarda o profissional de cada item (não há "qualquer profissional") | ✅ | `ItemCarrinho.profissional: ProfissionalPublico` (`AgendarPage.tsx:85-87`); nenhum "qualquer" no fluxo |
| A equipe (não dono) lê `GET /config` (o `ReagendarPicker` é usado pela equipe) | ✅ | `routes.ts:337` sem `ensurePapel` |
| O agendar tem a personalização em contexto no `AgendarPage` | ✅ | `usePersonalizacaoTenant` (`PersonalizacaoContext.tsx:26`), provido pelo `TemaTenant` |
| Dois itens sobrepostos de profissionais diferentes passam pela trava e pela confirmação | ✅ | Trava e releitura por (tenant, **profissional**) — `ocupacao.ts`; chave do hold `hold:${tenantId}:${profissionalId}:${inicioMs}` (`CriarHoldService.ts:168`) |
| Nada depois do hold assume itens sequenciais (lembrete, e-mails, área de clientes, agenda) | ✅ | Lembrete ancorado no item mais cedo (0006); e-mails listam itens; agenda por profissional. Conferir no T6 da api os testes de notificação com itens simultâneos |

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts` — campo na config, campo na `PersonalizacaoPublica`,
  `atendimentosConflitam`.
- `packages/contracts/src/modules/agendamento/carrinho.spec.ts` (novo) — a tabela da regra.

### api
- `prisma/schema.prisma` + `prisma/migrations/20261112180000_0049_atendimento_simultaneo/migration.sql`.
- `services/selects.ts` (`configSelect`).
- `services/reservas/CriarHoldService.ts`, `services/reservas/ReagendarItemService.ts`.
- `services/personalizacao/ObterPersonalizacaoPublicaService.ts`.
- Testes: `hold.spec.ts`, `reagendarItem.spec.ts`, `personalizacao.spec.ts`, `config.http.spec.ts`,
  `reservas.http.spec.ts` (ou `superficie.http.spec.ts`) para o HTTP do hold com a opção ligada.

### painel
- `pages/agendamento/ConfigPage.tsx`, `lib/reagendar.ts` (+ `lib/reagendar.spec.ts`), `components/ReagendarPicker.tsx`.

### agendar
- `contexts/PersonalizacaoContext.tsx`, `lib/carrinho.ts` (+ `lib/carrinho.spec.ts`), `pages/AgendarPage.tsx`.

## Ordem de execução

contracts (campo + função + teste; `pnpm --filter @aurea/contracts build`) → api (migration, select, hold, reagendar,
personalização, testes) → painel e agendar (independentes entre si) → docs (context-map/glossário se couber, roadmap #94
▶ → ✅ no fechamento, `deploy.md` com a migration).

## Riscos / rollback

- Riscos de produto: R-1 a R-4 da spec (aceitos).
- **Rollback:** a migration é aditiva (coluna com default). Reverter o código deixa a coluna órfã e inofensiva; as
  reservas sobrepostas já gravadas continuam válidas (P4) — a 0022 nunca reconfere reserva antiga, só o carrinho e o
  reagendar.
- **Deploy:** só a migration (`prisma migrate deploy`); sem env, sem passo no Stripe. Linha no `deploy.md`.
