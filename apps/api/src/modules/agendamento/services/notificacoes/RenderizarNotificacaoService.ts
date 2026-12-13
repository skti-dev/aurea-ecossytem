import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { DateTime } from "luxon";
import type { TipoEventoNotificacao } from "@aurea/contracts";
import { corTextoSobre, descreverServicoComEscolhas } from "@aurea/contracts";
import { env } from "../../../../env";
import { ObterConfigService } from "../config/ObterConfigService";
import { ObterPersonalizacaoService } from "../personalizacao/ObterPersonalizacaoService";
import { montarReservaPublica } from "../reservas/montarReservaPublica";
import type { ConteudoNotificacao } from "../../../../shared/infra/email/CanalNotificacao";
import { botaoComLinkHtml, corSegura, escapar, estiloDoBotao, faixaHtml, type EstiloBotao } from "./layoutEmail";
import type { SituacaoDoAtendimento } from "./descarteNoEnvio";
import { nomeParaRemetente } from "./textoComEndereco";

interface Entrada {
  tenantId: string;
  reservaId: string;
  tipo: TipoEventoNotificacao;
  /** 0030: só no tipo `reembolso` — a sessão devolvida. */
  sessaoId?: string;
}

/** Resultado da renderização: destino (e-mail do consumidor) + conteúdo pronto. */
export interface NotificacaoRenderizada {
  destino: string | null;
  conteudo: ConteudoNotificacao;
  /** 0038: status e instantes da reserva lida aqui — o worker decide se o e-mail ainda faz sentido. */
  atendimento: SituacaoDoAtendimento;
}

/**
 * 0038: a situação do atendimento a partir da reserva JÁ lida por `{ id, tenantId }`. Os itens vêm pela FK dessa
 * reserva (o `include`), então não há leitura nova nem outro tenant a filtrar (G1). Pura.
 */
export function situacaoDoAtendimento(reserva: {
  status: SituacaoDoAtendimento["status"];
  itens: { inicio: Date; fim: Date }[];
}): SituacaoDoAtendimento {
  let primeiroInicio: Date | null = null;
  let ultimoFim: Date | null = null;
  for (const item of reserva.itens) {
    if (!primeiroInicio || item.inicio < primeiroInicio) primeiroInicio = item.inicio;
    if (!ultimoFim || item.fim > ultimoFim) ultimoFim = item.fim;
  }
  return { status: reserva.status, primeiroInicio, ultimoFim };
}

/** Título humano por evento (PT-BR). */
const TITULO: Record<TipoEventoNotificacao, string> = {
  confirmacao: "Agendamento confirmado",
  lembrete: "Lembrete do seu agendamento",
  cancelamento: "Agendamento cancelado",
  reagendamento: "Agendamento remarcado",
  reembolso: "Pagamento devolvido"
};

/**
 * Abertura do corpo por evento (usa o nome do estabelecimento).
 *
 * ⚠️ SEM `default` no `switch`, de propósito (0032, rollback): se um job de aviso ao estabelecimento
 * (`aviso_*`) cair num processador anterior à 0032, isto devolve `undefined`, o `escapar` lança e o job falha
 * SEM enviar — em vez de mandar ao cliente um e-mail com título vazio.
 */
function abertura(tipo: TipoEventoNotificacao, estabelecimento: string): string {
  switch (tipo) {
    case "confirmacao":
      return `Seu agendamento em ${estabelecimento} está confirmado. Seguem os detalhes:`;
    case "lembrete":
      return `Passando para lembrar do seu agendamento em ${estabelecimento}:`;
    case "cancelamento":
      return `Seu agendamento em ${estabelecimento} foi cancelado. Detalhes:`;
    case "reagendamento":
      return `Seu agendamento em ${estabelecimento} foi remarcado. Novos horários:`;
    case "reembolso":
      return `Seu pagamento em ${estabelecimento} foi devolvido. Agendamento:`;
  }
}

/** "R$ 1.234,56" — aritmética inteira, sem `Intl` (o ICU varia entre ambientes, lição da 0028). */
export function reais(centavos: number): string {
  const inteiro = Math.floor(centavos / 100);
  const resto = String(centavos % 100).padStart(2, "0");
  const milhares = String(inteiro).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `R$ ${milhares},${resto}`;
}

/** Motivos em que a reserva nunca chegou a ser confirmada (E3 da 0029). */
const MOTIVOS_SEM_CONFIRMACAO = new Set([
  "horario_indisponivel",
  "valor_divergente",
  "sessao_encerrada",
  "estabelecimento_suspenso"
]);

/**
 * Os parágrafos do e-mail "pagamento devolvido" (0030, #136). Pura. NADA digitado pelo cliente entra aqui (0021):
 * só valores, o meio e textos fixos.
 */
export function paragrafosReembolso(d: {
  motivo: string | null;
  meio: "cartao" | "pix";
  devolvidoCentavos: number;
  totalCentavos: number;
}): string[] {
  const destino = d.meio === "pix" ? "para a conta de origem do Pix" : "no seu cartão";
  const linhas = [`Devolvemos ${reais(d.devolvidoCentavos)} ${destino}.`];
  if (d.motivo === "cancelada_pelo_cliente") {
    const retida = d.totalCentavos - d.devolvidoCentavos;
    linhas.push(
      retida > 0
        ? `Você cancelou dentro do prazo do estabelecimento: o valor do serviço volta, mas a taxa de pagamento online (${reais(retida)}) não é devolvida.`
        : "Você cancelou dentro do prazo do estabelecimento: o valor do serviço volta."
    );
  } else if (d.motivo === "cortesia") {
    // 0050 (AJ-5): a linha de cima já dá o valor; aqui só o contexto e o que ficou.
    const retida = d.totalCentavos - d.devolvidoCentavos;
    linhas.push("O estabelecimento fez esta devolução por cortesia.");
    if (retida > 0) linhas.push(`O restante (${reais(retida)}) não é devolvido.`);
  } else if (d.motivo === "cancelada_pelo_estabelecimento") {
    linhas.push("O estabelecimento cancelou o seu agendamento e devolveu o valor integral, com a taxa.");
  } else if (d.motivo && MOTIVOS_SEM_CONFIRMACAO.has(d.motivo)) {
    linhas.push("Não foi possível confirmar o seu horário, então o valor pago foi devolvido integralmente.");
  }
  linhas.push(
    d.meio === "pix"
      ? "O valor volta para a conta de onde o Pix saiu."
      : "No cartão, a devolução pode levar até 10 dias úteis para aparecer na fatura."
  );
  return linhas;
}

/**
 * Renderiza o conteúdo PT-BR de uma notificação (0006). ISOLAMENTO (invariante 1): TUDO é lido
 * com o `tenantId` do job — reserva (`findFirst { id, tenantId }`), estabelecimento (o próprio
 * tenant), fuso (config do tenant) e, desde a 0015, a personalização visual (a chave primária
 * de `PersonalizacaoAgendamento` É o `tenantId`, então a leitura não tem como cruzar tenant);
 * `montarReservaPublica` já é tenant-scoped e nunca expõe `tenantId`. Horários formatados no
 * fuso do tenant. Devolve `null` se a reserva sumiu.
 */
@injectable()
export class RenderizarNotificacaoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject(ObterPersonalizacaoService)
    private readonly obterPersonalizacao: ObterPersonalizacaoService
  ) {}

  async execute({ tenantId, reservaId, tipo, sessaoId }: Entrada): Promise<NotificacaoRenderizada | null> {
    // 0030 (#136): o destino e os valores saem do PAGAMENTO — o E3 nunca gravou os dados na reserva.
    let reembolso: { destino: string; paragrafos: string[] } | null = null;
    if (tipo === "reembolso") {
      reembolso = await this.dadosDoReembolso(tenantId, reservaId, sessaoId);
      if (!reembolso) return null;
    }

    const reserva = await this.prisma.reserva.findFirst({
      where: { id: reservaId, tenantId },
      include: { itens: true }
    });
    if (!reserva) return null;

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { nome: true, slug: true }
    });
    const estabelecimento = tenant?.nome ?? "seu estabelecimento";

    const tz = (await this.obterConfig.execute({ tenantId })).timezone;
    const publica = await montarReservaPublica(this.prisma, tenantId, tz, reserva, { pagamento: false });

    const linhasItens = publica.itens.map((it) => {
      const quando = DateTime.fromISO(it.inicio, { zone: tz })
        .setLocale("pt-BR")
        .toFormat("cccc, dd 'de' LLLL 'às' HH:mm");
      // 0025: "Pintar o cabelo (Cor: Loiro)" — nomes do lojista, que passaram pelo `nomeExibivel`
      // na escrita e de novo na leitura (`lerEscolhas`): sem quebra de linha no texto puro.
      const servico = descreverServicoComEscolhas(it.servico.nome, it.escolhas);
      return `• ${servico} com ${it.profissional.nome} — ${quando}`;
    });

    const link =
      tenant?.slug && reserva.token
        ? `${env.APP_AGENDAR_URL}/${tenant.slug}/reserva/${reserva.token}`
        : null;

    const assunto = `${TITULO[tipo]} — ${estabelecimento}`;
    // 0021 (#85): a saudação NÃO leva o nome do consumidor. Nome e e-mail de destino são escolhidos
    // pelo mesmo anônimo, no mesmo `POST`: "Clique em https://golpe.example" no nome virava um
    // phishing enviado com o nosso remetente para quem ele quisesse. Nada escrito pelo anônimo
    // entra no corpo do e-mail. O nome continua gravado e aparece no painel e no self-service.
    const saudacao = "Olá!";
    const rodapeLink =
      link && tipo !== "cancelamento" && tipo !== "reembolso"
        ? `\nPara ver, remarcar ou cancelar, acesse: ${link}`
        : "";

    const texto = [
      saudacao,
      "",
      ...(reembolso ? [...reembolso.paragrafos, ""] : []),
      abertura(tipo, estabelecimento),
      "",
      ...linhasItens,
      rodapeLink
    ]
      .filter((l) => l !== undefined)
      .join("\n");

    // Identidade visual (0015). Lido DEPOIS da guarda `!reserva`: job envenenado morre antes,
    // sem gastar consulta. `mapPersonalizacao` já devolve o PADRÃO quando o tenant nunca
    // personalizou, então `cor` nunca vem vazia.
    const { corPrimaria } = await this.obterPersonalizacao.execute({ tenantId });
    const cor = corSegura(corPrimaria);

    const html = renderizarHtml({
      estabelecimento,
      cor,
      corTexto: corTextoSobre(cor),
      botao: estiloDoBotao(cor),
      saudacao,
      paragrafos: reembolso?.paragrafos ?? [],
      abertura: abertura(tipo, estabelecimento),
      linhasItens: publica.itens.map((it) => ({
        servico: descreverServicoComEscolhas(it.servico.nome, it.escolhas),
        profissional: it.profissional.nome,
        quando: DateTime.fromISO(it.inicio, { zone: tz })
          .setLocale("pt-BR")
          .toFormat("cccc, dd 'de' LLLL 'às' HH:mm")
      })),
      link: tipo !== "cancelamento" && tipo !== "reembolso" ? link : null
    });

    return {
      destino: reembolso ? reembolso.destino : reserva.consumidorEmail,
      // core/0037 (D5, #24): "<estabelecimento> via Aurea" no "De:". O nome já está no assunto e no corpo; neutralizado
      // aqui (`nomeParaRemetente`), e sem nome que preste o remetente é o de sempre.
      conteudo: { assunto, texto, html, remetente: nomeParaRemetente(tenant?.nome) },
      atendimento: situacaoDoAtendimento(reserva)
    };
  }

  /**
   * Pagamento por `{ reservaId, tenantId }` e a sessão por `{ id, tenantId, pagamentoId, status: "reembolsada" }` —
   * a sessão fica amarrada ao pagamento daquela reserva (guard 5). Sessão ou pagamento ausente ⇒ `null` (descarta).
   */
  private async dadosDoReembolso(
    tenantId: string,
    reservaId: string,
    sessaoId: string | undefined
  ): Promise<{ destino: string; paragrafos: string[] } | null> {
    if (!sessaoId) return null;
    const pagamento = await this.prisma.pagamentoReserva.findFirst({
      where: { reservaId, tenantId },
      select: { id: true, consumidorEmail: true }
    });
    if (!pagamento) return null;
    const sessao = await this.prisma.sessaoPagamento.findFirst({
      where: { id: sessaoId, tenantId, pagamentoId: pagamento.id, status: "reembolsada" },
      select: { meio: true, totalCentavos: true, reembolsoValorCentavos: true, motivoReembolso: true }
    });
    if (!sessao) return null;
    return {
      destino: pagamento.consumidorEmail,
      paragrafos: paragrafosReembolso({
        motivo: sessao.motivoReembolso,
        meio: sessao.meio,
        devolvidoCentavos: sessao.reembolsoValorCentavos ?? sessao.totalCentavos,
        totalCentavos: sessao.totalCentavos
      })
    };
  }
}

/** HTML simples (sem libs) — inline styles para sobreviver aos clientes de e-mail. */
function renderizarHtml(dados: {
  estabelecimento: string;
  /** Cor da faixa de identidade (a do lojista, validada). */
  cor: string;
  corTexto: string;
  /** Cores do botão (0031) — podem divergir das da faixa. */
  botao: EstiloBotao;
  saudacao: string;
  /** 0030: parágrafos antes da abertura (o e-mail de devolução). */
  paragrafos?: string[];
  abertura: string;
  linhasItens: { servico: string; profissional: string; quando: string }[];
  link: string | null;
}): string {
  const itens = dados.linhasItens
    .map(
      (it) =>
        `<li style="margin:6px 0"><strong>${escapar(it.servico)}</strong> com ${escapar(
          it.profissional
        )}<br/><span style="color:#555">${escapar(it.quando)}</span></li>`
    )
    .join("");
  // 0031: botão + link em texto (`layoutEmail.ts`).
  const botao = dados.link ? botaoComLinkHtml(dados.link, dados.botao, "Ver, remarcar ou cancelar") : "";

  // Faixa de identidade (0015) — espaço reservado do logo (`layoutEmail.ts`).
  const faixa = faixaHtml(dados.estabelecimento, dados.cor, dados.corTexto);

  return [
    faixa,
    `<div style="font-family:system-ui,Arial,sans-serif;font-size:15px;color:#111;max-width:520px;padding-top:16px">`,
    `<p>${escapar(dados.saudacao)}</p>`,
    ...(dados.paragrafos ?? []).map((p) => `<p>${escapar(p)}</p>`),
    `<p>${escapar(dados.abertura)}</p>`,
    `<ul style="list-style:none;padding:0">${itens}</ul>`,
    botao,
    `</div>`
  ].join("");
}
