# [0044] Gestão de super-admins pela interface

- Status: concluída (cadeia completa sem gate intermediário — `critique.md` e `invariantes-guard.md` deram GO com ajustes, aplicados; testada no browser pelo Augusto e mergeada em `staging` em 2026-11-13)
- Tipo: feature
- Eixo: core (área administrativa — `core/admin` na api e `apps/admin`)
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [x] admin  [x] contracts  [ ] ui

- Origem: itens **#49** e **#59** do `specs/system/roadmap.md`, tirados do pacote de polish do admin pela **D4** da
  `core/0043` porque cada pedaço é decisão de segurança (hierarquia, auto-remoção, senha inicial, TOTP de outra pessoa,
  último admin). Esta spec toma essas decisões (§Decisões).

## Problema / motivação

Criar, desativar e trocar a senha de um super-admin só se faz pelo CLI (`pnpm --filter @aurea/api admin`), que escreve
direto no banco. Isso exige acesso à máquina e à `DATABASE_URL` para uma operação de rotina — a entrada de uma pessoa
no suporte, a saída de outra, a senha esquecida —, e a tela "Administradores" não existe: quem tem acesso à superfície
mais sensível do sistema só se descobre pelo `admin listar` (#59). A 0008 aboliu o `psql` da **operação** e deixou o
**provisionamento** no CLI porque a primeira conta não tem quem a crie; a partir da segunda, há.

## Resultado esperado (critérios de aceite)

1. **G1 — ver quem tem acesso.** A tela "Administradores" lista todas as contas de super-admin: nome, e-mail, situação
   (ativo/desativado), segundo fator (ativo/pendente), bloqueio vigente e data de criação. A própria conta aparece
   marcada como "você". Nenhum hash, segredo ou código sai na resposta (projeção fechada, travada por teste de chaves).
2. **G2 — criar.** Um admin cria outro informando nome, e-mail e motivo, e confirma com o **código atual do próprio
   TOTP** (D2). A senha é **gerada** pelo servidor (24 bytes base64url, como o CLI) e aparece **uma única vez** na
   resposta; o banco guarda só o hash. A conta nasce **sem** segundo fator: o primeiro login obriga a ativá-lo, como no
   CLI. E-mail já cadastrado ⇒ `409 EMAIL_EM_USO`.
3. **G3 — redefinir a senha de alguém.** Gera senha nova (mostrada uma vez), carimba `senhaAlteradaEm` com o relógio da
   aplicação — o que **derruba as sessões abertas** daquela conta — e **não** toca o segundo fator (D4). Vale para a
   própria conta (a sessão de quem fez cai em seguida; a tela avisa antes). Conta desativada ⇒ `409 ADMIN_INATIVO`
   (o caminho é reativar).
4. **G4 — desativar.** Tira o acesso sem apagar a conta nem a trilha; o `ensureAdmin` já recusa na requisição seguinte.
   **Ninguém desativa a si mesmo** (`409 AUTO_DESATIVACAO`, D3), e por isso a interface **nunca** deixa a plataforma sem
   admin ativo (D5), inclusive sob concorrência (A desativa B enquanto B desativa A: uma das duas é recusada).
5. **G5 — reativar.** Devolve o acesso a uma conta desativada **com senha nova gerada** (mostrada uma vez) e
   `senhaAlteradaEm` carimbado: a senha que vigorava quando a conta foi desligada não volta a valer (D6). O segundo fator
   e os códigos de recuperação da pessoa ficam como estavam.
6. **Toda escrita exige reautenticação por TOTP** (D2): o corpo leva `codigoTotp` (6 dígitos) do **próprio** admin que
   age. Código errado ⇒ `401 CODIGO_INVALIDO` (que **não** encerra a sessão no app: o allowlist do `sessao401.ts` só
   derruba com `UNAUTHENTICATED`/`SESSAO_REVOGADA`). A tentativa conta no **mesmo** contador por conta do login
   (`reservarTentativaSegundoFator`, 5 por janela, bloqueio de 15 min ⇒ `429 ADMIN_BLOQUEADO`).
7. **Trilha.** Toda escrita aplicada grava, **na mesma transação**, uma linha em `AuditoriaAdmin` com o admin que agiu
   (`adminId`/`adminEmail`), a ação (`admin.criado`, `admin.senha_redefinida`, `admin.desativado` e a nova
   `admin.reativado`), o motivo e o **alvo** — coluna nova `alvoAdminEmail`. Recusas por código errado e por
   auto-desativação também ficam na trilha (`resultado: recusado`). A tela da trilha mostra o alvo.
8. **A senha gerada não fica em lugar nenhum** além da resposta: não vai para log, trilha, storage do navegador nem
   cache do TanStack Query; a tela a mostra num modal com "copiar" e um aviso de que não será exibida de novo.
9. O CLI continua existindo como **bootstrap** (a primeira conta) e **quebra-vidro** (sem admin ativo, ou desligar a
   última conta comprometida), e passa a gravar `alvoAdminEmail` também. ⚠️ Ele **não** redefine TOTP: quem perdeu o
   telefone e os códigos de recuperação volta pelo `psql` (CR10).
10. **Um código, uma escrita** (anti-replay, G6 do guard): o passo de tempo que o código casou é consumido; repetir o
   mesmo código ⇒ `401 CODIGO_JA_USADO`.
11. **A própria senha**: redefinir a própria encerra a sessão local na hora e mostra a senha num modal acima das rotas
   protegidas, que só fecha com "copiei" (CR1/G10).

## Escopo

- Dentro:
  - contracts: `AdminConta`, `CriarAdminInput`, `GerirAdminInput`, `SenhaGeradaAdminSaida`, `AdminContaSaida`;
    `AcaoAuditoria` + `admin.reativado`; `AuditoriaItem` + `alvoAdminEmail`.
  - api: 5 rotas novas (`GET /admin/admins`, `POST /admin/admins`, `POST /admin/admins/:adminId/senha|desativar|reativar`),
    serviços em `core/admin/services/contas/`, migration da coluna `alvoAdminEmail`, gate estendido.
  - admin: página "Administradores", item no menu, modais (gestão com código TOTP; senha gerada), alvo na trilha.
  - CLI: grava `alvoAdminEmail`.
- Fora (declarado, com motivo):
  - **Redefinir o TOTP de outra pessoa** pela interface (D4). Senha **e** TOTP trocados por um terceiro = o terceiro
    passa a ser aquela pessoa. Fica no CLI/`psql` (quem perdeu o telefone usa os códigos de recuperação).
  - **Hierarquia/papéis** entre admins (D1). Todos são iguais; papel é spec própria se a equipe crescer.
  - **Apagar** admin. Desativar basta e preserva a trilha (`adminId` aponta para a conta).
  - **Trocar a própria senha escolhendo uma** (com a senha atual). Redefinir a própria (gerada) cobre o caso de
    suspeita; escolher senha é UX, não segurança — item novo no roadmap se fizer falta.
  - **Avisar os outros admins por e-mail** quando uma conta nasce ou muda. Bom controle de detecção, mas é a primeira
    notificação de plataforma (não de tenant); item novo no roadmap.
  - **Anti-replay do código TOTP no LOGIN.** A reautenticação das escritas consome o código (critério 10); o login
    continua sem consumo — item novo no roadmap.
  - **Expirar conta com autenticador pendente** e invalidar o desafio emitido antes de uma redefinição (G5 do guard) —
    item novo no roadmap; aqui o risco é declarado (R1) e avisado na tela.

## Decisões (tomadas aqui, com o default recomendado; cada uma é a resposta a uma pergunta da D4 da 0043)

- **D1 — hierarquia: nenhuma.** Todo super-admin pode criar, redefinir, desativar e reativar qualquer outro. Uma
  hierarquia exigiria papel no modelo, no token e no `ensureAdmin` para uma equipe de 1–3 pessoas; e quem é "dono" da
  plataforma continua sendo quem tem a `DATABASE_URL` (o CLI). A proteção contra uso indevido vem de D2 e da trilha.
- **D2 — reautenticação por TOTP em toda escrita.** O bearer roubado (XSS no app administrativo, token num log) sozinho
  não cria credencial nova nem derruba ninguém: precisa também do aparelho de quem age. O código conta no mesmo bloqueio
  por conta do login, então a rota não vira oráculo de TOTP. Leitura (G1) não pede código.
- **D3 — auto-desativação: proibida pela interface.** Quem quer sair pede a outro admin (ou usa o CLI). Evita o
  "tranquei a mim mesmo" e é a peça que torna D5 verdade.
- **D4 — TOTP de outra pessoa: intocado.** Redefinir senha **não** mexe no segundo fator; por isso o admin que redefine
  conhece a senha nova, mas não entra na conta. Criar conta nova é o único caso em que o criador conhece a senha **e** o
  segundo fator ainda não existe — risco R1, aceito e detectável (a pessoa real recebe "código do autenticador" em vez
  do QR no primeiro login, e a trilha mostra quem criou).
- **D5 — último admin: protegido por construção.** Desativar exige um admin **ativo** diferente do alvo, conferido com
  as duas linhas travadas (`SELECT … FOR UPDATE`, em ordem de id) dentro da transação. Logo, depois de qualquer
  desativação pela interface existe ao menos um ativo — quem a fez. O CLI (`desativar`) não tem essa proteção e não
  ganha: é quebra-vidro, com acesso ao banco, e pode precisar desligar a última conta comprometida.
- **D6 — reativar gera senha nova.** Uma conta desligada por suspeita não pode voltar com a credencial antiga.
- **D7 — senha inicial: gerada e mostrada uma vez a quem cria**, que a repassa por canal próprio (não existe e-mail de
  admin no sistema). Mesma regra do CLI; nenhuma senha escolhida por humano na conta mais poderosa do sistema.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** as cinco rotas novas **não tocam dado de tenant nenhum** — `PlatformAdmin` e
  `AuditoriaAdmin` não têm `tenantId` (são da plataforma, como `StripeWebhookEvent`). Elas **não** alargam a exceção
  cross-tenant (as seis leituras L1–L4, E1, E2 seguem as mesmas e intactas); são uma categoria nova e separada —
  **gestão de contas da plataforma (G1–G5)** — que o gate trava: os serviços de `services/contas/` só podem tocar
  `platformAdmin`, `auditoriaAdmin` (via `RegistrarAuditoriaService`) e o lock por SQL cru em `platform_admins`;
  nenhum modelo de tenant, usuário, assinatura ou módulo. As linhas novas da trilha têm `tenantId: null`.
- **Entitlement:** não se aplica e continua não montado (`ensureEntitlement`/`withTenant` proibidos no router pelo
  gate). Nada aqui concede ou corta acesso de tenant.
- **Superfície:** privada de plataforma (bearer + TOTP). As rotas ficam **depois** do `ensureAdmin`; corpo validado
  por zod `.strict()`, path por `uuid`. O endurecimento novo é D2: reautenticação por TOTP com o contador por conta
  já existente. Nenhuma rota anônima nova; `exigeConfiguracaoAdmin` continua a primeira camada; zero `Set-Cookie`.

## Impacto por app

- api: rotas, serviços `contas/`, migration `alvoAdminEmail`, gate, testes HTTP e de serviço; CLI grava o alvo.
- painel / agendar: nenhum.
- admin: página, menu, modais, hooks, `rotasAdmin.ts` (11 → 16 rotas), trilha com alvo.
- contracts (@aurea/contracts): schemas acima.

## Contratos de API envolvidos

| Rota | Entrada | Saída |
|---|---|---|
| `GET /admin/admins` | — | `AdminConta[]` |
| `POST /admin/admins` | `CriarAdminInput` `{ nome, email, motivo, codigoTotp }` | `SenhaGeradaAdminSaida` `{ admin, senha }` |
| `POST /admin/admins/:adminId/senha` | `GerirAdminInput` `{ motivo, codigoTotp }` | `SenhaGeradaAdminSaida` |
| `POST /admin/admins/:adminId/desativar` | `GerirAdminInput` | `AdminContaSaida` `{ admin }` |
| `POST /admin/admins/:adminId/reativar` | `GerirAdminInput` | `SenhaGeradaAdminSaida` |

## Notificações (WhatsApp / e-mail)

Nenhuma (ver §Fora).

## Riscos / questões em aberto

- **R1 — o criador conhece a senha inicial antes do primeiro login da pessoa** e poderia entrar e cadastrar o TOTP no
  próprio aparelho. Aceito (D4/D7): é igual ao CLI hoje, o criador já tem os mesmos poderes, a trilha mostra quem criou
  e a pessoa real percebe no primeiro login. Mitigação maior (troca obrigatória da senha no primeiro acesso) é spec
  própria.
- **R1 (alargado, G5/CR10)** — vale também para quem **redefine ou reativa** uma conta cujo autenticador ainda está
  pendente: quem tem a senha nova pode cadastrar o TOTP no lugar da pessoa. A tela avisa nesse caso. E, desde esta
  spec, criar super-admin **não exige mais acesso ao banco** — um admin basta (com o próprio aparelho, D2).
- **R2 — corrida pelo código capturado.** O consumo garante uma escrita por código, não que seja a da pessoa: um XSS
  que lê o código e o usa antes dela leva aquela escrita. A trilha a mostra; a pessoa vê `CODIGO_JA_USADO`.
- **R3 — o CLI segue podendo desativar a última conta.** De propósito (D5).
- **R5 — bloqueio provocado pelo bearer (G8/CR6).** Quem tem só o bearer pode errar 5 códigos e bloquear a conta da
  vítima (login incluído) por 15 min, repetidamente. Aceito: é o comportamento certo diante de um ataque; o remédio é
  outro admin redefinir a senha da vítima (as sessões caem, inclusive a do bearer roubado).
- **R6 — escrita esperando a trava enquanto a senha do ator muda (G13).** Uma escrita já reautenticada pode concluir
  logo depois de outra redefinir a senha do ator. Janela de milissegundos; a trilha registra as duas. Não tratado.
- **R4 — a coluna nova em `auditoria_admin`** é `ADD COLUMN` anulável; os triggers append-only da core/0034 recusam
  UPDATE/DELETE/TRUNCATE, não DDL. Linhas antigas ficam com `alvoAdminEmail: null` (os eventos `admin.*` antigos do
  CLI têm o alvo em `adminEmail`).

## Ajustes da validação (critique.md + invariantes-guard.md, ambos GO com ajustes)

| Achado | Ajuste aplicado |
|---|---|
| CR1 / G10 — redefinir a própria senha perdia a senha | `efeitoDaGestao` (puro, testado): na própria conta, sem releitura; a sessão local acaba na hora e o `SenhaGeradaModal` mora no `AppRoutes`, acima das rotas protegidas, e só fecha com "copiei" |
| CR2 / G11 — contagem de rotas | 16 chaves = 16 call-sites = 16 rotas na api (`admins` e `criarAdmin` são o mesmo caminho, dois verbos) |
| CR3 — `senhaAlterada.gate.spec.ts` | os dois serviços entram em `NAO_TROCAM` (é `PlatformAdmin`, não `User`); o CLI mantém o próprio gerador (não importa de `src/`) |
| CR4 / G9 — senha no `MutationCache` | `gcTime: 0` + `reset()` logo após entregar a senha; `Cache-Control: no-store` nas quatro escritas (travado no gate) |
| CR5 / G7 — trilha sem custo | a recusa de auto-desativação acontece **depois** da reautenticação |
| G6 — anti-replay | coluna `totpUltimoPasso` + `updateMany` condicional; `401 CODIGO_JA_USADO` |
| G1–G3 / CR9 — gate da pasta | imports por allowlist fechada, sem import dinâmico; modelo pela operação (qualquer receptor) + teste negativo; um `$queryRaw` com texto exato; sem `Unsafe`/`Prisma.raw`; sem `tenantId`; `registrarNa` só com `aplicado`; `select` exato |
| G4 — L4 alargada | decisão registrada: `AuditoriaItem` ganha `alvoAdminEmail` (coluna da própria trilha, sem leitura nova) |
| G5, CR6/G8, G13, CR10 | R1 alargado, R5, R6, critério 9 corrigido |
| CR7 — D5 sem banco real | testes de serviço da linha travada e do SQL; no browser, o Augusto pode segurar a trava num `psql` (`BEGIN; SELECT … FOR UPDATE;`) e disparar as duas desativações |
| CR8 / G12 — linhas citadas | corrigidas no plano |
| CR11 — `errorHandler` loga erro 500 inteiro | aceito: pode conter o hash, nunca a senha em claro (a senha só existe na resposta 200); texto do `409 EMAIL_EM_USO` aponta "Redefinir senha" |
