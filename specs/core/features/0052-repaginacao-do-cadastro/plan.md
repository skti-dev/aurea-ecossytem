# Plano — [0052] Repaginação das telas do cadastro

## Design técnico
- `apps/painel/src/components/CampoSenha.tsx`: input + botão do olho absoluto à direita (`pr-11` no input); recebe o
  `register(...)` como prop `registro` e o espalha no `<input>` (o `ref` vai junto).
- `apps/painel/src/components/AjudaRecolhivel.tsx`: `<details>`/`<summary>` com `ChevronDown` que gira em `group-open`
  (`motion-reduce:transition-none`).
- Páginas: troca de markup apenas; handlers, `useForm`, efeitos e chamadas intactos.

## Mudanças no contrato (@aurea/contracts)
Nenhuma.

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência |
|-----------|-------------------------------|-----------|
| Isolamento por tenant | não se aplica (sem dado) | diff só em `apps/painel/src` |
| Entitlement | não se aplica (pré-login) | — |
| Superfície pública endurecida | rotas e honeypot intactos; token tratado igual | `ConfirmarCadastroPage.tsx` (efeito e `meta` sem mudança), teste do honeypot |

## Verificação de premissas
- `lucide-react` já é dependência do painel (`apps/painel/package.json`) e usado no app. ✅

## Arquivos por app
### painel
- novos: `components/CampoSenha.tsx`, `components/AjudaRecolhivel.tsx`, `pages/cadastro.spec.tsx`
- alterados: `pages/OnboardingPage.tsx`, `pages/VerifiqueEmailPage.tsx`, `pages/ConfirmarCadastroPage.tsx`

## Ordem de execução
componentes → páginas → testes → typecheck/lint/build.

## Riscos / rollback
Só visual; reverter o commit.
