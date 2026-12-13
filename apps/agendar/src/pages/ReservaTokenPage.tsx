import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Button, CheckDesenhado, Esqueleto, useConfirm } from "@aurea/ui";
import { descreverServicoComEscolhas } from "@aurea/contracts";
import {
  useCancelarReserva,
  usePersonalizacao,
  useReservaPorToken
} from "../hooks/useAgendamento";
import { usePersonalizacaoTenant } from "../contexts/PersonalizacaoContext";
import {
  diaLongo,
  horaLocalISO,
  MENSAGEM_RESERVA_NAO_ENCONTRADA,
  mensagemDeErro,
  reais
} from "../lib/format";
import { tokenReservaValido } from "../lib/token";
import { classesPilulaStatus, rotuloStatus } from "../lib/statusReserva";
import { veioDaConfirmacao, veioDeMinhasReservas } from "../lib/origemReserva";
import {
  clientePodeCancelar,
  MENSAGEM_CANCELAR_RESERVA_PAGA,
  MENSAGEM_RESERVA_JA_COMECOU,
  previaVencida,
  textoPagamentoResumo,
  textoPreviaCancelamento
} from "../lib/pagamento";
import { Chevron, GRUPO, LINHA, VoltarIOS } from "../components/VoltarIOS";
import { CARTAO } from "../components/fluxo/estilo";

/** Célula do iOS: a linha inteira é o alvo (44 px), com chevron à direita. */
const CELULA =
  "flex min-h-11 items-center justify-between px-4 py-3 text-[15px] text-primaria-600 transition-colors active:bg-gray-100";

/**
 * Self-service por token (0003): o consumidor consulta e cancela a própria reserva, sem
 * conta. É também a tela mostrada após confirmar (o link pode ser guardado/compartilhado).
 */
export function ReservaTokenPage() {
  const { tenantSlug = "", token = "" } = useParams();
  const reserva = useReservaPorToken(tenantSlug, token);
  const cancelar = useCancelarReserva(tenantSlug, token);
  const confirmar = useConfirm();
  const navigate = useNavigate();
  // 0024: aberta por "Minhas reservas" → oferece voltar para a lista (pelo histórico).
  const deMinhasReservas = veioDeMinhasReservas(useLocation().state);
  // core/0047 (C18): chegou LOGO DEPOIS de confirmar ⇒ o check é desenhado, uma vez. A marca é lida no 1º render e
  // apagada do histórico (o F5 não anima de novo). Outra chamada a `useLocation` de propósito: o gate da 0024 casa a
  // linha de cima literalmente.
  const localizacao = useLocation();
  const [animarCheck] = useState(() => veioDaConfirmacao(localizacao.state));
  useEffect(() => {
    if (veioDaConfirmacao(localizacao.state)) {
      navigate(localizacao.pathname, { replace: true, state: null });
    }
  }, [localizacao.state, localizacao.pathname, navigate]);
  // 0031 (#153): identidade do estabelecimento no topo. Vem do contexto do `TemaTenant`; sem
  // personalização carregada é o padrão (`nome: ""`, sem logo) e o bloco não aparece.
  const { nome, logoUrl } = usePersonalizacaoTenant();
  // 0031 (C7): a MESMA query que o `TemaTenant` já montou (sem requisição a mais). Só com ela em
  // sucesso a agenda está aberta: no `402` (assinatura vencida — esta rota vive pela carve-out),
  // carregando ou em erro, os atalhos levariam a telas de "agendamento indisponível". O
  // react-query v5 dá `isSuccess` falso também com `data` antigo depois de um refetch que falhou.
  const agendaAberta = usePersonalizacao(tenantSlug).isSuccess;

  async function aoCancelar() {
    // 0030 (H5): reserva paga ⇒ o diálogo mostra a PRÉVIA do servidor (quanto volta, quanto fica, até quando), e o
    // valor mostrado vai junto para o servidor conferir. Prévia com o prazo vencido no relógio do aparelho ⇒ relê
    // antes, para não mostrar uma devolução que já não vale.
    let atual = reserva.data;
    if (atual?.cancelamento && previaVencida(atual.cancelamento, Date.now())) {
      atual = (await reserva.refetch()).data ?? atual;
    }
    const previa = atual?.pagamento?.situacao === "pago" ? (atual.cancelamento ?? null) : null;
    const textos = previa && atual?.pagamento ? textoPreviaCancelamento(previa, atual.pagamento.meio) : null;
    const ok = await confirmar({
      titulo: "Cancelar sua reserva?",
      mensagem: textos?.mensagem ?? "O horário volta a ficar disponível e esta ação não pode ser desfeita.",
      textoConfirmar: textos?.textoConfirmar ?? "Cancelar reserva",
      textoCancelar: "Voltar",
      perigo: true
    });
    if (!ok) return;
    cancelar.mutate(previa ? { reembolsoEsperadoCentavos: previa.reembolsoCentavos } : {});
  }

  // 0021: token fora do formato não é buscado (a query fica desligada). Sem este ramo, a query
  // desligada cairia no de erro abaixo e diria "Algo deu errado". Diz o mesmo que o 404.
  if (!tokenReservaValido(token)) {
    return (
      <Centro>
        <p className={`text-sm text-red-700 ${CARTAO}`}>{MENSAGEM_RESERVA_NAO_ENCONTRADA}</p>
      </Centro>
    );
  }
  if (reserva.isLoading) {
    return (
      <Centro>
        <div className={CARTAO}>
          <Esqueleto linhas={3} altura={56} rotulo="Carregando reserva…" />
        </div>
      </Centro>
    );
  }
  if (reserva.isError || !reserva.data) {
    return (
      <Centro>
        <p className={`text-sm text-red-700 ${CARTAO}`}>{mensagemDeErro(reserva.error)}</p>
      </Centro>
    );
  }

  const r = reserva.data;
  const cancelada = r.status === "cancelada";
  // 0029: `?? null` — uma api anterior à 0029 não manda o campo. 0030: paga online ⇒ o cliente cancela com a
  // PRÉVIA do servidor (`cancelamento`); sem ela (api anterior, pagamento em andamento), a tela manda falar com o
  // estabelecimento.
  const pagamento = r.pagamento ?? null;
  // 0039: reserva que já começou não cancela — o `jaComecou` vem do servidor.
  const podeCancelar = clientePodeCancelar(r.status, pagamento, r.cancelamento ?? null, r.jaComecou);
  const umItem = r.itens.length === 1;
  // 0025: o serviço com a escolha congelada — "Pintar o cabelo (Cor: Loiro)".
  const nomeDoItem = (it: (typeof r.itens)[number]) =>
    // Com a observação (C15): quem vê esta tela tem o token — foi quem escreveu, ou quem recebeu o
    // link. Texto puro no React; nunca vira link.
    descreverServicoComEscolhas(it.servico.nome, it.escolhas, { comObservacao: true });
  // Resumo textual dos itens (usado no compartilhamento) — lê a hora do offset do próprio ISO.
  const slug = encodeURIComponent(tenantSlug);
  // 0031 (C6): "outro horário" numa reserva em `hold` (pagamento em andamento) sugeriria que esta
  // não vale; "Minhas reservas" já está no topo quando a tela foi aberta pela lista.
  const atalhoAgendar = agendaAberta && r.status !== "hold";
  const atalhoMinhasReservas = agendaAberta && !deMinhasReservas;
  const resumoItens = r.itens
    .map(
      (it) =>
        `${nomeDoItem(it)} com ${it.profissional.nome}, ${diaLongo(
          it.inicio.slice(0, 10)
        )} às ${horaLocalISO(it.inicio)}`
    )
    .join(" · ");

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 p-5">
      {deMinhasReservas && (
        <nav className="-mb-2">
          <VoltarIOS rotulo="Minhas reservas" onClick={() => navigate(-1)} />
        </nav>
      )}
      {(logoUrl || nome) && (
        <div className="flex items-center gap-3 px-1">
          {logoUrl && (
            <img
              src={logoUrl}
              // O nome está escrito ao lado: o leitor de tela não precisa ouvi-lo duas vezes.
              alt={nome ? "" : "Logo do estabelecimento"}
              className="h-12 w-12 shrink-0 rounded-forma-md object-contain"
            />
          )}
          {nome && <p className="min-w-0 truncate font-titulo text-lg font-bold text-gray-900">{nome}</p>}
        </div>
      )}
      <header className={`${CARTAO} flex items-center gap-4`}>
        {/* O check é de reserva CONFIRMADA: cancelada ou com pagamento em andamento não ganham o selo. */}
        {r.status === "confirmada" && <CheckDesenhado animar={animarCheck} tamanho={56} className="shrink-0" />}
        <div className="flex min-w-0 flex-col items-start gap-1">
          <h1 className="font-titulo text-[22px] font-bold leading-tight text-gray-900">Sua reserva</h1>
          <span className={classesPilulaStatus(r.status)}>{rotuloStatus(r.status)}</span>
        </div>
      </header>

      <div className={`flex flex-col gap-3 text-sm ${CARTAO}`}>
        <ul className="flex flex-col gap-3">
          {r.itens.map((it, i) => (
            <li
              key={`${it.servico.nome}-${it.inicio}-${i}`}
              className="flex flex-col gap-1 border-b border-gray-100 pb-3 last:border-0 last:pb-0"
            >
              <span className="font-medium">{nomeDoItem(it)}</span>
              <dl className="flex flex-col gap-1 text-gray-500">
                <Linha rotulo="Profissional" valor={it.profissional.nome} />
                <Linha rotulo="Dia" valor={diaLongo(it.inicio.slice(0, 10))} />
                <Linha
                  rotulo="Horário"
                  valor={`${horaLocalISO(it.inicio)} – ${horaLocalISO(it.fim)}`}
                />
              </dl>
            </li>
          ))}
        </ul>
        <div className="flex justify-between border-t border-gray-100 pt-3">
          <span className="text-gray-500">Total ({r.duracaoTotalMin} min)</span>
          <span className="font-titulo font-bold tabular-nums text-gray-900">{reais(r.valorTotalCentavos)}</span>
        </div>
        {r.consumidor && <Linha rotulo="Em nome de" valor={r.consumidor.nome} />}
        {pagamento && (
          <p className="border-t border-gray-100 pt-3 text-gray-700">
            {textoPagamentoResumo(pagamento)}
          </p>
        )}
      </div>

      <Compartilhar
        titulo={umItem ? `Reserva — ${nomeDoItem(r.itens[0]!)}` : "Sua reserva"}
        texto={`${resumoItens}.`}
      />

      {cancelar.isError && (
        <p className="rounded-forma-md bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-700 ring-1 ring-red-100" role="alert">
          {mensagemDeErro(cancelar.error)}
        </p>
      )}

      {!cancelada && !podeCancelar && (
        <p className={`text-center text-sm text-gray-600 ${CARTAO}`}>
          {r.jaComecou ? MENSAGEM_RESERVA_JA_COMECOU : MENSAGEM_CANCELAR_RESERVA_PAGA}
        </p>
      )}
      {podeCancelar && (
        <Button
          variant="outline"
          size="lg"
          className="bg-white"
          disabled={cancelar.isPending}
          onClick={aoCancelar}
        >
          {cancelar.isPending ? "Cancelando…" : "Cancelar reserva"}
        </Button>
      )}
      {cancelada && (
        <p className={`text-center text-sm text-gray-500 ${CARTAO}`}>
          Esta reserva foi cancelada.
        </p>
      )}

      {(atalhoAgendar || atalhoMinhasReservas) && (
        <nav aria-label="Atalhos" className={GRUPO}>
          {atalhoAgendar && (
            <Link to={`/${slug}`} className={`${LINHA} ${CELULA}`}>
              <span>Agendar outro horário</span>
              <Chevron direcao="direita" className="h-5 w-5 text-gray-300" />
            </Link>
          )}
          {atalhoMinhasReservas && (
            <Link to={`/${slug}/minhas-reservas`} className={`${LINHA} ${CELULA}`}>
              <span>Minhas reservas</span>
              <Chevron direcao="direita" className="h-5 w-5 text-gray-300" />
            </Link>
          )}
        </nav>
      )}
    </main>
  );
}

/**
 * Ações de compartilhamento da reserva (item de UX): usa a Web Share API nativa quando
 * disponível (celular) e sempre oferece "copiar link". O link é a própria URL do token —
 * o consumidor guarda/compartilha para reabrir a reserva depois.
 */
function Compartilhar({ titulo, texto }: { titulo: string; texto: string }) {
  const [copiado, setCopiado] = useState(false);
  const url = typeof window !== "undefined" ? window.location.href : "";
  const podeCompartilhar =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  async function compartilhar() {
    try {
      await navigator.share({ title: titulo, text: texto, url });
    } catch {
      // usuário cancelou ou não suportado — silencioso.
    }
  }

  async function copiar() {
    try {
      await navigator.clipboard.writeText(url);
      setCopiado(true);
      window.setTimeout(() => setCopiado(false), 2000);
    } catch {
      setCopiado(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {podeCompartilhar && (
        <Button variant="outline" size="lg" className="w-full bg-white" onClick={compartilhar}>
          Compartilhar
        </Button>
      )}
      <Button variant="outline" size="lg" className="w-full bg-white" onClick={copiar}>
        {copiado ? "Link copiado ✓" : "Copiar link"}
      </Button>
    </div>
  );
}

function Linha({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-gray-500">{rotulo}</dt>
      <dd className="text-right font-medium">{valor}</dd>
    </div>
  );
}

const Centro = ({ children }: { children: React.ReactNode }) => (
  <main className="mx-auto flex min-h-screen max-w-md items-center justify-center p-6">
    {children}
  </main>
);
