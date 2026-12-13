# Crítica — [0042] Pacote de polish do painel

- Data: 2026-11-13
- Leitor: um validador adversarial só (contracts + api + painel + ui + config), lendo o código real. O pacote não toca
  rota, modelo nem o `agendar`; não houve leitores paralelos por app — o recorte coube numa leitura só.
- **Veredito: GO com ajustes** — confiança **média-alta**. Nenhuma premissa da tabela do plano caiu e nenhuma
  invariante fica sem garantia. Caíram afirmações do *design* (fora da tabela) e três critérios de aceite não seriam
  atingidos pelo plano como está escrito (A1, A2, M1). Nada exige rever a spec; são ajustes de plano/tasks.

## Premissas

✅ que se confirmaram no código:
- A janela vazia é `min ≥ max × 24`: `gerarSlots.ts:55-56` (`minInstante`/`maxInstante`) e o filtro
  `ini < minInstante || ini > maxInstante` em `gerarSlots.ts:88`. Em `min = max × 24` sobra só o instante exato
  (medida zero, `agora` tem ms) — recusar a igualdade está certo.
- Só `AgendamentoConfig` estende o input (`contracts/.../agendamento/index.ts:385`). Nenhum `.shape`/`.omit`/`.pick`/
  `.partial`/`z.input` do input em lugar nenhum. O `ZodEffects` mantém o `strip` do objeto interno (o teste A2 de
  `config.http.spec.ts` segue valendo) e o `z.infer` é o mesmo tipo de saída — `ConfigPage.tsx:50,162,198,278`,
  `lib/api/agendamento.ts:148`, `AtualizarConfigService.ts:3-8` e `validarConfig.ts:22` compilam iguais.
- `DefinirPagamentoOnlineService.ts:58` (`AgendamentoConfigInput.parse({})`) continua válido: 0 < 60 × 24.
- Os testes existentes não colidem com a regra nova: `contracts.spec.ts:88-111` e `config.http.spec.ts:77-133`
  (inclusive a borda 720 h / 365 d) ficam do lado permitido.
- `routes.ts:347` é o único `PUT /config`; o painel só o chama por `atualizarConfig` (`lib/api/agendamento.ts:148`).
- O `LoginPage` **não** navega depois do login (`LoginPage.tsx:30-37`): quem leva é o `SomenteDeslogado`
  (`routes.tsx:47-55`). O `state` sobrevive ao remonte da árvore por troca de sessão (`AuthContext.tsx`
  `<Fragment key={geracao}>` remonta o `BrowserRouter`, que relê `window.history.state.usr` — react-router 6.30.4).
- Não há redirecionamento duro para `/login` (`grep location.assign` só acha Stripe, `/assinatura` e `/suspenso`): todo
  caminho de saída passa pelo `Protegida`, então o destino é sempre gravado.
- O link do aviso é `/agendamento/agenda?dia=…&reserva=…` (`RenderizarAvisoEstabelecimentoService.ts:168-170`).
- `limparTextoExibivel` já é exportado pelo índice (via `modules/agendamento/index.ts:5`) — o T2 é só conferência.
- Rampa 50/100/400/500/600 (`packages/config/tailwind/preset.js:23-29`); `c600Legivel` garante AA sobre o `c100`
  (`packages/ui/src/cor.ts:115-135,182-183`).
- `Combobox` aceita `id` e o põe no gatilho (`<button>`, rotulável) — `packages/ui/src/combobox.tsx:56,80,199`.
- Gates lendo fora do pacote são viáveis: `estabelecimento.gate.spec.ts` já usa `node:fs` + `import.meta.url` no vitest
  do painel; o `vite.config.ts` não define `environment` (node) e tem o plugin React para `.spec.tsx`.

❌ / ⚠️ afirmações do design que não se sustentam:
- **"zod só chama o refine de objeto se os campos passaram"** (plan, C4) — falso no zod 3.25.76
  (`zod/v3/types.js:3244-3249`): o refine só é pulado com status `aborted` (tipo errado); falha de `min`/`max` deixa
  `dirty` e o refine **roda**. A conclusão (`parse({})` válido) continua certa; o efeito é issue duplicada em
  `antecedenciaMinHoras` (ex.: `min = 800, max = 30`). Ver B1.
- **"39 usos" do `Campo`** — são **36** (`grep -E "<Campo(\s|>|$)"`); o número da spec conta `<CampoTexto` e
  `useForm<Campos>`. **"Sete usos"** do C3 — são 6 linhas / 12 classes (`FaixaAssinatura.tsx:32`,
  `SeloAssinatura.tsx:39`, `SeloPlano.tsx:9`, `AssinaturaPage.tsx:90,312`, `RecebimentosPage.tsx:147`). Cosmético.
- **`FusoSelect`/`TelefoneInput`** (plan, C2) não existem no painel nem no ui — a lista `CONTROLES_COM_ID` é só o
  `Combobox`.

## Achados

| # | Sev. | Achado (evidência) | Ajuste sugerido |
|---|---|---|---|
| A1 | alta | **C2 não atinge o próprio critério nos campos que mais importam.** A regra "um único elemento filho" manda para o modo grupo campos com UM controle real mais um texto de ajuda: `ConfigPage.tsx:382` e `:404` (antecedência mínima/máxima — justamente os campos do C4), `:427` (intervalo), `:623` (`<select>` + `<p>` + condicional), `:671` (`<select>` + `<p>`), `PersonalizacaoPage.tsx:325` (o `<input type="text">` da cor fica sem nome). Nesses, clicar no rótulo não foca e o input segue anônimo — contra o "clicar no rótulo foca o campo, e o nome acessível do campo é o texto do rótulo" do C2. | Dar ao `Campo` uma saída para o controle aninhado: (a) prop `ajuda?: ReactNode` renderizada pelo próprio `Campo` (com `id` e entrando no `aria-describedby`), e os call sites passam o texto por ela, deixando o controle como filho único; o sufixo "horas"/"dias"/"min" idem (prop `sufixo`); **ou** (b) um contexto `useIdDoCampo()` que o input aninhado consome e o `Campo` usa no `htmlFor`. Listar no tasks os 6 call sites a ajustar e acrescentar ao `campos.spec.tsx` um caso "controle + ajuda" que tem de sair em modo controle. |
| A2 | alta | **Lista de pontos do C5 incompleta, e o aceite do T9 não pegaria o resto.** Fora da lista do plano/spec: `PagamentosPage.tsx:129` (`item.consumidorNome`), `lib/pagamentoOnline.ts:432,442` (nome no texto da devolução), `lib/juncaoClientes.ts:41` (`perguntaJuntar`: `outro.nome` e `principal`), `JuntarClienteModal.tsx:70,101` (título e `explicacaoJuntar(escolhido.nome)`), `EliminarClienteModal.tsx:66` (via `ClienteDetalheSheet.tsx:259`). O grep do aceite do T9 (`consumidor?.nome`, `cliente.nome`, `resumo.nome`) não casa `consumidorNome`, `c.nome`, `escolhido.nome`, `outro.nome`. | Fechar a lista na spec (C5) e no plano com esses pontos. Melhor: limpar na **borda do cliente HTTP do painel** (`lib/api/agendamento.ts` — reservas, clientes, busca da junção, pagamentos), um ponto só, ainda no painel (coerente com o D2), e manter o `nomeDoCliente` para o WhatsApp. Se ficar na exibição, o aceite vira um gate que reprova `\.(nome|consumidorNome)\b` de tipos de cliente em JSX/template fora do helper. |
| M1 | média | **O gate do textarea quebra no código real.** "Exige `resize-none` até o `>` que fecha a tag" — o primeiro `>` é o de `=>`: em `botao-whatsapp.tsx:131` o `onChange={(e) =>` vem antes do `className` (`:133`), e o `AnotacoesCliente.tsx:110` idem. O gate reprovaria um textarea correto. | Achar o fim da tag contando chaves `{}` (o `>` só fecha fora de expressão JSX), ou procurar `resize-none` até `/>` (os três textareas são auto-fechados) com um teto de linhas. Incluir no caso sintético do T6 um textarea com `onChange={(e) => …}` antes do `className`. |
| M2 | média | **`DESTINOS_PROIBIDOS` contornável por caixa e por escape.** O react-router casa rota **sem caixa** e com o pathname **decodificado**; um `startsWith("/recebimentos/vinculo")` sensível a caixa deixa passar `/recebimentos/VINCULO?code=…` ou `/recebimentos/%76inculo?…`, que abrem a `RecebimentosVinculoPage` (`routes.tsx`, rota `recebimentos/vinculo`). Risco baixo (o `state` da 0041 é preso a tenant e usuário), mas o C7 promete a exclusão. | Comparar o *pathname* depois de `decodeURIComponent` (recusando se a decodificação falhar) e em minúsculas, tanto na lista de prefixos quanto na de proibidos — ou usar `matchPath` do próprio router para "é a rota do vínculo?". Casos no `destinoLogin.spec.ts`: caixa trocada, `%76`, barra final, `//` interno. |
| M3 | média | **O C9 não cabe igual nas duas telas.** "…ou descarte o cadastro e faça de novo **aqui**" faz sentido na confirmação (há o botão "Descartar este cadastro", `ConfirmarCadastroPage.tsx:254-262`), mas na `VerifiqueEmailPage` não há descarte (ele exige o token do link; `VerifiqueEmailPage.tsx:80-83` já diz isso). | Dois textos: na confirmação, o do spec; na "Confirme seu e-mail", algo como "…abra o link no mesmo aparelho em que fez o cadastro. Se não der, pelo link você também pode descartar o cadastro e começar de novo." |
| B1 | baixa | Refine roda com campo já inválido (ver ❌ acima): issue dupla em `antecedenciaMinHoras`. Sem efeito no painel (`erroDaConfig` pega antes; `mensagemErroConfig` só olha `timezone`). | Corrigir o texto do plano; opcionalmente o refine só adiciona a issue se os dois valores estão dentro das faixas (`Number.isInteger` e tetos). Um caso no `antecedencia.spec.ts` fixando o comportamento escolhido. |
| B2 | baixa | `<label>` crus sem `htmlFor` fora da lista do C2: `OnboardingPage.tsx:94,127,140,158,188` e `RedefinirSenhaPage.tsx:184,221`. | Incluir os dois arquivos no C2/T12 (mesma correção trivial) ou registrar como fora de escopo. |
| B3 | baixa | Modo grupo com `erro`: o `<p id={idErro}>` não é referenciado por ninguém. | `aria-describedby={idErro}` também no `<div role="group">`. |
| B4 | baixa | O `cloneElement` injeta `aria-invalid`/`aria-describedby` no `Combobox`, que não os aceita nem repassa (`combobox.tsx`, props). Hoje nenhum `Campo` com `Combobox` tem `erro`, então não há perda — mas o docstring deve dizer. | Documentar no `Campo`; ou o `Combobox` passa a repassar `aria-invalid`/`aria-describedby` ao gatilho. |
| B5 | baixa | C8 cita só "menos de um minuto"; o R2 da 0027 também cobre o teto de envios atingido. | Aceitável como está (texto leigo); se quiser cobrir, "Se você refez o cadastro há pouco…". |
| B6 | baixa | Números da spec: 39 → 36 usos do `Campo`; "sete usos" → 6 linhas do C3. `FusoSelect`/`TelefoneInput` não existem. | Corrigir o texto da spec/plano. |
| B7 | baixa | C4 só fecha o caso vazio; janelas quase vazias (ex.: `min = 47, max = 2` → 1 h) passam e podem não ter slot pelo passo. | Fora do escopo do #80; só registrar no R1 que "permitido" ≠ "tem horário". |

## Invariantes

- **Isolamento:** nenhuma query/rota nova. O C4 aperta a validação de uma rota tenant-scoped (`routes.ts:347`, sob
  `withTenant`). O destino do C7 só leva a telas que leem pela sessão; `?reserva=` de outro tenant é 404 na api. ✅
- **Entitlement:** inalterado; o destino passa pelos mesmos `Protegida`/`ExigeAssinatura` (`routes.tsx`,
  `ExigeAssinatura.tsx:34`). ✅
- **Superfície:** nenhuma rota pública muda. Redirecionamento aberto fechado por construção (destino só no `state`,
  gravado pelo próprio `Protegida`; `navigate` interno). A exclusão do vínculo precisa do M2 para valer como escrita. ✅
  (com M2)

## Tasks ↔ plano

- Cobertura completa dos nove itens (T1–T13) e da DoD, inclusive `/db-query` do R1 e o rebuild de contracts/ui.
- Faltam no tasks: os call sites do A1 (T12), a lista fechada do A2 (T9), o caso `=>` do M1 (T6), os casos de caixa e
  escape do M2 (T11), o texto separado do M3 (T13).
- `campos.spec.tsx` será o primeiro `.spec.tsx` do painel — viável (vitest padrão inclui `.tsx`, plugin React no
  `vite.config.ts`), mas conferir o typecheck do arquivo no `pnpm typecheck`.

## Riscos / rollback

- Rollback por commit, como o plano diz. O C2 é o de maior superfície (8 arquivos de tela); o A1 aumenta os call sites
  tocados, mas reduz o risco de "funciona só em metade dos campos".
- O R1 (configs já engolidas) deveria ser medido com `/db-query` **antes** do gate, não só na DoD, para o Augusto saber
  quantos lojistas verão a recusa ao salvar.
