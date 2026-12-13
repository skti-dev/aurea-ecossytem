import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import {
  PlanoKey,
  type ModuleKey,
  type PlanoDisponivel,
  type PrecoPlano
} from "@aurea/contracts";
import { env } from "../../../env";
import { cobrancaConfigurada, obterStripe } from "../../../shared/infra/stripe/StripeClient";

/**
 * Rede de bootstrap: preço de cada plano por env, quando o catálogo ainda não foi preenchido.
 * Quem MANDA é o `plano_catalog` no banco — isto só evita exigir um UPDATE antes do 1º
 * checkout num ambiente novo.
 */
const PRECO_POR_ENV: Record<PlanoKey, string | undefined> = {
  basico: env.STRIPE_PRICE_BASICO,
  standard: env.STRIPE_PRICE_STANDARD,
  premium: env.STRIPE_PRICE_PREMIUM
};

/**
 * Cache do preço lido do Stripe. Curto de propósito: o valor mora no dashboard justamente
 * para mudar sem deploy, então um cache longo transformaria "muda sem deploy" em "muda sem
 * deploy, mas só daqui a algumas horas".
 */
const CACHE_PRECO_MS = 60_000;
const cachePreco = new Map<string, { preco: PrecoPlano | null; expiraEm: number }>();

/**
 * Cache da tradução `prod_…` → `price_…`. Mesma validade do preço, e pelo mesmo motivo: trocar
 * o valor no dashboard cria um Price NOVO e muda o preço padrão do produto, então um cache
 * longo aqui faria a vitrine mostrar um valor e o checkout cobrar outro.
 */
const cachePonteiro = new Map<string, { priceId: string | null; expiraEm: number }>();

/** Só para os testes: o cache é de módulo e sobreviveria entre casos. */
export function limparCachePrecos(): void {
  cachePreco.clear();
  cachePonteiro.clear();
}

/** Plano do catálogo já com o Price resolvido (catálogo manda; env é a rede). */
export interface PlanoResolvido {
  key: PlanoKey;
  nome: string;
  descricao: string | null;
  stripePriceId: string;
  destaque: boolean;
}

/**
 * Catálogo de planos de um módulo (0005): básico, standard, premium.
 *
 * Duas responsabilidades, e as duas existem para evitar duplicação em outro lugar:
 *
 * 1. **Resolver plano → Price**, com a precedência `catálogo ?? env` num lugar só. Espalhar
 *    esse `??` pelo checkout e pela listagem seria criar duas verdades sobre qual preço vale.
 * 2. **Resolver Price → plano**, o caminho INVERSO, que o webhook precisa. É por ele que uma
 *    troca de plano feita no portal do Stripe chega até nós: o evento não diz "premium", diz
 *    `price_…`, e quem sabe traduzir é o catálogo.
 *
 * O VALOR nunca é copiado para o nosso banco — é lido do Stripe sob demanda. Copiá-lo criaria
 * um segundo lugar para o número existir, e dois lugares divergem: o lojista veria um preço na
 * tela e outro no checkout, que é o pior erro possível numa tela de cobrança.
 */
@injectable()
export class PlanosService {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  /** Planos ativos do módulo, com Price resolvido. Sem Price ⇒ fora da lista. */
  async resolvidos(moduleKey: ModuleKey): Promise<PlanoResolvido[]> {
    const linhas = await this.prisma.planoCatalog.findMany({
      where: { moduleKey, ativo: true },
      orderBy: { ordem: "asc" }
    });

    const planos = await Promise.all(
      linhas.map(async (linha): Promise<PlanoResolvido | null> => {
        const key = PlanoKey.safeParse(linha.key);
        if (!key.success) {
          // Linha com chave que o contrato não conhece: ignorada em vez de derrubar a tela.
          return null;
        }

        const ponteiro = linha.stripePriceId ?? PRECO_POR_ENV[key.data];
        if (!ponteiro) {
          // Plano sem preço em lugar nenhum não pode ser vendido — some do paywall em vez de
          // aparecer e falhar no clique.
          return null;
        }

        const stripePriceId = await this.resolverPrice(ponteiro);
        if (!stripePriceId) {
          return null;
        }

        return {
          key: key.data,
          nome: linha.nome,
          descricao: linha.descricao,
          stripePriceId,
          destaque: linha.destaque
        };
      })
    );

    return planos.filter((p): p is PlanoResolvido => p !== null);
  }

  /** Um plano específico, ou `null` se não existe/não está vendável. */
  async resolvido(moduleKey: ModuleKey, planoKey: PlanoKey): Promise<PlanoResolvido | null> {
    const planos = await this.resolvidos(moduleKey);
    return planos.find((p) => p.key === planoKey) ?? null;
  }

  /** Planos para o paywall, já com o preço do Stripe. */
  async disponiveis(moduleKey: ModuleKey): Promise<PlanoDisponivel[]> {
    const planos = await this.resolvidos(moduleKey);

    return Promise.all(
      planos.map(async (plano) => ({
        key: plano.key,
        nome: plano.nome,
        descricao: plano.descricao,
        destaque: plano.destaque,
        preco: await this.preco(plano.stripePriceId)
      }))
    );
  }

  /**
   * Caminho INVERSO — de um `price_…` que veio num evento do Stripe para o nosso plano.
   *
   * É o que faz uma troca de plano no portal do Stripe (upgrade/downgrade) chegar até nós: o
   * evento carrega o preço novo, não a nossa chave. Sem isto, o lojista subiria para premium,
   * pagaria premium, e continuaríamos achando que ele é básico.
   *
   * ⚠️ Consulta o BANCO, não a env: a env é rede de bootstrap para vender, e usá-la aqui
   * permitiria que um ambiente mal configurado mapeasse um preço para o plano errado.
   */
  async planoDoPreco(moduleKey: ModuleKey, stripePriceId: string): Promise<PlanoKey | null> {
    const linha = await this.prisma.planoCatalog.findUnique({
      where: { stripePriceId }
    });

    if (linha && linha.moduleKey === moduleKey) {
      const key = PlanoKey.safeParse(linha.key);
      return key.success ? key.data : null;
    }

    /**
     * Não bateu direto: o catálogo pode estar apontando para o PRODUTO (`prod_…`), e o evento
     * do Stripe sempre traz o PREÇO. Sem este segundo passo, quem configurou com `prod_…`
     * conseguiria vender e nunca saberia qual plano foi comprado — o lojista pagaria premium e
     * continuaríamos achando que ele é básico, que é exatamente o buraco que `planoDoPreco`
     * existe para tapar.
     *
     * Continua consultando SÓ o banco (nunca `PRECO_POR_ENV`): a env é rede para vender, e
     * usá-la aqui deixaria um ambiente mal configurado mapear um preço para o plano errado.
     */
    const linhas = await this.prisma.planoCatalog.findMany({ where: { moduleKey } });

    for (const candidata of linhas) {
      if (!candidata.stripePriceId || candidata.stripePriceId === stripePriceId) {
        // Sem ponteiro não há o que traduzir; igual já foi testado na busca direta acima.
        continue;
      }

      const resolvido = await this.resolverPrice(candidata.stripePriceId);
      if (resolvido === stripePriceId) {
        const key = PlanoKey.safeParse(candidata.key);
        return key.success ? key.data : null;
      }
    }

    return null;
  }

  /**
   * Ponteiro configurado (catálogo ou env) → o `price_…` que o Stripe cobra.
   *
   * Aceita as **duas** formas que o dashboard mostra, porque as duas são copiadas na prática:
   *
   * - `price_…` — o identificador do PREÇO, que fica dentro do bloco *Pricing* do produto;
   * - `prod_…` — o identificador do PRODUTO, que é o que aparece em destaque na página e por
   *   isso é o primeiro que a mão pega.
   *
   * Exigir só o `price_…` seria defensável, mas o engano custa caro e é mudo: a vitrine
   * aparece sem valor (o `prices.retrieve` falha) e o clique em "Assinar" morre lá no Stripe,
   * nenhum dos dois dizendo o motivo. Perguntar ao Stripe qual é o preço do produto custa uma
   * chamada em cache e transforma um erro silencioso em configuração que funciona.
   *
   * `null` ⇒ o plano não é vendável e some da vitrine (degrada, não quebra).
   */
  private async resolverPrice(ponteiro: string): Promise<string | null> {
    if (ponteiro.startsWith("price_")) {
      return ponteiro;
    }

    if (!ponteiro.startsWith("prod_")) {
      // Formato que não conhecemos (planos antigos do Stripe usavam id livre): repassa como
      // está, que é o comportamento de sempre. Se estiver errado, o erro do Stripe vira 502
      // com o motivo no log, não um 500 mudo.
      return ponteiro;
    }

    if (!cobrancaConfigurada()) {
      // Sem chave não há a quem perguntar. Devolver o ponteiro mantém o plano na vitrine com
      // "valor no checkout" — o checkout já recusa antes, com 503.
      return ponteiro;
    }

    const emCache = cachePonteiro.get(ponteiro);
    if (emCache && emCache.expiraEm > Date.now()) {
      return emCache.priceId;
    }

    const priceId = await this.buscarPriceDoProduto(ponteiro);
    cachePonteiro.set(ponteiro, { priceId, expiraEm: Date.now() + CACHE_PRECO_MS });
    return priceId;
  }

  private async buscarPriceDoProduto(produtoId: string): Promise<string | null> {
    try {
      const stripe = obterStripe();
      const produto = await stripe.products.retrieve(produtoId);

      if (produto.default_price) {
        return typeof produto.default_price === "string"
          ? produto.default_price
          : produto.default_price.id;
      }

      // Produto sem preço padrão: só resolve se houver UM preço recorrente ativo. Com dois,
      // escolher por conta própria seria adivinhar quanto cobrar do lojista.
      const precos = await stripe.prices.list({ product: produtoId, active: true, limit: 10 });
      const recorrentes = precos.data.filter((preco) => preco.recurring);
      const unico = recorrentes.length === 1 ? recorrentes[0] : undefined;

      if (!unico) {
        console.error(
          "[planos] produto sem preço padrão e com",
          recorrentes.length,
          "preços recorrentes ativos — configure o preço padrão no dashboard",
          produtoId
        );
        return null;
      }

      return unico.id;
    } catch (erro) {
      console.error("[planos] não foi possível resolver o produto no Stripe", produtoId, erro);
      return null;
    }
  }

  /**
   * Preço de um Price do Stripe, em centavos.
   *
   * `null` quando a cobrança não está configurada ou o Stripe não respondeu — a tela mostra o
   * plano sem valor em vez de esconder a opção, e o checkout informa o valor antes de cobrar.
   * Fail-open aqui é seguro: nada de acesso depende desta leitura, só a exibição.
   */
  private async preco(stripePriceId: string): Promise<PrecoPlano | null> {
    const emCache = cachePreco.get(stripePriceId);
    if (emCache && emCache.expiraEm > Date.now()) {
      return emCache.preco;
    }

    const preco = await this.buscarPrecoNoStripe(stripePriceId);
    cachePreco.set(stripePriceId, { preco, expiraEm: Date.now() + CACHE_PRECO_MS });
    return preco;
  }

  private async buscarPrecoNoStripe(stripePriceId: string): Promise<PrecoPlano | null> {
    if (!cobrancaConfigurada()) {
      return null;
    }

    try {
      const price = await obterStripe().prices.retrieve(stripePriceId);

      if (price.unit_amount === null || !price.recurring) {
        // Preço graduado/por uso ou avulso: não é o que vendemos, e inventar um número aqui
        // seria pior do que não mostrar.
        return null;
      }

      const intervalo = price.recurring.interval === "year" ? "ano" : "mes";
      return { centavos: price.unit_amount, moeda: price.currency, intervalo };
    } catch (erro) {
      // Preço apagado no dashboard, chave errada, Stripe fora do ar. Nenhum deles justifica
      // derrubar a tela de assinatura — que é justamente a tela que o lojista abre quando
      // alguma coisa está errada.
      console.error("[planos] não foi possível ler o preço no Stripe", stripePriceId, erro);
      return null;
    }
  }
}
