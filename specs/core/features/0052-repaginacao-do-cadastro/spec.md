# [0052] Repaginação das telas do cadastro do estabelecimento

- Status: concluída (validada no browser pelo Augusto e mergeada em `staging` em 2026-11-18)
- Tipo: melhoria (só visual)
- Eixo: core
- Apps afetados: [ ] api  [x] painel  [ ] agendar  [ ] contracts  [ ] ui

## Problema / motivação

As três telas do cadastro self-serve (core/0006, endurecidas pela 0027 e pela 0042) acumularam avisos, todos com motivo,
e ficaram pesadas:

| O que acontece hoje | Onde |
|---|---|
| "Confirme seu e-mail" tem um parágrafo e três caixas cinzas empilhadas. | `VerifiqueEmailPage.tsx` |
| O envelope do topo é um emoji (✉️); a tela de erro da confirmação usa ⚠️. | `VerifiqueEmailPage.tsx`, `ConfirmarCadastroPage.tsx` |
| "Confirme seu cadastro" tem duas caixas mais o texto do rodapé. | `ConfirmarCadastroPage.tsx` |
| "Mostrar senha" é um texto pequeno embaixo do campo, disputando a linha com a dica de tamanho. | `OnboardingPage.tsx`, `ConfirmarCadastroPage.tsx` |
| A prévia do link público é uma caixa cinza embaixo do nome. | `OnboardingPage.tsx` |

## Resultado esperado (critérios de aceite)

1. **C1 — Olho dentro do campo.** Telas 1 e 3: o mostrar/ocultar senha vira um botão com ícone de olho (lucide `Eye`/`EyeOff`)
   dentro do campo, `type="button"`, na ordem do Tab, com `aria-label` ("Mostrar senha"/"Ocultar senha"), `aria-pressed`
   e `aria-controls`. Na tela 1, a confirmação segue o mesmo estado (como antes). Componente `CampoSenha`.
2. **C2 — Ícones, não emoji.** Envelope = `MailCheck`; erro da confirmação = `AlertTriangle`.
3. **C3 — Tela 2 enxuta.** À vista: o endereço, a frase do link, a dica "abra o link neste mesmo aparelho" (vale para quem
   RECEBEU o e-mail, por isso não vai para trás de "Não recebeu?"), o reenviar e o "Já confirmou? Entrar". Recolhidos em
   "Não recebeu o e-mail?": spam/promoções + refazer o cadastro com o e-mail certo; o link anterior continua valendo
   (core/0027, #188).
4. **C4 — Tela 3 enxuta.** À vista, sempre: "Nunca enviamos senha por e-mail…" (com ícone de escudo) e o rodapé
   "Não lembra a senha, ou não foi você…? Descartar este cadastro" (a saída de quem foi alvo). Recolhido em "O navegador
   criou a senha para você?": o aviso do gerenciador de senhas / mesmo aparelho (core/0042, #195).
5. **C5 — Tela 1.** A prévia do link vira uma linha de dica com ícone (`Link2`), ligada ao campo por `aria-describedby`;
   a dica de tamanho da senha ganha a linha inteira e também é ligada ao campo.
6. **C6 — Nada muda por trás.** Rotas, validações, chamadas de api, honeypot, token (leitura única + `replaceState` +
   `no-referrer`), cronômetro do reenviar e mensagens de erro ficam iguais.

## Decisões

- **D1 — Recolher com `<details>` nativo** (`AjudaRecolhivel`): teclado e leitor de tela de graça, o texto continua no DOM
  (Ctrl+F acha), sem estado em React.
- **D2 — Cor `aurea-*` nestas telas.** São pré-login: não existe tenant, e as irmãs (Login, Esqueci a senha) usam `aurea-*`.
  A regra `primaria-*` (white-label) vale para o painel logado.
- **D3 — Sem laboratório.** A mudança é pequena e as direções vieram prontas no pedido; o teste no browser é o gate visual.

## Escopo
- Dentro: as três telas (incluindo as fases de erro/descartado da tela 3, só o ícone), `CampoSenha`, `AjudaRecolhivel`.
- Fora: RedefinirSenha, textos da api. (A LoginPage entrou: passou a usar o mesmo `CampoSenha`, para o olho ser idêntico nas três telas com senha.)

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** não toca dado nem consulta.
- **Entitlement:** não se aplica (pré-login).
- **Superfície:** as telas consomem rotas `public/*` do cadastro, que não mudam; o honeypot e o tratamento do token ficam
  iguais (C6). Nenhum recurso de terceiro entra na tela da confirmação (os ícones são SVG inline do bundle).

## Impacto por app
- api: nenhum.
- painel: as três páginas e dois componentes novos.
- agendar / contracts / ui: nenhum.

## Riscos / questões em aberto
- Quem só lê a tela 3 por cima pode não abrir o "O navegador criou a senha?"; o rodapé com o Descartar continua à vista
  como saída.
