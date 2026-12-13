# Tarefas — [0016] Contato com o consumidor: e-mail obrigatório + WhatsApp manual

> **Branch:** `feat/0016-contato-consumidor`, criada a partir de `staging` em 2026-08-17 (não
> existe `sprint-NN` no repo; `staging` é a branch de integração de fato — todas as specs
> entregues foram mergeadas nela). A sessão do #22/#23 já havia mergeado, então a árvore estava
> limpa.
>
> As duas metades (**A** = e-mail obrigatório, **B** = botão de WhatsApp) são **independentes** —
> podem ser feitas em qualquer ordem, ou por pessoas diferentes.

## contracts (@aurea/contracts) — metade A

- [x] **A1.** Remover `.optional()` de `ConfirmarReservaInput.email` (`index.ts:345`) — critério:
      `ConfirmarReservaInput.safeParse({...sem email})` falha; com e-mail válido, passa.
- [x] **A2.** Atualizar o comentário do bloco (`index.ts:338-341`), que diz "e-mail (opcional)",
      registrando **por que** virou obrigatório (é o destino do único canal automático) — critério:
      quem ler o contrato entende a decisão sem abrir a spec.
- [x] **A3.** Comentar a **assimetria escrita/leitura** em `ReservaPublica.consumidor.email`
      (`:380`) e `ReservaPainel.consumidor.email` (`:641`) — critério: os dois seguem `.nullable()`
      com uma linha explicando que é para as reservas históricas, **não** um esquecimento.
- [x] **A4.** `pnpm --filter @aurea/contracts build` — critério: sem erro de tipo nos consumidores.

## api — metade A (só testes; **nenhum arquivo de produção**)

- [x] **A5.** Ajustar as fixtures existentes que confirmam reserva **sem** e-mail — critério:
      `pnpm --filter @aurea/api test` verde. (Candidatos: `notificacoes.spec.ts`,
      `publico.exposicao.spec.ts`, `reagendarItem.spec.ts`.)
- [x] **A6.** Teste HTTP da rota: `POST public/:tenantSlug/reservas/:reservaId/confirmar` **sem**
      `email` devolve **400** — critério: o 400 vem do `ConfirmarReservaInput.parse`
      (`publicRoutes.ts:106`), **antes** de qualquer acesso ao banco — invariante: **superfície**.
- [x] **A7.** Teste do caminho feliz: confirmar **com** e-mail grava `consumidorEmail` e a
      notificação encontra destino — critério: `ProcessarNotificacaoService` devolve `"enviada"`
      (não `"sem_destino"`) — invariante: **superfície** (validação forte na borda).
- [x] **A8.** Teste de **regressão do histórico**: reserva pré-existente com
      `consumidorEmail = null` continua sendo lida por `montarReservaPainel`/`montarReservaPublica`
      sem erro de parse — critério: os schemas de leitura seguem aceitando `null` — invariante:
      **isolamento** (a leitura continua tenant-scoped e sem `tenantId` no payload).
- [x] **A9.** Confirmar que o diff da `api` **não tem código de produção** — critério: só `*.spec.ts`
      no `git diff --stat` de `apps/api/src`. Se tiver, o plano foi violado.
- [x] **A13.** 🔒 **Teste anti-abuso (achado do invariantes-guard, risco 8):** com o e-mail agora
      sempre presente, provar que o teto **por destino** continua mordendo — N confirmações
      apontando para o **mesmo** e-mail param de enviar ao passar de `NOTIF_DESTINO_LIMITE`
      (`env.ts:56`), inclusive **entre tenants diferentes** — critério:
      `ProcessarNotificacaoService` devolve `"throttle"` a partir do (limite+1)
      (`ProcessarNotificacaoService.ts:56-72`) — invariante: **superfície** (anti-abuso).

## agendar — metade A

- [x] **A10.** `AgendarPage.tsx:146` para de enviar `email || undefined` — critério: o payload
      sempre carrega `email` preenchido — endurecimento da superfície pública: entrada mais
      restrita, nada afrouxado.
- [x] **A11.** `AgendarPage.tsx:407-415`: remover "(opcional)", adicionar `required` e microcopy
      dizendo **para quê** (ex.: "Para receber a confirmação e o lembrete") — critério: o navegador
      barra o submit vazio e o texto explica o motivo, em PT-BR.
- [x] **A12.** Erro de e-mail inválido tratado no mesmo padrão do telefone (`:134-137`) — critério:
      mensagem em PT-BR, sem travar o formulário.

## ui (@aurea/ui) — metade B

- [x] **B1.** Criar `packages/ui/src/whatsapp.ts` com `montarLinkWhatsApp(telefone, texto)` —
      critério: normaliza para **só dígitos** (`\D` fora, o que remove o `+` do E.164),
      `encodeURIComponent` no texto, devolve `https://wa.me/<digitos>?text=<...>`, e **`null`** se o
      número normalizado for vazio/curto demais. **Sem React, sem `@aurea/contracts`** (premissa 5
      do plano).
- [x] **B2.** Criar `packages/ui/src/whatsapp.spec.ts` — critério: cobre `+5521999990000` →
      `5521999990000`; número com espaços/parênteses/hífen; texto com acento, `&`, `#` e quebra de
      linha corretamente codificado; entrada inválida → `null`.
- [x] **B2b.** 🔒 **Teste de entrada hostil (achado do invariantes-guard, risco 10):** `consumidor.nome`
      vem do form **público anônimo** (até 120 caracteres) e entra na URL. Provar que um nome com
      `&text=`, `?`, `#`, `"`, `<script>` e `%00` **não quebra a query string** e que o esquema
      continua `https://wa.me/` — critério: a URL resultante tem exatamente **um** `?text=` e o
      payload hostil sai inteiramente percent-encoded — invariante: **superfície**.
- [x] **B3.** Criar `packages/ui/src/botao-whatsapp.tsx` (`BotaoWhatsApp`) — critério: botão que
      abre um editor com as mensagens prontas como opções, `<textarea>` **editável**
      pré-preenchido, contador com **limite de caracteres**, e ação de abrir via
      `target="_blank"` + `rel="noopener noreferrer"`. Não renderiza nada se
      `montarLinkWhatsApp` devolver `null`.
- [x] **B4.** Acessibilidade do editor — critério: rótulo no `<textarea>`, foco visível e fechamento
      por ESC, no padrão dos componentes existentes (`bottom-sheet.tsx`, `confirm.tsx`).
- [x] **B5.** Exportar os dois em `packages/ui/src/index.ts` — critério: `pnpm --filter @aurea/ui build`
      e `test` verdes. ⚠️ Arquivo compartilhado com a sessão do #22/#23 — conflito de export é
      trivial, mas rebase antes.

## painel — metade B

- [x] **B6.** Criar `apps/painel/src/lib/mensagensWhatsApp.ts` com as três mensagens PT-BR
      (`lembrete`, `remarcar`, `confirmar`) a partir de `ReservaPainel` + nome do estabelecimento —
      critério: usa **o item mais cedo** da reserva, formata com `rotuloDiaCivil`/`horaDoISO` de
      `lib/horario`, e o texto sai natural em PT-BR (sem placeholder cru se um dado faltar).
      ⚠️ **Fora de `services/notificacoes` e sem "canal" no nome** — não é canal de notificação.
      🔒 **Nenhum identificador interno no texto** (`reserva.id`, `item.id`, `tenantId`, token):
      só nome, serviço, profissional, data/hora e nome do estabelecimento — invariante:
      **exposição mínima**.
- [x] **B7.** `ReservaDetalheSheet.tsx`: tirar o telefone do `subtitulo` do `BottomSheet` (`:67`) e
      renderizá-lo no topo do corpo com o `BotaoWhatsApp` ao lado — critério: telefone continua
      visível, botão alinhado, **e `packages/ui/src/bottom-sheet.tsx` não foi alterado**.
- [x] **B8.** Alimentar as mensagens com `useAuth().tenant?.nome` (`contexts/AuthContext.tsx:21`) —
      critério: o nome do estabelecimento aparece no texto; sem tenant carregado, a mensagem sai
      coerente mesmo assim.
- [x] **B9.** Botão só aparece quando há `reserva.consumidor?.telefone` — critério: reserva sem
      consumidor (hold) não renderiza o botão — invariante: **exposição mínima** (nada novo é
      revelado; o telefone já estava na tela).

## Validação final (Definition of Done)

- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em `contracts`, `ui`, `api`, `painel`, `agendar`
- [x] `pnpm --filter @aurea/api test` verde
- [x] `pnpm --filter @aurea/ui test` verde (inclui `whatsapp.spec.ts`)
- [x] `pnpm build` de `contracts` e `ui` **antes** dos apps (regra do `CLAUDE.md` raiz)
- [x] **Teste funcional (Augusto, no browser):** validado em 2026-08-17
  - [x] `agendar`: confirmar **sem** e-mail é barrado; **com** e-mail conclui e o e-mail chega
  - [x] `painel`: reserva **antiga sem e-mail** abre normalmente (regressão do histórico)
  - [x] `painel`: botão de WhatsApp abre o app/web com número certo e texto certo, em nova aba
  - [x] `painel`: as três mensagens prontas fazem sentido em PT-BR com dados reais
- [x] Verificado que **nenhuma migration** foi gerada (`apps/api/prisma/migrations` sem pasta nova)
