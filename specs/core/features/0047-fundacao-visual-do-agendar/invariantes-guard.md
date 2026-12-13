# invariantes-guard — [0047] Fundação visual e repaginação do agendar (plano revisado)

- Data: 2026-11-16. Alvo: spec.md, plan.md e tasks.md (revisados depois da `critique.md`), contra o código de
  `feat/0045-polish-da-cobranca` (mesma base de `staging` nos arquivos tocados).
- **Veredito geral: GO com ajustes.** Nenhum cenário fecha um vazamento de dado ou um acesso indevido. Os dois ajustes
  são de implementação e cabem nas tarefas T15 e T22/T24, sem mudar o desenho.

## 1. Isolamento por tenant — GO com ajuste (G1)

Cinco cenários tentados, nenhum fecha:

- **Escrita de `forma` em outro tenant.** O `PUT` faz `PersonalizacaoInput.parse(req.body)` e passa `req.tenant!.id`
  (`routes.ts:429-434`). O upsert é `where: { tenantId }`, com `create: { ...data, tenantId }`
  (`AtualizarPersonalizacaoService.ts:31-36`). O spread condicional de `forma` entra **dentro** de `data`, antes do
  `tenantId`. O `.strict()` continua recusando `tenantId` no corpo. Não há caminho.
- **Leitura de `forma` de outro tenant.** As cinco leituras usam o `personalizacaoSelect` por `{ tenantId }`:
  `ObterPersonalizacaoService.ts:17-18`, `ObterPersonalizacaoPublicaService.ts:25-26` (tenant do slug pelo
  `withTenant`, `publicRoutes.ts:89`), `RemoverImagemPersonalizacaoService.ts:35-37`, o `SubirImagem…` e o próprio
  upsert. Acrescentar `forma: true` ao select (`selects.ts:135-143`) cobre todas de uma vez. Não há consulta nova.
  - Nota funcional, fora da invariante: se `forma` ficar fora do select, o upload de imagem devolve `suave` e o
    `setQueryData` do painel mostra a forma errada. O plano já põe no select, e o T4 (c)/(d) prova.
- **Cache do painel sem tenant na chave** (`painel/src/hooks/usePersonalizacao.ts`, `KEY = ["agendamento",
  "personalizacao"]`). A troca de sessão roda `limparDadosDaSessao` (`painel/src/lib/sessao.ts:127-131`): remove
  toda query menos o `auth/me` e limpa as mutações. A época da core/0018/0038 descarta a resposta tardia de A
  (`sessao.ts:21`). A forma de A não chega ao formulário de B, e um `PUT` de B não leva a forma de A. Herda o que já
  vale para a cor.
- **Cache do agendar.** A chave é `["personalizacao", slug]` (`agendar/src/hooks/useAgendamento.ts:32-38`), sem
  `keepPreviousData`. Ao trocar de slug, `data` fica `undefined` e o `TemaTenant` cai no `PERSONALIZACAO_PADRAO`
  (`TemaTenant.tsx:58`), que passa a ter `forma: "suave"`.
- **Forma de A presa na página de B (o efeito separado da forma).** O plano diz "no desmonte, restaura". Lido ao pé da
  letra, isso gera um efeito de montagem/desmontagem (`useEffect(() => () => restaurar(), [])`) mais um efeito que
  **só escreve quando a forma não é suave**. Nesse caso, A `redonda` → B (carregando, depois `suave`) não reescreve
  nada, e B fica redonda até o desmonte.
  - **Conclusão: cosmético, não é vazamento.** `forma` de A já é pública no link de A, nenhum dado de B é exposto a A
    (nem o contrário) e nada é gravado. Além disso, o cenário quase não é alcançável: os links internos do agendar só
    apontam para o próprio slug (`AgendarPage.tsx:629,680`), e trocar o slug na barra recarrega o documento. Mesmo
    assim, é o mesmo tipo de defeito que a 0018 corrigiu para a cor (`TemaTenant.tsx:48-58`), então vale fechar:
  - **G1 (ajuste obrigatório, T15):** o efeito da forma segue o desenho do efeito da cor (`TemaTenant.tsx:61-72`). As
    dependências são `[perso.forma]`, ele **sempre** escreve as quatro vars de `varsDaForma(perso.forma)` (ou remove as
    quatro, quando for suave) e **devolve a limpeza no mesmo efeito**. Assim o React restaura a cada troca, não só no
    desmonte. O aceite do T15 ganha: "trocar `perso.forma` de `redonda` para o padrão remove as inline".

## 2. Entitlement — GO

- **Rota nova:** nenhuma. `GET/PUT /personalizacao` seguem no router privado `ensureAuthenticated → withTenant →
  ensureEntitlement("agendamento")` (`routes.ts:128-137`), e a pública segue com o `comEntitlement`
  (`publicRoutes.ts:92,107`).
- **`forma` servida sem portão:** não há caminho. Ela só sai pelo `mapPersonalizacao`, chamado pelos cinco serviços
  acima, todos atrás das rotas com portão. O `hold` (`expiraEm`) já é público e já tem portão.
- **402 com dado velho.** Se a assinatura vence depois de a personalização ter carregado, o refetch com `402` mantém o
  `data` anterior, e o `TemaTenant` continua aplicando cor e forma **do mesmo tenant**. É o comportamento de hoje para
  a cor, de propósito: a tela de `AgendamentoIndisponivel` sai na marca do estabelecimento (`TemaTenant.tsx:37-46`).
  Nenhum recurso do módulo é liberado: serviços, horários e holds continuam com `402`. Não é bypass.

## 3. Superfície pública endurecida — GO com ajuste (G2)

- **CSS injection por `forma`.** Entrada: `z.enum` dentro do `.strict()`. O `ZodError` vira `400`
  (`errorHandler.ts:19`), e o T5 prova com `"quadrada"`. Banco: `TEXT` sem `CHECK`, mas o mapper normaliza por
  `Forma.safeParse` com fallback. Cliente: o agendar **não** valida a resposta (`agendar/src/lib/api/agendamento.ts:51-57`),
  e é por isso que `varsDaForma(forma: unknown)` traduz por mapa fixo, nunca interpolando o valor. O T9 testa string com
  CSS ⇒ suave, e o gate G4 trava o `TemaTenant`. São três barreiras independentes. Hoje os únicos `setProperty` são os
  da rampa (`TemaTenant.tsx:66`, `TemaPainel.tsx:20`).
- **Dado novo exposto:** só o enum de 3 valores. O select continua sem `tenantId`, `midiaPrefixo` e timestamps
  (`selects.ts:130-134`).
- **`location.state.recemConfirmada`.** O estado do histórico só pode ser escrito por script da própria origem: um
  link de outro site, ou colado, chega com `state` nulo. O efeito máximo é desenhar o check uma vez sobre uma reserva
  que o token já abre, e o `replace` seguinte mantém o `pathname` (o token). Não abre dado nem muda o que é exibido.
  Recomendação, sem bloquear: comparar `=== true`, e não por truthiness.
- **`expiraEm`.** É lido como `unknown`. Lixo ou `""` ⇒ o anel não aparece (T10/T17). O valor vem da própria api, e
  quem expira é o servidor (`HOLD_EXPIRADO`). Um valor muito no futuro (resposta adulterada no próprio aparelho) só
  mostraria um `m:ss` grande.
  - **G2 (ajuste pequeno, T17/T10):** `restanteDoHold` limita o resultado a `[0, totalMs]`. O anel nunca passa de
    cheio, nem o texto de "5:00". O aceite do `fluxo.spec.ts` ganha esse caso.
- **Fontes.** Os pacotes `@fontsource-variable/*` resolvem o `@font-face` com `url()` relativa, e o Vite emite os
  `.woff2` no `dist`: mesma origem, sem chamada a terceiros. Não há CSP no agendar para ajustar. O aceite do T14 ("dist
  sem URL de fonte de terceiros") é a prova. Na varredura, procurar também `fonts.googleapis`/`fonts.gstatic` e
  `http` em `dist/assets/*.css`.
- **Rate-limit e anti-abuso:** inalterados (`publicRoutes.ts:89`). Não há rota, parâmetro nem escrita pública nova.

## Ajustes

| # | Invariante | Onde | Ajuste |
|---|---|---|---|
| G1 | 1 (cosmético) | T15 | Efeito da forma com deps `[perso.forma]`, escrevendo ou removendo as 4 vars sempre e com a limpeza no mesmo efeito, como o da cor. Aceite: voltar ao padrão remove as inline. |
| G2 | 3 | T17 (+ T10) | `restanteDoHold` limitado a `[0, totalMs]`, com caso no `fluxo.spec.ts`. |
