# Plano — [0010] Polish de UX: confirmações destrutivas e layout de botões

## Design técnico

Três mudanças de front, mais uma promoção de infra de UI. Nenhuma toca api/contracts.

### 0. Promover confirmação para `packages/ui` (habilitador de #5)
Mover, sem alterar comportamento:
- `apps/painel/src/components/BottomSheet.tsx` → `packages/ui/src/bottom-sheet.tsx`
- `apps/painel/src/contexts/ConfirmContext.tsx` → `packages/ui/src/confirm.tsx`
  (exporta `ConfirmProvider` + `useConfirm`).
Exportar ambos em `packages/ui/src/index.ts`. `BottomSheet` já depende só de React; o
`Confirm` usa `Button` — que é do próprio pacote, então sem dependência externa nova.
Atualizar o painel para importar de `@aurea/ui` (remove os arquivos locais) e garantir que
não há outro consumidor dos caminhos antigos (grep `BottomSheet`, `ConfirmContext`,
`useConfirm`).

### 1. #4 — largura dos botões (agendar)
Em `apps/agendar/src/pages/ReservaTokenPage.tsx`, no componente interno `Compartilhar`
(~linha 157): o container hoje é `flex flex-wrap gap-2` (row → largura por conteúdo). Trocar
para empilhar full-width igual ao "Cancelar reserva" — usar coluna (`flex flex-col gap-2`)
e dar `className="w-full"` (ou `size="lg"` + `w-full`) aos botões "Compartilhar"/"Copiar
link", espelhando o "Cancelar reserva" (`size="lg"`, full-width por stretch). Resultado:
três botões da mesma largura, empilhados. Nenhuma mudança de handler.

### 2. #5 — confirmar cancelamento (agendar)
Em `ReservaTokenPage.tsx`, o `onClick={() => cancelar.mutate()}` (~linha 113) passa a:
```
const confirmar = useConfirm();
async function aoCancelar() {
  const ok = await confirmar({
    titulo: "Cancelar sua reserva?",
    mensagem: "O horário volta a ficar disponível e esta ação não pode ser desfeita.",
    textoConfirmar: "Cancelar reserva",
    textoCancelar: "Voltar",
    perigo: true,
  });
  if (!ok) return;
  cancelar.mutate();
}
```
Botão chama `aoCancelar`. Envolver a árvore do app com `ConfirmProvider` (ver premissas).
Texto PT-BR leigo, inline (padrão do agendar: sem i18n lib).

### 3. #12 — confirmar remoção de logo (painel)
Em `apps/painel/src/pages/agendamento/PersonalizacaoPage.tsx`, `onRemoverLogo` (~linha 214)
passa a confirmar antes de `removerImg.mutate("logo", …)`:
```
const confirmar = useConfirm();
async function onRemoverLogo() {
  const ok = await confirmar({
    titulo: "Remover o logo?",
    mensagem: "A imagem será apagada. Você poderá enviar outra depois.",
    textoConfirmar: "Remover",
    perigo: true,
  });
  if (!ok) return;
  removerImg.mutate("logo", { onSuccess: …, onError: … }); // inalterado
}
```
`useConfirm` importado de `@aurea/ui`; provider já montado no painel.

## Mudanças no contrato (@aurea/contracts)
Nenhuma.

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Nenhuma query/mutação nova; as chamadas reusadas já resolvem tenant por slug (pública) / auth (privada). Confirmação é 100% client-side. | `agendamento.ts:94-104` (cancelar por token, `x-tenant-slug`); `agendamento.ts:117-120` (remover imagem, rota privada) |
| Entitlement | Sem rota nova; guards das rotas reusadas inalterados. | Rotas já existentes do módulo agendamento |
| Superfície pública endurecida | Nenhuma entrada/endpoint/dado novo exposto no agendar. Só um `confirm()` client-side antes de mutation já endurecida. Rate-limit/validação server-side intactos. | `ReservaTokenPage.tsx` (só front); backend inalterado |

## Verificação de premissas
- **`useConfirm` disponível e provider montado no painel** ✅ — já é usado por
  `apps/painel/src/components/ReservaDetalheSheet.tsx:35,42-49`, logo o `ConfirmProvider`
  está no topo da árvore do painel.
- **`ConfirmProvider` montado no agendar** ❓→ a validar em `apps/agendar/src/main.tsx` /
  `App.tsx`; hoje o agendar não usa confirm. Tarefa explícita de adicionar o provider
  (não bloqueante — é adição local).
- **`BottomSheet`/`Confirm` sem dependência externa** ✅ — dependem de React e do `Button`
  de `@aurea/ui`; promoção não cria ciclo.
- **Endpoints reusados existem e são alcançáveis** ✅ — cancelar por token
  (`agendamento.ts:94-104`) e remover imagem (`agendamento.ts:117-120`) já em uso hoje.

## Arquivos por app (criar/alterar)
### api
- (nenhum)

### contracts
- (nenhum)

### ui (packages/ui)
- criar `src/bottom-sheet.tsx` (movido do painel)
- criar `src/confirm.tsx` (`ConfirmProvider` + `useConfirm`, movido do painel)
- alterar `src/index.ts` — exportar os dois

### painel
- alterar `src/pages/agendamento/PersonalizacaoPage.tsx` — confirmar antes de remover logo (#12)
- alterar imports para `@aurea/ui`; remover `src/components/BottomSheet.tsx` e
  `src/contexts/ConfirmContext.tsx` (após migrar todos os consumidores)
- alterar consumidores de `useConfirm`/`BottomSheet` (ex.: `ReservaDetalheSheet.tsx`,
  `main.tsx`/layout onde o provider é montado) para o import novo

### agendar
- alterar `src/pages/ReservaTokenPage.tsx` — layout dos botões (#4) + confirmação no
  cancelar (#5)
- alterar `src/main.tsx`/`App.tsx` — montar `ConfirmProvider`

## Ordem de execução
ui (promover BottomSheet/Confirm + export) → painel (repontar imports + #12) →
agendar (provider + #4 + #5). Sem api/contracts.

## Riscos / rollback
- Regressão puramente visual/UX; sem dados nem contrato. Rollback = reverter o commit.
- Cuidado ao remover os arquivos antigos do painel: migrar **todos** os imports antes
  (grep). Se algum ficar apontando pro caminho antigo, `typecheck` acusa.
