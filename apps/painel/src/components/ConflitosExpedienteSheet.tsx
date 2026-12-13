import { useState } from "react";
import { Button, BottomSheet, useConfirm } from "@aurea/ui";
import { descreverServicoComEscolhas, type AgendamentoAfetado } from "@aurea/contracts";
import { ReagendarPicker } from "./ReagendarPicker";
import { useReservaMutations } from "../hooks/useReservas";
import { useAgendamentoConfig } from "../hooks/useAgendamentoConfig";
import {
  AVISO_CANCELAR_PROVISORIA,
  mensagemCancelamentoPago,
  toastCancelamento
} from "../lib/pagamentoOnline";
import { useToast } from "../contexts/ToastContext";
import { mensagemErro } from "../lib/erros";
import type { FaixaPayload } from "../lib/api/agendamento";
import { diaCivilDoISO, horaDoISO, rotuloDiaCivil } from "../lib/horario";
import { TEXTO_JA_COMECOU_CONFLITO, cancelavelNoPainel, recusadaPorJaComecou } from "../lib/cancelamentoReserva";
import { nomeDoCliente } from "../lib/nomeCliente";

/**
 * Resolução dos conflitos de uma mudança de expediente (0017).
 *
 * O expediente novo fica PENDENTE enquanto o lojista resolve, um a um, os atendimentos que
 * ficariam fora dele — reagendando ou cancelando. A lista não é editada localmente: cada
 * resolução manda o pai reconsultar o impacto no servidor (fonte de verdade), então ela
 * encolhe sozinha e continua correta mesmo se entrar reserva nova pelo link público.
 *
 * Zerada a lista, o rodapé libera a gravação do expediente.
 */
export function ConflitosExpedienteSheet({
  aberto,
  afetados,
  faixasPropostas,
  recarregando,
  salvando,
  onResolvido,
  onConfirmar,
  onFechar
}: {
  aberto: boolean;
  afetados: AgendamentoAfetado[];
  /** Expediente proposto — filtra os horários oferecidos ao reagendar. */
  faixasPropostas: FaixaPayload[];
  recarregando: boolean;
  salvando: boolean;
  onResolvido: () => void;
  onConfirmar: () => void;
  onFechar: () => void;
}) {
  const { cancelar } = useReservaMutations();
  const confirmar = useConfirm();
  const toast = useToast();
  const [reagendando, setReagendando] = useState<string | null>(null);
  // 0029: com o pagamento online ligado, uma reserva provisória pode estar no meio do pagamento.
  const { data: config } = useAgendamentoConfig();
  const cobrancaLigada = (config?.pagamentoOnline ?? "desligado") !== "desligado";

  const pendentes = afetados.length;

  async function aoCancelar(afetado: AgendamentoAfetado) {
    const { reserva } = afetado;
    const outros = reserva.itens.filter((i) => i.id !== afetado.itemId);
    // 0029: reserva paga ⇒ o aviso do reembolso vem ANTES (critério 17); provisória com a cobrança
    // ligada ⇒ o cliente pode estar pagando (critério 19).
    const avisoPago = mensagemCancelamentoPago(reserva.pagamento);
    const avisoProvisoria = reserva.status === "hold" && cobrancaLigada ? AVISO_CANCELAR_PROVISORIA : null;
    const ok = await confirmar({
      titulo: outros.length ? "Cancelar a reserva inteira?" : "Cancelar o atendimento?",
      mensagem: (
        <div className="space-y-2">
          <p>
            {nomeDoCliente(reserva.consumidor?.nome)
              ? `${nomeDoCliente(reserva.consumidor?.nome)} será avisado por e-mail do cancelamento.`
              : "Esta é uma reserva provisória, ainda sem cliente confirmado."}
          </p>
          {(avisoPago ?? avisoProvisoria) && (
            <p className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800">
              {avisoPago ?? avisoProvisoria}
            </p>
          )}
          {outros.length > 0 && (
            <div className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800">
              <p className="font-medium">
                Não dá para cancelar só um atendimento: a reserva inteira cai, incluindo
              </p>
              <ul className="mt-1 list-inside list-disc">
                {outros.map((i) => (
                  <li key={i.id}>
                    {rotuloDiaCivil(diaCivilDoISO(i.inicio))} · {horaDoISO(i.inicio)} ·{" "}
                    {descreverServicoComEscolhas(i.servico.nome, i.escolhas, { comObservacao: true })}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-gray-500">Esta ação não pode ser desfeita.</p>
        </div>
      ),
      textoConfirmar: "Cancelar reserva",
      textoCancelar: "Voltar",
      perigo: true
    });
    if (!ok) return;
    try {
      const cancelada = await cancelar.mutateAsync(reserva.id);
      // O toast diz o que aconteceu com o dinheiro: devolvido, em andamento ou pelo Stripe.
      const t = toastCancelamento(cancelada.pagamento);
      toast[t.tipo](t.texto);
      setReagendando(null);
      onResolvido();
    } catch (e) {
      toast.erro(mensagemErro(e));
      // 0039: a lista vem do impacto, não da query de reservas — refazê-lo é o que tira o botão velho.
      if (recusadaPorJaComecou(e)) onResolvido();
    }
  }

  return (
    <BottomSheet
      aberto={aberto}
      onFechar={onFechar}
      titulo="Agendamentos no caminho do novo expediente"
      rodape={
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-gray-500">
            {pendentes
              ? `${pendentes} ${pendentes === 1 ? "pendente" : "pendentes"}`
              : "Tudo resolvido."}
          </span>
          <Button onClick={onConfirmar} disabled={pendentes > 0 || salvando || recarregando}>
            {salvando ? "Salvando…" : "Salvar expediente"}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
          <p className="font-medium">O expediente novo ainda não foi salvo.</p>
          <p className="mt-1">
            Os atendimentos abaixo ficam fora dele. Reagende ou cancele cada um — essas ações
            valem <strong>na hora</strong>, não dá para desfazer, e o cliente é avisado por
            e-mail. Quando não sobrar nenhum, o expediente é salvo.
          </p>
        </div>

        {pendentes === 0 ? (
          <p className="py-4 text-center text-sm text-gray-500">
            Nenhum agendamento no caminho. Pode salvar o expediente.
          </p>
        ) : (
          afetados.map((afetado) => {
            const { reserva, itemId } = afetado;
            const item = reserva.itens.find((i) => i.id === itemId);
            if (!item) return null;
            const provisoria = reserva.status !== "confirmada";
            const aberta = reagendando === itemId;

            return (
              <div key={itemId} className="rounded-lg border border-gray-200 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-800">
                      {rotuloDiaCivil(diaCivilDoISO(item.inicio))} · {horaDoISO(item.inicio)}–
                      {horaDoISO(item.fim)}
                    </p>
                    <p className="text-xs text-gray-500">
                      {descreverServicoComEscolhas(item.servico.nome, item.escolhas, { comObservacao: true })} ·{" "}
                      {item.profissional.nome}
                    </p>
                    <p className="mt-0.5 text-xs text-gray-600">
                      {nomeDoCliente(reserva.consumidor?.nome) ?? "Reserva provisória (sem cliente ainda)"}
                    </p>
                    {provisoria && (
                      <span className="mt-1 inline-block rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-500">
                        Provisória — expira sozinha em alguns minutos
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {!provisoria && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setReagendando((a) => (a === itemId ? null : itemId))}
                      >
                        {aberta ? "Fechar" : "Reagendar"}
                      </Button>
                    )}
                    {cancelavelNoPainel(reserva) ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-red-600 hover:bg-red-50"
                        disabled={cancelar.isPending}
                        onClick={() => aoCancelar(afetado)}
                      >
                        {reserva.itens.length > 1
                          ? `Cancelar reserva inteira (${reserva.itens.length})`
                          : "Cancelar"}
                      </Button>
                    ) : (
                      // 0039: outro atendimento da mesma reserva já começou — cancelar deixou de ser saída (R-6).
                      <span className="max-w-[11rem] text-right text-[11px] text-gray-500">
                        {TEXTO_JA_COMECOU_CONFLITO}
                      </span>
                    )}
                  </div>
                </div>

                {aberta && (
                  <ReagendarPicker
                    reserva={reserva}
                    item={item}
                    faixasPropostas={faixasPropostas}
                    onPronto={() => {
                      setReagendando(null);
                      onResolvido();
                    }}
                    vazio={
                      cancelavelNoPainel(reserva) ? (
                        <p className="py-3 text-center text-xs text-gray-500">
                          Nenhum horário serve no expediente de hoje <em>e</em> no novo. Você pode
                          cancelar agora, ou salvar o novo expediente e reagendar depois pela
                          Agenda.
                        </p>
                      ) : (
                        <p className="py-3 text-center text-xs text-gray-500">
                          Nenhum horário serve no expediente de hoje <em>e</em> no novo, e esta reserva
                          já começou — não dá para cancelar. Fale com o cliente.
                        </p>
                      )
                    }
                  />
                )}
              </div>
            );
          })
        )}

        {recarregando && (
          <p className="text-center text-xs text-gray-400">Conferindo o que ainda falta…</p>
        )}
      </div>
    </BottomSheet>
  );
}
