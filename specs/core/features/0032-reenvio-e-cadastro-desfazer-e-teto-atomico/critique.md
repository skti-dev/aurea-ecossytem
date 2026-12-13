# Crítica — [0032] Reenvio e cadastro: desfazer que distingue destino gasto e limites dentro da escrita

- Veredito: **GO com ajustes** (confiança média-alta). Ajustes A1–A6 incorporados nos artefatos.
- Leitor adversarial independente: api (único app afetado).

## Achados

- **A1 (ajuste, o mais caro) — o E8 copiado da 0031 trava o pendente 24 h sem link.** Na 0031 o token vale 1 h; aqui
  `HORAS_VALIDADE_CONFIRMACAO = 24` e `MAX_ENVIOS_CONFIRMACAO = 5` (`packages/contracts/src/core/cadastro.ts:31,42`).
  Com o SMTP fora, a linha criada mantida com o destino gasto soma `envios` a cada POST e chega ao teto sem que
  nenhum link tenha saído: não há como descartar. O R3 ("a saída é a mesma de hoje") era falso nessa linhagem. Mesmo
  achado que o C1 do guard. **Incorporado:** a criação que falha sempre apaga (E7/E8, D7); R2/R3 reescritos.
- **A2 (ajuste) — o fake com estado da tomada quebra.** `casa` (`cadastroPendente.tomada.http.spec.ts:51-54`) só
  entende `lt`/`gt` com `Date`: `envios: { lt: 5 }` lança, e `lte` é ignorado em silêncio. **Incorporado** no T3.
- **A3 (ajuste) — `tomada.http.spec.ts:349-363` espera `envios` 1** numa sobrescrita com SMTP recusando; com o E6 é 2.
  **Incorporado** no T3.
- **A4 (ajuste) — `onboarding.http.spec.ts:1123`/`:1138`** confere o `where` da rotação com `toEqual` e quebra; o
  `desfezPara` (`:947-951`) precisa ser parametrizável. **Incorporado** no T3.
- **A5 (ajuste) — buracos no gate D9:** (a) o `deleteMany` do cadastro; (b) senha e token juntos no desfazer da
  sobrescrita (0027); (c) `ultimoEnvioEm: { lte: agora }` passaria — exigir `SEGUNDOS_ENTRE_ENVIOS`; (d) um matcher
  por forma da classificação (`.then(ok, erro)` × `try/catch`) e anti-vacuidade. **Incorporado** no D9 e no T5.
- **A6 (nota) — `ReplyError` do `INCR` sobe cru** (`RedisHoldStore.ts:92-97`, `conexaoRedis.ts:96-104`) e conta como
  gasto sem `INCR` e sem canal. Lado seguro. **Incorporado** como R5, com teste.
- **A7 (nota) — a análise do #194 se sustenta.** Toda escrita troca o `tokenHash`; confirmação e descarte apagam a
  linha; o ABA cruzado (cadastro × reenvio) é pego pelo `ultimoEnvioEm`, que o desfazer não restaura.
  `expiraEm: { gt: agora }` no reenvio é inócuo; sem `expiraEm` no cadastro está certo.
- **A8 (nota) — `P2002` pelo alvo está ok** (Prisma `^5.20`, Postgres ⇒ `["email"]`); o comentário de
  `tomada.http.spec.ts:41` sobre `instanceof` fica velho. **Incorporado** no T3.
- **A9 (nota) — E6 está certo:** a senha volta com o token (0027).
- **A10 (nota) — rollback:** só código, sem migration; reverter o commit basta.

## Dimensões

- **Produto:** resolve #208 (reenvio) e o mesmo problema na sobrescrita do cadastro; #194 fechado no resíduo real (ABA).
- **Direção cross-app:** só api; nada de contrato.
- **Invariantes:** ver `invariantes-guard.md`.
- **Padrões:** um serviço por ação, PT-BR, gate estrutural no molde do `redefinicaoTeto`.
- **Escopo / tasks↔plano:** completo depois de A2–A5.

## Premissas

Todas ✅ depois dos ajustes; as duas ❌ (testes que quebram e R3) foram corrigidas no plano.
