import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@aurea/ui";
import { SENHA_MIN, TrocarSenhaCampos } from "@aurea/contracts";
import { Card, inputClass } from "./campos";
import { MedidorSenha } from "./MedidorSenha";
import { useAuth } from "../contexts/AuthContext";
import { useToast } from "../contexts/ToastContext";
import { useEstabelecimento } from "../hooks/useEstabelecimento";
import { useTrocarSenha } from "../hooks/useTrocarSenha";
import { codigoErro, mensagemErro } from "../lib/erros";
import { campoDoErroTrocaSenha } from "../lib/trocaSenha";

/**
 * Trocar a senha estando logado (core/0021, #41) — card da tela Conta.
 *
 * - **Qualquer papel**, e sempre a PRÓPRIA senha: a api troca a do usuário da sessão, e o corpo
 *   nem aceita outro alvo.
 * - O medidor roda **com contexto** (nome, e-mail, estabelecimento): logado, a tela tem esses
 *   dados — diferente da redefinição da 0007, que é anônima e roda com `contexto={[]}`.
 * - Sem `ConfirmarAlteracoesModal`: não há diff a mostrar de uma senha, e a senha atual já é a
 *   confirmação de que é a pessoa certa.
 * - ⚠️ **Sucesso não é troca de sessão.** O cookie foi reemitido para o MESMO usuário; nada de
 *   `aplicarSessao`, nada de limpar o cache. As outras sessões (outros aparelhos) é que caem.
 */
export function CardSenha() {
  const [aberto, setAberto] = useState(false);
  const [verSenha, setVerSenha] = useState(false);
  const { user } = useAuth();
  const { data: estabelecimento } = useEstabelecimento();
  const trocar = useTrocarSenha();
  const toast = useToast();

  const {
    register,
    handleSubmit,
    reset,
    setError,
    watch,
    formState: { errors }
  } = useForm<TrocarSenhaCampos>({ resolver: zodResolver(TrocarSenhaCampos) });

  function fechar() {
    reset();
    setVerSenha(false);
    setAberto(false);
  }

  function onSubmit(campos: TrocarSenhaCampos) {
    trocar.mutate(campos, {
      onSuccess: () => {
        toast.sucesso("Senha alterada. Os outros aparelhos conectados foram desconectados.");
        fechar();
      },
      onError: (e) => {
        const mensagem = mensagemErro(e);
        const campo = campoDoErroTrocaSenha(codigoErro(e));
        if (campo) setError(campo, { message: mensagem });
        toast.erro(mensagem);
      }
    });
  }

  const tipo = verSenha ? "text" : "password";

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-gray-800">Senha</p>
          <p className="text-xs text-gray-500">
            Trocar a senha desconecta os outros aparelhos em que você entrou. Este continua conectado.
          </p>
        </div>
        {!aberto && (
          // `shrink-0` + `whitespace-nowrap`: o `Button` tem altura fixa (`h-8`), e no celular o texto
          // ao lado espremia o botão até "Trocar senha" quebrar em duas linhas e estourar a altura.
          <Button
            variant="outline"
            size="sm"
            className="shrink-0 whitespace-nowrap"
            onClick={() => setAberto(true)}
          >
            Trocar senha
          </Button>
        )}
      </div>

      {aberto && (
        <form onSubmit={handleSubmit(onSubmit)} className="mt-4 space-y-4">
          <div className="space-y-1">
            <label htmlFor="conta-senha-atual" className="text-sm font-medium text-gray-700">Senha atual</label>
            <input
              id="conta-senha-atual"
              className={inputClass}
              type={tipo}
              autoComplete="current-password"
              autoFocus
              {...register("senhaAtual")}
            />
            {errors.senhaAtual && (
              <p className="text-xs text-red-600">{errors.senhaAtual.message}</p>
            )}
          </div>

          <div className="space-y-1">
            <label htmlFor="conta-senha-nova" className="text-sm font-medium text-gray-700">Nova senha</label>
            <input
              id="conta-senha-nova"
              className={inputClass}
              type={tipo}
              autoComplete="new-password"
              {...register("senha")}
            />
            <div className="flex items-start justify-between gap-2">
              {errors.senha ? (
                <p className="text-xs text-red-600">{errors.senha.message}</p>
              ) : (
                <span className="text-xs text-gray-400">
                  Ao menos {SENHA_MIN} caracteres. Uma frase é mais segura que uma palavra.
                </span>
              )}
              <button
                type="button"
                onClick={() => setVerSenha((v) => !v)}
                className="shrink-0 text-xs text-gray-500 hover:text-gray-700"
              >
                {verSenha ? "Ocultar" : "Mostrar"} senhas
              </button>
            </div>
            <MedidorSenha
              senha={watch("senha") ?? ""}
              contexto={[user?.email ?? "", user?.nome ?? "", estabelecimento?.nome ?? ""]}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="conta-senha-confirmacao" className="text-sm font-medium text-gray-700">Confirme a nova senha</label>
            <input
              id="conta-senha-confirmacao"
              className={inputClass}
              type={tipo}
              autoComplete="new-password"
              {...register("confirmacaoSenha")}
            />
            {errors.confirmacaoSenha && (
              <p className="text-xs text-red-600">{errors.confirmacaoSenha.message}</p>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              className="whitespace-nowrap"
              onClick={fechar}
              disabled={trocar.isPending}
            >
              Cancelar
            </Button>
            <Button type="submit" className="whitespace-nowrap" disabled={trocar.isPending}>
              {trocar.isPending ? "Trocando…" : "Trocar senha"}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
