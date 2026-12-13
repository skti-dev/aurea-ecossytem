# Crítica adversarial — [0019] Teto da janela de agendamento

- **Data:** 2026-09-24
- **Alvo:** `spec.md`, `plan.md`, `tasks.md` desta pasta
- **Confiança:** alta
- **Veredito:** **GO com ajustes**

Nenhuma premissa da tabela do plano caiu, e as três invariantes estão garantidas pelo código
existente, não só afirmadas. Os ajustes são de texto e de teste: uma justificativa de escopo e um
passo do teste manual se apoiam em algo que o código não faz (a prévia), e faltam dois casos de
teste que pegariam erros plausíveis na implementação.

---

## Premissas: conferência independente

| Premissa (plano/spec) | Status | Evidência |
|---|---|---|
| `antecedenciaMaxDias` só é lido para o horizonte em `CalcularSlotsService` e no motor puro | ✅ | `grep` em `apps/` e `packages/`: só `CalcularSlotsService.ts:103,162`, `gerarSlots.ts:36,56` e `selects.ts:75` (select, sem cálculo). Painel e agendar **não** leem o campo fora da `ConfigPage`. |
| Hold, reagendamento e horários do painel passam por `CalcularSlotsService` | ✅ | `CriarHoldService.ts:59,148`, `ReagendarItemService.ts:39,79`, `HorariosReagendamentoService.ts:27`, `publicRoutes.ts:100`, `routes.ts:210` |
| O front não calcula o horizonte a partir da config | ✅ | agendar: janela fixa de 21 dias (`apps/agendar/src/hooks/useAgendamento.ts:9`), e o servidor recorta. Painel: `ReagendarPicker.tsx:25` (30 dias fixos) e `PreviaCalendario.tsx:7` (13 semanas fixas). `SeletorDia` (`packages/ui/src/seletor-dia.tsx`) só desenha os dias que recebe. Linha antiga acima de 365 **não** faz front e back divergirem. |
| O `GET /config` não faz parse da saída | ✅ | `routes.ts:239-244` → `ObterConfigService.ts:15-19` devolve a linha do Prisma. O único `parse` é o dos padrões (`:19`). O painel só tipa (`lib/api/agendamento.ts:113`). Nenhum `AgendamentoConfig.parse` no repo (busca). |
| Inteiro acima de 2³¹ vira `500` | ✅ | Coluna `Int` (`schema.prisma:247`). O zod aceita qualquer inteiro de JS (`index.ts:180`). O `errorHandler` só trata `AppError`, `ZodError` e `StripeError` (`errorHandler.ts:8,16,37`). Erro do Prisma cai no genérico `500` (`:46-50`). *As linhas citadas na spec (`47-51`) estão um a mais; as do plano (`46-50`) estão certas.* |
| O form do painel usa validação nativa | ✅ | `<form onSubmit=…>` sem `noValidate` (`ConfigPage.tsx:206`) |
| Testes existentes com `antecedenciaMaxDias: 400` não quebram | ✅ | `motor.spec.ts:21` chama o `gerarSlots` puro, que o plano **não** recorta. `slots.spec.ts:189` pede `ate = 2024-04-01` com `agora = 2024-01-01`. Com o recorte, o horizonte cai para `2024-12-31`, ainda muito além, e o `422 JANELA_MUITO_LONGA` continua saindo. |
| Os tetos não colidem com nada | ✅ | 720 h = 43.200 min, o mesmo teto dos lembretes (`index.ts:196`). 365 > `DIAS_CARVE_OUT` 90 (`assinatura.ts:45`) > padrão 60. `JANELA_MAX_DIAS` 62 (`CalcularSlotsService.ts:28`) é a largura de **uma** consulta, e é independente. Nenhum `MAX_ANTECEDENCIA*`/`MAX_BUFFER*` existe hoje (busca). |
| O pacote reexporta o módulo | ✅ | `packages/contracts/src/index.ts:9` |

Um fato que **reforça o C3**: hoje, uma linha com um valor perto de `2147483647` (aceito pelo zod
e cabe no `Int`) faz o `DateTime.plus({ days })` passar do alcance do Luxon. `toFormat` devolve
`"Invalid DateTime"`, e `ate > "Invalid DateTime"` é sempre falso na comparação de string
(`'2' < 'I'`). Com isso o recorte civil (`CalcularSlotsService.ts:102-106`) **desliga em
silêncio** e o horizonte fica sem fim. O `Math.min` do D2 fecha esse caminho também. Vale citar
isso no comentário do recorte.

---

## Achados

### 1. 🟠 Média: a spec usa a prévia do calendário para coisas que ela não faz

- **Spec, "Fora" (coerência entre campos):** diz que o dano é só do lojista "e o painel mostra a
  prévia". Isso é **falso**. `PreviaCalendario` lê só `atendeFeriadosNacionais` da config
  (`PreviaCalendario.tsx:31-32`), ignora `antecedenciaMinHoras`/`antecedenciaMaxDias`, projeta o
  expediente (`porDia`) e só aparece na **Disponibilidade** (`DisponibilidadePage.tsx:405,554`),
  não na `ConfigPage`. Um lojista com `antecedenciaMinHoras ≥ antecedenciaMaxDias × 24` continua
  vendo uma prévia cheia enquanto o cliente vê a agenda vazia.
- **tasks.md, DoD manual:** "a prévia do calendário não passa de 365 dias" é um passo **vazio**.
  A prévia tem teto fixo de 13 semanas (`PreviaCalendario.tsx:6-7`) e nada tem a ver com o
  horizonte. Nenhuma tela chega perto de 365 dias: o agendar pede 21 (`useAgendamento.ts:9`) e
  o reagendar pede 30 (`ReagendarPicker.tsx:25`). Augusto não tem como validar isso no browser.

**Ajuste:** (a) reescrever a justificativa do "Fora". A coerência entre campos continua fora,
mas porque o dano é do próprio lojista, e hoje **sem** feedback visual. Registrar isso no item
novo do roadmap. (b) Trocar o passo manual por algo verificável: "366 é barrado ao salvar; 365
salva; um valor já gravado acima do teto aparece no campo e só barra ao salvar". O recorte do
horizonte é provado pelo teste unitário do C3, não no browser.

### 2. 🟠 Média: o teste do C3 não pega a metade "por instante" do recorte

O D2 diz, e com razão, que o valor recortado tem de ir **também** ao `gerarSlots`
(`CalcularSlotsService.ts:162` → `gerarSlots.ts:56`). A task, porém, pede só "uma linha de 400
dias devolve o horizonte de 365". Esse teste passa mesmo que o implementador esqueça o `:162`.
O recorte civil (`:102-106`) já corta os dias depois de `hoje+365`, e o `maxInstante` com 400 só
faria diferença **dentro** do último dia.

**Ajuste:** o teste em `slots.spec.ts` precisa de um expediente no dia `hoje+365` com uma faixa
que comece **depois** da hora de `agora`, e deve afirmar que esses slots não aparecem. Assim os
dois lados do recorte ficam presos (civil: `dias` termina em `hoje+365`; por instante: nada
depois de `agora + 365 × 24 h`).

### 3. 🟡 Baixa: no navegador, o toast do C5 nunca aparece para acima do teto

Com `max={MAX_…}` no input e o form sem `noValidate`, o navegador barra o submit **antes** do
`handleSubmit` e mostra o balão nativo ("o valor deve ser menor ou igual a 365", no idioma do
navegador). O `onSubmit` nem roda. O plano admite isso ("segunda linha"), mas a spec (C5) e o
DoD manual ("recusado com mensagem") dão a entender que o lojista vê o toast leigo.

O mesmo vale para o C4: uma linha antiga acima de 365 (hoje não existe, confirmado por
`/db-query`) trava o Salvar de **qualquer** alteração do formulário, com o balão nativo focando
o campo, até o lojista baixar o valor. É o comportamento desejado ("barrado ao salvar"), mas a
mensagem é a do navegador, não "a mensagem do teto". Aceitável. **Ajuste:** deixar isso escrito
no C4/C5 para o teste manual não parecer uma falha.

Detalhe: **não** colocar `max` também nas regras do `register(...)` do react-hook-form. Com uma
regra do RHF que falha, o `onSubmit` não roda e **nada** aparece, porque a tela não renderiza
`errors`. Os `min` que já existem em `ConfigPage.tsx:248,269,291` já têm esse efeito mudo.

### 4. 🟡 Baixa: `erroDaConfig` também precisa recusar o campo vazio (`NaN`)

Com `valueAsNumber`, um campo apagado vira `NaN`. O RHF pula `min`/`max` quando o valor é `NaN`,
e o `<input type="number">` vazio é válido para o navegador, porque não tem `required`. Hoje esse
`NaN` chega ao `onSubmit`, o diff mostra "NaN dias", o axios serializa como `null` e o servidor
devolve `400 "Dados inválidos."`. A função pura é o lugar certo para fechar isso: usar
`!Number.isInteger(x) || x < mín || x > máx` nos três campos, como os lembretes já fazem
(`ConfigPage.tsx:165`). **Ajuste:** incluir `NaN` e um valor decimal nos casos do
`validarConfig.spec.ts`, além de borda e borda + 1.

### 5. 🟡 Baixa: mover os lembretes para a função pura preserva o comportamento, com uma condição

As três regras (`ConfigPage.tsx:160-172`) são puras sobre `v`. Mover preserva o comportamento
se a função mantiver: (a) o fallback `v.lembretesMinutosAntes ?? []`, porque `obterConfig` é
cast e não parse (`:61-62,128`); (b) a ordem (quantidade → faixa → duplicata); e (c) os textos
exatos. O resto do `onSubmit` (diff vazio → `toast.info`, `setPendente`) fica no componente.
Sem objeção, só registrar (a) no critério da task.

### 6. 🟡 Baixa: a mensagem PT-BR do contrato não chega ao lojista pelo servidor

Um `400` do `PUT /config` sai como `message: "Dados inválidos."` com a mensagem do teto só
dentro de `issues` (`errorHandler.ts:16-22`), e o `mensagemErro` do painel lê só `message`
(`apps/painel/src/lib/erros.ts:2-4`). Isso não bloqueia nada, porque o painel barra antes (nativo
e função pura). Mas "com mensagem em PT-BR" no C1 vale para quem consome a API, não para o toast.
Sem ajuste obrigatório.

### 7. 🟡 Baixa: `MAX_BUFFER_MIN` é contornável pelo `bufferMin` do serviço

O motor usa `servico.bufferMin ?? config.bufferPadraoMin` (`CalcularSlotsService.ts:154`), e
`ServicoInput.bufferMin` segue sem teto (`index.ts:38`). O teto do padrão fecha o `500` do
formulário de config, mas não o do intervalo em si. A spec já tira isso do escopo ("outros
inteiros sem teto"). **Ajuste:** no item novo do roadmap, dizer que ele deve reusar
`MAX_BUFFER_MIN`, para não nascer uma segunda constante para a mesma regra.

### 8. ⚪ Info: referências de linha levemente deslocadas

A spec cita `errorHandler.ts:47-51`, e o certo é `46-50`. O plano cita a dica da antecedência
máxima em `ConfigPage.tsx:276-278`, e o `<p>` está em `274-276`. Nada muda no desenho.

---

## Dimensões

- **Produto:** resolve o #28. Fecha o horizonte público sem fim, o `500` por estouro e a razão
  escrita da carve-out. A decisão "leitura tolerante, escrita estrita" é coerente, e o risco que
  o roadmap apontou (linhas acima do teto) foi conferido no banco.
- **Direção cross-app:** `contracts` (constantes + `.max()`) → `api` (parse na rota + recorte
  no motor) → `painel` (input + função pura lendo as mesmas constantes). O agendar fica de fora,
  e com razão: não lê config e só consome slots já recortados.
- **Invariante 1 (tenant):** não muda. `/config` usa `req.tenant!.id` (`routes.ts:242,250`), e a
  PK é `tenantId` (`schema.prisma:244`). Nenhuma consulta nova.
- **Invariante 2 (entitlement):** `agendamentoRoutes.use(ensureAuthenticated, withTenant,
  ensureEntitlement("agendamento"))` (`routes.ts:82-86`). O `config.http.spec.ts` proposto trava
  401/402 no padrão de `impacto.http.spec.ts:105-120`. É viável, só precisa acrescentar
  `agendamentoConfig.upsert` ao `prismaMock`.
- **Invariante 3 (superfície pública):** endurecida. Nenhuma rota pública muda, e o horizonte
  que um anônimo pode enumerar (`publicRoutes.ts:100`, com rate-limit em `:54`) fica limitado a
  cerca de 6 janelas de 62 dias por par profissional × serviço. O `hold` revalida pelo mesmo
  serviço (`CriarHoldService.ts:148`), então não dá para reservar além do teto.
- **Padrões:** contrato como fonte única (igual a `MAX_LEMBRETES`), teste HTTP com a cadeia
  real, PT-BR. O painel pede "react-hook-form + zod" (`apps/painel/CLAUDE.md:9`). A função pura
  à mão repete regras do contrato, o que é aceitável porque o form já é assim e as mensagens
  são leigas, e ela lê as constantes, então os números não divergem.
- **Escopo / tasks↔plano:** coerentes. Os arquivos do plano batem com as tasks. A task do motor
  não cita `slots.spec.ts` pelo nome, mas o critério cobre (reforçar com o achado 2).
- **Riscos / rollback:** reverter o commit basta. Sem migration e sem dado alterado.

## Ajustes pedidos (para virar GO)

1. Reescrever a justificativa da prévia no "Fora" e trocar o passo manual da prévia (achado 1).
2. Teste do C3 com slot no último dia depois da hora de `agora` (achado 2).
3. C4/C5 dizendo que no navegador quem barra é o balão nativo; não usar `max` nas regras do RHF
   (achado 3).
4. `validarConfig.spec.ts` com `NaN` e decimal; critério da task com o fallback `?? []`
   (achados 4 e 5).
