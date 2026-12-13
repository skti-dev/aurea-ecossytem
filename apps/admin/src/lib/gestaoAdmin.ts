/**
 * O que a tela faz depois de uma escrita de gestão de contas (core/0044) — como função pura, testável.
 *
 * ## Por que existe: a própria senha (CR1 da crítica / G10 do guard)
 *
 * Redefinir a PRÓPRIA senha carimba `senhaAlteradaEm` e derruba a sessão de quem fez. Se a tela seguisse o caminho
 * normal (invalidar a lista ⇒ `GET /admin/admins`), a releitura voltaria `401 SESSAO_REVOGADA`, o interceptor
 * encerraria a sessão, a rota protegida desmontaria — e a senha nova sumiria antes de alguém copiá-la. Sendo o único
 * admin ativo, a plataforma ficaria trancada (só o CLI de volta).
 *
 * Por isso, na própria conta: **nenhuma** releitura, e a sessão é encerrada pela própria tela, que mostra a senha
 * num modal montado ACIMA das rotas protegidas (`SenhaGeradaModal`, no `AppRoutes`).
 */
export type OperacaoGestao = "criar" | "senha" | "desativar" | "reativar";

export interface EfeitoGestao {
  /** Encerrar a sessão local (sem chamar a api — o token já morreu no servidor). */
  encerrarSessao: boolean;
  /** Reler a lista e a trilha. */
  invalidar: boolean;
}

export function efeitoDaGestao(
  operacao: OperacaoGestao,
  alvoId: string | null,
  meuId: string | null
): EfeitoGestao {
  const propria = alvoId !== null && meuId !== null && alvoId === meuId;
  // Só `senha` alcança a própria conta: desativar a si mesmo é recusado (D3) e reativar exige estar inativo.
  if (propria && operacao === "senha") {
    return { encerrarSessao: true, invalidar: false };
  }
  return { encerrarSessao: false, invalidar: true };
}

/**
 * Opções das mutações que devolvem senha (CR4 / G9): `gcTime: 0` tira a mutação do `MutationCache` assim que o
 * componente desmonta — o padrão do TanStack seria guardar `{ admin, senha }` e as variáveis (com o código TOTP) por
 * 5 minutos. A tela ainda chama `reset()` logo depois de entregar a senha ao modal.
 */
export const OPCOES_MUTACAO_SENSIVEL = { gcTime: 0, retry: false } as const;
