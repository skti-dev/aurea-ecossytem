import { useEffect, useMemo, useRef, useState } from "react";
import { Button, BotaoWhatsApp, BottomSheet, Esqueleto, NumeroRolante, formatarTelefone, useConfirm } from "@aurea/ui";
import { Mail, Phone } from "lucide-react";
import type { ChaveCliente, ClienteResumo, ReservaPainel } from "@aurea/contracts";
import { useCliente, useEliminarCliente, useSepararContato } from "../hooks/useClientes";
import { useAuth } from "../contexts/AuthContext";
import { EliminarClienteModal } from "./EliminarClienteModal";
import { JuntarClienteModal } from "./JuntarClienteModal";
import { rotuloContato, textoDaChave, textoIncluiTambem } from "../lib/juncaoClientes";
import { AnotacoesCliente } from "./AnotacoesCliente";
import { ReservaDetalheSheet } from "./ReservaDetalheSheet";
import { useEstabelecimento } from "../hooks/useEstabelecimento";
import { useReservaMutations } from "../hooks/useReservas";
import { useToast } from "../contexts/ToastContext";
import { mensagemErro } from "../lib/erros";
import { mensagensDoCliente } from "../lib/mensagensWhatsApp";
import { comecouNoPainel } from "../lib/cancelamentoReserva";
import { moedaBRL } from "../lib/horario";
import {
  ROTULO_SELO,
  plural,
  rotuloDataHoraCliente,
  seloReservaCliente,
  type SeloReservaCliente
} from "../lib/clientes";
import { nomeDoCliente } from "../lib/nomeCliente";

const COR_SELO: Record<SeloReservaCliente, string> = {
  proxima: "bg-primaria-50 text-primaria-600",
  realizada: "bg-gray-100 text-gray-700",
  // 0043: âmbar — nem o tom de sucesso (`primaria`), nem o cinza de "Realizada", nem o vermelho da cancelada.
  falta: "bg-amber-50 text-amber-800",
  cancelada: "bg-red-50 text-red-700"
};

/**
 * Detalhe de um cliente (agendamento/0042, C5): contato (e-mail e o telefone, com o mesmo botão de WhatsApp da
 * Agenda), contadores, as anotações da equipe (0045) e as reservas dele, da mais tarde para a mais cedo, com "Ver mais".
 * Marcar/desfazer a falta (0043) dá aqui, na linha da reserva; cancelar e reagendar, pelo "Abrir" (0047). Abre por estado, sem mudar a rota:
 * e-mail e telefone não vão para a URL (D2).
 *
 * 0046: no rodapé, só para o DONO, "Eliminar dados do cliente" (a pedido dele, LGPD). O modal é IRMÃO do sheet
 * (P-A1 da crítica: o `BottomSheet` não usa portal); no sucesso, toast e `onEliminado` (a página fecha o detalhe).
 *
 * 0047 (P2): "Abrir" em cada reserva mostra, por cima, o MESMO detalhe da reserva da Agenda (cancelar, reagendar,
 * falta, pagamento, WhatsApp com as mensagens da reserva) — irmão do sheet, depois dele no DOM. A reserva é a do
 * próprio detalhe (relida pela invalidação que as mutações já fazem); se ela sair das páginas carregadas, o sheet da
 * reserva fecha em vez de ficar vazio (P2 da crítica). Sem quadro de notas e sem "Ver cliente" lá (D1).
 *
 * 0048: o cliente pode ser um GRUPO. "Também aparece como" lista os contatos juntados (toda a equipe vê); o dono separa
 * cada um (confirmação) e, no rodapé, "Juntar com outro cliente" abre o `JuntarClienteModal` (irmão). "Juntar" e
 * "Eliminar" só ficam ativos depois que o detalhe chega (P2 da crítica: os contatos vêm com ele, e o modal de eliminação
 * precisa mostrá-los). As ações usam `resumo.chave` — a principal que o servidor devolveu (P6).
 */
export function ClienteDetalheSheet({
  cliente,
  aberto,
  onFechar,
  onEliminado
}: {
  /** O resumo da lista: mostra o cabeçalho na hora, antes de o detalhe chegar. */
  cliente: ClienteResumo | null;
  aberto: boolean;
  onFechar: () => void;
  /** 0046: os dados foram eliminados — a página fecha o detalhe (o cliente sumiu da lista). */
  onEliminado?: () => void;
}) {
  const { data, isLoading, isError, error, fetchNextPage, hasNextPage, isFetchingNextPage } = useCliente(
    aberto ? (cliente?.chave ?? null) : null
  );
  // O cabeçalho mais novo é o do servidor (pode ter mudado desde a lista).
  const resumo = data?.pages[0]?.cliente ?? cliente;
  const reservas = data?.pages.flatMap((p) => p.reservas) ?? [];
  const { data: estabelecimento } = useEstabelecimento();
  const { user } = useAuth();
  // O servidor decide (403 para quem não é dono); aqui a tela só não oferece o botão.
  const dono = user?.role === "owner";
  const eliminar = useEliminarCliente();
  const separar = useSepararContato();
  const confirmar = useConfirm();
  const toast = useToast();
  const [eliminando, setEliminando] = useState(false);
  const [juntando, setJuntando] = useState(false);
  // 0048: os contatos juntados vêm com o detalhe (nunca do resumo da lista).
  const detalheChegou = !!data;
  const contatos = data?.pages[0]?.contatosJuntados ?? [];
  // core/0048 (C16): a cada abertura, os contadores ficam um quadro em zeros e depois rolam até o valor. Dois
  // `requestAnimationFrame` garantem que o quadro dos zeros foi pintado antes da troca (senão não há transição).
  const [rolarContadores, setRolarContadores] = useState(false);
  useEffect(() => {
    if (!aberto) {
      setRolarContadores(false);
      return;
    }
    let segundo = 0;
    const primeiro = requestAnimationFrame(() => {
      segundo = requestAnimationFrame(() => setRolarContadores(true));
    });
    return () => {
      cancelAnimationFrame(primeiro);
      cancelAnimationFrame(segundo);
    };
  }, [aberto, cliente?.chave]);
  // 0047: a reserva aberta por cima. Zerada quando o cliente fecha (reabrir o cliente não reabre a reserva).
  const [reservaAbertaId, setReservaAbertaId] = useState<string | null>(null);
  useEffect(() => {
    if (!aberto) setReservaAbertaId(null);
  }, [aberto]);
  const reservaAberta = reservaAbertaId ? (reservas.find((r) => r.id === reservaAbertaId) ?? null) : null;
  // A última reserva vista fica para a animação de saída do sheet da reserva.
  const ultimaReserva = useRef<ReservaPainel | null>(null);
  if (reservaAberta) ultimaReserva.current = reservaAberta;
  const reservaVisivel = aberto && reservaAberta !== null;
  // core/0042 (#86): o nome exibido sai limpo de bidi/controles (nomes gravados antes da 0020).
  const nomeCliente = nomeDoCliente(resumo?.nome) ?? "";
  const mensagensWhatsApp = useMemo(
    () => mensagensDoCliente(nomeCliente, estabelecimento?.nome),
    [nomeCliente, estabelecimento?.nome]
  );

  const confirmarEliminacao = async (): Promise<unknown> => {
    if (!resumo) return undefined;
    try {
      await eliminar.mutateAsync({ chave: resumo.chave, contatos, chaveDaTela: cliente?.chave });
    } catch (e) {
      return e;
    }
    setEliminando(false);
    toast.sucesso("Dados do cliente eliminados.");
    onEliminado?.();
    return undefined;
  };

  async function aoSeparar(contato: ChaveCliente) {
    if (!resumo) return;
    const ok = await confirmar({
      titulo: `Separar ${rotuloContato(contato)}?`,
      mensagem: "As reservas e anotações feitas com esse contato voltam a aparecer como outro cliente.",
      textoConfirmar: "Separar"
    });
    if (!ok) return;
    try {
      await separar.mutateAsync({ chave: resumo.chave, contato });
      toast.sucesso("Contato separado.");
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  return (
    <>
      <BottomSheet
        aberto={aberto}
        arrastavel
        // 0047 (P3 da crítica): o Esc fecha todos os sheets abertos; com a reserva por cima, só ela fecha.
        onFechar={() => {
          // 0048 (P3 da crítica): com um modal irmão aberto, o Esc fecha só ele.
          if (!reservaVisivel && !juntando && !eliminando) onFechar();
        }}
        titulo={nomeCliente || "Cliente"}
        rodape={
          dono && resumo ? (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setJuntando(true)} disabled={!detalheChegou}>
                Juntar com outro cliente
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="border-red-200 text-red-600 hover:bg-red-50"
                onClick={() => setEliminando(true)}
                disabled={!detalheChegou}
              >
                Eliminar dados do cliente
              </Button>
            </div>
          ) : undefined
        }
      >
        {resumo && (
          <div className="space-y-4">
            <div className="space-y-1 text-sm">
              {resumo.email ? (
                <a
                  href={`mailto:${resumo.email}`}
                  className="flex items-center gap-2 break-all text-primaria-600 hover:underline"
                >
                  <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {resumo.email}
                </a>
              ) : (
                <p className="flex items-center gap-2 text-gray-500">
                  <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Sem e-mail
                </p>
              )}
              {/* O mesmo padrão do detalhe da reserva na Agenda (0016): o número e o botão que abre o editor. O
                  `BotaoWhatsApp` some sozinho com número que não vira link (dado antigo fora de E.164). */}
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-gray-700">
                  <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {formatarTelefone(resumo.telefone)}
                </span>
                <BotaoWhatsApp telefone={resumo.telefone} mensagens={mensagensWhatsApp} />
              </div>
            </div>

            {/* 0048: os contatos juntados a este cliente (o grupo). */}
            {contatos.length > 0 && (
              <section aria-label="Também aparece como" className="text-sm">
                <h3 className="mb-1 font-semibold text-gray-900">Também aparece como</h3>
                <ul className="space-y-1">
                  {contatos.map((c) => (
                    <li key={textoDaChave(c)} className="flex items-center justify-between gap-2">
                      <span className="min-w-0 break-all text-gray-700">{rotuloContato(c)}</span>
                      {dono && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void aoSeparar(c)}
                          disabled={separar.isPending}
                        >
                          Separar
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* 0043: quatro contadores — dois por linha no celular (a 320 px quatro não cabem). */}
            <dl className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
              <Contador rotulo="Próximas" valor={resumo.proximas} rolar={rolarContadores} />
              <Contador rotulo="Realizadas" valor={resumo.realizadas} rolar={rolarContadores} />
              <Contador rotulo="Faltas" valor={resumo.faltas} rolar={rolarContadores} />
              <Contador rotulo="Canceladas" valor={resumo.canceladas} rolar={rolarContadores} />
            </dl>

            {/* 0045: as notas da equipe sobre o cliente (só com o sheet aberto: a lista só é pedida então). */}
            {aberto && <AnotacoesCliente chave={resumo.chave} />}

            <section aria-label="Reservas do cliente">
              <h3 className="mb-2 text-sm font-semibold text-gray-900">Reservas</h3>
              {isLoading && <Esqueleto linhas={2} altura={92} rotulo="Carregando reservas…" />}
              {isError && (
                <p className="text-sm text-red-700" role="alert">
                  {mensagemErro(error)}
                </p>
              )}
              {data && reservas.length === 0 && <p className="text-sm text-gray-600">Nenhuma reserva para mostrar.</p>}
              {reservas.length > 0 && (
                <ul className="space-y-2">
                  {reservas.map((r) => (
                    <LinhaReserva key={r.id} reserva={r} onAbrir={() => setReservaAbertaId(r.id)} />
                  ))}
                </ul>
              )}
              {hasNextPage && (
                <div className="mt-3 flex justify-end">
                  <Button variant="outline" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
                    {isFetchingNextPage ? "Carregando…" : "Ver mais"}
                  </Button>
                </div>
              )}
            </section>
          </div>
        )}
      </BottomSheet>
      <ReservaDetalheSheet
        reserva={reservaAberta ?? ultimaReserva.current}
        aberto={reservaVisivel}
        onFechar={() => setReservaAbertaId(null)}
        mostrarAnotacoes={false}
      />
      {dono && (
        <EliminarClienteModal
          aberto={eliminando && aberto}
          nome={nomeCliente}
          incluiTambem={textoIncluiTambem(contatos)}
          enviando={eliminar.isPending}
          onConfirmar={confirmarEliminacao}
          onCancelar={() => setEliminando(false)}
        />
      )}
      {dono && resumo && (
        <JuntarClienteModal
          aberto={juntando && aberto}
          chave={resumo.chave}
          nome={nomeCliente}
          onFechar={() => setJuntando(false)}
        />
      )}
    </>
  );
}

/**
 * Um contador do cliente (core/0048, C16). O valor vem do resumo da lista (não espera o detalhe); a cada abertura ele
 * rola até lá, partindo — por um quadro — de zeros do MESMO tamanho ("00" → "12" anima; "0" → "12" remontaria sem
 * animar). Com movimento reduzido, o `NumeroRolante` troca sem rolar.
 */
function Contador({ rotulo, valor, rolar }: { rotulo: string; valor: number; rolar: boolean }) {
  const texto = String(valor);
  return (
    <div className="rounded-forma-md bg-gray-50 px-2 py-2">
      <dt className="text-xs text-gray-500">{rotulo}</dt>
      <dd className="font-titulo text-xl font-bold text-gray-900">
        <NumeroRolante valor={rolar ? texto : texto.replace(/\d/g, "0")} />
      </dd>
    </div>
  );
}

function LinhaReserva({ reserva, onAbrir }: { reserva: ReservaPainel; onAbrir: () => void }) {
  const selo = seloReservaCliente(reserva);
  const { falta } = useReservaMutations();
  const toast = useToast();
  // 0043: a mesma regra do detalhe na Agenda — confirmada e começada (servidor ou relógio do aparelho); a api decide.
  const podeFalta = reserva.status === "confirmada" && comecouNoPainel(reserva);
  const gravando = falta.isPending && falta.variables?.reservaId === reserva.id;

  async function aoAlternarFalta() {
    const marcar = !reserva.falta;
    try {
      await falta.mutateAsync({ reservaId: reserva.id, falta: marcar });
      toast.sucesso(marcar ? "Falta registrada." : "Falta desfeita.");
    } catch (e) {
      toast.erro(mensagemErro(e));
    }
  }

  const primeiro = reserva.itens[0]!;
  const servicos = reserva.itens.map((i) => i.servico.nome).filter(Boolean).join(", ");
  const profissionais = [...new Set(reserva.itens.map((i) => i.profissional.nome).filter(Boolean))].join(", ");
  return (
    <li className="rounded-forma-md border border-gray-200/80 bg-white p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-gray-900">{rotuloDataHoraCliente(primeiro.inicio)}</p>
          <p className="truncate text-sm text-gray-700">{servicos || plural(reserva.itens.length, "serviço", "serviços")}</p>
          {profissionais && <p className="truncate text-xs text-gray-500">com {profissionais}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${COR_SELO[selo]}`}>{ROTULO_SELO[selo]}</span>
          <span className="text-xs tabular-nums text-gray-600">{moedaBRL(reserva.valorTotalCentavos)}</span>
          {/* 0044 (A4): a reserva teve desconto de promoção. `?? 0`: api anterior à 0044. */}
          {(reserva.descontoCentavos ?? 0) > 0 && <span className="text-xs text-green-700">com promoção</span>}
        </div>
      </div>
      <div className="mt-2 flex justify-end gap-2">
        {podeFalta && (
          <Button size="sm" variant="outline" onClick={() => void aoAlternarFalta()} disabled={gravando}>
            {reserva.falta ? "Desfazer falta" : "Marcar falta"}
          </Button>
        )}
        {/* 0047 (C1): o detalhe da reserva, com as ações da Agenda. */}
        <Button size="sm" variant="outline" onClick={onAbrir}>
          Abrir
        </Button>
      </div>
    </li>
  );
}
