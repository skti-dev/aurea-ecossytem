import { useState } from "react";
import { useToast } from "../contexts/ToastContext";
import { mensagemErro } from "../lib/erros";

/**
 * Leva o lojista a uma página hospedada do Stripe (checkout ou portal) — extraído da tela de
 * Assinatura (0005) para o recurso travado (core/0039) usar o mesmo caminho.
 *
 * É hook, e não função solta, porque guarda o "indo…" do botão e usa o toast.
 */
export function useIrParaOStripe() {
  const [indoParaOStripe, setIndoParaOStripe] = useState(false);
  const toast = useToast();

  async function irParaOStripe(criar: () => Promise<{ url: string }>) {
    setIndoParaOStripe(true);
    try {
      const { url } = await criar();
      window.location.assign(url);
    } catch (e) {
      // Sem `finally`: no caminho feliz a página já está saindo, e reabilitar o botão só
      // produziria um piscar antes do redirecionamento.
      setIndoParaOStripe(false);
      toast.erro(mensagemErro(e));
    }
  }

  return { indoParaOStripe, irParaOStripe };
}
