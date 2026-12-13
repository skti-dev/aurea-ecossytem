# Notas de implementação — [0027]

## T2 — o E1 nasceu vermelho

Rodado em 2026-10-07 contra o `staging` (`ad408cf` + só o contrato do T1, que passa a aceitar `senha` na confirmação —
o serviço de antes a ignora), `pnpm vitest run src/core/onboarding/cadastroPendente.tomada.http.spec.ts`:

```
× E1 — o atacante sobrescreve o pendente da vítima: o link dela NÃO cria a conta com a senha dele
  → expected 200 to be 400
× E2 — pré-sequestro …            → expected 200 to be 400
× E2b — congelamento …            → expected 429 to be 202
× e-mail sem texto do atacante    (o nome do atacante aparece no e-mail)
× sobrescrita com envio segurado  → expected 500 to be 202
× E3 (ii) / E3 (iii)              (a confirmação ignora a senha)
Tests 7 failed | 1 passed (8)
```

No E1, o `200` é o passo 3 do cenário: o link do último e-mail (o do POST do atacante) confirmou a conta **sem** a
senha da vítima conferir — o `User` nasceu com o `senhaHash` do atacante, com cookie de sessão. O passo 4 (login do
atacante) nem chega a rodar.

Depois do conserto (T4–T6), o mesmo arquivo: `Tests 8 passed (8)`.

## Durante a implementação

- **O E2b mostrou o R1 de verdade.** Os cinco e-mails do atacante gastam o teto POR DESTINO da caixa da vítima
  (`NOTIF_DESTINO_LIMITE`, 5/h); o recadastro dela logo depois do descarte é segurado pelo teto e desfeito. O teste
  deixa isso à vista (nada chega, nada fica gravado) e só então avança a janela. Foi para o roadmap como #190.
- **Trabalho depois da resposta e os testes.** O `onboarding.http.spec.ts` passou a esperar as tarefas do cadastro no
  `beforeEach` (com teto de 1 s, porque alguns casos penduram o envio de propósito): sem isso, o trabalho de um caso
  que não esperava caía nos mocks do seguinte. O serviço expõe `aguardarCadastrosParaTestes()` e
  `reiniciarFreioCadastroParaTestes()` para isso.
- **Gate provado por mutação (T7)**, cada uma revertida: `senhaHash: undefined` no `deleteMany`; `compare` com o
  resultado descartado; arquivo novo com `p["cadastroPendente"]`; `nome` de volta na chamada do e-mail; `user.create`
  com `pendente.senhaHash` — as cinco quebram o `cadastroPendente.gate.spec.ts`.
- **N9 de passagem:** o docstring do `TrocarSenhaService` dizia "Redis fora ⇒ 500"; é 503.

## Deploy — painel antes da api (ou junto)

- **Painel novo com api velha:** o campo `senha` a mais é ignorado (`z.object` não é `strict`) e a confirmação funciona
  como antes; o "Descartar este cadastro" dá `404` até a api subir.
- **Api nova com painel velho:** a confirmação responde `400 VALIDATION_ERROR "Dados inválidos."` na tela "Não deu
  para confirmar", **sem** gastar o link — a pessoa reabre o e-mail depois do deploy do painel. Abas abertas com o
  bundle antigo caem no mesmo caso.
- Sem migration e sem env nova.

## Verificação

- `@aurea/contracts`: 254 testes, typecheck. `@aurea/api`: 134 arquivos / 2357 testes, typecheck, lint.
  `@aurea/painel`: 20 arquivos / 338 testes, typecheck, lint, build.
- Teste funcional no browser: do Augusto (cadastro → refazer com outra senha → confirmar com a errada e a certa →
  descartar pelo link → refazer).
