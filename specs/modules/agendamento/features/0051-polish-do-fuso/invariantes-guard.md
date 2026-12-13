# invariantes-guard — [0051] Pacote de polish do fuso

Alvo: o plano (spec/plan/tasks), conferido contra o código atual de `staging`.

| Invariante | Veredito | Por que se sustenta | Tentativas de violação |
|-----------|----------|---------------------|------------------------|
| 1. Isolamento por tenant | **GO** | Nenhuma query nova. A gravação do fuso continua no `PUT /config` do router privado (`ensureAuthenticated → withTenant → ensureEntitlement`, `routes.ts:134-137`), com `tenantId: req.tenant!.id` (`routes.ts:346-351`). O `canonicalizarFuso` é puro: não lê dado. | Fuso de outro tenant pelo corpo: não há campo de tenant no `AgendamentoConfigInput`. A leitura pública de slots usa `req.tenant` do slug (`publicRoutes.ts:89,141`). |
| 2. Entitlement | **GO** | Sem rota nova. `PUT /config` atrás de `ensureEntitlement("agendamento")`; `/slots` público com `comEntitlement` (`publicRoutes.ts:133`). | Janela mais larga não serve recurso sem assinatura: o portão vem antes do motor. |
| 3. Superfície pública endurecida | **GO** | Só o cliente muda as datas, dentro do que um anônimo já podia pedir. O servidor valida (`ConsultarSlotsQuery`), recorta `de` ao hoje do tenant e `ate` ao horizonte, e barra largura > 62 (`CalcularSlotsService.ts:175-192`). A rota repassa campo a campo (`publicRoutes.ts:139-147`). Rate-limit intacto (`publicRoutes.ts:89`). | (a) `de` no passado para varrer reservas antigas: recortado ao hoje, e os horários vencidos saem pelo `minInstante` (`gerarSlots.ts:54-55`). (b) Janela gigante: 422 `JANELA_MUITO_LONGA`. (c) Custo da canonicalização no PUT (varre 418 zonas): rota privada e autenticada, com o teto `MAX_FUSO` antes do refine. Desprezível. |

**Veredito geral: GO.** Não há cenário concreto de violação.
