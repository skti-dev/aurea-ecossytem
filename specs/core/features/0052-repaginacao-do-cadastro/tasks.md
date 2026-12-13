# Tarefas — [0052] Repaginação das telas do cadastro

## painel
- [x] Branch `feat/0052-repaginacao-do-cadastro` a partir de `staging`
- [x] `CampoSenha` com o olho acessível — C1
- [x] `AjudaRecolhivel` (`<details>` nativo) — D1
- [x] Tela 1: olho, dica da senha na linha inteira, prévia do link em linha com ícone — C1, C5
- [x] Tela 2: `MailCheck`, dica do mesmo aparelho à vista, resto em "Não recebeu o e-mail?" — C2, C3
- [x] Tela 3: olho, aviso de senha por e-mail à vista com escudo, gerenciador recolhido, `AlertTriangle` no erro — C1, C2, C4
- [x] `pages/cadastro.spec.tsx` (render estático): olho acessível, avisos presentes, sem emoji, honeypot — C1–C6

## Validação final (Definition of Done)
- [x] `pnpm --filter @aurea/painel test` (590 verdes), `typecheck`, `lint` e `build`
- [x] Fluxo manual validado no browser (Augusto): cadastro → verifique e-mail → link → confirmar
