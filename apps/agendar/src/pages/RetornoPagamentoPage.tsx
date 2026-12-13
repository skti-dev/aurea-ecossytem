import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { Button } from "@aurea/ui";
import type { MeioPagamento, SituacaoPagamento } from "@aurea/contracts";
import { useIniciarPagamento, usePagarNoLocal, useSituacaoPagamento } from "../hooks/useAgendamento";
import { codigoErro, statusErro } from "../lib/format";
import {
  ehEstadoFinal,
  intervaloPolling,
  linhaValores,
  textoRegraDevolucao,
  MENSAGEM_CONFIRMACAO_POR_EMAIL,
  nomeMeio,
  pollingEsgotado,
  saidasDoErroAoPagar,
  textoErroSituacao,
  textoSituacao,
  type SaidasErroPagamento
} from "../lib/pagamento";
import { apagarPendente, gravarPendente, lerPendente } from "../lib/pagamentoPendente";
import { CARTAO } from "../components/fluxo/estilo";
import { RECEM_CONFIRMADA } from "../lib/origemReserva";


const Uuid = z.string().uuid();

/**
 * Tela de retorno do pagamento (agendamento/0029, T15): `/:tenantSlug/pagamento/:reservaId`.
 *
 * Chega-se aqui pelo "concluído" e pelo "voltar" da página de pagamento, pelo "voltar" do navegador (a
 * `AgendarPage` trocou a própria entrada do histórico por esta) e pelo aviso "pagamento em andamento".
 *
 * ⚠️ A tela se guia pela `situacao` que o SERVIDOR devolve, nunca pelo parâmetro da URL: o
 * `?retorno=concluido` só diz que vale perguntar em intervalo. A prova de posse é o `segredoHold` do
 * pendente desta aba (`lib/pagamentoPendente.ts`); sem ele (outra aba, outro aparelho, storage bloqueado),
 * a tela não pergunta nada e diz que a confirmação chega por e-mail — quem confirma é o servidor.
 */
export function RetornoPagamentoPage() {
  const { tenantSlug = "", reservaId = "" } = useParams();
  // Lido uma vez: o pendente só muda por ações desta própria tela.
  const [pendente] = useState(() => lerPendente(tenantSlug));
  const valido = Uuid.safeParse(reservaId).success && pendente?.reservaId === reservaId;

  if (!valido || !pendente) return <SemStorage slug={tenantSlug} />;
  return <Retorno slug={tenantSlug} reservaId={reservaId} segredoHold={pendente.segredoHold} />;
}

function Retorno({
  slug,
  reservaId,
  segredoHold
}: {
  slug: string;
  reservaId: string;
  segredoHold: string;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const retornoConcluido = params.get("retorno") === "concluido";
  // Desde quando a tela pergunta — a base do recuo e dos limites (3 min cartão, 10 min Pix).
  const inicio = useRef(Date.now());
  const [saidas, setSaidas] = useState<SaidasErroPagamento | null>(null);

  const situacao = useSituacaoPagamento(slug, reservaId, segredoHold, (dados, erro) =>
    intervaloPolling({
      situacao: dados?.situacao,
      meio: dados?.meio,
      retornoConcluido,
      erro,
      decorridoMs: Date.now() - inicio.current
    })
  );
  const iniciar = useIniciarPagamento(slug);
  const noLocal = usePagarNoLocal(slug);
  const ocupado = iniciar.isPending || noLocal.isPending;

  const s = situacao.data;
  const final = ehEstadoFinal(s?.situacao);
  const token = s?.situacao === "confirmada" ? s.token : undefined;

  // Todo estado final apaga o pendente; o confirmado leva à página da reserva (sem volta para cá).
  useEffect(() => {
    if (!final) return;
    apagarPendente(slug);
    if (token) {
      void qc.invalidateQueries({ queryKey: ["minhasReservas", slug] });
      navigate(`/${slug}/reserva/${token}`, { replace: true, state: RECEM_CONFIRMADA });
    }
  }, [final, token, slug, navigate, qc]);

  // 404: o segredo não confere (ou o pagamento não existe) — o pendente não serve mais.
  const status = statusErro(situacao.error);
  useEffect(() => {
    if (status === 404) apagarPendente(slug);
  }, [status, slug]);

  /** Tentar de novo / trocar de meio: a api devolve a mesma URL para o mesmo meio. Sem `dados`. */
  async function pagar(meio: MeioPagamento) {
    setSaidas(null);
    try {
      const pagamento = await iniciar.mutateAsync({ reservaId, input: { segredoHold, meio } });
      gravarPendente(slug, { reservaId, segredoHold });
      window.location.assign(pagamento.url);
    } catch (err) {
      tratarErro(err);
    }
  }

  /** Pagar no local depois de ter tentado pagar: sempre o `no-local` (os dados já estão no servidor). */
  async function pagarNoLocal() {
    setSaidas(null);
    try {
      const res = await noLocal.mutateAsync({ reservaId, segredoHold });
      apagarPendente(slug);
      navigate(`/${slug}/reserva/${res.token}`, { replace: true, state: RECEM_CONFIRMADA });
    } catch (err) {
      tratarErro(err);
    }
  }

  function tratarErro(err: unknown) {
    const saida = saidasDoErroAoPagar(err, s?.modo ?? null);
    if (saida.recomecar) apagarPendente(slug);
    // O estado mudou no servidor (meio saiu, Pix em confirmação, já pago, obrigatório): relê a situação.
    if (
      saida.acompanhar ||
      saida.meioIndisponivel ||
      codigoErro(err) === "PAGAMENTO_OBRIGATORIO" ||
      codigoErro(err) === "PAGAMENTO_INDISPONIVEL"
    ) {
      void situacao.refetch();
    }
    setSaidas(saida);
  }

  // 402 (assinatura do estabelecimento) e 404: a confirmação chega por e-mail; o servidor segue.
  if (situacao.isError && !s) {
    const permanente = status !== undefined && status >= 400 && status < 500 && status !== 429;
    return (
      <Tela titulo={permanente ? "Pagamento" : "Não foi possível verificar agora"}>
        <p className="text-sm text-gray-600">{textoErroSituacao(situacao.error)}</p>
        {!permanente && (
          <Button size="lg" disabled={situacao.isFetching} onClick={() => void situacao.refetch()}>
            {situacao.isFetching ? "Verificando…" : "Verificar de novo"}
          </Button>
        )}
        <NovaReserva slug={slug} />
      </Tela>
    );
  }
  if (!s) {
    return (
      <Tela titulo="Verificando seu pagamento…">
        <p className="text-sm text-gray-500">Só um instante.</p>
      </Tela>
    );
  }

  const esgotado = pollingEsgotado({
    situacao: s.situacao,
    meio: s.meio,
    retornoConcluido,
    decorridoMs: Date.now() - inicio.current
  });
  const texto = textoSituacao(s, { retornoConcluido, esgotado });

  if (s.situacao === "confirmada") {
    return (
      <Tela titulo={texto.titulo}>
        <p className="text-sm text-gray-600">{token ? texto.texto : MENSAGEM_CONFIRMACAO_POR_EMAIL}</p>
      </Tela>
    );
  }

  if (final) {
    return (
      <Tela titulo={texto.titulo}>
        <p className="text-sm text-gray-600">{texto.texto}</p>
        <NovaReserva slug={slug} destaque />
      </Tela>
    );
  }

  if (s.situacao === "aguardando_pix") {
    return (
      <Tela titulo={texto.titulo}>
        <p className="text-sm text-gray-600">{texto.texto}</p>
        {s.pixInstrucoesUrl && (
          <a
            href={s.pixInstrucoesUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="self-start text-sm font-medium text-primaria-600 underline"
          >
            Ver o QR do Pix
          </a>
        )}
        <VerificarDeNovo situacao={situacao} esgotado={esgotado} />
      </Tela>
    );
  }

  // aguardando_pagamento, depois do "concluído": confirmando (o cartão confirma em segundos).
  if (retornoConcluido) {
    return (
      <Tela titulo={texto.titulo}>
        <p className="text-sm text-gray-600">{texto.texto}</p>
        <VerificarDeNovo situacao={situacao} esgotado={esgotado} />
      </Tela>
    );
  }

  // aguardando_pagamento pelo "voltar": as opções, com os valores da oferta RECALCULADA pelo servidor.
  return (
    <Tela titulo={texto.titulo}>
      <p className="text-sm text-gray-600">{texto.texto}</p>
      <Opcoes
        situacao={s}
        ocupado={ocupado}
        onPagar={(meio) => void pagar(meio)}
        onPagarNoLocal={() => void pagarNoLocal()}
      />
      {saidas && (
        <div
          className="flex flex-col gap-2 rounded-forma-md border border-amber-100 bg-amber-50 p-3.5 text-sm"
          role="alert"
        >
          <p className="font-medium text-amber-800">{saidas.mensagem}</p>
          {saidas.recomecar && <NovaReserva slug={slug} destaque />}
        </div>
      )}
    </Tela>
  );
}

/**
 * As saídas de `aguardando_pagamento`: tentar de novo (mesmo meio), trocar de meio e — quando o modo é
 * opcional ou a oferta veio nula (estado do servidor) — pagar no local. O servidor decide de novo.
 */
function Opcoes({
  situacao,
  ocupado,
  onPagar,
  onPagarNoLocal
}: {
  situacao: SituacaoPagamento;
  ocupado: boolean;
  onPagar: (meio: MeioPagamento) => void;
  onPagarNoLocal: () => void;
}) {
  const oferta = situacao.oferta;
  const opcoes = oferta?.opcoes ?? [];
  // O meio da última tentativa primeiro ("Tentar de novo"); os outros são "trocar de meio".
  const ordenadas = [...opcoes].sort((a, b) =>
    a.meio === situacao.meio ? -1 : b.meio === situacao.meio ? 1 : 0
  );
  const podeNoLocal = situacao.modo === "opcional" || oferta === null;

  return (
    <div className="flex flex-col gap-2">
      {oferta &&
        ordenadas.map((o) => (
          <div key={o.meio} className="flex flex-col gap-1">
            <Button
              size="lg"
              variant={o.meio === situacao.meio || !situacao.meio ? "primary" : "outline"}
              className={o.meio === situacao.meio || !situacao.meio ? undefined : "bg-white"}
              disabled={ocupado}
              onClick={() => onPagar(o.meio)}
            >
              {o.meio === situacao.meio
                ? `Tentar de novo com ${nomeMeio(o.meio)}`
                : `Pagar com ${nomeMeio(o.meio)}`}
            </Button>
            <span className="text-center text-xs text-gray-500">
              {linhaValores(oferta.valorServicosCentavos, o)}
            </span>
          </div>
        ))}
      {/* 0030 (H2): a regra de devolução, também aqui (a tela de retorno oferece trocar de meio). */}
      {oferta && textoRegraDevolucao(oferta.devolucao) && (
        <p className="text-center text-xs text-gray-500">{textoRegraDevolucao(oferta.devolucao)}</p>
      )}
      {oferta === null && (
        <p className="text-sm text-gray-600">O pagamento online está indisponível agora.</p>
      )}
      {podeNoLocal && (
        <Button
          size="lg"
          variant="outline"
          className="bg-white"
          disabled={ocupado}
          onClick={onPagarNoLocal}
        >
          {oferta === null ? "Confirmar e pagar no local" : "Pagar no local"}
        </Button>
      )}
    </div>
  );
}

/** Depois do limite do polling: "verificar de novo" (uma consulta, sem religar o intervalo). */
function VerificarDeNovo({
  situacao,
  esgotado
}: {
  situacao: ReturnType<typeof useSituacaoPagamento>;
  esgotado: boolean;
}) {
  if (!esgotado) {
    return (
      <p className="text-xs text-gray-500" aria-live="polite">
        {situacao.isFetching ? "Verificando…" : "Verificamos automaticamente a cada poucos segundos."}
      </p>
    );
  }
  return (
    <Button
      size="lg"
      variant="outline"
      className="bg-white"
      disabled={situacao.isFetching}
      onClick={() => void situacao.refetch()}
    >
      {situacao.isFetching ? "Verificando…" : "Verificar de novo"}
    </Button>
  );
}

/** Sem o pendente desta aba (outra aba/aparelho, storage bloqueado, link inválido): nada a perguntar. */
function SemStorage({ slug }: { slug: string }) {
  return (
    <Tela titulo="Pagamento">
      <p className="text-sm text-gray-600">{MENSAGEM_CONFIRMACAO_POR_EMAIL}</p>
      <NovaReserva slug={slug} />
    </Tela>
  );
}

function NovaReserva({ slug, destaque = false }: { slug: string; destaque?: boolean }) {
  return (
    <Link
      to={`/${encodeURIComponent(slug)}`}
      className={
        destaque
          ? "inline-flex min-h-12 items-center justify-center rounded-forma-botao bg-primaria-500 px-4 text-sm font-medium text-sobre-primaria hover:bg-primaria-600 hover:text-sobre-primaria-600"
          : "self-start text-sm font-medium text-primaria-600"
      }
    >
      Fazer uma nova reserva
    </Link>
  );
}

function Tela({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 p-5">
      <section className={`flex flex-col gap-3 ${CARTAO}`}>
        <h1 className="font-titulo text-[22px] font-bold leading-tight text-gray-900">{titulo}</h1>
        {children}
      </section>
    </main>
  );
}
