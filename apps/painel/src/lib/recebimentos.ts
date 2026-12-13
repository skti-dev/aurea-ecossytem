import type {
  ContaRecebimentoPainel,
  EstadoContaRecebimento,
  OrigemContaRecebimento
} from "@aurea/contracts";

/**
 * O que a tela de Recebimentos mostra para cada estado (core/0020). Pura, com `.spec.ts` — é o
 * padrão de teste do painel (não há teste de página).
 *
 * Linguagem leiga de ponta a ponta: o lojista não precisa saber o que é "conta conectada",
 * "KYC" ou "capability". Precisa saber se já dá para receber e o que fazer se não der.
 */

export type AcaoRecebimento = "conectar" | "continuar" | "abrir_stripe" | "nenhuma";
export type TomRecebimento = "neutro" | "sucesso" | "aviso" | "erro";

export interface ApresentacaoConta {
  titulo: string;
  texto: string;
  tom: TomRecebimento;
  /** O que o botão principal faz. Sempre `nenhuma` para quem não é o dono. */
  acao: AcaoRecebimento;
  rotuloAcao: string | null;
  /** "Abrir meu Stripe" como link secundário. Só o dono tem login no Stripe da conta. */
  mostrarLinkStripe: boolean;
  /** Para admin/operador: quem pode resolver. `null` para o dono. */
  notaPapel: string | null;
  /** Avisos extras (prazo de pendência, repasses, Pix). Só para o dono. */
  avisos: string[];
  /**
   * core/0041: o botão secundário "Já tenho conta no Stripe" — só quando a api diz `podeVincular` (que já é falso para
   * quem não é dono). `null` = não mostra.
   */
  rotuloVincular: string | null;
  /**
   * core/0041 (E19): vincular agora ABANDONA uma conta que o Aurea começou a criar (ela fica parada no Stripe). A tela
   * pede confirmação antes.
   */
  confirmarTrocaAoVincular: boolean;
  /** core/0041: de onde veio a conta, em linguagem leiga. `null` sem conta. */
  rotuloOrigem: string | null;
}

interface Base {
  titulo: string;
  texto: string;
  tom: TomRecebimento;
  acao: AcaoRecebimento;
  rotuloAcao: string | null;
}

/**
 * ⚠️ `Record<EstadoContaRecebimento, …>` de propósito: um 8º estado no contrato NÃO compila até
 * alguém escrever o texto dele (a lição da `AssinaturaPage`, 0013).
 */
const BASE: Record<EstadoContaRecebimento, Base> = {
  nao_conectada: {
    titulo: "Conecte sua conta de recebimento",
    texto:
      "Para receber dos seus clientes pelo app, o dinheiro precisa de um lugar para cair. O cadastro é feito no Stripe, a empresa que processa os pagamentos, e leva alguns minutos.",
    tom: "neutro",
    acao: "conectar",
    rotuloAcao: "Conectar conta"
  },
  cadastro_pendente: {
    titulo: "Falta terminar o cadastro",
    texto:
      "Você começou o cadastro no Stripe, mas ele ainda não foi enviado. Continue de onde parou.",
    tom: "aviso",
    acao: "continuar",
    rotuloAcao: "Continuar cadastro"
  },
  em_analise: {
    titulo: "Cadastro em análise",
    texto:
      "O Stripe está conferindo os seus dados. Costuma levar poucos minutos, mas às vezes leva alguns dias. O resultado aparece aqui.",
    tom: "neutro",
    acao: "nenhuma",
    rotuloAcao: null
  },
  ativa: {
    titulo: "Conta pronta para receber",
    texto: "Tudo certo: sua conta está pronta para receber pagamentos online.",
    tom: "sucesso",
    acao: "nenhuma",
    rotuloAcao: null
  },
  com_pendencias: {
    titulo: "O Stripe precisa de mais informações",
    texto:
      "Enquanto isso, a conta não recebe pagamentos. Envie o que falta para liberar.",
    tom: "aviso",
    acao: "continuar",
    rotuloAcao: "Resolver pendências"
  },
  recusada: {
    titulo: "O Stripe não aprovou esta conta",
    texto:
      "Não há nada para preencher aqui. Para entender o motivo, fale com o suporte do Stripe pelo seu painel de lá.",
    tom: "erro",
    acao: "nenhuma",
    rotuloAcao: null
  },
  desconectada: {
    titulo: "Conta desconectada",
    texto:
      "Perdemos o acesso à sua conta no Stripe. Para voltar a receber pelo app, conecte uma conta de novo.",
    tom: "erro",
    acao: "conectar",
    rotuloAcao: "Conectar de novo"
  }
};

/** Data curta, no fuso de quem está olhando. */
export function dataCurta(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  });
}

/** "Atualizado em 25/09/2026 às 12:00" — ou `null` quando nunca houve leitura do Stripe. */
export function textoAtualizadoEm(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  const hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return `Atualizado em ${dataCurta(iso)} às ${hora}`;
}

/** O botão secundário do vínculo (core/0041). Um rótulo só, em toda situação. */
export const ROTULO_VINCULAR = "Já tenho conta no Stripe";

/** De onde veio a conta (core/0041), sem jargão. */
export function rotuloOrigem(origem: OrigemContaRecebimento | null): string | null {
  if (origem === "criada") return "Conta criada pelo Aurea no Stripe";
  if (origem === "vinculada") return "A conta que você já tinha no Stripe";
  return null;
}

export function apresentarConta(conta: ContaRecebimentoPainel, dono: boolean): ApresentacaoConta {
  const base = BASE[conta.estado];
  const detalhes = conta.detalhes;
  const vinculada = conta.origem === "vinculada" && conta.estado !== "desconectada";

  // Ativa COM pendência: ainda recebe, mas o Stripe pediu algo com prazo — há o que preencher.
  const pendenteNaAtiva = conta.estado === "ativa" && (detalhes?.pendenciasAbertas ?? 0) > 0;
  let acao: AcaoRecebimento = pendenteNaAtiva ? "continuar" : base.acao;
  let rotuloAcao = pendenteNaAtiva ? "Resolver pendências" : base.rotuloAcao;
  let texto = base.texto;

  /**
   * core/0041 (C14): a conta que o lojista JÁ TINHA não foi criada pelo Aurea, e o link de cadastro do Stripe não serve
   * para ela — o que falta se resolve no Stripe dele. A ação vira o link (E18), sem POST.
   */
  if (vinculada && acao === "continuar") {
    acao = "abrir_stripe";
    rotuloAcao = "Resolver no meu Stripe";
    texto = `${base.texto} Como esta é a conta que você já tinha, isso se resolve no seu painel do Stripe.`;
  }

  /**
   * core/0041 (E18): com o vínculo disponível, "Conectar conta" vira "Criar conta no Stripe", ao lado de "Já tenho conta
   * no Stripe". Sem ele (sem configuração, ou conta que já cobrou), os rótulos de antes.
   */
  if (conta.podeVincular && acao === "conectar") {
    rotuloAcao = "Criar conta no Stripe";
  }

  if (!dono) {
    return {
      titulo: base.titulo,
      texto,
      tom: base.tom,
      acao: "nenhuma",
      rotuloAcao: null,
      mostrarLinkStripe: false,
      notaPapel:
        base.acao === "nenhuma" && !pendenteNaAtiva
          ? null
          : "Só o responsável pela conta pode fazer isso. Peça a ele para abrir esta tela.",
      avisos: [],
      rotuloVincular: null,
      confirmarTrocaAoVincular: false,
      rotuloOrigem: rotuloOrigem(conta.origem)
    };
  }

  const avisos: string[] = [];
  if (pendenteNaAtiva) {
    avisos.push(
      detalhes?.prazoPendencias
        ? `O Stripe pediu mais informações até ${dataCurta(detalhes.prazoPendencias)}. Resolva antes disso para não parar de receber.`
        : "O Stripe pediu mais informações. Resolva logo para não parar de receber."
    );
  }
  if (conta.estado === "ativa" && detalhes && !detalhes.repassesHabilitados) {
    avisos.push(
      "Os repasses para a sua conta bancária estão pausados. Confira os dados bancários no seu Stripe."
    );
  }
  if (conta.estado === "ativa" && detalhes && !detalhes.pixAtivo) {
    avisos.push(
      "O Pix ainda não está ativo. Para aceitar Pix, ative no seu Stripe em Configurações › Formas de pagamento. Enquanto isso, só cartão."
    );
  }

  return {
    ...base,
    texto,
    acao,
    rotuloAcao,
    // A conta existe no Stripe e o dono tem login lá — menos quando não há conta ou ela se foi. Quando a ação JÁ é
    // abrir o Stripe, o link secundário sairia duplicado (E18).
    mostrarLinkStripe:
      acao !== "abrir_stripe" && conta.estado !== "nao_conectada" && conta.estado !== "desconectada",
    notaPapel: null,
    avisos,
    rotuloVincular: conta.podeVincular ? ROTULO_VINCULAR : null,
    confirmarTrocaAoVincular:
      conta.podeVincular && conta.origem === "criada" && conta.estado !== "desconectada",
    rotuloOrigem: rotuloOrigem(conta.origem)
  };
}

/**
 * O retorno do Stripe na página `/recebimentos/vinculo` (core/0041). Puro, com o alfabeto do contrato: qualquer coisa
 * fora dele é "inválido" (a página volta para Recebimentos em silêncio — F5 depois do sucesso cai aqui, E17).
 * `error_description` NUNCA é lida: é texto refletido da URL.
 */
export type RetornoVinculo =
  | { tipo: "confirmar"; code: string; state: string }
  | { tipo: "cancelado" }
  | { tipo: "erro" }
  | { tipo: "invalido" };

const TOKEN_URL = /^[A-Za-z0-9_-]{1,256}$/;

export function lerRetornoVinculo(params: URLSearchParams): RetornoVinculo {
  const erro = params.get("error");
  if (erro !== null) return erro === "access_denied" ? { tipo: "cancelado" } : { tipo: "erro" };
  const code = params.get("code");
  const state = params.get("state");
  if (code && state && TOKEN_URL.test(code) && TOKEN_URL.test(state) && state.length <= 128) {
    return { tipo: "confirmar", code, state };
  }
  return { tipo: "invalido" };
}

export const TEXTO_VINCULO_CANCELADO = "Você cancelou no Stripe. Nada foi alterado.";
export const TEXTO_VINCULO_ERRO = "O Stripe não completou a ligação da conta. Nada foi alterado. Tente de novo.";
export const TEXTO_VINCULO_OK = "Pronto: a sua conta do Stripe está ligada ao Aurea.";
export const TEXTO_CONFIRMAR_TROCA =
  "A conta que você começou a criar pelo Aurea fica parada no Stripe, e passamos a usar a que você já tem. Continuar?";

/**
 * Guarda de ENVIO ÚNICO do código (core/0041, C6) — em memória de MÓDULO, e não só num `useRef`: a árvore inteira
 * remonta na troca de sessão (`lib/sessao.ts`), e um ref nasceria vazio. É defesa em profundidade: quem garante o uso
 * único é o servidor (o `state` é consumido antes de falar com o Stripe). Trocar o mesmo código duas vezes revogaria a
 * conexão no Stripe.
 */
let codigosEnviados = new Set<string>();

/** `true` = este código pode ser enviado AGORA (e fica marcado). `false` = já foi. */
export function reservarEnvioDoCodigo(code: string): boolean {
  if (codigosEnviados.has(code)) return false;
  codigosEnviados.add(code);
  return true;
}

/** Só para os testes. */
export function _reiniciarParaTeste(): void {
  // Um `Set` novo, e não `.clear(` — o `sessao.gate.spec.ts` (G2) reserva o `.clear(` ao cache da sessão.
  codigosEnviados = new Set<string>();
}

export type RetornoCadastro = "retorno" | "expirado" | null;

/** Lê o `?cadastro=` da volta do Stripe. Qualquer outro valor é ignorado. */
export function lerRetornoCadastro(valor: string | null): RetornoCadastro {
  return valor === "retorno" || valor === "expirado" ? valor : null;
}

/**
 * Vale reconsultar o nosso banco depois da volta? Só em `em_analise`/`cadastro_pendente` — é
 * quando o webhook do Stripe costuma chegar segundos depois — e por no máximo 60 s.
 * (O Stripe em si não é consultado a cada 5 s: o cooldown do servidor segura.)
 */
export const INTERVALO_RETORNO_MS = 5000;
export const JANELA_RETORNO_MS = 60_000;

export function deveReconsultar(
  estado: EstadoContaRecebimento | undefined,
  desdeMs: number | null,
  agoraMs: number
): boolean {
  if (desdeMs === null || !estado) return false;
  if (estado !== "em_analise" && estado !== "cadastro_pendente") return false;
  return agoraMs - desdeMs < JANELA_RETORNO_MS;
}

/**
 * O texto do card "Pagamento online" em Configurações (core/0020; agendamento/0029). Acompanha o
 * estado da conta: a primeira versão dizia "conecte a conta" mesmo com a conta ativa, e o Augusto leu
 * (com razão) que algo estava errado. Com a 0029 a cobrança existe: sai o "em breve".
 */
export function textoCardPagamentoOnline(estado: EstadoContaRecebimento | undefined): string {
  switch (estado) {
    case "ativa":
      return "Sua conta de recebimento está pronta: você pode cobrar na hora do agendamento.";
    case "nao_conectada":
    case "desconectada":
    case undefined:
      return "Para cobrar na hora do agendamento, conecte a conta em que você vai receber.";
    default:
      return "Sua conta de recebimento ainda não está pronta para receber: veja o que falta.";
  }
}

/**
 * Aviso E4 da tela de Recebimentos (agendamento/0029, critério 5). CONDICIONAL de propósito: a tela
 * fica FORA do paywall e NÃO consulta a config do agendamento (um 402 dela mandaria o lojista para
 * `/assinatura`). Então ela não sabe o modo, e diz "se estiver ligado". Só quando a conta existiu e
 * não pode cobrar: sem conta nunca conectada, o pagamento online nem pôde ser ligado.
 */
export function avisoPagamentoOnlineSuspenso(conta: ContaRecebimentoPainel): string | null {
  if (conta.podeCobrar || conta.estado === "nao_conectada") return null;
  return "Enquanto a conta não puder receber, o pagamento online fica suspenso: se ele estiver ligado, seus clientes pagam no local até a conta voltar.";
}
