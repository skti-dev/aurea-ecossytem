# [0020] Validação no cliente do `agendar`

- Status: concluída
- Tipo: correção
- Eixo: module:agendamento
- Apps afetados: [x] api  [ ] painel  [x] agendar  [x] contracts  [ ] ui

> Item **#69** do roadmap. Levantado pelo `invariantes-guard` da `core/0012`. A numeração pula a
> 0019, que está na branch `fix/0019-teto-da-janela-de-agendamento`, ainda não mergeada.

## Problema / motivação

`apps/agendar/CLAUDE.md:16` afirma que "toda submissão passa por **validação forte (zod)** no
cliente e no servidor". No cliente, não passa:

- `grep "\.parse(\|\.safeParse(" apps/agendar/src` não encontra nada;
- `ConfirmarReservaInput` e `CriarHoldInput` são importados só como **tipo**
  (`src/lib/api/agendamento.ts:1-11`);
- o `enviarDados` faz duas guardas soltas, telefone ausente e e-mail vazio
  (`AgendarPage.tsx:154-166`). O resto fica com a validação **nativa** do navegador (`required`,
  `minLength={2}`, `type="email"`, `AgendarPage.tsx:432-459`), que deixa passar o que o zod
  recusa: nome `"  "`, nome com mais de 120 letras, e-mails como `joao@gmail`, `a@b` ou
  `joao@gmail.c`. Esses vão para o servidor e voltam como "Confira os dados informados."
  (`format.ts`, `VALIDATION_ERROR`), porque o `errorHandler` devolve "Dados inválidos." **sem
  apontar o campo**. Onde o navegador barra, aparece o balão dele, em inglês ou português
  conforme o aparelho, e não a mensagem da tela (achado 1 da crítica).

A barreira real existe e está correta: `ConfirmarReservaInput.parse(req.body)` em
`publicRoutes.ts:127`, com rate-limit e entitlement antes. O problema tem duas faces:

1. **O documento mente sobre a metade cliente.** Quem planeja pela frase planeja com uma rede
   que não existe.
2. **O consumidor-final, anônimo e no celular, recebe um erro que não diz o que corrigir.**

### Três defeitos vizinhos, na mesma submissão

- 🔴 **O nome do consumidor aceita qualquer coisa que tenha 2 caracteres** (NO-GO do
  `invariantes-guard`). `nome: z.string().min(2).max(120)` aceita `"  "`, dois zero-width
  (`"\u200B\u200B"`, que aparece em branco), bidi (`"\u202Eab"`, lido ao contrário), quebra de
  linha (`"a\nb"`) e só pontuação (`"--"`). O servidor grava em `consumidorNome`
  (`ConfirmarReservaService.ts:75`), e o nome vai para o **corpo do e-mail em texto puro**
  (`RenderizarNotificacaoService.ts:92`), que sai do domínio do Aurea para o endereço que o
  **mesmo anônimo** escolheu no mesmo `POST`. Com quebras de linha, dá para forjar linhas "do
  sistema" num e-mail nosso. É exatamente o motivo pelo qual a `core/0016` recusa esses
  caracteres no nome do estabelecimento, e aqui a rota é **anônima**. O nome também aparece no
  painel e nas mensagens de WhatsApp.
- **`reservaId` e `token` entram no path sem `encodeURIComponent`**
  (`lib/api/agendamento.ts:77,88,99`). O `token` vem da URL, ou seja, de quem digitou o link. O
  vetor **não** é `/` nem `%2F`: o React Router re-escapa `/` como `%2F`, e o navegador não o trata
  como separador. O que funciona hoje é a **barra invertida** (`..%5C..%5C`, que o navegador
  normaliza para `/`) e o **escape duplo** (`%252e%252e`) (A2 do guard). O impacto é baixo: só
  alcança rotas públicas e anônimas que qualquer um chamaria direto, sem credencial e sem vazar
  dado entre tenants. O efeito é *spoofing* de conteúdo, por exemplo a reserva de outro tenant
  exibida com o tema deste. Mesmo assim, é a URL da aplicação mentindo sobre o que mostra.
- **A validação na tela protege aquela tela e não a função de API.** Um segundo chamador de
  `confirmarReserva` nasceria sem rede.

## Resultado esperado (critérios de aceite)

1. **C1 — a camada de API do `agendar` valida o corpo por construção.** `criarHold` e
   `confirmarReserva` enviam `Schema.parse(input)` (o contrato de `@aurea/contracts`), e não o
   objeto cru. Uma entrada inválida nunca sai do navegador.
2. **C2 — a tela explica o campo.** `enviarDados` usa uma função pura,
   `validarDadosConsumidor`, que roda o `ConfirmarReservaInput.safeParse` e traduz o **primeiro**
   problema, na ordem da tela (nome → telefone → e-mail), numa mensagem PT-BR **do campo**. Os
   dois textos que já existem (telefone e e-mail vazio) ficam iguais. O que vai para a mutação é
   a **saída** do parse. O form ganha **`noValidate`**, para a mensagem da tela ser a que aparece,
   e não o balão do navegador. Os atributos `required`/`type="email"` ficam, porque servem ao
   teclado do celular e ao leitor de tela.
3. **C3 — o nome do consumidor segue a regra do nome do estabelecimento.** A regra da `core/0016`
   (`trim`, 2 a 120 caracteres, sem controles, quebras de linha, bidi nem invisíveis, e ao menos
   uma letra ou dígito) sai de `core/estabelecimento.ts` para um construtor compartilhado
   (`nomeExibivel`) em `@aurea/contracts`, e os dois nomes a usam. É **uma** regra, e não uma
   cópia da regex. O `NomeEstabelecimento` fica **idêntico** em comportamento e mensagens (a suíte
   da 0016 é a trava). O `email` ganha `.trim()`. `"\u200B\u200B"`, `"a\nb"`, `"\u202Eab"` e `"--"`
   passam a ser recusados **no servidor**. A leitura (`ReservaPublica`/`ReservaPainel`) não muda:
   escrita estrita, leitura tolerante, como na 0016.
4. **C4 — segmentos do path escapados.** `reservaId` e `token` passam por `encodeURIComponent`,
   como o `slug` já passa (`base()`). Um teste com os vetores **reais** (`..\..\`, `%2e%2e`,
   `%5C`) prova que o valor vira um segmento só.
5. **C5 — a frase do `CLAUDE.md` descreve o que existe:** o parse do contrato na camada
   `lib/api` (por construção), a tradução por campo na tela, e o servidor como a barreira real.
6. **C6 — travado por teste estrutural.** Todo `api.post/put/patch` do `agendar` fica em
   `src/lib/api/` e envia `XInput.parse(input)` ou um corpo literal vazio (`{}`). Nenhum outro
   arquivo chama o `api` para escrever.

7. **C7 — o teto por destino não se contorna por caixa (O1 do guard, aceito).** A chave do
   throttle de notificação por destino (`ProcessarNotificacaoService.ts:79`) usa o e-mail cru, e
   `"A@b.com"` e `"a@b.com"` contam separado: o teto por vítima deixa de valer. A chave passa a
   ser o e-mail aparado e em minúsculas, como o `EnviarEmailService.ts:47` do core já faz. O
   **destino** do envio não muda.

## Escopo

- **Dentro:** `packages/contracts` (regra do nome compartilhada, `trim` no e-mail), `apps/agendar` (camada de API, validação pura,
  `AgendarPage`, gate, `CLAUDE.md`) e `apps/api` (chave do throttle por destino; testes do
  contrato, HTTP do confirmar e do throttle).
- **Fora:**
  - **Mensagem por campo vinda do servidor.** O `errorHandler` devolve `issues` e o `agendar`
    ignora. Com o cliente validando antes, o `400` vira caso raro (versões diferentes entre
    front e back). Continua genérico.
  - **Validar o `token` no formato real (base64url) no cliente e no servidor** (O2 do guard).
    O servidor já recusa com `400/404`, e o escape do C4 fecha a troca de rota. Vai para o
    roadmap.
  - **URL no nome do consumidor dentro do e-mail** (O3 do guard). Cabe numa linha, sem nenhum
    caractere proibido, então o C3 não fecha. Vai para o roadmap.
  - **`<bdi>` no painel para nomes já gravados** (O4 do guard): dados anteriores a esta spec
    podem ter bidi. Vai para o roadmap.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** não muda. O tenant vem do slug (`withTenant` público), e o slug já é
  escapado. O C4 impede que um `token` com `/` troque a rota **dentro** do mesmo tenant.
- **Entitlement:** não muda. `hold` e `confirmar` seguem sob `comEntitlement`.
- **Superfície pública:** é o objeto da spec. **No servidor** (a barreira): o nome do consumidor
  com a regra da 0016, que fecha a forja de linhas no e-mail, o nome invisível e o disfarce
  bidi; e o teto por destino sem contorno por caixa. **No cliente** (UX, não segurança): o mesmo
  schema antes de enviar, a mensagem por campo e o path escapado.

## Impacto por app

- contracts: `nomeExibivel` compartilhado (extraído da 0016); `ConfirmarReservaInput.nome` o usa;
  `.trim()` no `email`.
- api: a chave do throttle por destino normalizada (C7). O resto já vem do `parse` da rota.
  Testes novos (contrato, HTTP do confirmar, throttle).
- agendar: `lib/api/agendamento.ts`, `lib/validarDadosConsumidor.ts` (+ spec), `AgendarPage.tsx`,
  `src/submissoes.gate.spec.ts` e `CLAUDE.md`.
- painel: nenhum.

## Contratos de API envolvidos

`POST .../reservas/hold` e `POST .../reservas/:reservaId/confirmar`, que ficam iguais na forma.
O `confirmar` passa a recusar nome sem letra ou dígito, ou com controles, quebras, bidi ou
invisíveis, e grava nome e e-mail aparados.

## Notificações (WhatsApp / e-mail)

O nome aparado chega igual nas mensagens. O e-mail aparado é o mesmo destino.

## Riscos / questões em aberto

- **R1 — ZodError na camada de API.** Se a tela deixar passar algo que o `parse` da camada
  recusa, o erro é um `ZodError`, e não um `AxiosError`. O `mensagemDeErro` o transformaria em
  "Algo deu errado". O `validarDadosConsumidor` usa **o mesmo schema** antes, então esse caminho
  só existe se alguém mudar um lado sem o outro. O teste da função pura cobre a paridade.
- **R2 — nome legítimo recusado.** A regra da 0016 aceita acentos, emojis (inclusive os
  compostos por ZWJ), pontuação comum e escritas que usam ZWNJ. Um nome só de emojis, sem letra
  nem dígito, é recusado, o mesmo trade-off já aceito para o nome do estabelecimento.
- **R3 — e-mail que antes era recusado agora passa.** `" a@b.com "` era 400 e agora é gravado
  aparado. É a forma canônica e não muda o destino (A-OK do guard).
