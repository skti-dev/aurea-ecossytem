# Crítica — [0016] Contato com o consumidor

> Rodada de verificação adversarial da Fase 3 do `/kickoff`, 2026-08-17.
> **Sem subagentes** (instrução permanente do usuário) — leitura e falsificação diretas,
> com o wiring real das rotas conferido no código.

## Veredito global: **GO com ajustes** (ajustes já aplicados)

| Dimensão | Veredito |
|---|---|
| Invariante 1 — isolamento por tenant | ✅ **GO** |
| Invariante 2 — entitlement | ⚠️ **GO com ajustes** (limitação aceita e registrada) |
| Invariante 3 — superfície pública endurecida | ⚠️ **GO com ajustes** (2 testes adicionados) |
| Produto / escopo | ⚠️ **GO com ajustes** (1 alternativa não considerada — registrada) |
| Direção cross-app e padrões | ✅ **GO** |
| Tasks ↔ plano | ✅ **GO** |

Nenhum cenário de violação plausível sobreviveu ⇒ **nenhum NO-GO**.

---

## 1. Isolamento por tenant — **GO**

**Wiring confirmado no código (não presumido):**

- Público: `Router({ mergeParams: true })` + `.use(rateLimitPublicoLeitura, withTenant,
  ensureEntitlement("agendamento"))` — `publicRoutes.ts:39-45`.
- Privado: `.use(ensureAuthenticated, withTenant, ensureEntitlement("agendamento"))` —
  `routes.ts:80-84`.
- `withTenant`: com `req.user` → `req.user.tenantId`; anônimo → slug do path —
  `withTenant.ts:24-26,41-47`. **Nunca header/param na superfície privada.**

**Tentativas de falsificação:**

| # | Cenário construído | Resultado |
|---|---|---|
| 1 | Confirmar a reserva de **outro** tenant mandando o `reservaId` certo para um `tenantSlug` diferente | ❌ **falha**: `ConfirmarReservaService.ts:47-50` usa `findFirst({ id, tenantId, status: "hold" })` com o `tenantId` do slug → 404. **Esta spec não toca esse caminho.** |
| 2 | A obrigatoriedade do e-mail introduz alguma consulta nova sem `tenantId` | ❌ **falha**: a mudança é **só de schema zod**, executada em `publicRoutes.ts:106` **antes** de qualquer acesso a dado. Zero consulta nova. |
| 3 | O componente de (B) alcança dado de outro tenant | ❌ **falha**: 100% cliente, alimentado por `ReservaPainel`, que vem da rota privada já filtrada e **não carrega `tenantId`** (`contracts/.../index.ts:630-650`). Nenhuma requisição nova. |
| 4 | O texto pré-preenchido vaza identificador interno (`reserva.id`, token, `tenantId`) | ⚠️ **possível por erro de autoria** — não é estrutural, mas nada no plano proibia. **Ajuste aplicado:** critério explícito na tarefa **B6** (só nome, serviço, profissional, data/hora, estabelecimento). |

## 2. Entitlement — **GO com ajustes**

| # | Cenário construído | Resultado |
|---|---|---|
| 1 | Tenant com assinatura suspensa confirma reserva pela rota pública | ❌ **falha**: `ensureEntitlement("agendamento")` roda em **todas** as rotas do router público (`publicRoutes.ts:41-45`), depois de `withTenant`. → 402. |
| 2 | Tenant suspenso recebe notificação assim mesmo | ❌ **falha**: o worker **revalida** `assertAtiva` antes de enviar e descarta no 402 (`ProcessarNotificacaoService.ts:44-51`). |
| 3 | **Tenant suspenso continua usando o botão de WhatsApp** com o painel já aberto e cache do react-query quente | ✅ **SOBREVIVE** — ver abaixo |

**Achado real (nº 3).** (B) é a **primeira funcionalidade do painel sem round-trip ao servidor**,
e portanto a primeira que **não pode ser revogada por entitlement em tempo real**. Não há endpoint
para devolver 402.

**Por que é aceito e não corrigido:** o dado é do próprio tenant e já está no browser dele; o botão
não consome recurso nosso, não gera custo e não cruza tenant. Toda ação **com** servidor (cancelar,
reagendar, listar) continua devolvendo 402 normalmente. Fabricar uma chamada ao servidor só para
poder negá-la seria cerimônia sem ganho de segurança.

**Ajuste aplicado:** registrado como **risco 9** na `spec.md`, explicitamente como *limitação
aceita*. O objetivo é que isto não seja "descoberto" como falha numa auditoria futura.

## 3. Superfície pública endurecida — **GO com ajustes**

| # | Cenário construído | Resultado |
|---|---|---|
| 1 | Usar a superfície anônima para **bombardear a caixa de entrada de uma vítima** — agora que o e-mail é sempre enviado | ⚠️ **sustenta, mas merece prova.** O vetor **já existia** (campo opcional, porém aceito). Defesas em pé: `rateLimitPublicoCriacao` 10/min por IP no hold **e** no confirmar (`rateLimitPublico.ts:22-33`); teto de **5/hora por destino across tenants** (`ProcessarNotificacaoService.ts:56-72`, `env.ts:56-58`); hold exige slot livre real + honeypot. **A mudança não afrouxa nada.** **Ajuste aplicado:** tarefa **A13** prova que o throttle por destino continua mordendo, inclusive entre tenants. |
| 2 | Quebrar a query string do `wa.me` via `consumidor.nome` (controlado pelo anônimo, 120 caracteres) | ⚠️ **sustenta** — `encodeURIComponent` codifica `&`, `#`, `?`, `=`, `/` e espaço; o esquema é fixo em `https://wa.me/`, então `javascript:` é inalcançável. **Ajuste aplicado:** tarefa **B2b** testa entrada hostil explicitamente. |
| 3 | Tabnabbing: `wa.me` navega a aba do painel via `window.opener` | ❌ **falha**: `rel="noopener noreferrer"` / `window.open(..., "noopener,noreferrer")` é requisito no plano e critério em **B3**. |
| 4 | Número legado fora de E.164 vira mensagem para um estranho após o strip de `\D` | ❌ **falha**: `TelefoneE164` é obrigatório na escrita desde a 0003 (`index.ts:329-335`) e `montarLinkWhatsApp` devolve `null` para número curto demais (**B1**). |
| 5 | A obrigatoriedade do e-mail afrouxa alguma validação existente | ❌ **falha**: a mudança **restringe** a entrada. Rate-limit, honeypot e validação zod seguem idênticos. |

## 4. Produto / escopo — **GO com ajustes**

**Alternativa que a spec não considerou** (registrada por honestidade, não como bloqueio):

> Em vez de **obrigar** o e-mail, manter opcional e **avisar o lojista no painel** quando uma
> reserva não tem destino de notificação ("esta reserva não receberá lembrete").

Isso preservaria a conversão da superfície pública (risco 2) e resolveria a invisibilidade do
problema — mas **não** resolve o problema de fundo (o cliente continua sem lembrete) e transfere
trabalho para o lojista. **O Augusto decidiu explicitamente por obrigar o e-mail** (2026-08-17);
fica registrado que a alternativa existe caso o risco de conversão se materialize.

**Empacotamento das duas metades:** (A) e (B) não compartilham uma linha de código. Juntá-las numa
spec é defensável (mesma origem, mesmo tema, pequenas) **desde que possam ser entregues em
separado** — o que o plano garante ("as duas metades são independentes") e o `tasks.md` reforça no
cabeçalho. Se (A) travar por causa da conversão, (B) não fica refém.

**Nomenclatura:** o plano proíbe pôr (B) em `services/notificacoes/` ou usar "canal" no nome, e
a spec explica por quê (§Notificações). Isso é importante: chamar o botão de "canal de WhatsApp"
recriaria, na cabeça de quem ler depois, exatamente a confusão que o spike do #17 desfez.

## 5. Direção cross-app e padrões — **GO**

- Direção `contracts → api → painel/agendar` respeitada; (B) é `ui → painel`, sem contracts.
- **A aresta `ui → contracts` foi evitada de propósito** (premissa 5 do plano): ela existe hoje só
  em `packages/ui/package.json` **não commitado**, sendo introduzida pela sessão do #22/#23. Manter
  (B) independente disso deixa as duas specs sem ordem obrigatória entre si. ✅
- Convenções de arquivo de `@aurea/ui` seguidas: kebab-case (`botao-whatsapp.tsx`, como
  `bottom-sheet.tsx`/`seletor-dia.tsx`) e o par função pura + `.spec.ts` (como `cor.ts`/`cor.spec.ts`).
- PT-BR em código, UI, mensagens e artefatos. ✅

## 6. Tasks ↔ plano — **GO**

Todo arquivo listado em "Arquivos por app" tem tarefa correspondente, com critério de aceite e
ponteiro de invariante onde cabe. A DoD cobre a ordem de build (`contracts`/`ui` antes dos apps),
os dois `test` (api e ui) e — conforme o combinado de quem testa o quê — deixa o **teste funcional
no browser para o Augusto**, já que não existe teste de front em `painel`/`agendar`.

**Guarda extra que vale destacar:** a tarefa **A9** exige que o diff da `api` **não contenha código
de produção**. Se contiver, o plano foi violado — é um detector barato de escopo escapando.

---

## Ajustes aplicados nesta rodada

1. `spec.md` — riscos **8, 9 e 10** (amplificação de e-mail, entitlement não revogável em (B),
   interpolação de texto hostil na URL).
2. `tasks.md` — **A13** (teste do throttle por destino) e **B2b** (teste de entrada hostil).
3. `tasks.md` — **B6** ganhou o critério de não interpolar identificador interno.

## Riscos abertos levados ao gate

| # | Risco | Natureza |
|---|---|---|
| 1 | Perda de conversão no `agendar` por exigir mais um campo | **de produto** — só medível depois de subir; alternativa registrada em §4 |
| 2 | Conflito com a sessão do #22/#23 em `packages/ui/src/index.ts` | **operacional** — merge trivial (linhas de export); dependência de contracts evitada por design |
| 3 | Entitlement não revogável em tempo real no botão de (B) | **aceito** e documentado (§2) |
