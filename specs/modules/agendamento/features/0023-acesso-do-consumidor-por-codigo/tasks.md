# Tarefas — [0023] Acesso do consumidor por código e dados lembrados

> Branch: `feat/0023-acesso-do-consumidor-por-codigo`, a partir de `staging` (não existe
> `sprint-NN`). O merge é do Augusto.
>
> Ordem: contracts → api → agendar → docs. Rebuildar `@aurea/contracts` antes da api (a api lê o
> `dist`).

## contracts (@aurea/contracts)

- [x] **T-C1 — `modules/agendamento/consumidor.ts` + reexport.** As seis constantes, `EmailConsumidor`
  (trim + minúsculas + e-mail + máx. 160), `CodigoAcesso` (`^\d{6}$`), `SolicitarCodigoInput`
  (com honeypot `website`), `EntrarConsumidorInput`, `ConsumidorPublico` (`email`, `nome`, `telefone` anuláveis),
  `SessaoConsumidorPublica`. — superfície
- [x] **T-C2 — `consumidor.spec.ts`.** Aceite: `" A@X.com "` vira `"a@x.com"`; 161 caracteres recusa;
  `"12345"`, `"1234567"`, `"12a456"`, `" 123456"` recusam; `"000123"` aceita; honeypot preenchido
  recusa; as seis constantes importáveis **pelo barril raiz** (sem colisão com
  `SEGUNDOS_ENTRE_ENVIOS`). `pnpm --filter @aurea/contracts build` e test verdes.

## api

- [x] **T-A1 — Schema + migration `agendamento_acesso_consumidor`.** Os três modelos do D1, todos com
  `tenantId`; `@@unique([tenantId, email])` em `Consumidor` e `CodigoAcessoConsumidor`;
  `tokenHash @unique`; cascade da sessão pelo consumidor. Migration aditiva aplicada no dev
  (autorizado a parar o api dev server para o `migrate`). — isolamento
- [x] **T-A2 — `codigoAcesso.ts`** (`gerarCodigo`, `hashCodigo`, `codigoConfere`). Aceite: sempre 6
  dígitos (inclusive com zero à esquerda, em 10 000 amostras); o hash muda com tenant, e-mail e
  código; `codigoConfere` usa `timingSafeEqual` e devolve `false` (sem lançar) com digest de outro
  tamanho; a chave é `Buffer.from(hkdfSync(...))` e não é o `JWT_SECRET` em si. — superfície
- [x] **T-A3 — `montarEmailCodigoAcesso({ codigo })`.** Aceite: assunto fixo; texto e HTML contêm o
  código e "10 minutos"; lança se `codigo` não casar `^\d{6}$`; a assinatura não aceita outro campo
  (`@ts-expect-error`). — superfície (#96)
- [x] **T-A4 — `EnviarEmailService` com `orcamento?` + envs (D2b).** Aceite: sem o parâmetro, chave e
  limite idênticos aos de hoje (testes do core intactos); com ele, prefixo e limite próprios; 5
  envios do core + 3 do consumidor para o mesmo destino saem todos, o 4º do consumidor é
  `"throttle"` e **não** afeta o 6º do core (que já é throttle pelo próprio teto). Envs com default
  e no `.env.example`. — superfície
- [x] **T-A4b — Contadores atômicos (D2c).** `incrementarPorIp` em um `EVAL` (`INCRBY` + `PEXPIRE`
  quando `PTTL < 0`); `devolver(chave)` com piso zero e sem criar chave, nas duas impls. Aceite:
  chave sem prazo ganha prazo no próximo incremento; chave com prazo não é renovada; `devolver` em
  chave ausente não cria; em `0` não vai a `-1`; os testes existentes de hold/notificação seguem
  verdes. — superfície
- [x] **T-A5 — `SolicitarCodigoConsumidorService` + `semaforo.ts`.** Ordem do D2. Aceite: segundo
  pedido em < 60 s não grava nem incrementa teto algum; balde dos novos esgotado **não** barra um
  conhecido; teto do tenant barra só novos; nenhum teto estourado escreve (limpeza inclusive); o
  pedido depois de 60 s troca o hash e zera `tentativas`; a limpeza só apaga linhas do próprio
  tenant; o envio usa o orçamento do consumidor; semáforo cheio → nenhuma chamada ao Prisma, log de
  descarte sem destino, e o slot volta no `finally` mesmo com erro. `transporteEmail.ts` com
  10 s nos dois transportes (SES: `requestHandler` do `SESv2Client`; ethereal: timeouts SMTP), com
  teste de que as opções chegam. — isolamento + superfície
- [x] **T-A6 — `EntrarConsumidorService`.** D4. Aceite:
  - código certo cria consumidor (1ª vez) ou reusa (2ª) e cria sessão de 30 d com
    `tokenHash = hashToken(token)`; o token tem 43 caracteres;
  - a entrada certa **devolve** a tentativa do teto por e-mail só depois do commit (11 entradas
    certas no dia passam; duas entradas simultâneas com o mesmo código devolvem uma vez só; falha
    do `devolver` não vira erro);
  - errado incrementa `tentativas` e, ao chegar a 5, apaga a linha;
  - **corrida:** 20 palpites simultâneos (19 errados + o certo, em ordem qualquer) → no máximo 5
    comparações acontecem; nenhuma sessão nasce se o certo veio depois da 5ª reserva;
  - duas entradas simultâneas com o código certo → uma sessão só;
  - vencido, inexistente, errado, esgotado e acima de 10 erradas/24 h dão **o mesmo** `AppError`;
  - código do tenant A não entra no tenant B; o teto por e-mail é o mesmo entre tenants;
  - `HoldStore` que lança → erro propaga (fail-closed), para todo endereço. — isolamento + superfície
- [x] **T-A7 — `cookieConsumidor.ts` + `comSessaoConsumidor` (+ `SemRenovar`) + `req.consumidor`.** D5
  e D6. Aceite: sem cookie → anônimo; inválido/vencido → anônimo sem erro; sessão com `tenantId`
  de outro tenant → anônimo; consumidor de outro tenant (sessão forjada no mock) → anônimo; válida
  → `req.consumidor` preenchido e `req.user` **intocado**; renovação só depois de 24 h e nunca na
  variante `SemRenovar`; `Path` montado de `req.tenant.slug` mesmo com o param em outra caixa;
  atributos `HttpOnly`, `SameSite=Lax`, `Max-Age` de 30 d. — isolamento
- [x] **T-A8 — `exigeJson` + `SairConsumidorService` + rotas do D7 + limiters.** Aceite: as rotas
  montadas na ordem do D7; a rota `/codigo` responde **antes** do serviço; `sair` apaga só a sessão
  do próprio tenant e responde `204` com cookie apagado mesmo sem sessão. — as três
- [x] **T-A9 — Gate.** `ALLOWLIST_CARVE_OUT` ganha `POST /consumidor/sair` (com a justificativa);
  teste com a lista **exata** de rotas com middleware de sessão; teste de que as três escritas de
  `/consumidor/*` têm `exigeJson`; o teste de "rotas que criam ocupação" segue contando 2. —
  entitlement
- [x] **T-A10 — Confirmar com sessão (D8 + D12).** Aceite: com `sessao`, o `consumidorEmail` gravado
  é o da sessão, mesmo com outro no corpo, e nome e telefone vão para o `Consumidor` (filtrado por
  `id` **e** `tenantId`); falha nessa gravação não derruba a confirmação; sem `sessao`, igual a hoje
  e nada é gravado em `Consumidor` (testes existentes intactos). — isolamento
- [x] **T-A11 — `consumidor.http.spec.ts`** (cadeia real, Prisma mockado com os três delegates e
  `$transaction: fn => fn(prismaMock)`, `HoldStoreMemoria` **novo por caso** ou e-mails distintos,
  `resetKey` de `::ffff:127.0.0.1`, `127.0.0.1` e `::1` em **todos** os limiters no `beforeEach`):
  - `POST /codigo`: `202 {}` byte a byte idêntico com e sem código anterior, dentro e fora de todos
    os tetos, e com `HoldStore` que **lança**; responde com o serviço preso numa promessa pendente;
    `400` para e-mail inválido e honeypot; `415` com `text/plain`; `402` sem assinatura; `404`
    tenant suspenso; `429` depois de 5 em 15 min.
  - `POST /entrar`: `200`, corpo **exatamente** `{ consumidor: { email } }` (sem `token`), e
    `Set-Cookie` com os atributos; `400 CODIGO_INVALIDO` com corpo idêntico nos desfechos de falha;
    `415` com `text/plain`; `429` depois de 10 em 15 min.
  - `GET /sessao`: `null` sem cookie; `{ email, nome, telefone }` com cookie válido; `null` com
    sessão de **outro tenant**; nunca `401`.
  - Nenhuma rota anônima devolve `nome`/`telefone` do `Consumidor` (varredura das respostas do
    arquivo).
  - `POST /sair`: `204` e `Set-Cookie` de expiração; `415` com `text/plain` **sem** `Set-Cookie`
    (o formulário cruzado não desloga); vale com assinatura vencida dentro da carve-out.
  - `POST /confirmar`: com sessão, o e-mail gravado é o da sessão; com sessão de outro tenant, é o
    do corpo.
  - Requisição pública com `aurea.token` (JWT do painel) de outro tenant resolve o tenant pelo slug.
- [x] **T-A12 — `pnpm --filter @aurea/api typecheck`, `lint` e `test` verdes.**

## agendar

- [x] **T-G1 — Cliente.** `withCredentials: true` em `api`; `apiDoTenant` removido (morto);
  `solicitarCodigo`, `entrar`, `obterSessao` e `sair` em `lib/api/agendamento.ts`, com
  `XInput.parse(input)` ou `{}` e sempre `{ headers: headers(slug) }`. Aceite: o `it.each` do
  `submissoes.gate.spec.ts` inclui as três escritas novas e fica verde. — superfície
- [x] **T-G2 — `hooks/useConsumidor.ts`.** Aceite: `entrar` atualiza o cache da sessão; `sair` zera o
  cache no sucesso **e** no erro; a query não sobrescreve o `retry` do app.
- [x] **T-G3 — `lib/codigoAcesso.ts` (`limparCodigo`) + spec.** Aceite: `"123 456"` → `"123456"`;
  `"123456 "` → `"123456"`; `"1a2b3c4d5e6f7"` → `"123456"`; `""` → `""`.
- [x] **T-G4 — `EntrarSheet.tsx`.** D10: `BottomSheet` do `@aurea/ui`, dois passos, mensagem de envio
  sempre igual, label visível, `inputMode="numeric"`, `autoComplete="one-time-code"`, foco
  automático, erro com `role="alert"`, reenviar com 60 s; erros por `mensagemDeErro` com
  `CODIGO_INVALIDO` no mapa de `lib/format.ts`.
- [x] **T-G5 — `AgendarPage.tsx`.** Faixa no `header` da página (não no `TemaTenant`): com sessão,
  "Você entrou como … · Sair" com `truncate`; sem sessão, "Entrar" **só** nos passos `servico` e
  `carrinho`. No passo de dados com sessão: input de e-mail com `key` pela sessão, `defaultValue`,
  `readOnly` (nunca `disabled`) e a dica. Aceite: sessão que chega depois de o formulário montar
  preenche o campo; sem sessão, o formulário é idêntico ao de hoje.
- [x] **T-G5b — Dados lembrados (D12).** `lib/telefone.ts` (`separarE164`) + spec: `+5511987654321`
  → BR `11987654321`; `+351912345678` → PT; `+1…` → EUA/Canadá; DDI fora da lista → BR vazio.
  `TelefoneInput` com `valorInicial`. No `AgendarPage`, com sessão, nome e telefone vêm preenchidos
  e **editáveis** (remontados pela `key` quando a sessão chega). Aceite: reservar logado duas vezes
  mostra na segunda os dados da primeira; sem sessão, campos vazios como hoje.
- [x] **T-G6 — `apps/agendar/CLAUDE.md`** (linhas 3, 8-10 e cuidados) e `.env.dev.example` (aviso de
  dev misto).
- [x] **T-G7 — `pnpm --filter @aurea/agendar typecheck`, `lint`, `test` e `build` verdes.**

## docs

- [x] **T-D1 — `CLAUDE.md` da raiz, `context-map.md` (§2 e §2b), `glossario.md`, `invariantes.md`**
  (sessão do consumidor: campo próprio, conferida contra o slug, cookie por `path`).
- [x] **T-D2 — `roadmap.md`**: #3 fatiado (3a ▶ 0023 com dados lembrados, 3b 0024 minhas reservas); resíduos a partir do
  **#105** (ver a seção "Resíduos" do `critique.md`).

## Validação final (Definition of Done)

- [x] `pnpm typecheck` e `pnpm lint` sem novos erros nos apps afetados
- [x] `pnpm --filter @aurea/api test` verde
- [x] Fluxo manual no `agendar` (Augusto): pedir código (Ethereal), colar o código com espaço,
  entrar, recarregar e continuar logado, reservar com e-mail travado, reservar de novo e ver nome e
  telefone preenchidos, sair; abrir outro
  estabelecimento no mesmo navegador e estar anônimo lá.
