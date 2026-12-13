# Critique — [0021] Trocar a senha estando logado e aviso "sua senha foi alterada"

- **Data:** 2026-10-05
- **Validador:** `spec-critique` (adversarial). Teve um leitor independente para o painel, e a api foi lida direto na fonte.
- **Alvo:** `spec.md`, `plan.md`, `tasks.md` (mesma pasta)
- **Veredito:** **GO com ajustes**
- **Confiança:** **alta**

Nenhuma invariante fica sem garantia e nenhuma premissa de mérito cai. As decisões centrais resistiram ao ataque com evidência no código: D1 (o cookie reemitido passa), D3 (o alvo vem do servidor), D5(a) (o dono sempre tem como sair do problema) e D6 (o aviso não pode ser calado).

Os ajustes são estes:
- **um furo de ordem** no serviço (CR1), que cria um oráculo **silencioso** da senha atual;
- **dois riscos não declarados** (CR2 e CR3);
- **robustez** dos gates e dos testes (CR4 e CR5);
- **evidências e padrões** a corrigir (CR6 a CR8).

---

## Achados

### CR1 — Médio — A ordem do serviço confirma a senha atual sem trocar nada e sem avisar ninguém

**Evidência.** Plano §2, passos 3 a 6, e critério 7 da spec ("conferido depois de a atual ser provada, então não revela nada"). Depois do `bcrypt.compare`, o serviço tem três desfechos possíveis:
- `SENHA_IGUAL_A_ATUAL`;
- `SENHA_FRACA` pela regra de contexto;
- sucesso.

Antes dele, tem um: `SENHA_ATUAL_INCORRETA`.

Quem tem o cookie consegue então testar um palpite em silêncio. Basta mandar `senhaAtual = P` e `senha = P`, sendo `P` uma senha que passe no `SenhaForte`. Se o palpite estiver certo, a resposta é `SENHA_IGUAL_A_ATUAL`; se estiver errado, é `SENHA_ATUAL_INCORRETA`. O mesmo vale para uma senha nova com o nome do estabelecimento, que devolve `SENHA_FRACA` quando o palpite acerta.

Nesse caminho:
- a senha não muda;
- `senhaAlteradaEm` não muda;
- o **aviso (#42) não sai**;
- o teto é **devolvido** (passo 4).

Ou seja, a D1 nomeia esse oráculo como "o que esta rota abre", e o acerto dele passa invisível justamente para o mecanismo que esta spec cria para tornar a troca visível. Isso importa sobretudo porque a senha "vale também fora do Aurea se for repetida" (D4). O critério 7 afirma o contrário do que acontece.

**Ajuste.** Mover as duas checagens para **antes** do teto e do `bcrypt`:
- `senha === senhaAtual` compara dois campos da própria entrada, então pode ser recusada antes sem revelar nada;
- a regra de contexto só precisa da linha lida no passo 1 (`email`, `nome`, `tenant.nome`).

A ordem passa a ser:

```
lê user → igual? → contexto? → reserva o teto → compare → devolver → escrita
```

Depois do `compare` sobram só dois desfechos: errado, ou troca efetiva. A troca efetiva é ruidosa (derruba sessões e manda o aviso). Corrigir o critério 7 e acrescentar dois testes HTTP:
- "palpite certo com senha nova igual ⇒ 400 sem `compare`";
- "palpite certo com senha nova fora do contexto ⇒ 400 sem `compare`".

### CR2 — Médio-baixo — A requisição em voo com o cookie antigo desloga a própria aba (risco não declarado)

**Evidência.** Toda requisição que sai com o cookie **antigo** depois do commit do `updateMany`, e antes de o navegador gravar o `Set-Cookie`, recebe `401 SESSAO_REVOGADA` (`ensureAuthenticated.ts:81-90`). O `iat` antigo tem horas, e a `TOLERANCIA_REVOGACAO_S` não cobre.

No painel, um `401` no `me` vira `user = null` (`apps/painel/src/lib/sessao.ts:261-276`; o `me` usa `refetchOnWindowFocus: "always"`, em `AuthContext.tsx:81`). Polls como o `refetchInterval` de `useAssinatura.ts:42` e `useRecebimentos.ts:22` voltam `401` como erro de query.

A janela é estreita: emitir o token, montar o aviso e a viagem da resposta. O efeito também é brando, porque o próximo foco relê o `me` com o cookie novo, e de deslogado para logado não sobe época. Mas o desfecho existe, e o critério 11 promete que "a sessão que trocou continua".

**Ajuste.** Declarar o efeito em Riscos da spec, junto do #65. Não pede código.

### CR3 — Médio-baixo — O teto por usuário vira alavanca contra o dono, e a saída dele fica escondida

**Evidência.** A chave `auth:senha:troca:<userId>` (plano §2, passo 2) é **por usuário**, e não por sessão. Quem tem o cookie roubado pode queimar 6 tentativas a cada 15 min, e assim o dono não consegue mais trocar a senha pela tela Conta enquanto o ataque durar. Isso é justamente quando ele mais precisa.

A saída existe: a 0007 grava `senhaAlteradaEm` e derruba o invasor. Mas `/esqueci-senha` fica atrás de `<SomenteDeslogado>` (`apps/painel/src/routes.tsx:100-106`), então o dono logado não chega a ela sem antes sair. A mensagem do `429` proposta ("Tente de novo em alguns minutos") não conta isso.

**Ajuste.**
- Declarar o efeito em Riscos.
- No texto do `429` por usuário, apontar a saída, por exemplo: "…ou saia e use 'Esqueci minha senha'".
- Acrescentar um teste HTTP de que a 7ª tentativa, **com a senha certa**, também recebe `429`. Hoje o critério 8 só cobre a senha errada, e o comportamento com a certa precisa ficar escrito.

### CR4 — Baixo — Os gates G1 e G3 são mais frágeis do que precisam

**G1.** A regex `/\.user\.(update|updateMany)\(\{[\s\S]{0,400}?senhaHash/` deixa escapar:
- `upsert`;
- `update( {` com espaço ou quebra de linha;
- `data: dados`, com a variável montada antes;
- `$executeRaw`;
- `senhaHash` a mais de 400 caracteres.

O conjunto real de hoje está certo:
- o único escritor de senha de `User` existente em `src/` é `RedefinirSenhaService.ts:146-149`;
- `ConfirmarCadastroService.ts:101-115` faz `create`;
- `IniciarCadastroService.ts:96-116` grava em `cadastroPendente`;
- o seed (`prisma/seed.ts:70-80`, `upsert` com `update: {}`) e `scripts/admin.ts:124-129` (`platformAdmin`) ficam fora de `src/`.

**Ajuste do G1.** Complementar com uma lista fechada: todo fonte não-spec de `src/` que mencione `senhaHash` em posição de escrita deve estar numa lista exata, `{RedefinirSenha, TrocarSenha, ConfirmarCadastro, IniciarCadastro}`. Assim, um arquivo novo com `senhaHash` reprova até alguém decidir de que lado ele fica.

**Ajuste do G3.** Ler a pilha **por identidade de função**, com o `rotasDe` de `shared/http/sessaoEsperada.gate.spec.ts:43-62`, e não por texto. É mais robusto a alias e é o padrão que a casa já usa.

**Também confirmado:** a rota nova usa `ensureAuthenticated`, e o G-api1 (`:76-81`) continua verde. A checagem de ordem (`:102-113`) já cobre a rota nova.

### CR5 — Baixo — Isolamento dos testes com envio destacado e limiter em memória

**Na `senha.http.spec.ts`.** O `beforeEach` zera `enviados` (`:153`), mas o aviso agora sai sem `await`. Um caso de sucesso da redefinição (`:355-431`) pode empurrar o aviso **depois** do `beforeEach` seguinte, e quebrar asserções como `enviados.length === 1` (`:597`) ou `toHaveLength(0)`. Todo caso que redefine com sucesso deve esperar o aviso (`aguardarEnvio`, `:148`) antes de terminar.

**Na `trocaSenha.http.spec.ts`.** O `trocarSenhaRateLimiter` é `express-rate-limit` em memória e compartilhado no módulo. Supertest manda tudo do mesmo IP, e o caso "11ª requisição ⇒ 429" contamina os outros. É preciso um `resetKey(ip)` no `beforeEach`, no padrão de `senha.http.spec.ts:136-137`. Incluir as duas coisas no aceite do T5 e do T9.

### CR6 — Baixo — Evidências e snippets errados no plano

- `retry.ts:452` (§5 e P10): o arquivo tem 158 linhas. O certo é `apps/painel/src/lib/retry.ts:139-156` (`mutations: { retry: 0 }`).
- `<MedidorSenha contexto=…>`: falta a prop `senha`, que é obrigatória (`components/MedidorSenha.tsx:3-7`).
- "No padrão de `rateLimitNome.ts`": aquele limiter é por **tenant** e usa `skipFailedRequests` (`core/tenants/http/rateLimitNome.ts:21-22`). O plano usa IP e não pula falhas, o que está certo pelo motivo do `bcrypt`. Dizer que é uma **divergência deliberada**, e não que segue o padrão.
- `OnboardingPage.tsx:72-75` faz `setError` **e** `toast.erro`. O plano faz um **ou** outro. Escolher e escrever qual.

### CR7 — Baixo — Padrões dos CLAUDE.md

- **api:** "um serviço por ação, `@injectable`, único `execute()`" (`apps/api/CLAUDE.md`, Padrão de slice). O `AvisarSenhaAlteradaService.disparar` foge disso. Usar `execute(...): void`, com o `void … .catch` dentro, que é o que importa.
- **painel:** "hooks em `hooks/use<Dominio>.ts`" (`apps/painel/CLAUDE.md`). O `useMutation` local no `CardSenha` destoa. É aceitável, mas um `hooks/useTrocarSenha.ts` segue a casa.

### CR8 — Baixo — Cabeçalho no celular e white-label

**Evidência.** O cabeçalho (`AppLayout.tsx:97-116`) já tem o Selo, "Ajuda" e "Sair". Com o ícone de Conta são quatro itens em 375 px.

A marca usa `text-aurea-600` (`:98`), e as abas usam `primaria-*` (`:139`). Pela convenção de white-label, o `NavLink` da Conta segue `primaria-*`, e não `aurea-*`.

**Ajuste.** Pôr no aceite do T15 duas coisas: conferir a largura em 375 px e usar a classe `primaria-*`.

### CR9 — Informativo — Premissas atacadas que resistiram (registro)

- **D1, o `iat`.** `emitirTokenSessao.ts:20-31` usa `jwt.sign`, com `iat = floor(t_emissão)`, e `t_emissão` vem depois de `agora`. A comparação em `ensureAuthenticated.ts:81-82` passa mesmo sem a folga.
- **D1, `TIMESTAMP(3)`.** A migration `20260818210333_0007_recuperacao_senha/migration.sql:2` cria a coluna como `TIMESTAMP(3)`. O `Date` lido volta com os mesmos milissegundos, então o `updateMany` com `senhaAlteradaEm` no `where` casa de forma exata. Isso inclui as linhas antigas, com `DEFAULT CURRENT_TIMESTAMP` arredondado no armazenamento.
- **D1, outras abas.** A sessão esperada é o `userId` (`ensureAuthenticated.ts:140-146`; painel em `api.ts:55-64` e `sessao.ts:229,273`). Reemitir o cookie do mesmo usuário não muda nada nelas.
- **D1, `exp` de 7 dias.** Cada troca emite um token novo de 7 dias. Equivale a um login, porque exige a senha atual e passa pelos tetos da D4. Não é renovação sem prova. Tenant suspenso fica barrado pelo `withTenant.ts:22-28`, com a mesma paridade do login (`AutenticarAssinanteService.ts:44-46`).
- **D1, resíduo.** Uma integração por `Bearer` que chame a rota perde o token, porque o novo só vai no `Set-Cookie` e o corpo é `{}`. É coerente com "as integrações por Bearer caem", mas vale meia linha na spec.
- **Contrato.** zod `^3.23.8`: `z.object(...).strict()` devolve um `ZodObject`, e o `.superRefine` vira `ZodEffects`, o que é válido. É o mesmo desenho de dois schemas de `redefinicaoSenha.ts:79-121`. `SENHA_MAX` existe (`senha.ts:32`).
- **D5(a), o dono nunca fica preso.** A linha de reset é apagada quando expira (`SolicitarRedefinicaoSenhaService.ts:45`), e o contador `envios` morre com ela (`:66`). Quem esgotar os 3 envios deixa na caixa do dono um link válido por 1 h, e depois disso o dono pode pedir outro.
- **D6, o aviso não pode ser calado.** O orçamento próprio só é consumido por trocas reais, e cada uma manda um aviso. Não há como queimá-lo sem avisar.
- **D6, Redis fora.** Sem Redis, `incrementarPorIp` rejeita (`RedisHoldStore.ts:46-53`) e o `.catch` engole. Está declarado.
- **D6, 0007 intacta.** A resposta antes do envio já é testada na 0007 (`senha.http.spec.ts:213-247`). O plano acrescenta o caso da redefinição.
- **Painel, `409`.** `SENHA_ALTERADA_AGORA` não é capturado pelo interceptor global, que só trata `CODIGO_SESSAO_DIVERGENTE` (`api.ts:150`). Cai no toast, como o plano quer.
- **Painel, `useEstabelecimento`.** Funciona para qualquer papel e fora do paywall (`apps/api/src/core/tenants/routes.ts:22-23`).
- **Roadmap.** O último item é o #144, na seção AH (`roadmap.md:1210-1212`). Não há branch aberta sem merge em `staging`; as worktrees `fix/0028-offset-gmt-zero` e `claude/gracious-tu-6fdd5a` não têm commits à frente. A seção AI começa no #145, e está correto.

---

## Dimensões

| Dimensão | Resultado |
|---|---|
| Produto | Resolve o #41 e o #42. A opção (a) se sustenta contra os dois cenários de ataque (CR9). O CR1 é o único ponto em que o produto (o aviso) falha no cenário que ele mesmo nomeia |
| Direção cross-app | `contracts` (`trocaSenha.ts`) → api → painel, coerente. O agendar fica intocado |
| Invariante 1 | Garantida: `ensureAuthenticated` (tenant da linha do banco, `:106-108`) → `withTenant`, alvo `{ id: req.user.id, tenantId: req.tenant.id }` e corpo `.strict()` |
| Invariante 2 | Ausência deliberada de `ensureEntitlement`, travada no G3 (melhor por identidade, CR4). É coerente com `/assinatura`, `/estabelecimento` e `/recebimentos` |
| Invariante 3 | Nenhuma rota pública nova. A `/senha/redefinir` só ganha um envio destacado depois do commit. A rota privada é endurecida (teto por usuário em Redis antes do `bcrypt`, teto por IP, zod `.strict()`), com a ordem corrigida no CR1 |
| Padrões | CR6, CR7 e CR8, todos pequenos |
| Escopo | Bem cortado. #43, #44, #65, o resto do #78, e as opções (b) e (c) ficam fora e declarados |
| Tasks ↔ plano | Batem 1:1. Faltam no aceite o CR1 (T7/T9), o CR5 (T5/T9) e o CR8 (T15) |
| Riscos e rollback | Sem migration e reversível. Faltam em Riscos o CR2 e o CR3 |

## O que muda para virar GO

1. **CR1:** reordenar o §2 do plano (igual e contexto antes do teto e do `compare`), corrigir o critério 7 da spec e acrescentar os dois testes.
2. **CR2 e CR3:** declarar os dois riscos na spec, ajustar a mensagem do `429` e acrescentar o teste da senha certa recebendo `429`.
3. **CR4 a CR8:** ajustes de texto, aceite e gate no plano e nas tasks, sem mudar decisão.

---

## Ajustes aplicados (2026-10-05, antes do gate)

Todos os achados foram incorporados aos artefatos; nenhum foi recusado.

- **CR1** → spec D4 + critério 7; plano §2 passo 2 (igual/contexto antes do teto e do `bcrypt`); testes "oráculo fechado".
- **CR2** → spec Riscos 7. **CR3** → spec critério 8 e Riscos 8 (mensagem do 429 aponta o Esqueci minha senha; teste com a senha certa na 6ª).
- **CR4** → plano §4 (G1 lista fechada; G3 por identidade via `rotasDe`). **CR5** → plano §Testes (`vi.waitFor`, `resetKey`).
- **CR6** → evidências corrigidas (`retry.ts:139-156`, `MedidorSenha senha=`, divergência do `rateLimitNome` declarada, `setError` + toast).
- **CR7** → `AvisarSenhaAlteradaService.execute()`; `hooks/useTrocarSenha.ts`. **CR8** → plano §5 (`primaria-*`, 375 px).
