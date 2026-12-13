# CLAUDE.md — apps/agendar (web pública)

Superfície **pública** do Aurea: a página do link compartilhável onde o **consumidor-final** do
estabelecimento agenda. Mobile-first. Agendar é **anônimo por padrão**; desde a
`agendamento/0023` a pessoa pode, opcionalmente, **entrar por código de e-mail** naquele
estabelecimento (identidade por estabelecimento, sem senha).

## Stack

Igual ao painel (Vite + React + Tailwind + `@aurea/ui` + TanStack Query). O tenant vem do
**slug na URL** (`/:tenantSlug`), enviado no path e no header `x-tenant-slug` (ver
`src/lib/api/agendamento.ts`).

## Sessão do consumidor (0023) — opcional

- A sessão é o cookie **httpOnly** `aurea.consumidor`, gravado pela api com `path` do
  estabelecimento. O JS **nunca** lê a sessão nem guarda "logado" em `localStorage`: quem diz se
  há sessão é `GET /consumidor/sessao`, só por `useSessaoConsumidor` (`hooks/useConsumidor.ts`).
- O cliente usa `withCredentials: true` (`src/lib/api.ts`); sem isso o cookie não viaja.
- Com sessão, o e-mail do formulário vem **travado** (`readOnly`, nunca `disabled`) e a api usa o
  da sessão de qualquer jeito; nome e telefone vêm preenchidos e editáveis.
- O convite "Entrar" some no passo de dados: o hold está correndo ali.
- **"Sair" encerra todos os aparelhos** daquele consumidor naquele estabelecimento (0024, C14) e
  confirma antes (`lib/sairTodos.ts`).
- **"Excluir minha conta"** (0041, #109) fica no rodapé de Minhas reservas, confirma antes
  (`lib/excluirConta.ts`, destrutivo) e, ao contrário do Sair, só limpa o estado local no **sucesso**
  (e no `401`): falhou, a conta ainda existe. Excluída, a tela vira "Sua conta foi excluída." As
  reservas ficam.
- ⚠️ Dev misto não leva o cookie: `agendar` em `localhost` com `VITE_API_URL` apontando para o
  túnel são sites diferentes, e um cookie `SameSite=Lax` não viaja em XHR. Use os dois locais ou
  os dois no túnel.

## Minhas reservas (0024)

- Tela `/:tenantSlug/minhas-reservas` (`MinhasReservasPage`): próximas e anteriores (12 meses),
  "Ver mais" de 20 em 20. O link fica na faixa "Você entrou como…" e **só aparece sem carrinho e
  sem hold** (navegar desmonta a página, e os dois vivem em `useState`).
- A lista **não** traz token, nome, telefone nem e-mail: tocar num item troca o `id` pelo token
  (`abrirMinhaReserva`) e abre a tela da reserva que já existe, onde se cancela.
- `402` vira a tela `AgendamentoIndisponivel`, nunca "Entre para ver". O cache da lista tem o
  e-mail do dono na chave e sai no Sair, no Entrar e no `401` (`limparDadosDoConsumidor`).
- Travado por `src/minhasReservas.gate.spec.ts`.

## Cuidados (INVARIANTE 3 — superfície pública)

- **Nunca** exponha dados de outro tenant nem dados sensíveis do estabelecimento além
  do necessário para agendar (serviços, horários disponíveis).
- Toda submissão com corpo passa pelo **schema de `@aurea/contracts`** no cliente, **por
  construção** em `src/lib/api/` (`XInput.parse(input)`; nenhuma escrita fora dali — travado
  por `src/submissoes.gate.spec.ts`), e a tela traduz o primeiro erro **por campo**
  (`lib/validarDadosConsumidor.ts`; o form usa `noValidate` para a mensagem ser a nossa). O
  servidor faz o mesmo `parse` e é a **barreira real**: o cliente é UX, não segurança.
- Todo segmento de path que não é constante vai com `encodeURIComponent` (o `token` vem da URL).
- Assuma **rate-limit e anti-abuso** no backend; o front deve tratar erros 429/4xx com
  mensagens claras.
- Coleta mínima do consumidor-final: nome + contato (e-mail/telefone) para confirmação
  e lembrete (WhatsApp/e-mail). Com sessão, os dois últimos são lembrados — só para o dono da
  sessão, nunca em rota anônima.
- PT-BR em toda a UI.

## Comandos

```bash
pnpm --filter @aurea/agendar dev        # http://localhost:5174
pnpm --filter @aurea/agendar build
```
