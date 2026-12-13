import { useEffect, useState } from "react";
import { Button, BottomSheet } from "@aurea/ui";
import type { MeioPagamento } from "@aurea/contracts";
import { useDevolverCortesia } from "../hooks/useReservas";
import { useToast } from "../contexts/ToastContext";
import { codigoErro, mensagemErro } from "../lib/erros";
import { reaisParaTexto, textoParaCentavos } from "../lib/dinheiro";
import { moedaBRL } from "../lib/horario";
import {
  TEXTO_CORTESIA_CONTEXTO,
  dicaValorCortesia,
  tetoCortesia,
  textoCortesiaDestino,
  textoErroCortesia,
  toastCortesia,
  validarValorCortesia
} from "../lib/pagamentoOnline";
import { inputClass } from "./campos";

export interface PagamentoParaCortesia {
  meio: MeioPagamento;
  valorServicosCentavos: number;
  totalCentavos: number;
}

/**
 * "Devolver ao cliente" (agendamento/0050, #141) — só o dono, numa reserva cancelada sem devolução. O valor vem
 * preenchido com o preço dos serviços; o botão mostra o valor que sai ("Devolver R$ 100,00").
 *
 * ⚠️ IRMÃO do `BottomSheet` do detalhe, nunca dentro dele (o `BottomSheet` não usa portal; AJ-7). Usado também pela
 * linha da tela Pagamentos. Durante o envio não fecha. Uma recusa vira toast e fecha (a tela é relida pelo hook).
 */
export function DevolverCortesiaModal({
  aberto,
  reservaId,
  pagamento,
  onFechar
}: {
  aberto: boolean;
  reservaId: string;
  pagamento: PagamentoParaCortesia;
  onFechar: () => void;
}) {
  const teto = tetoCortesia(pagamento);
  const [texto, setTexto] = useState(() => reaisParaTexto(teto));
  const devolver = useDevolverCortesia();
  const toast = useToast();

  // Cada abertura começa com o preço dos serviços.
  useEffect(() => {
    if (aberto) setTexto(reaisParaTexto(teto));
  }, [aberto, teto]);

  const centavos = textoParaCentavos(texto);
  const validacao = validarValorCortesia(centavos, teto);
  const enviando = devolver.isPending;
  const fechar = () => {
    if (!enviando) onFechar();
  };

  async function confirmar() {
    if (!validacao.ok) return;
    try {
      const resumo = await devolver.mutateAsync({ reservaId, valorCentavos: centavos });
      const t = toastCortesia(resumo, centavos);
      toast[t.tipo](t.texto);
    } catch (e) {
      toast.erro(textoErroCortesia(codigoErro(e)) ?? mensagemErro(e));
    }
    onFechar();
  }

  return (
    <BottomSheet
      aberto={aberto}
      onFechar={fechar}
      titulo="Devolver ao cliente"
      fecharAoTocarFora={false}
      rodape={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" size="sm" onClick={fechar} disabled={enviando}>
            Voltar
          </Button>
          <Button size="sm" onClick={() => void confirmar()} disabled={enviando || !validacao.ok}>
            {enviando ? "Devolvendo…" : validacao.ok ? `Devolver ${moedaBRL(centavos)}` : "Devolver"}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 text-sm text-gray-700">
        <p>{TEXTO_CORTESIA_CONTEXTO}</p>
        <label className="block">
          <span className="mb-1 block font-medium text-gray-900">Valor a devolver (R$)</span>
          <input
            className={inputClass}
            inputMode="decimal"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="Ex.: 50,00"
            autoComplete="off"
            aria-invalid={!validacao.ok}
            aria-describedby="cortesia-dica"
            disabled={enviando}
          />
        </label>
        <p id="cortesia-dica" className="text-xs text-gray-500">
          {dicaValorCortesia(pagamento)}
        </p>
        {!validacao.ok && texto.trim() !== "" && (
          <p className="text-xs text-red-700" role="alert">
            {validacao.mensagem}
          </p>
        )}
        <p className="rounded-lg bg-amber-50 p-2 text-amber-900">{textoCortesiaDestino(pagamento.meio)}</p>
      </div>
    </BottomSheet>
  );
}
