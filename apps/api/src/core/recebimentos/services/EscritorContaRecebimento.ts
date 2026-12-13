import { inject, injectable } from "tsyringe";
import type { OrigemContaRecebimento, PrismaClient } from "@prisma/client";
import type Stripe from "stripe";
import { traduzirContaStripe } from "./traduzirContaStripe";

/**
 * A conta relida do Stripe não é a que pedimos. Nunca é "corrigido": recusa e registro
 * (invariante 1 — o objeto que volta do gateway é externo).
 */
export class ContaDivergenteError extends Error {
  constructor(pedida: string, recebida: string) {
    super(`conta relida (${recebida}) diferente da pedida (${pedida})`);
    this.name = "ContaDivergenteError";
  }
}

/**
 * O ÚNICO lugar que escreve em `conta_recebimento` (core/0020, plan T2). Travado por
 * `contaRecebimentoWriters.gate.spec.ts`, que permite um ARQUIVO — este.
 *
 * ⚠️ **Desvio declarado do "um `execute()` por serviço"** do `apps/api/CLAUDE.md`, como o
 * `EntitlementsService`: isto não é uma ação, é a FRONTEIRA DE ESCRITA de uma tabela. O valor dele
 * é ser o único lugar a revisar quando a pergunta for "quem pode mudar o estado da conta de
 * recebimento de um estabelecimento?". Espalhar os métodos por serviços de ação devolveria a
 * resposta a um `grep`.
 *
 * INVARIANTE 1: todo `where` leva `tenantId`, e todo `where` de escrita sobre uma conta leva também
 * o `stripeContaId` — uma escrita nunca troca de conta por baixo de quem a pediu.
 *
 * ⚠️ O que a suíte prova e o que não prova: ela afirma o FORMATO dos `where` e o tratamento de
 * `count 0`/`P2002`. Que só uma requisição ganha `reivindicarVerificacao`, e que dois cliques não
 * criam duas linhas, é garantia do Postgres (reavaliação do `WHERE` no `UPDATE` sob READ
 * COMMITTED, unicidade da PK) — a suíte não toca banco real.
 */
@injectable()
export class EscritorContaRecebimento {
  constructor(@inject("PrismaClient") private readonly prisma: PrismaClient) {}

  /**
   * A primeira conta do estabelecimento. `P2002` sobe para o chamador (clique duplo; ou, no vínculo da core/0041, a
   * conta Stripe já ligada a OUTRO estabelecimento — o chamador distingue pelo `meta.target`).
   *
   * `origem` (core/0041): `criada` pela 0020; `vinculada` pelo OAuth, com `vinculadaEm` (C12c).
   */
  async vincular(
    tenantId: string,
    stripeContaId: string,
    origem: OrigemContaRecebimento = "criada",
    vinculadaEm: Date | null = null
  ): Promise<void> {
    await this.prisma.contaRecebimento.create({
      data: { tenantId, stripeContaId, origem, vinculadaEm }
    });
  }

  /**
   * Troca a conta atual pela que o lojista JÁ TINHA no Stripe (core/0041, #132). A REGRA mora no `where` (E1 do plano):
   * só a partir de uma conta DESCONECTADA pelo evento assinado (terminal) ou de uma conta que NUNCA cobrou (sem o
   * carimbo e sem cobranças habilitadas agora). A marca `semAcessoDesde` sozinha NÃO basta (inferida e reversível):
   * uma conta que já cobrou nunca é trocada — os reembolsos e contestações das reservas antigas dependem dela. A porta
   * `HistoricoCobrancasDaConta` (sessões de pagamento) é conferida pelo chamador logo antes.
   *
   * Zera tudo o que era da conta antiga, inclusive o carimbo (é OUTRA conta). Devolve `count`: `0` = a regra deixou de
   * valer (a conta cobrou nos minutos em que o dono estava no Stripe) ou outra requisição já trocou.
   */
  async trocarPorVinculada(
    tenantId: string,
    stripeContaIdAntigo: string,
    novoStripeContaId: string,
    vinculadaEm: Date
  ): Promise<number> {
    if (!tenantId || !stripeContaIdAntigo || !novoStripeContaId) {
      throw new Error("trocarPorVinculada: tenantId e contas obrigatórios.");
    }
    const { count } = await this.prisma.contaRecebimento.updateMany({
      where: {
        tenantId,
        stripeContaId: stripeContaIdAntigo,
        OR: [
          { desconectadaEm: { not: null } },
          { cobrancasHabilitadasDesde: null, cobrancasHabilitadas: false }
        ]
      },
      data: {
        ...ESTADO_ZERADO,
        stripeContaId: novoStripeContaId,
        origem: "vinculada",
        cobrancasHabilitadasDesde: null,
        vinculadaEm
      }
    });
    return count;
  }

  /**
   * O dono autorizou de novo a MESMA conta que já está na linha (core/0041, C12b/E4): a vinculada que ele desconectou,
   * ou a própria conta que o Aurea criou (ela tem painel completo, então ele consegue). Não troca nada: limpa as marcas
   * de desconexão, carimba `vinculadaEm` (o `deauthorized` da conexão anterior deixa de valer) e libera a releitura.
   * **Não** mexe em `origem` (uma criada continua criada: o link hospedado serve para ela) nem no carimbo de cobrança.
   */
  async revincularMesma(tenantId: string, stripeContaId: string, vinculadaEm: Date): Promise<number> {
    if (!tenantId || !stripeContaId) {
      throw new Error("revincularMesma: tenantId e conta obrigatórios.");
    }
    const { count } = await this.prisma.contaRecebimento.updateMany({
      where: { tenantId, stripeContaId },
      data: { desconectadaEm: null, semAcessoDesde: null, verificadoEm: null, vinculadaEm }
    });
    return count;
  }

  /**
   * Troca a conta por uma NOVA — só na reconexão EXPLÍCITA do dono (`POST /cadastro`), e só a partir
   * de uma linha que perdeu o acesso (terminal ou inferido). Zera tudo o que era da conta antiga.
   * Devolve `count`: `0` = outra requisição já trocou.
   */
  async reconectar(
    tenantId: string,
    stripeContaIdAntigo: string,
    novoStripeContaId: string
  ): Promise<number> {
    const { count } = await this.prisma.contaRecebimento.updateMany({
      where: {
        tenantId,
        stripeContaId: stripeContaIdAntigo,
        OR: [{ desconectadaEm: { not: null } }, { semAcessoDesde: { not: null } }]
      },
      data: {
        ...ESTADO_ZERADO,
        stripeContaId: novoStripeContaId,
        // core/0041: a conta nova é CRIADA pelo Aurea, e o carimbo de cobrança era da antiga.
        origem: "criada",
        cobrancasHabilitadasDesde: null,
        vinculadaEm: null
      }
    });
    return count;
  }

  /**
   * Grava o que foi LIDO do Stripe.
   *
   * - `stripeContaIdLido` é o `acct_…` que foi PASSADO ao `retrieve` — não uma nova leitura da
   *   linha, que poderia ter mudado no meio (reconexão concorrente);
   * - `desconectadaEm: null` no `where`: uma leitura que chegue depois de uma desconexão não
   *   ressuscita a conta;
   * - carimbo de ordem (`lte`): uma resposta mais VELHA não sobrescreve uma mais nova. Duas
   *   respostas no mesmo segundo empatam e a última a gravar vence — o limite aceito na 0013;
   * - `semAcessoDesde = null`: a leitura que deu certo DESFAZ uma perda de acesso inferida por
   *   engano (revisão 3 do plano). É isto que torna a marca reversível.
   *
   * Devolve `count`: `0` = a linha mudou (desconectada, trocada ou com leitura mais nova).
   */
  async aplicar(
    tenantId: string,
    stripeContaIdLido: string,
    conta: Stripe.Account,
    carimbo: Date
  ): Promise<number> {
    if (conta.id !== stripeContaIdLido) {
      throw new ContaDivergenteError(stripeContaIdLido, conta.id);
    }

    /**
     * core/0041 (C12, E3): o carimbo "esta conta já cobrou" vai ANTES da escrita da leitura, e só com `charges_enabled`.
     * Monotônico (só preenche o que está vazio) e inofensivo sozinho: se o processo cair entre as duas escritas, sobra
     * o carimbo — o lado conservador (a conta deixa de ser trocável). Ao contrário, sem carimbo, uma conta que habilitou
     * cobranças e depois as perdeu voltaria a parecer "nunca cobrou".
     */
    if (conta.charges_enabled === true) {
      await this.prisma.contaRecebimento.updateMany({
        where: { tenantId, stripeContaId: stripeContaIdLido, cobrancasHabilitadasDesde: null },
        data: { cobrancasHabilitadasDesde: new Date() }
      });
    }

    const { count } = await this.prisma.contaRecebimento.updateMany({
      where: {
        tenantId,
        stripeContaId: stripeContaIdLido,
        desconectadaEm: null,
        OR: [{ carimboStripeEm: null }, { carimboStripeEm: { lte: carimbo } }]
      },
      data: {
        ...traduzirContaStripe(conta),
        carimboStripeEm: carimbo,
        sincronizadoEm: new Date(),
        semAcessoDesde: null
      }
    });
    return count;
  }

  /**
   * Desconexão TERMINAL — só o evento assinado `account.application.deauthorized` chama. A conta
   * deixa de ser relida; só a reconexão do dono sai daqui.
   */
  async desconectar(
    tenantId: string,
    stripeContaId: string,
    eventoCriadoEm: Date = new Date()
  ): Promise<number> {
    const { count } = await this.prisma.contaRecebimento.updateMany({
      where: {
        tenantId,
        stripeContaId,
        desconectadaEm: null,
        /**
         * core/0041 (C12c): um `deauthorized` ANTERIOR ao vínculo atual é de uma conexão passada (reentrega atrasada —
         * o Stripe tenta por até 3 dias) e não derruba a conexão feita depois dele.
         */
        OR: [{ vinculadaEm: null }, { vinculadaEm: { lte: eventoCriadoEm } }]
      },
      data: { desconectadaEm: new Date(), cobrancasHabilitadas: false }
    });
    return count;
  }

  /**
   * Perda de acesso INFERIDA por releitura (`account_invalid` confirmado por `accounts.list`).
   * REVERSÍVEL: só grava a marca; as outras colunas ficam como estão, e a conta continua sendo
   * relida. Ver o porquê no T4.3 do plano — uma chave restrita mal configurada não pode
   * desconectar ninguém de vez.
   */
  async marcarSemAcesso(tenantId: string, stripeContaId: string): Promise<number> {
    const { count } = await this.prisma.contaRecebimento.updateMany({
      where: { tenantId, stripeContaId, desconectadaEm: null, semAcessoDesde: null },
      data: { semAcessoDesde: new Date() }
    });
    return count;
  }

  /**
   * O carimbo do cooldown da releitura oportunista, gravado ANTES da chamada ao Stripe: é o
   * compromisso de não tentar de novo tão cedo, e ele vale mesmo se a chamada falhar. `true` =
   * esta requisição ganhou a vez (duas abas abertas não viram duas chamadas).
   */
  async reivindicarVerificacao(tenantId: string, limite: Date): Promise<boolean> {
    const { count } = await this.prisma.contaRecebimento.updateMany({
      where: {
        tenantId,
        desconectadaEm: null,
        OR: [{ verificadoEm: null }, { verificadoEm: { lt: limite } }]
      },
      data: { verificadoEm: new Date() }
    });
    return count === 1;
  }

  /**
   * Libera a próxima releitura. Só o `POST /cadastro` chama, depois de gerar o link: a primeira
   * leitura na volta do Stripe precisa reler, mesmo que o dono tenha aberto a tela há 30 s. É ação
   * do DONO, no servidor, com teto de 10/h — continua não existindo "forçar" vindo do cliente.
   */
  async liberarVerificacao(tenantId: string): Promise<void> {
    await this.prisma.contaRecebimento.updateMany({
      where: { tenantId },
      data: { verificadoEm: null }
    });
  }

  /**
   * O `state` do OAuth (core/0041): um pendente por estabelecimento — um pedido novo SUBSTITUI o anterior (o anterior
   * deixa de valer). Só o HASH é guardado.
   */
  async guardarEstadoOAuth(
    tenantId: string,
    userId: string,
    stateHash: string,
    expiraEm: Date
  ): Promise<void> {
    if (!tenantId || !userId || !stateHash) {
      throw new Error("guardarEstadoOAuth: tenantId, userId e stateHash obrigatórios.");
    }
    await this.prisma.estadoOAuthRecebimento.upsert({
      where: { tenantId },
      create: { tenantId, userId, stateHash, expiraEm },
      update: { userId, stateHash, expiraEm }
    });
  }

  /**
   * CONSOME o `state` (core/0041, C5): `deleteMany` pelo hash, pelo estabelecimento E pelo usuário da SESSÃO, não
   * vencido. `1` = este pedido é o dono do código e pode trocá-lo no Stripe; `0` = vencido, já usado (duplo envio, F5,
   * aba duplicada) ou de outro estabelecimento/usuário — e o chamador NÃO fala com o Stripe (trocar o mesmo código duas
   * vezes revoga a conexão). Recusa valor vazio antes do Prisma (um `undefined` no `where` vira "sem filtro").
   */
  async consumirEstadoOAuth(
    tenantId: string,
    userId: string,
    stateHash: string,
    agora: Date
  ): Promise<number> {
    if (!tenantId || !userId || !stateHash) {
      throw new Error("consumirEstadoOAuth: tenantId, userId e stateHash obrigatórios.");
    }
    const { count } = await this.prisma.estadoOAuthRecebimento.deleteMany({
      where: { stateHash, tenantId, userId, expiraEm: { gt: agora } }
    });
    return count;
  }
}

/** O estado de uma conta que acabou de entrar na linha: nada lido do Stripe ainda. */
const ESTADO_ZERADO = {
  cadastroEnviado: false,
  cobrancasHabilitadas: false,
  repassesHabilitados: false,
  pixAtivo: false,
  recusada: false,
  pendenciasAbertas: 0,
  prazoPendencias: null,
  desconectadaEm: null,
  semAcessoDesde: null,
  carimboStripeEm: null,
  sincronizadoEm: null,
  verificadoEm: null
} as const;
