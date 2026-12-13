# Tarefas — [0042] Pacote de polish do painel

> Primeira tarefa: criar a branch `feat/0042-polish-do-painel` a partir de `staging` (não existe `sprint-NN`).
> Um commit por item (Conventional Commits em PT-BR), na ordem abaixo.

## contracts (@aurea/contracts)
- [x] **T1 (C4)** — separar `AgendamentoConfigCampos`; `AgendamentoConfigInput` com `superRefine` usando
  `antecedenciaDeixaJanela` e `MENSAGEM_ANTECEDENCIA_ENGOLIDA` (path `antecedenciaMinHoras`); `AgendamentoConfig`
  estende os campos sem o refine — aceite: `parse({})` segue válido; `{min: 48, max: 2}` recusa com a issue no campo;
  `{min: 47, max: 2}` aceita; `{min: 800, max: 2}` sai **só** com a issue de faixa (o refine não age fora das faixas); `AgendamentoConfig.parse` de uma config engolida **aceita** (leitura tolerante); suíte
  `antecedencia.spec.ts` verde e as specs existentes (`fuso`, `pagamento`, `reembolso`, `superficie`, `carrinho`)
  intactas.
- [x] **T2 (C5)** — garantir `limparTextoExibivel` exportado pelo índice do pacote — aceite: import de
  `@aurea/contracts` compila no painel.
- [x] **T3** — `pnpm --filter @aurea/contracts build` e `pnpm --filter @aurea/ui build` (dist velho).

## ui (@aurea/ui)
- [x] **T4 (C1)** — `resize-none` no textarea do `BotaoWhatsApp` — aceite: sem alça; build do ui verde.

## api
- [x] **T5 (C4)** — teste do `AgendamentoConfigInput` no `contracts.spec.ts`/`config.spec.ts` da api (e caso HTTP
  `400` do `PUT /config` se a suíte HTTP existir) — invariante: nenhuma (validação de rota já tenant-scoped e com
  entitlement) — aceite: `pnpm --filter @aurea/api test` verde.

## painel
- [x] **T6 (C1)** — `resize-none` + `rows={3}` na descrição do `ServicosPage`; gate `lib/textarea.gate.spec.ts`
  (painel + ui) — aceite: o gate reprova um `<textarea` sem `resize-none` (provar com casos sintéticos no próprio
  spec, um deles com `onChange={(e) =>` antes do `className`) e passa no código real.
- [x] **T7 (C3)** — trocar os sete usos (`border-primaria-200` → `-100`; `text-primaria-800`/`-900` → `-600`); gate
  `lib/rampa.gate.spec.ts` lendo os shades do `preset.js` — aceite: gate verde; zero ocorrência de shade inexistente
  em `apps/*/src` e `packages/ui/src`.
- [x] **T8 (C4)** — `erroDaConfig` chama `antecedenciaDeixaJanela` depois das checagens de faixa — aceite: casos novos
  no `validarConfig.spec.ts` (engolida → a mensagem; limite 47/2 → `null`; campo vazio continua dando a mensagem de
  faixa, não a nova).
- [x] **T9 (C5)** — `lib/nomeCliente.ts` (`nomeDoCliente`) + spec (`U+202E` vira espaço e some; só invisíveis →
  `null`; nome normal intacto — **caracteres escritos como escape no fonte**, nunca literais); aplicar em todos os
  pontos que exibem o nome do cliente (a lista fechada do plano, incluindo pagamentos, juntar e eliminar) — aceite:
  grep por `consumidor?.nome`, `consumidorNome`, `cliente.nome`, `resumo.nome`, `c.nome`, `escolhido.nome`,
  `outro.nome` não acha uso cru em exibição.
- [x] **T10 (C5, C6)** — `mensagensWhatsApp.ts`: nome limpo e `primeiroNome` que recusa endereço — aceite: casos no
  `mensagensWhatsApp.spec.ts` (`https://golpe.example Silva` → "Olá!"; `www.x.com` → "Olá!"; `golpe.example` →
  "Olá!"; `João Pedro` → "Olá, João!"; nome com `U+202E` → saudação sem o controle;
  `golpe` + `U+3002` + `example` → "Olá!"; ponto com ZWJ colado → "Olá!" — tudo escrito como escape).
- [x] **T11 (C7)** — `lib/destinoLogin.ts` + spec (lista de aceitos/recusados do plano, com as variantes de
  caixa, barra final e `%76` do vínculo); `Protegida` guarda
  `pathname + search` no `state` só se passar no `destinoSeguro`; `SomenteDeslogado` (e o `LoginPage`, se navegar) usa `destinoSeguro` — aceite:
  spec verde; nenhum destino lido de query string.
- [x] **T12 (C2)** — `Campo` com `id`/`useId`, busca do controle na árvore (`marcarControle`), modo controle
  (`cloneElement` com `id`, `aria-invalid`, `aria-describedby`) e modo grupo (`role="group"` + `aria-labelledby` +
  `aria-describedby` no erro); `Combobox` repassa `aria-invalid`/`aria-describedby` se ainda não repassar; `components/campos.spec.tsx` com
  `renderToStaticMarkup` — aceite: os casos do plano (inclusive o input aninhado da Configuração em modo
  controle); os `<label>` crus (`LoginPage`, `CardSenha`, `ConfirmarCadastroPage`, `EsqueciSenhaPage`, `AgendaPage`,
  `OnboardingPage`, `RedefinirSenhaPage`) com `htmlFor`/`id`; nenhum `id` duplicado numa mesma tela.
- [x] **T13 (C8, C9)** — textos novos na `ConfirmarCadastroPage` (erro do campo + aviso de outro aparelho) e na
  `VerifiqueEmailPage` (texto próprio, sem descarte) — aceite: textos do spec, linguagem leiga; nada muda no fluxo.

## Validação final (Definition of Done)
- [x] `pnpm typecheck` e `pnpm lint` sem novos erros em contracts, ui, api e painel (lint pelo eslint do app — não
  rodar `prettier --write`)
- [x] `pnpm --filter @aurea/contracts test`, `@aurea/ui test`, `@aurea/api test`, `@aurea/painel test` verdes
- [x] `/db-query` (0 de 1 no dev, registrado no R1): quantas configs têm `antecedenciaMinHoras >= antecedenciaMaxDias * 24` (R1), registrado na spec
- [x] Roadmap: os nove itens marcados ✅ com a spec; deploy.md não muda
- [x] Fluxo manual (Augusto, no browser — 2026-11-13): rótulo foca o campo; faixas/selos com a cor do estabelecimento; salvar config
  engolida mostra a mensagem; link "Ver no painel" sem sessão volta à reserva depois do login; textos do cadastro
