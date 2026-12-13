import { useState } from "react";
import { Button, Esqueleto, useConfirm } from "@aurea/ui";
import { MAX_TEXTO_ANOTACAO, type AnotacaoCliente, type ChaveCliente } from "@aurea/contracts";
import {
  useAnotacaoMutations,
  useAnotacoesCliente,
  useAnotacoesDaReserva,
  useResumoAnotacoesReserva
} from "../hooks/useAnotacoesCliente";
import { useToast } from "../contexts/ToastContext";
import { mensagemErro } from "../lib/erros";
import {
  DICA_ANOTACAO,
  TEXTO_LIMITE_ANOTACOES,
  atingiuLimite,
  contadorAnotacao,
  rotuloVerTodas,
  rotuloAnotacao,
  textoAnotacaoValido
} from "../lib/anotacoesCliente";
import { inputClass } from "./campos";

/**
 * Anotações do cliente (agendamento/0045, C1–C4): a seção do detalhe do cliente — as notas da mais nova para a mais
 * antiga, o campo para uma nova (com contador e a dica de LGPD), editar no lugar e excluir com confirmação. Toda a
 * equipe edita e exclui qualquer nota (P2).
 */
export function AnotacoesCliente({ chave }: { chave: ChaveCliente }) {
  const { data, isLoading, isError, error } = useAnotacoesCliente(chave);
  const { criar } = useAnotacaoMutations();
  const toast = useToast();
  const [texto, setTexto] = useState("");
  const notas = data?.itens ?? [];
  const noLimite = atingiuLimite(notas.length);

  async function aoAdicionar() {
    if (!textoAnotacaoValido(texto)) return;
    try {
      await criar.mutateAsync({ chave, texto: texto.trim() });
      setTexto("");
      toast.sucesso("Anotação adicionada.");
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  return (
    <section aria-label="Anotações do cliente">
      <h3 className="mb-2 text-sm font-semibold text-gray-900">Anotações</h3>

      {data &&
        (noLimite ? (
          <p className="mb-3 rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-600">{TEXTO_LIMITE_ANOTACOES}</p>
        ) : (
          <div className="mb-3 space-y-1">
            <label htmlFor="nova-anotacao" className="sr-only">
              Nova anotação
            </label>
            <CampoTexto id="nova-anotacao" valor={texto} onMudar={setTexto} placeholder="Nova anotação" />
            <div className="flex justify-end">
              <Button
                size="sm"
                onClick={() => void aoAdicionar()}
                disabled={!textoAnotacaoValido(texto) || criar.isPending}
              >
                {criar.isPending ? "Adicionando…" : "Adicionar"}
              </Button>
            </div>
          </div>
        ))}

      {isLoading && <Esqueleto linhas={2} altura={64} rotulo="Carregando anotações…" />}
      {isError && (
        <p className="text-sm text-red-700" role="alert">
          {mensagemErro(error)}
        </p>
      )}
      {data && notas.length === 0 && <p className="text-sm text-gray-600">Nenhuma anotação ainda.</p>}
      {notas.length > 0 && (
        <ul className="space-y-2">
          {notas.map((n) => (
            <LinhaAnotacao key={n.id} nota={n} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** O `textarea` com o contador e a dica de LGPD (P4) — o mesmo para criar e para editar. */
function CampoTexto({
  id,
  valor,
  onMudar,
  placeholder
}: {
  id: string;
  valor: string;
  onMudar: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <>
      <textarea
        id={id}
        rows={3}
        maxLength={MAX_TEXTO_ANOTACAO}
        value={valor}
        placeholder={placeholder}
        onChange={(e) => onMudar(e.target.value)}
        className={`${inputClass} resize-none`}
      />
      <div className="flex justify-between gap-2 text-xs">
        <span className="text-gray-500">{DICA_ANOTACAO}</span>
        <span className="shrink-0 tabular-nums text-gray-400">{contadorAnotacao(valor)}</span>
      </div>
    </>
  );
}

function LinhaAnotacao({ nota }: { nota: AnotacaoCliente }) {
  const { editar, excluir } = useAnotacaoMutations();
  const toast = useToast();
  const confirmar = useConfirm();
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState(nota.texto);

  async function aoSalvar() {
    if (!textoAnotacaoValido(texto)) return;
    try {
      await editar.mutateAsync({ id: nota.id, texto: texto.trim() });
      setEditando(false);
      toast.sucesso("Anotação salva.");
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  async function aoExcluir() {
    const ok = await confirmar({ titulo: "Excluir esta anotação?", textoConfirmar: "Excluir", perigo: true });
    if (!ok) return;
    try {
      await excluir.mutateAsync(nota.id);
      toast.sucesso("Anotação excluída.");
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  if (editando) {
    return (
      <li className="space-y-1 rounded-forma-md border border-l-[3px] border-gray-200/80 border-l-amber-300 bg-white p-3">
        <label htmlFor={`anotacao-${nota.id}`} className="sr-only">
          Editar anotação
        </label>
        <CampoTexto id={`anotacao-${nota.id}`} valor={texto} onMudar={setTexto} />
        <div className="flex justify-end gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setTexto(nota.texto);
              setEditando(false);
            }}
            disabled={editar.isPending}
          >
            Cancelar
          </Button>
          <Button size="sm" onClick={() => void aoSalvar()} disabled={!textoAnotacaoValido(texto) || editar.isPending}>
            {editar.isPending ? "Salvando…" : "Salvar"}
          </Button>
        </div>
      </li>
    );
  }

  return (
    <li className="rounded-forma-md border border-l-[3px] border-gray-200/80 border-l-amber-300 bg-white p-3">
      <p className="whitespace-pre-line break-words text-sm text-gray-900">{nota.texto}</p>
      <div className="mt-2 flex items-center justify-between gap-2">
        <p className="text-xs text-gray-500">{rotuloAnotacao(nota)}</p>
        <div className="flex shrink-0 gap-1">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setTexto(nota.texto);
              setEditando(true);
            }}
          >
            Editar
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-red-600 hover:bg-red-50"
            onClick={() => void aoExcluir()}
            disabled={excluir.isPending}
          >
            Excluir
          </Button>
        </div>
      </div>
    </li>
  );
}

/**
 * O quadro "Anotação do cliente" no detalhe da reserva, na agenda (C5, A1 da crítica): subcomponente para o hook
 * nunca ser condicional. Mostra a mais recente; com mais de uma, "Ver todas" abre a lista inteira ali mesmo (ajuste do
 * teste do Augusto), pedida só no toque. Só leitura (escrever é no detalhe do cliente). Carregando, com erro ou sem
 * nota, não mostra nada — é acessório, e o detalhe da reserva não pode quebrar por ele.
 */
export function QuadroAnotacoesCliente({ reservaId }: { reservaId: string }) {
  const { data } = useResumoAnotacoesReserva(reservaId);
  const [todasAbertas, setTodasAbertas] = useState(false);
  const todas = useAnotacoesDaReserva(reservaId, todasAbertas);
  if (!data || data.total === 0 || !data.ultima) return null;
  const verTodas = rotuloVerTodas(data);
  const notas = todasAbertas && todas.data ? todas.data.itens : [data.ultima];
  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm" role="note">
      <p className="text-xs font-semibold text-gray-700">
        {todasAbertas && todas.data ? "Anotações do cliente" : "Anotação do cliente"}
      </p>
      <ul className={todasAbertas && todas.data ? "mt-1 divide-y divide-gray-200" : undefined}>
        {notas.map((n) => (
          <li key={n.id} className={todasAbertas && todas.data ? "py-2 first:pt-0 last:pb-0" : undefined}>
            <p
              className={`whitespace-pre-line break-words text-gray-900 ${todasAbertas && todas.data ? "" : "line-clamp-3"}`}
            >
              {n.texto}
            </p>
            {todasAbertas && todas.data && <p className="mt-0.5 text-xs text-gray-500">{rotuloAnotacao(n)}</p>}
          </li>
        ))}
      </ul>
      {todasAbertas && todas.isLoading && <Esqueleto linhas={2} altura={16} className="mt-1" rotulo="Carregando anotações…" />}
      {todasAbertas && todas.isError && (
        <p className="mt-1 text-xs text-red-700" role="alert">
          {mensagemErro(todas.error)}
        </p>
      )}
      {verTodas && (
        <button
          type="button"
          onClick={() => setTodasAbertas((a) => !a)}
          className="mt-1 text-xs font-medium text-primaria-600 hover:underline"
          aria-expanded={todasAbertas}
        >
          {todasAbertas ? "Mostrar só a mais recente" : verTodas}
        </button>
      )}
    </div>
  );
}
