# [0040] O nome do estabelecimento na tela Conta, com o histórico

- Status: concluída
- Tipo: melhoria
- Eixo: core
- Apps afetados: [x] api  [x] painel  [ ] agendar  [x] contracts  [ ] ui

- Origem: itens **#77** (opção **a**) e **#78** do `specs/system/roadmap.md` (seção R), da **Trilha 2**, escolhidos pelo
  Augusto em 2026-11-13.

## Problema / motivação

**#78 — o nome mora atrás do paywall.** A `core/0016` pôs o card do nome na tela de Personalização (D1 dela), que
fica dentro do `ExigeAssinatura` (`apps/painel/src/routes.tsx`). Um lojista com a assinatura vencida não consegue
renomear pela tela, embora a rota (`PUT /estabelecimento/nome`, de core, sem portão) aceite. A tela "Conta" (`/conta`,
core/0021) já existe fora do paywall, com os dados de quem está logado e a troca de senha
(`apps/painel/src/pages/ContaPage.tsx`). O próprio docstring dela diz que é o lugar previsto para os dados de conta.

**#77 — o histórico é gravado e ninguém o vê.** Cada alteração do nome grava uma linha append-only em
`historico_nome_estabelecimento` (`AlterarNomeEstabelecimentoService.ts:63`), com o nome anterior, o novo, o autor e a
data. Hoje só dá para ler com `psql` ou `/db-query`. O dono não tem como conferir "quem mudou o nome e quando", e o
dado foi guardado justamente para isso.

## Resultado esperado (critérios de aceite)

1. **C1:** o card "Estabelecimento" (nome + link público só leitura) sai da Personalização e vai para a tela **Conta**,
   acima dos dados de quem está logado. Funciona **com a assinatura vencida** (a tela e a rota estão fora do portão).
   Comportamento do card igual ao de hoje: só o dono edita, os outros papéis veem o campo desabilitado com a
   explicação, badge de não salvo, modal de confirmação com o "de → para", toast.
2. **C2:** a Personalização deixa de ter o card. No lugar, uma linha curta: "O nome do estabelecimento fica em
   **Conta**", com link para `/conta`. A prévia continua usando o nome real (`useEstabelecimento`).
3. **C3:** na tela Conta, o **dono** vê **"Alterações do nome"**: a lista das alterações, da mais recente para a mais
   antiga, cada uma com "de → para", quem alterou (o nome da pessoa) e a data e hora. Sem alteração nenhuma, uma linha
   "O nome nunca foi alterado.".
4. **C4:** **só o dono lê o histórico.** `admin` e `operador` recebem `403 PAPEL_INSUFICIENTE` da api, e no painel a
   seção nem aparece para eles.
5. **C5:** o histórico mostra as **50 alterações mais recentes**. Se houver mais, uma nota "Mostrando as 50 alterações
   mais recentes." (o teto de escrita é 10 por dia, então 50 é muito mais do que o uso normal produz).
6. **C6:** o autor é mostrado pelo **nome** do usuário, lido na hora e só do próprio tenant. Se o usuário não existe
   mais (a coluna `alteradoPor` é solta, sem FK, de propósito), aparece "Usuário removido". Nunca o e-mail nem o id.
7. **C7:** depois de renomear pela tela, a lista do histórico se atualiza sem recarregar a página.
8. **C8:** a resposta do histórico não carrega id da linha, id do autor nem `tenantId`.

## Escopo
- **Dentro:** a leitura `GET /estabelecimento/nome/historico` (contrato, service, rota, testes, gate); mover o card do
  nome para a Conta; a lista do histórico no card; a linha com link na Personalização.
- **Fora:**
  - **O histórico na área administrativa** (opção **b** do #77). Seria uma **sexta leitura cross-tenant**, e a lista da
    0008 é fechada (`core/admin/routes.gate.spec.ts`). O gatilho declarado no roadmap (o primeiro caso real de nome
    imitando outro estabelecimento, R1 da 0016) não aconteceu. Continua como item, com esse gatilho.
  - Paginação além das 50 mais recentes.
  - Mudar quem pode alterar o nome, o teto de alterações ou a regra do nome (`NomeEstabelecimento`).
  - Outros dados de conta (e-mail de contato, o #41).

## Decisões

- **D1: só o dono lê o histórico.** Quem pode alterar é só o dono (0016, C2), e a trilha diz quem da equipe mexeu
  na identidade pública da conta. É dado de auditoria da conta, não de operação: os outros papéis não precisam dele, e
  o mínimo de exposição vale também dentro do tenant. O `GET /estabelecimento` (o nome atual) continua para todos.
- **D2: o autor pelo nome, nunca pelo e-mail.** O nome basta para "quem foi". Lido por
  `user.findMany({ where: { id: { in }, tenantId } })`, no padrão das anotações (agendamento/0045): um `alteradoPor`
  que apontasse para um usuário de outro tenant (impossível pela escrita, mas a coluna é solta) sai como "Usuário
  removido", não com o nome de outra pessoa.
- **D3: data e hora no relógio do aparelho.** A tela Conta é de core, fora do módulo, e o fuso do estabelecimento é
  configuração do agendamento. É uma trilha ("quando foi"), não um horário de agenda. A api devolve o instante ISO.
- **D4: teto fixo de 50, sem paginação.** Com 10 alterações por dia no máximo (`rateLimitNome`), a lista inteira de
  um uso normal cabe aí com folga. A api lê 51 para saber se há mais.
- **D5: a linha com link na Personalização,** e não o card duplicado nas duas telas. Um form só evita dois rascunhos
  do mesmo nome abertos ao mesmo tempo, e quem procura o nome onde ele estava acha o caminho.

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** a rota nova resolve o tenant por `withTenant` a partir de `req.user`, sem parâmetro,
  query nem corpo. O histórico é lido por `findMany({ where: { tenantId } })` e os autores por
  `user.findMany({ where: { id: { in }, tenantId } })`. A tabela já tem `tenantId` e índice `(tenantId, criadoEm)`, que
  é exatamente a ordem da leitura. Continua append-only (gate + trigger da core/0034): esta spec só **lê**.
- **Entitlement:** não se aplica, de propósito. É rota de CONTA (como `/assinatura`, `/estabelecimento`,
  `/recebimentos`, `POST /auth/senha/trocar`), listada em `invariantes.md` §2. Tenant suspenso continua barrado pelo
  `withTenant` (`404`). Mover o card para fora do paywall é exatamente o objetivo do #78.
- **Superfície:** privada, só. Nada muda no `agendar` nem na superfície pública. O nome continua validado pelo
  contrato na escrita (0016, C4), e o painel renderiza o histórico como texto (React escapa), inclusive nomes antigos
  gravados antes da regra (o #86 cuida do bidi deles, fora daqui).

## Impacto por app
- contracts: `HistoricoNomeEstabelecimento` (resposta) e `ALTERACOES_NOME_NO_HISTORICO = 50`.
- api: `ObterHistoricoNomeService`, a rota `GET /estabelecimento/nome/historico` (com `ensurePapel("owner")`),
  testes HTTP e de service, e o gate estendido.
- painel: `ContaPage` com o card; `CardEstabelecimento` ganha a lista do histórico (só para o dono);
  `PersonalizacaoPage` troca o card pela linha com link; `lib/api` e `hooks` do estabelecimento ganham a leitura.
- agendar: nenhum.

## Contratos de API envolvidos
- **Novo:** `GET /estabelecimento/nome/historico` → `200 HistoricoNomeEstabelecimento`
  `{ itens: [{ nomeAnterior, nomeNovo, alteradoPorNome: string | null, criadoEm: string (ISO) }], temMais: boolean }`, com `Cache-Control: no-store`.
  Privada, só `owner`. Erros: `401`, `403 PAPEL_INSUFICIENTE`, `404 TENANT_NOT_FOUND`.
- Sem mudança: `GET /estabelecimento`, `PUT /estabelecimento/nome`.

## Notificações (WhatsApp / e-mail)
Nenhuma.

## Riscos / questões em aberto
- **R1: o card some da Personalização para quem estava acostumado.** A linha com link (C2) cobre. Custo baixo.
- **R2: nomes antigos com bidi** aparecem no histórico como aparecem hoje no resto do painel. Fica com o #86.
- **R3: o histórico na área administrativa** continua fora (opção b do #77), com o gatilho do roadmap.
