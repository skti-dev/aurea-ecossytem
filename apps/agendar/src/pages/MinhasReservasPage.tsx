import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Button, useConfirm } from "@aurea/ui";
import type { SecaoMinhasReservas } from "@aurea/contracts";
import {
  useAbrirMinhaReserva,
  useExcluirConta,
  useMinhasReservas,
  useSair,
  useSessaoConsumidor
} from "../hooks/useConsumidor";
import { AgendamentoIndisponivel } from "../components/AgendamentoIndisponivel";
import { codigoErro, mensagemDeErro } from "../lib/format";
import { juntarPaginas, resumoReserva } from "../lib/minhasReservas";
import { classesPilulaStatus, rotuloStatus } from "../lib/statusReserva";
import { rotuloCurtoPagamento } from "../lib/pagamento";
import { confirmarSair } from "../lib/sairTodos";
import { confirmarExcluirConta } from "../lib/excluirConta";
import { BOTAO_TEXTO_IOS, Chevron, GRUPO, LINHA, VoltarIOS } from "../components/VoltarIOS";
import { CARTAO } from "../components/fluxo/estilo";
import { Esqueleto } from "@aurea/ui";


/**
 * "Minhas reservas" (agendamento/0024): as reservas do consumidor com sessão NESTE estabelecimento,
 * próximas e anteriores (12 meses). Tocar num item troca o `id` pelo token e abre a tela da reserva
 * que já existe, onde se cancela como sempre.
 *
 * Estados, nesta ordem (C7, C13):
 * - sessão carregando → carregando;
 * - `402` (assinatura vencida) → a tela de agendamento indisponível, como a página do
 *   estabelecimento — NUNCA "Entre para ver";
 * - outro erro da sessão (rede, 5xx, 429) → mensagem + "Tentar novamente";
 * - só com a sessão CONFIRMADAMENTE vazia → "Entre para ver suas reservas".
 *
 * 0041: "Excluir minha conta" no rodapé. Excluída, a tela vira "Sua conta foi excluída." — checado
 * ANTES de tudo, porque a sessão já é `null` (senão cairia no "Entre para ver").
 */
export function MinhasReservasPage() {
  const { tenantSlug = "" } = useParams();
  const sessao = useSessaoConsumidor(tenantSlug);
  const sair = useSair(tenantSlug);
  const confirmar = useConfirm();
  const [contaExcluida, setContaExcluida] = useState(false);
  const excluir = useExcluirConta(tenantSlug, () => setContaExcluida(true));
  const abrir = useAbrirMinhaReserva(tenantSlug);
  const email = sessao.data?.consumidor?.email ?? null;
  const proximas = useMinhasReservas(tenantSlug, email, "proximas");
  const anteriores = useMinhasReservas(tenantSlug, email, "anteriores");

  const voltar = `/${encodeURIComponent(tenantSlug)}`;

  if (contaExcluida) {
    return (
      <Centro>
        <div className={`flex flex-col gap-3 text-center text-sm ${CARTAO}`} role="status">
          <p className="text-gray-700">Sua conta foi excluída.</p>
          <Link to={voltar} className={`self-center font-medium ${BOTAO_TEXTO_IOS}`}>
            Voltar para o agendamento
          </Link>
        </div>
      </Centro>
    );
  }

  const semAcesso = [sessao.error, proximas.error, anteriores.error].some(
    (e) => codigoErro(e) === "ENTITLEMENT_REQUIRED"
  );
  if (semAcesso) {
    return (
      <AgendamentoIndisponivel
        onTentar={() => {
          void sessao.refetch();
          if (email) {
            void proximas.refetch();
            void anteriores.refetch();
          }
        }}
        tentando={sessao.isFetching || proximas.isFetching || anteriores.isFetching}
      />
    );
  }

  if (sessao.isPending) {
    return (
      <Centro>
        <div className={CARTAO}>
          <Esqueleto linhas={3} altura={56} />
        </div>
      </Centro>
    );
  }
  if (sessao.isError) {
    return (
      <Centro>
        <div className={`flex flex-col gap-3 text-center text-sm ${CARTAO}`} role="alert">
          <p className="text-red-700">{mensagemDeErro(sessao.error)}</p>
          <Button variant="outline" onClick={() => void sessao.refetch()} disabled={sessao.isFetching}>
            Tentar novamente
          </Button>
        </div>
      </Centro>
    );
  }
  if (!email) {
    return (
      <Centro>
        <div className={`flex flex-col gap-3 text-center text-sm ${CARTAO}`}>
          <p className="text-gray-700">Entre para ver suas reservas.</p>
          <Link to={voltar} className={`self-center font-medium ${BOTAO_TEXTO_IOS}`}>
            Ir para a página de agendamento
          </Link>
        </div>
      </Centro>
    );
  }

  async function aoSair() {
    if (await confirmarSair(confirmar)) sair.mutate();
  }

  async function aoExcluir() {
    if (await confirmarExcluirConta(confirmar)) excluir.mutate();
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-5 p-5">
      <nav className="-mb-3 flex items-center justify-between">
        <VoltarIOS rotulo="Agendar" to={voltar} />
        <button
          type="button"
          className={`px-1 text-[17px] ${BOTAO_TEXTO_IOS}`}
          disabled={sair.isPending}
          onClick={aoSair}
        >
          Sair
        </button>
      </nav>
      <header className="px-1">
        <h1 className="text-[34px] font-bold leading-tight tracking-tight text-gray-900">
          Minhas reservas
        </h1>
        <p className="mt-0.5 truncate text-sm text-gray-500">{email}</p>
      </header>

      {abrir.isError && (
        <p className="rounded-forma-md bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-700 ring-1 ring-red-100" role="alert">
          {mensagemDeErro(abrir.error)}
        </p>
      )}

      <Secao
        id="proximas"
        titulo="Próximas"
        vazio="Nenhuma reserva marcada."
        consulta={proximas}
        abrir={abrir}
        acaoVazio={
          <Link to={voltar} className={`self-center font-medium ${BOTAO_TEXTO_IOS}`}>
            Agendar
          </Link>
        }
      />
      <Secao
        id="anteriores"
        titulo="Anteriores"
        vazio="Nenhuma reserva nos últimos 12 meses."
        consulta={anteriores}
        abrir={abrir}
      />

      {/* 0041 (#109): a conta some; as reservas ficam (P1). */}
      <footer className="flex flex-col items-center gap-2 pb-4 pt-2">
        {excluir.isError && (
          <p className="rounded-forma-md bg-red-50 px-3.5 py-2.5 text-center text-sm font-medium text-red-700 ring-1 ring-red-100" role="alert">
            {mensagemDeErro(excluir.error)}
          </p>
        )}
        <button
          type="button"
          className="px-1 text-[15px] text-red-600 transition-opacity active:opacity-60 disabled:opacity-40"
          disabled={excluir.isPending}
          onClick={aoExcluir}
        >
          {excluir.isPending ? "Excluindo…" : "Excluir minha conta"}
        </button>
      </footer>
    </main>
  );
}

function Secao({
  id,
  titulo,
  vazio,
  consulta,
  abrir,
  acaoVazio
}: {
  id: SecaoMinhasReservas;
  titulo: string;
  vazio: string;
  consulta: ReturnType<typeof useMinhasReservas>;
  abrir: ReturnType<typeof useAbrirMinhaReserva>;
  acaoVazio?: React.ReactNode;
}) {
  const itens = juntarPaginas(consulta.data?.pages);
  const idTitulo = `secao-${id}`;

  // Lista agrupada do iOS: título pequeno em caixa alta FORA do cartão, linhas separadas por um
  // filete recuado, chevron à direita, e "Ver mais" como a última linha do grupo.
  return (
    <section aria-labelledby={idTitulo} className="flex flex-col gap-1.5">
      <h2
        id={idTitulo}
        className="px-4 text-[13px] font-medium uppercase tracking-wide text-gray-500"
      >
        {titulo}
      </h2>

      <div className={GRUPO}>
        {consulta.isPending && <Esqueleto linhas={3} altura={56} className="p-3" />}

        {consulta.isError && (
          <div className="flex flex-col gap-2 px-4 py-3 text-sm" role="alert">
            <p className="text-red-700">{mensagemDeErro(consulta.error)}</p>
            <button
              type="button"
              className={`self-start ${BOTAO_TEXTO_IOS}`}
              onClick={() => void consulta.refetch()}
              disabled={consulta.isFetching}
            >
              Tentar novamente
            </button>
          </div>
        )}

        {consulta.isSuccess && itens.length === 0 && (
          <div className="flex flex-col gap-1 px-4 py-3 text-sm text-gray-500">
            <p>{vazio}</p>
            {acaoVazio}
          </div>
        )}

        {itens.length > 0 && (
          <ul>
            {itens.map((r) => {
              const resumo = resumoReserva(r);
              const abrindo = abrir.isPending && abrir.variables === r.id;
              const cancelada = r.status === "cancelada";
              return (
                <li key={r.id} className={LINHA}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 py-3 pl-4 pr-3 text-left transition-colors active:bg-gray-100 disabled:opacity-60"
                    onClick={() => abrir.mutate(r.id)}
                    disabled={abrir.isPending}
                    aria-busy={abrindo}
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-center gap-2">
                        <span
                          className={`truncate text-[17px] font-semibold capitalize ${
                            cancelada ? "text-gray-400 line-through" : "text-gray-900"
                          }`}
                        >
                          {resumo.dia} · {resumo.hora}
                        </span>
                        {cancelada && (
                          <span className={classesPilulaStatus(r.status)}>{rotuloStatus(r.status)}</span>
                        )}
                        {/* 0029: o estado do pagamento online (pago, reembolso em andamento,
                            reembolsado). Ausente numa api anterior à 0029. */}
                        {r.pagamento && (
                          <span className="inline-block shrink-0 rounded-full bg-primaria-50 px-2 py-0.5 text-xs font-medium text-primaria-600">
                            {rotuloCurtoPagamento(r.pagamento)}
                          </span>
                        )}
                      </span>
                      {/* 0052 (#123): com a escolha o texto cresce — até duas linhas antes das reticências. */}
                      <span className="line-clamp-2 text-[15px] text-gray-700">{resumo.servicos}</span>
                      <span className="truncate text-[13px] text-gray-500">
                        {[resumo.profissionais, abrindo ? "Abrindo…" : resumo.valor]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <Chevron direcao="direita" className="h-5 w-5 shrink-0 text-gray-300" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {consulta.hasNextPage && (
          <button
            type="button"
            className="w-full border-t border-gray-200/70 px-4 py-3 text-left text-[17px] text-primaria-600 transition-colors active:bg-gray-100 disabled:opacity-40"
            onClick={() => void consulta.fetchNextPage()}
            disabled={consulta.isFetchingNextPage}
          >
            {consulta.isFetchingNextPage ? "Carregando…" : "Ver mais"}
          </button>
        )}
      </div>
    </section>
  );
}

const Centro = ({ children }: { children: React.ReactNode }) => (
  <main className="mx-auto flex min-h-screen max-w-md items-center justify-center p-6">
    {children}
  </main>
);
