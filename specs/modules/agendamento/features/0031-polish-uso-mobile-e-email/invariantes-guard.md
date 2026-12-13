# invariantes-guard — [0031] Polish de uso

- Data: 2026-10-05 · Alvo: `plan.md`/`tasks.md` revisados · Leitor independente com mandato de falsificar.
- **Veredito: GO nas três invariantes.** Dois ajustes opcionais, incorporados às tasks.

## 1. Isolamento por tenant — GO
- **Slug de B + token de A**, procurando tela mista (identidade de B sobre a reserva de A): falha. O
  tenant vem só do slug (`withTenant.ts:35-39`) e o token é buscado com `where: { tenantId, token }`
  (`ConsultarReservaPorTokenService.ts:28`) ⇒ 404 ⇒ ramo de erro (`ReservaTokenPage.tsx:78-84`),
  onde não há cabeçalho (identidade só no `return` de sucesso — travado em T9). Mesmo se houvesse,
  seria só a identidade pública de B, sem dado de reserva.
- **E-mail lendo personalização de outro tenant:** falha. Reserva, tenant, slug e personalização saem
  do `tenantId` do job (`RenderizarNotificacaoService.ts:127-136,154-157,185`).
- **Cache depois de suspensão:** o `TemaTenant` troca a árvore no `TENANT_NOT_FOUND` (`:58`); no `402`
  com `data` antigo, a identidade é do mesmo slug.
- Painel: só front, nenhuma chamada nova.

## 2. Entitlement — GO
- Nenhuma rota nova, nenhum portão mudado: `/personalizacao` em `comEntitlement` (`publicRoutes.ts:98`),
  token em `comCarveOut` (`:247,255-258`); `publicRoutes.gate.spec.ts` intacto.
- **Assinatura vencida, cliente vindo do e-mail:** a rota do token responde (carve-out), a
  personalização dá 402, `isSuccess` (react-query v5) é falso também com `data` antigo ⇒ ações
  escondidas, ver/cancelar seguem. R6 (cache de 5 min) é UX, não acesso: os destinos respondem 402.
- **"Mais" expondo aba do módulo bloqueado:** falha. `dividirAbasMobile` recebe `abas` já filtrada por
  `moduloLiberado` (`AppLayout.tsx:84-87`): bloqueado = 2 abas = sem "Mais". A lista da folha é
  recalculada a cada render. Defesa em profundidade: `ExigeAssinatura` (`routes.tsx:145-156`) e 402 na api.
- Pré-existente, não piora: `useModuloLiberado` é `true` enquanto a assinatura carrega
  (`ExigeAssinatura.tsx:40-42`).

## 3. Superfície pública endurecida — GO
- **Injeção de CSS pela cor do tenant** (`"#000;background:url(x)"` gravado na linha): falha.
  `corSegura` (`:247-250`) troca o que não casa `CorHex` pelo padrão antes de tudo; os valores novos
  são a cor validada, a constante `#000000`, `COR_TEXTO_CLARO`/`COR_TEXTO_ESCURO` (tipos literais) e
  uma borda montada só com eles. `ehBrancoNeutro`/`contrasteEntre` só leem e devolvem boolean/número.
  Teste com cor inválida gravada incorporado a T3.
- **Injeção de HTML por nome ou link:** nome por `escapar` (`:286-288`); link com prefixo fixo
  (`APP_AGENDAR_URL`), token de formato fixo, `escapar()` no `href` e no parágrafo novo. Textos novos
  fixos; nada digitado pelo consumidor (0021).
- **Cabeçalho expondo mais que `PersonalizacaoPublica`:** falha. Lê só `nome` e `logoUrl` do contexto,
  o mesmo que a `AgendarPage` já mostra; `logoUrl` montado no servidor e validado como URL.
- Sessão: a tela não importa `useSessaoConsumidor` (`minhasReservas.gate.spec.ts:87-95`). Links com
  `encodeURIComponent(tenantSlug)` dentro do router — sem redirecionamento aberto.
- Nenhum endpoint novo: rate-limit e zod inalterados.
