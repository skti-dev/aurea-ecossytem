import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "../contexts/ToastContext";
import { KEY_RECEBIMENTOS } from "../hooks/useRecebimentos";
import { confirmarVinculoRecebimento } from "../lib/api/recebimentos";
import { mensagemErro } from "../lib/erros";
import { ehRespostaDeOutraSessao } from "../lib/sessao";
import {
  TEXTO_VINCULO_CANCELADO,
  TEXTO_VINCULO_ERRO,
  TEXTO_VINCULO_OK,
  lerRetornoVinculo,
  reservarEnvioDoCodigo
} from "../lib/recebimentos";

const CAMINHO = "/recebimentos/vinculo";

/**
 * VOLTA DO STRIPE no vínculo da conta que o lojista já tem (core/0041, #132). O Stripe devolve o dono para cá com
 * `?code=…&state=…` (ou `?error=access_denied`), e esta página manda UM `POST /recebimentos/vinculo/confirmar`.
 *
 * ⚠️ Trocar o mesmo código duas vezes REVOGA a conexão no Stripe. Quem garante o uso único é o servidor (o `state` é
 * consumido antes de falar com o Stripe); esta página é defesa em profundidade, em camadas:
 *
 * 1. **`replaceState` antes de qualquer chamada, em TODO ramo** (E17): F5, "voltar" e uma remontagem da árvore (troca de
 *    sessão) encontram a URL limpa — e caem no ramo "inválido", que volta em silêncio para Recebimentos, sem mostrar
 *    erro depois de um vínculo que deu certo;
 * 2. **`useRef`** contra o efeito duplo do StrictMode, e a **guarda de módulo** (`reservarEnvioDoCodigo`) contra um ref
 *    que nasce vazio numa remontagem de verdade;
 * 3. **sem flag de cancelamento no cleanup** (E16): no StrictMode a 2ª execução sai pela guarda, e uma flag faria a 1ª
 *    ignorar a resposta — a tela ficaria presa em "Ligando…". Quem descarta resposta velha é a época da sessão: uma
 *    resposta de outra sessão chega como `RespostaDeOutraSessao`, e aí não se faz nada (a árvore nova resolve).
 *
 * `no-referrer`: o código não vaza pelo Referer (padrão de `RedefinirSenhaPage`). `error_description` nunca é lida:
 * é texto refletido da URL. Dentro do `AppLayout`, fora do paywall, como Recebimentos.
 */
export function RecebimentosVinculoPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const jaLeu = useRef(false);

  useEffect(() => {
    if (jaLeu.current) return;
    jaLeu.current = true;

    const retorno = lerRetornoVinculo(new URLSearchParams(window.location.search));
    window.history.replaceState({}, "", CAMINHO);

    const voltar = (destino = "/recebimentos") => navigate(destino, { replace: true });

    if (retorno.tipo === "invalido") {
      voltar();
      return;
    }
    if (retorno.tipo === "cancelado") {
      toast.info(TEXTO_VINCULO_CANCELADO);
      voltar();
      return;
    }
    if (retorno.tipo === "erro") {
      toast.erro(TEXTO_VINCULO_ERRO);
      voltar();
      return;
    }
    if (!reservarEnvioDoCodigo(retorno.code)) {
      voltar();
      return;
    }

    void (async () => {
      try {
        const conta = await confirmarVinculoRecebimento({ code: retorno.code, state: retorno.state });
        // ⚠️ Síncrono logo depois do `await` — premissa da época de sessão (`lib/sessao.ts`).
        queryClient.setQueryData(KEY_RECEBIMENTOS, conta);
        toast.sucesso(TEXTO_VINCULO_OK);
        // `?cadastro=retorno` liga a reconsulta curta da tela (o webhook chega segundos depois).
        voltar("/recebimentos?cadastro=retorno");
      } catch (e) {
        if (ehRespostaDeOutraSessao(e)) return;
        toast.erro(mensagemErro(e));
        void queryClient.invalidateQueries({ queryKey: KEY_RECEBIMENTOS });
        voltar();
      }
    })();
  }, [navigate, toast, queryClient]);

  return (
    <>
      <meta name="referrer" content="no-referrer" />
      <div role="status" className="p-2 text-sm text-gray-500">
        Ligando a sua conta do Stripe…
      </div>
    </>
  );
}
