import { DIAS_TRIAL, diasAte, type AssinaturaPainel } from "@aurea/contracts";

/** O que a faixa do topo do painel mostra, ou `null` para não mostrar nada. */
export interface Faixa {
  texto: string;
  /** `convite` (cor do estabelecimento) ou `alerta` (âmbar). */
  tom: "convite" | "alerta";
  /** Rótulo do link para `/assinatura`. */
  acao: "Ver planos" | "Ver detalhes" | "Resolver";
}

/** A partir de quantos dias de teste restantes a faixa convida a escolher o plano (core/0036, D2). */
export const CONVITE_A_PARTIR_DE_DIAS = DIAS_TRIAL / 2;

/**
 * A faixa de aviso do painel (0004, 0005, 0013; refeita na core/0036). Pura e com `agora` por parâmetro,
 * para o teste fixar o relógio.
 *
 * Aparece só quando o lojista tem algo a fazer — um aviso permanente vira paisagem. Ordem de precedência:
 *
 * 1. **Cobrança falhada** (`pagamentoPendente`, 0005) — alerta, inclusive com o prazo correndo junto (0013)
 *    e inclusive em teste (A8 da 0036): dinheiro vence convite.
 * 2. **Tolerância** (`em_graca`) — alerta com o prazo até `fimDoAcesso`.
 * 3. **Convite no teste** (`em_teste`, ≤ 7 dias de teste) — a core/0036. Conta até `trialEndsAt`, e não até
 *    `fimDoAcesso`: no teste, `fimDoAcesso` é o fim do teste MAIS a tolerância, e era por isso que o aviso
 *    antigo ("≤ 3 dias") nunca disparava dentro do teste — o lojista só via a faixa depois de o teste acabar.
 *
 * O convite diz que a cobrança só começa quando o teste acabar, e isso é verdade: assinar no teste leva o
 * `trial_end` até o fim dele (D1 da 0036; nas últimas 48 h, um pouco além).
 */
export function faixaDaAssinatura(
  assinatura: AssinaturaPainel | undefined,
  agora: Date = new Date()
): Faixa | null {
  if (!assinatura) {
    return null;
  }

  const diasDeAcesso = assinatura.fimDoAcesso ? diasAte(agora, new Date(assinatura.fimDoAcesso)) : null;
  const emGraca = assinatura.estado === "em_graca";

  /**
   * O prazo, quando há um correndo. `null` significa "sem prazo conhecido" e NÃO é zero — interpolá-lo
   * produziria "termina em null dias".
   */
  const textoPrazo =
    diasDeAcesso === null
      ? "Seu acesso ao agendamento online termina em alguns dias."
      : diasDeAcesso > 0
        ? `Seu acesso ao agendamento online termina em ${diasDeAcesso} dia${diasDeAcesso === 1 ? "" : "s"}.`
        : "Hoje é o último dia do seu acesso ao agendamento online.";

  if (assinatura.pagamentoPendente) {
    return {
      texto: emGraca
        ? `Não conseguimos fazer a cobrança no seu cartão. ${textoPrazo}`
        : "Não conseguimos fazer a cobrança no seu cartão.",
      tom: "alerta",
      acao: "Resolver"
    };
  }

  if (emGraca) {
    return { texto: textoPrazo, tom: "alerta", acao: "Ver detalhes" };
  }

  if (assinatura.estado === "em_teste" && assinatura.trialEndsAt) {
    const diasDeTeste = diasAte(agora, new Date(assinatura.trialEndsAt));
    if (diasDeTeste > CONVITE_A_PARTIR_DE_DIAS || diasDeTeste < 0) {
      return null;
    }
    // A4 da 0036: "não perder" e não "continuar no ar" — depois do teste ainda vêm os dias de tolerância.
    const texto =
      diasDeTeste === 0
        ? "Hoje é o último dia do seu teste. Escolha seu plano para não perder o agendamento online."
        : `Falta${diasDeTeste === 1 ? "" : "m"} ${diasDeTeste} dia${diasDeTeste === 1 ? "" : "s"} do seu teste. ` +
          "Você já pode escolher seu plano: a cobrança só começa quando o teste acabar.";
    return { texto, tom: "convite", acao: "Ver planos" };
  }

  return null;
}
