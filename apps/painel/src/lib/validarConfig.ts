import {
  MAX_ANTECEDENCIA_DIAS,
  MAX_ANTECEDENCIA_MIN_HORAS,
  MAX_BUFFER_MIN,
  MAX_LEMBRETES,
  MENSAGEM_ANTECEDENCIA_ENGOLIDA,
  antecedenciaDeixaJanela,
  type AgendamentoConfigInput
} from "@aurea/contracts";
import { codigoErro, mensagemErro } from "./erros";

/**
 * Validação da Configuração do agendamento no cliente (0014 → 0019). Devolve o texto leigo do
 * PRIMEIRO problema, ou `null` se está tudo certo.
 *
 * O servidor é a barreira real (`AgendamentoConfigInput` no `PUT`) — mas ele responde "Dados
 * inválidos." sem dizer o campo, então explicar é trabalho daqui. Os tetos vêm do contrato: o
 * número que o lojista lê é o mesmo que a api aplica.
 *
 * ⚠️ No browser, os `max` dos inputs barram antes (validação nativa, o form não tem `noValidate`).
 * Esta função é a segunda linha, e é a única que pega campo VAZIO: o `valueAsNumber` o entrega
 * como `NaN`, que escapa do `min`/`max` nativo e das regras do react-hook-form.
 */
export function erroDaConfig(v: AgendamentoConfigInput): string | null {
  // Lembretes (0014) — mesma ordem e mesmos textos de quando moravam no `onSubmit`.
  // `obterConfig` é cast (não parse zod): o campo pode chegar ausente → fallback `?? []`.
  const ls = v.lembretesMinutosAntes ?? [];
  if (ls.length > MAX_LEMBRETES) {
    return `No máximo ${MAX_LEMBRETES} lembretes.`;
  }
  if (ls.some((m) => !Number.isInteger(m) || m < 10 || m > 43200)) {
    return "Cada lembrete deve ter de 10 minutos a 720 horas.";
  }
  if (new Set(ls).size !== ls.length) {
    return "Há lembretes repetidos — use tempos diferentes.";
  }

  // Janela de agendamento (0019).
  if (!dentro(v.antecedenciaMinHoras, 0, MAX_ANTECEDENCIA_MIN_HORAS)) {
    return `A antecedência mínima vai de 0 a ${MAX_ANTECEDENCIA_MIN_HORAS} horas.`;
  }
  if (!dentro(v.antecedenciaMaxDias, 1, MAX_ANTECEDENCIA_DIAS)) {
    return `A antecedência máxima vai de 1 a ${MAX_ANTECEDENCIA_DIAS} dias.`;
  }
  if (!dentro(v.bufferPadraoMin, 0, MAX_BUFFER_MIN)) {
    return `O intervalo entre atendimentos vai de 0 a ${MAX_BUFFER_MIN} minutos.`;
  }
  // core/0042 (#80): a mínima que engole a máxima não deixa horário nenhum. Depois das faixas, com a regra e o texto do
  // contrato — o servidor recusa pelo mesmo `antecedenciaDeixaJanela`.
  if (!antecedenciaDeixaJanela(v.antecedenciaMinHoras, v.antecedenciaMaxDias)) {
    return MENSAGEM_ANTECEDENCIA_ENGOLIDA;
  }
  return null;
}

/** Inteiro em `[min, max]`. `NaN` (campo vazio) e decimal ficam de fora. */
function dentro(n: number, min: number, max: number): boolean {
  return Number.isInteger(n) && n >= min && n <= max;
}

/** Texto do fuso que o SERVIDOR não reconhece (0028, C8). */
export const MENSAGEM_FUSO_DESCONHECIDO =
  "Este fuso não é reconhecido. Escolha outra cidade com o mesmo horário.";

/**
 * Mensagem do erro ao salvar a Configuração (0028).
 *
 * O servidor responde "Dados inválidos." para toda recusa de schema, sem dizer o campo — e o único
 * caso que a validação do cliente não pega antes é o do fuso: a lista vem das zonas do NAVEGADOR, e
 * um navegador com base de fusos mais nova que a do servidor oferece uma zona que ele recusa. Esse
 * caso ganha texto próprio pela `issue` que aponta `timezone`; o resto segue a mensagem de sempre.
 */
export function mensagemErroConfig(e: unknown): string {
  const issues = (e as { response?: { data?: { issues?: { path?: unknown[] }[] } } })?.response?.data
    ?.issues;
  if (codigoErro(e) === "VALIDATION_ERROR" && issues?.some((i) => i.path?.[0] === "timezone")) {
    return MENSAGEM_FUSO_DESCONHECIDO;
  }
  return mensagemErro(e);
}
