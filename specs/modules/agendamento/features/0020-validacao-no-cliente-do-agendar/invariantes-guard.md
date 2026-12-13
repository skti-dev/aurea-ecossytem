# invariantes-guard — [0020] Validação no cliente do `agendar`

- Alvo: `spec.md`, `plan.md` e `tasks.md` desta pasta, contra o código de `staging` (2026-09-24).
- Método: construir cenários concretos de violação **com o plano já implementado**. Sem alteração
  de código nem de artefatos.

## Veredito

| Invariante | Veredito | Resumo |
|---|---|---|
| 1. Isolamento por tenant | **GO** | O desvio de rota por token existe hoje, mas só alcança rotas **públicas** que qualquer anônimo já chama direto. Não há credencial nem vazamento. |
| 2. Entitlement | **GO** | Hold e confirmar seguem com `rateLimitPublicoCriacao` e `comEntitlement`. O plano não toca no router. |
| 3. Superfície pública endurecida | **NO-GO** | Com o `.trim()` do plano, um anônimo ainda grava um `consumidorNome` invisível, bidi ou com quebra de linha. O e-mail sai do domínio do Aurea para **qualquer endereço** que ele informar, com essas linhas forjadas. O próprio objetivo da C3 (fechar o nome vazio) cai com `"​​"`. |

**Geral: NO-GO.** A falha não é regressão, porque o defeito já existe. Mas a spec diz que o
objeto dela é a "validação forte da superfície pública", e o plano não a entrega. O ajuste é
pequeno e está no contrato (A1). Com A1 e A2 incorporados ao spec/plan/tasks, o veredito passa a
**GO**.

---

## Invariante 3 — superfície pública

### Cenário V1: um nome que não é nome passa pelo `trim` (NO-GO)

Conferido contra o zod instalado (`zod@3.25.76`, instância única em `apps/agendar` e
`packages/contracts`), com o schema do plano `z.string().trim().min(2).max(120)`:

| Entrada `nome` | Resultado | Gravado |
|---|---|---|
| `"  "` | recusado ✅ | — |
| `"﻿﻿"` | recusado ✅ (`String.prototype.trim` remove BOM) | — |
| `"​​"` (zero-width space) | **aceito** | nome em branco no painel |
| `"⁠⁠"` (word joiner) | **aceito** | idem |
| `"‮ab"` (RLO) | **aceito** | inverte o texto que vem depois na mesma linha |
| `"a\nb"` | **aceito** | quebra de linha preservada |
| `"--"` | **aceito** | não identifica ninguém |

O `String.prototype.trim` não remove `U+200B`, `U+2060`, controles bidi nem `\n` no **meio** do
texto. A afirmação do plano ("O servidor passa a recusar nome só de espaços", tabela de
invariantes) só vale para espaço Unicode. **Nome invisível** continua passando.

**Onde o valor chega.** Evidências:

1. **E-mail de confirmação e lembrete (o vetor que importa).**
   `RenderizarNotificacaoService.ts:92` monta `Olá, ${reserva.consumidorNome}!`, que vira a
   primeira linha do corpo em **texto puro** (`:97-106`). O destino é `reserva.consumidorEmail`
   (`:131`). O **mesmo anônimo escolhe os dois**: nome e e-mail vêm do mesmo
   `POST .../confirmar`.
   - Entrada: `nome = "Ana\n\nSeu pagamento falhou. Regularize em https://x.tld\n"`, `email =`
     a vítima.
   - Estado: o Aurea envia do `EMAIL_FROM` dele (SPF/DKIM válidos), no nome de um estabelecimento
     real, um e-mail cujas linhas forjadas parecem texto do sistema.
   - No HTML, `escapar(dados.saudacao)` (`:189`) impede injeção de marcação, mas não impede o
     texto. A parte `text/plain` preserva as quebras.
   - Isto é o mesmo raciocínio que levou a core/0016 a recusar `\p{Cc}` no `NomeEstabelecimento`
     (`packages/contracts/src/core/estabelecimento.ts:12-15`: "um nome com quebra de linha forja
     linhas 'do sistema' num e-mail em texto puro"). O nome do consumidor aparece **no mesmo
     e-mail, uma linha acima**, e chega de uma rota **anônima**. A do estabelecimento é privada.
     O vetor aqui é mais forte que o da 0016.
2. **Painel.** `AgendaPage.tsx:130` e `ReservaDetalheSheet.tsx:65` usam o nome como título. Em
   `ConflitosExpedienteSheet.tsx:57`, `${nome} será avisado por e-mail do cancelamento.` Não há
   `dangerouslySetInnerHTML`, porque o React escapa, mas também não há `<bdi>` nem
   `dir="auto"`:
   - um `U+202E` no nome inverte o texto seguinte na mesma frase;
   - um nome só de `U+200B` aparece como título vazio.

   É spoofing visual contra o lojista, de severidade baixa.
3. **WhatsApp.** `apps/painel/src/lib/mensagensWhatsApp.ts:19-21`: o `primeiroNome` corta em
   `\s+`, então a quebra de linha não passa. Um bidi ou zero-width no primeiro "token" passa. Em
   `packages/ui/src/whatsapp.ts:49`, o texto vai por `encodeURIComponent`, sem injeção na URL.
   A mensagem vai para o telefone que o próprio anônimo informou. Impacto baixo.

**Severidade:** média. É um relay de conteúdo forjado por e-mail a partir de uma rota anônima.
Os freios são o rate-limit de criação (10/min por IP), o teto de holds por IP e o throttle por
destino (que tem o furo V4). Cada envio consome um slot real da agenda do tenant, o que encarece
o abuso, mas não o impede.

**Resíduo mesmo com A1.** Uma URL numa linha só (`"Ana, confirme em https://x.tld"`) cabe em 120
caracteres sem nenhum caractere proibido. A1 fecha a forja de **linhas**, o disfarce bidi e o
nome invisível. Não fecha o **texto livre** na saudação. Vai como risco residual (O3).

### Cenário V2: o cliente passa a mandar algo que o servidor antes recusava? (sustenta-se)

- O servidor continua com `ConfirmarReservaInput.parse(req.body)` (`publicRoutes.ts:127`) e
  `CriarHoldInput.parse(req.body)` (`:111`). O plano não muda o código da api, e o contrato é o
  mesmo objeto dos dois lados.
- **Único dado que passa a ser aceito:** e-mail com espaço em volta. `" a@b.com "` era recusado
  (conferido: o regex de e-mail do zod é ancorado e sem espaço). Agora é aceito e **gravado
  aparado**, idêntico a `"a@b.com"`. Não cria forma nova no banco.
- **Nome:** `"a "` passava (2 caracteres) e agora é recusado. `" João "` era gravado com espaços
  e agora é gravado como `"João"`. Fica só mais estrito.
- **O `parse` no cliente remove chaves desconhecidas.** No hold, o honeypot `website` preenchido
  (por autofill) passa a falhar **no cliente** com a mesma mensagem genérica que o 400 dava.
  Um bot posta direto na api, então nada muda na barreira.
- **O cliente não enfraquece o servidor.** Não há caminho que pule o `parse` do servidor.

### Cenário V3: o `trim` no e-mail muda o destino? (sustenta-se)

O zod recusa espaço, `\n` e `U+200B` dentro ou em volta do e-mail (conferido). Com o `trim`,
qualquer variante com espaço em volta colapsa para a forma canônica. O `trim` **reduz** as
variantes de destino, não cria nenhuma. Também não abre injeção de cabeçalho no `to:` do
nodemailer (`EmailCanal.ts:26`), porque o regex já barra CR/LF.

### Cenário V4: bypass do throttle por DESTINO pela caixa (pré-existente, fora do diff)

- `ProcessarNotificacaoService.ts:78-80`: a chave é `notif:destino:${render.destino}`, com o
  e-mail **cru**.
- `A@b.com`, `a@B.com` e `a@b.COM` são três chaves e a **mesma caixa postal**. O domínio é sempre
  case-insensitive, e o local-part é, na prática, em todos os provedores grandes.
- Com `k` letras, são `2^k` chaves: o teto `NOTIF_DESTINO_LIMITE` por vítima deixa de existir.
- O helper do core já faz certo: `EnviarEmailService.ts:47` usa `destino.trim().toLowerCase()`.
  O agendamento ficou para trás.
- O `trim` da 0020 **não piora nem conserta** isso.
- Severidade média-baixa. Os freios restantes são o rate-limit por IP, os holds por IP, o teto
  por tenant e o custo de slot. As tags `+x` e os pontos do Gmail continuam como bypass que a
  normalização por caixa não fecha. Ajuste opcional O1.

### Cenário V5: rate-limit e entitlement de hold/confirmar (sustenta-se)

`publicRoutes.ts:54` aplica `rateLimitPublicoLeitura` e `withTenant` no router inteiro, e
`:106-127` aplica `rateLimitPublicoCriacao` e `comEntitlement` em hold e confirmar. O
`publicRoutes.http.spec.ts` confere o stack contra uma allowlist. O plano não toca no router.

---

## Invariante 1 — isolamento (e o path do token)

### Cenário V6: a troca de rota pelo `token`. O vetor real **não** é `/` nem `%2F`

A spec (C4, "Três defeitos vizinhos") diz que um token com `/` ou `..` muda a rota. Conferido no
código instalado (`@remix-run/router@1.23.3`, `react-router-dom@6.30.4`), é outro o caminho:

- `decodePath` (`router.cjs.js:1152-1154`) decodifica cada segmento e **re-escapa `/` como
  `%2F`**. O `useParams().token` **nunca** contém `/`. `%2F` literal na URL do XHR não é
  separador, e o Express entrega `"../../x"` como **valor do param**, que o serviço não encontra
  (404). Esse vetor **não existe**.
- `..` e `%2e%2e` direto na URL da página são normalizados pelo navegador **antes** do router
  (`/slug/reserva/..` vira `/slug/`).
- **Vetores que funcionam hoje:**
  - **Barra invertida:** `/slug/reserva/..%5C..%5Cservicos`. O `decodePath` vira `..\..\servicos`
    (o `\` não é re-escapado). O axios monta `…/reservas/token/..\..\servicos`, e o parser de URL
    do navegador trata `\` como `/` em http(s). A requisição vai para `GET …/public/slug/servicos`.
  - **Duplo escape:** `/slug/reserva/%252e%252e`. O `decodePath` vira `%2e%2e`, que no XHR é
    segmento `..` e sobe um nível.
- **Até onde chega:**
  - A origem é fixa (`combineURLs(baseURL, …)`), então não sai do host da api.
  - Com `..\` suficientes, alcança **qualquer rota da api**, inclusive
    `/modules/agendamento/public/<OUTRO-slug>/reservas/token/<T>` (com `?` no fim para engolir o
    `/cancelar`).
  - O axios do `agendar` não manda credencial (`api.ts`, sem `withCredentials` nem
    `Authorization`).
- **Impacto real: baixo.** Tudo o que se alcança é superfície **pública e anônima** que o
  atacante já chamaria direto, e o `withTenant` resolve o tenant pelo slug **do path que
  chegou**. Não há vazamento entre tenants nem escalada.
  - O que sobra é spoofing de conteúdo: a página com o tema do tenant A (`TemaTenant` usa o slug
    da página) mostra uma reserva do tenant B, e o botão "Cancelar" age sobre ela.
  - Quem monta o link já tem esse token e poderia cancelar sozinho.
  - Invariante 1: **GO**.

**O `encodeURIComponent` fecha?** Sim para os dois vetores reais: `\` vira `%5C` e `%2e%2e` vira
`%252e%252e`. Resíduo: o `encodeURIComponent` **não escapa `.`**, então um token exatamente `.`
ou `..` ainda seria segmento de ponto. Pelo router ele é inalcançável (normalizado antes), mas
um chamador programático da função poderia produzi-lo. O `TokenParam` do servidor
(`min(10).max(200)`) não o recusaria, porque a rota já seria outra. Ajuste opcional O2.

**Consequência para o plano.** O gate G3 é **estrutural** (regex no fonte) e o texto da spec
testa a hipótese errada (`/`, `%2F`). Sem um teste de comportamento com os vetores reais, a C4
fica "travada" contra um ataque que não existe e sem prova contra o que existe (A2).

---

## Invariante 2 — entitlement

Nada muda. `comEntitlement` em hold e confirmar (`publicRoutes.ts:109,124`), `comCarveOut` nas
de token (`:141,152`). O `CriarHoldInput.parse`/`ConfirmarReservaInput.parse` no cliente não
cria rota nem chamada nova. **GO**.

---

## Ajustes

### Obrigatórios

- **A1 (inv. 3): o `nome` do consumidor com a mesma regra do `NomeEstabelecimento`.**
  - O que muda: `trim` + `min(2)`/`max(120)` + recusa de `\p{Cc}`, `U+2028/2029`, bidi
    (`U+202A–202E`, `U+2066–2069`, `U+200E/200F`, `U+061C`) e invisíveis (`U+200B`, `U+2060`,
    `U+FEFF`) + ao menos uma letra ou dígito.
  - Onde: **uma** regra em `@aurea/contracts`. Extrair a lista `PROIBIDOS`/`TEM_LETRA_OU_DIGITO`
    de `core/estabelecimento.ts` para um helper compartilhado, escrito em escape `\uXXXX`, nunca
    literal (Trojan Source), e usá-lo em `ConfirmarReservaInput.nome`. Não copiar a regex.
  - Testes (contracts/api):
    - recusados: `"​​"`, `"‮ab"`, `"a\nb"`, `"a\tb"`, `"--"`;
    - aceitos: `"José D'Ávila"`, nome com acento e emoji com ZWJ;
    - HTTP: `POST .../confirmar` com `"a\nb"` → `400 VALIDATION_ERROR`, sem chamar o serviço.
  - Tela: o `validarDadosConsumidor` precisa de uma mensagem que não minta. "de 2 a 120 letras"
    não explica um `U+200B`. Por exemplo, para issue `custom` no `nome`: "Confira seu nome: sem
    quebras de linha nem caracteres invisíveis."
  - Artefatos: atualizar a C3 da spec, a tabela de invariantes do plano (hoje diz "recusar nome
    só de espaços") e as tasks de contracts/api.
  - Os dados antigos não mudam (a leitura não é validada). Quem já gravou lixo continua lá (O4).
- **A2 (inv. 3/1): provar a C4 contra os vetores reais, não contra `/`.**
  - Um teste de comportamento de `lib/api/agendamento.ts` (mock do `api`) afirma que
    `consultarReservaPorToken`/`cancelarReservaPorToken` com token `"..\\..\\servicos"` e
    `"%2e%2e"` pedem uma URL cujo último segmento (ou o penúltimo, no cancelar) é **o token
    escapado inteiro**, ainda sob `/reservas/token/`.
  - Corrigir o texto da spec (C4 e o "defeito vizinho"): o vetor é `\` (`%5C`) e duplo escape,
    porque o React Router já re-escapa `/`.
  - O G3 estrutural fica como complemento.

### Opcionais (recomendados; podem virar item de roadmap)

- **O1 (inv. 3, pré-existente):** normalizar a chave do throttle por destino em
  `ProcessarNotificacaoService.ts:79` para `destino.trim().toLowerCase()`, como já faz
  `EnviarEmailService.ts:47`. Fecha o bypass por caixa (V4). As tags `+` e os pontos do Gmail
  seguem como resíduo aceito.
- **O2 (inv. 3):** apertar o `TokenParam` do servidor para o formato real do token
  (`gerarTokenOpaco`: base64url de 24 bytes, `^[A-Za-z0-9_-]{32}$`) e, no cliente, recusar antes
  do fetch um token fora desse formato. Isso mata também o resíduo `.`/`..`. A spec tirou
  "validar token no cliente" do escopo por UX, mas aqui o motivo é a rota e não a mensagem.
- **O3 (inv. 3, risco residual):** texto livre com URL na saudação do e-mail. Registrar no
  roadmap. Opções: recusar `://` e `www.` no nome do consumidor, ou não interpolar o nome livre
  do consumidor no e-mail enviado a um destino que ele mesmo informou.
- **O4 (painel):** isolar o nome do consumidor com `<bdi>` ou `dir="auto"` onde ele é
  interpolado em frase (`ConflitosExpedienteSheet.tsx:57`, títulos da agenda e do detalhe), para
  os dados já gravados antes de A1. Antes, conferir com `/db-query` se existe
  `consumidorNome` com esses caracteres.
- **O5 (agendar):** no ramo `ZodError` do `mensagemDeErro`, preferir a checagem por forma
  (`name === "ZodError"` e `Array.isArray(issues)`) a `instanceof`. Hoje há uma só instância de
  zod (`zod@3.25.76`), mas um bundle do `contracts` com zod próprio faria o `instanceof` falhar
  em silêncio e o R1 voltaria a "Algo deu errado".
