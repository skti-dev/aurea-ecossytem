import { useEffect, useState } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { SEGUNDOS_ENTRE_ENVIOS } from "@aurea/contracts";
import { Button } from "@aurea/ui";
import { MailCheck, Smartphone } from "lucide-react";
import { AjudaRecolhivel } from "../components/AjudaRecolhivel";
import { useToast } from "../contexts/ToastContext";
import { reenviarConfirmacao } from "../lib/api/onboarding";

/**
 * "Verifique seu e-mail" (0006) — a tela que existe porque o cadastro ganhou um passo.
 *
 * Ela carrega o peso do atrito que a spec assumiu: é aqui que a pessoa pode desistir. Por isso
 * diz **para qual endereço** foi (o typo é a causa número um de "não chegou"), avisa do spam
 * — o remetente é global e não há SPF/DKIM por tenant (#24 do roadmap) — e oferece reenvio.
 *
 * ⚠️ **Esta tela aparece também quando nada foi enviado** (core/0027, #188). O `POST /onboarding` responde o mesmo
 * `202` com ou sem cadastro pendente — inclusive quando a pessoa refez o cadastro cedo demais ou passou do teto de
 * envios, casos em que nada é gravado. Antes ela via "aguarde um minuto"; agora vê esta tela, que por isso diz que o
 * link do e-mail anterior continua valendo e que por ele dá para descartar o cadastro e começar de novo.
 */
export function VerifiqueEmailPage() {
  const { state } = useLocation();
  const toast = useToast();
  const email = (state as { email?: string } | null)?.email;

  const [segundos, setSegundos] = useState(SEGUNDOS_ENTRE_ENVIOS);
  const [reenviando, setReenviando] = useState(false);

  // Trava local espelhando o intervalo do servidor: sem ela a pessoa clica cinco vezes,
  // consome o teto de envios do próprio cadastro e fica sem reenvio quando precisar.
  useEffect(() => {
    if (segundos <= 0) return;
    const t = setTimeout(() => setSegundos((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [segundos]);

  // Sem e-mail no state a tela não tem o que dizer (acesso direto pela URL, ou refresh).
  if (!email) return <Navigate to="/onboarding" replace />;

  async function reenviar() {
    setReenviando(true);
    try {
      await reenviarConfirmacao(email!);
      // A API responde 202 em todo desfecho — inclusive quando não reenviou nada. A tela
      // repete essa ambiguidade de propósito: prometer "enviamos" seria afirmar mais do que
      // a resposta permite saber.
      toast.sucesso("Se houver um cadastro pendente, o link acabou de sair.");
      setSegundos(SEGUNDOS_ENTRE_ENVIOS);
    } catch {
      toast.erro("Não foi possível reenviar agora. Tente em alguns instantes.");
    } finally {
      setReenviando(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
      <div className="w-full max-w-sm space-y-5 rounded-xl bg-white p-6 text-center shadow-sm sm:p-8">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-aurea-50 text-aurea-600">
          <MailCheck size={28} aria-hidden="true" />
        </div>

        <div className="space-y-2">
          <h1 className="text-xl font-bold text-aurea-600">Confirme seu e-mail</h1>
          <p className="text-sm text-gray-600">
            Enviamos um link para <strong className="break-all text-gray-800">{email}</strong>. Clique nele
            para criar seu estabelecimento — vamos pedir a senha que você acabou de criar.
          </p>
        </div>

        {/*
          core/0052: a única orientação que fica à vista — vale para quem RECEBEU o e-mail, então não pode morar atrás
          de "Não recebeu?". core/0042 (#195): a senha criada pelo navegador mora no aparelho do cadastro (R6 da 0027).
        */}
        <p className="flex items-start gap-2 text-left text-xs text-gray-500">
          <Smartphone size={16} aria-hidden="true" className="mt-px shrink-0 text-gray-400" />
          <span>
            O navegador ou o gerenciador de senhas criou a senha para você? Abra o link neste mesmo aparelho.
          </span>
        </p>

        <Button
          type="button"
          className="w-full"
          disabled={reenviando || segundos > 0}
          onClick={reenviar}
        >
          {segundos > 0 ? `Reenviar em ${segundos}s` : "Reenviar o link"}
        </Button>

        <AjudaRecolhivel titulo="Não recebeu o e-mail?">
          <p>
            Veja a caixa de <strong>spam</strong> e a aba de <strong>promoções</strong>. Se o endereço acima estiver
            errado,{" "}
            <Link to="/onboarding" className="font-medium text-aurea-600 hover:underline">
              faça o cadastro de novo
            </Link>{" "}
            com o e-mail certo.
          </p>
          {/* core/0027 (#188): o 202 do cadastro refeito cedo demais não grava nada — o link anterior é que vale. */}
          <p>
            Fez o cadastro há pouco e não chegou e-mail novo? O link do e-mail anterior continua valendo — e por ele
            você também pode descartar o cadastro e começar de novo.
          </p>
        </AjudaRecolhivel>

        <p className="text-sm text-gray-500">
          Já confirmou?{" "}
          <Link to="/login" className="font-medium text-aurea-600 hover:underline">
            Entrar
          </Link>
        </p>
      </div>
    </main>
  );
}
