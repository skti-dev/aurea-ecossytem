# invariantes-guard — [0032] (plano, antes de implementar)

| Invariante | Veredito |
|---|---|
| 1. Isolamento por tenant | **GO** |
| 2. Entitlement | **GO** (não se aplica, núcleo) |
| 3. Superfície pública endurecida | **NO-GO** na primeira versão (C1) ⇒ **GO** com G1–G4 incorporados |

## Cenário que derrubou (inv. 3 — negação de registro pior que hoje)

**C1. Pendente travado 24 h sem link.** SMTP fora (o atacante descobre postando o próprio endereço). POST 1 com o
e-mail da vítima: o `create` grava, o envio falha como gasto e, pelo E8 original, a linha fica (`envios: 1`, token que
nunca saiu). POSTs 2–5, a cada 60 s: sobrescrita passa, envio gasto, desfazer devolve o token nunca entregue e mantém
`envios` somado ⇒ `envios = 5`, dentro dos 5/h do destino. Quando o SMTP volta, o `POST /onboarding` e o reenvio da
vítima saem pelo teto, e o descarte pede um token que ninguém recebeu: 24 h sem cadastro. Variante: `ReplyError`
(`OOM`/`NOSCRIPT`) conta como gasto sem SMTP fora. Hoje não acontece: a linha criada é apagada
(`IniciarCadastroService.ts:188-189`). Não é tomada de conta: a confirmação exige token e senha
(`ConfirmarCadastroService.ts:160-161`).

## Cenários tentados que se sustentam

- **Oráculo:** `execute` dos dois serviços intocado; desfechos novos depois da resposta; a vaga do reenvio segue só de
  banco; a ocupação do freio do cadastro pelo envio já existe (#205) e não piora.
- **E-mail-bombing:** por pendente, `MAX − envios`; por destino, 5/h intocado; `throttle` não chama o canal
  (`EnviarEmailService.ts:105-110`); `P2002` e `count: 0` não enviam.
- **E6:** token e senha devolvidos casam, como hoje; confirmação concorrente com o token antigo falha no `deleteMany`
  condicional e funciona depois do desfazer.
- **Ressuscitar token consumido/descartado:** o desfazer filtra `{ id, tokenHashNovo }`; confirmar/descartar apagam a
  linha ⇒ `count: 0`; `expiraEm` devolvido vencido é barrado (`ConfirmarCadastroService.ts:97`).
- **Isolamento:** o pendente não tem `tenantId` (`schema.prisma:596-620`); achado no servidor pelo e-mail normalizado;
  o tenant nasce na confirmação, fora do diff.
- **ABA e `where` novo:** o desfazer não devolve o `ultimoEnvioEm`, então o B que leu antes cai no intervalo; no
  cadastro o `agora` é tirado antes do bcrypt (mais estrito); sem `expiraEm` no `where` do cadastro é mais estrito.
- **Classificação:** prazo estourado com `INCR` aplicado ⇒ não gasto (R1, aceito, sem e-mail); `ReplyError` e erro de
  montagem ⇒ gasto (lado seguro); o canal nunca lança `RedisIndisponivel`.

## Ajustes (todos incorporados)

- **G1 (obrigatório):** criação que falha **sempre** apaga a linha; a distinção vale só na sobrescrita e no reenvio.
  Garantia: todo token que fica na linha saiu como `"enviada"` para aquela caixa. Spec E7/E8, plano D7, T4, gate D9.
- **G2:** R3 reescrito (com o G1, o link anterior foi entregue).
- **G3:** `ReplyError` como gasto documentado (R5) e coberto por teste.
- **G4:** `ultimoEnvioEm: agora` explícito no `create` (E8b, D6b).
