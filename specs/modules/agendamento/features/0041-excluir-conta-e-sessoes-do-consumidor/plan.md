# Plano — [0041] Excluir a conta do consumidor e apagar as sessões na suspensão

## Design técnico

### D1. Exclusão: um serviço, uma transação, três `deleteMany` com dono

`ExcluirContaConsumidorService.execute({ tenantId, consumidorId, email })`, no
`modules/agendamento/services/consumidor/`, ao lado do `SairConsumidorService`:

```ts
await this.prisma.$transaction([
  this.prisma.sessaoConsumidor.deleteMany({ where: { tenantId, consumidorId } }),
  this.prisma.codigoAcessoConsumidor.deleteMany({ where: { tenantId, email } }),
  this.prisma.consumidor.deleteMany({ where: { id: consumidorId, tenantId } })
]);
```

- `deleteMany` em vez de `delete`: filtra `tenantId` no `where` sem depender de chave única composta, e uma
  segunda exclusão simultânea (dois aparelhos) não estoura `P2025`: a segunda apaga zero linhas.
- As sessões já cairiam pelo `onDelete: Cascade` da relação; o `deleteMany` explícito deixa a intenção no
  código e no teste (e não depende do schema).
- `consumidorId` e `email` vêm **só** de `req.consumidor` (preenchido por `comSessaoConsumidorSemRenovar`, já
  conferido contra o tenant do slug). O corpo não tem campo de identidade.
- Retorna `void`. Nada é lido além do que a sessão já leu.

**Reservas, pagamentos e contestações não são tocados** (P1). Prova de C10: o único escritor de
`Consumidor` fora da 0023 é `consumidor.updateMany({ where: { id, tenantId } })`
(`FinalizarPagamentoService.ts:350-355` e, via `posConfirmacao`, `confirmarReservaDoHold.ts`): com a linha
apagada, ele atualiza zero linhas e não recria nada. `PagamentoReserva.consumidorId` (`schema.prisma:1018`) é
`String?` sem FK: fica com um uuid órfão, sem dado pessoal.

### D2. Rota `POST /consumidor/excluir`

```ts
agendamentoPublicRoutes.post(
  "/consumidor/excluir",
  exigeJson,
  rateLimitPublicoCriacao,
  rateLimitPublicoCriacaoAgregado,
  comCarveOut,
  comSessaoConsumidorSemRenovar,
  async (req, res) => {
    if (!req.consumidor) {
      clearCookieConsumidor(res, req.tenant!.slug);
      throw semSessaoConsumidor(); // 401 CONSUMIDOR_SEM_SESSAO
    }
    ExcluirContaConsumidorInput.parse(req.body); // { confirmacao: true }, estrito
    await container.resolve(ExcluirContaConsumidorService).execute({
      tenantId: req.tenant!.id, consumidorId: req.consumidor.id, email: req.consumidor.email
    });
    clearCookieConsumidor(res, req.tenant!.slug);
    res.status(204).end();
  }
);
```

- Mesma pilha do `sair` (`publicRoutes.ts:351-370`): mesmo limitador, mesma carve-out, mesma leitura sem
  renovar (renovar e apagar na mesma resposta, não).
- A sessão é conferida **antes** do parse, como nas rotas da 0024: sem sessão, sempre o mesmo `401`.
- `semSessaoConsumidor()` já existe (`publicRoutes.ts:379-381`); o texto "Entre para ver suas reservas." serve,
  porque o botão só existe na tela de Minhas reservas. A rota é declarada **depois** da função (ou a função
  sobe para antes do `sair`).

### D3. Porta da alavanca (#108)

O núcleo não importa o módulo (`montarEmailSenhaAlterada.ts:40`, e o precedente
`core/recebimentos/ProcessadorPagamentoConnect.ts`). Novo arquivo `core/tenants/RevogarSessoesPublicasDoTenant.ts`:

```ts
export const TOKEN_REVOGAR_SESSOES_PUBLICAS = "RevogarSessoesPublicasDoTenant";
export interface RevogarSessoesPublicasDoTenant {
  /** Apaga as sessões públicas (de consumidor) do tenant, no cliente dado (transação ou não). */
  revogar(db: Prisma.TransactionClient, tenantId: string): Promise<void>;
}
```

Implementação `modules/agendamento/services/consumidor/RevogarSessoesConsumidorDoTenantService.ts`:
`db.sessaoConsumidor.deleteMany({ where: { tenantId } })`. Registro no `container.ts`, ao lado do
`TOKEN_PROCESSADOR_PAGAMENTO_CONNECT`.

`AlterarStatusTenantService` recebe a porta por `@inject(TOKEN_REVOGAR_SESSOES_PUBLICAS)`:

- **Com efeito** (suspender ou reativar): `await this.revogarSessoes.revogar(tx, tenantId)` **dentro** do
  `$transaction`, depois do `update` e antes da auditoria. Falhou ⇒ a transação inteira desfaz (C11). Nas duas
  direções (C13): na reativação só alcança sessões que sobreviveram a uma suspensão anterior ao deploy.
- **Sem efeito, suspender** (C12): `this.revogarSessoes.revogar(this.prisma, tenantId)` **depois** da
  auditoria `sem_efeito`, num `try/catch` com log (ajuste B1/G3 dos validadores): esse ramo é o reparo da
  cobrança, e o `registrar` dele é tolerante; uma falha nas sessões não pode impedir a convergência. Sem efeito
  reativando: nada.
- A implementação recusa `tenantId` vazio (`throw`), porque `where: { tenantId: undefined }` no Prisma apagaria
  de todos os tenants (G4).
- **Gates (G1/B4):** em `core/admin/routes.gate.spec.ts`, os modelos `consumidor`, `sessaoConsumidor` e
  `codigoAcessoConsumidor` entram no regex de modelos de módulo proibidos em `core/admin`, e um teste novo trava
  a lista exata de imports de fora de `core/admin` no `AlterarStatusTenantService`. No agendamento,
  `revogarSessoes.gate.spec.ts` lê o fonte do `RevogarSessoesConsumidorDoTenantService` e exige que o único
  acesso ao banco seja `sessaoConsumidor.deleteMany({ where: { tenantId } })` e que ele não devolva valor.
- A saída não muda (C15). O docstring ganha a seção "As sessões do consumidor (agendamento/0041, #108)".

Por que dentro da transação e não depois, como a cobrança: a cobrança é chamada externa (Stripe) e pode
falhar sem culpa nossa; isto é o mesmo banco. Ficar dentro elimina a janela "suspenso com sessões vivas" e a
necessidade de uma convergência.

### D4. agendar

- `lib/api/agendamento.ts`: `excluirConta(slug, input: ExcluirContaConsumidorInput)` →
  `api.post(\`${base(slug)}/consumidor/excluir\`, ExcluirContaConsumidorInput.parse(input), { headers: headers(slug) })`.
- `hooks/useConsumidor.ts`: `useExcluirConta(slug, aoExcluir)` — `onSuccess` chama `aoExcluir()` (a página
  marca `contaExcluida`) **e depois** `limparDadosDoConsumidor`, no mesmo callback síncrono (o React agrupa:
  nenhum lampejo de "Entre para ver", B5); `onError`
  limpa **só** com `CONSUMIDOR_SEM_SESSAO` (pelo `codigoErro`). Diferente do `useSair` de propósito: falhou, a
  conta existe.
- `lib/excluirConta.ts` (irmão do `sairTodos.ts`): `confirmarExcluirConta(confirmar)` com o texto do C1,
  `textoConfirmar: "Excluir"`, `textoCancelar: "Voltar"`, `perigo: true`.
- `MinhasReservasPage.tsx`: estado local `contaExcluida`. Rodapé depois da seção "Anteriores" com o botão de
  texto vermelho "Excluir minha conta" (`BOTAO_TEXTO_IOS`), `disabled` enquanto pendente; erro inline com
  `mensagemDeErro` (`role="alert"`). Com `contaExcluida`, a tela vira "Sua conta foi excluída." + botão "Voltar
  para o agendamento" (`/${slug}`) — checado **antes** do ramo "Entre para ver" (a sessão já é `null`).

## Mudanças no contrato (@aurea/contracts)

`packages/contracts/src/modules/agendamento/consumidor.ts`:

```ts
/** Excluir a conta (0041, C7): só com a confirmação explícita; nenhum campo de identidade. */
export const ExcluirContaConsumidorInput = z.object({ confirmacao: z.literal(true) }).strict();
export type ExcluirContaConsumidorInput = z.infer<typeof ExcluirContaConsumidorInput>;
```

Nome sem colisão no barril raiz (aviso de `consumidor.ts:14`).

## Verificação das invariantes (evidências)

| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | Tenant só do slug (`withTenant` no `use` do router); consumidor só de `req.consumidor`, que o `LerSessaoConsumidorService` só preenche com sessão do tenant do slug; os três `deleteMany` levam `tenantId` + dono. Na alavanca, `deleteMany({ tenantId })` do path, escrita sobre o tenant-alvo sem leitura nem devolução | `publicRoutes.ts:91` (use), `comSessaoConsumidor.ts:37-49`, D1, D3; teste de isolamento: sessão do tenant A no slug B ⇒ 401 e nada apagado; o mesmo e-mail no tenant B intacto |
| Entitlement | Rota na carve-out (`comCarveOut`), allowlist do gate cresce de `sair` para `sair` + `excluir`; leitor de sessão depois do portão (ordem já travada) | `publicRoutes.gate.spec.ts:47-51`, `:64-70`, `:174-181`; teste HTTP: vencida fora da carve-out ⇒ 402 sem apagar; dentro ⇒ 204 |
| Superfície pública endurecida | `exigeJson` (415) + o `403` global de cookie (core/0034); limitador de criação + agregado; zod estrito `confirmacao: true`; 401 uniforme; `204` sem corpo | `publicRoutes.gate.spec.ts:221-230` (lista de POST com JSON cresce); testes HTTP de 400/401/415/429 |

## Verificação de premissas

| Premissa | Status | Evidência |
|---|---|---|
| `req.consumidor` traz `id` e `email` | ✅ | `comSessaoConsumidor.ts:48` (`{ ...sessao.consumidor, sessaoId }`), usado por `publicRoutes.ts:363` e `:395` |
| `clearCookieConsumidor` existe | ✅ | `publicRoutes.ts:367`, `http/cookieConsumidor.ts` |
| Escritores de `Consumidor` fora da 0023 são `updateMany` por `{ id, tenantId }` | ✅ | `FinalizarPagamentoService.ts:350-355`; `confirmarReservaDoHold.ts` (via `ConfirmarReservaService.sessao.spec.ts:95`) |
| `PagamentoReserva.consumidorId` sem FK | ✅ | `schema.prisma:1018` |
| Sessões caem em cascata, mas o `deleteMany` explícito não depende disso | ✅ | `schema.prisma:480` |
| Porta no núcleo sem importar o módulo | ✅ | precedente `container.ts:55-61` + `ProcessadorPagamentoConnect.ts:1-8` |
| `AlterarStatusTenantService` roda `update` + auditoria numa `$transaction` interativa | ✅ | `AlterarStatusTenantService.ts` (`$transaction(async (tx) => …)`) |
| O gate do admin só restringe imports de `billing`/`infra/stripe` | ✅ | `core/admin/routes.gate.spec.ts:162-177`; a porta vem de `core/tenants` |
| `admin.http.spec.ts` usa um `__tx` no mock do Prisma | ✅ | `admin.http.spec.ts:41`, `:391`; precisa ganhar `sessaoConsumidor.deleteMany` no `tx` e no raiz |
| agendar: escrita só em `lib/api/`, corpo `XInput.parse(input)` | ✅ | `submissoes.gate.spec.ts:77-112` |
| agendar: `useConfirm` com `perigo` | ✅ | `packages/ui/src/confirm.tsx:12-19`, `:66` |

Nenhuma premissa ❌.

## Arquivos por app (criar/alterar)

### contracts
- `packages/contracts/src/modules/agendamento/consumidor.ts` — `ExcluirContaConsumidorInput`.

### api
- **criar** `src/modules/agendamento/services/consumidor/ExcluirContaConsumidorService.ts`
- **criar** `src/modules/agendamento/services/consumidor/RevogarSessoesConsumidorDoTenantService.ts`
- **criar** `src/core/tenants/RevogarSessoesPublicasDoTenant.ts` (porta)
- **alterar** `src/modules/agendamento/publicRoutes.ts` (rota)
- **alterar** `src/container.ts` (registro da porta)
- **alterar** `src/core/admin/services/escrita/AlterarStatusTenantService.ts`
- **alterar** `src/modules/agendamento/publicRoutes.gate.spec.ts` (carve-out, rotas com sessão, POST com JSON)
- **testes:** `services/consumidor/consumidor.servicos.spec.ts` (ou arquivo novo `excluirConta.servicos.spec.ts`)
  com o `prismaConsumidorFake` (passa a aceitar `$transaction` **também** em array — hoje só função, B2 — e
  ganha `codigoAcessoConsumidor.deleteMany`/`consumidor.deleteMany` se faltarem);
  `consumidor.http.spec.ts` (ou `excluirConta.http.spec.ts`) com 204/401/400/415/402/isolamento/carve-out;
  `core/admin/admin.http.spec.ts` (suspender/reativar/sem efeito chamam o `deleteMany` por `tenantId`, no `tx`
  quando com efeito; falha no `deleteMany` desfaz e responde 500); spec unitária da porta do agendamento.

### agendar
- `src/lib/api/agendamento.ts` — `excluirConta`.
- `src/hooks/useConsumidor.ts` — `useExcluirConta`.
- **criar** `src/lib/excluirConta.ts` — `confirmarExcluirConta`.
- `src/pages/MinhasReservasPage.tsx` — rodapé, estado `contaExcluida`, erro inline.
- `src/submissoes.gate.spec.ts` — `["excluirConta", "ExcluirContaConsumidorInput.parse(input)"]`.
- `src/minhasReservas.gate.spec.ts` — confirmação antes da mutação; `onSuccess` limpa; `onError` limpa só no
  `CONSUMIDOR_SEM_SESSAO`; tela de "conta excluída" antes do "Entre".
- `src/lib/api/agendamento.spec.ts` — URL e corpo da `excluirConta`.

### painel
- nada.

### docs
- `specs/system/invariantes.md` — §1 (sessão do consumidor: exclusão e alavanca) e §2 (carve-out cresce).
- `specs/system/context-map.md` — §6 (alavanca apaga as sessões do consumidor).
- `apps/agendar/CLAUDE.md` — linha da exclusão.
- `specs/system/roadmap.md` — #108 e #109 ✅, 1d fechada, 1e a próxima.
- `specs/system/deploy.md` — nada (sem migration, sem env). Linha "0041: nenhum passo" só se o arquivo
  tiver a convenção de listar toda spec.

## Ordem de execução

contracts (`ExcluirContaConsumidorInput`, build) → api (serviço + rota + gate + testes; porta + implementação
+ alavanca + testes) → agendar (api + hook + página + gates) → docs → typecheck/lint/test dos três.

## Riscos / rollback

- **Rollback:** sem migration e sem env. Reverter o commit tira a rota e a chamada da porta; dados apagados não
  voltam (é o objetivo).
- **Suspensão que passa a falhar por causa da porta:** um erro no `deleteMany` agora desfaz a suspensão. É o
  mesmo banco da auditoria, que já tem essa propriedade; o admin vê o 500 e tenta de novo.
- **Testes que constroem o `AlterarStatusTenantService` com `new`:** nenhum (`grep`); todos resolvem pelo
  container, que já terá a porta registrada.
