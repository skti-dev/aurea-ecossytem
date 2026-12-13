# Crítica — [0043] Pacote de polish da área administrativa

- Data: 2026-11-13
- Leitor: um validador adversarial só (contracts + api + admin), lendo o código real. O recorte (core/admin, billing,
  recebimentos, limitadores, apps/admin) coube numa leitura; não houve leitores paralelos por app.
- **Veredito: GO com ajustes** — confiança **média-alta**. Nenhuma premissa da tabela do plano (P1–P12) caiu e as três
  invariantes ficam garantidas (o alargamento da exceção à invariante 1 é por PK/ids da página e passa a ser travado por
  chave). Caíram afirmações do *design* fora da tabela (CR1, CR2, CR8, CR13), um teste existente quebra sem estar no
  plano (CR3) e um rótulo da tela promete mais do que o dado sustenta (CR4). Nada exige rever as decisões D1–D5; são
  ajustes de texto, de plano e de tasks.

## Premissas

✅ que se confirmaram no código:
- P1 `MAX_PAGINA_ADMIN = 10_000` (`packages/contracts/src/core/admin.ts:65`; o plano cita `:56`, que é o docstring dele —
  cosmético). `Paginacao.tsx:14` é `Math.max(1, Math.ceil(total / porPagina))`, sem teto.
- P2 `AuditoriaAdmin` sem relação com `Tenant` (`schema.prisma:944-970`); P9 `acao`/`resultado` são `String`
  (`:953`, `:961`) e o `ListarAuditoriaService.ts:61,66` faz `safeParse`.
- P3 nenhum `tenant.delete*` em `src/`/`scripts/` de produção.
- P4 `RessincronizarAssinaturaService` escopado a `(tenantId, moduleKey)` (`:90-99`), passo 0 sem customer
  (`:114-116`), recusa customer divergente (`:136-139`), não toca `reconciliadoEm`. O enum proposto bate com
  `ResultadoRessincronizacao` (`:25-34`) + `ResultadoAplicacao` (`AplicarAssinaturaStripeService.ts:21-25`).
- P5/P6 `OrigemContaRecebimento` (`recebimentos.ts:80`), `estadoDaLinha` (`projetarContaRecebimento.ts:25-27`, recebe a
  linha inteira do Prisma) e `podeCobrar` (`recebimentos.ts:71`). `ContaRecebimento.tenantId` é `@id`
  (`schema.prisma:1003`).
- P7 o `limitadoresAnonimos.gate.spec.ts:85-100` lê `max:`/`windowMs:`/`keyGenerator:` por regex; uma propriedade a mais
  não quebra.
- P8 `registrarLeituraAdmin.ts:46` ignora tudo que não é `GET`.
- P10 o script trava não-ativo por `TenantAtivoService` (`scripts/ressincronizar.ts:130-135`, que é `status === "ativo"`).
- P11 `limparTextoExibivel(s: string)` (`packages/contracts/src/texto.ts:47`) — não aceita `null`; o plano já guarda.
- P12 o gate de imports casa `billing|infra/stripe` (`routes.gate.spec.ts:166-176`); o caminho
  `../../../../shared/infra/stripe/StripeClient` a partir de `services/escrita/` está certo.
- A premissa do #57 confere: login 5/15 min por rede (`adminRateLimiter.ts:39-46`) conta acerto, e cada F5 custa um login.
- O D3 está bem medido: senha errada é `401` (`AutenticarAdminService.ts:63-87`) e continua contando; código errado é
  `401`, conta bloqueada é `429 ADMIN_BLOQUEADO` (ambos `≥ 400`); o bloqueio por conta (D9) não depende do limitador.

❌ / ⚠️ afirmações do design que não se sustentam:
- **"Se a auditoria falhar depois de um `aplicado` … o erro sobe como `500` e o operador vê que falhou"** (plan C4/R5)
  — falso. `RegistrarAuditoriaService.registrar` **nunca lança** (`RegistrarAuditoriaService.ts:72-86`: `try/catch` +
  `console.error`). A falha é silenciosa. Ver CR1.
- **"`sincronizadoEm`: o último evento de assinatura aplicado"** (spec C3) — falso no código. Toda ressincronização que
  aplica grava `sincronizadoEm = carimbo` (`AplicarAssinaturaStripeService.ts:137`), e quem ressincroniza inclui o
  rodízio da reconciliação (`ReconciliarAssinaturasService.ts:220`), a releitura oportunista
  (`ObterAssinaturaService.ts:161`) e, agora, o próprio botão da E2. Ver CR2.
- **"a projeção do zod descarta"** (plan C5, teste) — na api não há `parse` da saída: `routes.ts:136` faz
  `res.json(service.execute(...))`. O zod só descarta no cliente (`apps/admin/src/lib/api/*`). Ver CR8.
- **"mesma postura do `ConvergirCobrancaDoTenantService.ts:70`"** (plan C4 passo 2) — ali o retorno é
  `"sem_cobranca"` e a alavanca **audita**; não é precedente de "503 sem auditoria". Cosmético (CR13).

## Achados

| # | Sev. | Achado (evidência) | Ajuste proposto |
|---|---|---|---|
| CR1 | média | **R5 parte de premissa falsa.** A E2 grava a trilha com `registrar`, que engole o erro (`RegistrarAuditoriaService.ts:72-86`). Se a gravação falhar depois de um `aplicado`, a resposta é `200`, o toast diz sucesso e a linha da trilha falta — em silêncio. A E1 é transacional justamente porque "não pode existir desfecho em que … o registro não aconteceu" (`RegistrarAuditoriaService.ts:55-60`). | Reescrever o R5 com o fato (falha silenciosa, só no log de erro) e decidir de novo à luz dele. Proposta: aceitar (a E2 só espelha o Stripe e é idempotente), com o R5 verdadeiro e um teste em `admin.http.spec.ts` que fixa o comportamento (auditoria rejeitada ⇒ `200` + `console.error`). Alternativa, se o Augusto quiser a garantia da E1: gravar uma linha `recusado`/"tentativa" **antes** de chamar o billing não resolve (o desfecho mudaria depois) — então manter `registrar` e dizer isso. |
| CR2 | média | **O C3 descreve errado o que mostra.** `sincronizadoEm` avança a cada pull que aplica (`AplicarAssinaturaStripeService.ts:137`; chamado por `ReconciliarAssinaturasService.ts:220`, `ObterAssinaturaService.ts:161` e pela E2). Com o rodízio rodando, ele fica fresco **mesmo com o webhook mudo** — o sinal "há quanto tempo não ouvimos o webhook" é a idade do ledger, que a spec tirou do escopo. E clicar "Ressincronizar" refresca a "Última notícia do Stripe" e deixa a "Última conferência" velha (a E2 não carimba `reconciliadoEm`, R1): par contraintuitivo. (O docstring de `schema.prisma:674-677` já contradiz o código; dívida anterior, não desta spec.) | Corrigir o C3 e o docstring do contrato: `sincronizadoEm` = "última vez que aplicamos o estado do Stripe, por evento **ou** por consulta"; rótulo "Última atualização vinda do Stripe". Na tela, uma linha de ajuda dizendo que o botão também a atualiza. Registrar no §Fora que a idade do ledger continua sendo o diagnóstico do webhook mudo (`ressincronizar diagnostico`). Sem mudança de desenho. |
| CR3 | média | **Um teste existente quebra e não está no plano.** `segundoFator.http.spec.ts:369-386` (S13, "[0022] o rate-limit por IP NÃO mudou") faz 10 chamadas às rotas de desafio, das quais as de `/login/recuperacao` **dão certo** (`:374-379`, "o sucesso zera o contador"), e espera a 11ª em `429`. Com `skipSuccessfulRequests`, as ~3 de sucesso deixam de contar e a 11ª passa. O título do teste também passa a mentir. O T6 só cita `limitadoresAnonimos.*` e o plano não lista o arquivo. | Acrescentar `segundoFator.http.spec.ts` ao plano/T6: reescrever o S13 só com respostas de erro (mantendo "10 por rede, compartilhado pelas três rotas") e acrescentar o caso novo do D3 nas rotas de desafio (N sucessos de `/login/totp` sem `429`). Renomear o `describe` para dizer o que mudou (core/0043, D3). |
| CR4 | média | **"Pode cobrar na reserva: sim" promete mais do que `podeCobrar` decide.** O próprio contrato diz que `podeCobrar` "NÃO é entitlement e não o substitui … uma conta ativa num estabelecimento com a assinatura vencida continua sem poder cobrar" (`recebimentos.ts:65-70`). No admin, um tenant suspenso ou vencido com conta `ativa` apareceria como "pode cobrar". O operador usa esse cartão para atender o lojista. | Rótulo fiel ao dado: "Conta pronta para receber (Stripe)". Se quiser a frase da spec, compor na tela com o que a L2 já tem (`status === "ativo"` e `assinatura.liberado`) e dizer qual dos portões falta — sem dado novo na projeção. |
| CR5 | média | **A varredura de documentação só procura "cinco leituras", mas outras frases que sustentam as invariantes ficam falsas.** `core/admin/routes.ts:48-51` ("O admin também não escreve em `Subscription` … então não há caminho por onde ele conceda entitlement"); `invariantes.md:83-84` ("O admin importa de `core/billing` só a convergência"); o título do teste `routes.gate.spec.ts:162`; `invariantes.md:219-224` (login do admin "com o teto de sempre" — com o D3, só erro conta); `routes.gate.spec.ts:11,37` ("CINCO", em caixa alta, escapa do `grep` do T13); `shared/http/routes.ts:48`. | Ampliar o T13: reescrever essas frases (a E2 **dispara** uma escrita do billing pelo caminho único, sem conceder; o admin importa do billing a convergência **e** a ressincronização; o login do admin conta só erro); usar `grep -rni "cinco leituras\|só a convergência"` como aceite. |
| CR6 | baixa | Passo 4 da E2 mapeia **qualquer** exceção para `502 COBRANCA_INDISPONIVEL`. Uma falha do Prisma dentro do `AplicarAssinaturaStripeService` viraria "Stripe indisponível". O `errorHandler.ts:38-45` já traduz `StripeError` em `502 COBRANCA_INDISPONIVEL`. | Na E2: auditar `recusado` e **relançar** o erro original; o `errorHandler` responde `502` para o Stripe e `500` para o resto. O teste "exceção do Stripe ⇒ 502" continua valendo com um `StripeError` no mock. |
| CR7 | baixa | O teste "todo `ResultadoRessincronizacao` cabe no enum" compara uma **lista literal** ao `.options`. Quando o serviço ganhar um resultado, a lista do teste fica velha junto, e ele não pega nada. | Trava de tipo na própria E2: `const resultado: ResultadoRessincronizacaoAdmin = desfecho.resultado;` (ou `satisfies`) — o typecheck quebra no dia em que o tipo da api crescer. O teste literal pode sair. |
| CR8 | baixa | "A projeção do zod descarta" não vale na api (`routes.ts:136`). A barreira de `pendenciasAbertas`/`pixAtivo`/… é a construção explícita no serviço — e o aceite do T4 (afirmar o JSON) a prova. | Corrigir o texto do plano; no `DetalharTenantService`, montar `recebimento` campo a campo (sem spread da linha). O aceite do T1 (`TenantAdminDetalhe.parse` descarta) é do cliente, não da api — manter, mas não citar como garantia da projeção. |
| CR9 | baixa | A E1 tem trava dos imports externos (`routes.gate.spec.ts:179-198`); a E2 não ganha a sua. Ela poderia importar `modules/` ou outro serviço sem que gate algum visse (o de billing só olha `billing|infra/stripe`). | No T7, um `it` gêmeo para `RessincronizarAssinaturaTenantService.ts`: externos = `AppError`, `RessincronizarAssinaturaService`, `StripeClient`; nada de `modules/`. |
| CR10 | baixa | `useRessincronizar` invalida só `tenant` e `auditoria`, mas um `aplicado` muda `assinatura.estado`/`liberado` da L1 e o `assinaturasPorEstado` da L3. O precedente invalida os quatro (`useAlterarStatus.ts:33-36`). | Invalidar também `["admin","tenants"]` e `["admin","resumo"]`. |
| CR11 | baixa | O admin não tem texto para `COBRANCA_INDISPONIVEL` (`apps/admin/src/lib/textosErro.ts`), então cairia na mensagem da api — no `502`, "Não foi possível iniciar a cobrança agora" (`errorHandler.ts:41-43`), que não descreve a ação. | Acrescentar `COBRANCA_INDISPONIVEL` ao `TEXTOS` do admin ("O Stripe não respondeu. Tente de novo em instantes."). |
| CR12 | baixa | Rollback: "continua legível pelo `safeParse`" é meia verdade — com o código antigo, `tenant.assinatura_ressincronizada` cai no fallback `"admin.login"` (`ListarAuditoriaService.ts:61`) e aparece como "Entrada (senha)" com motivo e alvo. | Registrar no rollback que as linhas da E2 aparecem rotuladas errado até reaplicar; aceitável. |
| CR13 | baixa | Citações: `MAX_PAGINA_ADMIN` está em `admin.ts:65` (o `:56` é o docstring); `ConvergirCobrancaDoTenantService.ts:70` não é precedente de "503 sem auditoria". | Corrigir o texto. |
| CR14 | baixa | (a) Na aba da trilha dentro do estabelecimento (`ocultarTenant`), a L4 busca o nome que a tela não mostra — uma consulta por página à toa. (b) O mock do `admin.http.spec.ts:36-45` não tem `contaRecebimento`: os testes atuais da L2 caem em `500` até ele ganhar o modelo. | (a) Aceitável (≤ 1 consulta por PK); se quiser, pular a consulta com `query.tenantId` presente e devolver o nome do próprio filtro. (b) Incluir no T4. |
| CR15 | baixa | Toasts do C4: o `AplicarAssinaturaStripeService` grava sempre que não está fora de ordem (`:86-147`), e com carimbo "agora" o `fora_de_ordem` quase não ocorre — então "Assinatura atualizada a partir do Stripe" aparece quando nada mudou, e "Nada mudou: já estava igual ao Stripe" (`fora_de_ordem`) praticamente nunca. | Texto do `aplicado`: "Assinatura conferida e atualizada a partir do Stripe."; do `fora_de_ordem`: "O Stripe já tinha mandado uma atualização mais nova; nada a fazer." |

Riscos aceitos (abaixo de média, sem item novo no roadmap): CR6–CR15.

## Invariantes

- **Isolamento (exceção alargada de propósito):** L2 lê `contaRecebimento` pela PK `tenantId` do path
  (`schema.prisma:1003`) e dois campos a mais da `subscription` já lida por `tenantId_moduleKey`
  (`DetalharTenantService.ts:63-74`); L4 lê `tenant` só pelos ids da própria página, só `id`/`nome` (dado que a L1 já
  expõe); E2 age sobre o tenant do path, e o billing escopa ao customer do tenant antes de escrever
  (`RessincronizarAssinaturaService.ts:114-139`). O plano **fortalece** a trava: hoje o gate não olha projeção (o
  docstring de `ListaAuditoria.tsx:39-41` diz que olha, e não olha); o C7 acrescenta o travamento por chave e o `select`
  da L4. Nada de consumidor, reserva ou configuração de módulo (o regex de `routes.gate.spec.ts:139-146` continua
  valendo). O `acct_…` passa a sair só para o admin — o painel não o mostra nem ao dono
  (`projetarContaRecebimento.ts:32`) — e isso é exatamente o D2; ok como decisão de gate. ✅ (com CR8/CR9)
- **Entitlement:** a E2 não concede — o estado vem do Stripe, para a assinatura deste módulo (`escolherAssinatura`), e o
  freio de suspenso fica antes de chamar o billing. O gate "nenhum serviço de admin escreve em `Subscription`"
  (`routes.gate.spec.ts:149-160`) segue verde porque a escrita mora no billing — garantia real, mas o texto que diz "não
  há caminho" precisa mudar (CR5). Nenhum `ensureEntitlement`/`portao*` entra. ✅
- **Superfície:** rota nova depois do `ensureAdmin` (posição travada por `routes.gate.spec.ts:220-235`), `uuid` no path,
  corpo `.strict()`. O D3 afrouxa só o acerto: quem não tem a senha continua contando cada `401` com os mesmos tetos, e o
  TOTP segue fechado pelo bloqueio por conta. O custo extra (bcrypt/QR para quem **tem** a senha) é aceitável. ✅ (com
  CR3, para a trava de teste continuar dizendo a verdade)

## Escopo

- **#49/#59 fora (D4) se sustenta.** O próprio roadmap (#49, `roadmap.md:602-606`) diz que fazer pela UI exige decidir
  hierarquia e auto-remoção; somam-se a entrega da senha inicial e o TOTP de terceiro. É spec de segurança, não polish.
- **#72 com ação (D5)** se sustenta: o script já pede isto (`scripts/ressincronizar.ts:25-26`, "a área administrativa é
  a forma certa"), o serviço existe e a 0008 deixou a porta "sem desenho" (`0008/spec.md:221-223`), não fechada.
- **#57 como mitigação** é honesto (o item fica ☐). A metade de leitura do #72 perde a idade do ledger — ok, mas ver CR2
  para não vender o carimbo como esse sinal.
- **#128, #56, #133** cabem como polish; o #56 escolheu alargar a projeção em vez da "sexta leitura" que o roadmap
  sugeria — decisão melhor (menos superfície pelo mesmo dado), registrada no D1.

## Tasks ↔ plano

- Cobertura completa de C1–C7 (T1–T14) e da DoD, inclusive o rebuild de contracts/ui (T2) e a prova de que cada trava
  nova quebra (T7).
- Faltam: `segundoFator.http.spec.ts` no T6 (CR3); as frases do CR5 no T13; o `it` de imports da E2 no T7 (CR9); o mock
  de `contaRecebimento` no T4 (CR14b); invalidações e `TEXTOS` no T11 (CR10, CR11).
- O T1 cita `OrigemContaRecebimento` e `EstadoContaRecebimento` em `core/admin.ts`: importar de `./recebimentos.js`
  (que só importa `zod`) — sem ciclo.

## Riscos / rollback

- Rollback por revert, sem migration: correto. Linhas novas da trilha ficam mal rotuladas no código antigo (CR12).
- R1 (sem cooldown) aceitável: ação autenticada, com motivo, volume humano.
- R2 bem endereçado pelo teste HTTP do login; estender ao desafio (CR3).
- R5 precisa ser reescrito (CR1).
