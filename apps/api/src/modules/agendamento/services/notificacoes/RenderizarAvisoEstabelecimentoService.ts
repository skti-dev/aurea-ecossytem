import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { DateTime } from "luxon";
import {
  corTextoSobre,
  descreverServicoComEscolhas,
  limparTextoExibivel,
  type TipoAvisoEstabelecimento
} from "@aurea/contracts";
import { env } from "../../../../env";
import type { ConteudoNotificacao } from "../../../../shared/infra/email/CanalNotificacao";
import { ObterConfigService } from "../config/ObterConfigService";
import { ObterPersonalizacaoService } from "../personalizacao/ObterPersonalizacaoService";
import { CONTESTACAO_BLOQUEIA_PARCIAL } from "../pagamentos/EscritorPagamentoReserva";
import { montarReservaPublica } from "../reservas/montarReservaPublica";
import { botaoComLinkHtml, corSegura, escapar, estiloDoBotao, faixaHtml } from "./layoutEmail";
import { reais } from "./RenderizarNotificacaoService";
import { pareceEndereco } from "./textoComEndereco";

interface Entrada {
  tenantId: string;
  reservaId: string;
  tipo: TipoAvisoEstabelecimento;
}

/** Aviso pronto: destino (e-mail do dono; `null` = tenant sem dono) + conteúdo. */
export interface AvisoRenderizado {
  destino: string | null;
  conteudo: ConteudoNotificacao;
}

/**
 * Desfecho do render: o aviso, ou o motivo de não haver o que enviar.
 * - `"desligado"` — o interruptor do tenant está desligado AGORA (D5);
 * - `"reserva_cancelada"` — o aviso de NOVA reserva chegou e ela já não está confirmada (D6);
 * - `null` — a reserva sumiu (ou é de outro tenant).
 */
export type ResultadoRenderAviso = AvisoRenderizado | "desligado" | "reserva_cancelada" | null;

/** Texto que substitui um nome com cara de endereço (D12). */
export const NOME_COM_ENDERECO = "(o nome informado contém um endereço — veja na agenda)";

// `pareceEndereco` mora em `textoComEndereco.ts` desde a core/0037 (o remetente do e-mail ao consumidor também o usa, e
// importá-lo daqui criaria um ciclo com o `RenderizarNotificacaoService`). Reexportado: o nome público não mudou.
export { pareceEndereco };

/**
 * O bloco "Cliente" do aviso (D12): o MÍNIMO digitado pelo cliente, neutralizado. Pura.
 * - nome: invisíveis/bidi/quebras removidos (linhas anteriores à 0020); com cara de endereço ⇒ texto fixo;
 * - telefone: o E.164 gravado (já estrito), como texto;
 * - o e-mail do cliente NÃO entra (é o campo mais útil para phishing; o telefone já é contato; está na agenda).
 */
export function blocoCliente(d: { nome: string | null; telefone: string | null }): {
  nome: string;
  telefone: string;
} {
  const nome = d.nome ? limparTextoExibivel(d.nome) : "";
  const telefone = d.telefone ? limparTextoExibivel(d.telefone) : "";
  return {
    nome: !nome ? "não informado" : pareceEndereco(nome) ? NOME_COM_ENDERECO : nome,
    telefone: telefone || "não informado"
  };
}

/** O que o parágrafo de pagamento precisa saber da sessão paga (D10). */
export interface SessaoParaAviso {
  status: string;
  totalCentavos: number;
  motivoReembolso: string | null;
  reembolsoValorCentavos: number | null;
}

/**
 * O parágrafo de pagamento do aviso de cancelamento pelo cliente (D10). Pura. Fala do que foi PEDIDO — o
 * reembolso é do job da 0029. `null` = sem parágrafo (sem pagamento online, no local, já devolvido pelo lojista).
 */
export function paragrafoPagamentoAviso(
  sessao: SessaoParaAviso | null,
  contestado: boolean
): string | null {
  if (!sessao) return null;
  const pagou = `O cliente pagou ${reais(sessao.totalCentavos)} online.`;
  if (sessao.motivoReembolso === "cancelada_pelo_cliente" && sessao.reembolsoValorCentavos !== null) {
    const devolvido = sessao.reembolsoValorCentavos;
    const retida = sessao.totalCentavos - devolvido;
    const taxa = retida > 0 ? ` A taxa de pagamento online (${reais(retida)}) não é devolvida.` : "";
    return `${pagou} Cancelou dentro do prazo de devolução: ${reais(devolvido)} voltam para ele.${taxa}`;
  }
  if (sessao.status !== "paga") return null;
  return contestado
    ? `${pagou} Há uma contestação neste pagamento, então nada foi devolvido pelo agendamento.`
    : `${pagou} Cancelou fora do prazo de devolução: nada foi devolvido.`;
}

/** "sex., 10/07 às 15:00" no fuso do estabelecimento. */
function quandoCurto(inicioISO: string, tz: string): string {
  return DateTime.fromISO(inicioISO, { zone: tz }).setLocale("pt-BR").toFormat("ccc, dd/LL 'às' HH:mm");
}

/** "sexta-feira, 10 de julho às 15:00" — o mesmo formato do e-mail do cliente. */
function quandoLongo(inicioISO: string, tz: string): string {
  return DateTime.fromISO(inicioISO, { zone: tz })
    .setLocale("pt-BR")
    .toFormat("cccc, dd 'de' LLLL 'às' HH:mm");
}

const RODAPE = "Você recebe este aviso porque ele está ligado nas Configurações do agendamento.";

/**
 * Renderiza os avisos por e-mail ao DONO do estabelecimento (agendamento/0032, #151/#152).
 *
 * Separado do `RenderizarNotificacaoService` porque a regra sobre dado digitado é a OPOSTA: o e-mail ao cliente
 * não leva nada do anônimo (0021, #85 — ele escolhe o destino); o aviso ao dono leva o mínimo, neutralizado (D12
 * — o destino é fixo). O layout (faixa, botão, escape) é o mesmo, de `layoutEmail.ts`.
 *
 * ISOLAMENTO (invariante 1): tudo pelo `tenantId` do job — config e personalização (PK = `tenantId`), reserva
 * `{ id, tenantId }`, dono `{ tenantId, role: "owner" }`, pagamento `{ reservaId, tenantId }`, sessão
 * `{ id, tenantId }`, contestação com `tenantId`. O destino nunca vem do job nem da reserva.
 */
@injectable()
export class RenderizarAvisoEstabelecimentoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject(ObterPersonalizacaoService)
    private readonly obterPersonalizacao: ObterPersonalizacaoService
  ) {}

  async execute({ tenantId, reservaId, tipo }: Entrada): Promise<ResultadoRenderAviso> {
    // 1) Interruptor, relido agora (D5) — antes de qualquer outra leitura.
    const config = await this.obterConfig.execute({ tenantId });
    const ligado = tipo === "aviso_nova_reserva" ? config.avisoNovaReserva : config.avisoCancelamentoCliente;
    if (ligado === false) return "desligado";

    // 2) Reserva do tenant; a nova reserva que já foi cancelada não é anunciada (D6).
    const reserva = await this.prisma.reserva.findFirst({
      where: { id: reservaId, tenantId },
      include: { itens: true }
    });
    if (!reserva) return null;
    if (tipo === "aviso_nova_reserva" && reserva.status !== "confirmada") return "reserva_cancelada";

    // 3) Destino: o dono MAIS ANTIGO do tenant (D2). `tenantId` obrigatório — sem ele, o primeiro owner da
    //    plataforma inteira (o achado A1 do `DetalharTenantService`).
    const dono = await this.prisma.user.findFirst({
      where: { tenantId, role: "owner" },
      orderBy: { createdAt: "asc" },
      select: { email: true }
    });

    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { nome: true } });
    const estabelecimento = tenant?.nome ?? "seu estabelecimento";
    const tz = config.timezone;
    const publica = await montarReservaPublica(this.prisma, tenantId, tz, reserva, { pagamento: false });

    // Itens: nomes do lojista; escolhas sem a observação (0025 — texto do anônimo; guard S3).
    const itens = publica.itens.map((it) => ({
      servico: descreverServicoComEscolhas(it.servico.nome, it.escolhas),
      profissional: it.profissional.nome,
      quando: quandoLongo(it.inicio, tz)
    }));
    const primeiro = publica.itens[0]!.inicio;
    const dia = DateTime.fromISO(primeiro, { zone: tz }).toISODate();
    const cliente = blocoCliente({ nome: reserva.consumidorNome, telefone: reserva.consumidorTelefone });
    const pagamento = tipo === "aviso_cancelamento_cliente" ? await this.paragrafoPagamento(tenantId, reservaId) : null;

    const nova = tipo === "aviso_nova_reserva";
    const agenda = `${env.APP_PAINEL_URL}/agendamento/agenda?dia=${dia}`;
    // D11: só a nova reserva abre o detalhe — a Agenda lista só confirmadas.
    const link = nova ? `${agenda}&reserva=${reservaId}` : agenda;
    const rotuloBotao = nova ? "Ver no painel" : "Ver a agenda do dia";
    const linkConfig = `${env.APP_PAINEL_URL}/agendamento/config`;

    // Assunto: nada do cliente (D12).
    const assunto = `${nova ? "Nova reserva" : "Reserva cancelada pelo cliente"} — ${quandoCurto(primeiro, tz)} — ${estabelecimento}`;
    const abertura = nova
      ? "Você recebeu uma nova reserva:"
      : "Um cliente cancelou a reserva abaixo. O horário já está livre na agenda.";

    const texto = [
      "Olá!",
      "",
      abertura,
      "",
      ...itens.map((it) => `• ${it.servico} com ${it.profissional} — ${it.quando}`),
      "",
      "Cliente",
      `Nome informado pelo cliente: ${cliente.nome}`,
      `Telefone: ${cliente.telefone}`,
      ...(pagamento ? ["", pagamento] : []),
      "",
      `${rotuloBotao}: ${link}`,
      "",
      `${RODAPE} Para mudar: ${linkConfig}`
    ].join("\n");

    const { corPrimaria } = await this.obterPersonalizacao.execute({ tenantId });
    const cor = corSegura(corPrimaria);
    const html = [
      faixaHtml(estabelecimento, cor, corTextoSobre(cor)),
      `<div style="font-family:system-ui,Arial,sans-serif;font-size:15px;color:#111;max-width:520px;padding-top:16px">`,
      `<p>Olá!</p>`,
      `<p>${escapar(abertura)}</p>`,
      `<ul style="list-style:none;padding:0">${itens
        .map(
          (it) =>
            `<li style="margin:6px 0"><strong>${escapar(it.servico)}</strong> com ${escapar(
              it.profissional
            )}<br/><span style="color:#555">${escapar(it.quando)}</span></li>`
        )
        .join("")}</ul>`,
      `<p style="margin:16px 0 4px"><strong>Cliente</strong></p>`,
      `<p style="margin:0">Nome informado pelo cliente: ${escapar(cliente.nome)}<br/>Telefone: ${escapar(
        cliente.telefone
      )}</p>`,
      ...(pagamento ? [`<p>${escapar(pagamento)}</p>`] : []),
      botaoComLinkHtml(link, estiloDoBotao(cor), rotuloBotao),
      `<p style="margin:0;font-size:13px;color:#777">${escapar(RODAPE)} <a href="${escapar(
        linkConfig
      )}" style="color:#777">Mudar nas Configurações</a>.</p>`,
      `</div>`
    ].join("");

    return { destino: dono?.email ?? null, conteudo: { assunto, texto, html } };
  }

  /**
   * O e-mail de PAUSA (D6): sai uma vez por janela quando o teto do tenant estoura. Conteúdo fixo — só nome, cor e
   * fuso do PRÓPRIO tenant, nada de cliente. `null` = tenant sem dono.
   */
  async pausa(tenantId: string, ate: Date): Promise<AvisoRenderizado | null> {
    const dono = await this.prisma.user.findFirst({
      where: { tenantId, role: "owner" },
      orderBy: { createdAt: "asc" },
      select: { email: true }
    });
    if (!dono) return null;
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { nome: true } });
    const estabelecimento = tenant?.nome ?? "seu estabelecimento";
    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    const hora = DateTime.fromJSDate(ate, { zone: tz }).toFormat("HH:mm");
    const agenda = `${env.APP_PAINEL_URL}/agendamento/agenda`;
    const corpo = [
      `Os avisos por e-mail de novas reservas e cancelamentos foram pausados até cerca de ${hora} por excesso de movimento na última hora (pode ser um volume anormal).`,
      "Suas reservas continuam chegando normalmente — confira a agenda."
    ];
    const { corPrimaria } = await this.obterPersonalizacao.execute({ tenantId });
    const cor = corSegura(corPrimaria);
    const html = [
      faixaHtml(estabelecimento, cor, corTextoSobre(cor)),
      `<div style="font-family:system-ui,Arial,sans-serif;font-size:15px;color:#111;max-width:520px;padding-top:16px">`,
      `<p>Olá!</p>`,
      ...corpo.map((p) => `<p>${escapar(p)}</p>`),
      botaoComLinkHtml(agenda, estiloDoBotao(cor), "Ver a agenda"),
      `</div>`
    ].join("");
    return {
      destino: dono.email,
      conteudo: {
        assunto: `Avisos por e-mail pausados — ${estabelecimento}`,
        texto: ["Olá!", "", ...corpo, "", `Ver a agenda: ${agenda}`].join("\n"),
        html
      }
    };
  }

  /** Pagamento e sessão paga da reserva, por `tenantId` (D10); contestação só importa com a sessão `paga`. */
  private async paragrafoPagamento(tenantId: string, reservaId: string): Promise<string | null> {
    const pagamento = await this.prisma.pagamentoReserva.findFirst({
      where: { reservaId, tenantId },
      select: { sessaoPagaId: true }
    });
    if (!pagamento?.sessaoPagaId) return null;
    const sessao = await this.prisma.sessaoPagamento.findFirst({
      where: { id: pagamento.sessaoPagaId, tenantId },
      select: { id: true, status: true, totalCentavos: true, motivoReembolso: true, reembolsoValorCentavos: true }
    });
    if (!sessao) return null;
    const contestado =
      sessao.status === "paga" &&
      (await this.prisma.contestacaoPagamento.count({
        where: { tenantId, sessaoId: sessao.id, situacao: { in: [...CONTESTACAO_BLOQUEIA_PARCIAL] } }
      })) > 0;
    return paragrafoPagamentoAviso(sessao, contestado);
  }
}
