import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { SENHA_MAX } from "@aurea/contracts";
import { Button } from "@aurea/ui";
import { AlertTriangle, ShieldCheck, Trash2 } from "lucide-react";
import { AjudaRecolhivel } from "../components/AjudaRecolhivel";
import { CampoSenha } from "../components/CampoSenha";
import { useAuth } from "../contexts/AuthContext";
import { useToast } from "../contexts/ToastContext";
import { confirmarCadastro, descartarCadastro } from "../lib/api/onboarding";
import { descartePossivel, destinoDoErroConfirmacao } from "../lib/confirmarCadastro";
import { codigoErro, mensagemErro, statusErro } from "../lib/erros";

/** Só o campo da tela. A regra de verdade é o `ConfirmarCadastroInput` da api: a senha tem de ser a do cadastro. */
const Campos = z.object({
  senha: z.string().min(1, "Digite a senha que você criou no cadastro.").max(SENHA_MAX)
});
type Campos = z.infer<typeof Campos>;

type Fase = "lendo" | "formulario" | "erro" | "descartado";

/**
 * Confirmação do cadastro (0006) — o passo em que o estabelecimento realmente nasce.
 *
 * ## A senha do cadastro é pedida aqui (core/0027, #186)
 *
 * Até a 0027 esta tela confirmava ao abrir: o link sozinho criava a conta com a senha gravada no cadastro pendente. Só
 * que essa senha é de quem fez o ÚLTIMO cadastro com o endereço — qualquer pessoa —, e o link é de quem tem a caixa. O
 * atacante refazia o cadastro com o e-mail da vítima e uma senha dele; ela clicava no link e entrava numa conta cuja
 * senha ele sabia. Agora a conta só nasce com o link E a senha do cadastro. Quem não lembra a senha (ou não foi quem
 * fez o cadastro) descarta o cadastro por aqui mesmo — sem senha — e faz de novo.
 *
 * ## O token é portador (ajuste A3 do `invariantes-guard` da 0006)
 *
 * Ele chega na query string, e query string vaza — histórico do navegador, cabeçalho `Referer`, log de acesso. Por isso:
 * 1. o token é lido UMA vez, no primeiro efeito, e imediatamente apagado da URL (`replaceState`) — o formulário só
 *    aparece depois disso (a fase `"lendo"` cobre o primeiro render);
 * 2. a rota declara `Referrer-Policy: no-referrer` (a meta abaixo);
 * 3. esta tela não carrega recurso de terceiro — nada de fonte, script ou imagem externa.
 *
 * O token fica num `useRef`, nunca em storage. ⚠️ O StrictMode monta duas vezes em dev, e o `useSearchParams` NÃO
 * enxerga o `replaceState` — a segunda montagem ainda leria o token dos `params`. A guarda é o próprio `useRef`: se
 * ele já tem token, o efeito só passa para o formulário.
 *
 * Como o link agora fica em memória enquanto a pessoa digita, um F5 o perde (a URL já está limpa) — mas ele continua
 * valendo no e-mail: a tela de "não deu" diz para reabrir o e-mail antes de mandar refazer o cadastro.
 */
export function ConfirmarCadastroPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { estabelecerSessao } = useAuth();

  const token = useRef<string | null>(null);
  const [fase, setFase] = useState<Fase>("lendo");
  const [erro, setErro] = useState<{ mensagem: string; podeDescartar: boolean; semLink: boolean } | null>(null);
  const [verSenha, setVerSenha] = useState(false);
  const [descartando, setDescartando] = useState(false);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting }
  } = useForm<Campos>({ resolver: zodResolver(Campos) });

  useEffect(() => {
    if (token.current) {
      setFase("formulario");
      return;
    }
    const daUrl = params.get("token");

    // Tira o token da URL antes de qualquer outra coisa. `replaceState` não recarrega e não
    // deixa entrada nova no histórico — a URL com token some do botão "voltar".
    window.history.replaceState({}, "", "/confirmar-cadastro");

    if (!daUrl) {
      setErro({
        mensagem: "Este endereço não tem o link de confirmação. Abra de novo o e-mail que enviamos e clique no botão.",
        podeDescartar: false,
        semLink: true
      });
      setFase("erro");
      return;
    }
    token.current = daUrl;
    setFase("formulario");
  }, [params]);

  async function onSubmit({ senha }: Campos) {
    if (!token.current) return;
    try {
      const res = await confirmarCadastro(token.current, senha);
      estabelecerSessao(res);
      toast.sucesso("Estabelecimento criado! Bem-vindo(a) ao painel.");
      navigate("/", { replace: true });
    } catch (e) {
      const codigo = codigoErro(e);
      const destino = destinoDoErroConfirmacao(codigo, statusErro(e));
      if (destino === "campo") {
        // core/0042 (#191): refazer o cadastro há pouco (ou com o teto de envios atingido) não grava a senha nova (R2 da
        // 0027) — a mensagem diz por quê e qual a saída.
        setError("senha", {
          message:
            "Essa não é a senha deste cadastro. Se você refez o cadastro há pouco (ou pediu vários e-mails seguidos), pode " +
            "valer a senha do cadastro anterior — ou descarte este cadastro e faça de novo."
        });
        return;
      }
      if (destino === "toast") {
        toast.erro(mensagemErro(e, "Não foi possível confirmar agora. Tente de novo em instantes."));
        return;
      }
      setErro({
        mensagem: mensagemErro(e, "Não foi possível confirmar o cadastro."),
        podeDescartar: descartePossivel(codigo),
        semLink: false
      });
      setFase("erro");
    }
  }

  async function descartar() {
    if (!token.current) return;
    setDescartando(true);
    try {
      await descartarCadastro(token.current);
      token.current = null;
      setFase("descartado");
    } catch (e) {
      if (destinoDoErroConfirmacao(codigoErro(e), statusErro(e)) === "toast") {
        toast.erro("Não foi possível descartar agora. Tente de novo em instantes.");
        return;
      }
      setErro({ mensagem: mensagemErro(e, "Não foi possível descartar o cadastro."), podeDescartar: false, semLink: false });
      setFase("erro");
    } finally {
      setDescartando(false);
    }
  }

  const meta = <meta name="referrer" content="no-referrer" />;

  if (fase === "lendo") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
        {meta}
        <p className="text-sm text-gray-500">Abrindo seu link…</p>
      </main>
    );
  }

  if (fase === "descartado") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
        {meta}
        <div className="w-full max-w-sm space-y-5 rounded-xl bg-white p-6 text-center shadow-sm sm:p-8">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-gray-100 text-gray-500">
            <Trash2 size={26} aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-bold text-gray-800">Cadastro descartado</h1>
            <p className="text-sm text-gray-600">
              Nenhuma conta foi criada. Se quiser usar o Aurea com este e-mail, faça o cadastro de novo — com uma senha
              que só você sabe.
            </p>
          </div>
          {/* Botão que navega, não <button> dentro de <a>: o <a> inline engolia o espaço acima (colava no texto). */}
          <Button type="button" className="w-full" onClick={() => navigate("/onboarding")}>
            Fazer o cadastro
          </Button>
        </div>
      </main>
    );
  }

  if (fase === "erro" && erro) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
        {meta}
        <div className="w-full max-w-sm space-y-5 rounded-xl bg-white p-6 text-center shadow-sm sm:p-8">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-red-50 text-red-600">
            <AlertTriangle size={28} aria-hidden="true" />
          </div>
          <h1 className="text-xl font-bold text-gray-800">Não deu para confirmar</h1>
          <p className="text-sm text-gray-600">{erro.mensagem}</p>
          {!erro.semLink && (
            <p className="text-xs text-gray-500">
              Links de confirmação valem por 24 horas e só podem ser usados uma vez.
            </p>
          )}
          {erro.podeDescartar && (
            <Button type="button" className="w-full" disabled={descartando} onClick={descartar}>
              {descartando ? "Descartando…" : "Descartar este cadastro"}
            </Button>
          )}
          <Button
            type="button"
            variant={erro.podeDescartar ? "outline" : undefined}
            className="w-full"
            onClick={() => navigate("/onboarding")}
          >
            Fazer o cadastro de novo
          </Button>
          <p className="text-sm text-gray-500">
            Já tem conta?{" "}
            <Link to="/login" className="font-medium text-aurea-600 hover:underline">
              Entrar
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
        className="w-full max-w-sm space-y-5 rounded-xl bg-white p-6 shadow-sm sm:p-8"
      >
        <div className="space-y-1 text-center">
          <h1 className="text-xl font-bold text-aurea-600">Confirme seu cadastro</h1>
          <p className="text-sm text-gray-500">
            Para criar seu estabelecimento, digite a senha que você criou no cadastro.
          </p>
        </div>

        <div className="space-y-1">
          <label htmlFor="confirmar-cadastro-senha" className="text-sm font-medium text-gray-700">
            Senha que você criou no cadastro
          </label>
          <CampoSenha
            id="confirmar-cadastro-senha"
            registro={register("senha")}
            visivel={verSenha}
            onAlternar={() => setVerSenha((v) => !v)}
            autoComplete="current-password"
            autoFocus
            invalido={!!errors.senha}
            descritoPor={errors.senha ? "confirmar-cadastro-senha-erro" : undefined}
          />
          {errors.senha && (
            <p id="confirmar-cadastro-senha-erro" className="text-xs text-red-600">
              {errors.senha.message}
            </p>
          )}
        </div>

        <Button type="submit" className="w-full" disabled={isSubmitting || descartando}>
          {isSubmitting ? "Confirmando…" : "Confirmar e entrar"}
        </Button>

        {/*
          core/0052: este aviso fica À VISTA, sempre — é a defesa contra quem refaz o cadastro com o e-mail da vítima e
          manda a senha para ela "usar aqui" (core/0027, #186). Não vai para dentro de ajuda recolhida.
        */}
        <p className="flex items-start gap-2 rounded-md bg-gray-50 px-3 py-2 text-left text-xs text-gray-600">
          <ShieldCheck size={16} aria-hidden="true" className="mt-px shrink-0 text-aurea-600" />
          <span>Nunca enviamos senha por e-mail. Se alguém te passou uma senha para usar aqui, não use.</span>
        </p>

        {/* core/0042 (#195): a senha gerada pelo navegador mora no aparelho do cadastro (R6 da 0027). */}
        <AjudaRecolhivel titulo="O navegador criou a senha para você?">
          <p>
            A senha gerada pelo navegador ou pelo gerenciador de senhas fica salva no aparelho em que você fez o
            cadastro. Abra este link nesse aparelho — ou descarte este cadastro aqui embaixo e faça de novo.
          </p>
        </AjudaRecolhivel>

        <p className="text-center text-sm text-gray-500">
          Não lembra a senha, ou não foi você quem fez o cadastro?{" "}
          <button
            type="button"
            onClick={descartar}
            disabled={descartando || isSubmitting}
            className="font-medium text-aurea-600 hover:underline disabled:opacity-50"
          >
            {descartando ? "Descartando…" : "Descartar este cadastro"}
          </button>
        </p>
      </form>
    </main>
  );
}
