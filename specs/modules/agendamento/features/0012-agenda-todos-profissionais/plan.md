# Plano — [0012] Agenda do painel: ver TODOS os profissionais (timeline multi-coluna)

## Design técnico

Mudança **client-side no `apps/painel`**. Sem api, sem contrato, sem `@aurea/ui`. Três
peças:

### 1. `hooks/useReservas.ts` — destravar a janela sem profissional
Hoje `enabled: !!params.profissionalId`. Como o backend já lista **todos** quando
`profissionalId` é ausente, trocar por:
```ts
enabled: !!(params.de && params.ate)
```
A `queryKey` já inclui `params.profissionalId ?? null` — o cache separa "todos" de cada
profissional automaticamente. Nenhuma outra mudança no hook.

### 2. `AgendaPage.tsx` — estado "Todos" + agrupamento em colunas
- **Estado do seletor:** sentinela `"TODOS"`. `profId: string | null` → `profId: string`
  onde `"TODOS"` é o default. O `<select>` ganha `<option value="TODOS">Todos os
  profissionais</option>` no topo, seguido de cada profissional. Default inicial = `"TODOS"`
  (item #7). Passa `profissionalId: profId === "TODOS" ? undefined : profId` ao
  `useReservas`.
- **Colunas:** derivar de `reservas.data` a lista de atendimentos do dia (mesma extração
  atual, `AgendaPage.tsx:98-116`), mas **sem** o filtro `item.profissional.id !==
  profSelecionado` quando "Todos". Agrupar **por item** (`item.profissional.id`) →
  `ColunaAgenda[]`: `{ profissionalId, profissionalNome, atendimentos: AtendimentoBloco[] }`.
  O nome vem do próprio item (`item.profissional.nome`), robusto a profissional removido.
  Ordenar colunas pela ordem de `profissionais.data` via `indexOf(id)`; **id fora da lista**
  (`indexOf === -1`, ex.: hard-delete com reserva histórica) vai para o **fim** (desempate
  por nome), sem coluna órfã. Em "um profissional", a lista tem exatamente 1 coluna (ou 0 se
  ele não tem atendimento no dia).
  - **Carrinho multi-profissional (0009):** como o agrupamento é por item, uma reserva com
    itens de profissionais diferentes se espalha por colunas — esperado. `onSelecionar`
    continua recebendo `reservaId` e o `ReservaDetalheSheet` mostra a reserva inteira (sem
    mudança). Inativos com atendimento entram como coluna/opção (decisão v1 da spec).
- **Eixo/fundo de expediente:**
  - "Um profissional": mantém o expediente efetivo dele (geral vs específico), como hoje.
  - "Todos": `turnos` de fundo = expediente **geral** (`useExpedienteGeral`, já no arquivo);
    o eixo de horas final é união(geral, todos os atendimentos) — computado dentro da
    `AgendaCalendario` (que já faz união de marcos).
- **Faixa de dias (`diasFaixa`):** o `Set` de dias "com atendimento" deixa de filtrar por
  `profSelecionado` quando "Todos" (marca se **qualquer** profissional tem item no dia).
- **Cor por profissional:** helper `corDoProfissional(id): string` (classe de acento
  Tailwind estática) em `src/lib/coresProfissional.ts` — hash simples do id → índice numa
  **lista fixa** de classes (`border-l-*`/`text-*`). Passada para a coluna/bloco.

### 3. `AgendaCalendario.tsx` — de 1 coluna para N colunas
- **Props novas:** troca `atendimentos: AtendimentoBloco[]` por
  `colunas: ColunaAgenda[]` (cada uma com `profissionalId`, `profissionalNome`, `acento`,
  `atendimentos`). Mantém `turnos: Turno[]` (fundo/eixo) e `onSelecionar`.
- **Geometria:** o cálculo de `inicio/fim/horas` passa a varrer os marcos de **todas** as
  colunas + `turnos` (união) — mesma fórmula por minuto (`AgendaCalendario.tsx:38-53`),
  só que sobre o `flatMap` das colunas.
- **Layout:** régua de horas (`w-9`) à esquerda **sticky**; à direita, um contêiner
  `flex overflow-x-auto` com uma coluna por profissional (`min-w-[8rem]` no mobile,
  `flex-1` quando cabe). Cada coluna: cabeçalho fino com o **nome** do profissional
  (truncado) + as linhas de hora + faixa de expediente de fundo + os blocos de atendimento
  daquela coluna (posicionados pela mesma `pct(min)`), com o **acento de cor** da coluna no
  `border-l`. Cabeçalho só aparece quando há **>1 coluna** (em 1 profissional, sem cabeçalho
  — preserva o visual atual).
- **Vazio:** se nenhuma coluna tem atendimento, mantém a mensagem "Nenhum atendimento neste
  dia.".

## Mudanças no contrato (@aurea/contracts)

**Nenhuma.** `ReservaPainel.itens[].profissional = { id, nome }` já basta para rotular e
colorir. A cor é derivada do `id` no front (sem persistência, sem novo campo). Confirmado
em `packages/contracts/src/modules/agendamento/index.ts:537`.

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | A consulta sem `profissionalId` continua presa ao tenant do usuário autenticado; o serviço filtra `tenantId` na reserva e no `itens.some`. Nenhuma mudança de backend. | `ListarReservasPainelService.ts:39-50`; tenant de `req.tenant.id` via `withTenant`; painel nunca envia tenant/prof de terceiros |
| Entitlement | Rota `GET /reservas` já sob `ensureEntitlement("agendamento")`; nenhuma rota nova. | `apps/api/src/modules/agendamento/routes.ts` (grupo privado do módulo) |
| Superfície pública endurecida | N/A — feature 100% em superfície **privada**; nenhuma rota pública tocada; nenhum dado novo exposto (prof `{id,nome}` já retornado). | `contracts/.../agendamento/index.ts:537`; sem alteração em `publicRoutes.ts` |

## Verificação de premissas

| Premissa | Verificação | Status |
|----------|-------------|--------|
| O endpoint aceita listar reservas **sem** `profissionalId` (= todos) | `ListarReservasPainelQuery.profissionalId` é `.optional()` (`contracts/.../index.ts:581`); serviço usa `...(profissionalId ? { profissionalId } : {})` (`ListarReservasPainelService.ts:47`); rota passa `q.profissionalId` (undefined quando ausente, `routes.ts:286`) | ✅ |
| Cada item traz o profissional (id+nome) para colunas/rótulo | `ReservaPainel.itens[].profissional = { id: uuid, nome }` (`contracts/.../index.ts:537`) | ✅ |
| `useReservas` pode habilitar sem profissional | `enabled` é a única trava; `queryKey` já usa `profissionalId ?? null` (`hooks/useReservas.ts:20-27`) | ✅ |
| O `SeletorDia` reusado suporta a marcação por "qualquer profissional" | `DiaSelecionavel.marcado` é presentacional; a lógica de marcação é do consumidor (`AgendaPage`), não do componente (`packages/ui/src/seletor-dia.tsx:17`) | ✅ |
| Expediente geral disponível no client para o fundo em "Todos" | `useExpedienteGeral()` já importado e usado em `AgendaPage.tsx:85` | ✅ |
| Classe de cor por profissional precisa ser estática p/ o Tailwind gerar | Padrão confirmado no `Button` (classes literais); helper usará lista fixa de classes (`packages/ui/src/button.tsx`) | ✅ (restrição de implementação) |

Nenhuma premissa ❌ — feature client-side sobre superfície já existente.

## Arquivos por app (criar/alterar)

### api
Nenhum.

### contracts
Nenhum.

### painel
- **Alterar** `src/hooks/useReservas.ts` — `enabled: !!(params.de && params.ate)`.
- **Alterar** `src/pages/agendamento/AgendaPage.tsx` — seletor "Todos" + default; passar
  `profissionalId` condicional; montar `ColunaAgenda[]`; marcação da faixa por qualquer
  profissional; escolher fundo (geral em "Todos", efetivo em "um").
- **Alterar** `src/components/AgendaCalendario.tsx` — props `colunas` + render multi-coluna
  com régua compartilhada e cabeçalho por coluna; N=1 = visual atual.
- **Criar** `src/lib/coresProfissional.ts` — `corDoProfissional(id)` → classe de acento de
  uma lista fixa (hash determinístico). Com teste unitário simples (determinismo/estabilidade).

### agendar
Nenhum.

## Ordem de execução

contracts (—) → api (—) → **painel**: `useReservas` → `coresProfissional` →
`AgendaCalendario` (multi-coluna) → `AgendaPage` (integra tudo). Sem etapa de backend.

## Riscos / rollback

- **Rollback trivial:** mudança isolada no painel; reverter os 3–4 arquivos restaura a
  visão por profissional. Nenhuma migração, nenhum contrato, nenhum estado persistido.
- **Regressão do caso 1 profissional:** mitigada mantendo `N=1` como caminho visual atual
  (sem cabeçalho de coluna, expediente efetivo do profissional). Validar no fluxo manual.
- **Fundo de expediente aproximado em "Todos"** (expediente geral, não o específico de cada
  um): documentado; não recorta atendimentos (o eixo é união com os atendimentos reais).
- **Legibilidade com muitas colunas no mobile:** scroll horizontal + largura mínima;
  validar no fluxo manual e ajustar `min-w` se preciso.
