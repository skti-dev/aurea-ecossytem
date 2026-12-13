# invariantes-guard — [0030] Login do assinante normaliza o e-mail

- Alvo: planejamento (`spec.md`, `plan.md`, `tasks.md`)
- Data: 2026-10-07
- Método: leitura do contrato, rota, serviço, limitadores, todos os caminhos que escrevem `User`, seed, migrations e
  gate da 0028; sondas no `zod@3.25.76` instalado.

## Veredito: **GO com ajustes** (ajustes G1–G3 incorporados)

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | GO com ajustes (G1) |
| 2. Entitlement | GO — não se aplica (rota de conta do núcleo, `routes.ts:41-43`) |
| 3. Superfície pública endurecida | GO com ajustes (G2, G3) |

## 1. Isolamento por tenant

- **Colisão depois da normalização.** `User.email` é `@unique` exato (`schema.prisma:63`), não `citext`. Duas contas
  `A@x.co` e `a@x.co` seriam possíveis no banco. Com a 0030, toda grafia cai na minúscula. Mesmo assim não há
  acesso cruzado: a senha é conferida contra o hash daquela conta, e o token sai do `tenantId` dela
  (`AutenticarAssinanteService.ts:51-58`). O pior caso é disponibilidade.
- **Uma conta com maiúscula pode existir?** Não pelo código: `ConfirmarCadastroService.ts:173-177` grava
  `pendente.email` (normalizado em `IniciarCadastroService.ts:94,180`); `seed.ts:71-77` minúsculo; nenhum update,
  migration ou script toca `email` do `User`. Produção segue a conferir.
- **Tenant vindo da entrada:** não; a rota não aceita tenant (`routes.ts:62-66`).

## 3. Superfície pública

- **Rate-limit:** chave só pela rede (`authRateLimiter.ts:28,37`), aplicada antes do parse. Variar caixa não rende
  tentativa.
- **Oráculo de tempo (0028):** a normalização é linear no tamanho da entrada, roda no parse antes do
  `hashFicticio()`, e o serviço não muda.
- **Enumeração:** 401 genérico e desvio único intactos (`AutenticarAssinanteService.ts:58-59`).
- **Entrada gigante:** corpo limitado a 100 kB (`app.ts:84`); pior caso medido ~1 ms no regex de e-mail. Sem `.max`
  já era assim antes; não piora.
- **Validação alargada:** `toLowerCase` antes de `email()` aceita U+212A (sinal Kelvin → `k`). Cai na conta ASCII e
  exige senha. Sem efeito de segurança.

## Ajustes

- **G1 (média):** R1 vira bloqueio do deploy com dono (Augusto), incluindo a consulta de pares que colidem
  (`GROUP BY lower(btrim(email)) HAVING count(*) > 1`). → `spec.md` R1, `tasks.md` DoD.
- **G2 (baixa):** T2 fixa U+212A aceito e U+200B recusado; linha no docstring. → `tasks.md` T2, `spec.md` R3.
- **G3 (baixa):** teste prova que grafias diferentes gastam o mesmo contador de rede (429 no teto). → `tasks.md` T3b.
