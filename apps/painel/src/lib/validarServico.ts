import {
  MAX_BUFFER_MIN,
  MAX_DURACAO_MIN,
  MAX_VALOR_CENTAVOS,
  MIN_DURACAO_MIN
} from "@aurea/contracts";

/** O que a tela de Serviços coleta (o valor em reais, como o lojista digita). */
export interface ValoresServico {
  valorReais: number;
  duracaoMin: number;
  /** `NaN`/ausente = campo vazio = usa o intervalo padrão do estabelecimento. */
  bufferMin?: number;
}

/** O teto do valor em reais, para o `max` do input e para a mensagem. */
export const MAX_VALOR_REAIS = MAX_VALOR_CENTAVOS / 100;

/**
 * Validação do serviço no cliente (0021). Devolve o texto leigo do PRIMEIRO problema, ou `null` se
 * está tudo certo. Mesmo molde do `erroDaConfig` (0019).
 *
 * O servidor é a barreira real (`ServicoInput` no `POST`/`PUT`), mas ele responde "Dados
 * inválidos." sem dizer o campo, então explicar é trabalho daqui. Os limites vêm do contrato: o
 * número que o lojista lê é o mesmo que a api aplica.
 *
 * ⚠️ No browser, os `min`/`max` nativos do valor e da duração barram antes (o form não tem
 * `noValidate`), e campo vazio nesses dois já é pego pelo `required` do react-hook-form. Esta
 * função é a segunda linha para eles, e a ÚNICA para o intervalo: ele fica dentro do `<details>`
 * fechado de "Opções avançadas", onde um `max` nativo inválido bloquearia o envio sem mensagem
 * visível.
 */
export function erroDoServico(v: ValoresServico): string | null {
  const valor = v.valorReais;
  if (!Number.isFinite(valor) || valor < 0 || valor > MAX_VALOR_REAIS) {
    return `O valor vai de R$ 0,00 a R$ ${MAX_VALOR_REAIS.toLocaleString("pt-BR")},00.`;
  }
  // Duas casas decimais. Não é `Number.isInteger(valor * 100)`: `0.29 * 100` dá `28.999…`.
  if (Math.abs(valor * 100 - Math.round(valor * 100)) > 1e-6) {
    return "O valor aceita no máximo duas casas decimais (os centavos).";
  }

  if (!dentro(v.duracaoMin, MIN_DURACAO_MIN, MAX_DURACAO_MIN)) {
    return `A duração vai de ${MIN_DURACAO_MIN} a ${MAX_DURACAO_MIN} minutos.`;
  }

  const intervalo = v.bufferMin;
  if (intervalo !== undefined && !Number.isNaN(intervalo) && !dentro(intervalo, 0, MAX_BUFFER_MIN)) {
    return `O intervalo depois do atendimento vai de 0 a ${MAX_BUFFER_MIN} minutos (em "Opções avançadas").`;
  }
  return null;
}

/** Inteiro em `[min, max]`. `NaN` (campo vazio) e decimal ficam de fora. */
function dentro(n: number, min: number, max: number): boolean {
  return Number.isInteger(n) && n >= min && n <= max;
}
