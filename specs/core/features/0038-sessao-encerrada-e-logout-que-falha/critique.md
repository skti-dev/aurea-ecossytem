# Crítica adversarial — core/0038

- Data: 2026-11-10
- Veredito: **GO com ajustes** · confiança **alta**
- Leitor: painel (a api só foi lida para as premissas; não muda)

## Premissas do plan.md
Todas ✅ (ver a tabela do `plan.md`). Ressalva na do logout: ele apaga o cookie **sem condição**
(`apps/api/src/core/auth/routes.ts:147-150`), o que gera o A3.

## Achados e destino

| # | Sev. | Achado | Destino |
|---|---|---|---|
| A1 | média | Na volta do foco, o `me` extra da coalescência acha `atual === null` e, se o ramo `UNAUTHENTICATED` sem usuário zerasse o motivo, o `expirada` sumiria; o `LoginPage` lê variável de módulo no render e o aviso some no render seguinte | **Ajustado** no plano (D2): sem usuário, o `UNAUTHENTICATED` **não toca** o motivo; o `LoginPage` captura o motivo **uma vez no mount**; T6e/T6f cobrem |
| A2 | média | Depois de redefinir a senha, o cookie revogado continua e o foco grava `revogada` de novo, surgindo no meio do formulário | **Ajustado** pelo mesmo mount (A1); citado no R2 |
| A3 | média | `outra-sessao` com o logout apagando o cookie de B: a aba 1 vai ao login com "sessão expirou", a aba 2 segue B até o foco/próxima requisição | Pré-existente (logout anônimo e incondicional); fail-closed. **Risco aceito R6** |
| A4 | baixa | `403`/`429` no logout também viram "Confira sua conexão" | Risco aceito R7 |
| A5 | baixa | `_reiniciarMotivoParaTeste` fora do G6 | **Ajustado** em T7 |
| A6 | baixa | CA11 sem teste (sem RTL); CA9 não confere o motivo zerado | **Ajustado** em T6g; CA11 fica no typecheck + teste manual |
| A7 | baixa | No CA5, uma tela que mostra `mensagemErro` de query exibe o texto de senha alterada sem saída | R3 estendido |

## Perguntas que se sustentaram
Sem laço (`config.url` é o caminho relativo; T7b trava o uso de `ROTA_ME`); `vinculado` e observer
existem com usuário na tela; `Protegida` redireciona com `data = null`; `receberDeOutraAba(null)`
com `atual === null` sai cedo; um chamador só de `sair` (`AppLayout.tsx:137`), cujo `finally` hoje
relança (rejeição não tratada, corrigida pelo desenho); G3/G8b continuam passando; nada depende do
texto cru dos dois codes; sem contradição com 0011/0014/0017/0018 (a 0014 já mandava o fluxo do
`401` usar a mesma porta).
