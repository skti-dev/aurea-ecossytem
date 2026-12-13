# invariantes-guard — [0012] Combobox

> Rodado sobre `spec.md` + `plan.md` + `tasks.md`, **antes** da implementação.
> Método: dois leitores independentes com mandato de **falsificar**, mais uma passada própria.
> Todas as afirmações de terceiros foram reverificadas na fonte antes de entrar aqui.

## Veredito

| Invariante | Veredito **como rodado** | Depois dos ajustes |
|---|---|---|
| **1 — Isolamento por tenant** | **GO com ajustes** | ✅ ajustado |
| **2 — Entitlement** | **GO com ajustes** | ✅ ajustado |
| **3 — Superfície pública endurecida** | 🔴 **NO-GO** — dois cenários de violação plausíveis, ambos atingindo um **anônimo**, ambos sem cobertura de teste | ✅ ajustado — reavaliar na implementação |

⚠️ **O NO-GO é da invariante 3 e o alvo é a `a-1`.** As tarefas de `ui`, `painel` e `admin` não
foram bloqueadas. Os ajustes exigidos já estão aplicados em `plan.md` e `tasks.md` — este
documento registra o que foi encontrado e por quê, para a revisão poder conferir a correção em vez
de confiar nela.

---

## O ponto cego comum

O planejamento auditou com rigor **o que o `<select>` fazia** e não auditou **o que o `<button>`
faz**. A premissa P3 do `plan.md` provava, corretamente, que o `<select>` antigo não participava do
submit — e concluía que a troca era inerte. O risco nunca foi o elemento que sai.

---

## Invariante 3 — os dois bloqueantes

### 🔴 A-1 · Gatilho `<button>` sem `type="button"` ⇒ confirmação prematura de reserva

`<button>` sem atributo `type` dentro de `<form>` é `type="submit"` por spec HTML; o React não
injeta default. O gatilho do Combobox é literalmente um `<button>` (`plan.md` §A árvore) e renderiza
**dentro** de `<form onSubmit={enviarDados}>` (`AgendarPage.tsx:429`, `TelefoneInput` em `:442`,
`</form>` em `:466`). Não há portal.

**Cenário.** Usuário anônimo em `passo === "dados"`, com nome, telefone (`+5511987654321`) e e-mail
preenchidos, percebe que precisa trocar o DDI. **Um clique no gatilho do país** abre a lista *e*
submete: passa por `if (!telefone)` (`:154`), passa por `if (!email)` (`:164`), dispara
`confirmar.mutateAsync` (`:169`) e navega (`:177`). Reserva confirmada com o país errado, para
alguém **sem login para desfazer**.

**Segundo caminho, mesmo buraco.** O campo de busca é um campo de texto dentro do form, logo `Enter`
dispara submissão implícita. ⚠️ E o precedente que estamos movendo **tem o furo**:
`FusoSelect.tsx:66-68` só chama `preventDefault()` quando `aberto && filtrados[0]` — o caminho
**sem resultado** não previne.

⚠️ **Isto já é um bug hoje, e o guard não o tinha visto** (passada própria): o `FusoSelect` vive
dentro do `<form onSubmit={handleSubmit(onSubmit)}>` de `ConfigPage.tsx:207-379`. Abrir o seletor de
fuso, digitar algo sem resultado e apertar `Enter` **submete o formulário de configurações**.
Severidade menor que a do `agendar` — `onSubmit` chama `setPendente(v)` (`:179`), que abre o modal
de confirmação de diff em vez de gravar — mas é quebra visível, e desmente a leitura de que "os
consumidores do painel não estão dentro de `<form>`": vale para os três `<select>`, **não** para o
quarto site de migração.

A casa já sabe disso e escreve explícito em 7 lugares: `seletor-dia.tsx:95,125,175,200`,
`grade-horarios.tsx:49`, `botao-whatsapp.tsx:73,115`. O planejamento não citava `type` uma única vez.

**Ajuste aplicado:** `u-4` ganha `type="button"` no gatilho e em todo `<button>` interno, e
`preventDefault()` **incondicional** no `Enter` enquanto aberto. `u-5` ganha duas asserções: o
atributo `type`, e um `<form onSubmit>` de mentira afirmando que o handler **não** é chamado nos
dois caminhos. `p-1` ganha o aceite explícito no `ConfigPage`.

### 🔴 A-2 · `chave ≠ p.iso` cai em `PAISES[0]` ⇒ telefone falso, E.164 válido, indetectável

Proteger `emitir` não bastava. O valor emitido é `f(pais, nacional)`, e `pais` vem de duas
resoluções silenciosas: `aoTrocarPais` (`TelefoneInput.tsx:81`) e o `useMemo` (`:62-65`), ambas
`PAISES.find(x => x.iso === iso) ?? PAISES[0]!`.

**Cenário.** A `a-1` mandava mudar o **rótulo** para incluir `p.nome` e nenhuma linha dizia que a
`chave` tem de ser `p.iso`. O que o site renderiza hoje é `+{ddi}` (`:106`), então `chave: p.ddi` é
o erro natural de quem escreve o `.map`. Usuário dos EUA escolhe "🇺🇸 EUA/Canadá +1" e digita 10
dígitos → `find(x => x.iso === "1")` é `undefined` → cai em **Brasil** → `BR.digitos` inclui 10 →
emite `+552125550123`.

Passa por tudo:
- `if (!telefone)` (`AgendarPage.tsx:154`) — não-nulo, passa;
- cliente: **não há zod** — `grep "\.parse(\|\.safeParse("` em `apps/agendar/src` devolve **zero**
  (reverificado);
- servidor: `TelefoneE164 = /^\+[1-9]\d{7,14}$/`
  (`packages/contracts/src/modules/agendamento/index.ts:341-343`) — casa perfeitamente.

**Nenhum erro, em nenhuma camada.** E não há teste que pegue: o único `.spec` de `apps/agendar` é
`src/lib/retry.spec.ts`.

🔴 **Por que é a migração que cria o risco:** o `?? PAISES[0]!` era seguro enquanto o `iso` só podia
vir de uma `<option>` que o próprio componente emitiu — o `<select>` **fechava o laço**. Um
`onSelecionar(chave: string)` genérico, de outro pacote, **abre** o laço.

**Variante D (divergência tela × payload).** Com `selecionado` fora da lista, o gatilho renderiza o
`placeholder` enquanto o valor emitido é `+55…`: a tela mostra "nenhum país" e o payload leva
Brasil. Hoje é impossível — um `<select>` sem match exibe a primeira `<option>`, então tela e valor
nunca divergem. A troca **introduz** o modo divergente.

**Ajuste aplicado:** `chave: p.iso` vira critério de aceite verificável, e `aoTrocarPais`/`useMemo`
deixam de cair em `PAISES[0]` com chave desconhecida (ignoram a troca). É a **única** alteração de
lógica permitida no arquivo, e existe porque a migração cria o risco.

### O que SUSTENTOU na invariante 3

- **Zero rede nova no componente:** `opcoes` é `OpcaoCombobox[]`, não função; não há `onBuscar`;
  nenhuma task introduz fetch. O texto digitado é filtro e nunca vira valor (`Esc` fecha sem
  escolher, `Tab` mantém o selecionado).
- **A ordem da rota pública está correta e é forte:** `publicRoutes.ts` — `rateLimitPublicoLeitura →
  withTenant` no `use` (`:53`), depois `rateLimitPublicoCriacao` (`:123`, 10/min por IP) →
  `comEntitlement` (`:124`) → `ConfirmarReservaInput.parse(req.body)` (`:127`). Rate-limit e
  entitlement vêm **antes** do parse.
- ⚠️ **Ressalva de segunda ordem:** o defeito A-1 furava o rate-limit por via indireta — cada clique
  no gatilho seria um `POST /confirmar` real contra um bucket de 10/min. Um afordance de UI virando
  gatilho de escrita na superfície anônima. Fechado junto com A-1.

---

## Invariante 1 — GO com ajustes

**Sustentou onde a invariante mora.** `routes.ts:83-85` é
`use(ensureAuthenticated, withTenant, ensureEntitlement("agendamento"))`, os serviços filtram por
`where: { tenantId, … }` e `isolamento.spec.ts` trava isso. Um id de outro tenant submetido daqui
devolve vazio/404.

**Nenhuma exposição nova:** os três sites já listam **todos** os profissionais — nenhum filtra por
`ativo` (grep zero nas duas páginas). O filtro por `ativo` só existe na superfície **pública**
(`ListarProfissionaisPublicoService.ts:22`), que não é tocada. A migração não pode mudar quais
opções aparecem porque já aparecem todas.

### 🔴 O ajuste: eu citava o defeito como prova

A tabela do `plan.md` oferecia `useProfissionais.ts:10` (`["agendamento","profissionais"]`,
**inalterada**) como evidência favorável. **`roadmap.md` §N #66 cita essa mesma linha, no mesmo
formato, como a definição de um defeito aberto.** Reverificado: `sair()` (`AuthContext.tsx:58-64`)
só faz `setQueryData(AUTH_ME, null)` e `setTenant(null)` — nenhuma limpeza de cache — e nenhuma
`queryKey` é escopada por tenant. "Inalterada" não é "logo intocada".

### E a 0012 **agrava marginalmente** o #66

Honestamente, e sem inflar: a janela temporal é a mesma, nenhum dado novo é retido, nenhuma
requisição nova. Agrava em **ergonomia de extração**: o dado do tenant anterior passa de *listável*
a **pesquisável** (filtro sem acento e sem caixa), e abaixo de `sm:` passa a ocupar a tela inteira
em vez da roda do SO.

⚠️ **Uma defesa que eu teria usado e que não vale:** "o painel só abre por interação". O `<select>`
nativo também é colapsado, e os três sentinelas partem de valor não-profissional
(`AgendaPage.tsx:40`, `DisponibilidadePage.tsx:57,679`) — colapsados, nenhum dos dois vaza nada.
Nesse eixo é **neutro**, e não dá para reclamar crédito.

Não bloqueia: o #66 é pré-existente e tem spec própria.

### E o `textoVazio` **mascara** — estava apontado para o eixo errado

- No cenário #66 a lista está **populada** (com os dados do tenant anterior), então o `textoVazio`
  **nunca dispara**. É incapaz, por construção, de sinalizar o vazamento.
- Pior: com `data === undefined` durante a carga, `opcoes` é `[]` e ele diria "nenhum profissional
  cadastrado" a quem **tem** profissionais.

**Ajuste aplicado:** prop `carregando` (precedente `seletor-dia.tsx`) para separar vazio de
carregando, e o `textoVazio` deixa de ser vendido como rede contra o #66 — ele resolve degradação
silenciosa, não vazamento.

### Achado menor de comportamento

`DisponibilidadePage.tsx:83-85` compõe `nome + " (segue o geral)"`. Sem `busca` explícita, digitar
"geral" devolveria o sentinela **mais** todos os profissionais que seguem o geral. **Ajuste
aplicado:** `busca: p.nome` — o sufixo é informação de estado, não termo de busca.

---

## Invariante 2 — GO com ajustes

**A api sustenta integralmente:** as 7 rotas de profissional/disponibilidade estão sob
`ensureEntitlement("agendamento")` (`routes.ts:83-85,121-170`), na ordem de `invariantes.md`.
Nenhum arquivo da api é tocado.

**O ajuste:** "não há o que proteger" era largo demais. No **cliente** a guarda já falha aberta —
`ExigeAssinatura.tsx:27-28` é `if (isError || !assinatura) return <Outlet />` (reverificado), então
uma falha de rede na consulta de assinatura monta as três telas. E `useAssinatura.ts:5`
(`KEY = ["assinatura"]`) não é escopada por tenant, mesmo defeito do #66.

Nos dois casos a api devolve **402** e nenhum dado flui — a invariante é mantida onde mora
(`EntitlementsService`). A 0012 **não agrava**; ela põe mais UI atrás de uma guarda de cliente que
já era furada. A frase é que estava errada.

---

## 🔴 A regra negativa era prosa — e o repo tem o mecanismo

O `plan.md` afirmava que a proibição de busca-no-servidor estava *"travada pela assinatura: `opcoes`
é `OpcaoCombobox[]`, não uma função"*. **Isso é circular** — a assinatura é justamente o que se quer
proteger. Acrescentar `onBuscar?: (t: string) => Promise<OpcaoCombobox[]>` é **uma linha**, não
quebra typecheck de consumidor nenhum e não reprova teste nenhum.

O que existe hoje e **não** cobra: `eslint.config.js:1-3` reexporta o base cru (sem `jsx-a11y`, sem
`react-hooks`), as suítes previstas são de comportamento, e **não há CI** — `.github/` não existe
neste repo. A frase só valia enquanto alguém a lesse.

⚠️ **E a pressão já está agendada:** o **#67** (lista completa de países) diz "depende do combobox
(a 0012 destrava)"; o **#20** (418 fusos) tem como saída comercialmente óbvia "digite para buscar"
se a medição da `u-5` reprovar. Quem fizer o #20 não vai ler o `plan.md` de uma spec fechada meses
antes.

**Ajuste aplicado — nova task `u-8`:** `combobox.gate.spec.ts`, ambiente `node`, na forma de
`apps/admin/src/guardas.gate.spec.ts` (que prova que gate estrutural em app React lendo `.tsx` é
idiomático aqui). Afirma (a) ausência de `fetch`/`XMLHttpRequest`/`useQuery`/`axios`/`async`/
`await`/`Promise` e (b) que os nomes de prop batem com uma **lista congelada** — de modo que prop
nova reprove **por adição**. É a metade que importa: o próximo nome não será `onBuscar`, será
`carregarOpcoes`, e uma lista de padrões proibidos não o pegaria.

Precedente literal: `routes.gate.spec.ts:8-22` — *"Sem ele, seria uma frase na spec que o código
pode desmentir em silêncio na próxima feature."*

---

## Achado fora do escopo desta spec

🔴 **`apps/agendar/CLAUDE.md:16` afirma uma garantia de invariante 3 que não existe:** "Toda
submissão passa por **validação forte (zod)** no cliente e no servidor". No cliente **não passa** —
zero `.parse()`/`.safeParse()` em `apps/agendar/src` (verificado diretamente). A barreira real
existe e está correta no servidor; o documento é que mente sobre a metade cliente, e quem confia
nele planeja com uma rede que não existe.

Aberto como **#69** no roadmap. Não é regressão da 0012 — foi descoberto porque a premissa precisou
ser verificada para julgar a `a-1`.
