import { PromocaoInput, type PromocaoInputEntrada } from "@aurea/contracts";

/**
 * Validação da promoção no cliente (agendamento/0044): a MESMA regra do servidor (`PromocaoInput`), com o texto leigo
 * do primeiro problema, ou `null` se está tudo certo. O servidor responde só "Dados inválidos.", então explicar é
 * trabalho daqui.
 */
export function erroDaPromocao(input: PromocaoInputEntrada): string | null {
  const r = PromocaoInput.safeParse(input);
  if (r.success) return null;
  const issue = r.error.issues[0]!;
  const campo = issue.path[0];
  // Tipos errados (campo vazio, texto no lugar de número) viram a frase do campo, não o "Expected number".
  if (issue.code === "invalid_type" || issue.code === "invalid_union_discriminator") {
    switch (campo) {
      case "desconto":
        return "Informe o desconto.";
      case "dataInicio":
      case "dataFim":
        return "Informe as datas da promoção.";
      case "nome":
        return "Informe o nome.";
      default:
        return "Confira os campos da promoção.";
    }
  }
  if (campo === "desconto" && (issue.code === "too_small" || issue.code === "too_big" || issue.code === "custom")) {
    return issue.message;
  }
  if (campo === "faixa" && issue.code === "invalid_string") return "Informe os horários (HH:mm).";
  if ((campo === "dataInicio" || campo === "dataFim") && issue.message.startsWith("Data inválida")) {
    return "Informe as datas da promoção.";
  }
  return issue.message;
}
