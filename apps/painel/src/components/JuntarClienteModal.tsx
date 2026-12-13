import { useEffect, useState } from "react";
import { Button, BottomSheet } from "@aurea/ui";
import type { ChaveCliente, ClienteResumo } from "@aurea/contracts";
import { useClientes, useJuntarClientes } from "../hooks/useClientes";
import { useBuscaComEspera } from "../hooks/useBuscaComEspera";
import { useToast } from "../contexts/ToastContext";
import { mensagemErro } from "../lib/erros";
import { contatoDoResumo, explicacaoJuntar, perguntaJuntar, semOProprio } from "../lib/juncaoClientes";
import { inputClass } from "./campos";
import { nomeDoCliente } from "../lib/nomeCliente";

/**
 * "Juntar com outro cliente" (agendamento/0048, C1–C4) — só o dono. Primeiro procura (a mesma busca da tela de clientes:
 * nome, e-mail, telefone e notas), sem o próprio cliente; escolher um resultado mostra a confirmação; "Juntar" grava.
 *
 * ⚠️ IRMÃO do `BottomSheet` do detalhe, nunca dentro dele (o `BottomSheet` não usa portal — P-A1 da 0046). `chave` é a
 * PRINCIPAL que o servidor devolveu (`resumo.chave`, P6 da crítica). Erros ficam no modal (o 409 de limite não fecha o
 * fluxo); durante o envio não fecha.
 */
export function JuntarClienteModal({
  aberto,
  chave,
  nome,
  onFechar
}: {
  aberto: boolean;
  chave: ChaveCliente;
  nome: string;
  onFechar: () => void;
}) {
  const [texto, setTexto] = useState("");
  const [escolhido, setEscolhido] = useState<ClienteResumo | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const busca = useBuscaComEspera(texto);
  const juntar = useJuntarClientes();
  const toast = useToast();
  const { data, isFetching, isError, error } = useClientes(1, busca, { enabled: aberto && busca !== null });

  // Cada abertura começa limpa.
  useEffect(() => {
    if (aberto) {
      setTexto("");
      setEscolhido(null);
      setErro(null);
    }
  }, [aberto]);

  const enviando = juntar.isPending;
  const fechar = () => {
    if (!enviando) onFechar();
  };
  const resultados = busca !== null && data ? semOProprio(data.itens, chave) : [];

  async function confirmar() {
    if (!escolhido) return;
    setErro(null);
    try {
      await juntar.mutateAsync({ chave, outra: escolhido.chave });
    } catch (e) {
      setErro(mensagemErro(e));
      return;
    }
    toast.sucesso("Clientes juntados.");
    onFechar();
  }

  return (
    <BottomSheet
      aberto={aberto}
      onFechar={fechar}
      titulo={escolhido ? perguntaJuntar(nome, escolhido) : `Juntar outro cliente a ${nome || "este cliente"}`}
      fecharAoTocarFora={false}
      rodape={
        escolhido ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setEscolhido(null);
                setErro(null);
              }}
              disabled={enviando}
            >
              Voltar
            </Button>
            <Button size="sm" onClick={() => void confirmar()} disabled={enviando}>
              {enviando ? "Juntando…" : "Juntar"}
            </Button>
          </div>
        ) : (
          <div className="flex justify-end">
            <Button variant="outline" size="sm" onClick={fechar}>
              Cancelar
            </Button>
          </div>
        )
      }
    >
      {escolhido ? (
        <div className="space-y-3 text-sm text-gray-700">
          <p>{explicacaoJuntar(escolhido.nome)}</p>
          {erro && (
            <p className="text-red-700" role="alert">
              {erro}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-3 text-sm">
          <label className="block">
            <span className="mb-1 block font-medium text-gray-900">Procure o outro cadastro desta pessoa</span>
            <input
              className={inputClass}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder="Nome, e-mail ou telefone"
              autoComplete="off"
              aria-label="Procurar cliente para juntar"
            />
          </label>
          {busca === null && <p className="text-gray-500">Digite pelo menos 2 letras.</p>}
          {busca !== null && isFetching && !data && <p className="text-gray-500">Procurando…</p>}
          {isError && (
            <p className="text-red-700" role="alert">
              {mensagemErro(error)}
            </p>
          )}
          {busca !== null && data && resultados.length === 0 && (
            <p className="text-gray-600">Nenhum outro cliente encontrado.</p>
          )}
          {resultados.length > 0 && (
            <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
              {resultados.map((c) => (
                <li key={`${c.chave.tipo}:${c.chave.tipo === "email" ? c.chave.email : c.chave.telefone}`}>
                  <button
                    type="button"
                    className="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-gray-50"
                    onClick={() => setEscolhido(c)}
                  >
                    <span className="font-medium text-gray-900">{nomeDoCliente(c.nome) ?? "Cliente"}</span>
                    <span className="break-all text-xs text-gray-500">{contatoDoResumo(c)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </BottomSheet>
  );
}
