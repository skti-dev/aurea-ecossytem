# invariantes-guard — [0021] Endurecimento da superfície pública do agendamento

- **Alvo:** `spec.md`, `plan.md` e `tasks.md` desta pasta (primeira versão), contra o código de
  `staging` em 2026-09-24.
- **Método:** construir cenários concretos de violação **com o plano já implementado**. Experimentos
  só em memória (`node -e` com o zod e o luxon do repo). Nenhum arquivo do repo foi alterado.

## Veredito

| Invariante | Veredito | Resumo |
|---|---|---|
| 1. Isolamento por tenant | **GO** | Nenhuma consulta nova e nenhuma rota nova. O token é validado no handler, antes da consulta da reserva, que segue `{ tenantId, token }`. |
| 2. Entitlement | **GO** | As cadeias não mudam: privada `ensureAuthenticated → withTenant → ensureEntitlement`, pública `rateLimit → withTenant → comEntitlement/comCarveOut`. Toda validação nova roda depois do portão. |
| 3. Superfície pública endurecida | **GO com ajustes** | Todos os cenários anônimos fecham. Os ajustes são de afirmação e de números (A1–A4), e já foram aplicados aos artefatos. |

**Geral: GO com ajustes (aplicados).**

## Cenários tentados (invariante 3)

1. **Data impossível em `/slots`** (`2026-09-99`): D1 → `400`; D2 cobre os chamadores internos.
2. **Datas válidas extremas** (`de=0001-01-01&ate=<horizonte>`): o recorte (`CalcularSlotsService.ts:118-119`)
   roda antes do `coletarFeriados` (`:166`), e o horizonte tem teto de 365 dias. Janela > 62 dias
   → `422`. `9999-…` → resposta vazia.
3. **Data impossível em `ItemHoldInput.inicio`** (buraco irmão): **já fechado**. O
   `z.string().datetime()` do zod 3.25.76 recusa `2026-02-30T10:00:00Z`, `2026-09-99T…`,
   `2026-13-01T…` e `T24:00` (executado). O `INICIO_INVALIDO` (`CriarHoldService.ts:97-100`) é a
   segunda linha.
4. **Instante extremo no hold** (`0000-01-01T00:00:00+23:59`): hoje dá `409`; com o D2, `400
   DATA_INVALIDA`, sem chegar ao Prisma. → **A4**.
5. **Passo zero no `gerarSlots`**: impossível. `duracaoMin` é `positive()` e `bufferMin` é
   `min(0)` desde `aae3d9e`, e as únicas escritas passam por `ServicoInput`.
6. **Token malformado** (`%2e%2e%2f`, 31/33 chars): recusado; `segredoHold` ganha teto.
7. **E-mail (#85):** um renderizador só; o nome do consumidor só entra na `saudacao` (`:92`), que
   alimenta texto e HTML. O D7 fecha o vetor do **anônimo**. → ver **A1**.

## Achados

- **A1 — o vetor de phishing continua aberto pelo texto do lojista.** A premissa do D7 ("os itens
  são do lojista") trata esse texto como confiável, mas o cadastro é self-service
  (`core/cadastro.ts:3-13`). Cenário: um golpista confirma o próprio e-mail, dá ao estabelecimento
  o nome "Clique em https://golpe.example" (passa no `nomeExibivel`) e reserva no próprio link com
  o e-mail da vítima. A URL sai no **assunto** e na abertura, com o nosso remetente. Não é B porque
  o autor é identificado, tem e-mail confirmado e pode ser suspenso.
  → **Aplicado:** D7 e a tabela de premissas corrigidos; resíduo no roadmap (T-F1).
- **A2 — números de tamanho da resposta errados.** `larguraDias ≤ 62` são **63** dias civis: com 5
  min, ~18.144 slots, e não 17.856; com um serviço legado de 1 min, 90.720.
  → **Aplicado:** R2 da spec corrigido. O legado não existe: `/db-query` no dev, sem nenhum serviço
  abaixo de 5 min, e produção não existe.
- **A3 — redação do T-API-4.** "`reserva.findFirst` não chamado", e não "antes de qualquer
  consulta": o portão de assinatura consulta antes do handler.
  → **Aplicado.**
- **A4 — o D2 muda o status do hold extremo** (`409` → `400`). Inofensivo, mas registrar e testar.
  → **Aplicado:** D2 e T-API-3.

## Observações para o roadmap (não bloqueiam)

- **O1** — `bloqueio.findMany` sem filtro de data (`CalcularSlotsService.ts:143-149`) e checagem
  `O(slots × ocupados)` (`gerarSlots.ts:88`). Só o lojista controla o volume.
- **O2** — `mensagensWhatsApp.ts:19-20,41` põe a primeira palavra do nome do consumidor no texto
  pré-preenchido que o lojista envia do próprio número. Há revisão humana e não passa pela nossa
  infra. Junto do #86.
- **O3** — e-mail de confirmação para endereço de terceiros, limitado só por rate-limit e holds por
  IP. Depois do D7 o conteúdo é fixo, mas não há teto por destino como o do onboarding.
- **O4** — offsets estranhos (`+99:99`) passam no zod e no luxon. Inofensivo: o slot é revalidado.
