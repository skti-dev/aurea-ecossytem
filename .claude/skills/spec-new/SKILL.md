---
name: spec-new
description: Cria uma nova spec de feature/melhoria/correção no ecossistema Aurea (SeabraTech). Use quando o usuário quer INICIAR um trabalho e ainda não existe spec. Faz perguntas de escopo, lê o context-map e as invariantes, decide o eixo (core ou module:<key>) e o impacto nos apps (api/painel/agendar/contracts), e gera specs/<eixo>/features/NNNN-slug/spec.md a partir do template. NÃO escreve código.
---

# spec-new — criar a spec de uma feature

Você está na raiz do monorepo Aurea. Objetivo: produzir **apenas** o `spec.md`. Não
planeje implementação nem escreva código.

## Passos

1. **Carregue o todo.** Leia `specs/system/context-map.md`,
   `specs/system/invariantes.md` e `specs/system/glossario.md`. Leia `MEMORY.md`.
2. **Entenda o pedido.** Se algo essencial estiver indefinido (regra de negócio, papel,
   se é pública/privada), **pergunte**. Não invente requisitos.
3. **Decida o eixo.** `core` (plataforma: tenants, auth, catálogo, assinaturas) ou
   `module:<key>` (ex.: `agendamento`).
4. **Mapeie impacto por app:** `api`, `painel`, `agendar`, `contracts`, `ui`. Direção:
   `contracts → api → painel/agendar`.
5. **Invariantes (obrigatório).** Preencha a seção de invariantes: isolamento por
   tenant, entitlement e superfície (pública/privada + endurecimento). Se a feature
   assume consumir algo que já existe, cheque rapidamente que a premissa se sustenta;
   o que não sustentar vai para "Riscos / questões em aberto".
6. **Descubra o número.** Liste `specs/<eixo>/features/` (para módulo,
   `specs/modules/<key>/features/`), pegue o maior `NNNN` e some 1 (4 dígitos).
7. **Gere** `specs/<eixo>/features/NNNN-slug/spec.md` a partir de
   `specs/_templates/spec.md`. Marque `Status: rascunho`.
8. **Resuma e peça aprovação.** Próximo passo: `/spec-plan`.

## Status (quem move)

`rascunho → aprovada → em implementação → concluída`. **Só o humano (Augusto) aprova.**
Nunca marque `aprovada` sozinho.

## Regras

- PT-BR; termos do glossário.
- Segurança e as 3 invariantes já na spec.
- Uma feature por pasta `NNNN-slug`. Não edite specs aprovadas/concluídas.
