# [0019] Teto da janela de agendamento

- Status: concluída
- Tipo: correção
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

> Item **#28** do roadmap. Achado do `/invariantes-guard` da `core/0004`, que contornou o sintoma
> com o teto de 90 dias da carve-out (`DIAS_CARVE_OUT`) e deixou a causa raiz aberta.

## Problema / motivação

`AgendamentoConfigInput.antecedenciaMaxDias` é `z.number().int().positive()`, **sem `.max()`**
(`packages/contracts/src/modules/agendamento/index.ts:180`). Um lojista pode configurar a agenda
aberta por 3.650 dias, ou por 3.000.000.000.

O teto existe e está em lugar nenhum:

1. **O horizonte é o que o público anônimo pode varrer.** Cada consulta de slots tem teto de
   janela (`JANELA_MAX_DIAS = 62`, `CalcularSlotsService.ts:28`), mas o horizonte
   (`CalcularSlotsService.ts:102-105`) decide **quantas janelas** existem. Sem teto, é uma
   superfície pública sem fim, e o consumidor-final pode marcar para daqui a anos.
2. **A cauda da carve-out foi limitada por fora.** Três lugares explicam o `DIAS_CARVE_OUT` pela
   falta deste teto (`core/assinatura.ts:39`, `ProcessarNotificacaoService.ts:34`,
   `notificacoes.spec.ts:220`). O remendo funciona, mas a razão escrita deixa de ser verdade.
3. **Estouro vira `500`.** A coluna é `Int` (32 bits, `schema.prisma:247`), e o zod aceita
   qualquer inteiro de JS. Um `PUT /config` com `antecedenciaMaxDias: 3000000000` passa pela
   validação e estoura no Prisma, que o `errorHandler` devolve como **500 "Erro interno"**
   (`errorHandler.ts:46-50`), em vez de um `400` que explique. Os dois irmãos no mesmo formulário,
   `antecedenciaMinHoras` e `bufferPadraoMin`, têm o mesmo defeito.
4. 🔴 **Hoje o horizonte pode sumir em silêncio** (achado do `invariantes-guard`). Com
   `antecedenciaMaxDias = 100000000`, que cabe no `Int`, o `plus({ days })` do Luxon devolve uma
   data inválida, e o horizonte vira a string `"Invalid DateTime"`. A comparação
   `ate > horizonte` é por texto, e `'9' < 'I'`, então o recorte **desliga**
   (`CalcularSlotsService.ts:102-106`). O limite por instante (`gerarSlots.ts:56`) também não
   segura, porque o número continua finito. Um anônimo consegue consultar e reservar no ano 9999
   pelo `agendar`. É violação da invariante 3 **hoje**, e só depende de o lojista gravar o valor.

## Resultado esperado (critérios de aceite)

1. **C1 — tetos no contrato, fonte única.** Constantes exportadas de `@aurea/contracts`:
   `MAX_ANTECEDENCIA_DIAS = 365`, `MAX_ANTECEDENCIA_MIN_HORAS = 720` (30 dias) e
   `MAX_BUFFER_MIN = 1440` (24 h). `AgendamentoConfigInput` aplica `.max()` com mensagem em
   PT-BR. Os padrões não mudam (60 / 0 / 0).
2. **C2 — o `PUT /config` recusa acima do teto com `400 VALIDATION_ERROR`,** inclusive valores
   acima de 2³¹, que hoje viram `500`. Teste HTTP de verdade na rota, com a cadeia de
   middlewares real.
3. **C3 — o motor nunca passa do teto, mesmo com uma linha antiga acima dele.** O horizonte usa
   `min(config.antecedenciaMaxDias, MAX_ANTECEDENCIA_DIAS)`. É o **único** ponto de leitura
   (hold, reagendamento e horários do painel passam por `CalcularSlotsService`).
4. **C4 — leitura tolerante, escrita estrita.** O `GET /config` continua devolvendo o valor
   gravado, sem parse. Uma linha acima do teto não quebra a tela, e o lojista só é barrado ao
   salvar. É o mesmo desenho da `0016` (`consumidorEmail`). ⚠️ Consequência aceita: com uma linha
   antiga acima do teto, a validação nativa do input impede salvar **qualquer** alteração do
   formulário até o lojista corrigir aquele campo. É o comportamento desejado, porque o valor
   gravado nunca valeu (o motor já o recortava). **Sem
   migration**: no dev, o único `agendamento_config` tem `60` (conferido com `/db-query` em
   2026-09-24), e produção não existe.
5. **C5 — o painel conta o teto antes de o servidor recusar.** Os três inputs ganham `max`, e a
   dica de "Antecedência máxima" diz "no máximo 365". No browser, quem barra primeiro é a
   **validação nativa** (o form não tem `noValidate`), com o balão do navegador. A validação do
   `onSubmit` (toast leigo, no padrão dos lembretes em `ConfigPage.tsx:158-172`) é a segunda
   linha, e também recusa campo vazio (`NaN`) e valor decimal, que hoje escapam das duas. Ela sai
   do componente para uma função pura testada, sem mudar a ordem nem o texto das regras dos
   lembretes. Os tetos **não** entram nas regras do react-hook-form, porque ali uma recusa
   bloqueia o submit sem mensagem nenhuma.
6. **C6 — os comentários que citam "não tem teto" passam a dizer a verdade.** O `DIAS_CARVE_OUT`
   (90) continua sendo o limite **operante** da carve-out, porque 90 < 365. A razão escrita muda:
   o teto do horizonte existe, mas é maior que a carve-out.

## Escopo

- **Dentro:** `packages/contracts` (tetos), `apps/api` (recorte no motor, testes do contrato e HTTP,
  comentários da carve-out) e `apps/painel` (inputs, dica, validação pura com teste).
- **Fora:**
  - **Coerência entre campos** (`antecedenciaMinHoras` ≥ `antecedenciaMaxDias × 24` deixa a
    agenda sempre vazia). Hoje isso é dano só para o próprio lojista. A `PreviaCalendario` **não**
    avisa: ela ignora os campos de antecedência e fica em outra aba. Fica no roadmap.
  - **Os outros inteiros sem teto do módulo** (`ServicoInput.duracaoMin`, `bufferMin`,
    `valorCentavos` e outros): mesma classe do estouro para `500`, mas em telas e rotas diferentes.
    Vira item próprio no roadmap. O `bufferMin` do serviço contorna o `MAX_BUFFER_MIN`, e o item
    novo deve reusar a mesma constante.
  - **Achados antigos do `invariantes-guard`** (não bloqueiam, vão para o roadmap): `DataISO`
    aceita datas impossíveis (`2026-13-01`), e a largura vira `NaN` e escapa do
    `JANELA_MAX_DIAS`; e o expediente aceita faixas sobrepostas com `duracaoMin = 1`, o que infla a
    resposta pública de slots.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** não muda. A config é por `tenantId` (PK) e continua lida e gravada
  pelo tenant da sessão (`withTenant`). Nenhuma consulta nova.
- **Entitlement:** não muda. `/config` segue sob `ensureEntitlement("agendamento")`. Trava por
  teste HTTP (401/402) junto do C2.
- **Superfície:** a escrita é privada. O efeito, porém, é **na superfície pública**: o horizonte
  limita o que um anônimo pode enumerar e reservar pelo `agendar`. Esta spec **endurece** a
  invariante 3 (teto de exposição) sem tocar em nenhuma rota pública.

## Impacto por app

- contracts: 3 constantes + 3 `.max()`.
- api: `CalcularSlotsService` com o recorte; testes de contrato, do motor e HTTP; 3 comentários.
- painel: `ConfigPage` (inputs `max`, dica, `onSubmit` chamando a validação pura) e
  `lib/validarConfig.ts` com teste.
- agendar: nenhum. A superfície pública só enxerga o horizonte recortado.

## Contratos de API envolvidos

`PUT /modules/agendamento/config`, que passa a recusar acima do teto com `400`. Mesma forma de
entrada e de saída.

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Riscos / questões em aberto

- **R1 — 365 é escolha de produto.** Cobre com folga o caso comum (o padrão é 60) e agendas longas
  como clínicas e eventos anuais. Se um lojista real precisar de mais, é uma constante.
- **R2 — 720 h para a antecedência mínima e 24 h para o intervalo** existem para fechar o estouro e
  o absurdo, não para modelar negócio. Os dois estão muito acima de qualquer uso plausível.
