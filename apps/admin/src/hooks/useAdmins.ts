import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CriarAdminInput, GerirAdminInput } from "@aurea/contracts";
import {
  criarAdmin,
  desativarAdmin,
  listarAdmins,
  reativarAdmin,
  redefinirSenhaAdmin
} from "../lib/api/admins.js";
import { OPCOES_MUTACAO_SENSIVEL, type OperacaoGestao } from "../lib/gestaoAdmin.js";

/** G1 — quem tem acesso à área administrativa (core/0044). */
export function useAdmins() {
  return useQuery({ queryKey: ["admin", "admins"], queryFn: listarAdmins });
}

export type PedidoGestao =
  | { operacao: "criar"; input: CriarAdminInput }
  | { operacao: Exclude<OperacaoGestao, "criar">; alvoId: string; input: GerirAdminInput };

/**
 * G2–G5 — as escritas de gestão de contas, numa mutação só.
 *
 * ⚠️ **Não invalida nada sozinha.** Quem decide é a tela, por `efeitoDaGestao`: depois de redefinir a PRÓPRIA senha,
 * reler a lista derrubaria a sessão antes de a senha nova aparecer (CR1). Use `reler()` quando o efeito mandar.
 *
 * ⚠️ `gcTime: 0` (CR4): a saída tem a senha em claro e as variáveis têm o código TOTP; nenhuma das duas fica no
 * `MutationCache`. A tela ainda chama `reset()` assim que entrega a senha ao modal.
 */
export function useGerirAdmin() {
  const queryClient = useQueryClient();

  const mutacao = useMutation({
    ...OPCOES_MUTACAO_SENSIVEL,
    mutationFn: async (pedido: PedidoGestao) => {
      switch (pedido.operacao) {
        case "criar":
          return criarAdmin(pedido.input);
        case "senha":
          return redefinirSenhaAdmin(pedido.alvoId, pedido.input);
        case "desativar":
          return desativarAdmin(pedido.alvoId, pedido.input);
        case "reativar":
          return reativarAdmin(pedido.alvoId, pedido.input);
      }
    }
  });

  const reler = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin", "admins"] });
    void queryClient.invalidateQueries({ queryKey: ["admin", "auditoria"] });
  };

  return { ...mutacao, reler };
}
