# invariantes-guard — core/0038 (plano)

- Data: 2026-11-10
- Veredito: **GO** (dois ajustes de teste, baixa)

## Isolamento por tenant — GO
1. **`401` de rota com o cookie virando B antes do `me`:** o `me` volta B → `buscarSessao` →
   `subirEpoca` (época, limpeza, remonte). Respostas de A em voo são descartadas pela época; uma
   mutação de A com o cookie de B leva o header A e a api recusa com `409` (core/0018). Nenhuma
   janela nova.
2. **`encerrarSessao` "falhou" com o cookie já de B:** só se o logout nem chegou ao servidor; até o
   aviso/foco, o header A faz tudo voltar `409`. Se a falha volta numa época nova, o interceptor de
   época a converte e o resultado é `"outra-sessao"`. Melhor que hoje (o `finally` dizia "saiu" com
   o cookie de A vivo).
3. **`"outra-sessao"` com o logout apagando o cookie de B:** pré-existente (logout anônimo).
   Fail-closed: a aba 1 vai ao login; a aba 2 leva `401` na próxima requisição e vai também.
4. **Motivo em variável de módulo:** só um enum, sem identidade. Baixa: num navegador compartilhado,
   quem chega depois vê que "a senha foi alterada" (já no R2).

## Entitlement — não se aplica
Nenhuma rota ou recurso de módulo novo; o ramo do `402` fica intocado.

## Superfície — GO
Sem tempestade (coalescência: no máximo um `me` extra); sem laço (`ROTA_ME` excluída; `4xx` não é
re-tentado); a allowlist confere com a api (senha atual errada é `400`).

## Ajustes (aplicados em tasks.md)
- T6g: falha de rede no logout que volta numa época nova ⇒ `"outra-sessao"`, nunca `"falhou"`.
- G9e: `encerrarSessao` só chama `aplicarSessao` depois do `await logout()` com sucesso, fora de
  `catch`/`finally`.
