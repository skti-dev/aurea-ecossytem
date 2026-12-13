import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { EsqueciSenhaInput, SEGUNDOS_ENTRE_ENVIOS } from "@aurea/contracts";
import { Button } from "@aurea/ui";
import { useToast } from "../contexts/ToastContext";
import { esqueciSenha } from "../lib/api/senha";
import { mensagemErro } from "../lib/erros";

const inputClass =
  "w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-aurea-500 focus:outline-none focus:ring-1 focus:ring-aurea-400";

/**
 * "Esqueci minha senha" (0007) — o pedido do link.
 *
 * ⚠️ **A copy não pode afirmar que enviou.** A API responde 202 em todo desfecho, exista ou
 * não conta para o endereço (decisão do Augusto sobre enumeração), então a tela repete essa
 * ambiguidade de propósito: "se existir uma conta…". Dizer "enviamos" afirmaria mais do que a
 * resposta permite saber — mesma honestidade que a `VerifiqueEmailPage` já pratica no reenvio.
 *
 * ⚠️ Uma tela, **dois estados internos** (formulário → "olhe sua caixa"), e não duas rotas. A
 * 0006 usou rota separada + `location.state` porque lá o e-mail vinha de outra tela; aqui ele é
 * digitado nesta mesma página, então o state externo seria cerimônia.
 *
 * Cor: `aurea-*`, como todas as telas **pré-sessão**. A rampa `primaria-*` do white-label vale
 * para o painel logado; aqui não há tenant resolvido, então ela seria a cor de ninguém.
 */
export function EsqueciSenhaPage() {
  const toast = useToast();
  const [enviadoPara, setEnviadoPara] = useState<string | null>(null);
  const [segundos, setSegundos] = useState(0);
  // O `isSubmitting` do react-hook-form só cobre o formulário. O reenvio é um clique solto,
  // então precisa do próprio estado — e ele não é enfeite: sem desabilitar durante a chamada,
  // um duplo-clique gasta DOIS dos 3 envios que a pessoa tem na janela.
  const [reenviando, setReenviando] = useState(false);

  const {
    register,
    handleSubmit,
    getValues,
    formState: { errors, isSubmitting }
  } = useForm<EsqueciSenhaInput>({ resolver: zodResolver(EsqueciSenhaInput) });

  // Trava local espelhando o intervalo do servidor: sem ela a pessoa clica cinco vezes,
  // consome o teto de envios da própria conta e fica sem link quando precisar.
  useEffect(() => {
    if (segundos <= 0) return;
    const t = setTimeout(() => setSegundos((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [segundos]);

  async function onSubmit(data: EsqueciSenhaInput) {
    try {
      await esqueciSenha(data.email);
      setEnviadoPara(data.email);
      setSegundos(SEGUNDOS_ENTRE_ENVIOS);
    } catch (e) {
      toast.erro(mensagemErro(e, "Não foi possível enviar agora. Tente em alguns instantes."));
    }
  }

  async function reenviar() {
    setReenviando(true);
    try {
      await esqueciSenha(getValues("email"));
      toast.sucesso("Se existir uma conta com esse e-mail, o link acabou de sair.");
      setSegundos(SEGUNDOS_ENTRE_ENVIOS);
    } catch (e) {
      toast.erro(mensagemErro(e, "Não foi possível reenviar agora."));
    } finally {
      setReenviando(false);
    }
  }

  if (enviadoPara) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
        <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-aurea-50 text-2xl">
            ✉️
          </div>

          <div className="space-y-1">
            <h1 className="text-xl font-bold text-aurea-600">Confira seu e-mail</h1>
            {/* "Se existir", nunca "enviamos" — ver o aviso no topo do arquivo. */}
            <p className="text-sm text-gray-600">
              Se existir uma conta com <strong className="break-all">{enviadoPara}</strong>,
              enviamos um link para você criar uma senha nova.
            </p>
          </div>

          <p className="rounded-md bg-gray-50 px-3 py-2 text-left text-xs text-gray-600">
            Não achou? Veja a caixa de <strong>spam</strong> e a aba de{" "}
            <strong>promoções</strong>. O link vale por <strong>1 hora</strong>.
          </p>

          {/*
            O segundo estado em que a pessoa pode estar, e ele não é raro: quem se cadastrou e
            nunca confirmou o e-mail NÃO TEM CONTA — o login diz "credenciais inválidas" e esta
            tela diz "se existir uma conta". Sem esta frase, ela fica num laço sem saída, que é
            exatamente o atendimento humano que a 0007 existe para eliminar.
            A frase é igual para todo mundo, então não enumera nada.
          */}
          <p className="rounded-md bg-amber-50 px-3 py-2 text-left text-xs text-amber-900">
            Começou um cadastro e não chegou a confirmar o e-mail? Então a conta ainda não
            existe —{" "}
            <Link to="/onboarding" className="font-medium underline">
              faça o cadastro
            </Link>{" "}
            para criá-la.
          </p>

          <Button
            type="button"
            className="w-full"
            disabled={reenviando || segundos > 0}
            onClick={reenviar}
          >
            {reenviando
              ? "Enviando…"
              : segundos > 0
                ? `Reenviar em ${segundos}s`
                : "Reenviar o link"}
          </Button>

          <p className="text-sm text-gray-500">
            <Link to="/login" className="font-medium text-aurea-600 hover:underline">
              Voltar para o login
            </Link>
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
      <form
        onSubmit={handleSubmit(onSubmit)}
        className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-sm"
      >
        <div className="text-center">
          <h1 className="text-xl font-bold text-aurea-600">Esqueceu a senha?</h1>
          <p className="text-sm text-gray-500">
            Informe o e-mail da sua conta e enviamos um link para você criar uma senha nova.
          </p>
        </div>

        <div className="space-y-1">
          <label htmlFor="esqueci-senha-email" className="text-sm font-medium text-gray-700">E-mail</label>
          <input
            id="esqueci-senha-email"
            className={inputClass}
            type="email"
            autoComplete="email"
            autoFocus
            {...register("email")}
          />
          {errors.email && <p className="text-xs text-red-600">Informe um e-mail válido.</p>}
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
          {isSubmitting ? "Enviando…" : "Enviar link"}
        </Button>

        <p className="text-center text-sm text-gray-500">
          Lembrou?{" "}
          <Link to="/login" className="font-medium text-aurea-600 hover:underline">
            Entrar
          </Link>
        </p>
      </form>
    </main>
  );
}
