# Notas de implementação — [0026] Limitadores anônimos do núcleo por rede e reenvio sem oráculo

Branch `feat/0026-limitadores-do-nucleo-por-rede-e-reenvio-sem-oraculo`, a partir de `staging` (109164f).

## Referência dos hashes (T1)

Calculados rodando o `ipAnonimo.ts` de `staging` (extraído por `git show`, antes do `git mv`):

| Entrada | `hashIpAgrupado` |
|---|---|
| `"203.0.113.9"` | `d861b7e91033ebc1` |
| `"2001:db8:abcd:12::1"` | `21791e53a515520f` |
| `("2001:db8:abcd:12::1", 56)` | `b9e20006c2f584ed` |

Fixados em `shared/http/ipAnonimo.spec.ts` ("hashes de referência").

## Vermelhos medidos

| Teste | Mutação | Resultado |
|---|---|---|
| `limitadoresAnonimos.http.spec.ts` (T6) | `keyGenerator` tirado do `authRateLimiter` | 2 falhas: a /64 não divide o balde, e o `::ffff:IPv4` vira outro balde que o IPv4 |
| idem | agregado desmontado do `/onboarding/reenviar` | 1 falha: o /56 não esgota em 4× |
| `onboarding.http.spec.ts` (T7) | código de `staging` no `ReenviarConfirmacaoService` | 8 falhas (Redis fora ⇒ `503`; envio pendurado ⇒ timeout; …) |
| idem | sem o `setImmediate` (só `Promise.resolve().then`) | 1 falha: o envio começa antes do `end` da resposta |
| idem | `desfazer` sem efeito | 3 falhas (Redis fora, SMTP recusando, `throttle`) |
| `limitadoresAnonimos.gate.spec.ts` (T8) | agregado desmontado de uma rota | 2 falhas |
| idem | agregado com `chaveDoIp` | 1 falha |
| idem | agregado com outro teto | 1 falha |
| idem | `const` não exportado com `rateLimit(` | 2 falhas |
| idem | rota anônima nova em `authRoutes` (só o de rede) | 2 falhas |
| idem | `keyGenerator` tirado de um limitador de rede | 2 falhas |

## Desvios do plano

- **Teste da ordem resposta × envio medido no servidor.** Medir do lado do supertest não serve: o cliente lê a
  resposta depois do `setImmediate` do servidor. O teste espia o `ServerResponse.prototype.end` e exige
  `["resposta", "envio"]`; sem o `setImmediate`, a ordem inverte (vermelho acima).
- **Cabeçalhos do reenvio comparados pelo conjunto de nomes**, não pelos valores: o `RateLimit-Remaining` cai de uma
  requisição para a outra (mesmo IP), o que não distingue pendente de não pendente.
- **Prettier não aplicado.** O repositório não o segue (`prettier --check` acusa 124 arquivos só em
  `modules/agendamento/services` em `staging`); formatar sujaria o diff. Lint e typecheck limpos.

## Suíte

`vitest run` no worktree: 2300 verdes; 9 falhas em `notificacoes.caracterizacao.spec.ts`, que é snapshot gravado com o
`APP_AGENDAR_URL` do `.env` local (o worktree não tem `.env`). Com `APP_AGENDAR_URL=https://seabratech-agendar.exemplo.dev`,
15/15 verdes. Não é regressão.

## Teste no browser (Augusto)

- Login, esqueci-senha, cadastro e reenvio seguem funcionando (o painel trata `429`/`202` como antes).
- Reenvio com o Redis parado (`docker stop` do redis): responde 202, a tela mostra a mensagem de sempre, e o link do
  e-mail ANTERIOR continua confirmando o cadastro (o desfazer devolveu o token).
- Atrás do túnel: com `TRUST_PROXY` desligado, o log mostra uma vez `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR`.
