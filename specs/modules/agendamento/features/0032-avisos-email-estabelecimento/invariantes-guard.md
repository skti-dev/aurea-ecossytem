# invariantes-guard — [0032] Avisos por e-mail para o estabelecimento

**Veredito final (rev. 3):**

| Invariante | Veredito |
|---|---|
| 1. Isolamento | **GO** |
| 2. Entitlement | **GO** |
| 3. Superfície pública | **GO com ajustes incorporados** |
| 4. Marca idempotente | **GO** |

## 1ª passada (rev. 1)

**Isolamento — GO.** Cenários que tentei e não furaram:
- job com `tenantId` errado: o slug passa por `withTenant` e o webhook é resolvido pela conta do evento no nosso banco;
- dono de outro tenant: `User.email @unique` e um tenant por usuário;
- leituras sem `tenantId`;
- deep link com id de outro tenant: só seleciona dentro da lista do tenant.

**Entitlement — GO com ajustes.**
- **E1.** `situacao` nula passaria pelo padrão atual (`ProcessarNotificacaoService.ts:63-68`). Virou `!situacao?.liberado`.

**Superfície — NO-GO:**
- **B1 (bloqueante).** Phishing contra o dono: o nome aceita URL (`nomeExibivel`), os clientes de e-mail o transformam em link, e o remetente é o da plataforma.
  - Resolvido no D12: nome com cara de endereço vira texto fixo; invisíveis e bidi removidos; e-mail do cliente fora do aviso; sem `Reply-To`; nada no assunto.
- **B2 (bloqueante).** Volume: o ciclo `hold → confirmar → cancelar` gera 2 avisos sem sujar a agenda, cerca de 180/h por IP, e o teto de 200/h é calibrado como teto por tenant, não por destino.
  - Resolvido no D6: teto de 40/h, um e-mail de pausa, teto global e atraso de 2 min que zera o ciclo.
- **S3.** Observação da 0025 fora do aviso.
- **I1 / S4 (notas).** Teste do dono mais antigo de outro tenant; rollback com job `aviso_*`.

**Marca — GO.**
- O `jobId` não é controlado pela entrada.
- Sem colisão entre tenants nem com outros prefixos.
- Ninguém de fora escreve a marca.

## 2ª passada (rev. 2)

- **E1 e S3:** resolvidos.
- **B1 e B2:** quase fechados, com dois bloqueantes residuais.

| # | Severidade | Achado | Resolução (rev. 3) |
|---|---|---|---|
| R2-B1 | BLOQUEANTE | A regex deixava passar `t.ly/abc`, `x.io`, pontos homógrafos `．。․` e `golpe.рф clique` (`\b` sem Unicode) | NFKC + `[.。．｡]` + `+` antes do ponto + lookahead Unicode. **Conferida no Node:** 11 endereços pegos e 8 nomes legítimos ("J. Silva", "Dr. João", "A. B. Souza"…) passam. Casos no T13. |
| R2-B2 | BLOQUEANTE | Global incrementado sem condição: um slug com cerca de 8 IPs calaria os avisos da plataforma | O global só conta **depois** do teto do tenant e só **além do 10º** aviso do tenant. Teste no T15. |
| R2-A1 | AJUSTE | Pausa sem sinal à operação | Log `[notificacao:aviso-pausa] tenant=<id>`; texto cita "pode ser um volume anormal" |
| R2-A2 | AJUSTE | O global ainda pode ser esgotado com vários slugs | O piso do 10º aviso protege o movimento normal; log de alerta ao estourar |
| R2-A3 | AJUSTE | `Queue.remove` apaga job **concluído** (retido 1 h): cancelar depois do aviso enviado calaria o cancelamento | `removerSePendente` confere `getState()` (só `delayed`/`waiting`/`prioritized`); fake com estados; teste |
| R2-N1 | NOTA | TTL da pausa × janela fixa do contador | Inofensivo (o texto diz "até cerca de") |
| R2-N2 | NOTA | Reserva paga cancelada em menos de 2 min não gera aviso | Declarado no D6 |
| R2-N3 | NOTA | Worker atrasado além de 2 min | Coerente: nada foi enviado |

**Volume residual aceito (2ª passada):**
- Sustentado: 41 e-mails por hora ao dono (40 avisos + 1 de pausa), com os avisos reais calados até a janela virar.
- Custo para o atacante: cerca de 20 reservas por hora, que ficam **visíveis na agenda**.
- Conteúdo sem link (com R2-B1) e o dono é avisado pela pausa.

**Contornos aceitos (R8):** `golpe . com`, `golpe(ponto)com` e IP não viram link automático.

## Cenários de violação remanescentes

Nenhum plausível nas quatro invariantes após a rev. 3.
