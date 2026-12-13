import { z } from "zod";

/**
 * Primitivo do CICLO DE VIDA da assinatura (0004).
 *
 * Uma assinatura não é só um `status` no banco: é um `status` **mais uma data**. Quem
 * traduz esse par em "pode ou não pode" é este arquivo — e só ele. A api decide o 402
 * por aqui (`EntitlementsService`) e o painel rotula a tela por aqui (`AssinaturaPage`);
 * as duas pontas nunca divergem porque não existe uma segunda implementação da regra.
 *
 * As funções são **puras** e recebem `agora` por parâmetro: nada de `new Date()` no meio
 * da regra, senão o teste vira refém do relógio.
 *
 * Fora daqui, de propósito: preço, cobrança e qualquer coisa de gateway — isso é a 0005
 * (#16b, Stripe Billing). O que este arquivo descreve sobrevive a qualquer gateway.
 */

const DIA_MS = 24 * 60 * 60 * 1000;

/** Dias de teste grátis concedidos no onboarding. */
export const DIAS_TRIAL = 14;

/**
 * Dias de tolerância DEPOIS que o prazo vence. Durante a graça o acesso continua
 * funcionando — ela é aviso, não bloqueio (a UI é que fica insistente).
 *
 * Vale para os DOIS prazos, e isso é decisão da 0005 (ajuste A1 do `critique.md`): o fim do
 * teste (`trialEndsAt`) e o fim do período pago (`fimDoPeriodo`) são a mesma pergunta —
 * "o prazo acabou e nada renovou" — então respondem com a mesma tolerância. Uma segunda
 * constante para o caso pago seria dois números para uma regra só, e eles divergiriam.
 */
export const DIAS_GRACA = 7;

/**
 * Teto da carve-out: por quantos dias após o fim do acesso ainda honramos compromissos
 * já assumidos com o consumidor-final (notificação de reserva existente e link de
 * self-service por token).
 *
 * Por que um teto e não "até a agenda esvaziar": nasceu (0004) quando `antecedenciaMaxDias`
 * não tinha máximo, e um tenant podia deixar reservas a anos de distância e nos custear e-mail
 * indefinidamente. Desde a 0019 o horizonte tem teto (`MAX_ANTECEDENCIA_DIAS`, 365) — mas 365 é
 * MAIOR que 90, então é este número, e não aquele, que limita a cauda: continua operante.
 *
 * Quem fica coberto: o lojista no horizonte padrão (60 dias) com a agenda cheia, inteiro. Quem
 * abriu a agenda além de 90 dias perde a carve-out das reservas que passam disso — decisão
 * consciente: a exceção existe para honrar o curto prazo, não para sustentar um ano de agenda
 * sem assinatura.
 */
export const DIAS_CARVE_OUT = 90;

/**
 * Planos de um módulo (0005). Os três degraus que o lojista escolhe no checkout.
 *
 * A chave é NOSSA e estável; o preço vive no Stripe e é ligado a ela pelo `stripePriceId` do
 * `PlanoCatalog`. Isso é o que permite trocar de preço (ou rodar promoção) sem deploy, e o que
 * mantém as travas por plano — quando existirem — presas a um identificador que não muda
 * quando o valor muda.
 *
 * A ordem do enum é a ordem de capacidade (básico < standard < premium), e o código depende
 * disso em `planoAtendeMinimo`.
 */
export const PlanoKey = z.enum(["basico", "standard", "premium"]);
export type PlanoKey = z.infer<typeof PlanoKey>;

/**
 * Plano que vale durante o teste grátis (decisão do Augusto, 2026-08-18): **básico**.
 *
 * A alternativa era liberar o premium no teste, que converte mais — e tira recursos de quem
 * escolhe o básico depois. Preferimos nunca tirar nada de ninguém: o que o lojista vê no teste
 * é o que ele continua tendo se assinar o degrau de entrada.
 */
export const PLANO_TRIAL: PlanoKey = "basico";

/** Capacidade relativa dos planos — a ordem do enum, materializada para comparação. */
const ESCADA: PlanoKey[] = ["basico", "standard", "premium"];

/** Nome de cada plano na tela, quando o catálogo do banco não está à mão (core/0039). */
export const NOME_PLANO: Record<PlanoKey, string> = {
  basico: "Básico",
  standard: "Standard",
  premium: "Premium"
};

/**
 * O plano do tenant alcança o mínimo exigido por um recurso?
 *
 * Existe antes das travas para que elas nasçam com UMA implementação de comparação em vez de
 * um `if` por recurso — que é onde a regra se espalha e passa a divergir. Usada pelo recurso por
 * plano (core/0039).
 *
 * ⚠️ TRAVA NA DÚVIDA (core/0039, G3 do guard): plano ou mínimo fora da escada ⇒ `false`. Com o
 * `indexOf` cru, um mínimo desconhecido dava `-1` e QUALQUER plano o alcançava — a regra de um
 * portão liberando justamente quando não entende o dado.
 */
export function planoAtendeMinimo(plano: PlanoKey, minimo: PlanoKey): boolean {
  const posicaoPlano = ESCADA.indexOf(plano);
  const posicaoMinimo = ESCADA.indexOf(minimo);
  if (posicaoPlano < 0 || posicaoMinimo < 0) {
    return false;
  }
  return posicaoPlano >= posicaoMinimo;
}

/** Situação de uma assinatura de módulo por um tenant (espelha o enum do Prisma). */
export const SubscriptionStatus = z.enum([
  "trial",
  "ativa",
  "suspensa",
  "cancelada"
]);
export type SubscriptionStatus = z.infer<typeof SubscriptionStatus>;

/**
 * Situação **derivada** da assinatura — o que o `status` cru vira depois de olhar o
 * calendário. É isto que a UI mostra e o gate consulta.
 */
export const EstadoAssinatura = z.enum([
  /** Assinatura paga e em dia (hoje ninguém escreve; chega com a 0005/Stripe). */
  "ativa",
  /** Teste grátis dentro do prazo. */
  "em_teste",
  /** Teste vencido, ainda dentro da tolerância — acesso mantido, com aviso. */
  "em_graca",
  /** Teste e tolerância esgotados — acesso cortado. */
  "vencida",
  /** Assinatura suspensa ou cancelada. */
  "encerrada"
]);
export type EstadoAssinatura = z.infer<typeof EstadoAssinatura>;

/**
 * Estados em que o módulo está liberado (core/0039). É o `liberado` de `derivarEstadoAssinatura`
 * dito pelo `estado` — que é o que o painel recebe (`AssinaturaPainel` não tem `liberado`). Um
 * teste prova a equivalência em todos os ramos; reimplementar a lista à mão em outro lugar é o
 * que faria painel e api discordarem.
 */
export const ESTADOS_LIBERADOS: readonly EstadoAssinatura[] = ["ativa", "em_teste", "em_graca"];

/** O módulo está liberado neste estado? Mesma resposta que `derivarEstadoAssinatura(...).liberado`. */
export function estadoLiberado(estado: EstadoAssinatura): boolean {
  return ESTADOS_LIBERADOS.includes(estado);
}

export interface EntradaSituacaoAssinatura {
  status: SubscriptionStatus;
  /** Fim do teste. `null` em assinaturas que nunca tiveram teste (ex.: paga direto). */
  trialEndsAt: Date | null;
  /**
   * Fim do período JÁ PAGO, vindo do Stripe (0005). Opcional: as chamadas da 0004 continuam
   * válidas sem ele. Tem dois papéis, e os dois vêm de `derivarEstadoAssinatura`:
   * - **teto** do acesso pago (ver a defesa em `DIAS_GRACA` e no ramo `ativa` abaixo);
   * - **âncora** da carve-out depois que a assinatura encerra.
   */
  fimDoPeriodo?: Date | null;
  agora: Date;
}

/**
 * Qual dos dois prazos gerou o `fimDoAcesso` corrente (0013).
 *
 * Existe porque a REGRA é a mesma nos dois casos e a HISTÓRIA não é. `graca()` responde a
 * mesma pergunta — "o prazo acabou e nada renovou?" — para o fim do teste e para o fim do
 * período pago, e isso foi decisão explícita da 0005 (uma constante de tolerância só, ver
 * `DIAS_GRACA`). Mas o lojista que pagou e cuja renovação não chegou NÃO pode ler "seu teste
 * terminou". O que não pode ser compartilhado é a linguagem.
 *
 * ⚠️ **Nenhum comportamento depende deste campo — ele serve à CÓPIA.** A primeira redação da
 * 0013 usava `origemDoPrazo === "periodo_pago"` para esconder a vitrine de planos, e isso
 * fechava a porta de quem o checkout ACEITA (ver `AssinaturaPage`): quem está `encerrada`
 * também é "período pago" e não tem assinatura viva no Stripe. Quem responde "o checkout
 * recusaria?" é `status`, não este enum.
 */
export const OrigemDoPrazo = z.enum(["teste", "periodo_pago"]);
export type OrigemDoPrazo = z.infer<typeof OrigemDoPrazo>;

export interface SituacaoAssinatura {
  estado: EstadoAssinatura;
  /** Se o tenant pode consumir o módulo agora. É a resposta que o gate (402) usa. */
  liberado: boolean;
  /** Instante em que o acesso acaba (fim do teste + graça). `null` quando não há prazo. */
  fimDoAcesso: Date | null;
  /**
   * Qual prazo gerou o `fimDoAcesso` CORRENTE. `null` quando não há prazo correndo.
   *
   * ⚠️ `encerrada` devolve `null` mesmo tendo `fimDoAcesso`: ali a data é **âncora de
   * carve-out**, não prazo corrente. E chamá-la de "período pago" seria mentira em dois casos
   * reais — o webhook grava `fimDoPeriodo` INCONDICIONALMENTE (inclusive quando o `status` não
   * é aplicado), então um checkout abandonado (`incomplete` ⇒ `incomplete_expired` ⇒
   * `cancelada`) deixa âncora sem ninguém nunca ter pagado; e `suspensa`, que é freio de
   * plataforma, cai no mesmo ramo.
   *
   * **Invariante:** `estado ∈ { em_graca, vencida } ⇒ origemDoPrazo ≠ null`. Os dois estados
   * só nascem dentro de `graca()`, que sempre recebe um prazo.
   */
  origemDoPrazo: OrigemDoPrazo | null;
}

/**
 * Traduz `status` + prazo em estado, liberação e data-limite.
 *
 * ⚠️ `trial` sem `trialEndsAt` LIBERA (fail-open) — decisão deliberada, não descuido.
 * Uma linha sem prazo só existe por falha nossa de backfill, e cortar o acesso do lojista
 * por causa de um dado que **nós** deixamos de gravar seria puni-lo por um erro alheio.
 * O risco é aceitável porque este é um portão de COBRANÇA: o isolamento por tenant e o
 * endurecimento da superfície pública não dependem dele em ponto nenhum.
 */
export function derivarEstadoAssinatura({
  status,
  trialEndsAt,
  fimDoPeriodo = null,
  agora
}: EntradaSituacaoAssinatura): SituacaoAssinatura {
  if (status === "ativa") {
    // Assinatura paga sem prazo conhecido (ou com o período ainda correndo): liberada, e sem
    // data de fim — porque uma assinatura que renova não acaba.
    if (fimDoPeriodo === null || agora.getTime() <= fimDoPeriodo.getTime()) {
      return { estado: "ativa", liberado: true, fimDoAcesso: null, origemDoPrazo: null };
    }

    /**
     * ⚠️ TETO DO PERÍODO PAGO (0005, ajuste A1). O período acabou e NADA o renovou.
     *
     * Confiar no Stripe para retentar a cobrança não é a mesma coisa que confiar nele para
     * terminar: "deixar a assinatura como está" é uma das opções de configuração da conta
     * para quando as tentativas se esgotam, e nela nenhum evento novo chega — a assinatura
     * fica `past_due` para sempre, o nosso `status` fica `ativa` para sempre, e o acesso
     * vira gratuito por prazo indeterminado. Que é, letra por letra, o problema que a 0004
     * existiu para matar.
     *
     * A resposta reusa a graça que já existe em vez de inventar regra: o fim do período pago
     * é tratado igual ao fim do teste. Nada disso é retentativa nossa — o calendário
     * continua sendo do Stripe. É só um teto, e ele é auto-cicatrizante: toda renovação
     * bem-sucedida empurra `fimDoPeriodo` para frente via webhook, então o caminho saudável
     * nunca encosta aqui.
     */
    return graca(fimDoPeriodo, agora, "ativa");
  }

  if (status === "suspensa" || status === "cancelada") {
    // `fimDoPeriodo` como ÂNCORA da carve-out (0005): quem pagou e cancelou passa a ter os
    // mesmos 90 dias de compromisso honrado que o trial sempre teve. Antes disso a âncora
    // era sempre `null` aqui, e o cliente que pagou por meses era tratado pior que o que
    // nunca pagou — os lembretes das reservas já marcadas paravam no ato.
    //
    // ⚠️ `origemDoPrazo: null` (0013). A data aqui é âncora de carve-out, não prazo corrente —
    // e rotulá-la "período pago" seria mentira para o checkout abandonado (que também grava
    // `fimDoPeriodo`) e para o tenant suspenso por abuso. Ver o docstring do campo.
    return {
      estado: "encerrada",
      liberado: false,
      fimDoAcesso: fimDoPeriodo,
      origemDoPrazo: null
    };
  }

  // status === "trial"
  if (trialEndsAt === null) {
    return { estado: "em_teste", liberado: true, fimDoAcesso: null, origemDoPrazo: null };
  }

  return graca(trialEndsAt, agora, "em_teste");
}

/**
 * A regra de tolerância, uma vez só: dentro do prazo ⇒ `estadoDentro`; passou, mas ainda na
 * graça ⇒ `em_graca` (liberado); passou da graça ⇒ `vencida` (cortado).
 *
 * Existe porque o teste e o período pago fazem a MESMA pergunta. Duas cópias divergiriam.
 */
function graca(
  prazo: Date,
  agora: Date,
  estadoDentro: Extract<EstadoAssinatura, "em_teste" | "ativa">
): SituacaoAssinatura {
  const fimDoAcesso = new Date(prazo.getTime() + DIAS_GRACA * DIA_MS);

  /**
   * A origem sai de quem JÁ SABIA (0013): `estadoDentro` diz qual dos dois prazos está sendo
   * medido. Nenhum `if` novo sobre datas — um segundo lugar decidindo "isto é teste ou período
   * pago?" divergiria do primeiro. E é isto que garante a invariante do campo: os dois estados
   * de graça/vencimento só nascem aqui, e aqui a origem nunca é nula.
   */
  const origemDoPrazo: OrigemDoPrazo = estadoDentro === "em_teste" ? "teste" : "periodo_pago";

  if (agora.getTime() <= prazo.getTime()) {
    return { estado: estadoDentro, liberado: true, fimDoAcesso, origemDoPrazo };
  }
  if (agora.getTime() <= fimDoAcesso.getTime()) {
    return { estado: "em_graca", liberado: true, fimDoAcesso, origemDoPrazo };
  }
  return { estado: "vencida", liberado: false, fimDoAcesso, origemDoPrazo };
}

/**
 * A carve-out ainda vale? Compromisso já assumido com o consumidor-final (lembrete de
 * reserva existente, link de self-service) continua honrado por `DIAS_CARVE_OUT` depois
 * que o acesso acaba.
 *
 * Sem `fimDoAcesso` não há âncora — e sem âncora a exceção não teria como ser limitada,
 * então ela simplesmente não se aplica. Na prática isso só alcança `ativa` (que já está
 * liberada, tornando a pergunta irrelevante) e `encerrada`; quando a 0005 trouxer as datas
 * do Stripe, `encerrada` ganha âncora e passa a caber aqui.
 */
export function carveOutAtiva({
  fimDoAcesso,
  agora
}: {
  fimDoAcesso: Date | null;
  agora: Date;
}): boolean {
  if (fimDoAcesso === null) {
    return false;
  }
  return agora.getTime() <= fimDoAcesso.getTime() + DIAS_CARVE_OUT * DIA_MS;
}

/**
 * Quantos dias inteiros faltam até `alvo`, contados por **data civil** e não por diferença
 * de milissegundos: às 23h de um dia que ainda vale, "faltam 0 dias" seria mentira ruim de
 * ler. Negativo quando a data já passou.
 */
export function diasAte(agora: Date, alvo: Date): number {
  const civil = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.round((civil(alvo) - civil(agora)) / DIA_MS);
}

/**
 * Tradução do vocabulário de assinatura do Stripe para o nosso (0005).
 *
 * Mora aqui, junto da regra, e não escondido num `switch` dentro do serviço de webhook: é a
 * fronteira onde o gateway vira domínio, e uma fronteira que dá para testar sozinha vale mais
 * do que uma espalhada pelo caminho de escrita.
 *
 * `null` significa **não mexer no acesso** — nem liberar, nem cortar.
 *
 * Duas decisões que merecem defesa:
 *
 * 1. **`past_due` mantém o acesso.** Quem tem calendário de retentativa é o Stripe; escrever o
 *    nosso seria a máquina de estados paralela que a 0004 recusou. O lojista fica sabendo pelo
 *    `pagamentoPendente`, e quando o Stripe desiste ele mesmo manda `unpaid`/`canceled`.
 *    ⚠️ Isso NÃO é acesso ilimitado: `derivarEstadoAssinatura` corta no fim do período pago
 *    mais a graça, mesmo que nunca chegue outro evento. Ver o teto no ramo `ativa`.
 *
 * 2. **Nenhum status mapeia para `suspensa`.** `suspensa` é freio de PLATAFORMA (abuso),
 *    escrito por operação — o gateway não tem por que alcançá-lo. Um webhook capaz de
 *    suspender tenant seria uma alavanca de moderação nas mãos de um sistema de cobrança.
 */
export const STATUS_STRIPE: Record<string, SubscriptionStatus | null> = {
  active: "ativa",
  /**
   * Desde a core/0036, quem assina DURANTE o nosso teste nasce em `trialing` até o fim dele (o cartão já foi
   * coletado; a primeira fatura sai na data). É assinatura em curso: `ativa`, com o teto em `fimDoPeriodo`.
   */
  trialing: "ativa",
  past_due: "ativa",
  /** Checkout começado e não concluído — nunca houve acesso por esta via. */
  incomplete: null,
  incomplete_expired: "cancelada",
  unpaid: "cancelada",
  canceled: "cancelada",
  paused: "cancelada"
};

/**
 * Status do Stripe em que o PLANO da assinatura vale (core/0039, D4).
 *
 * O webhook tira o `planoKey` do preço da assinatura. Até a 0039 ele gravava esse plano em
 * qualquer status, inclusive `incomplete` (checkout começado e não pago), que de propósito não
 * mexe no `status` (`STATUS_STRIPE`). Com recurso por plano, isso daria Premium sem fatura paga
 * a quem está na tolerância e abandona o checkout no 3DS. Agora o plano só muda com a assinatura
 * valendo: exatamente os status que viram `ativa` (um teste trava a equivalência).
 */
export const STATUS_COM_PLANO: readonly string[] = ["active", "trialing", "past_due"];

/** O plano desta assinatura do Stripe pode ser gravado? */
export function statusStripeConcedePlano(status: string): boolean {
  return STATUS_COM_PLANO.includes(status);
}

/**
 * Status do Stripe → nosso, com o desconhecido tratado como "não mexer no acesso".
 *
 * O Stripe pode introduzir um status novo sem nos avisar. Nesse dia, a escolha é entre cortar
 * um lojista por um valor que não conhecemos e deixá-lo trabalhar enquanto olhamos o log —
 * e a mesma lógica do fail-open do `trialEndsAt` nulo vale aqui: este é um portão de COBRANÇA,
 * e errar para o lado do cliente é o erro barato.
 */
export function traduzirStatusStripe(status: string): SubscriptionStatus | null {
  return STATUS_STRIPE[status] ?? null;
}
