# Crítica adversarial — [0044] Gestão de super-admins pela interface

- **Classificação:** GO com ajustes (CR1–CR5 são **obrigatórios antes de implementar**; sem eles, NO-GO)
- **Confiança:** alta
- **Escopo lido:** `spec.md`, `plan.md`, `tasks.md`; `invariantes.md`, `context-map.md`, `CLAUDE.md` (raiz, api, admin);
  core/0043 D4; core/0008. Código real citado abaixo. Observação: a implementação já começou em paralelo
  (`packages/contracts/src/core/admin.ts:533-593`, migration `20261113160000_0044_alvo_admin_na_trilha`,
  `services/contas/{ListarAdminsService,reautenticarAdmin,senhaGerada,travarContas}.ts`) — os contratos já batem com o plano.

## Resumo

As 3 invariantes estão garantidas: as rotas novas não tocam modelo com `tenantId` (`schema.prisma:838-882`), não montam
`withTenant`/portão (`routes.gate.spec.ts:237-245`), ficam depois do `ensureAdmin` (`routes.ts:123`) e não criam rota
anônima. O argumento de D5 (último admin) **se sustenta** (ver CR7). As premissas P1–P8 conferem. O que derruba o
plano como está escrito são quatro defeitos concretos: a senha da **própria** conta se perde antes de ser vista (CR1),
a contagem do `rotasAdmin.ts` é incompatível com o teste que a trava (CR2), um gate existente quebra e o plano não o
lista (CR3), e a promessa G8 ("não vai para o cache do TanStack") é falsa com `useMutation` padrão (CR4).

## Premissas (P1–P8)

| # | Veredito | Evidência real |
|---|---|---|
| P1 | ✅ | `contaDoDesafio.ts:84-100` — recebe `PlatformAdmin` + `prisma`, sem token (o plano cita `:98`, que é o `throw`) |
| P2 | ✅ | `ensureAdmin.ts:244-255` (`!admin.ativo` e `alteradaEmS > iat + TOL`) |
| P3 | ✅ | `sessao401.ts:31,49-63` — só `UNAUTHENTICATED`/`SESSAO_REVOGADA` encerram; `api.ts:139-151` rejeita sempre |
| P4 | ✅ | `AutenticarAdminService.ts:93,109` (ramo `totp_cadastro`) |
| P5 | ⚠️ parcial | `registrarLeituraAdmin.ts:46-49` só GET ✅; `app.ts:94-98` sem logger de corpo ✅; mas `errorHandler.ts:66-67` faz `console.error(err)` em 500 (ver CR11) |
| P6 | ✅ | triggers `BEFORE UPDATE OR DELETE`/`TRUNCATE` (`…_0034_trilhas_append_only/migration.sql:21-27`); `trilhasAppendOnly.gate.spec.ts:188` aceita `ADD COLUMN` |
| P7 | ✅ | `shared/infra/cripto/senha.ts:24-27` (pool de `worker_threads`) |
| P8 | ✅ | `SessaoAdminContext.tsx:200,212` guarda `AdminPublic` com `id` uuid (`contracts/core/admin.ts:164-168`) — serve para o selo "você" e para `sair()` |

**Premissa implícita ❌ (vira CR1):** "a sessão de quem redefiniu a própria senha continua viva até o modal fechar".

## Achados

### CR1 — (alta, obrigatório) Redefinir a **própria** senha perde a senha gerada antes de alguém vê-la
Cadeia real: `useGerirAdmin.onSuccess` invalida `["admin","admins"]` (plano §admin; padrão em `useAlterarStatus.ts:33-36`)
→ a query está **ativa** (a `AdminsPage` está montada) e refaz `GET /admin/admins` com o token antigo → `ensureAdmin.ts:252-254`
devolve `401 SESSAO_REVOGADA` (o `senhaAlteradaEm` acabou de ser carimbado; `TOLERANCIA_REVOGACAO_S = 2`,
`toleranciaRevogacao.ts:29`) → `api.ts:145-147` chama `encerrar` → `SessaoAdminContext.tsx:228-232` zera `admin` →
`routes.tsx:20-21` faz `<Navigate to="/login">` → `AdminsPage` e o `SenhaGeradaModal` desmontam **com a senha**.
Qualquer outra requisição em voo tem o mesmo efeito (não depende só da invalidação). Se quem fez for o único admin ativo,
a plataforma fica sem acesso pela interface — só CLI. O "fechar leva ao logout" do plano (§admin, `SenhaGeradaModal`) nunca
chega a acontecer.
**Ajuste:** quando `alvoId === admin.id` (op. `senha`): (a) a mutação **não** invalida nada; (b) no sucesso, chamar no
contexto um método novo (ex.: `encerrarComSenhaPendente(senha)`) que zera o token em memória **antes** de qualquer outra
requisição e mostra o `SenhaGeradaModal` num nível acima das rotas protegidas (ou na tela de login), com motivo
"revogada" só depois do fechamento; (c) o modal da própria conta exige marcar "copiei a senha" antes de fechar. Teste de
unidade do fluxo (M3/M4) e passo explícito no DoD do browser.

### CR2 — (alta, obrigatório) A contagem do `rotasAdmin.ts` é impossível de satisfazer
`guardas.gate.spec.ts:113` compara `Object.keys(ROTAS_ADMIN)` com `TOTAL_ROTAS_ADMIN`, **e** `guardas.gate.spec.ts:171-175`
compara o número de **call-sites** de `api.<verbo>(` em `lib/api/` com o **mesmo** `TOTAL_ROTAS_ADMIN`. O plano quer uma
chave `admins` para GET e POST (4 chaves novas, 5 call-sites) e "passa a 15" — quebra a linha 175 (16 call-sites). A spec
diz "11 → 16"; o plano diz "+5" listando 4 nomes; o A8 diz 16 do lado da api. Três números para a mesma coisa.
**Ajuste:** 5 chaves, uma por call-site (ex.: `admins` e `criarAdmin`, ambas `"/admin/admins"`, + `adminSenha`,
`adminDesativar`, `adminReativar`) ⇒ `TOTAL_ROTAS_ADMIN = 16` nos dois lados. Atualizar também a lista exata
(`guardas.gate.spec.ts:116-131`), os títulos "11" (`:108-109`) e o docstring de `rotasAdmin.ts:1-19`, que hoje chama a
superfície inteira de "a única que quebra a invariante 1" — as 5 novas **não** são cross-tenant (categoria G1–G5).

### CR3 — (alta, obrigatório) Um gate existente quebra e não está no plano; o A11 contraria uma convenção travada
`core/auth/senhaAlterada.gate.spec.ts:34-45,77-79` é uma **lista fechada** de quem menciona `senhaHash` em `src/`.
`CriarAdminService` e `AlterarContaAdminService` vão mencioná-lo ⇒ suíte vermelha. Nem o plano (§Arquivos/api) nem as
tasks o citam.
**Ajuste:** task nova em api: incluir os dois serviços em `NAO_TROCAM` com o motivo (senha do **super-admin**, não de
`User`; sem canal de e-mail de admin — o aviso por e-mail é item de roadmap da própria spec).
Ainda: `senha.ts:11` e `senhaSemOraculo.gate.spec.ts:21` documentam que `scripts/admin.ts` **não importa de `src/`**; o
A11 manda o CLI importar `gerarSenhaAdmin`. Ou manter a função local do CLI (`scripts/admin.ts:51-53`, uma linha) — o
preferível —, ou atualizar os dois docstrings. O E6(iii) (`senhaSemOraculo.gate.spec.ts:173-180`) continua exigindo
`bcrypt.hash(…, BCRYPT_CUSTO)` no CLI.

### CR4 — (média-alta, obrigatório) G8 é falso com `useMutation` padrão: a senha fica no `MutationCache`
O TanStack Query guarda `mutation.state.data` (o `{ admin, senha }`) e `state.variables` (`codigoTotp`, `motivo`) no
`MutationCache` por `gcTime` (5 min por padrão) mesmo depois de o componente desmontar; `queryClient.getMutationCache()`
é alcançável por qualquer script da origem. `main.tsx:13-41` só ajusta `queries`, não `mutations`. O plano afirma "a
mutação não grava a senha em cache de query; vive só no estado local do modal" — ela vive nos dois.
**Ajuste:** `useMutation({ gcTime: 0 })` nas mutações de `useGerirAdmin`; copiar `senha` para o estado do modal e chamar
`mutation.reset()` imediatamente; nunca renderizar a partir de `mutation.data`. Teste: após o sucesso + fechar,
`getMutationCache().getAll()` não contém `senha`. Defesa extra na api: `Cache-Control: no-store` nas 3 respostas com
senha (o `helmet()` de `app.ts:41` não põe), afirmado no `contas.http.spec.ts`.

### CR5 — (média, obrigatório) A recusa de auto-desativação vira gravação ilimitada na trilha append-only
O plano (AlterarConta passo 1) audita a auto-desativação **antes** do TOTP. Não há rate-limit nas rotas autenticadas
(`adminRateLimiter.ts:57-93` só exporta limiters de login/desafio) e a trilha não pode ser limpa (triggers da 0034). Um
bearer roubado — exatamente a ameaça de D2 — grava linhas `recusado` sem custo e sem teto. A interface **nunca** envia
essa requisição (a linha "você" não tem Desativar), então "não gastar tentativa de TOTP" não protege ninguém legítimo.
**Ajuste:** conferir `alvoId === ator.id` **depois** de `reautenticarAdmin` (o teto de 5/15 min passa a limitar a trilha),
ou recusar sem auditar. Ajustar A6/A9 ("sem consumir TOTP" deixa de ser o critério).

### CR6 — (média) D2 dá ao bearer roubado um poder novo: trancar o login do dono por tempo indeterminado
Como o contador é o do login, 5 códigos errados no step-up aplicam `bloqueadoAte` (`contaDoDesafio.ts:123-136`), que
recusa o login TOTP (`ConcluirLoginAdminService.ts:52`), a ativação (`AtivarTotpAdminService.ts:66`) e o código de
recuperação (`UsarCodigoRecuperacaoService.ts:61`) do **dono**, enquanto a sessão do atacante segue viva (`ensureAdmin`
não olha `bloqueadoAte`). Repetível a cada 15 min durante as 8 h do token. Hoje, só com bearer, isso não é possível.
Não bloqueia (compartilhar o contador é o que impede o oráculo, e o remédio existe: outro admin redefine a senha da
conta e o `senhaAlteradaEm` mata o bearer), mas precisa estar escrito.
**Ajuste:** declarar R5 na spec com o remédio. Verificado e **seguro**: zerar só `falhasTotp` no sucesso
(`reautenticarAdmin.ts:90`) espelha `ConcluirLoginAdminService.ts:74-77` e é mais conservador (não apaga um bloqueio
aplicado por tentativas concorrentes); `401 CODIGO_INVALIDO` não derruba a sessão (P3).

### CR7 — (média) D5 está certo, mas nada no plano o exercita de verdade
Conferido: `ORDER BY id FOR UPDATE` trava na ordem do sort (o nó de lock fica acima do sort no Postgres), a ordem é
global ⇒ sem deadlock, inclusive em ciclos A→B, B→C, C→A; em READ COMMITTED a 2ª transação relê a versão confirmada;
a indução "quem desativou continua ativo no commit" vale. `Prisma.join` dentro de `tx.$queryRaw` tem precedente
(`consultaClientes.ts:152`) e `id` é `TEXT` (`schema.prisma:839`), então não há `uuid = text`. O fluxo de reserva/zeragem
fica **fora** da transação e não segura trava ⇒ sem deadlock com o lock.
Porém: a suíte não toca banco real (`EscritorContaRecebimento.spec.ts:10`; nenhum teste de integração no repo), e o
"duas abas A↔B" do DoD não produz concorrência real (cada pedido exige digitar um código; o humano serializa).
**Ajuste:** (a) teste de serviço afirmando que a decisão usa a linha devolvida por `travarContas` (não a leitura do
`reautenticarAdmin`) e que o lock vem antes de qualquer `update`; (b) teste do SQL (`ORDER BY id FOR UPDATE`, ids
deduplicados); (c) no DoD, trocar "duas abas" por: `psql` com `BEGIN; SELECT … FROM platform_admins WHERE id = '<A>' FOR UPDATE;`
segurando a linha, disparar a desativação, observar a espera, `UPDATE … ativo=false; COMMIT;` e ver o `401`. Também:
o `P2002` tem de ser capturado **fora** do `$transaction` (dentro, a transação já está abortada).

### CR8 — (média) Evidências do plano apontam para linhas que não existem
`routes.ts:345` (o arquivo tem 208 linhas; o `ensureAdmin` monta em `:123`); `routes.gate.spec.ts:552-568`, `:667-675`,
`:687-714` (o arquivo tem 414; o certo é `:44-55` listas, `:237-245` withTenant/portão, `:257-272` e `:281-284` ordem e
total). **Ajuste:** corrigir a tabela de invariantes do plano — evidência que não se confere não é evidência.

### CR9 — (média) Lacunas no plano de gates
O bloco novo "gestão de contas" (A8) deveria afirmar também: (a) `CriarAdminService` e `AlterarContaAdminService`
chamam `reautenticarAdmin(` antes do `$transaction`, e todo `platformAdmin.(create|update)` de `contas/` está num arquivo
que chama `reautenticarAdmin` (exceto a zeragem dentro do próprio `reautenticarAdmin`) — hoje D2 só é coberto por teste
de comportamento; (b) o `select` do `ListarAdminsService` com chaves exatas por regex, como a L4 faz em
`routes.gate.spec.ts:350-361` (a api não passa a saída pelo zod); (c) desfecho `aplicado` em `contas/` só por
`registrarNa` (nunca `registrar`, que engole erro — `RegistrarAuditoriaService.ts:80-86`); (d) nada de
`$executeRaw`/`$queryRawUnsafe`/`Prisma.raw` em `contas/`; (e) a regex de modelo é por **nome de variável**
(`prisma|tx|this.prisma`) — documentar que `const t = tx` escapa, ou exigir o nome `tx` no callback. Atualizar o título
"exatamente 11 rotas" (`:281`) e `ROTAS_PROTEGIDAS` (`admin.http.spec.ts:97-105`, já no A10 ✅).

### CR10 — (baixa) A spec atribui ao CLI um quebra-vidro que ele não tem; R1 é mais largo do que diz
O CLI só tem `listar|criar|senha|desativar` (`scripts/admin.ts:195-215`): não redefine TOTP nem reativa. §9 ("quebra-vidro
— perdeu o TOTP e os códigos") e D4 ("Fica no CLI") prometem o que só o `psql` faz; e uma conta desativada só volta pela
interface (ou `psql`). R1 vale para **qualquer** admin que redefina a senha de uma conta ainda sem TOTP (G3 em
`totpAtivado=false`), não só para o criador. **Ajuste:** corrigir o texto (§9/D4/R1); opcionalmente avisar na tela ao
redefinir a senha de conta pendente.

### CR11 — (baixa) Vazamentos residuais e falha depois do commit
`errorHandler.ts:66-67` loga o erro inteiro num 500; um `PrismaClientValidationError` despeja os argumentos da chamada
(o `senhaHash`, nunca a senha, se o plano for seguido). Regra para o implementador: `senha` em claro nunca entra em objeto
passado ao Prisma, ao `registrar*` nem a `AppError`. Se a resposta se perder depois do commit (rede), a senha some: no
criar, a nova tentativa dá `409 EMAIL_EM_USO` — o texto de `textosErro.ts` deve orientar "use Redefinir senha". O
`registrarLeituraAdmin` vai rotular `GET /admins` como `admin.leitura` com docstring de "leitura cross-tenant"
(`registrarLeituraAdmin.ts:3-4`) — ajustar o docstring.

### CR12 — (baixa) Teste de "derruba as sessões" precisa respeitar a tolerância
Com `TOLERANCIA_REVOGACAO_S = 2`, uma sessão emitida até 2 s antes da redefinição sobrevive (`ensureAdmin.ts:252-253`).
O teste HTTP/serviço de G3/G5 deve usar `iat` anterior a 2 s (ou relógio falso), senão passa verde por acaso ou falha
por acaso.

## Tasks ↔ plano

- Falta task para `senhaAlterada.gate.spec.ts` (CR3) e para o `gcTime`/`reset` da mutação (CR4).
- A11 conflita com a convenção do CLI (CR3).
- M1 está vago diante de CR2 — fixar "5 chaves, 16 nos dois testes".
- A6/A9 "auto-desativação sem consumir TOTP" muda com CR5.
- DoD "duas abas A↔B" não testa D5 (CR7).
- Docs (D1): incluir `registrarLeituraAdmin.ts` docstring e `senha.ts:11` se o CLI passar a importar de `src/`.

## Riscos / rollback

Rollback ok (coluna anulável, sem dependentes). Riscos novos a declarar: R5 (CR6). Perda de acesso por auto-redefinição
(CR1) é o risco operacional mais sério enquanto não for corrigido.
