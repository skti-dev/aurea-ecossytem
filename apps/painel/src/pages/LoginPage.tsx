import { useState } from "react";
import { Link } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { LoginInput } from "@aurea/contracts";
import { Button } from "@aurea/ui";
import { CampoSenha } from "../components/CampoSenha";
import { useAuth } from "../contexts/AuthContext";
import { motivoDaSaida } from "../lib/sessao";
import { TEXTO_MOTIVO_SAIDA } from "../lib/sessao401";

const inputClass =
  "w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-aurea-500 focus:outline-none focus:ring-1 focus:ring-aurea-400";

export function LoginPage() {
  const { entrar } = useAuth();
  const [erro, setErro] = useState<string | null>(null);
  /**
   * Por que a pessoa caiu aqui (core/0038, #65) — senha trocada em outro aparelho, ou sessão
   * expirada. Capturado UMA vez, no mount: um foco no meio do formulário revalida o `me` e pode
   * regravar o motivo, e o aviso não pode surgir nem sumir enquanto a pessoa digita (A1/A2).
   */
  const [motivo] = useState(motivoDaSaida);
  const [verSenha, setVerSenha] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting }
  } = useForm<LoginInput>({ resolver: zodResolver(LoginInput) });

  async function onSubmit(data: LoginInput) {
    setErro(null);
    try {
      await entrar(data);
    } catch {
      setErro("Credenciais inválidas.");
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
      <form
        onSubmit={handleSubmit(onSubmit)}
        className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-sm"
      >
        <div className="text-center">
          <h1 className="text-xl font-bold text-aurea-600">Aurea · Painel</h1>
          <p className="text-sm text-gray-500">Entre na sua conta</p>
        </div>

        {motivo && (
          <p
            role="status"
            className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
          >
            {TEXTO_MOTIVO_SAIDA[motivo]}
          </p>
        )}

        <div className="space-y-1">
          <label htmlFor="login-email" className="text-sm font-medium text-gray-700">E-mail</label>
          <input id="login-email" className={inputClass} type="email" {...register("email")} />
          {errors.email && <p className="text-xs text-red-600">E-mail inválido.</p>}
        </div>

        <div className="space-y-1">
          <label htmlFor="login-senha" className="text-sm font-medium text-gray-700">Senha</label>
          <CampoSenha
            id="login-senha"
            registro={register("senha")}
            visivel={verSenha}
            onAlternar={() => setVerSenha((v) => !v)}
          />
          {errors.senha && <p className="text-xs text-red-600">Informe a senha.</p>}
          {/*
            0007 — visível SEM precisar errar a senha antes. Quem já sabe que esqueceu não
            deveria ter que digitar errado uma vez para descobrir que existe uma saída.
          */}
          <div className="text-right">
            <Link
              to="/esqueci-senha"
              className="text-xs font-medium text-aurea-600 hover:underline"
            >
              Esqueci minha senha
            </Link>
          </div>
        </div>

        {erro && <p className="text-sm text-red-600">{erro}</p>}

        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? "Entrando…" : "Entrar"}
        </Button>

        <p className="text-center text-sm text-gray-500">
          Não tem conta?{" "}
          <Link to="/onboarding" className="font-medium text-aurea-600 hover:underline">
            Criar estabelecimento
          </Link>
        </p>
      </form>
    </main>
  );
}
