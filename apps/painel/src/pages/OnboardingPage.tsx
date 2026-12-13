import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { DIAS_TRIAL, OnboardingInput, SENHA_MIN, gerarSlug } from "@aurea/contracts";
import { Button } from "@aurea/ui";
import { Link2 } from "lucide-react";
import { useToast } from "../contexts/ToastContext";
import { CampoSenha } from "../components/CampoSenha";
import { MedidorSenha } from "../components/MedidorSenha";
import { onboarding } from "../lib/api/onboarding";
import { mensagemErro } from "../lib/erros";

const inputClass =
  "w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-aurea-500 focus:outline-none focus:ring-1 focus:ring-aurea-400";

/** Host público do agendamento (para o preview do link). Sem env, mostra `.../slug`. */
const AGENDAR_HOST = (() => {
  const url = import.meta.env.VITE_AGENDAR_URL as string | undefined;
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
})();

/**
 * Cadastro self-serve (0002, endurecido pela 0006).
 *
 * ⚠️ Esta tela **não cria mais o estabelecimento** e **não estabelece sessão**. Ela grava um
 * cadastro pendente e dispara o e-mail; o tenant nasce quando a pessoa clica no link
 * (`ConfirmarCadastroPage`). Por isso a promessa do cabeçalho mudou junto — a antiga
 * ("comece a usar na hora") virou mentira com o passo de confirmação no meio.
 *
 * ⚠️ **Não há escolha de plano aqui, e a ausência é a decisão** (emenda de 2026-08-18). A 0006
 * chegou a pôr um seletor dos três degraus neste formulário, e ele saiu: o teste grátis roda
 * sempre no básico, então escolher Premium aqui não mudava nada durante os 14 dias. O sintoma
 * era a copy que o seletor exigia — um parágrafo cuja única função era desdizer o que o
 * formulário acabara de sugerir. A conversa de plano acontece no painel, na tela de
 * Assinatura, com o produto já na frente da pessoa.
 */
export function OnboardingPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const [verSenha, setVerSenha] = useState(false);
  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors, isSubmitting }
  } = useForm<OnboardingInput>({ resolver: zodResolver(OnboardingInput) });

  // Preview ao vivo: o slug é derivado localmente (mesma função da API). A UNICIDADE é
  // do servidor — se colidir, ele sufixa (-2, -3…) e o valor final volta na confirmação.
  const nomeEstabelecimentoDigitado = watch("nomeEstabelecimento") ?? "";
  const slugPreview = nomeEstabelecimentoDigitado.trim()
    ? gerarSlug(nomeEstabelecimentoDigitado)
    : "";

  // Alimentam o medidor: senha derivada do nome/e-mail/estabelecimento é recusada pela MESMA
  // função no servidor, então a tela avisa antes de a pessoa enviar e levar um 400.
  const senhaDigitada = watch("senha") ?? "";
  const nomeDigitado = watch("nome") ?? "";
  const emailDigitado = watch("email") ?? "";

  async function onSubmit(data: OnboardingInput) {
    try {
      const { email } = await onboarding(data);
      navigate("/verifique-email", { replace: true, state: { email } });
    } catch (e) {
      const err = e as { response?: { data?: { code?: string } } };
      if (err?.response?.data?.code === "EMAIL_IN_USE") {
        setError("email", { message: "Este e-mail já está em uso." });
      }
      toast.erro(mensagemErro(e, "Não foi possível iniciar o cadastro."));
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
      <form
        onSubmit={handleSubmit(onSubmit)}
        className="w-full max-w-sm space-y-5 rounded-xl bg-white p-6 shadow-sm sm:p-8"
      >
        <div className="space-y-1 text-center">
          <h1 className="text-xl font-bold text-aurea-600">Crie seu estabelecimento</h1>
          <p className="text-sm text-gray-500">
            Confirme seu e-mail e comece a usar o agendamento.{" "}
            <strong>{DIAS_TRIAL} dias grátis</strong>, sem cartão.
          </p>
        </div>

        <div className="space-y-1">
          <label htmlFor="cadastro-estabelecimento" className="text-sm font-medium text-gray-700">
            Nome do estabelecimento
          </label>
          <input
            id="cadastro-estabelecimento"
            className={inputClass}
            type="text"
            autoComplete="organization"
            placeholder="Ex.: Barbearia do Zé"
            aria-describedby="cadastro-estabelecimento-link"
            {...register("nomeEstabelecimento")}
          />
          {errors.nomeEstabelecimento && (
            // A mensagem vem do contrato (core/0016): além do tamanho, a regra agora recusa
            // quebra de linha, tabulação e caracteres invisíveis — um texto fixo de "2 letras"
            // mentiria sobre o motivo.
            <p className="text-xs text-red-600">{errors.nomeEstabelecimento.message}</p>
          )}
          {/* Preview ao vivo do link público — uma linha de dica, não mais uma caixa (core/0052). */}
          <p id="cadastro-estabelecimento-link" className="flex items-start gap-1.5 text-xs text-gray-500">
            <Link2 size={14} aria-hidden="true" className="mt-px shrink-0 text-gray-400" />
            {slugPreview ? (
              <span className="min-w-0 break-all">
                Seu link público será{" "}
                <span className="font-semibold text-aurea-600">
                  {AGENDAR_HOST ? `${AGENDAR_HOST}/` : ".../"}
                  {slugPreview}
                </span>
              </span>
            ) : (
              <span>O nome vira o seu link público de agendamento.</span>
            )}
          </p>
        </div>

        <div className="space-y-1">
          <label htmlFor="cadastro-nome" className="text-sm font-medium text-gray-700">Seu nome</label>
          <input
            id="cadastro-nome"
            className={inputClass}
            type="text"
            autoComplete="name"
            {...register("nome")}
          />
          {errors.nome && (
            <p className="text-xs text-red-600">Informe seu nome (ao menos 2 letras).</p>
          )}
        </div>

        <div className="space-y-1">
          <label htmlFor="cadastro-email" className="text-sm font-medium text-gray-700">E-mail</label>
          <input
            id="cadastro-email"
            className={inputClass}
            type="email"
            autoComplete="email"
            {...register("email")}
          />
          {errors.email && (
            <p className="text-xs text-red-600">
              {errors.email.message ?? "E-mail inválido."}
            </p>
          )}
          <p className="text-xs text-gray-500">
            Enviaremos um link de confirmação para este endereço.
          </p>
        </div>

        <div className="space-y-1">
          <label htmlFor="cadastro-senha" className="text-sm font-medium text-gray-700">Senha</label>
          {/* O olho mostra as duas senhas de uma vez: a confirmação segue o mesmo estado, como antes. */}
          <CampoSenha
            id="cadastro-senha"
            registro={register("senha")}
            visivel={verSenha}
            onAlternar={() => setVerSenha((v) => !v)}
            autoComplete="new-password"
            invalido={!!errors.senha}
            descritoPor="cadastro-senha-dica"
          />
          {errors.senha ? (
            <p id="cadastro-senha-dica" className="text-xs text-red-600">
              {errors.senha.message}
            </p>
          ) : (
            <p id="cadastro-senha-dica" className="text-xs text-gray-500">
              Ao menos {SENHA_MIN} caracteres. Uma frase é mais segura que uma palavra.
            </p>
          )}
          <MedidorSenha
            senha={senhaDigitada}
            contexto={[emailDigitado, nomeDigitado, nomeEstabelecimentoDigitado]}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="cadastro-senha-confirmacao" className="text-sm font-medium text-gray-700">Confirme a senha</label>
          <input
            id="cadastro-senha-confirmacao"
            className={inputClass}
            type={verSenha ? "text" : "password"}
            autoComplete="new-password"
            {...register("confirmacaoSenha")}
          />
          {errors.confirmacaoSenha && (
            <p className="text-xs text-red-600">
              {errors.confirmacaoSenha.message ?? "As senhas não conferem."}
            </p>
          )}
        </div>

        {/* Honeypot anti-bot: invisível para humanos; bots preenchem e são rejeitados. */}
        <input
          type="text"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          className="hidden"
          {...register("website")}
        />

        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? "Enviando…" : "Criar estabelecimento"}
        </Button>

        <p className="text-center text-sm text-gray-500">
          Já tem conta?{" "}
          <Link to="/login" className="font-medium text-aurea-600 hover:underline">
            Entrar
          </Link>
        </p>
      </form>
    </main>
  );
}
