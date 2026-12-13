import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { SeletorHorario, useConfirm } from "@aurea/ui";
import type {
  FaixaDisponibilidadeInput,
  ItemReservaPainel,
  ReservaPainel
} from "@aurea/contracts";
import { agoraNoFuso, descreverServicoComEscolhas, faixasCobrem } from "@aurea/contracts";
import { useReservaMutations } from "../hooks/useReservas";
import { useAgendamentoConfig } from "../hooks/useAgendamentoConfig";
import { useToast } from "../contexts/ToastContext";
import { horariosReagendar } from "../lib/api/agendamento";
import { slotsParaCalendario } from "../lib/slotsParaCalendario";
import { mensagemErro } from "../lib/erros";
import { decorarHorariosReagendar, outroItemQueColide, textoColisao } from "../lib/reagendar";
import {
  diaCivilDeData,
  diaCivilDoISO,
  horaDoISO,
  minutosDoISO,
  rotuloDiaCivil,
  somarDiasCivil
} from "../lib/horario";

/** Largura da janela consultada ao reagendar (dias). ≤ JANELA_MAX_DIAS (62) do motor. */
const JANELA_REAGENDAR_DIAS = 30;

/**
 * Picker de horários livres para reagendar/adiantar um item (0004). Extraído do
 * `ReservaDetalheSheet` na 0017 para ser reusado no fluxo de conflitos de expediente.
 *
 * `faixasPropostas` (0017): quando informado, só aparecem os horários que servem NOS DOIS
 * expedientes — o atual (que o motor já respeitou ao devolver os slots) e o proposto, ainda
 * não gravado. Sem isso, o lojista poderia reagendar para um horário que a própria mudança
 * de expediente derrubaria em seguida. É filtro de conveniência: quem manda continua sendo o
 * servidor, que revalida o instante ao reagendar.
 */
export function ReagendarPicker({
  reserva,
  item,
  faixasPropostas,
  onPronto,
  vazio
}: {
  reserva: ReservaPainel;
  item: ItemReservaPainel;
  faixasPropostas?: FaixaDisponibilidadeInput[];
  onPronto: () => void;
  /** Texto alternativo quando não sobra nenhum horário (o fluxo de conflitos explica o porquê). */
  vazio?: React.ReactNode;
}) {
  const { reagendar } = useReservaMutations();
  // 0049: a opção do atendimento simultâneo. Enquanto a config carrega (ou se falhar), `false` — o lado estrito: apaga
  // a mais, nunca oferece o que o servidor recusaria (a barreira é o 409 ITEM_CONFLITA_NA_RESERVA).
  const permiteSimultaneo = useAgendamentoConfig().data?.permiteAtendimentoSimultaneo === true;
  const toast = useToast();
  const pedirConfirmacao = useConfirm();

  const diaAtual = diaCivilDoISO(item.inicio);
  const inicioAtualMin = minutosDoISO(item.inicio);

  // Consulta por JANELA (não mais dia-a-dia): de = hoje; o servidor recorta ao "hoje" do
  // tenant e ao horizonte. As chaves da faixa vêm da resposta (fuso do tenant), então usar
  // o "hoje" do navegador só como limite frouxo da query não desalinha a faixa.
  const de = diaCivilDeData(new Date());
  const ate = somarDiasCivil(de, JANELA_REAGENDAR_DIAS);

  const { data, isLoading, isError } = useQuery({
    queryKey: ["agendamento", "horarios-reagendar", reserva.id, item.id, de, ate],
    queryFn: () => horariosReagendar(reserva.id, item.id, de, ate)
  });

  const calendario = useMemo(() => {
    if (!data) return null;
    // core/0048 (#226): o "hoje" da faixa no fuso do tenant (o da resposta). Fica com o valor da consulta — uma aba
    // aberta depois da meia-noite só atualiza na próxima consulta, o que é aceito.
    const hoje = agoraNoFuso(data.timezone)?.dia;
    if (!faixasPropostas) return slotsParaCalendario(data, hoje);
    // Interseção com o expediente proposto (0017): o dia que ficar sem nenhum horário some.
    const dias = data.dias
      .map((d) => ({
        ...d,
        slots: d.slots.filter((s) =>
          faixasCobrem(faixasPropostas, s.inicio, item.servico.duracaoMin)
        )
      }))
      .filter((d) => d.slots.length > 0);
    return slotsParaCalendario({ ...data, dias }, hoje);
  }, [data, faixasPropostas, item.servico.duracaoMin]);

  const [diaSelecionado, setDiaSelecionado] = useState<string | null>(null);
  const diaAtivo = useMemo(() => {
    if (!calendario) return null;
    const temHorario = (chave: string | null) =>
      chave != null &&
      calendario.dias.some((d) => d.chave === chave && (d.selecionavel ?? true));
    if (temHorario(diaSelecionado)) return diaSelecionado;
    if (temHorario(diaAtual)) return diaAtual; // abre no dia do item, se ele tiver horário
    return calendario.primeiroDisponivel;
  }, [calendario, diaSelecionado, diaAtual]);

  const mesmoDiaDoAtual = diaAtivo === diaAtual;

  // Horários do dia (0004 + 0026): o atual desabilitado, os anteriores como "adiantar" e, por
  // último, os que colidem com outro item da reserva apagados. Durante a mutação, tudo trava.
  const decoracao = useMemo(
    () =>
      decorarHorariosReagendar({
        horarios: diaAtivo ? calendario?.horariosPorDia[diaAtivo] ?? [] : [],
        item,
        itens: reserva.itens,
        mesmoDiaDoAtual,
        inicioAtualMin,
        permiteSimultaneo
      }),
    [calendario, diaAtivo, item, reserva.itens, mesmoDiaDoAtual, inicioAtualMin, permiteSimultaneo]
  );
  const horarios = useMemo(
    () =>
      reagendar.isPending
        ? decoracao.horarios.map((h) => ({ ...h, desabilitado: true }))
        : decoracao.horarios,
    [decoracao, reagendar.isPending]
  );

  async function escolher(novoInicio: string) {
    // Defesa no clique (0026): a grade não dispara para horário apagado, mas a regra mora aqui.
    const colide = outroItemQueColide(novoInicio, item, reserva.itens, permiteSimultaneo);
    if (colide) {
      toast.erro(`${textoColisao(colide)}.`);
      return;
    }
    const ok = await pedirConfirmacao({
      titulo: "Confirmar reagendamento?",
      mensagem: (
        <div className="space-y-2">
          <p className="font-medium text-gray-800">
            {descreverServicoComEscolhas(item.servico.nome, item.escolhas, { comObservacao: true })}
          </p>
          <p className="text-xs text-gray-500">{item.profissional.nome}</p>
          <div className="rounded-lg bg-gray-50 p-2.5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-gray-400">De</span>
              <span className="text-gray-500 line-through">
                {rotuloDiaCivil(diaCivilDoISO(item.inicio))} · {horaDoISO(item.inicio)}
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-3">
              <span className="text-xs text-gray-400">Para</span>
              <span className="font-semibold text-primaria-600">
                {rotuloDiaCivil(diaCivilDoISO(novoInicio))} · {horaDoISO(novoInicio)}
              </span>
            </div>
          </div>
        </div>
      ),
      textoConfirmar: "Reagendar",
      textoCancelar: "Voltar"
    });
    if (!ok) return;
    try {
      await reagendar.mutateAsync({
        reservaId: reserva.id,
        itemId: item.id,
        novoInicio
      });
      toast.sucesso("Atendimento reagendado.");
      onPronto();
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  return (
    // core/0048 (C14): enquanto o reagendamento grava, a grade ESMAECE (os horários continuam desabilitados, como antes)
    // — sem o `agruparPorPeriodo`, cujo tracejado faria a grade inteira parecer "indisponível" nesse intervalo.
    <div
      className={`mt-3 border-t border-dashed border-gray-200 pt-3 transition-opacity duration-rapida ${
        reagendar.isPending ? "pointer-events-none opacity-60" : ""
      }`}
    >
      <SeletorHorario
        visualDia="novo"
        dias={calendario?.dias ?? []}
        diaSelecionado={diaAtivo}
        onSelecionarDia={setDiaSelecionado}
        horarios={horarios}
        onEscolherHorario={(inicio) => escolher(inicio)}
        colunas={4}
        estado={
          isLoading
            ? "carregando"
            : isError
              ? "erro"
              : (calendario?.dias.length ?? 0) === 0
                ? "vazio"
                : "ok"
        }
        slotVazio={
          isLoading ? (
            <p className="py-3 text-center text-xs text-gray-400">Carregando horários…</p>
          ) : isError ? (
            <p className="py-3 text-center text-xs text-red-500">
              Não foi possível carregar os horários.
            </p>
          ) : (
            vazio ?? (
              <p className="py-3 text-center text-xs text-gray-400">
                Nenhum horário livre nos próximos dias.
              </p>
            )
          )
        }
      />
      {/* No toque o `title` do horário não aparece: é esta linha que explica o apagado (0026). */}
      {decoracao.algumApagado && (
        <p className="mt-2 text-[11px] text-gray-500">
          Os horários apagados coincidem com outro serviço desta reserva.
        </p>
      )}
      {mesmoDiaDoAtual && decoracao.algumDestacado && (
        <p className="mt-2 text-[11px] text-gray-400">
          Horários em destaque são mais cedo que o atual (adiantar).
        </p>
      )}
    </div>
  );
}
