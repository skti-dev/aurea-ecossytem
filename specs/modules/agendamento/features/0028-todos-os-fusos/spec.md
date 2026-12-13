# [0028] Todos os fusos no seletor da configuração

- Status: concluída
- Tipo: melhoria
- Eixo: module:agendamento
- Apps afetados: [x] api (só testes)  [x] painel  [ ] agendar  [x] contracts  [ ] ui

> Item **#20** do roadmap (seção A/19–20). A `core/0012` deixou para cá o compromisso de medir se
> 418 itens renderizam bem no celular e decidir entre cortar por região ou virtualizar.

## Problema / motivação

O seletor de fuso da Configuração (`ConfigPage.tsx:211`) oferece **14 fusos, todos do Brasil,
curados à mão** (`apps/painel/src/lib/fusos.ts`). Um estabelecimento em Lisboa, Buenos Aires ou
Miami não acha o próprio fuso e fica com horários errados no link público.

Há uma segunda lacuna, que a lista curada escondia: o contrato aceita **qualquer texto** como
fuso (`AgendamentoConfigInput.timezone` é `z.string().min(1)`, sem teto). Quem valida é o motor
de slots, **na hora de servir o link**: fuso que o servidor não reconhece → `422 FUSO_INVALIDO`
(`CalcularSlotsService.ts:127`) e o link público para de funcionar. Com a lista vindo do
navegador, um navegador com base de fusos mais nova que a do Node do servidor passa a oferecer uma
zona que o servidor desconhece. A recusa precisa acontecer **ao salvar**, não depois.

## Medição (o compromisso da core/0012)

Página avulsa (fora da app) com React 18 e a mesma marcação da lista do `Combobox`
(`li > button > span + span`), no Chrome 152 com viewport de celular (Pixel 8, 375 px), **CPU do
desktop sem redução**. Mediana de 10 rodadas (pior caso entre parênteses), script + estilo +
layout (a aba estava oculta, então a pintura não entra):

| Ação | Tempo |
|---|---|
| abrir a lista com as 418 zonas | 40 ms (64) |
| digitar "a" (quase todas continuam) | 6,5 ms (22) |
| digitar "sao" (poucas sobram) | 8,9 ms (60) |
| apagar a busca (volta às 418) | 35 ms (87) |
| **montar os rótulos com offset GMT** (1 `Intl.DateTimeFormat` por zona) | **83 ms** |
| montar com offset **e** nome genérico em PT-BR (2 por zona) | 160 ms |
| `Intl.supportedValuesOf("timeZone")` | 0,1 ms |

No jsdom do `@aurea/ui` (vitest, o `Combobox` real): abrir ≈ 65 ms, tecla ≈ 45 ms. Convertendo para um celular intermediário com o
fator 4× do perfil "mid-tier mobile" do Chrome (estimativa, não medição em aparelho): abrir
≈ 160 ms, apagar a busca ≈ 140 ms, digitar < 40 ms, e **montar os rótulos ≈ 330 ms num bloco só**.

**Decisão:** renderizar as 418, **sem virtualizar e sem cortar por região**. ~1.250 nós aparecem
só com a lista aberta, e abrir fica abaixo de 200 ms mesmo no celular estimado. Virtualizar
custaria dependência nova ou código próprio, além de complicar o `aria-activedescendant` e a
rolagem por teclado do `Combobox`, que a 0012 acabou de endurecer. Cortar por região pioraria a
tela para quem mais precisa dela (quem está fora do Brasil).

O gargalo real é **rotular**, não renderizar: calcular o offset de cada zona custa ≈ 330 ms no
celular, numa tarefa longa só. Por isso os rótulos são montados **em fatias, em tempo ocioso,
uma vez por sessão**, e o nome genérico em PT-BR fica de fora (dobraria o custo).

## Resultado esperado (critérios de aceite)

- **C1.** O seletor oferece todas as zonas de `Intl.supportedValuesOf("timeZone")` do navegador.
  Os 14 fusos do Brasil vêm **primeiro**, com os rótulos PT-BR de hoje. As demais vêm depois,
  ordenadas pelo offset atual e depois pelo rótulo.
- **C2.** Rótulo das demais: `Cidade (Região)`, com a cidade tirada do identificador IANA (último
  segmento, `_` → espaço) e a região em PT-BR — os **10** prefixos do runtime: África, América,
  Antártida, Ártico, Ásia, Atlântico, Austrália, Europa, Índico, Pacífico.
  À direita, o offset atual (`GMT-3`, `GMT+5:30`, `GMT`).
- **C3.** A busca casa com cidade, região (PT-BR e o nome original em inglês), offset e o
  identificador IANA, sem acento (o filtro do `Combobox` já normaliza).
- **C4.** Montar os rótulos nunca cria uma tarefa longa: fatias de 40 zonas em tempo ocioso
  (`requestIdleCallback` com prazo de 500 ms, `setTimeout` onde não existir — Safari), resultado
  guardado por sessão; uma falha na montagem cai na lista inicial, nunca deixa a sessão sem lista.
  Enquanto não termina, a lista mostra os 14 do Brasil (e o fuso salvo, se for outro), e a busca
  sem resultado diz "Carregando mais fusos…" em vez de "Nenhum fuso encontrado.".
- **C5.** O fuso salvo aparece sempre, com rótulo, mesmo que o navegador não o liste (o Chrome
  lista os ids antigos — `Asia/Calcutta`, `America/Buenos_Aires` — e não os novos `Asia/Kolkata`,
  `America/Argentina/Buenos_Aires`; e navegador sem `supportedValuesOf`, Safari < 15.4). Neste
  último caso a lista fica nos 14 do Brasil mais o salvo. O salvo nunca entra duplicado (a chave é
  o `key` da lista).
- **C6.** O diff de confirmação ("Fuso horário: de → para") usa o mesmo rótulo para qualquer zona.
- **C7.** O contrato recusa, ao salvar, fuso que o **runtime que valida** não reconhece
  (`new Intl.DateTimeFormat(…, { timeZone })` lança) e fuso com mais de 64 caracteres. No servidor,
  isso é `400` antes de gravar, com a mesma regra que o motor usa depois (`IANAZone.isValidZone`
  também é `Intl` por baixo).
- **C8.** Se o servidor recusar o fuso (navegador com base mais nova que a do servidor), o painel
  diz "Este fuso não é reconhecido. Escolha outra cidade com o mesmo horário." em vez de "Dados
  inválidos.".

## Escopo
- Dentro: `lib/fusos.ts` (fonte e rótulos), um hook de opções, `ConfigPage`; o refine no contrato;
  testes no contrato, na api (HTTP do `PUT /config`) e no painel.
- Fora: nomes de cidade traduzidos ("Nova York", "Lisboa") e a região intermediária das 18 zonas
  de três segmentos ("Salta (América)" em vez de "Salta, Argentina") — a busca acha pelo nome
  original e pelo id (resíduo); `UTC`, que o runtime não lista (resíduo); normalizar o fuso salvo
  para a forma canônica (quem grava pela api direto pode mandar `america/sao_paulo`, que o motor
  aceita; só o rótulo sai de fallback); lista servida pela api; o agendar (não escolhe fuso).

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** inalterado. A config é lida e gravada pela rota privada que resolve o
  tenant da sessão.
- **Entitlement:** inalterado (`ensureEntitlement("agendamento")` nas rotas de config).
- **Superfície:** privada. O endurecimento do contrato (teto + fuso reconhecido) protege
  indiretamente a **pública**: um fuso inválido salvo derrubava o link com 422.

## Impacto por app
- contracts: `fusoValido` + `timezone: z.string().min(1).max(64).refine(fusoValido)`.
- api: nenhum código; testes do `PUT /config`.
- painel: `lib/fusos.ts`, `hooks/useOpcoesFuso.ts` (novo), `ConfigPage.tsx`, testes.

## Contratos de API envolvidos
`PUT /modules/agendamento/config`: `timezone` passa a ser recusado (400) quando desconhecido ou
com mais de 64 caracteres.

## Notificações (WhatsApp / e-mail)
Nenhuma.

## Riscos / questões em aberto
- **R1.** A medição é de CPU de desktop com viewport de celular; o fator 4× é estimativa. O teste
  num telefone de verdade (Augusto) confirma. Se abrir a lista travar num aparelho real, a saída
  registrada é virtualizar (não cortar).
- **R2.** O offset exibido é o **de hoje**: uma zona com horário de verão mostra outro número em
  outra época do ano. É o que o usuário precisa para reconhecer o próprio fuso agora.
- **R3.** Um tenant que já tenha um fuso inválido gravado (só por fora da tela; a lista curada
  nunca permitiu) passa a ter o `PUT` recusado até escolher um válido — o que é o desejado.
- **R4.** Base de fusos diferente entre navegador e servidor: coberta por C7/C8. O inverso
  (servidor conhece, navegador não) só significa uma opção a menos na lista — **enquanto** nenhuma
  tela formatar horário com o fuso do tenant no navegador do cliente: o `horaNoFuso` do agendar
  (`apps/agendar/src/lib/format.ts:4`) faria isso e lançaria, mas não é usado; não deve voltar a
  ser sem `try/catch`.
