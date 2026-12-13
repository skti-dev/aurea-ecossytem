# Invariantes-guard — [0023] Acesso do consumidor por código

- Data: 2026-09-24 · alvo: plano (antes do código) · três passadas

| Invariante | 1ª passada | 2ª passada | 3ª passada (final) |
|---|---|---|---|
| Isolamento por tenant | GO com ajustes | GO | **GO** |
| Entitlement | GO | GO | **GO** |
| Superfície pública | **NO-GO** | **NO-GO** | **GO com ajustes (aplicados)** |

## 1ª passada

**Não furou:**
- **Tenant:** só do slug; nenhuma rota pública roda `ensureAuthenticated` (`withTenant.ts:18-20`).
- **Cookie de painel:** o `aurea.token` enviado pelo `withCredentials` é ignorado.
- **Path do cookie:** pela RFC 6265 §5.1.4, `…/public/ana` não casa com `…/public/ana-maria`.
- **Slug em maiúsculas:** dá 404 (o slug é `@unique` e o banco diferencia maiúsculas).
- **Sair:** abusar da carve-out não rende nada; só apaga a própria sessão.
- **Força bruta:** cerca de 10⁻⁵ por vítima por dia.

**Ajustes de isolamento:**
- **I-1:** as limpezas e os updates passam a filtrar `tenantId`.
- **I-2:** o `Path` do cookie vem de `req.tenant.slug`.
- **I-3:** conferir também `consumidor.tenantId`.

**NO-GO da superfície:**
- **S1:** esgotar o teto do tenant com IPs rotativos travava o login dele. O self-service multiplicava o problema.
- **S2:** o orçamento de destino compartilhado com o core deixava calar a redefinição de senha do lojista.
- **S3:** o `202` deixava de ser uniforme, pelo Redis fora do ar e pelo tempo de resposta.
- **S4:** o Express 4 não recusa corpo que não é JSON. Com isso, um `<form>` `text/plain` de outro site deslogava a pessoa.

**Correção:**
- **D2:** responder antes do serviço, mais o teto global e a isenção.
- **D2b:** orçamento próprio de envio.
- **D4:** reservar a tentativa antes de comparar.
- **D6:** as conferências de tenant.
- **D11:** `exigeJson` (responde 415).

## 2ª passada

**Fechados:** I-1 a I-3 e S2 a S4.

**NO-GO:**
- **N1:** o teto global vinha antes da isenção. Esgotá-lo travava a plataforma inteira.
- **N2:** `INCRBY` e `PEXPIRE` eram comandos separados. Uma queda de conexão entre eles deixava o contador sem prazo, e o bloqueio virava permanente.
- **N3:** o fire-and-forget não limitava o trabalho em voo, e o pool do Prisma podia saturar.
- **Nota:** o `INCRBY -1` podia gerar crédito, pela chave recriada ou por decremento antes do commit.

**Correção:**
- **D2:** dois baldes globais, um de novos e um de conhecidos, com o teste de "conhecido" antes deles. Semáforo em processo e limpeza depois dos tetos.
- **D2c:** `EVAL` atômico e `devolver` com piso zero.
- **D4:** a devolução só acontece depois do commit.

## 3ª passada (final)

- **N1 fechado:** esgotar o balde dos novos não barra quem já é consumidor. O R7 é só disponibilidade e está aceito.
- **N2 fechado:** a chave nova ganha prazo, e uma chave antiga sem prazo é consertada. Os chamadores atuais não quebram: `CriarHoldService.ts:181` e `ProcessarNotificacaoService.ts:82-89`.
- **INCRBY -1 fechado:** no máximo uma devolução por código, e sem crédito.
- **N3 fechado:** pedido descartado não chega ao Prisma.

**Dois ajustes, já aplicados:**
- O timeout passa a valer no **transporte** (`SESv2Client` e SMTP). Um `Promise.race` soltaria a vaga do semáforo e deixaria o envio correndo por até 10 min.
- O descarte do semáforo passa a ser **visível** (contador e log sem destino). Reservar vagas para conhecidos fica no roadmap.

**Observação sem ação:** dois pedidos simultâneos para o mesmo e-mail passam juntos pelo intervalo de 60 s. O segundo código substitui o primeiro, e o orçamento por destino limita isso.

**Achado lateral:** o `LogCanal` imprime o código e os links em claro. Vai para o roadmap (#111).
