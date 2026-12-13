# Tarefas — [0020] Validação no cliente do `agendar`

> Branch `fix/0020-validacao-no-cliente-do-agendar` a partir de `staging`.

## contracts
- [x] Criar a branch a partir de `staging`.
- [x] `texto.ts` com `nomeExibivel` (regra da 0016 extraída, docstring junto);
      `NomeEstabelecimento` passa a usá-la. Critério: `core/estabelecimento.spec.ts` verde **sem
      mudança**.
- [x] `ConfirmarReservaInput`: `nome = nomeExibivel(2, 120)`, `email` com `.trim()`. Critério:
      `pnpm --filter @aurea/contracts build` verde (rodar ANTES dos testes da api e do agendar).

## api
- [x] `contracts.spec.ts`: o nome do consumidor recusa espaços, zero-width, `\n`, `\r`, bidi e só
      pontuação; aceita acento, emoji com ZWJ e `Mª`; apara nome e e-mail. Invariante: superfície.
- [x] Teste HTTP do `POST .../confirmar`: `"a\nb"` e `"   "` → `400 VALIDATION_ERROR` sem chamar o
      serviço; `" João "` → o serviço recebe `"João"` (spy no `execute`). Invariante: superfície.
- [x] `ProcessarNotificacaoService`: chave do throttle por destino aparada e em minúsculas, com
      teste de que `"A@b.com"` e `"a@b.com"` contam juntos. Invariante: superfície (anti-abuso).

## agendar
- [x] `lib/api/agendamento.ts`: `XInput.parse(input)` no corpo do hold e do confirmar;
      `encodeURIComponent` em `reservaId` e `token`. Critério: gate G2/G3.
- [x] `lib/format.ts`: erro de validação reconhecido **pela forma** → "Confira os dados
      informados."; `lib/retry.ts` o trata como permanente. Critério: testes.
- [x] `lib/api/agendamento.spec.ts`: vetores reais (`..\..\x`, `%2e%2e%2fx`, `a/b`) viram um
      segmento só; corpo inválido rejeita sem chamar o adapter.
- [x] `lib/validarDadosConsumidor.ts` + spec: ordem da tela (nome → telefone → e-mail, com
      `telefone ?? ""`), a mensagem do issue para o nome, e-mail vazio decidido pelo valor
      aparado, os dois textos de hoje preservados, a saída aparada, e a paridade com o contrato.
      Invariante: superfície.
- [x] `AgendarPage`: `enviarDados` usa a função e manda `dados` (a saída); `<form noValidate>`.
      Critério: typecheck.
- [x] `src/submissoes.gate.spec.ts` (G1–G3, com o mínimo de 3 escritas e o schema amarrado à
      função). Critério: verde; falha se o corpo cru voltar ou se os schemas forem trocados.
- [x] `CLAUDE.md` do `agendar`: a frase nova (D5).

## Validação final (Definition of Done)
- [x] typecheck e lint sem novos erros em contracts, api e agendar; build do agendar
- [x] `pnpm --filter @aurea/api test` e `pnpm --filter @aurea/agendar test` verdes
- [x] Roadmap: #69 feito; itens novos para o token no formato base64url (O2), URL no nome
      dentro do e-mail (O3) e `<bdi>` no painel para nomes já gravados (O4)
- [x] Fluxo manual (Augusto): nome com 1 letra, só espaços ou `--` → mensagem do nome, na tela
      (não o balão do navegador); e-mail `joao@gmail` → mensagem do e-mail; telefone incompleto
      → mensagem do telefone; dados válidos confirmam como antes
