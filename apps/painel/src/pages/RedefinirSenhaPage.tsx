import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { RedefinirSenhaCampos, SENHA_MIN } from "@aurea/contracts";
import { Button } from "@aurea/ui";
import { useToast } from "../contexts/ToastContext";
import { MedidorSenha } from "../components/MedidorSenha";
import { redefinirSenha } from "../lib/api/senha";
import { mensagemErro } from "../lib/erros";
import { esquecerMotivoDaSaida } from "../lib/sessao";

const inputClass =
  "w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-aurea-500 focus:outline-none focus:ring-1 focus:ring-aurea-400";

/**
 * Redefinição de senha (0007) — a tela que consome o link do e-mail.
 *
 * ## ⚠️ Esta tela NÃO estabelece sessão, e é a diferença central em relação à
 * `ConfirmarCadastroPage`
 *
 * Lá, confirmar o e-mail cria o estabelecimento e já deixa a pessoa logada. Aqui não: a senha
 * é trocada e a pessoa vai para o **login**. Emitir sessão a partir deste token seria um login
 * sem senha por rota anônima — precedente **A2** do `invariantes-guard` da 0006 —, e aqui é
 * pior que lá: na 0006 a sessão nasceria com uma conta recém-criada, vazia; aqui ela daria
 * acesso imediato a uma conta **existente**, com agenda, dados de consumidor final e portal de
 * cobrança dentro.
 *
 * Quem for "completar" este fluxo copiando a `ConfirmarCadastroPage`: o `estabelecerSessao`
 * está ausente de propósito.
 *
 * ## O token é portador (ajuste A3 da 0006, transplantado)
 *
 * Ele chega na query string, e query string vaza — histórico do navegador, cabeçalho `Referer`
 * de qualquer recurso que a página carregue, log de acesso de quem serve o painel. Por isso:
 * 1. o token é lido UMA vez e imediatamente apagado da URL (`replaceState`);
 * 2. a rota declara `Referrer-Policy: no-referrer` (a meta abaixo);
 * 3. esta tela não carrega recurso de terceiro.
 *
 * ⚠️ **E há uma diferença de janela em relação à 0006 que obriga a tratar o F5.** Lá o token é
 * consumido na montagem (milissegundos entre ler e gastar); aqui ele fica em memória
 * **enquanto a pessoa digita a senha** — segundos a minutos, e no meio disso cabe um reload.
 * Depois do `replaceState` a URL está limpa, então nem o reload nem o "voltar" o trazem de
 * volta. Mas o link do e-mail **continua válido** (não foi consumido), então a saída certa é
 * reabrir o e-mail — e NÃO pedir outro link, que queimaria um dos 3 envios da pessoa à toa.
 * Daí os dois estados de falha distintos abaixo.
 */
export function RedefinirSenhaPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();

  const [verSenha, setVerSenha] = useState(false);
  // `null` = ainda lendo; `""` = não havia token na URL (reload/acesso direto).
  const [token, setToken] = useState<string | null>(null);
  const [erroServidor, setErroServidor] = useState<string | null>(null);
  const jaLeu = useRef(false);

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting }
  } = useForm<RedefinirSenhaCampos>({ resolver: zodResolver(RedefinirSenhaCampos) });

  useEffect(() => {
    if (jaLeu.current) return;
    jaLeu.current = true;

    const daUrl = params.get("token") ?? "";

    // Tira o token da URL antes de qualquer outra coisa. `replaceState` não recarrega e não
    // deixa entrada nova no histórico — a URL com token some do botão "voltar".
    window.history.replaceState({}, "", "/redefinir-senha");

    setToken(daUrl);
  }, [params]);

  const senhaDigitada = watch("senha") ?? "";

  async function onSubmit(data: RedefinirSenhaCampos) {
    if (!token) return;
    setErroServidor(null);
    try {
      await redefinirSenha({ token, ...data });
      // Sem `estabelecerSessao` — ver o aviso no topo do arquivo.
      toast.sucesso("Senha alterada. Entre com a senha nova.");
      // core/0038: o cookie revogado que ficou no navegador não pode pôr o aviso "alterada em
      // outro aparelho" por cima do toast desta redefinição.
      esquecerMotivoDaSaida();
      navigate("/login", { replace: true });
    } catch (e) {
      setErroServidor(mensagemErro(e, "Não foi possível redefinir a senha."));
    }
  }

  const meta = <meta name="referrer" content="no-referrer" />;

  if (token === null) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
        {meta}
        <p className="text-sm text-gray-500">Carregando…</p>
      </main>
    );
  }

  /*
   * Estado (i): não havia token na URL. O link do e-mail continua valendo — só sumiu do
   * endereço, que é o que o A3 pediu. A ação principal é reabrir o e-mail; pedir outro link
   * fica como saída secundária, porque ele custa um dos 3 envios da pessoa.
   */
  if (token === "") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
        {meta}
        <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-aurea-50 text-2xl">
            ✉️
          </div>
          <h1 className="text-xl font-bold text-gray-800">Abra o link do e-mail</h1>
          <p className="text-sm text-gray-600">
            Por segurança, o endereço desta página não guarda o link. Volte ao e-mail que
            enviamos e clique no botão de novo — ele continua valendo.
          </p>
          <p className="text-sm text-gray-500">
            O link expirou?{" "}
            <Link to="/esqueci-senha" className="font-medium text-aurea-600 hover:underline">
              Pedir outro
            </Link>
          </p>
        </div>
      </main>
    );
  }

  /*
   * Estado (ii): o servidor recusou o token (inválido, expirado ou já usado — as três dão a
   * mesma resposta de propósito). Aqui sim a ação principal é pedir outro link.
   */
  if (erroServidor) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
        {meta}
        <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-2xl">
            ⚠️
          </div>
          <h1 className="text-xl font-bold text-gray-800">Não deu para redefinir</h1>
          <p className="text-sm text-gray-600">{erroServidor}</p>
          <p className="text-xs text-gray-500">
            Links de redefinição valem por 1 hora e só podem ser usados uma vez.
          </p>
          <Link to="/esqueci-senha">
            <Button type="button" className="w-full">
              Pedir outro link
            </Button>
          </Link>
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
      {meta}
      <form
        onSubmit={handleSubmit(onSubmit)}
        className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-sm"
      >
        <div className="text-center">
          <h1 className="text-xl font-bold text-aurea-600">Crie uma senha nova</h1>
          <p className="text-sm text-gray-500">
            Depois de salvar, você entra no painel com ela.
          </p>
        </div>

        <div className="space-y-1">
          <label htmlFor="redefinir-senha-nova" className="text-sm font-medium text-gray-700">Nova senha</label>
          <input
            id="redefinir-senha-nova"
            className={inputClass}
            type={verSenha ? "text" : "password"}
            autoComplete="new-password"
            autoFocus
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
              {verSenha ? "Ocultar" : "Mostrar"} senha
            </button>
          </div>
          {/*
            `contexto={[]}` — e a limitação é do desenho, não um descuido. No cadastro o medidor
            recebe nome, e-mail e estabelecimento, digitados na mesma tela; aqui a pessoa chegou
            por link, possivelmente de outro aparelho, e a requisição é anônima. O servidor
            AINDA aplica a regra de contexto, então uma senha com o nome do estabelecimento pode
            aparecer como "Forte" aqui e voltar recusada — com o motivo por extenso.
            A saída de mandar os dados da conta para esta tela foi recusada: faria o token virar
            um leitor de dados da conta antes de a senha ser trocada.
          */}
          <MedidorSenha senha={senhaDigitada} contexto={[]} />
        </div>

        <div className="space-y-1">
          <label htmlFor="redefinir-senha-confirmacao" className="text-sm font-medium text-gray-700">Confirme a senha</label>
          <input
            id="redefinir-senha-confirmacao"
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

        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? "Salvando…" : "Salvar nova senha"}
        </Button>

        <p className="rounded-md bg-gray-50 px-3 py-2 text-center text-xs text-gray-600">
          Ao salvar, todas as sessões abertas em outros aparelhos são encerradas.
        </p>
      </form>
    </main>
  );
}
