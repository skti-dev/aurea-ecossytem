import Stripe from "stripe";
import { env } from "../../../env";
import { chaveDeProducao, urlPublicaHttps } from "./ambiente";
import { AppError } from "../../errors/AppError";

/**
 * Cliente do Stripe (0005) — cobrança da assinatura do lojista.
 *
 * FAIL-CLOSED, no mesmo padrão do R2 (`R2StorageProvider`): as env são opcionais, a API sobe
 * normalmente sem elas e só a cobrança recusa, com erro claro. Derrubar o arranque inteiro
 * porque o gateway não está configurado tornaria impossível rodar a api em qualquer ambiente
 * que não venda nada — dev, teste, CI.
 */

/**
 * Versão da API do Stripe, PINADA de propósito.
 *
 * Sem o pino, o cliente usa a versão default da conta — que o Stripe pode avançar sozinho. O
 * formato dos objetos mudaria sem nenhum commit nosso: um deploy feito por terceiro, invisível
 * no histórico. Subir de versão passa a ser uma mudança de código, revisável, com o CHANGELOG
 * do SDK do lado.
 */
export const VERSAO_API_STRIPE = "2026-07-29.dahlia" satisfies Stripe.LatestApiVersion;

let clienteMemo: Stripe | null = null;

/**
 * Cliente pronto para uso. Preguiçoso e memoizado — a instância reusa o pool de conexões.
 *
 * Lança 503 se a chave não estiver configurada. É erro de configuração, não do lojista, e o
 * painel traduz para linguagem leiga.
 */
export function obterStripe(): Stripe {
  if (!env.STRIPE_SECRET_KEY) {
    throw new AppError(
      "A cobrança online não está disponível no momento.",
      503,
      "COBRANCA_INDISPONIVEL"
    );
  }

  clienteMemo ??= new Stripe(env.STRIPE_SECRET_KEY, { apiVersion: VERSAO_API_STRIPE });
  return clienteMemo;
}

/** A cobrança está configurada? Usado para decidir sem provocar o 503. */
export function cobrancaConfigurada(): boolean {
  return Boolean(env.STRIPE_SECRET_KEY);
}

/**
 * O VÍNCULO por OAuth (core/0041) está configurado? Chave + `client_id` e, com chave de PRODUÇÃO, o painel num endereço
 * `https` público (o Stripe exige HTTPS no redirect de produção, e um retorno para localhost seria um beco sem saída).
 * Sem isso o botão não aparece e as rotas respondem 503 — o caminho de criar conta (0020) não depende disto.
 */
export function vinculoConfigurado(): boolean {
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_CONNECT_CLIENT_ID) return false;
  return !chaveDeProducao(env.STRIPE_SECRET_KEY) || urlPublicaHttps(env.APP_PAINEL_URL);
}

/** Aviso de boot (ou `null`): `client_id` presente, mas a URL do painel não serve de retorno em produção. */
export function avisoVinculoRecebimento(): string | null {
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_CONNECT_CLIENT_ID || vinculoConfigurado()) return null;
  return [
    "⚠️  [recebimentos] STRIPE_CONNECT_CLIENT_ID configurado com chave de PRODUÇÃO e APP_PAINEL_URL sem https público",
    `   (${env.APP_PAINEL_URL}). O vínculo de conta Stripe existente fica DESLIGADO até a env apontar para o painel.`
  ].join("\n");
}

/**
 * Fim do período pago de uma assinatura do Stripe.
 *
 * ⚠️ NÃO existe `subscription.current_period_end` nesta versão da API (`2026-07-29.dahlia`):
 * o campo vive em CADA ITEM (`items.data[].current_period_end`). Ler do lugar errado devolve
 * `undefined` em silêncio — e como `fimDoPeriodo` é o teto do acesso pago E a âncora da
 * carve-out, o resultado seria um teto que nunca fecha e uma carve-out que nunca liga, sem
 * nenhum erro aparecer. Daí esta função existir em vez de um acesso direto espalhado.
 *
 * Assinatura com vários itens (não é o nosso caso hoje): vale o MAIOR — o acesso acaba quando
 * o último item acaba.
 */
export function fimDoPeriodoDe(assinatura: Stripe.Subscription): Date | null {
  const fins = assinatura.items.data
    .map((item) => item.current_period_end)
    .filter((s): s is number => typeof s === "number");

  // Assinatura com vários itens: vale o MAIOR — o acesso acaba quando o último item acaba.
  const fimDosItens = fins.length > 0 ? Math.max(...fins) : null;

  /**
   * Cancelamento agendado ANTES do fim do período (dá para pedir uma data no meio). Aí o
   * acesso acaba na data do cancelamento, não no fim do ciclo pago — e como este campo é ao
   * mesmo tempo o teto do acesso (ajuste A1) e a âncora da carve-out, apontar para a data
   * mais longe daria acesso a mais e ligaria a carve-out no dia errado.
   */
  const cancelaEm = typeof assinatura.cancel_at === "number" ? assinatura.cancel_at : null;

  const candidatos = [fimDosItens, cancelaEm].filter((s): s is number => s !== null);
  if (candidatos.length === 0) {
    return null;
  }
  return new Date(Math.min(...candidatos) * 1000);
}

/**
 * O lojista já pediu para cancelar e está só terminando o período pago?
 *
 * ⚠️ NÃO basta ler `cancel_at_period_end` nesta versão da API (`2026-07-29.dahlia`). Cancelar
 * pelo Customer Portal grava a DATA em `cancel_at` e deixa `cancel_at_period_end` em `false` —
 * confirmado contra a conta de teste:
 *
 *     status: "active", cancel_at_period_end: false, cancel_at: 1789745537,
 *     canceled_at: 1787067208, cancellation_details.reason: "cancellation_requested"
 *
 * É a mesma armadilha de `fimDoPeriodoDe`: o campo óbvio existe, responde `false` sem erro
 * nenhum, e o resultado é o painel jurando "funcionando normalmente" para quem acabou de
 * cancelar. Daí os dois lados serem lidos aqui, num lugar só.
 */
export function cancelamentoAgendadoDe(assinatura: Stripe.Subscription): boolean {
  return assinatura.cancel_at_period_end || typeof assinatura.cancel_at === "number";
}

/**
 * Status do Stripe em que uma assinatura ainda está VIVA (ou a caminho de estar).
 *
 * Mora aqui desde a 0013 — era `const` privada de `CriarCheckoutSessionService`. Não é
 * arrumação: a lista passou a ter **dois** consumidores com pesos diferentes, e o dia em que
 * alguém acrescentasse um status a uma cópia e não à outra seria o dia em que o checkout e a
 * ressincronização discordariam sobre o que é "estar assinado".
 */
export const STATUS_VIVOS = ["active", "trialing", "past_due", "incomplete"];

/**
 * Qual assinatura do customer corresponde à nossa linha de `(tenant, módulo)`?
 *
 * Só é chamada quando NÃO temos o `stripeSubscriptionId` — ou seja, exatamente quando o
 * webhook que o teria gravado se perdeu. É a situação em que menos se sabe, e por isso as
 * regras abaixo erram para **não escrever** em vez de para adivinhar.
 *
 * ⚠️ `incomplete` é descartado apesar de estar em `STATUS_VIVOS`. Os dois usos divergem aqui de
 * propósito: para o CHECKOUT, um `incomplete` recente é motivo de barrar (pode virar cobrança
 * duplicada); para a RESSINCRONIZAÇÃO, ele não é nada — `STATUS_STRIPE.incomplete` traduz para
 * `null`, "nunca houve acesso por esta via". Um lojista com uma `active` e um checkout
 * abandonado há dez minutos tem a abandonada como a mais recente: escolhê-la gravaria o `sub_…`
 * fantasma na linha, e daí em diante o caminho rápido (`retrieve`) seguiria a assinatura errada
 * **para sempre**, produzindo o corte que esta feature existe para evitar.
 *
 * ⚠️ `canceled`/`unpaid` são descartados porque a única coisa que se procura aqui é uma
 * assinatura VIVA que o webhook perdeu. E o custo de escolher uma morta não é só "dado velho":
 * `fimDoPeriodo` é a **âncora da carve-out**, então gravar o de uma assinatura encerrada
 * reabre ou fecha as rotas ANÔNIMAS de self-service — um `GET` do painel mexendo no que o
 * consumidor-final vê. Assinatura morta chega pelo webhook, que sabe a ordem dos fatos.
 *
 * ⚠️ Sem `metadata.moduleKey`, só se houver candidata ÚNICA. Assinaturas criadas fora do nosso
 * checkout (dashboard, migração, anteriores à 0005) não têm metadata; com dois módulos no mesmo
 * customer, aceitar a sem-metadata casaria a linha de um módulo com a assinatura de outro — e o
 * pagamento de um liberaria o outro. É o mesmo princípio de `resolverAlvo`: **recusar, nunca
 * corrigir**.
 */
export function escolherAssinatura(
  lista: Stripe.Subscription[],
  moduleKey: string
): Stripe.Subscription | null {
  const vivas = lista.filter(
    (a) => !["incomplete", "incomplete_expired", "canceled", "unpaid"].includes(a.status)
  );

  const doModulo = vivas.filter((a) => a.metadata?.moduleKey === moduleKey);
  const semModulo = vivas.filter((a) => !a.metadata?.moduleKey);

  let candidatas: Stripe.Subscription[];
  if (doModulo.length > 0) {
    candidatas = doModulo;
  } else if (semModulo.length === 1) {
    candidatas = semModulo;
  } else {
    // Ou não há candidata, ou há mais de uma sem como distinguir. Nos dois casos: não escreve.
    return null;
  }

  const peso = (a: Stripe.Subscription) =>
    a.status === "active" || a.status === "trialing" ? 2 : 1;

  return (
    [...candidatas].sort((a, b) => peso(b) - peso(a) || b.created - a.created)[0] ?? null
  );
}

/**
 * O carimbo de ordem a usar quando a verdade vem de uma LEITURA, não de um evento (0013).
 *
 * `foraDeOrdem` compara contra `event.created`: **relógio do Stripe, em segundos**. Uma
 * ressincronização não tem evento, e as três formas óbvias de inventar um carimbo estão todas
 * erradas:
 *
 * 1. **`new Date()` com milissegundos** anula a tolerância de empate que a 0005 defendeu por
 *    escrito — todo evento nascido no mesmo segundo do carimbo passa a ser descartado;
 * 2. **o nosso relógio**, mesmo truncado, é um relógio diferente do que gerou os `created`. Com
 *    o servidor dois minutos adiantado, dois minutos de eventos legítimos morrem em silêncio;
 * 3. **o instante da RESPOSTA** ignora que o estado lido é o do servidor quando ele montou a
 *    resposta, não quando ela chegou. Um cancelamento feito no portal durante a viagem nasceria
 *    com `created` anterior ao carimbo e seria descartado — e a reentrega bate na mesma guarda,
 *    então o cancelamento se perde para sempre.
 *
 * Daí o header `date` da própria resposta: é a base de tempo do Stripe (mata 2), é o instante
 * em que ele montou o corpo (mata 3) e é truncado a segundos (mata 1). O fallback é o instante
 * do ENVIO, nunca o da chegada — `T_envio ≤ T_servidor`, então ele erra para um carimbo menor,
 * e carimbo menor no máximo reaplica algo já refletido, o que é inofensivo.
 */
export function carimboDaResposta(
  resposta: { lastResponse?: { headers?: Record<string, string> } },
  enviadoEmMs: number
): number {
  const header = resposta.lastResponse?.headers?.date;
  const doStripe = header ? Date.parse(header) : NaN;
  return Math.floor((Number.isNaN(doStripe) ? enviadoEmMs : doStripe) / 1000);
}

/** Id do customer, venha ele expandido ou como string no evento. */
export function idDoCustomer(
  customer: string | Stripe.Customer | Stripe.DeletedCustomer | null
): string | null {
  if (!customer) {
    return null;
  }
  return typeof customer === "string" ? customer : customer.id;
}

/**
 * Id do Price da assinatura — a chave para descobrir QUAL PLANO o lojista está pagando.
 *
 * O evento do Stripe nunca diz "premium"; diz `price_…`. Quem traduz é o `PlanoCatalog`
 * (`PlanosService.planoDoPreco`). Esta função só extrai o identificador, e existe pelo mesmo
 * motivo de `fimDoPeriodoDe`: o caminho até ele passa pelos ITENS da assinatura, e um acesso
 * direto espalhado pelo código erraria em silêncio.
 *
 * Assinatura com vários itens (não é o nosso caso): vale o primeiro, porque o plano é o item
 * principal e não vendemos add-ons.
 */
export function precoDaAssinatura(assinatura: Stripe.Subscription): string | null {
  const item = assinatura.items.data[0];
  if (!item?.price) {
    return null;
  }
  return typeof item.price === "string" ? item.price : item.price.id;
}
