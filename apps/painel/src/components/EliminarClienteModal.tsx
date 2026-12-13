import { useEffect, useState } from "react";
import { Button, BottomSheet } from "@aurea/ui";
import { CONFIRMACAO_ELIMINAR_CLIENTE, type MotivoBloqueioEliminacao } from "@aurea/contracts";
import { mensagemErro } from "../lib/erros";
import { confirmacaoValida, motivosDoErro, textoDoMotivo } from "../lib/eliminacaoCliente";
import { inputClass } from "./campos";

/**
 * Confirmação forte da eliminação dos dados de um cliente (agendamento/0046, C2/C4). O dono digita ELIMINAR; com
 * pendência, a api responde 409 e o modal lista o que resolver antes.
 *
 * ⚠️ É renderizado como IRMÃO do `BottomSheet` do detalhe, nunca dentro dele (P-A1 da crítica): o `BottomSheet` não usa
 * portal e tem `transform`, então um modal dentro dele ficaria preso no painel do detalhe. Durante o envio não fecha
 * (nem por toque fora, nem por Esc, nem pelo Cancelar — P-M2).
 */
export function EliminarClienteModal({
  aberto,
  nome,
  incluiTambem = null,
  enviando,
  onConfirmar,
  onCancelar
}: {
  aberto: boolean;
  nome: string;
  /** 0048 (C11): "Inclui também: …" quando o cliente tem contatos juntados — eles são eliminados junto. */
  incluiTambem?: string | null;
  enviando: boolean;
  /** Devolve o erro (se houve) para o modal mostrar; sucesso fecha por fora. */
  onConfirmar: () => Promise<unknown>;
  onCancelar: () => void;
}) {
  const [texto, setTexto] = useState("");
  const [motivos, setMotivos] = useState<MotivoBloqueioEliminacao[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  // Cada abertura começa limpa.
  useEffect(() => {
    if (aberto) {
      setTexto("");
      setMotivos(null);
      setErro(null);
    }
  }, [aberto]);

  const fechar = () => {
    if (!enviando) onCancelar();
  };

  const confirmar = async () => {
    setMotivos(null);
    setErro(null);
    const e = await onConfirmar();
    if (!e) return;
    const lidos = motivosDoErro(e);
    if (lidos) setMotivos(lidos);
    else setErro(mensagemErro(e));
  };

  const podeEliminar = confirmacaoValida(texto) && !enviando;

  return (
    <BottomSheet
      aberto={aberto}
      onFechar={fechar}
      titulo={`Eliminar os dados de ${nome || "este cliente"}?`}
      fecharAoTocarFora={false}
      rodape={
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={fechar} disabled={enviando}>
            Cancelar
          </Button>
          <Button
            size="sm"
            className="bg-red-600 text-white hover:bg-red-700 hover:text-white"
            onClick={() => void confirmar()}
            disabled={!podeEliminar}
          >
            {enviando ? "Eliminando…" : "Eliminar"}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 text-sm text-gray-700">
        <p>
          As reservas continuam na agenda e no faturamento, mas sem nome, telefone, e-mail e observações. As anotações da
          equipe e o cadastro do cliente no agendamento são apagados. <strong>Isso não pode ser desfeito.</strong>
        </p>
        <p className="text-gray-500">Dados de pagamentos online que estão na sua conta Stripe ficam lá.</p>
        {incluiTambem && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
            <p className="font-medium">{incluiTambem}</p>
            <p>Para eliminar só um contato, separe-o antes.</p>
          </div>
        )}

        <label className="block">
          <span className="mb-1 block font-medium text-gray-900">
            Digite {CONFIRMACAO_ELIMINAR_CLIENTE} para confirmar
          </span>
          <input
            className={inputClass}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            disabled={enviando}
            aria-label={`Digite ${CONFIRMACAO_ELIMINAR_CLIENTE} para confirmar`}
          />
        </label>

        {motivos && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900" role="alert">
            <p className="mb-1 font-medium">Ainda não dá para eliminar:</p>
            <ul className="list-disc space-y-1 pl-5">
              {motivos.map((m) => (
                <li key={m}>{textoDoMotivo(m)}</li>
              ))}
            </ul>
          </div>
        )}
        {erro && (
          <p className="text-red-700" role="alert">
            {erro}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}
