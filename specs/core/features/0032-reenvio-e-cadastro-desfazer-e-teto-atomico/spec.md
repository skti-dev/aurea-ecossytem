# [0032] Reenvio e cadastro: desfazer que distingue destino gasto e limites dentro da escrita

- Status: concluída (mergeada em `staging` em 2026-10-10; testada no browser em 2026-10-09) (aprovada em 2026-10-07 — critique GO com ajustes A1–A6, guard NO-GO ⇒ GO com G1–G4, todos incorporados)
- Tipo: correção
- Eixo: core
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui

> Itens **#208** (seção AZ) e **#194** (seção AW) do roadmap, no padrão da `core/0031`. Número: `specs/core/features`
> termina na `0031`, e nenhuma branch aberta tem `specs/core/features/0032*` (a `feat/0032-avisos-email-estabelecimento`
> é do eixo `agendamento`). Nenhuma branch fora de `staging` tem item de roadmap ≥ #208: itens novos a partir do
> **#209**. Branch `fix/0032-reenvio-e-cadastro-desfazer-e-teto-atomico`, saindo de `staging`.
> **Sem migration, sem contrato, sem rota nova, sem painel.**

## Eixo: por que core

`POST /onboarding` (0006/0027) e `POST /onboarding/reenviar` (0006/0026/0029) são rotas anônimas do núcleo. Mudam só
`IniciarCadastroService` e `ReenviarConfirmacaoService`.

## Problema / motivação

O `EnviarEmailService` conta o destino (`INCR`) **antes** de chamar o canal (`EnviarEmailService.ts:104-112`). A 0031
usou isso no esqueci-senha: `"throttle"` e `RedisIndisponivel` não gastam o orçamento por destino; qualquer outro erro
veio do canal e gastou. O reenvio e o cadastro ainda tratam toda falha igual.

1. **#208 — o desfazer do reenvio devolve `envios` com o destino gasto.** `ReenviarConfirmacaoService.desfazer`
   (`:151-156`) decrementa `envios` em toda falha (`:139`, `:143`). Numa queda só do SMTP, ou num SMTP que entrega e
   lança, cada reenvio a cada 60 s gasta 1 do orçamento por destino (5/h) e o teto do pendente
   (`MAX_ENVIOS_CONFIRMACAO`) não sobe — deixa de limitar esse gasto.
2. **O desfazer do cadastro tem o mesmo problema (conferido).** No `IniciarCadastroService.processar`:
   - linha sobrescrita (`:201-212`): `envios: { decrement: 1 }` em toda falha, como o reenvio;
   - linha criada (`:188-189`): `deleteMany` em toda falha. Com o SMTP recusando, a linha some e o intervalo some com
     ela: o POST seguinte cria de novo e chama o canal de novo, sem esperar 60 s. Este ramo **fica como está** (E8):
     manter a linha travaria o pendente sem link nenhum (C1 do guard, A1 da crítica). O teto por destino (5/h) segura.
   Na sobrescrita, o pendente deixa de ser a camada que a 0006 descreve (`schema.prisma:610-613`).
3. **#194 — limites conferidos numa leitura e gravados em outro passo.** O intervalo de 60 s e o teto de envios do
   pendente são conferidos em JS sobre a leitura (`IniciarCadastroService.ts:157-162`; reenvio `:90-97`). A escrita
   condiciona só `{ id, tokenHash }` lido (`:196-199`; reenvio `:109-117`) — isso já vem da 0027/0026 e fecha a
   corrida de duas leituras do mesmo estado (o segundo `UPDATE` dá `count: 0`). Sobra o **ABA pelo desfazer**: o
   pedido A grava o token novo, o envio de A falha e o desfazer devolve o `tokenHash` antigo; o pedido B, que leu
   antes da escrita de A, acha o token antigo de volta e passa. B fura o intervalo (o `ultimoEnvioEm` de A ficou, mas
   o `where` não o olha) e, com o destino de A gasto, o teto (B somou sobre o `envios` velho que leu). No cadastro, o
   bcrypt (dezenas de ms) entre a leitura e a escrita alarga a janela. O teto por destino segura.

## Resultado esperado (critérios de aceite)

Destino **não gasto**: `"throttle"` ou `RedisIndisponivel`. Destino **gasto**: qualquer outro erro, inclusive
desconhecido (lado seguro: nunca devolver `envios` sem saber).

### Reenvio (#208)

- **E1.** Não gasto ⇒ o pendente volta ao `tokenHash`, ao `expiraEm` e ao `envios` de antes (como hoje).
- **E2.** Gasto ⇒ volta ao `tokenHash` e ao `expiraEm` de antes; o `envios` fica somado. Log `falha no envio` sem o
  endereço.
- **E3.** O desfazer só pega a linha pelo `id` e pelo token **novo**; um desfazer que falha é logado uma vez, sem o
  endereço, sem segunda tentativa (como hoje).
- **E4.** SMTP que entrega e lança, em reenvios espaçados de 60 s ⇒ o canal é chamado no máximo
  `MAX_ENVIOS_CONFIRMACAO − envios iniciais` vezes por pendente.

### Cadastro (mesma separação)

- **E5.** Linha sobrescrita, não gasto ⇒ volta nome, estabelecimento, senha, token, prazo **e** `envios` (como hoje).
- **E6.** Linha sobrescrita, gasto ⇒ volta nome, estabelecimento, senha, token e prazo; o `envios` fica somado. A senha
  volta junto do token: o link que está na caixa da pessoa continua casando com a senha dela (0027).
- **E7.** Linha criada, envio que não saiu (gasto **ou** não gasto) ⇒ apagada pelo `id` e pelo token novo (como hoje).
- **E8.** Diferente da 0031 de propósito (C1 do guard): lá o token vale 1 h; aqui 24 h com teto 5. Mantida com o
  destino gasto, a linha cujo link nunca chegou somaria `envios` a cada POST numa queda do SMTP e travaria o pendente
  por 24 h sem link para descartar — de quem se cadastra de verdade ou de uma vítima. Apagada, vale a propriedade:
  **todo token que fica na linha (ou que um desfazer devolve) saiu como `"enviada"` para aquela caixa**, então quem
  está no teto sempre tem um link para confirmar ou descartar. Resíduo: R2.
- **E8b.** A criação grava `ultimoEnvioEm: agora` explícito (G4 do guard): o intervalo usa o mesmo relógio que o
  `where` compara, não o `now()` do banco.

### Limites dentro da escrita (#194)

- **E9.** Cadastro, com linha: a sobrescrita é **um** `updateMany` condicional — `id`, `tokenHash` lido,
  `envios < MAX_ENVIOS_CONFIRMACAO` e `ultimoEnvioEm <= agora − SEGUNDOS_ENTRE_ENVIOS`. `count: 0` ⇒ sem envio, nada a
  desfazer.
- **E10.** Reenvio: a rotação é **um** `updateMany` condicional — `id`, `tokenHash` lido, `expiraEm > agora`,
  `envios < MAX_ENVIOS_CONFIRMACAO` e `ultimoEnvioEm <= agora − SEGUNDOS_ENTRE_ENVIOS`. `count: 0` ⇒ sem envio.
- **E11.** Cadastro, sem linha: `create`. `P2002` no `email` (outro POST criou antes) ⇒ sai em silêncio, sem envio e
  sem log `falha`; detecção pelo código e pelo alvo, sem `instanceof` (como a 0031). Outro erro sobe ao log `falha`.
- **E12.** ABA: A rotaciona, o desfazer de A devolve o token antigo, B (que leu antes) tenta escrever dentro de 60 s
  ⇒ `count: 0` (no serviço, com o banco simulado reavaliando o `where`), um envio só.
- **E13.** As leituras selecionam o `tokenHash` (sem ele, `tokenHash: undefined` some do `where` do Prisma).

### O que não muda

- **E14.** Reenvio: `execute` só normaliza e dispara; nada consultado antes do `202`; leitura, limites e rotação na
  tarefa contada; envio e desfazer só no `acompanhar`, fora da vaga (0029). `core/posResposta.gate.spec.ts` verde
  **sem edição**.
- **E15.** Cadastro: a única leitura antes da resposta segue a do `User` (409); o resto no `setImmediate` do freio, que
  continua aguardando o envio (#205 fora). `core/onboarding/cadastroPendente.gate.spec.ts` verde **sem edição** (mesma
  lista de quem menciona o pendente; reenvio e descarte sem `senhaHash`; e-mail só com o link).
- **E16.** Resposta idêntica (status, corpo, cabeçalhos) em todo desfecho novo: gasto, não gasto, `count: 0`, ABA.
- **E17.** Pedido barrado pelo teto ou pelo intervalo não toca o contador por destino (A1 da 0006): os limites vêm
  antes do envio.

## Escopo

- **Dentro:** `ReenviarConfirmacaoService.processar`/`desfazer`; `IniciarCadastroService.processar` (condições na
  escrita, `P2002` pelo alvo, desfazer em método com a distinção); testes em `onboarding.http.spec.ts`; gate
  estrutural novo irmão do `redefinicaoTeto`; roadmap e `invariantes.md`.
- **Fora:**
  - O freio do cadastro (#205) e a forma "aguarda o envio" do cadastro.
  - O processo morrer entre a escrita e o desfazer (#192, #202).
  - SMTP que entrega e lança desfaz o token que saiu (#193): segue (só o `envios` muda).
  - Restaurar o `ultimoEnvioEm` no desfazer: não volta, como na 0031.
  - Manter a linha criada quando o destino foi gasto (o E3 da 0031): descartado aqui (E8).
  - Extrair a detecção de `P2002` para `shared/` (três cópias pequenas: 0031, Stripe e esta).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** `CadastroPendente` não tem `tenantId` — é anterior ao tenant (0027); o tenant nasce só na
  confirmação. Escritas e desfazeres filtram pelo `id` da linha lida no servidor pelo e-mail normalizado. Nada vem do
  corpo além do e-mail (e, no cadastro, nome/estabelecimento/senha, como hoje).
- **Entitlement:** não se aplica (núcleo, sem recurso de módulo).
- **Superfície pública endurecida:** borda intocada (rate-limit por rede, zod, honeypot). Todo trabalho novo roda
  depois da resposta. O teto do pendente volta a limitar o gasto do orçamento por destino, e os limites deixam de ser
  contornáveis pelo ABA.

## Impacto por app

- **api:** dois serviços, testes e um gate. **contracts, painel, agendar:** nada.

## Contratos de API envolvidos

Nenhum muda. `POST /onboarding` segue `202 { email }` (ou `409`); `POST /onboarding/reenviar` segue `202 {}`.

## Notificações (WhatsApp / e-mail)

Nenhuma nova.

## Riscos / questões em aberto

- **R1. `RedisIndisponivel` por prazo estourado** (R8 da 0031): o `INCR` pode ter sido aplicado e a resposta perdida;
  o desfazer devolve `envios` com o destino gasto em 1. Nenhum e-mail sai. Aceito, como na 0031.
- **R2. Criação sem intervalo numa queda do SMTP (E8).** A linha criada some a cada falha, então POSTs sem pendente
  vivo chamam o canal sem esperar 60 s e o teto do pendente não conta. Quem segura é o teto por destino (5/h), a
  defesa real (`schema.prisma:610-613`), e os limitadores por rede. É o comportamento de hoje.
- **R3. Teto do pendente alcançado mais cedo numa queda do SMTP.** Só na sobrescrita e no reenvio: com o `envios`
  somado, após `MAX_ENVIOS_CONFIRMACAO` tentativas gastas o pendente para de enviar até vencer (24 h). É o efeito
  pedido. Pelo E8, a linha só existe com um token que saiu para aquela caixa, e o desfazer devolve esse token: a pessoa
  tem o link para confirmar ou descartar e refazer (G2 do guard).
- **R5. `ReplyError` do Redis conta como gasto** (A6 da crítica, G3 do guard). `OOM`, `BUSY`, `NOSCRIPT`, `ERR` no
  `INCR` não viram `RedisIndisponivel` (`conexaoRedis.ts:96-104`, `RedisHoldStore.ts:92-97`): o `envios` fica somado
  sem `INCR` e sem canal. Lado seguro para o e-mail-bombing; o custo é o R3 numa falha do Redis, e pelo E8 o link
  anterior segue valendo. Um erro ao montar o e-mail também conta como gasto. Coberto por teste.
- **R4. Mock não prova o banco.** A corrida e o ABA reais são do Postgres (`READ COMMITTED` reavalia o `WHERE`); os
  testes provam que as condições estão no `where` e que `count: 0` não envia.
