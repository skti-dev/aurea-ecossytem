# [0030] Login do assinante normaliza o e-mail

- Status: concluída (aprovada em 2026-10-07 — critique GO com ajustes A1–A4, guard GO com ajustes G1–G3, todos incorporados; testada no browser e mergeada em `staging` em 2026-10-07)
- Tipo: correção
- Eixo: core
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [x] contracts  [ ] ui

> Item **#200** do roadmap (seção AX), levantado na `core/0028`. Número: nenhuma branch aberta tem
> `specs/core/features/0030-*` (as `*/0030-*` … `*/0037-*` existentes são do eixo `module:agendamento`). Branch
> `fix/0030-login-normaliza-o-email`, saindo de `staging`. **Sem migration, sem rota nova, sem tela nova.**

## Eixo: por que core

`POST /auth/login` (0001) é a rota anônima de entrada do assinante, no núcleo. Nenhum módulo é tocado.

## Problema / motivação

O login do assinante compara o e-mail **como foi digitado**:

- `LoginInput.email` é `z.string().email()`, sem `trim` nem minúsculas (`packages/contracts/src/core/index.ts:210-213`).
- A rota passa o valor do parse direto ao serviço (`apps/api/src/core/auth/routes.ts:62-66`).
- O serviço busca por igualdade exata: `user.findUnique({ where: { email } })`
  (`apps/api/src/core/auth/services/AutenticarAssinanteService.ts:51`). A coluna `User.email` não é `citext`.
- O painel valida com o mesmo schema (`zodResolver(LoginInput)`, `apps/painel/src/pages/LoginPage.tsx:20`) e manda o
  resultado (`apps/painel/src/lib/api/auth.ts:5`).

Todos os outros caminhos normalizam com `trim().toLowerCase()`: o cadastro (`IniciarCadastroService.ts:94`), o
esqueci-senha (`SolicitarRedefinicaoSenhaService.ts:61`), o reenvio (`ReenviarConfirmacaoService.ts:76`) e o login do
admin (`AutenticarAdminService.ts:63`). Por isso toda conta gravada tem o e-mail em minúsculas. Quem digita
`Fulano@Email.com` recebe "Credenciais inválidas", e o esqueci-senha com o mesmo texto funciona. A pessoa troca a
senha e continua sem entrar.

O autofill do navegador e o texto colado são os caminhos reais para a maiúscula. O `type="email"` do campo (`LoginPage.tsx:44`) já tira os espaços das pontas no navegador, então o E2 só aparece pela API.

## Resultado esperado (critérios de aceite)

- **E1.** `POST /auth/login` com `{ email: "Dono@X.co", senha: <certa> }` para a conta `dono@x.co` responde `200` com
  cookie de sessão, como com `dono@x.co`.
- **E2.** Espaços nas pontas também não importam: `"  dono@x.co  "` entra.
- **E3.** O serviço recebe o e-mail já normalizado: a busca é `findUnique({ where: { email: "dono@x.co" } })`.
- **E4.** Nada muda no tempo de resposta entre os ramos (core/0028): a normalização é a mesma operação em todo ramo e
  acontece antes do serviço. O gate `core/auth/senhaSemOraculo.gate.spec.ts` e o `loginSemOraculo.http.spec.ts`
  continuam verdes sem alteração.
- **E5.** O 401 continua genérico e igual nos três ramos (inexistente, tenant suspenso, senha errada), também com
  maiúsculas no e-mail.
- **E6.** Entrada que não é e-mail depois do `trim` continua recusada com `400` (o mesmo erro de validação de hoje).
- **E7.** No painel, o login com `Fulano@Email.com` entra, sem mudança de código no painel: o `zodResolver` devolve o
  valor transformado pelo schema.

## Escopo

- **Dentro:** `LoginInput.email` passa a `z.string().trim().toLowerCase().email()` (o mesmo padrão, sem o `.max(160)`, de
  `packages/contracts/src/modules/agendamento/index.ts:610` e `.../agendamento/consumidor.ts:42-43`); testes de contrato e de rota.
- **Fora:**
  - `User.email` como `citext` ou índice por `lower(email)`. Desnecessário: toda escrita já normaliza, e nenhum
    caminho altera o e-mail depois de criado (verificado: nenhum `user.update*` mexe em `email`).
  - `AdminLoginInput` e `EsqueciSenhaInput`. Os serviços deles já normalizam; a duplicação no contrato é limpeza,
    não conserto.
  - Teto `.max(160)` no `LoginInput`. Mudaria o que a rota aceita por outro motivo; fica para quando houver motivo.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** sem mudança. O e-mail é único globalmente e identifica a conta, e a conta identifica o
  tenant (0001). Normalizar não cria colisão: só pode existir uma conta por e-mail minúsculo, porque toda escrita grava
  minúsculo. Conferido no banco local: 4 contas, nenhuma fora de `lower(btrim(email))`.
- **Entitlement:** não se aplica. Login é do núcleo e não consome módulo.
- **Superfície:** pública e anônima, já endurecida. `authRateLimiter` e `authRateLimiterAgregado` contam por rede
  (`chaveDoIp` /64 e `chaveDoIp56`), não por e-mail, então a mudança não abre variação para contornar o limite. O
  oráculo de tempo da 0028 fica fechado: a normalização é CPU pura, igual em todo ramo, e roda no parse, antes do
  `hashFicticio()`.

## Impacto por app

- **contracts:** `LoginInput.email` normaliza. O tipo inferido não muda (`string`).
- **api:** nenhuma linha de produção; o parse da rota já usa `LoginInput`. Testes novos.
- **painel:** nenhuma linha. Herda pelo `zodResolver`. Precisa do rebuild do `@aurea/contracts`.
- **agendar:** não usa.

## Contratos de API envolvidos

`POST /auth/login`. Entrada aceita um superconjunto do que aceitava (maiúsculas e espaços nas pontas). Resposta igual.

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Riscos / questões em aberto

- **R1. Conta antiga com maiúscula gravada.** Se existir em produção, ela para de entrar pelo texto exato. Nenhum
  caminho de escrita grava maiúscula desde a 0002 (`e6a4c8d` já normalizava), e o seed é minúsculo. **Bloqueio do
  deploy, dono: Augusto.** Em produção, `SELECT count(*) FROM users WHERE email <> lower(btrim(email))` e
  `SELECT lower(btrim(email)), count(*) FROM users GROUP BY 1 HAVING count(*) > 1` dão `0`. Pior caso se não derem:
  a conta com maiúscula fica sem login (disponibilidade). Não há vazamento, porque a senha é conferida contra o hash
  da conta minúscula e o tenant sai dela.
- **R3. Validação alarga pouco.** O `toLowerCase` antes do `email()` passa a aceitar o sinal Kelvin (U+212A → `k`).
  O caractere cai na mesma conta ASCII e ainda exige a senha. Fixado em teste (T2) para ninguém "consertar" sem saber.
- **R2. Painel com bundle velho em cache.** Manda o valor cru, e a API normaliza no parse. Funciona igual.
