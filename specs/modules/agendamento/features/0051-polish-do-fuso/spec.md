# [0051] Pacote de polish do fuso (#101, #130, #131)

- Status: concluída (aprovada, testada no browser e mergeada em `staging` em 2026-11-13)
- Tipo: correção (#101) + melhoria (#130, #131)
- Eixo: module:agendamento
- Apps afetados: [ ] api  [x] painel  [x] agendar  [x] contracts  [ ] ui

## Problema / motivação

Três pontas soltas de fuso, levantadas na 0028 (todos os fusos) e antes dela:

- **#101 — o `agendar` pede a janela de horários em UTC.** `janela()` (`apps/agendar/src/hooks/useAgendamento.ts:14-20`)
  monta `de`/`ate` com `toISOString()`. Depois das 21h no Brasil o "hoje" em UTC já é amanhã: o `de` sai como amanhã e
  o servidor, que só recorta `de` para **cima** (`de < hoje ? hoje : de`, `CalcularSlotsService.ts:171`), devolve a
  agenda **sem os horários que ainda restam hoje**. Quem abre o link às 21h30 não consegue marcar para as 22h. Além
  disso a chave da query (`["slots", slug, prof, serviço, opções]`) não carrega as datas: uma aba aberta de um dia para o
  outro reusa a janela velha até um refetch.
- **#130 — `UTC` não aparece no seletor.** `Intl.supportedValuesOf("timeZone")` não lista `UTC` nem `Etc/*`, mas o
  contrato aceita. Lojista que quer UTC não tem como escolher.
- **#131 — rótulos em inglês.** As zonas de fora do Brasil saem com a cidade do id IANA ("New York (América)",
  "Lisbon (Europa)"), e as 18 de três segmentos perdem a região do meio ("Salta (América)", sem "Argentina"). De
  quebra: quem grava pela api pode mandar `america/sao_paulo` — o motor aceita, mas o painel rotula como fallback e não
  acha o item na lista.

## Resultado esperado (critérios de aceite)

1. **(#101)** O link público mostra os horários restantes de **hoje no fuso do estabelecimento**, a qualquer hora e
   qualquer que seja o fuso do aparelho do consumidor (inclusive 21h–23h59 em Brasília e consumidor em fuso adiantado
   ou atrasado em relação ao tenant).
2. **(#101)** Uma aba aberta que atravessa a meia-noite pede a janela nova na próxima busca: a `queryFn` recalcula a
   janela a cada busca, e o refetch em foco/montagem já é o default. As datas **não** entram na chave (crítica: pôr
   na chave faz a grade voltar a "Carregando" na virada do dia UTC, que cai às 21h de Brasília, horário de pico).
3. **(#101)** A janela pedida continua bem abaixo do teto de 62 dias do servidor; nenhuma mudança no servidor.
4. **(#130)** O seletor oferece **UTC** logo depois dos 14 do Brasil, com rótulo em PT-BR ("UTC — Tempo Universal
   Coordenado") e detalhe "GMT"; achável por "utc", "gmt" e "universal".
5. **(#131)** Cidades com nome próprio em português aparecem em português ("Nova York (América)", "Lisboa (Europa)",
   "Londres (Europa)", "Cidade do México (América)"); as demais ficam como no id, sem `_`. A busca continua achando pelo
   nome original em inglês e pelo id.
6. **(#131)** Ids de três segmentos mostram a região do meio: "Salta (Argentina, América)",
   "Knox (Indiana, América)", "Beulah (Dakota do Norte, América)".
7. **(#131)** O fuso salvo é gravado na **grafia canônica**: `america/sao_paulo` → `America/Sao_Paulo`,
   `etc/utc`/`Etc/UTC`/`GMT` → `UTC`. Um alias válido **bem grafado** (ex.: `Asia/Kolkata`) é gravado como veio — não
   é trocado por outro id que o lojista não escolheu. Um alias **mal grafado** que não casa com nenhuma grafia conhecida
   (ex.: `asia/kolkata`, `us/eastern`) é gravado pelo id que o runtime resolve (`Asia/Calcutta`, `America/New_York`):
   minúsculas não ficam no banco.
8. Nada muda para quem já usa um dos 14 fusos do Brasil: mesmos rótulos, mesma ordem, mesmo valor gravado.

## Escopo

- Dentro: `janela()` e a chave de `useSlots` no `agendar`; rótulos, UTC e busca em `apps/painel/src/lib/fusos.ts`;
  canonicalização do `timezone` no contrato (`AgendamentoConfigInput`).
- Fora: migração de linhas já gravadas com grafia não canônica (o motor as aceita; a próxima gravação canoniza — ver
  riscos); `Etc/GMT±N` no seletor (só UTC, que é o pedido do #130); tradução de todas as ~400 cidades (só as que têm
  exônimo em português); o motor de slots e qualquer rota.

## Invariantes (obrigatório — ver system/invariantes.md)

- **Isolamento por tenant:** nenhuma query nova. A gravação do fuso continua no `PUT` de config existente, com o
  tenant do usuário autenticado; a canonicalização é um `transform` puro no valor, sem acesso a dado.
- **Entitlement:** inalterado — a config já passa por `ensureEntitlement("agendamento")`; a rota pública de slots
  também (`comEntitlement`).
- **Superfície:** a única mudança que toca a pública é o **cliente** (`agendar`) pedir `de` um dia antes e `ate` um dia
  depois. O servidor já valida (`ConsultarSlotsQuery`), recorta `de` ao hoje do tenant e `ate` ao horizonte, e barra
  janela > 62 dias — nada de novo exposto: um anônimo já podia mandar essas datas. Rate-limit e validação intocados.

## Impacto por app

- api: nenhum código; passa a gravar o fuso canonicalizado porque usa o contrato.
- painel: `lib/fusos.ts` (tabela de exônimos, regiões do meio, UTC) + testes.
- agendar: `hooks/useAgendamento.ts` (`janela()` com folga de um dia e datas na chave) + teste.
- contracts: `canonicalizarFuso()` e o `transform` no campo `timezone` de `AgendamentoConfigCampos` + teste.

## Contratos de API envolvidos

- `AgendamentoConfigInput.timezone` (PUT config): mesma forma e mesmas recusas; o valor de saída passa a ser canônico.
- `ConsultarSlotsQuery` (GET público de slots): inalterado.

## Notificações (WhatsApp / e-mail)

Nenhuma.

## Riscos / questões em aberto

- **Linhas antigas não canônicas** continuam como estão até a próxima gravação. O painel as mostra pelo
  `comSelecionado` (entram no topo com o rótulo de fallback, como hoje). Aceito: em dev não há nenhuma (conferir no
  plano); produção não tem cliente ainda.
- **Exônimos curados à mão** podem envelhecer com a base IANA (cidade renomeada). Impacto só cosmético: a zona sem
  entrada na tabela cai no nome do id.
- A tradução depende da tabela, não de `Intl` (`DisplayNames` não traduz cidades de fuso): decisão consciente.
