import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@aurea/ui";
import { AdminLoginInput, type AdminDesafio } from "@aurea/contracts";
import { entrarComSenha } from "../../lib/api/auth.js";
import { textoDoErro } from "../../lib/textosErro.js";
import { Aviso, Campo, inputClass } from "../../components/campos.js";

/**
 * Passo 1 do login: senha ⇒ **desafio**, nunca sessão.
 *
 * ⚠️ **O erro fica aqui, no formulário.** Não navega, não limpa nada. O interceptor do cliente
 * HTTP reage a `401` **por código**, e `INVALID_CREDENTIALS` não está na allowlist de "a sessão
 * morreu" — se estivesse, digitar a senha errada re-renderizaria o login e engoliria esta
 * mensagem. Ver `lib/sessao401.ts`.
 *
 * ⚠️ **A validação do formulário é `AdminLoginInput` do contrato, e ela não é cosmética:**
 * `POST /admin/login` aceita **5 tentativas por IP a cada 15 minutos**, e um envio com o e-mail
 * pela metade queimaria uma delas para receber um `400` do zod da api. Validar antes de sair
 * daqui é o que impede um erro de digitação de custar 15 minutos de espera. O padrão (react-hook-form
 * + `zodResolver` sobre o schema do contrato) é o mesmo do `LoginPage` do painel.
 */
export function PassoSenha({ aoReceberDesafio }: { aoReceberDesafio: (d: AdminDesafio) => void }) {
  const [erro, setErro] = useState<string | null>(null);
  const [verSenha, setVerSenha] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting }
  } = useForm<AdminLoginInput>({ resolver: zodResolver(AdminLoginInput) });

  async function enviar(dados: AdminLoginInput) {
    setErro(null);
    try {
      aoReceberDesafio(await entrarComSenha(dados));
    } catch (erroApi) {
      setErro(textoDoErro(erroApi));
    }
  }

  return (
    <form onSubmit={handleSubmit(enviar)} className="space-y-4">
      <Campo label="E-mail" erro={errors.email && "Informe um e-mail válido."}>
        <input
          type="email"
          autoComplete="username"
          autoFocus
          className={inputClass}
          {...register("email")}
        />
      </Campo>

      <Campo label="Senha" erro={errors.senha && "Informe a senha."}>
        <div className="relative">
          <input
            type={verSenha ? "text" : "password"}
            autoComplete="current-password"
            className={`${inputClass} pr-10`}
            {...register("senha")}
          />
          <button
            type="button"
            onClick={() => setVerSenha((v) => !v)}
            aria-label={verSenha ? "Ocultar senha" : "Mostrar senha"}
            aria-pressed={verSenha}
            className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-400 hover:text-gray-600"
          >
            {verSenha ? <OlhoFechado /> : <Olho />}
          </button>
        </div>
      </Campo>

      {erro && <Aviso tom="erro">{erro}</Aviso>}

      <Button type="submit" className="w-full" disabled={isSubmitting}>
        {isSubmitting ? "Entrando…" : "Continuar"}
      </Button>
    </form>
  );
}

/** Ícone "mostrar senha" (olho aberto). Mesmo desenho do `LoginPage` do painel. */
function Olho() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/** Ícone "ocultar senha" (olho cortado). */
function OlhoFechado() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c6.5 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3.5 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
      <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
  );
}
