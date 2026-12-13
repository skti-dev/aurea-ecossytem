# invariantes-guard — [0031] (plano, antes de implementar)

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** |
| 2. Entitlement | **GO** (não se aplica, núcleo) |
| 3. Superfície pública endurecida | **GO com ajustes** (G1–G4, incorporados) |

## Cenários tentados

- **Tenant.** `User` resolvido no servidor pelo e-mail único; `tenantId` da criação vem dele
  (`SolicitarRedefinicaoSenhaService.ts:74-77,113`). Rotação e desfazer filtram por `userId` e `tokenHash`, ambos
  `@unique` (`schema.prisma:636,641`). Nenhum caminho grava ou restaura linha de outra conta.
- **Ressuscitar token consumido.** Não acontece. O uso lê por `tokenHash`, roda o bcrypt e consome com
  `deleteMany({ id, tokenHash })` (`RedefinirSenhaService.ts:57,124,141-146`). Rotação no meio do bcrypt ⇒ consumo dá
  `count: 0`, senha não muda, desfazer devolve o anterior (nunca consumido). Consumo antes ⇒ rotação dá `count: 0`.
- **Matar o link legítimo.** Hoje três pedidos numa queda do Redis matam o link até a linha vencer. Com o desfazer ele
  some por milissegundos, no máximo uma vez a cada 60 s por conta. Melhoria líquida.
- **Teto por destino da vítima.** Janela fixa (`RedisHoldStore.ts:112`); o cadastro de e-mail com conta dá 409 antes
  de enviar (`IniciarCadastroService.ts:98-103`). Sem amplificação; a caixa continua limitada a 5/h.
- **Oráculo novo.** Dentro da vaga, `create`/`updateMany` custam o mesmo que o `upsert`; `P2002` só com dois pedidos
  simultâneos à mesma conta; desfazer no `acompanhar`, fora da vaga; descarte só pelas chegadas
  (`tarefasPosResposta.ts:68-77`). Nenhum canal plausível no plano como escrito.

## Ajustes

- **G1.** Nada travava que envio e desfazer continuem fora da vaga no esqueci-senha (o gate da 0029 não olha
  `processar`; o reenvio tem o teste do envio pendurado, `onboarding.http.spec.ts:1021-1031`, o esqueci não). A forma
  `await email.execute` + `if (throttle) await desfazer()` (a do `IniciarCadastroService.ts:217-232`) prenderia a vaga
  pelo SMTP só com conta existente — o oráculo da 0029 de volta. ⇒ teste de envio pendurado com `emAndamento` 0 (T4) e
  trava estrutural no gate D7.
- **G2.** Premissa do R2 "sem e-mail saindo" falsa quando o SMTP entrega e lança; com o desfazer devolvendo `envios`, o
  teto por conta deixava de valer. ⇒ distinção gasto/não gasto (D5), teste "entrega e lança" limitado a
  `MAX_ENVIOS_REDEFINICAO` (T4), R5 registrado.
- **G3.** Gate D7 também trava `tenantId: user.tenantId` no `create` e `userId` + token novo nos desfazeres.
- **G4.** Documentar que o desfazer quebra "pedir de novo mata o anterior" (R7, D8).
