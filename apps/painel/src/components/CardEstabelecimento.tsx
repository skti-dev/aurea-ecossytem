import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@aurea/ui";
import {
  AlterarNomeEstabelecimentoInput,
  NOME_ESTABELECIMENTO_MAX
} from "@aurea/contracts";
import { Campo, Card, inputClass } from "./campos";
import { ConfirmarAlteracoesModal } from "./ConfirmarAlteracoesModal";
import { HistoricoNome } from "./HistoricoNome";
import { useAlterarNomeEstabelecimento, useEstabelecimento } from "../hooks/useEstabelecimento";
import { useAuth } from "../contexts/AuthContext";
import { useToast } from "../contexts/ToastContext";
import { mensagemErro } from "../lib/erros";

/** Base pública do agendamento, a mesma do preview do cadastro. Sem env, só o slug. */
const AGENDAR_URL = (import.meta.env.VITE_AGENDAR_URL as string | undefined)?.replace(/\/+$/, "");

type FormNome = { nome: string };

/**
 * Nome do estabelecimento (core/0016) — card próprio, com form, badge e confirmação. É uma rota de
 * core (`/estabelecimento`), fora do portão de entitlement.
 *
 * Mora na tela **Conta** desde a core/0040 (#78), fora do paywall: um lojista com a assinatura
 * vencida renomeia pela tela. Antes ficava na Personalização (D1 da 0016), atrás do paywall.
 *
 * - **Histórico (core/0040, #77a):** o dono vê "Alterações do nome" abaixo do form
 *   (`HistoricoNome`, que só é montado para ele — a query nem existe para os outros papéis).
 * - **Só o dono altera** (`user.role === "owner"`). Para os outros papéis o campo fica
 *   desabilitado com a explicação — a api recusaria com `403` de qualquer forma; a tela só não
 *   oferece uma porta trancada.
 * - **O link público não muda** com o nome: é o que o lojista já divulgou. Fica visível, só
 *   leitura, para deixar isso claro.
 * - A validação é a do contrato (`NomeEstabelecimento`): o nome aparece na página pública e nos
 *   e-mails, e a api aplica a mesma regra.
 */
export function CardEstabelecimento() {
  const { data, isLoading } = useEstabelecimento();
  const salvar = useAlterarNomeEstabelecimento();
  const { user } = useAuth();
  const toast = useToast();
  const podeEditar = user?.role === "owner";

  const {
    register,
    handleSubmit,
    reset,
    formState: { isDirty, errors }
  } = useForm<FormNome>({ resolver: zodResolver(AlterarNomeEstabelecimentoInput) });
  const [pendente, setPendente] = useState<string | null>(null);

  useEffect(() => {
    if (data) reset({ nome: data.nome });
  }, [data, reset]);

  if (isLoading || !data) return null;

  function onSubmit({ nome }: FormNome) {
    // `nome` já chega com trim (o resolver aplica o schema do contrato).
    if (nome === data!.nome) {
      toast.info("Nenhuma alteração para salvar.");
      reset({ nome: data!.nome });
      return;
    }
    setPendente(nome);
  }

  function confirmar() {
    if (!pendente) return;
    salvar.mutate(
      { nome: pendente },
      {
        onSuccess: () => {
          toast.sucesso("Nome do estabelecimento atualizado.");
          setPendente(null);
        },
        onError: (e) => {
          toast.erro(mensagemErro(e));
          setPendente(null);
        }
      }
    );
  }

  return (
    <Card className={isDirty ? "ring-2 ring-amber-300" : ""}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold text-gray-800">Estabelecimento</p>
          {isDirty && (
            <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
              ● Alterações não salvas
            </span>
          )}
        </div>

        <Campo
          label="Nome do estabelecimento"
          erro={errors.nome?.message}
          dica="Aparece na sua página de agendamento, nos e-mails e nas mensagens aos clientes."
        >
          <input
            className={inputClass}
            type="text"
            autoComplete="organization"
            maxLength={NOME_ESTABELECIMENTO_MAX}
            disabled={!podeEditar}
            {...register("nome")}
          />
        </Campo>
        {!podeEditar && (
          <p className="text-xs text-gray-500">Só o dono da conta pode alterar o nome.</p>
        )}

        <div className="rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-600">
          Seu link de agendamento continua o mesmo:{" "}
          <span className="font-medium text-gray-800">
            {AGENDAR_URL ? `${AGENDAR_URL}/` : ".../"}
            {data.slug}
          </span>
        </div>

        {podeEditar && (
          <div className="flex justify-end">
            <Button type="submit" disabled={!isDirty || salvar.isPending}>
              Salvar nome
            </Button>
          </div>
        )}
      </form>

      {podeEditar && (
        <div className="mt-4">
          <HistoricoNome />
        </div>
      )}

      <ConfirmarAlteracoesModal
        aberto={pendente !== null}
        titulo="Alterar o nome?"
        mudancas={pendente ? [{ rotulo: "Nome do estabelecimento", de: data.nome, para: pendente }] : []}
        salvando={salvar.isPending}
        onConfirmar={confirmar}
        onCancelar={() => setPendente(null)}
      />
    </Card>
  );
}
