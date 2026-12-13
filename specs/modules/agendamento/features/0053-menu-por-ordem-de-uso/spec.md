# [0053] Menu do painel por ordem de uso

- Status: concluída (aprovada pelo Augusto em 2026-11-18; validada no browser e mergeada em `staging` em 2026-11-18)
- Tipo: melhoria
- Eixo: module:agendamento
- Apps afetados: [ ] api  [x] painel  [ ] agendar  [ ] contracts  [ ] ui

## Problema / motivação

As abas do painel seguem a ordem em que as telas nasceram, não a de uso. Serviços e Profissionais, que se montam na
implantação e quase não mudam depois, ocupam duas das quatro colunas fixas do celular. Disponibilidade, onde ficam as
folgas e os bloqueios e que é usada toda semana, foi para o "Mais" na 0042. Configurações está no meio da lista, e
Promoções, uma ação de vendas recorrente, vem depois dela.

## Resultado esperado (critérios de aceite)

1. Com o acesso liberado, a ordem das abas é, em faixas de frequência:
   - dia a dia e o cardápio do negócio: **Agenda · Serviços · Clientes**;
   - semanal: **Disponibilidade · Promoções**;
   - montagem do negócio: **Profissionais · Personalização · Configurações**;
   - conta: **Recebimentos · Assinatura**.
2. No celular, as quatro fixas são Agenda, Serviços, Clientes e Disponibilidade. O "Mais" traz o resto, na ordem do
   AC1.
3. No menu de cima, o dono continua com **Pagamentos** logo depois da Agenda (0030).
4. Com o acesso bloqueado, nada muda: só Recebimentos e Assinatura.
5. Nenhuma tela, rota, permissão ou texto muda, só a ordem.

## Escopo

- Dentro: a ordem de `abasModulo` em `apps/painel/src/components/AppLayout.tsx`, os comentários que justificavam a
  ordem antiga e a cópia da ordem em `apps/painel/src/lib/abasMobile.spec.ts`.
- Fora: a lógica do `dividirAbasMobile` (já decide pela ordem), a ordem do `GuiaAgendamento` (é a ordem de montagem,
  e ali ela está certa) e qualquer mudança de rótulo ou ícone.

## Decisões

- **Serviços logo depois da Agenda (Augusto, no teste da 1ª versão).** Pela frequência, Clientes viria antes; pela
  importância, Serviços sobe: é o cardápio do negócio, e sem ele não há agendamento. Vale a importância.
- **Promoções no "Mais" do celular**, como efeito da subida de Serviços. Sem o Premium ela só mostra o convite, então
  sair das fixas não pesa para quem não assina.

## Invariantes

Sem efeito: só a ordem de navegação do cliente muda. Rotas, `ensureEntitlement` e o 403 de Pagamentos ficam como estão.

## Tarefas

- [x] Reordenar `abasModulo` e atualizar os comentários.
- [x] Atualizar a ordem em `abasMobile.spec.ts` e o teste das fixas/"Mais".
- [x] `test`, `typecheck` e `lint` do painel.
- [ ] Teste no browser (Augusto): desktop do dono, celular liberado e bloqueado.
