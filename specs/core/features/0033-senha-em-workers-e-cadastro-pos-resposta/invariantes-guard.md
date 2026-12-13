# invariantes-guard — [0033] (plano, antes de implementar)

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** |
| 2. Entitlement | **GO** (não se aplica, núcleo) |
| 3. Superfície pública endurecida | **NO-GO** na primeira versão (V1, V2) ⇒ **GO** com G1–G4 incorporados |

## Cenários que derrubaram (inv. 3 — negação pior que hoje, não oráculo)

- **V1. Fila do cadastro sem limite efetivo.** O plano admitia 50/s (`tarefasPosResposta.ts:73`) contra ~14 hashes/s
  por worker (1 worker em máquina de 1–2 vCPU, R4). Sob ataque a 50/s, a fila do `tarefasCadastro` cresce ~36/s pelo
  tempo do ataque (~130 mil closures/h, cada uma com uma senha em claro) até o OOM, que derruba todas as rotas; e os
  e-mails legítimos atrasam por horas depois. Custo: ~9 mil redes /56 (cadastro 5×4/h por /56,
  `onboardingRateLimiter.ts:43-44`; um /40 IPv6 tem 65 mil). Hoje o freio de 32 limita a memória. "Limitada pelas
  admissões" (R1 original) é uma taxa, não um limite: a 0029 aceitou fila sem teto porque lá a vazão supera a admissão.
- **V2. Logins sufocam o fundo.** Prioridade estrita (`interativa.shift() ?? fundo.shift()`): ~14 logins/s (~315
  redes /56 pelo 10×4/15 min, `authRateLimiter.ts:24-34`) zeram a vazão do fundo; somado ao V1, OOM com admissão baixa.

## Ajustes

- **G1.** Admissão própria do cadastro abaixo da vazão garantida ao fundo: `ADMISSOES_CADASTRO_POR_SEGUNDO = 2 ×
  TAMANHO_POOL_SENHA`. Descarta só pelas chegadas, contra uma constante sem segredo. Gate D8 e teste D15 ajustados.
- **G2.** Vez garantida ao fundo: com o fundo não vazio, 1 de cada 4 escolhas (`INTERATIVAS_POR_FUNDO = 3`). Olha só
  tamanho de fila, que não carrega segredo (fundo = hash em todo ramo; login = custo igual em todo ramo). Gate D11 +
  teste de não-sufocamento. R1/R2 e #211 reescritos.
- **G3.** Validação de tipo síncrona, antes da fila, explícita na lista de rejeições permitidas do gate.
- **G4.** Recriar worker só com pedido na fila, com espera em dobro em quedas seguidas (sem laço de recriação quando o
  worker morre ao nascer). Teste.

## Cenários tentados que se sustentam

- **Cadastro revela pendente pela duração da tarefa:** o hash primeiro, em todo ramo (E11), e envio/desfazer fora da
  vaga (E12) deixam só uma escrita a mais (ms), limitada a 5 sobrescritas por pendente, uma a cada 60 s, pelo `where`
  da 0032 — o resíduo de rotação que a 0029 aceitou no reenvio (`0029/spec.md:170-173`).
- **Canal entre rotas pelo pool:** fundo só com o hash do cadastro (todo ramo); interativa com o login (fictício +
  uma conferência em todo ramo, `AutenticarAssinanteService.ts:50,56`), a confirmação (só depois de token válido, teto
  5, `ConfirmarCadastroService.ts:96-136`), redefinição e troca (token/sessão). Nenhuma ocupação depende de segredo de
  terceiros. O plano ainda fecha um canal de hoje: o hash do cadastro só sem pendente travava a thread do login.
- **Leitura antes da resposta:** o 409 segue a única (D4, preso comando a comando); `entrada` é objeto novo por pedido
  (`onboarding/routes.ts:59`).
- **Queda/falha:** `hashFicticio` falhando ⇒ 500 em todo ramo (o `await` vem antes da leitura); queda de worker não
  depende do ramo; a mensagem de erro não leva a senha.

## Isolamento por tenant

O pool não toca banco (string ⇒ hash/booleano); as queries dos seis serviços não mudam; `CadastroPendente` segue sem
tenant (0027).

## Re-verificação (G1–G4 incorporados)

Inv. 3 ⇒ **GO**. A regra 1-de-4 olha só tamanhos de fila sem segredo (fundo = um hash por cadastro admitido, em todo
ramo; interativa = custo igual em todo ramo do login, ou token/sessão). A fila do `tarefasCadastro` só cresce com o
hash acima de ~125 ms por worker (1 vCPU degradada): ~0,3/s, ~1 MB/h — ordens abaixo do V1, sem OOM realista. A
recriação com espera e o `ref`/`unref` afetam todo pedido igual. **G5 (não bloqueia):** registrar isso no #211
(incorporado no R1).
