import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button, Esqueleto } from "@aurea/ui";
import type { FiltroPagamentos, ItemPagamento } from "@aurea/contracts";
import { Card, TituloSecao } from "../../components/campos";
import { DevolverCortesiaModal } from "../../components/DevolverCortesiaModal";
import { useAuth } from "../../contexts/AuthContext";
import { useHistoricoPagamento, usePagamentos } from "../../hooks/useReservas";
import { mensagemErro } from "../../lib/erros";
import { diaCivilDoISO, horaDoISO, moedaBRL, rotuloDiaCivil } from "../../lib/horario";
import {
  FILTROS_PAGAMENTOS,
  ROTULO_FILTRO_PAGAMENTOS,
  ROTULO_MEIO,
  podeDevolverCortesia,
  rotuloContestacao,
  rotuloDoPagamento,
  textoEventoHistorico,
  tomSituacaoPagamento,
  type TomPagamento
} from "../../lib/pagamentoOnline";
import { nomeDoCliente } from "../../lib/nomeCliente";

const COR_TOM: Record<TomPagamento, string> = {
  sucesso: "bg-primaria-50 text-primaria-600",
  neutro: "bg-gray-100 text-gray-700",
  aviso: "bg-amber-100 text-amber-800",
  erro: "bg-red-100 text-red-700"
};

/**
 * Pagamentos online (agendamento/0030, T9) — só o DONO. Lista com filtros e, por item, o histórico do pagamento.
 * O servidor decide o acesso (403 para os outros papéis); aqui a tela só evita a chamada e explica.
 */
export function PagamentosPage() {
  const { user } = useAuth();
  const dono = user?.role === "owner";
  const [filtro, setFiltro] = useState<FiltroPagamentos>("todos");
  const [pagina, setPagina] = useState(1);
  const { data, isLoading, isError, error, isFetching } = usePagamentos(filtro, pagina, dono);

  if (!dono) {
    return (
      <section>
        <TituloSecao>Pagamentos</TituloSecao>
        <Card>
          <p className="text-sm text-gray-600">
            A lista de pagamentos é do responsável pela conta. Peça a ele para abrir esta tela.
          </p>
        </Card>
      </section>
    );
  }

  return (
    <section>
      <TituloSecao>Pagamentos</TituloSecao>
      <p className="-mt-2 mb-3 text-sm text-gray-600">
        Os pagamentos online das suas reservas: o que foi pago, o que voltou para o cliente e o que foi contestado no
        banco ou cartão.
      </p>

      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Filtrar pagamentos">
        {FILTROS_PAGAMENTOS.map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => {
              setFiltro(f);
              setPagina(1);
            }}
            aria-pressed={filtro === f}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              filtro === f
                ? "border-primaria-500 bg-primaria-50 text-primaria-600"
                : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
            }`}
          >
            {ROTULO_FILTRO_PAGAMENTOS[f]}
          </button>
        ))}
      </div>

      {isLoading && <Esqueleto linhas={3} altura={72} rotulo="Carregando pagamentos…" />}
      {isError && (
        <Card>
          <p className="text-sm text-red-700" role="alert">{mensagemErro(error)}</p>
        </Card>
      )}
      {data && data.itens.length === 0 && (
        <Card>
          <p className="text-sm text-gray-600">Nenhum pagamento online {filtro === "todos" ? "ainda" : "neste filtro"}.</p>
        </Card>
      )}

      {data && data.itens.length > 0 && (
        <ul className={`space-y-2 ${isFetching ? "opacity-70" : ""}`}>
          {data.itens.map((item) => (
            <LinhaPagamento key={`${item.reservaId}-${item.situacao}-${item.totalCentavos}`} item={item} />
          ))}
        </ul>
      )}

      {data && (pagina > 1 || data.temMais) && (
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="outline" disabled={pagina === 1 || isFetching} onClick={() => setPagina((p) => p - 1)}>
            Anterior
          </Button>
          <Button variant="outline" disabled={!data.temMais || isFetching} onClick={() => setPagina((p) => p + 1)}>
            Próxima
          </Button>
        </div>
      )}
    </section>
  );
}

function LinhaPagamento({ item }: { item: ItemPagamento }) {
  const [aberto, setAberto] = useState(false);
  // 0050: "Devolver" na linha — a tela é só do dono, e a Agenda não lista reservas canceladas (AJ-6).
  const [devolvendo, setDevolvendo] = useState(false);
  const podeCortesia = podeDevolverCortesia(item, true);
  const quando = item.inicio ? `${rotuloDiaCivil(diaCivilDoISO(item.inicio))} · ${horaDoISO(item.inicio)}` : "—";
  const devolucao =
    item.valorDevolvidoCentavos != null ? ` · devolvido ${moedaBRL(item.valorDevolvidoCentavos)}` : "";
  return (
    <li className="rounded-xl border border-gray-100 bg-white p-3 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-gray-900">{nomeDoCliente(item.consumidorNome) ?? "Cliente"}</p>
          <p className="text-xs text-gray-500">{quando}</p>
          <p className="mt-1 text-sm text-gray-700">
            {moedaBRL(item.totalCentavos)} · {ROTULO_MEIO[item.meio]}
            {devolucao}
          </p>
          <div className="mt-1 flex flex-wrap gap-1">
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${COR_TOM[tomSituacaoPagamento(item.situacao)]}`}>
              {rotuloDoPagamento(item)}
            </span>
            {item.contestacao && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                {rotuloContestacao(item.contestacao)}
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <button
            type="button"
            onClick={() => setAberto((a) => !a)}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primaria-600 hover:bg-primaria-50"
            aria-expanded={aberto}
          >
            Histórico
            {aberto ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
          </button>
          {podeCortesia && (
            <Button size="sm" variant="outline" onClick={() => setDevolvendo(true)}>
              Devolver
            </Button>
          )}
        </div>
      </div>
      {aberto && <HistoricoPagamento reservaId={item.reservaId} />}
      {podeCortesia && (
        <DevolverCortesiaModal
          aberto={devolvendo}
          reservaId={item.reservaId}
          pagamento={item}
          onFechar={() => setDevolvendo(false)}
        />
      )}
    </li>
  );
}

/** O histórico do pagamento de uma reserva (também usado no detalhe da Agenda). Só o dono chama. */
export function HistoricoPagamento({ reservaId }: { reservaId: string }) {
  const { data, isLoading, isError, error } = useHistoricoPagamento(reservaId, true);
  if (isLoading) return <p className="mt-2 text-xs text-gray-500">Carregando histórico…</p>;
  if (isError) return <p className="mt-2 text-xs text-red-700">{mensagemErro(error)}</p>;
  if (!data || data.eventos.length === 0) return <p className="mt-2 text-xs text-gray-500">Sem histórico.</p>;
  return (
    <ol className="mt-2 space-y-1 border-t border-gray-100 pt-2">
      {data.eventos.map((e, i) => (
        <li key={`${e.quando}-${e.tipo}-${i}`} className="flex gap-2 text-xs text-gray-600">
          <span className="shrink-0 tabular-nums text-gray-400">
            {e.quando.slice(8, 10)}/{e.quando.slice(5, 7)} {horaDoISO(e.quando)}
          </span>
          <span>{textoEventoHistorico(e)}</span>
        </li>
      ))}
    </ol>
  );
}
