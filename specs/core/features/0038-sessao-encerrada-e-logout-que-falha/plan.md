# Plano — [0038] Sessão encerrada explicada e logout que falha, no painel

## Design técnico

### D1 — O `401` de uma rota qualquer não decide nada: ele pede ao `me`

O interceptor de resposta **não** derruba a sessão ao ver um `401`. Ele chama
`sessaoTalvezEncerrada()` (em `lib/sessao.ts`), que revalida o `me` pela **mesma reconciliação
coalescida** do `409 SESSAO_DIVERGENTE` (core/0018, `sessaoDivergente`). Quem decide é o
`buscarSessao`, como hoje: `401` → `null` → época, limpeza, remonte → `Protegida` manda ao `/login`.

Por que não aplicar `null` direto no interceptor (como o admin faz):
- **CA5.** O cookie é do navegador. Uma requisição que saiu com o cookie velho pode voltar `401`
  depois que outra aba regravou o cookie (core/0021 troca a senha e emite cookie novo; core/0017 B
  entra). O `me` responde com o cookie **atual**.
- **Sem transmissão às outras abas.** `aplicarSessao(null)` transmitiria `null` pelo canal da
  core/0017, e uma aba com a sessão B recém-aberta seria jogada no login. `buscarSessao` não
  transmite; cada aba descobre a própria verdade no foco.
- **Uma porta só.** A troca de sessão continua passando por `buscarSessao`/`subirEpoca` (gate G3 da
  core/0014).

Travas do ramo novo em `api.ts` (no 2º interceptor, depois do de época — G4 intacto):
- só `status === 401` **e** `code` na allowlist (`motivoDo401` ≠ `null`) — CA4;
- **nunca** para a própria `ROTA_ME` (`erro.config.url`): o `me` em erro está `fetching`, a
  reconciliação agendaria mais um `me`, que voltaria `401` e agendaria outro — laço infinito (CA6);
- só com usuário **na tela** (`sessaoNaTela() !== null`): sem tela de ninguém, não há o que
  reconciliar;
- um `401` que volta numa época nova nem chega aqui (o interceptor de época o converteu).

A coalescência existente (`reconciliacaoAgendada`) limita a tela com N queries em `401` a no
máximo dois `me` (o em voo + um extra). A função interna `sessaoDivergente` passa a se chamar
`reconciliarComServidor`; `sessaoDivergente` e `sessaoTalvezEncerrada` são os dois nomes exportados
que a chamam (o G8b continua achando `sessaoDivergente` no ramo do `409`).

### D2 — O motivo vem do `401` **do `me`**, guardado em `lib/sessao.ts`

`lib/sessao401.ts` (novo, puro, sem imports — padrão de `apps/admin/src/lib/sessao401.ts`):

```ts
export const CODIGOS_SESSAO_ENCERRADA = ["UNAUTHENTICATED", "SESSAO_REVOGADA"] as const;
export type MotivoSaida = "expirada" | "revogada";
export function motivoDo401(status: number | undefined, code: string | undefined): MotivoSaida | null;
export const TEXTO_MOTIVO_SAIDA: Record<MotivoSaida, string>; // textos de D-P1
export const MENSAGEM_SAIR_FALHOU: string;                      // texto de D-P2
```

Allowlist, nunca denylist: um code de `401` inventado no futuro não derruba nem explica nada.
⚠️ A allowlist do admin tem `INVALID_CREDENTIALS`, `DESAFIO_INVALIDO`, `CODIGO_INVALIDO` como
exclusões explícitas; no painel o único `401` fora da lista é o `INVALID_CREDENTIALS` do login.

Em `lib/sessao.ts`:
- `let motivo: MotivoSaida | null = null`; `motivoDaSaida()` lê; `esquecerMotivoDaSaida()` zera;
  `_reiniciarMotivoParaTeste()`.
- `buscarSessao`, no `catch` do `401`: lê `atual = getQueryData(AUTH_ME)` **antes**; grava
  `revogada` sempre (o code só existe com cookie presente: F5 depois de trocar a senha no celular
  também explica), e `expirada` só se `atual` era um usuário (CA2). ⚠️ Fora desses dois casos o
  `401` **não toca** o motivo (A1 da crítica: o `me` extra da coalescência acha `atual === null` e
  apagaria o `expirada`). No sucesso com usuário, zera.
- `trocarSessao` zera (entrar, sair, aviso de outra aba — CA3). `buscarSessao` não passa por
  `trocarSessao`, então o motivo que ele grava sobrevive ao remonte.
- O motivo é gravado **antes** de `subirEpoca`: o remonte já encontra o motivo pronto.

`LoginPage` captura `motivoDaSaida()` **uma vez, no mount** (`useState(() => motivoDaSaida())`,
leitura sem consumo, segura no StrictMode) e mostra o texto num `<p role="status">` acima do
formulário. `RedefinirSenhaPage` chama `esquecerMotivoDaSaida()` antes de ir ao `/login` (o toast
da 0007 já explica).

### D3 — `mensagemErro` leigo para os dois codes (CA7)

`mensagemErro(e)` devolve `TEXTO_MOTIVO_SAIDA[m]` quando `motivoDo401(statusErro(e), codigoErro(e))`
dá um motivo; senão, o comportamento de hoje. `erros.ts` importa só o `sessao401.ts` puro (sem
ciclo).

### D4 — `sair` vira `encerrarSessao`, com resultado (CA8–CA10)

Em `lib/sessao.ts`:

```ts
export type ResultadoSair = "saiu" | "falhou" | "outra-sessao";
export async function encerrarSessao(qc: QueryClient, logout: () => Promise<void>): Promise<ResultadoSair> {
  try { await logout(); }
  catch (e) {
    if (ehRespostaDeOutraSessao(e)) { void reconciliarComServidor(); return "outra-sessao"; }
    return "falhou";            // nada muda: o cookie de A continua, e a tela também
  }
  aplicarSessao(qc, null);      // o de sempre: época, limpeza, aviso às outras abas
  return "saiu";
}
```

- **Sem `finally`.** Recebe o `logout` por parâmetro (mesmo motivo do `buscarSessao`: sem ciclo
  `sessao → api/auth → api → sessao`).
- `outra-sessao`: o `204` voltou numa época nova (outra aba trocou a sessão no meio). Aplicar `null`
  transmitiria `null` e derrubaria a aba nova; a verdade vem do `me`.
- `AuthContext.sair` devolve `encerrarSessao(queryClient, logoutRequest)`.
- `AppLayout`: estado `saindo` (botão desabilitado, rótulo "Saindo…" — CA11); com `"falhou"`,
  `toast.erro(MENSAGEM_SAIR_FALHOU)`.

### Convivência com as specs anteriores

| Spec | O que poderia brigar | Por que não briga |
|---|---|---|
| core/0011 (retry) | `401` re-tentado | `erroPermanente` já não re-tenta `4xx`; nada muda |
| core/0014 (cache) | o `401` derrubar sem limpar | a derrubada é `buscarSessao` → `subirEpoca` (limpa); o `sair` que falha não limpa porque a sessão continua |
| core/0017 (abas) | `null` transmitido por engano | o `401` não transmite (D1); o `sair` só transmite no sucesso; `outra-sessao` não transmite (D4) |
| core/0018 (`409`) | dois ramos disputando o `me` | os dois usam a mesma reconciliação coalescida; `401` e `409` não coexistem na mesma resposta |

## Mudanças no contrato (@aurea/contracts)
Nenhuma. Os codes `UNAUTHENTICATED`/`SESSAO_REVOGADA` seguem literais, como no admin.

## Verificação das invariantes (evidências)
| Invariante | Como é garantida nesta feature | Evidência (arquivo:linha / decisão) |
|-----------|-------------------------------|-------------------------------------|
| Isolamento por tenant | a sessão só cai pela porta de sempre (`buscarSessao` → `subirEpoca` → `limparDadosDaSessao`); o `401` não escolhe sessão, pede ao `me` | `apps/painel/src/lib/sessao.ts` (`buscarSessao`, `subirEpoca`); D1; gates G1–G3 da 0014 intactos |
| Entitlement | não se aplica (fluxo de sessão do núcleo) | — |
| Superfície pública endurecida | nenhuma rota nova; a revalidação é coalescida (≤ 2 `me` por rajada) | `sessao.ts` (`reconciliacaoAgendada`); teste T7 |

## Verificação de premissas
| Premissa | Status | Evidência |
|---|---|---|
| A api devolve `SESSAO_REVOGADA` com `401` distinto de `UNAUTHENTICATED` | ✅ | `apps/api/src/shared/http/middlewares/ensureAuthenticated.ts:82-89` |
| Todo `401` de sessão das rotas privadas tem um dos dois codes | ✅ | `ensureAuthenticated.ts:55,62,75,107`; `ensurePapel.ts:30`; `TrocarSenhaService.ts:87` |
| O único outro `401` alcançável pelo painel é `INVALID_CREDENTIALS` (login) | ✅ | `AutenticarAssinanteService.ts:42-46`; os `401` de `publicRoutes.ts` são do `agendar` (`CONSUMIDOR_SEM_SESSAO`) |
| `POST /auth/logout` é anônimo e sempre `204` | ✅ | `apps/api/src/core/auth/routes.ts:147-150` |
| Trocar a senha logado regrava o cookie desta aba | ✅ | `routes.ts:126-143` (`setSessionCookie`) |
| `buscarSessao` já trata o `401` do `me` como `null` e não transmite | ✅ | `apps/painel/src/lib/sessao.ts` (`buscarSessao`) |
| A reconciliação coalescida existe e não rejeita | ✅ | `sessao.ts` (`sessaoDivergente`) |
| O `ToastProvider` envolve o `AuthProvider` (toast no `AppLayout`) | ✅ | `apps/painel/src/main.tsx` |
| O painel não tem testes de componente (sem RTL) | ✅ | `apps/painel/package.json`: a lógica vai para `lib/` e é testada lá |

## Arquivos por app (criar/alterar)
### api
Nenhum.
### painel
- `src/lib/sessao401.ts` (novo) + `src/lib/sessao401.spec.ts` (novo)
- `src/lib/sessao.ts` — motivo, `sessaoTalvezEncerrada`, `reconciliarComServidor`, `encerrarSessao`
- `src/lib/api.ts` — `ROTA_ME`, ramo do `401`
- `src/lib/api/auth.ts` — `me()` usa `ROTA_ME`
- `src/lib/erros.ts` — `mensagemErro` leigo
- `src/contexts/AuthContext.tsx` — `sair` devolve `ResultadoSair`
- `src/components/AppLayout.tsx` — `saindo` + toast
- `src/pages/LoginPage.tsx` — aviso do motivo
- `src/pages/RedefinirSenhaPage.tsx` — esquece o motivo
- `src/lib/sessaoEncerrada.spec.ts` (novo) — `api` real + adapter falso
- `src/sessao.gate.spec.ts` — G9
### agendar
Nenhum.
### contracts
Nenhum.

## Ordem de execução
painel: `sessao401.ts` → `sessao.ts` → `api.ts`/`auth.ts` → `erros.ts` → `AuthContext`/`AppLayout`/
`LoginPage`/`RedefinirSenhaPage` → testes e gates → docs (roadmap, invariantes/context-map se couber).

## Riscos / rollback
Riscos aceitos na `spec.md` (R1–R5). Rollback: reverter o commit do painel; a api não muda.
