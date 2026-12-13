# [0008] Personalização do estabelecimento — white-label da tela pública

- Status: aprovada
- Tipo: feature
- Eixo: module:agendamento
- Apps afetados: [x] api  [x] painel  [x] agendar  [x] contracts  [x] ui

## Problema / motivação

A tela pública de agendamento (`apps/agendar`, 0003) é **igual para todo mundo** — a "cara
aurea" genérica. O assinante quer que o link público tenha a **cara do cliente**: o nome
certo para as coisas ("consulta" vs "serviço" vs "atendimento"), a **cor** da marca, um
**ícone de fundo**, e o **logo** da empresa. Isso é o que transforma o link de "um formulário
genérico" em "a página de agendamento *daquele* estabelecimento".

Também é a **fundação de tema** (alavanca, não polish): o mecanismo de cor principal é o
gancho que features seguintes vão consumir — por exemplo um seletor de data/hora estilo
Calendly, com a bolinha do dia disponível **na cor do cliente**. Fazer o mecanismo agora
(com padrão aurea) evita reconstruir tela a tela depois.

Tudo tem **padrão** (a identidade aurea): sem configurar nada, a tela continua bonita e
funcional. Personalizar é opcional e incremental.

## Resultado esperado (critérios de aceite)

- Existe uma **configuração de personalização por tenant** (um registro por tenant), com
  **padrões** quando o assinante não mexeu em nada.
- **Dicionário de termos:** o assinante escolhe os rótulos do domínio visível ao
  consumidor (ex.: como chamar "serviço", "profissional", o verbo "agendar"), a partir de
  um conjunto de chaves conhecidas, **com valores padrão**. O agendar (e onde fizer sentido
  no painel) passa a usar esses rótulos no lugar dos fixos.
- **Cor principal:** um valor de cor por tenant, aplicado na tela pública via **variável de
  tema** (CSS var) consumida pelos componentes do `packages/ui`. Padrão = cor aurea.
- **Ícone de fundo + ícones da UI:** escolha entre **presets** (sem upload nesta etapa),
  aplicados na tela de agendamento. Padrão = preset aurea.
- **Logo + ícone de fundo custom:** o assinante faz **upload** (imagem) que é guardada num
  **bucket do Cloudflare R2**; a tela pública exibe o logo. É a etapa mais pesada (infra de
  storage) e pode ser a **última**.
- A tela pública **aplica** tudo isso resolvendo pelo **slug** (leitura pública), expondo só
  o necessário para renderizar (cor, URLs de imagem, rótulos, escolha de ícone) — **nada**
  interno.
- No painel, uma área de "Personalização" (mobile-first, no padrão do painel) edita esses
  valores com preview.

## Escopo
- Dentro: modelo de config de personalização por tenant; dicionário de termos com padrões;
  cor principal + mecanismo de tema em `packages/ui`; presets de ícones; upload de logo/ícone
  de fundo para R2; leitura pública por slug; tela de edição no painel.
- Fora: temas múltiplos/por-serviço, fontes customizadas, CSS livre, i18n de idiomas,
  domínio próprio (custom domain), editor visual avançado.

## Invariantes (obrigatório — ver system/invariantes.md)
- **Isolamento por tenant:** a config carrega `tenantId` (índice por ele); um registro por
  tenant. Edição no **painel** resolve o tenant pela **sessão** (nunca de param). Leitura na
  superfície pública resolve pelo **slug**. Nenhuma imagem/rótulo de um tenant aparece para
  outro; as chaves de objeto no R2 são **namespaced por tenant**.
- **Entitlement:** é config do módulo → as rotas **privadas** (editar, subir imagem) passam
  por `ensureEntitlement("agendamento")` depois do auth. A leitura pública segue a superfície
  pública do módulo (já sob entitlement do tenant do slug).
- **Superfície:** **ambas.**
  - Privada (painel): auth → `withTenant` → `ensureEntitlement`. Upload endurecido:
    **tipo/tamanho de arquivo validados**, extensões permitidas, limite de dimensão, nomes
    de objeto gerados pelo servidor (não confiar no nome do cliente).
  - Pública (agendar): **exposição mínima** — só cor, URLs públicas de imagem, rótulos e
    escolha de ícone; nunca dados internos, config de outro tenant, nem credencial do R2.

## Impacto por app
- api: modelo Prisma `PersonalizacaoAgendamento` (por tenant); serviços de obter/atualizar;
  serviço de upload que assina/gera a chave no R2 e valida o arquivo; leitura pública por
  slug (exposição mínima) integrada às rotas `public/:tenantSlug/*`.
- painel: aba/página "Personalização" — editar dicionário, cor, escolher presets, subir logo,
  com preview; padrões visíveis.
- agendar: consome a personalização (tema/cor via CSS var, logo, ícone, rótulos do dicionário)
  na tela pública; cai nos padrões quando não há config.
- contracts (@aurea/contracts): `PersonalizacaoInput`, `PersonalizacaoPublica` (só
  apresentacional), chaves e **defaults** do dicionário de termos, enum de presets de ícone.
- ui (@aurea/ui): mecanismo de **tema por variável de cor** (tokens/CSS vars) que os
  componentes passam a consumir, com o padrão aurea.

## Contratos de API envolvidos
- `PersonalizacaoInput` (privado: dicionário, cor, preset de ícone, refs de imagem).
- `PersonalizacaoPublica` (público, mínimo: cor, logoUrl, iconePreset/bgUrl, rótulos).
- Contrato do upload (privado): metadados aceitos + resposta com a URL/chave pública.
- Dicionário: conjunto de **chaves canônicas** + **valores padrão** (fonte única no contrato).

## Notificações (WhatsApp / e-mail)
- Não se aplica.

## Riscos / questões em aberto
- **R2:** decidido que o bucket é de **acesso público** (só imagens de marca — logo/ícone,
  nada sensível), então servimos por **URL pública direta** (sem URL assinada). Restam:
  credenciais/bucket por ambiente (env), CORS do bucket, e como servir (URL direta do R2 vs
  domínio próprio depois). Mesmo público, o **upload** continua endurecido (autenticado,
  tipo/tamanho validados, chave namespaced por tenant).
- **Ordem de entrega:** o dicionário + cor + presets (sem infra) vêm antes; o **upload R2**
  é o passo final por ser o mais pesado. A spec cobre o todo; o `plan/tasks` fatia.
- **Mecanismo de tema:** decidir a forma exata (CSS vars no `:root` do agendar alimentadas
  pela config) sem quebrar o design atual nem virar redesenho — escopo travado.
- **Dicionário:** fixar o conjunto de chaves conhecidas na v1 (não deixar aberto/infinito) e
  onde os rótulos aparecem (agendar sempre; painel só onde fizer sentido).
- **Validação de imagem:** limites de tamanho/dimensão e sanitização (evitar SVG com script;
  preferir raster ou sanitizar) — anti-abuso do upload.
- **Cache/propagação:** ao trocar cor/logo, como o agendar reflete (revalidação de cache da
  leitura pública).
