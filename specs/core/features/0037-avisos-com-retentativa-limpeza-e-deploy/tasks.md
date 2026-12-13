# Tarefas — [0037] Avisos do núcleo com retentativa, limpeza periódica, documento de deploy e nome do estabelecimento no remetente

> Branch `feat/0037-avisos-com-retentativa-limpeza-e-deploy`, a partir de `staging` (não existe `sprint-NN`).

## contracts (@aurea/contracts)
- Nada.

## api

- [x] **T1 — remetente (D5).** `remetente.ts` (`montarRemetente`), `ConteudoNotificacao.remetente`, `EmailCanal` e
  `LogCanal`; `RenderizarNotificacaoService` passa `nomeParaRemetente(tenant?.nome)` (limpar → cortar 60 por ponto de
  código → trim → `pareceEndereco` no final). Testes: `EMAIL_FROM` `Nome <x>`, `"Nome" <x>` e `x` puro
  (`addressparser`); nome com controle/bidi limpo; corte em 60 sem partir emoji; nome vazio ⇒ string de hoje;
  `pareceEndereco` ⇒ sem remetente; **o corte que cria um domínio** (`…pix-banco.com1 hoje`) ⇒ sem remetente (G1); o render do consumidor leva o nome e o do aviso ao dono não; o canal monta `{ name, address }`. —
  C14, C15, C16 — invariante: superfície.
- [x] **T2 — fila de avisos (D1).** `core/avisos/*`: tipo do job, `BullMqFilaAvisosConta`, fake em memória,
  `ProcessarAvisoContaService`, `worker.ts` com alerta na última tentativa; `container.ts` e `server.ts`; o worker na
  lista do `workers.gate.spec.ts` e as `new Queue(` na do `desligamento.gate.spec.ts` (CR4). Fila **sem
  `lazyConnect`** (CR1). Testes: o processador despacha pelo tipo; `throttle` na 1ª tentativa termina, numa
  retentativa lança `UnrecoverableError` (CR2); o `failed` alerta na última tentativa e no irrecuperável, com chave
  `aviso-conta:<tipo>:<tenantId>` e `userId` nas linhas, sem e-mail (CR3); `descrever` só com ids; a fila não passa
  `lazyConnect`. — C5, C6, C8 — invariante: isolamento.
- [x] **T3 — aviso de senha pela fila.** `AvisarSenhaAlteradaService.execute` enfileira `{ tenantId, userId, via }`;
  `enviar` relê por `{ id, tenantId }` e envia; chamadores atualizados. Testes: o job não tem e-mail nem nome; falha
  ao enfileirar não lança; `enviar` com usuário ausente; erro do canal propaga **sem o destino na mensagem e sem
  `cause`** (G2); `throttle` não lança; as rotas (`senha.http`, `trocaSenha.http`, que registram a
  `FilaAvisosContaMemoria`) respondem igual e o e-mail sai ao drenar a fila. — C1, C2, C7 — invariante:
  isolamento, superfície.
- [x] **T4 — aviso de status pela fila.** `AvisarStatusTenantService.execute` enfileira um job por dono; `enviar`
  relê tenant e dono (`role: "owner"`), descarta desatualizado. Testes: um job por dono, só donos, `where` com
  `tenantId`; `desatualizado` não envia; categoria chega ao render; erro propaga sem o destino;
  `AvisarStatusTenantService.spec` com a fila fake; `admin.http` (que mocka o serviço) continua verde. — C3,
  C4 — invariante: isolamento.
- [x] **T5 — limpeza (D3).** `core/limpeza/*`, `server.ts`, listas do `workers.gate.spec.ts`, do
  `desligamento.gate.spec.ts` e do `cadastroPendente.gate.spec.ts` (com a asserção de que não menciona `senhaHash` —
  CR4). Testes: o serviço apaga
  as duas tabelas por `expiraEm < agora` e devolve as contagens; a limpeza oportunista não mudou (gates verdes). —
  C9, C10, C11 — invariante: isolamento (varredura de sistema).
- [x] **T6 — `migrate:deploy`, `.env.prod.example` e o seed sem o demo em produção (CR5).** — C13.
- [x] Testes: `pnpm --filter @aurea/api test`, `typecheck` e `lint` sem erro novo. ⚠️ Um teste falha e é
  **pré-existente**, alheio a esta spec: `motor.spec.ts` › "DST fall-back: hora ambígua resolve no offset anterior"
  (`2024-11-03T01:30` sai `-05:00`, esperado `-04:00`) — falha igual na `staging` sem nenhuma mudança desta branch
  (provável troca nos dados de fuso do Node/ICU).

## documentação

- [x] **T7 — `specs/system/deploy.md`** com as cinco seções (D4), as filas novas e o rollback do repetível. —
  C12.
- [x] **T8 — o resto da documentação:** `.env.example` da raiz; `context-map.md` §6 e §7; `invariantes.md` §1; R-7 da
  core/0035 (D6); roadmap (#118, #126, #146, #38, #44, #24 e a fatia 1c). — C13, C17.

## painel / agendar / admin
- Nada.

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/api typecheck` e `lint` sem novos erros
- [x] `pnpm --filter @aurea/api test` verde (exceto o DST pré-existente acima)
- [ ] Teste manual (Augusto): trocar a senha e ver o aviso sair pelo worker (log `[notificacao:log]` ou ethereal);
  suspender e reativar um tenant de teste; uma reserva com e-mail ao consumidor mostrando "<estabelecimento> via
  Aurea"; o log da limpeza no arranque e depois de 6 h (ou forçando o intervalo à mão)
