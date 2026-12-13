# invariantes-guard — [0040] O nome do estabelecimento na tela Conta, com o histórico

- Data: 2026-11-13 · Alvo: `spec.md`, `plan.md`, `tasks.md` e o código em que se apoiam.
- **Veredito: GO com ajustes** (só sugeridos; incorporados ao plano).

## 1. Isolamento por tenant — GO
Cenários tentados, nenhum fura:
- tenant por query/param/header (`?tenantId=t2`, `x-tenant-slug`): com `req.user`, o `withTenant` só busca
  `req.user.tenantId` (`withTenant.ts:18-20`); o slug só no ramo anônimo;
- `tenantId` vazio/`undefined` no `where`: vem de linha carregada, e o service recusa antes do Prisma; zero linhas ⇒ sem
  `user.findMany`;
- `alteradoPor` de outro tenant: impossível pela escrita (`req.user.id`, `AlterarNomeEstabelecimentoService.ts:63-65`;
  nenhum código muda `User.tenantId`); mesmo assim `{ id in, tenantId }` daria `null`, nunca outro nome;
- sessão esperada: a rota nasce no router que o `sessaoEsperada.gate.spec.ts:89-110` varre;
- suspenso ⇒ `404` antes do papel (ordem `withTenant → exigirPapel`);
- painel com dado de sessão anterior: `limparDadosDaSessao` remove tudo menos `AUTH_ME` (`sessao.ts:127-131`);
- append-only: só leitura; gates e trigger existentes seguem.

## 2. Entitlement — GO
Rota de CONTA, do mesmo router de `GET /` e `PUT /nome`, fora do portão (`invariantes.md:190-191`). Nenhum gate que
enumera rotas quebra (`recursos.gate`, `sessaoEsperada.gate`, `requisicaoPropria.gate`, `admin/routes.gate`). Só a lista
documental de `invariantes.md` §2 precisa da rota nova (task de docs).

## 3. Superfície pública — GO (não se aplica)
Não toca `public/*` nem o agendar. Leitura privada de ≤ 51 linhas do próprio tenant, sem rate-limit (como o `GET /`).
Exposição mínima por projeção explícita; autor pelo nome; só o dono.

## Ajustes sugeridos (todos incorporados)
1. `Cache-Control: no-store` na rota nova.
2. Gate com a pilha EXATA da rota nova.
3. Gate dos leitores proibindo também o acesso ao delegate por colchete.
4. Painel: o `403` de um dono rebaixado cai na linha de erro do histórico, sem toast.
5. Teste HTTP do `409 SESSAO_DIVERGENTE` sem ler o histórico.
