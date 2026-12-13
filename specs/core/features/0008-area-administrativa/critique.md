# Veredito adversarial — [0008] Área administrativa da plataforma

> `/spec-critique` sobre spec+plan+tasks **já com A1–A6 aplicados** (`invariantes-guard.md`).
> Plano não implementado. Mandato: falsificar produto, direção cross-app, escopo, padrões,
> tasks↔plano e riscos — sem repetir o trabalho do guard.
> Data: 2026-08-18 · Confiança: **alta** (achados verificados no código e nos testes existentes,
> não no texto dos artefatos).

## Veredito

| Dimensão | Veredito |
|---|---|
| Produto | **GO com ajuste** (CR3) — a alavanca faz o que promete, mas cala sobre o dinheiro |
| Direção cross-app | **GO com ajuste** (CR4, CR5) |
| Escopo | **GO com decisão do humano** (CR6) |
| Padrões da casa | **GO** — os ajustes A2/A4 do guard já corrigiram o desvio de nomenclatura |
| Tasks ↔ plano | **NO-GO → GO com ajustes** (CR1, CR2) |
| Riscos / rollback | **GO** |

**Classificação: NO-GO → GO com ajustes.** O **CR1** é um defeito de correção que torna
**impossível** cumprir um critério de aceite da própria spec, e ele passou pelo
`invariantes-guard` porque não é questão de invariante — é uma coluna `NOT NULL` no lugar
errado. O **CR2** é o análogo direto do **C2 da 0007**: um custo que só aparece lendo os testes
existentes, com o agravante de que o conserto natural sob pressão **inverte a semântica de
segurança**.

---

## 🔴 CR1 — `AuditoriaAdmin.adminId` obrigatório impede registrar o evento que mais importa

`spec.md` critério **26** exige auditar *"todo evento de autenticação do admin (login ok, senha
recusada, TOTP recusado, código de recuperação usado, conta bloqueada)"*. `plan.md` §7 declara:

```prisma
adminId    String      // ← NOT NULL
adminEmail String
```

E `plan.md` §4 manda auditar o login recusado:

```
├─ credenciais erradas → 401 genérico + auditoria "admin.login" resultado="recusado"
```

**Os dois não podem ser verdade ao mesmo tempo.** "Credenciais erradas" tem dois ramos, e eles
são diferentes:

| Ramo | Existe `adminId`? |
|---|---|
| e-mail existe, senha errada | sim |
| **e-mail não existe** | **não** |

O segundo ramo é justamente o mais interessante da trilha: é a assinatura de alguém **sondando**
o login da plataforma com endereços chutados. Com `adminId` `NOT NULL`, esse evento não tem onde
ser gravado — e o desfecho previsível na hora do aperto é uma destas duas saídas, ambas ruins:

- **gravar com um `adminId` inventado** (`"desconhecido"`, `""`, um uuid nulo) — a trilha passa a
  ter linhas que apontam para nada, e qualquer junção futura com `PlatformAdmin` mente;
- **não gravar** — a spec passa a cumprir o critério 26 pela metade, e a metade que falta é a que
  detecta ataque.

⚠️ E note que isto é diferente do `adminEmail` desnormalizado: aquele existe para a trilha
**sobreviver** ao admin sumir. Este é sobre um admin que **nunca existiu**.

> **Ajuste CR1 (aplicar):**
> 1. `adminId String?` — anulável, com o comentário dizendo **por quê**: existe evento de
>    autenticação sem conta atrás dele, e ele é o que mais importa.
> 2. `adminEmail String` continua **obrigatório** e passa a ser "o e-mail **tentado**", não "o
>    e-mail do admin". É o campo que sempre existe, nos dois ramos — e a mudança de significado
>    precisa estar no docstring, senão alguém lê a coluna como identidade provada.
> 3. ⚠️ Consequência: `adminEmail` passa a receber **string arbitrária de anônimo**. Aplicar o
>    mesmo tratamento da entrada: normalizar (trim/minúsculo) e **truncar** (o `AdminLoginInput`
>    já limita pelo `z.string().email()`, mas o truncamento explícito é o que impede a tabela de
>    virar depósito de payload).
> 4. Tarefa de teste: login com e-mail inexistente **grava** linha de auditoria com
>    `adminId = null` e `resultado = "recusado"`.

---

## 🔴 CR2 — o `403` do #45 quebra ~10 testes existentes, e o conserto natural é **fail-open**

`plan.md` §8 acrescenta ao `RedefinirSenhaService`:

```ts
if (user.tenant?.status !== "ativo") { throw new AppError(..., 403, "ESTABELECIMENTO_SUSPENSO") }
```

O fixture dos testes existentes é este (`core/auth/senha.http.spec.ts:90-99`):

```ts
const TOKEN_ROW = {
  ...
  user: { ...USER, tenant: { id: "t1", nome: "Barbearia do Zé", slug: "barbearia-do-ze" } }
};
```

**`tenant` não tem `status`.** Então `undefined !== "ativo"` ⇒ `403` — e o bloco
`POST /auth/senha/redefinir` do arquivo tem **13 testes**, dos quais os que chegam ao serviço via
`redefinicaoFeliz()`/`TOKEN_ROW` (linhas 348, 370, 385, 393, 404, 416, 449, 458, 472, 492) passam
a falhar. Cerca de **10 testes**, todos com a mesma causa e nenhum deles falando de suspensão.

Isso sozinho é só trabalho mecânico — a **a-34** deveria tê-lo previsto e não prevê. O que torna
o achado sério é o **conserto**:

> Dez testes vermelhos, todos dizendo `403` onde esperavam `200`. O caminho mais curto para
> ficar verde não é achar o fixture — é olhar a linha nova e "corrigir" para
> `if (user.tenant?.status === "suspenso")`.

E essa troca inverte a semântica: `!== "ativo"` é **allowlist** (fail-closed — qualquer estado
que não seja ativo recusa); `=== "suspenso"` é **denylist** (fail-open — qualquer estado que não
seja exatamente `suspenso` passa). Hoje o enum tem dois valores, então as duas formas se
comportam igual e a suíte fica verde. No dia em que `TenantStatus` ganhar um terceiro valor —
`inadimplente`, `encerrado`, o que for — a denylist deixa passar, e a armadilha do #45 volta pela
porta que esta spec existiu para fechar.

> **Ajuste CR2 (aplicar):**
> 1. Tarefa explícita para atualizar o fixture (`TOKEN_ROW.user.tenant.status = "ativo"`), com o
>    critério "nenhum dos 13 testes muda de semântica — só ganha o campo que o serviço novo lê".
> 2. Comentário na checagem dizendo, com todas as letras, que é **allowlist e não denylist**, e
>    por quê. Sem o comentário, ele é "simplificado" na primeira limpeza (é literalmente o
>    formato do aviso que a 0007 pôs no `TOLERANCIA_REVOGACAO_S`).
> 3. Teste que **trava a allowlist**: um tenant com um status que não é `ativo` nem `suspenso`
>    também recebe `403`. É o único teste que distingue as duas formas hoje, e é o que impede a
>    inversão de passar despercebida.

---

## 🟠 CR3 — suspender corta o acesso e **não** corta a cobrança, e um dos três motivos de suspensão é o pedido do próprio lojista

Encaminhado pelo guard (**O1**), e é mais sério do que "o webhook não confere status".

O docstring do `TenantAtivoService` nomeia os motivos de suspensão: *"abuso, fraude, **pedido do
próprio lojista**"*. Os três levam à mesma ação nesta spec, e para o terceiro o desfecho é:

1. o lojista pede para pausar;
2. o admin suspende — acesso cortado nas quatro portas (verificado pelo guard);
3. **o Stripe continua cobrando o cartão dele todo mês**, porque a `Subscription` não foi tocada
   e o webhook nunca olha `Tenant.status`.

O lojista paga por um serviço que nós desligamos a pedido dele. O desfecho seguinte é
chargeback — que, pelo **#29** do roadmap, também não é tratado.

Não é violação de invariante (suspensão não concede nada), e **não recomendo** resolver por
código nesta spec: mexer em `Subscription` a partir do admin colide de frente com a 0005, onde a
assinatura é espelho do Stripe e o próximo webhook sobrescreveria a escrita. É exatamente o item
que a spec já pôs em §Escopo/Fora, e pelo motivo certo.

A saída barata é **estreitar o significado da alavanca** em vez de alargar o código:

> **Ajuste CR3 (aplicar), tudo em copy e escopo:**
> - O rótulo da ação no `apps/admin` é **"Suspender por abuso ou fraude"**, não "Suspender".
> - O modal de confirmação (que já exige motivo) diz, na mesma tela: **"A cobrança no Stripe
>   não é interrompida. Para pausar o pagamento, o lojista cancela pelo portal de assinatura."**
> - `spec.md` §Escopo/Fora ganha a frase explícita: *suspensão a pedido do lojista não é caso de
>   uso desta alavanca* — o caminho dele é o Customer Portal da 0005, que já existe.
> - Roadmap: item novo para "suspender também pausar/cancelar a cobrança", com o custo (colisão
>   com o espelho do Stripe) já escrito.

⚠️ Isto é o oposto do C4 da 0006, e a diferença importa: lá a copy **desdizia** o que o
formulário sugeria (sintoma). Aqui ela **nomeia um limite real** da ferramenta para quem vai
operá-la — e quem opera é uma pessoa da SeabraTech, não um cliente. Copy que desambigua é
solução.

---

## 🟡 CR4 — o critério 31 é impossível de cumprir como está escrito

`spec.md` critério **31**: *"As telas usam a paleta `aurea-*`, **nunca** `primaria-*`"*.

Mas `packages/ui/src/button.tsx:20-24` — o botão que o `apps/admin` vai usar — é literalmente:

```
primary: "bg-primaria-500 text-sobre-primaria hover:bg-primaria-600 ..."
```

Ou seja: usar `@aurea/ui` **é** usar `primaria-*`. Cumprir o critério ao pé da letra exigiria
forkar o design system dentro do app administrativo.

O critério está tentando dizer a coisa certa e diz errado. O mecanismo real é o preset
(`packages/config/tailwind/preset.js:24-28`):

```js
500: "var(--cor-primaria-500, #6366f1)",
```

A rampa **já tem fallback para a cor Aurea**. Quem pinta com a cor do tenant é quem **seta**
`--cor-primaria-*` no root — e o `apps/admin` simplesmente não seta. O comentário do próprio
`button.tsx` diz isso: *"Sem `--cor-primaria-*` setada (painel), cada shade cai no valor aurea
exato"*.

> **Ajuste CR4 (aplicar):** reescrever o critério 31 para o mecanismo, não para a classe:
> *"O `apps/admin` **nunca seta** `--cor-primaria-*` no root — não há tenant resolvido, então a
> rampa cai no fallback Aurea do preset. Componentes de `@aurea/ui` seguem usando `primaria-*`
> internamente e é assim que deve ser; a regra vale para as CSS vars, não para as classes."*
> Mesma nota do C7 da 0007, agora com o mecanismo certo.

---

## 🟡 CR5 — `Pagina<T>` "genérico" não existe em zod da forma que a tarefa pede

Tarefa **c-4**: *"`Pagina<T>` genérico (`itens`, `total`, `pagina`, `porPagina`)"*. Zod não tem
schema genérico: o que existe é uma **factory** (`paginaDe(itemSchema)`), e o tipo sai por
`z.infer<ReturnType<typeof paginaDe<...>>>` — que é desconfortável o bastante para alguém
"simplificar" declarando `itens: z.array(z.any())`, e aí o contrato para de contratar.

O sistema também não tem paginação nenhuma hoje, então não há padrão a seguir.

> **Ajuste CR5 (aplicar):** a tarefa especifica a forma: **um tipo TS genérico**
> `Pagina<T> = { itens: T[]; total: number; pagina: number; porPagina: number }` para o consumo,
> **mais** uma factory zod `paginaDe(item)` usada só onde a validação de saída for exercida.
> E o teto de `porPagina` (`max(100)`) fica no schema de **query**, que é a entrada — é ali que
> ele impede a paginação de virar dump.

---

## 🟠 CR6 — escopo: é a maior spec do core, e a linha de corte é decisão do humano

Contagem real dos artefatos: **57 tarefas** (3 movimentação + 5 contracts + 38 api + 3 painel +
8 app novo), **3 tabelas**, **1 app novo**, **2 dependências novas**, **~35 arquivos novos na
api**. A 0007, que já tinha sido considerada grande no gate, teve 1 tabela, 1 coluna, 2 rotas e
3 telas.

O `plan.md` §Riscos declara isso (**R1**) e sugere a linha de corte, o que é o tratamento certo.
Registro aqui só para o gate não passar por cima: **a etapa 10 (`apps/admin`, tarefas x-1..x-8) é
destacável.** Cortada, a 0008 entrega identidade + TOTP + auditoria + as leituras + a alavanca +
o #45, operáveis por `curl` e pelo CLI; o app vira 0008b.

**O que se perde:** usabilidade, e só. **O que não se perde:** nada de segurança — o portão, a
trilha e a exceção declarada são todos do lado da api.

**O que *não* é destacável, e vale dizer:** o **#45** (a-34/a-35). Ele é a metade que impede a
spec de criar uma armadilha ao entregar a alavanca; sair dele é entregar o problema junto com a
solução.

> **Isto é decisão do humano, não do validador.** O gate pergunta.

---

## ✅ CR7 — Direção cross-app: **sustenta**

- Ordem `contracts → api → painel/admin` respeitada nas tarefas (`c-*` antes de `a-*` antes de
  `p-*`/`x-*`), com `pnpm --filter @aurea/contracts build` explícito antes da api (c-5).
- **Nenhum contrato existente muda de forma** — só acréscimo de schemas novos e de um código de
  erro. Diferente da 0006, não há consumidor a migrar.
- `situacaoDaLinha` é extração **pura** do `EntitlementsService`, com commit isolado (a-21): o
  reuso não vira segunda implementação, que é o que o critério 15 pede.
- `agendar` intocado — correto: o consumidor-final não vê a área administrativa, e o efeito da
  suspensão nele já vem de graça pelo `withTenant` que o `publicRoutes` já monta.
- O **passo 0** (movimentação pura antes de tudo, com a suíte verde como referência) aplica a
  lição do C2 da 0006 pela terceira vez consecutiva. Verificado que
  `shared/http/middlewares/ensureAuthenticated.ts` não tem `.spec.ts` irmão a mover junto.
- ⚠️ Uma nota: `apps/admin` deve consumir o preset de `@aurea/config` (é o que dá o fallback do
  CR4) e o `eslint`/`tsconfig` compartilhados. A tarefa x-1 diz "espelhando `apps/painel`", o que
  cobre — mas vale citar o preset por nome, porque é dele que depende o CR4.

## ✅ CR8 — Padrões da casa: **sustenta**

- Um serviço por ação, `@injectable`, `execute()` único, Prisma direto no core — bate com
  `apps/api/CLAUDE.md` §"Padrão de slice".
- `AppError` com PT-BR, contratos nascendo em `@aurea/contracts`, migration versionada, testes
  que **travam decisões** (a-17 trava o "zero cookie", a-28 trava a exceção, a-33 trava o efeito
  da alavanca, a-35 trava a D6): tudo no espírito da 0005/0006/0007.
- Os ajustes **A2/A4** do guard já corrigiram o único desvio de nomenclatura que eu tinha
  encontrado (`admin.superficie.spec.ts` → `routes.gate.spec.ts`, no padrão dos dois
  `*.gate.spec.ts` existentes).
- `shared/testing/sessaoAdmin.ts` **antes** do primeiro `.http.spec.ts` (a-11) é a lição C2 da
  0007 aplicada preventivamente, e não depois de seis cópias divergirem.

## ✅ CR9 — Riscos e rollback: **sustenta**

- Migration **aditiva** (3 tabelas, zero coluna em tabela existente) — o rollback é reverter o
  deploy. Coerente com 0005/0006/0007.
- **Ausência de flag de desligamento** correta, com precedente triplo (0004 removeu o
  `ASSINATURA_ENFORCEMENT`; 0006 e 0007 recusaram flag). Aqui a flag seria "não auditar" ou "não
  exigir TOTP" — bypass permanente da metade que protege. E a ausência das envs já é um
  desligamento **fail-closed**, que é o sentido certo.
- **P3 declarada como ❌** (sem índice por `createdAt` em `Reserva`) com medição, tratamento e
  gatilho de revisita. É o tratamento certo de uma premissa que falha.
- **R4** (perder o telefone e os códigos) tem caminho de emergência escrito **antes** de ser
  necessário — o `scripts/admin.ts senha`.
- ⚠️ Uma correção de redação: o `plan.md` §Riscos diz que o rollback do #45 *"só é observável se
  algum tenant já tiver sido suspenso"*. Verdade, mas incompleto — reverter o deploy **não**
  reverte a suspensão (ela está no banco). Um rollback pós-suspensão deixa o tenant cortado e a
  armadilha do #45 de volta. A frase deve dizer isso.

---

## ✅ Desfecho — 2026-08-18

**CR1, CR2, CR3, CR4, CR5 e a correção da frase de rollback foram aplicados nos artefatos antes
do gate.** O **CR6** é decisão do humano e vai ao gate como pergunta — não foi aplicado nem
descartado.

| # | Onde entrou |
|---|---|
| **CR1** | `plan.md` §7 (`adminId String?` + parágrafo do porquê + truncamento) · `spec.md` critério 23 · tarefas **a-1**, **a-19b** |
| **CR2** | `plan.md` §8 (allowlist × denylist + o custo real medido) · `spec.md` critério 28 · tarefas **a-34**, **a-34b**, **a-34c** |
| **CR3** | `spec.md` critério **17b** + §Escopo/Fora · tarefa **x-7** · item de roadmap na DoD |
| **CR4** | `spec.md` critério 31 reescrito para o mecanismo · `plan.md` §10 · tarefas **x-1**, **x-6** |
| **CR5** | `plan.md` §Contrato · tarefa **c-4** |
| rollback | `plan.md` §Riscos: reverter o deploy não reverte a suspensão; a ordem é reativar primeiro |

Duas notas sobre a divisão de trabalho entre os validadores, porque ela fica visível de novo:

- **O CR1 não é questão de invariante — é uma coluna `NOT NULL` no lugar errado.** O guard
  atacou "quem acessa o quê" e passou por cima de um defeito que torna **incumprível** um
  critério de aceite da própria spec. Nenhuma das 3 invariantes seria violada por ele.
- **O CR2 é do tipo que só aparece lendo os testes existentes**, não os artefatos. É o mesmo
  formato do C2 da 0007 — com o agravante de que ali o custo era só mecânico, e aqui a pressão
  dos dez vermelhos empurra para uma inversão que troca fail-closed por fail-open sem que
  nenhum teste reclame.

## Ajustes a aplicar antes do gate

| # | Dimensão | Ajuste |
|---|---|---|
| **CR1** 🔴 | tasks↔plano | `AuditoriaAdmin.adminId` **anulável**; `adminEmail` = e-mail **tentado**, normalizado e truncado; teste do login com e-mail inexistente. Sem isto, o critério 26 é incumprível e o evento de sondagem não tem onde ser gravado |
| **CR2** 🔴 | tasks↔plano | Tarefa para o fixture `TOKEN_ROW` (~10 testes) + comentário "allowlist, não denylist" + teste com um terceiro status. Sem isto, o conserto natural inverte a checagem para fail-open |
| **CR3** 🟠 | produto | Rótulo "Suspender por abuso ou fraude" + aviso no modal de que a cobrança não para + frase em §Escopo/Fora + item de roadmap |
| **CR4** 🟡 | direção | Reescrever o critério 31 para o mecanismo (**não setar** `--cor-primaria-*`), porque `@aurea/ui` usa `primaria-*` por dentro e deve continuar usando |
| **CR5** 🟡 | direção | `Pagina<T>` = tipo TS + factory `paginaDe(item)`; teto de `porPagina` no schema de **query** |
| **CR6** 🟠 | escopo | **Pergunta ao humano no gate:** `apps/admin` (x-1..x-8) fica, ou vira 0008b? |
| — | riscos | Corrigir a frase de rollback do #45: reverter o deploy não reverte a suspensão |
