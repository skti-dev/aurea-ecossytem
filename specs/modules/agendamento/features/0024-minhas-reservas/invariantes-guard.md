# Invariantes-guard — [0024] Minhas reservas

- Data: 2026-09-24 · alvo: plano (antes do código) · duas passadas

| Invariante | 1ª passada | 2ª passada (final) |
|---|---|---|
| Isolamento por tenant | GO | **GO** |
| Entitlement | GO | **GO** |
| Superfície pública | **NO-GO** | **GO com ajustes (aplicados)** |

## 1ª passada

**Não furou:**
- **Tenant:** só do slug. Nenhuma rota pública preenche `req.user` (`ensureAuthenticated.ts:110`,
  `withTenant.ts:18-20,35`). A sessão de A não lê B: `LerSessaoConsumidorService.ts:108-115` →
  anônimo → `401`.
- **E-mail da requisição:** a query `.strict()` recusa `?email=`/`?tenantId=` e as variantes do qs;
  o e-mail vem só de `req.consumidor.email`.
- **Consultas:** todo `where` leva `tenantId` + `consumidorEmail`; os nomes são lidos por
  `{ id: { in }, tenantId }`; o mesmo e-mail em outro tenant nunca entra.
- **Backfill:** só muda a caixa; `.email()` do zod aceita só ASCII, então `lower()` = `toLowerCase()`.
- **Entitlement:** as duas rotas no portão padrão depois do `withTenant`; a allowlist não muda;
  suspenso → `404`.
- **Oráculos, paginação, carga, CSRF/CORS, D5:** sem achado (uuid aleatório + `404` uniforme; teto
  de página fecha o #97; CORS com lista fixa; `SameSite=Lax`).

**NO-GO da superfície — S1:** uma sessão nas mãos de outra pessoa (ex-parceiro, força bruta) passa
a mostrar **onde e quando** a vítima vai estar e a deixar cancelar, por até 180 dias, e a vítima não
tem como cortar: o "Sair" só apaga a sessão do próprio aparelho e entrar de novo não mexe nas outras.

**Ajustes:**
- **S1:** "Sair" encerra todas as sessões do consumidor no tenant → **D7, C14, T-A3**.
- **S2:** R1 refeito com os limites reais (balde dos novos pela P3 → ~0,7/dia na plataforma; janela
  fixa → pior dia 2×10⁻⁵; código criado em silêncio quando o envio é barrado; DoS antigo). "Os tetos
  bastam" se sustenta **com** o S1.
- **S3:** `semCache` antes do portão → **D4**.
- **S4:** "abrir" com o recorte da lista → **D3**.
- **S5:** inundação de canceladas escondia as confirmadas → leitura por seção, confirmadas primeiro
  (**D2, R5**).
- **S6:** o token aberto fica no histórico do navegador e não expira → **R6** + resíduo.
- **E1:** assert de ordem portão → leitor de sessão no gate (**D4, T-A7**).
- **I1:** cookie forjado de outro tenant e mesmo e-mail em outro tenant na cadeia HTTP (**T-A8**).
- **I2:** `CREATE INDEX` sem `CONCURRENTLY` → checklist (**R4**).

## 2ª passada

- **S1 fechado:** o `deleteMany` leva `tenantId` + `consumidorId` (já conferido contra o slug); não
  toca outro tenant. Um site de fora não dispara o Sair (`exigeJson` → `415`, `SameSite=Lax`, CORS
  fixo). Quem roubou a sessão pode derrubar a dona em todos os aparelhos: incômodo, ela entra de novo
  e o próprio Sair o corta. O Sair segue na carve-out.
- **`every` com reserva sem itens:** não fura (`AND` com `some`; `CriarHoldInput.itens` é `.min(1)`).
- **`semCache` no gate:** não fura.
- **S7 (novo, obrigatório, aplicado):** `orderBy` por `status` depende da ordem de declaração do
  enum no Postgres; um mock compara texto (`cancelada` < `confirmada`), e o conserto "óbvio" do teste
  (`desc`) reabriria o S5 em produção → **duas leituras explícitas** (confirmadas, depois canceladas
  com as vagas), D2 e T-A4.
- **N1 (aplicado):** `GET /consumidor/sessao` (e-mail, nome, telefone) e `GET /reservas/token/:token`
  saíam sem `no-store` desde antes → `semCache` nas duas, travado no gate (D4, T-A6, T-A7).

## Resíduos para o roadmap (a partir do #114)

- Alarme da taxa de `CODIGO_INVALIDO` na plataforma e de "código criado com envio barrado" (R1).
- Janela deslizante no teto de entradas erradas por e-mail (pior dia 2×10⁻⁵ → 10⁻⁵) (R1).
- Lista de aparelhos / sair de um só (resto do #107).
- Validade do token da reserva (ex.: N dias depois do fim) — o link aberto fica no histórico (S6, R6).
- Rodar o backfill do e-mail de novo depois do deploy; `CREATE INDEX` trava escritas (R4, I2).
- E-mail reciclado pelo provedor vê o histórico do dono anterior (R7).
