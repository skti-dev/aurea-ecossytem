# Plano — [0021] Endurecimento da superfície pública do agendamento

## Design técnico

### D1 — `DataISO` confere o calendário (C1) · #82

Em `packages/contracts/src/modules/agendamento/index.ts`, o `DataISO` ganha um `refine` com uma
função pura `diaExiste(s)`: mês de 1 a 12, dia de 1 até o último dia daquele mês, com a regra
gregoriana de bissexto (`a % 4 === 0 && (a % 100 !== 0 || a % 400 === 0)`). A mensagem é a mesma
de hoje: "Data inválida (use YYYY-MM-DD).".

- **`diaExiste` nunca joga exceção.** No zod 3 o `refine` roda **também** quando o regex falhou
  (o resultado fica "dirty", não abortado), então ele recebe qualquer string (`"ab"` →
  `Number` = `NaN`) e só devolve `false`. A recusa pode vir com dois issues de mesma mensagem;
  os testes conferem só `success === false` (crítica N1).
- **Sem `luxon` no contrato.** `@aurea/contracts` só depende de `zod` (`package.json`). A conta é
  aritmética e não precisa de fuso: "o dia 31/09 existe?" não depende de onde se está. Por isso
  também **não** se usa `new Date(...)`, porque `Date.UTC` trata ano < 100 como 19xx e aceitaria
  `2026-02-30` rolando para março.
- `DataISO` passa de `ZodString` para `ZodEffects<ZodString>`. Consumidores:
  `ConsultarSlotsQuery` (campo de objeto, ok), `SlotsDoDia.dia` (saída, ok) e `routes.ts:331-332`
  (`DataISO.parse`, ok). Nenhum usa métodos de `ZodString` sobre ele (`grep DataISO`).
- As duas rotas que recebem `DataISO` (pública `/slots` e privada `…/horarios`) passam a devolver
  `400 VALIDATION_ERROR` pelo `errorHandler` (`errorHandler.ts:16-23`), sem mudar nada nelas.

### D2 — O motor falha fechado (C2)

Em `CalcularSlotsService.execute`, **antes de qualquer consulta**:

```ts
if (!DataISO.safeParse(de).success || !DataISO.safeParse(ate).success) {
  throw new AppError("Data inválida (use YYYY-MM-DD).", 400, "DATA_INVALIDA");
}
```

E a comparação da largura vira à prova de `NaN`: `if (!(larguraDias <= JANELA_MAX_DIAS))`. As
duas juntas são a defesa em profundidade: o contrato já barra na rota, mas `CriarHoldService`,
`HorariosReagendamentoService` e `ReagendarItemService` chamam o serviço com datas calculadas
internamente, e um bug futuro ali não pode voltar a virar `Invalid Date` no Prisma.

Os chamadores internos só passam `hojeNoFuso(...)` (`toFormat("yyyy-MM-dd")`), que casa com o
`DataISO` (crítica N2). Muda **um** comportamento, de propósito (guard A4): um hold com instante
extremo aceito pelo `datetime()` (`0000-01-01T00:00:00+23:59` → `diaISO` `-0001-12-30`) hoje
termina em `409 SLOT_INDISPONIVEL` e passa a terminar em `400 DATA_INVALIDA`, sem consulta. Ganha
teste.

### D3 — `TokenOpaco` (C3) · #84

No contrato do módulo, junto de `DataISO`:

```ts
/** 24 bytes em base64url, sem padding (`gerarTokenOpaco`, api) = 32 caracteres. */
export const TOKEN_OPACO_TAMANHO = 32;
export const TokenOpaco = z.string().regex(/^[A-Za-z0-9_-]{32}$/, "Link inválido.");
```

- `publicRoutes.ts:67`: `const TokenParam = TokenOpaco;`. O `parse` já roda no handler **antes**
  do `container.resolve(...)` (`:142`, `:154`), então o `400` sai sem consultar a **reserva**. (O
  portão de assinatura, que vem antes do handler, continua consultando a situação do tenant, e
  isso é o certo.) A ordem dos middlewares não muda: rate-limit → `withTenant` → portão
  (carve-out) → handler.
- `ConfirmarReservaInput.segredoHold: TokenOpaco` (hoje `z.string().min(1)`, sem teto).
- **Trava gerador ↔ schema:** `tokens.spec.ts` (novo) gera 200 tokens com `gerarTokenOpaco()` e
  confere que todos passam em `TokenOpaco`. Se alguém mudar o tamanho do `randomBytes`, o teste
  quebra antes que os links de e-mail parem de abrir.
- Não há token legado de outro formato: o gerador é o mesmo desde a `0003`
  (`git log -S "randomBytes(24)"` → `2def0dd`; o outro resultado, `e2030fe`, é a CLI do admin).
  Nenhum seed grava token e o schema não tem default para `token` (`schema.prisma:304`).
- Os schemas de **saída** `HoldCriado.segredoHold` e `ConfirmarReservaResponse.token` também passam a
  `TokenOpaco`, por coerência do contrato. Não há efeito em runtime: ninguém faz `parse` dessas
  respostas.

### D4 — Expediente sem sobreposição na escrita (C5) · #83

Função pura exportada do contrato, no mesmo bloco do expediente:

```ts
/** True se duas faixas do MESMO dia se sobrepõem. Encostar (fim === início) não é sobrepor. */
export function faixasSobrepostas(faixas: FaixaDisponibilidadeInput[]): boolean
```

Agrupa por `diaSemana`, ordena por `horaInicio` e compara cada faixa com a **anterior** do dia.
Depois de ordenar, isso basta para detectar sobreposição (é o que o `haSobreposicao` do painel já
faz, `lib/expediente.ts:79-85`; crítica A2). Como `HoraMinuto` é `HH:mm` com zero à esquerda, a
comparação de strings é a comparação de horários. O `DefinirDisponibilidadeInput` ganha um
`refine` com a mensagem "Há turnos que se sobrepõem no mesmo dia.", no path `["faixas"]`.

- **Só na escrita.** `DefinirDisponibilidadeInput` é o que os dois `PUT` de expediente usam
  (`routes.ts:171,187`). O `ImpactoExpedienteInput` (`routes.ts:198`) **não** ganha a regra: é a
  prévia do `409`, uma leitura, e o painel reenvia por ele o geral **gravado** no "voltar ao
  geral" (`DisponibilidadePage.tsx:533-536`). Recusar ali só criaria um beco sem saída para um
  dado que não pode mais nascer (crítica A1 e leitor do painel, nota 6).
- A regra é a mesma do painel (encostado passa, sobreposto recusa). O painel continua com a dele,
  que roda turno a turno no editor e opera sobre `Turno`, outra forma.
- `AlternarModoExpedienteService.ts:69` copia o geral sem passar pelo contrato. Depois desta spec
  o geral não pode mais ser gravado sobreposto, então a cópia também não.

### D5 — O motor não muda (C6)

Unir faixas sobrepostas no `gerarSlots` foi a primeira ideia e foi **descartada** pela crítica
(A1). O guard (`VerificarAgendamentosAfetadosService.ts:120-129`) e o `faixasCobrem`
(`contracts …/index.ts:759-779`) conferem cobertura por **faixa única**. Um motor que une
`08–12` + `11–14` ofereceria `10:30–12:30`, que nenhuma faixa sozinha cobre, e o guard passaria a
chamar essa reserva de "afetada". Consertar exigiria unir também no guard e no `faixasCobrem`,
três mudanças para proteger um dado que **não existe**: o dev tem 20 faixas e nenhuma sobreposta
(`/db-query`, 2026-09-24), e produção não existe. A escrita estrita do D4 impede que ele nasça.

### D6 — Tetos e piso do serviço (C7) · #81

⚠️ **Ordem de declaração (crítica B1).** `ServicoInput` é construído na carga do módulo
(`index.ts:34`), e `MAX_BUFFER_MIN` hoje é declarado **depois** (`:189`). Um `.max(MAX_BUFFER_MIN)`
dentro do `ServicoInput` daria `ReferenceError` ao importar o pacote. Por isso as quatro
constantes (`MIN_DURACAO_MIN`, `MAX_DURACAO_MIN`, `MAX_VALOR_CENTAVOS` e o `MAX_BUFFER_MIN`
**movido**) ficam num bloco "Limites do módulo" **acima** do `ServicoInput`. A config continua
usando o mesmo `MAX_BUFFER_MIN`, sem mudar o valor.

```ts
export const MIN_DURACAO_MIN = 5;
export const MAX_DURACAO_MIN = 720; // 12 h — cabe numa faixa (a maior possível tem 1.439 min).
export const MAX_VALOR_CENTAVOS = 100_000_000; // R$ 1.000.000,00
export const MAX_BUFFER_MIN = 1440; // 24 h (0019) — movido para cá

valorCentavos: z.number().int().min(0).max(MAX_VALOR_CENTAVOS, "O valor vai até R$ 1.000.000,00."),
duracaoMin: z.number().int()
  .min(MIN_DURACAO_MIN, `A duração mínima é de ${MIN_DURACAO_MIN} minutos.`)
  .max(MAX_DURACAO_MIN, `A duração máxima é de ${MAX_DURACAO_MIN} minutos.`),
bufferMin: z.number().int().min(0)
  .max(MAX_BUFFER_MIN, `O intervalo depois do atendimento vai até ${MAX_BUFFER_MIN} minutos.`)
  .optional(),
```

- **Varredura do contrato** (`grep "int()" packages/contracts/src`): no módulo, as únicas
  **entradas** sem teto são estas três. `AgendamentoConfigInput` já tem teto (0019), os lembretes
  têm `.max(43200)`, e os demais `int()` estão em schemas de **saída** (`Servico`,
  `ServicoPublico`, `ItemReserva*`, `ReservaPublica`, `ReservaPainel`), que **não** mudam (C10).
  No `core`, só `admin.ts:82` (`pagina` sem `.max()`) é entrada. Ele fica fora e vai para o roadmap.
- Soma do carrinho: 5 itens × `MAX_VALOR_CENTAVOS` = 5 × 10⁸ < 2³¹. O total não estoura.
- `POST /servicos` (`routes.ts:97`) e `PUT /servicos/:id` (`:105`) já fazem `ServicoInput.parse`
  e ganham o `400` sem mudança de código. Nenhum outro escritor: nem seed nem onboarding criam
  serviço (`servico.create` só em `CriarServicoService.ts:17`).

### D7 — A saudação sem o nome (C9) · #85

`RenderizarNotificacaoService.ts:92` vira `const saudacao = "Olá!";`, com um comentário que
explica o porquê: o nome e o destino são escolhidos pelo mesmo anônimo no mesmo `POST`, e nada
escrito por ele entra no corpo de um e-mail com o nosso remetente. O `html` recebe a mesma
`saudacao` (`:119`), então os dois formatos mudam juntos. O telefone não entra no e-mail.

⚠️ **O que continua entrando é texto do lojista** (guard A1): o nome do estabelecimento (assunto e
abertura) e os nomes de serviço e de profissional. O cadastro é self-service, então esse autor
também pode ser um golpista, mas é identificado, tem e-mail confirmado e pode ser suspenso. Fica
registrado como resíduo no roadmap (confirmar o destino ou teto de envios por destino), fora desta
spec.

### D8 — Painel: a tela de Serviços conta os limites (C8)

- `apps/painel/src/lib/validarServico.ts` (novo): `erroDoServico(v: { valorReais, duracaoMin,
  bufferMin })` devolve a primeira mensagem ou `null`, no molde de `validarConfig.ts:21-51`. As
  regras: valor finito entre 0 e `MAX_VALOR_CENTAVOS / 100`, com no máximo 2 casas (conferido por
  `Math.abs(v * 100 - Math.round(v * 100)) < 1e-6`, porque `0.29 * 100` é `28.999…`); duração
  inteira entre `MIN_DURACAO_MIN` e `MAX_DURACAO_MIN`; intervalo **vazio aceito** (usa o padrão,
  como hoje em `construirInput`, `ServicosPage.tsx:109-118`) ou inteiro de 0 a `MAX_BUFFER_MIN`.
- `ServicosPage.tsx`:
  - valor e duração ganham `min`/`max` nativos a partir das constantes. O `min: 1` do
    react-hook-form da duração passa a `MIN_DURACAO_MIN` (ele já tem o "Inválido." do campo,
    `:179`).
  - o intervalo **não** ganha `max` nativo. Ele fica dentro de um `<details>` que começa fechado
    (`:188-205`), e um controle inválido escondido faz o browser bloquear o envio sem mensagem
    visível (leitor do painel, ajuste 2). Quem barra ali é o `erroDoServico`.
  - `onSubmit` chama `erroDoServico` e dá `toast.erro` antes da mutação, como
    `ConfigPage.tsx:168-170`.
- **Quem barra primeiro** (leitor do painel, ajuste 1): o form não tem `noValidate` (`:162`), então,
  como na 0019 (`validarConfig.ts:17-19`), o balão nativo aparece antes para valor e duração fora
  da faixa. O toast é a segunda linha e a única para o intervalo. Campo vazio em valor e duração
  já é pego pelo `required` do react-hook-form ("Inválido."); o ramo de `NaN` do `erroDoServico`
  existe como garantia da função pura, não como caminho da tela.
- Expediente: o editor já recusa sobreposição (`DisponibilidadePage.tsx:231-249`). O único envio
  sem checagem é o do "voltar ao geral" para `/expediente/impacto`, que o D4 deixa sem a regra.

### D9 — `agendar`: token conferido antes da busca (C4)

- `apps/agendar/src/lib/token.ts` (novo): `tokenReservaValido(t) = TokenOpaco.safeParse(t).success`.
- `useReservaPorToken`: `enabled: tokenReservaValido(token)` (hoje `!!token`,
  `useAgendamento.ts:71`).
- `ReservaTokenPage`: um ramo **antes** do `isLoading` (depois de todos os hooks,
  `ReservaTokenPage.tsx:21-24`, respeitando as regras de hooks) que, com token inválido, mostra a
  mensagem de reserva não encontrada no mesmo cartão do erro. Sem ele, a query desligada cai no
  ramo `isError || !data` e mostra "Algo deu errado" (`ReservaTokenPage.tsx:45-51`).
- **Uma fonte só para o texto** (leitor do agendar, ajuste 2): a página usa a mesma mensagem do
  `404` exportada de `lib/format.ts` (`MENSAGENS.RESERVA_NOT_FOUND`, `:61`, ou uma constante
  derivada dela), e não uma string repetida. Assim o malformado e o inexistente não divergem (R4
  da spec).
- O botão de cancelar só existe com `data` (`:120`), então a mutação não dispara com token
  inválido.
- A camada `lib/api/agendamento.ts` **não** muda: os testes da 0020 que conferem o
  `encodeURIComponent` com `..%2F` continuam valendo como a segunda linha.
- O token na URL sempre sai cru, com 32 caracteres: `navigate` depois de confirmar
  (`AgendarPage.tsx:174`) e o link do e-mail (`RenderizarNotificacaoService.ts:88`). Uma barra
  final ou uma query string não chegam ao `useParams`. Não há regressão para link real.

## Mudanças no contrato (@aurea/contracts)

Todas em `packages/contracts/src/modules/agendamento/index.ts` (exportadas pelo `index.ts` raiz,
que já reexporta o módulo):

| Símbolo | Antes | Depois |
|---|---|---|
| `DataISO` | regex | regex + `refine(diaExiste)` |
| `TokenOpaco`, `TOKEN_OPACO_TAMANHO` | — | novos |
| `ConfirmarReservaInput.segredoHold` | `z.string().min(1)` | `TokenOpaco` |
| `HoldCriado.segredoHold`, `ConfirmarReservaResponse.token` (saída) | `z.string()` | `TokenOpaco` |
| `faixasSobrepostas` | — | nova (pura) |
| `DefinirDisponibilidadeInput` | só `.max(70)` | + `refine` sem sobreposição |
| `MIN_DURACAO_MIN`, `MAX_DURACAO_MIN`, `MAX_VALOR_CENTAVOS` | — | novas, **acima** do `ServicoInput` |
| `MAX_BUFFER_MIN` | declarado em `:189` | **movido** para cima do `ServicoInput` (mesmo valor) |
| `ServicoInput` | sem teto | tetos e piso do D6 |

`DefinirDisponibilidadeInput` vira `ZodEffects`. Seus consumidores (`routes.ts:171,187`, painel via
tipo) só usam `.parse` e `z.infer`, e o tipo inferido não muda. `DataISO` também vira `ZodEffects`
e só é usado como campo de objeto e com `.parse` (crítica N4).

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Não muda. Nenhuma consulta nova. O token é validado **antes** da consulta da reserva, que continua `{ tenantId, token }`. O `DATA_INVALIDA` sai antes de qualquer consulta. | `publicRoutes.ts:141-160`; `CalcularSlotsService.ts:62-75`; guard: GO |
| Entitlement | Não muda. As rotas tocadas mantêm o portão (`comEntitlement`/`comCarveOut` no público; `ensureEntitlement` no router privado, `routes.ts` via `agendamentoRoutes.use`). A validação nova roda **dentro** do handler, depois do portão, então não abre nada para quem não tem assinatura. `publicRoutes.gate.spec.ts` continua travando a allowlist, sem rota nova. | `publicRoutes.ts:53-64`; `publicRoutes.gate.spec.ts:33-34`; testes 401/402 no HTTP de serviços (T-API-6); guard: GO |
| Superfície pública endurecida | **Objetivo da spec.** Validação forte: data real (D1), token exato (D3), `segredoHold` com teto (D3). Anti-abuso: sem sobreposição na escrita (D4) e piso no serviço (D6), o que tira o multiplicador da resposta de slots. Exposição mínima: nada do anônimo no corpo do e-mail (D7). Falha fechada no motor (D2). Rate-limit inalterado. O `ItemHoldInput.inicio` já recusa data impossível (`datetime()` do zod 3.25.76, conferido pelo guard). | D1–D7; testes HTTP públicos (T-API-1, T-API-4); guard: GO com ajustes (aplicados) |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| `2026-09-99` chega ao Prisma como `Invalid Date` hoje | ✅ | recorte por texto `CalcularSlotsService.ts:118-119`; `ReservasOcupadasPrisma.ocupados` `:153-159` → `ReservasOcupadasProvider.ts:62-66` |
| O Prisma recusa `Invalid Date` com erro que vira `500` | ✅ | script contra o `@prisma/client` 5 do repo, sem banco (2026-09-24): `PrismaClientValidationError: … Provided Date object is invalid`; `errorHandler.ts:46-50` não tem ramo para ele |
| Todo token/segredo sai de `gerarTokenOpaco` (32 chars base64url) | ✅ | `tokens.ts:7-9`; usos: `CriarHoldService.ts:164,199`, `ReagendarItemService.ts:96`; sem default no schema |
| Nenhum consumidor usa `DataISO` como `ZodString` | ✅ | `grep DataISO`: `index.ts:272-273,290` (campos), `routes.ts:331-332` (`.parse`) |
| Os chamadores internos do motor passam `YYYY-MM-DD` | ✅ | `hojeNoFuso` (`tempo.ts`); `CriarHoldService.ts:117,151-152`; `ReagendarItemService.ts:77,83-84` |
| O nome do consumidor só entra no e-mail pela saudação | ✅ | `RenderizarNotificacaoService.ts:92` (texto) e `:119` → `:189` (HTML, escapado); assunto sem ele (`:91`) |
| O resto do e-mail é texto **confiável** | ❌ → corrigido | é texto do lojista, e o cadastro é self-service (guard A1). Não bloqueia, porque é autor identificado; vira resíduo no roadmap (D7) |
| O painel só envia faixas sem sobreposição | ⚠️ → contornado | o editor sim; o "voltar ao geral" reenvia o gravado para `/expediente/impacto` (`DisponibilidadePage.tsx:533-536`). Por isso o D4 não põe a regra no `ImpactoExpedienteInput` |
| Não há dado legado fora das regras novas | ✅ | `/db-query` no dev (2026-09-24): 2 serviços e 20 faixas, nenhum fora dos limites e nenhuma sobreposição; produção não existe |
| A tela de Serviços não tem validação pura hoje | ✅ | `ServicosPage.tsx:135-148` (vai direto a `construirInput`) |
| `agendar` sem jsdom: teste de página não roda | ✅ | sem `test` no `vite.config.ts`; testes de módulo puro e de gate textual (`submissoes.gate.spec.ts:21-36`) |
| Rotas de serviço e expediente fazem `parse` do contrato | ✅ | `routes.ts:97,105,171,187,198` |
| `test`/`typecheck`/`lint` existem em contracts, api, painel e agendar | ✅ | `package.json` de cada um (crítica N8) |

As duas premissas que não se sustentaram como escritas foram corrigidas no desenho (D4, D5, D7) e
nenhuma sustenta uma tarefa.

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/index.ts`: D1, D3, D4, D6.
- `packages/contracts/src/modules/agendamento/expediente.spec.ts`: `faixasSobrepostas` e o
  `refine` do `DefinirDisponibilidadeInput` (D4).
- `packages/contracts/src/modules/agendamento/superficie.spec.ts` (novo): `DataISO`, `TokenOpaco`,
  `ServicoInput`.

### api
- `src/modules/agendamento/services/slots/CalcularSlotsService.ts`: D2.
- `src/modules/agendamento/publicRoutes.ts`: `TokenParam = TokenOpaco`.
- `src/modules/agendamento/services/notificacoes/RenderizarNotificacaoService.ts`: D7.
- Testes novos: `superficie.http.spec.ts` (slots públicos com data impossível, horários privados,
  rotas de token, `segredoHold`), `servicos.http.spec.ts` (tetos, 401/402),
  `expediente.http.spec.ts` (sobreposição nos dois `PUT`; o `impacto` continua aceitando),
  `services/reservas/tokens.spec.ts` (gerador ↔ schema).
- Testes alterados: `slots.spec.ts` (`DATA_INVALIDA`, e o hold extremo), `notificacoes.spec.ts`
  (saudação), `contracts.spec.ts` (tetos).
- **Fixtures que o formato exato quebra.** Trocar por um valor **real** de 32 caracteres
  (`gerarTokenOpaco()` ou `"A".repeat(32)`), nunca afrouxando a asserção:
  - `core/subscriptions/assinatura.http.spec.ts:204,213,233` (`"a".repeat(30)`). O teste de
    CARVE-OUT (`:200-207`) **tem** de continuar esperando `RESERVA_NOT_FOUND`.
  - `reservas.http.spec.ts:185` (`tok_de_outro_tenant_123`).
  - `segredoHold: "abc"` em `reservas.http.spec.ts:125`, `confirmar.nome.http.spec.ts:44` e
    `contracts.spec.ts:136`. Em `reservas.http.spec.ts:121-126`, os testes "400 telefone", "400
    e-mail" e "400 reservaId" passariam pelo motivo errado (o `segredoHold`), então ao menos um
    deles passa a conferir o `path` do issue (crítica A4).

### painel
- `src/lib/validarServico.ts` + `validarServico.spec.ts` (novos).
- `src/pages/agendamento/ServicosPage.tsx`.

### agendar
- `src/lib/token.ts` + `token.spec.ts` (novos).
- `src/lib/format.ts`: exportar a mensagem de reserva não encontrada.
- `src/hooks/useAgendamento.ts`, `src/pages/ReservaTokenPage.tsx`.
- Gate textual novo (no molde de `submissoes.gate.spec.ts`): o hook usa `tokenReservaValido` no
  `enabled`, e a página o consulta antes de `reserva.isLoading`.
- Fixtures `segredoHold: "abc"` em `lib/api/agendamento.spec.ts:43` e
  `lib/validarDadosConsumidor.spec.ts:16`. Teste novo: `mensagem({ segredoHold: "abc" })` →
  `MSG_GENERICA` (o texto "Link inválido." do issue nunca aparece no formulário).

## Ordem de execução

1. **api: o teste HTTP vermelho do #82, com o contrato antigo** (crítica A3). A api lê o `dist` de
   `@aurea/contracts`, então o teste é escrito e rodado **antes** de editar e rebuildar o
   contrato, e o `500` fica registrado.
2. contracts (schemas + testes; `build`).
3. api (D2, D3, D7, fixtures, testes).
4. painel → agendar.
5. typecheck/lint/test de tudo.

## Riscos / rollback

- **Rollback:** sem migration e sem mudança de forma de API. Reverter o merge desfaz tudo.
- **R1 — `segredoHold` estrito durante o deploy.** Um hold criado antes do deploy tem segredo do
  mesmo gerador, então passa. Não há janela de incompatibilidade.
- **R2 — números de produto** (5 / 720 / R$ 1 milhão): ver R1 da spec.
- **R3 — o `dist` dos pacotes.** O painel e o agendar consomem o `dist` de `@aurea/contracts`.
  Rebuildar depois de mexer no contrato (memória "dist velho na troca de branch"). Um `dist` velho
  deixaria o agendar com o `segredoHold` antigo, o que é inofensivo, mas também sem o
  `TokenOpaco`, o que quebra o build.
