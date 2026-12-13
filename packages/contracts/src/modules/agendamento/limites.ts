/**
 * Limites do serviço (0019 → 0021), num arquivo sem dependências do módulo (0025).
 *
 * Moram aqui, e não em `index.ts`, para que `tipos.ts` os use sem importar o `index.ts`: um ciclo
 * entre os dois, com `const` avaliada na carga, daria `ReferenceError`. O `index.ts` os reexporta
 * com os mesmos nomes.
 */

/**
 * Limites do módulo (0019 → 0021). Fonte única: a api valida por eles, e o painel mostra e valida
 * por eles.
 *
 * Todo inteiro de entrada tem teto porque a coluna é `Int` de 32 bits: acima de 2³¹ o Prisma
 * estourava como `500`, em vez de um `400` que explique. Os tetos fecham o estouro e o absurdo; não
 * modelam negócio.
 */
/** Intervalo depois do atendimento (0019): 24 h. Vale para a config E para o serviço. */
export const MAX_BUFFER_MIN = 1440;
/**
 * Duração de um serviço (0021). O piso existe porque a duração é o passo da grade de horários: com
 * 1 minuto, uma consulta pública devolvia dezenas de milhares de slots. O teto cabe numa faixa de
 * expediente (a maior possível, `00:00–23:59`, tem 1.439 minutos).
 */
export const MIN_DURACAO_MIN = 5;
export const MAX_DURACAO_MIN = 720; // 12 h
/** Valor de um serviço (0021): R$ 1.000.000,00. Cinco itens no carrinho ainda cabem no `Int`. */
export const MAX_VALOR_CENTAVOS = 100_000_000;
