import { useEffect, useMemo, useRef, useState } from "react";
import { Button, BotaoWhatsApp, BottomSheet, formatarTelefone, useConfirm } from "@aurea/ui";
import { descreverServicoComEscolhas, type ClienteResumo, type ReservaPainel } from "@aurea/contracts";
import { useReservaMutations } from "../hooks/useReservas";
import { useClienteDaReserva } from "../hooks/useClientes";
import { useEstabelecimento } from "../hooks/useEstabelecimento";
import { mensagensDaReserva } from "../lib/mensagensWhatsApp";
import { ReagendarPicker } from "./ReagendarPicker";
import { useToast } from "../contexts/ToastContext";
import { mensagemErro } from "../lib/erros";
import { cancelavelNoPainel, comecouNoPainel, recusadaPorJaComecou } from "../lib/cancelamentoReserva";
import { horaDoISO, moedaBRL, quandoDaReserva } from "../lib/horario";
import { useAuth } from "../contexts/AuthContext";
import { HistoricoPagamento } from "../pages/agendamento/PagamentosPage";
import {
  linhaPagamentoReserva,
  mensagemCancelamentoPago,
  podeDevolverCortesia,
  seloContestacao,
  textoContestacao,
  toastCancelamento,
  type TomPagamento
} from "../lib/pagamentoOnline";
import { QuadroAnotacoesCliente } from "./AnotacoesCliente";
import { DevolverCortesiaModal } from "./DevolverCortesiaModal";
import { nomeDoCliente } from "../lib/nomeCliente";

/** Cor da linha de pagamento por tom (o "Pago" acompanha a cor do estabelecimento). */
const COR_TOM: Record<TomPagamento, string> = {
  sucesso: "bg-primaria-50 text-primaria-600",
  neutro: "bg-gray-100 text-gray-600",
  aviso: "bg-amber-50 text-amber-800",
  erro: "bg-red-50 text-red-700"
};

/**
 * Detalhe de uma reserva na agenda do painel (0004): dados do consumidor, itens (atendimentos) e
 * as ações — reagendar/adiantar cada item (picker de horários livres) e cancelar a reserva inteira.
 *
 * 0047: também abre do detalhe do CLIENTE ("Abrir" em cada reserva — as mesmas ações, P2). Lá vem com
 * `mostrarAnotacoes={false}` (as notas já estão na tela de baixo) e sem `onVerCliente` (sem laço). Na agenda,
 * `onVerCliente` liga o "Ver cliente": a api devolve o cabeçalho do cliente da reserva e a agenda abre o detalhe dele.
 */
export function ReservaDetalheSheet({
  reserva,
  aberto,
  onFechar,
  onVerCliente,
  mostrarAnotacoes = true
}: {
  reserva: ReservaPainel | null;
  aberto: boolean;
  onFechar: () => void;
  /** 0047 (P3): presente ⇒ mostra "Ver cliente" (só com cliente na área: confirmada/cancelada, com contato). */
  onVerCliente?: (cliente: ClienteResumo) => void;
  /** 0047 (D1): o quadro "Anotação do cliente" (padrão: sim). */
  mostrarAnotacoes?: boolean;
}) {
  const { cancelar, falta } = useReservaMutations();
  const toast = useToast();
  const confirmar = useConfirm();
  // Fonte do nome: a query do estabelecimento (core/0016), e não o `tenant` do `AuthContext`,
  // que fica `null` depois de um F5 — as mensagens saíam sem o nome do estabelecimento.
  const { data: estabelecimento } = useEstabelecimento();
  const [reagendandoItemId, setReagendandoItemId] = useState<string | null>(null);
  // core/0048 (C14): o seletor do item monta ao abrir e desmonta 240 ms depois de fechar (o tempo da altura animada) —
  // não busca horários de item fechado.
  const [pickerMontadoId, setPickerMontadoId] = useState<string | null>(null);
  useEffect(() => {
    if (reagendandoItemId) {
      setPickerMontadoId(reagendandoItemId);
      return;
    }
    const t = setTimeout(() => setPickerMontadoId(null), 240);
    return () => clearTimeout(t);
  }, [reagendandoItemId]);
  // 0030: contestação e histórico do pagamento — o histórico é do dono.
  const { user } = useAuth();
  const dono = user?.role === "owner";
  const [historicoAberto, setHistoricoAberto] = useState(false);
  // 0050: "Devolver ao cliente" — só o dono, reserva cancelada sem devolução e sem contestação.
  const [devolvendo, setDevolvendo] = useState(false);
  // 0047 (P3): "Ver cliente". O resumo só abre o cliente se ESTA reserva ainda está aberta quando a resposta chega (P6
  // da crítica: fechar durante o pedido não abre outra tela sozinho).
  const verCliente = useClienteDaReserva();
  const abertaAgora = useRef<string | null>(null);
  useEffect(() => {
    abertaAgora.current = aberto && reserva ? reserva.id : null;
  }, [aberto, reserva]);
  const podeVerCliente =
    !!onVerCliente &&
    !!reserva?.consumidor &&
    reserva.clienteRemovido !== true &&
    (reserva.status === "confirmada" || reserva.status === "cancelada");

  async function aoVerCliente() {
    if (!reserva || !onVerCliente) return;
    const id = reserva.id;
    try {
      const cliente = await verCliente.mutateAsync(id);
      if (abertaAgora.current === id) onVerCliente(cliente);
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  const editavel = reserva?.status === "confirmada";
  // 0039: reserva que já começou não cancela (o `jaComecou` vem do servidor). O "Reagendar" por item segue no `editavel`.
  // 0043 (A4): "começou" também pelo relógio do aparelho — a agenda aberta desde antes do horário tem o `jaComecou`
  // velho. Começou ⇒ some o "Cancelar" (daria 409) e aparece o "Marcar falta"; quem decide segue sendo o servidor.
  const comecou = !!reserva && comecouNoPainel(reserva);
  const cancelavel = editavel && !!reserva && cancelavelNoPainel(reserva) && !comecou;
  const podeFalta = editavel && comecou;
  const podeCortesia = !!reserva && reserva.status !== "confirmada" && podeDevolverCortesia(reserva.pagamento, dono);
  // Trocar de reserva (ou fechar o detalhe) fecha o modal da cortesia.
  useEffect(() => {
    if (!aberto) setDevolvendo(false);
  }, [aberto, reserva?.id]);

  // Mensagens sugeridas do WhatsApp (0016). Recalculadas só quando a reserva/estabelecimento
  // mudam — o `BotaoWhatsApp` usa a primeira como texto inicial ao abrir o editor.
  const mensagensWhatsApp = useMemo(
    () => (reserva ? mensagensDaReserva(reserva, estabelecimento?.nome) : []),
    [reserva, estabelecimento?.nome]
  );

  async function aoCancelar() {
    if (!reserva) return;
    // 0029: reserva paga online ⇒ o aviso do reembolso vem ANTES (critério 17).
    const avisoPago = mensagemCancelamentoPago(reserva.pagamento);
    const ok = await confirmar({
      titulo: "Cancelar reserva?",
      mensagem: (
        <div className="space-y-2">
          {avisoPago && (
            <p className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800">{avisoPago}</p>
          )}
          <p>
            O horário volta a ficar livre para novos agendamentos. Esta ação não pode ser desfeita.
          </p>
        </div>
      ),
      textoConfirmar: "Cancelar reserva",
      perigo: true
    });
    if (!ok) return;
    try {
      const cancelada = await cancelar.mutateAsync(reserva.id);
      // O toast diz o que aconteceu com o dinheiro: devolvido, em andamento ou pelo Stripe.
      const t = toastCancelamento(cancelada.pagamento);
      toast[t.tipo](t.texto);
      onFechar();
    } catch (e) {
      toast.erro(mensagemErro(e));
      // 0039: começou com a tela aberta — a lista é relida pelo hook; fecha para não ficar com o botão velho.
      if (recusadaPorJaComecou(e)) onFechar();
    }
  }

  /** 0043: marca ou desfaz a falta. Reversível ⇒ sem confirmação; o sheet fica aberto (a agenda relê a reserva). */
  async function aoAlternarFalta() {
    if (!reserva) return;
    const marcar = !reserva.falta;
    try {
      await falta.mutateAsync({ reservaId: reserva.id, falta: marcar });
      toast.sucesso(marcar ? "Falta registrada." : "Falta desfeita.");
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  return (
    <>
    <BottomSheet
      aberto={aberto}
      // 0050 (AJ-7): com o modal da cortesia aberto (irmão), o Esc fecha só ele.
      onFechar={() => {
        if (!devolvendo) onFechar();
      }}
      // 0046: os dados do cliente foram eliminados a pedido dele.
      titulo={reserva?.clienteRemovido === true ? "Cliente removido" : (nomeDoCliente(reserva?.consumidor?.nome) ?? "Reserva")}
      // core/0048 (C14): o dia e o intervalo da reserva, do menor início ao maior fim (itens podem vir fora de ordem).
      subtitulo={reserva ? quandoDaReserva(reserva.itens) : undefined}
      arrastavel
      // 0016: o telefone saiu do `subtitulo` (que é `string`) para o corpo, onde cabe o botão de
      // WhatsApp ao lado — evita alargar `BottomSheet.subtitulo` para `ReactNode`, mexendo num
      // componente usado por várias telas.
      rodape={
        reserva && podeFalta ? (
          <div className="flex justify-end">
            <Button size="sm" variant="outline" onClick={aoAlternarFalta} disabled={falta.isPending}>
              {reserva.falta ? "Desfazer falta" : "Marcar falta"}
            </Button>
          </div>
        ) : reserva && cancelavel ? (
          <div className="flex justify-end">
            <Button
              size="sm"
              variant="outline"
              className="border-red-200 text-red-600 hover:bg-red-50"
              onClick={aoCancelar}
              disabled={cancelar.isPending}
            >
              Cancelar reserva
            </Button>
          </div>
        ) : reserva && podeCortesia ? (
          <div className="flex justify-end">
            <Button size="sm" variant="outline" onClick={() => setDevolvendo(true)}>
              Devolver ao cliente
            </Button>
          </div>
        ) : undefined
      }
    >
      {!reserva ? null : (
        <div className="space-y-3">
          {/* 0046: sem contato nem anotações (o `consumidor` vem nulo); o horário, o serviço e o valor ficam. */}
          {reserva.clienteRemovido === true && (
            <p className="text-sm text-gray-500">Os dados deste cliente foram eliminados a pedido dele.</p>
          )}
          {/* Contato do consumidor + atalho de WhatsApp (0016). O `BotaoWhatsApp` não renderiza
              nada quando o telefone é ausente/inválido, então o `&&` cobre o caso do `hold`
              (reserva sem consumidor) e o componente cobre o número corrompido. */}
          {reserva.consumidor?.telefone && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm text-gray-500">{formatarTelefone(reserva.consumidor.telefone)}</span>
              <BotaoWhatsApp
                telefone={reserva.consumidor.telefone}
                mensagens={mensagensWhatsApp}
              />
            </div>
          )}

          {/* 0047 (P3): da agenda para o detalhe do cliente (histórico, contadores, anotações). */}
          {podeVerCliente && (
            <div className="flex justify-end">
              <Button size="sm" variant="outline" onClick={() => void aoVerCliente()} disabled={verCliente.isPending}>
                {verCliente.isPending ? "Abrindo…" : "Ver cliente"}
              </Button>
            </div>
          )}

          {/* 0045: a nota mais recente do cliente da reserva (só com consumidor: um hold não tem cliente). 0047: não
              no detalhe aberto pelo cliente, onde as notas já estão na tela de baixo. */}
          {mostrarAnotacoes && reserva.consumidor && <QuadroAnotacoesCliente reservaId={reserva.id} />}

          {/* 0029: "Pago online · R$ 105,61 · cartão" (ou o estado da devolução). */}
          {reserva.pagamento && (
            <p
              className={`rounded-lg px-3 py-2 text-sm font-medium ${
                COR_TOM[linhaPagamentoReserva(reserva.pagamento).tom]
              }`}
            >
              {linhaPagamentoReserva(reserva.pagamento).texto}
            </p>
          )}

          {/* 0030 (#137): contestação — o selo para todos; o que fazer (com o prazo do Stripe) para o dono. */}
          {reserva.pagamento?.contestacao && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">
              {seloContestacao(reserva.pagamento.contestacao) && (
                <span className="mb-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                  {seloContestacao(reserva.pagamento.contestacao)}
                </span>
              )}
              <p>{textoContestacao(reserva.pagamento.contestacao, dono)}</p>
            </div>
          )}

          {/* 0030 (T9): o histórico do pagamento, só para o dono (a api responde 403 aos outros). */}
          {dono && reserva.pagamento && (
            <div>
              <button
                type="button"
                onClick={() => setHistoricoAberto((a) => !a)}
                className="text-xs font-medium text-primaria-600 hover:underline"
                aria-expanded={historicoAberto}
              >
                {historicoAberto ? "Esconder histórico do pagamento" : "Ver histórico do pagamento"}
              </button>
              {historicoAberto && <HistoricoPagamento reservaId={reserva.id} />}
            </div>
          )}

          {/* 0043: o cliente não veio (âmbar: nem o tom de sucesso, nem o vermelho da cancelada). */}
          {reserva.status === "confirmada" && reserva.falta && (
            <span className="inline-block rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
              Faltou
            </span>
          )}

          {reserva.status !== "confirmada" && (
            <span className="inline-block rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-500">
              {reserva.status === "cancelada" ? "Cancelada" : reserva.status}
            </span>
          )}

          {reserva.itens.map((item) => (
            <div key={item.id} className="rounded-forma-md border border-gray-200 bg-white p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold tabular-nums text-gray-900">
                    {horaDoISO(item.inicio)}–{horaDoISO(item.fim)} ·{" "}
                    {descreverServicoComEscolhas(item.servico.nome, item.escolhas, { comObservacao: true })}
                  </p>
                  <p className="text-xs text-gray-500">
                    {item.profissional.nome} · {moedaBRL(item.servico.valorCentavos)}
                    {/* 0044: com promoção, o cheio riscado e o nome dela (snapshot do hold). */}
                    {item.servico.valorCheioCentavos != null && (
                      <>
                        {" "}
                        <s className="text-gray-400">{moedaBRL(item.servico.valorCheioCentavos)}</s>
                        {item.promocaoNome ? ` · ${item.promocaoNome}` : ""}
                      </>
                    )}
                  </p>
                </div>
                {editavel && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-expanded={reagendandoItemId === item.id}
                    onClick={() =>
                      setReagendandoItemId((atual) =>
                        atual === item.id ? null : item.id
                      )
                    }
                  >
                    {reagendandoItemId === item.id ? "Fechar" : "Reagendar"}
                  </Button>
                )}
              </div>

              {/* core/0048 (C14): o seletor abre com a altura animada. */}
              <div
                className={`grid transition-[grid-template-rows] duration-base ease-saida ${
                  reagendandoItemId === item.id ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
                }`}
              >
                <div className="min-h-0 overflow-hidden">
                  {pickerMontadoId === item.id && (
                    <ReagendarPicker
                      reserva={reserva}
                      item={item}
                      onPronto={() => {
                        setReagendandoItemId(null);
                        onFechar();
                      }}
                    />
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </BottomSheet>
    {reserva?.pagamento && podeCortesia && (
      <DevolverCortesiaModal
        aberto={aberto && devolvendo}
        reservaId={reserva.id}
        pagamento={reserva.pagamento}
        onFechar={() => setDevolvendo(false)}
      />
    )}
    </>
  );
}
