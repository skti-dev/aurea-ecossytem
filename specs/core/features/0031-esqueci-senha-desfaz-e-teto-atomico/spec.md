# [0031] Esqueci-senha: desfazer quando o envio não sai e teto por conta atômico

- Status: mergeada em `staging` em 2026-10-07, falta o teste no browser (aprovada em 2026-10-07 — critique GO com ajustes A1–A7, guard GO com ajustes G1–G4, todos incorporados; falta o merge e o teste no browser)
- Tipo: correção
- Eixo: core
- Apps afetados: [x] api  [ ] painel  [ ] agendar  [ ] contracts  [ ] ui

> Itens **#201** e **#204** do roadmap (seção AY), resíduos da `core/0029`. Número: `specs/core/features` termina na
> `0030` e nenhuma branch fora de `staging` existe (`git branch --no-merged staging` vazio). Itens novos do roadmap, se
> houver, a partir do **#208**. Branch `fix/0031-esqueci-senha-desfaz-e-teto-atomico`, saindo de `staging`.
> **Sem migration, sem contrato, sem rota nova, sem painel.**

## Eixo: por que core

`POST /auth/senha/esquecida` (0007) é rota anônima do núcleo. Só o `SolicitarRedefinicaoSenhaService` muda.

## Problema / motivação

O trabalho do pedido roda depois do `202` (0029), em `processar`
(`apps/api/src/core/auth/services/SolicitarRedefinicaoSenhaService.ts:66-140`):

1. **#201 — sem desfazer.** O `upsert` (`:112-127`) troca o `tokenHash`, renova o `expiraEm`, soma `envios` e grava
   `ultimoEnvioEm` **antes** do envio. Se o envio não sai — o teto por destino devolve `"throttle"`, o Redis está fora
   (`RedisIndisponivel`) ou o SMTP recusa —, o `.catch` só loga (`:130-139`). O link que já está na caixa da pessoa
   morre e um dos `MAX_ENVIOS_REDEFINICAO` (3) é gasto, sem e-mail. Três cliques numa queda do Redis deixam a conta sem
   link até a linha vencer (1 h). O reenvio já desfaz (`ReenviarConfirmacaoService.ts:146-153`); aqui não.
2. **#204 — corrida no teto por conta.** O teto (`envios >= MAX`) e o intervalo (`SEGUNDOS_ENTRE_ENVIOS`) são
   conferidos em JS sobre a leitura (`:91-101`) e o `upsert` não repete a condição. Dois pedidos simultâneos para a
   mesma conta, de redes diferentes (os limitadores são por rede), leem o mesmo estado e gravam os dois: dois tokens
   em sequência, dois e-mails, `envios` passando do teto. Sem linha, os dois caem no `create` do `upsert` e um deles
   sobe `P2002` (log `falha`) — esse ramo já não envia em dobro, mas por acidente.

## Resultado esperado (critérios de aceite)

O desfazer distingue se o envio **gastou** o teto por destino (ajuste R4/G2 das críticas). O `EnviarEmailService`
conta o destino (`INCR`) antes de chamar o canal (`EnviarEmailService.ts:104-112`). Então:

- **destino não gasto** — `"throttle"` (a janela já estava cheia; o `INCR` além do teto não renova a janela) ou
  `RedisIndisponivel` (o `INCR` não aconteceu);
- **destino gasto** — qualquer outro erro: o canal foi chamado (SMTP recusando, ou entregou e lançou depois do DATA).

- **E1.** Destino não gasto, com linha anterior ⇒ a linha volta ao `tokenHash`, ao `expiraEm` e ao `envios` de antes.
  O token do e-mail anterior volta a redefinir a senha.
- **E2.** Destino gasto, com linha anterior ⇒ a linha volta ao `tokenHash` e ao `expiraEm` de antes, mas o `envios`
  fica somado: o teto por conta (3) continua limitando o gasto do orçamento por destino (5), como o schema promete
  (`schema.prisma:649-651`). Log `falha no envio` sem o endereço.
- **E3.** Sem linha anterior (primeiro pedido): destino não gasto ⇒ a linha criada por este pedido é apagada (precedente:
  `IniciarCadastroService.ts:175-189`); destino gasto ⇒ a linha fica (com `envios: 1` e o intervalo), porque não há
  link anterior a devolver e o novo pode ter chegado. Um pedido seguinte, com o envio de volta, envia.
- **E3b.** Erro desconhecido conta como destino gasto (lado seguro: nunca devolve `envios` sem saber).
- **E4.** O desfazer só pega a linha pelo token **deste** pedido (`tokenHash` novo). Se outro pedido ou o uso do link
  já mexeu nela, nada muda.
- **E5.** Desfazer que falha (banco) é logado uma vez, sem o endereço, sem segunda tentativa.
- **E6.** Com linha: a rotação é **um** `updateMany` condicional — `userId`, `tokenHash` lido, `envios < MAX` e
  `ultimoEnvioEm <= agora − SEGUNDOS_ENTRE_ENVIOS`. `count: 0` ⇒ nenhum envio e nada a desfazer.
- **E7.** Sem linha: `create`. `P2002` (outro pedido criou antes) ⇒ sai em silêncio, sem envio e sem log de falha.
  Outro erro do banco segue para o log `falha` do mecanismo, como hoje.
- **E8.** Dois pedidos simultâneos para a mesma conta ⇒ no máximo um e-mail e `envios` nunca acima do teto (provado no
  serviço com o banco simulando a reavaliação do `WHERE`: o segundo `updateMany` dá `count: 0`).
- **E9.** Tudo o que a 0029 garantiu continua: `execute` só normaliza e dispara; nada consultado antes do `202`; envio e
  desfazer fora da vaga do freio (`acompanhar`); resposta idêntica em todo desfecho; `core/posResposta.gate.spec.ts`
  verde **sem edição**. Um envio que nunca termina não segura vaga (`estado().emAndamento` volta a 0), com a rotação já
  feita (G1).
- **E10.** Pedido barrado pelo teto ou pelo intervalo não toca o contador por destino da vítima (achado A1 da 0006):
  o teto vem antes do envio.

## Escopo

- **Dentro:** `SolicitarRedefinicaoSenhaService.processar` (rotação condicional + criação separada + desfazer); testes
  em `senha.http.spec.ts`; gate estrutural novo que proíbe o `upsert` de volta; roadmap e `invariantes.md`.
- **Fora:**
  - O processo morrer entre a rotação e o desfazer (#202).
  - Restaurar o `ultimoEnvioEm` no desfazer. Fica como o reenvio: no ramo com linha, o intervalo de 60 s continua
    contando e freia cliques em laço durante uma queda do Redis. No ramo de criação com destino não gasto a linha é
    apagada e o intervalo some junto (R2).
  - Levar a mesma distinção gasto/não gasto ao reenvio (`ReenviarConfirmacaoService`), que tem o R4 hoje: item novo do
    roadmap (#208).
  - Teto por destino, freio, admissão (#203), bcrypt (#206).

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** o `tenantId` da linha criada continua vindo do `User` (servidor). Rotação e desfazer
  filtram por `userId` (único) da conta resolvida no servidor. Nada vem do corpo além do e-mail.
- **Entitlement:** não se aplica (núcleo).
- **Superfície pública endurecida:** sem mudança na borda (rate-limit por rede, zod, honeypot). Todo o trabalho novo
  roda dentro da tarefa de depois da resposta ou no `acompanhar`; o `202` não depende de nada dele. O teto por conta
  deixa de ser contornável por concorrência.

## Impacto por app

- **api:** um serviço e testes. **contracts, painel, agendar:** nada.

## Contratos de API envolvidos

Nenhum muda. `POST /auth/senha/esquecida` segue `202 {}` em todo desfecho.

## Notificações (WhatsApp / e-mail)

Nenhuma nova. O e-mail de redefinição é o mesmo.

## Riscos / questões em aberto

- **R1. Restaurar um token já vencido.** Se o `expiraEm` anterior passar entre a leitura e o desfazer, a linha volta
  vencida. Inofensivo: o `RedefinirSenhaService` recusa vencido e a limpeza do próximo pedido a apaga.
- **R2. Ramo de criação sem intervalo depois do desfazer.** Só com destino não gasto a linha é apagada e o pedido
  seguinte passa na hora. Nesse caso o canal não foi chamado: nenhum e-mail sai, e o `INCR` além do teto não renova a
  janela fixa (`RedisHoldStore.ts:112`). O custo é uma escrita e um `INCR` por pedido, já limitados por rede.
- **R4. Gasto do teto por destino sem envio.** Fechado pela distinção do E2/E3: o `envios` só volta quando o destino
  não foi gasto, então o teto por conta (3) segue abaixo do teto por destino (5). Prova: SMTP que entrega e lança,
  repetido, chama o canal no máximo `MAX_ENVIOS_REDEFINICAO` vezes pela conta.
- **R5. Entregou e lançou, com linha anterior.** O SMTP pode lançar depois de aceitar a mensagem. O desfazer devolve o
  token anterior e o link novo, já na caixa, fica morto. O anterior vale. Mesmo resíduo do reenvio.
- **R6. Desfazeres fora de ordem.** Envio A pendurado por mais de 60 s, B rotaciona; se o desfazer de A roda antes do
  de B, ele dá `count: 0`, B desfaz para o token de A, e a linha fica num token cujo e-mail não saiu. O link original se
  perde. Exige um envio pendurado por mais de 60 s; mesmo resíduo do reenvio.
- **R7. O desfazer quebra "pedir de novo mata o anterior"** (`schema.prisma:634-635`) quando o envio não sai: o anterior
  volta a valer. Decisão deliberada, a mesma do reenvio — nunca há dois válidos, só troca qual vale.
- **R8. `RedisIndisponivel` por prazo estourado.** O `ehRedisIndisponivel` inclui o comando sem resposta
  (`conexaoRedis.ts:96-104`, core/0025): o `INCR` pode ter sido aplicado e a resposta perdida. Aí o desfazer devolve o
  `envios` com o destino gasto em 1. O canal não foi chamado (nenhum e-mail sai), e um Redis que pendura a cada pedido
  gasta o orçamento por destino de qualquer jeito, com ou sem este desfazer. Aceito.
