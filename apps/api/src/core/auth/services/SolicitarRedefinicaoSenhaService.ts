import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import {
  HORAS_VALIDADE_REDEFINICAO,
  MAX_ENVIOS_REDEFINICAO,
  SEGUNDOS_ENTRE_ENVIOS
} from "@aurea/contracts";
import { env } from "../../../env";
import { EnviarEmailService } from "../../../shared/infra/email/EnviarEmailService";
import { semDestino } from "../../../shared/infra/email/semDestino";
import {
  ADMISSOES_POR_SEGUNDO,
  CONCORRENCIA_POS_RESPOSTA,
  TarefasPosResposta
} from "../../../shared/infra/posResposta/tarefasPosResposta";
import { RedisIndisponivel } from "../../../shared/infra/redis/conexaoRedis";
import { gerarToken, hashToken } from "../../../shared/infra/tokens/tokenOpaco";
import { montarEmailRedefinicaoSenha } from "../emails/montarEmailRedefinicaoSenha";

/** O trabalho dos pedidos de link, depois da resposta (core/0029, D4). Exportado para os testes esperarem. */
export const tarefasRedefinicao = new TarefasPosResposta({
  admissoesPorSegundo: ADMISSOES_POR_SEGUNDO,
  concorrencia: CONCORRENCIA_POS_RESPOSTA,
  rotulo: "senha:redefinicao"
});

/** A linha como estava antes deste pedido — o que o desfazer devolve. */
interface EstadoAnterior {
  tokenHash: string;
  expiraEm: Date;
}

/**
 * Passo 1 da recuperação de senha (0007): grava o token e manda o link.
 *
 * INVARIANTE 3 — **esta rota nunca diferencia desfechos.** Sempre 202, sempre o mesmo corpo:
 * exista ou não conta, esteja ou não dentro dos limites, tenha ou não o envio saído. Por isso
 * o retorno é `void` e nenhum `AppError` sai daqui — não existe resultado que alguém possa
 * vazar na resposta por descuido, e um 429 já seria a diferença que a rota existe para não ter.
 *
 * ## Nada roda antes da resposta (core/0029, #198)
 *
 * Até a 0029 a resposta esperava o banco: sem conta, limpeza + leitura do `User` (~2,5 ms); com conta, +a leitura do
 * token (~3,8 ms) e, quando enviava, +o `upsert` (~5,7 ms). Corpo e status iguais, relógio não — e o relógio contava
 * quem tem conta. Agora o `execute` só normaliza o e-mail e entrega o trabalho inteiro ao `tarefasRedefinicao`, que o
 * roda depois da escrita da resposta. A resposta não depende de consulta nenhuma: nem do tempo dela, nem de ela falhar
 * (banco fora também dá `202`, e a falha vai ao log).
 *
 * ⚠️ Quem pôr um `await` (ou qualquer chamada) antes do `disparar` reabre o oráculo — e a suíte do caminho feliz
 * continua verde. Quem pega é o `core/posResposta.gate.spec.ts` e o teste de ordem de `senha.http.spec.ts` ("a resposta
 * sai antes de QUALQUER consulta").
 *
 * ⚠️ **Assimetria deliberada com o cadastro.** `POST /onboarding` devolve `409 EMAIL_IN_USE`
 * (critério E27 da 0006, item #40 do roadmap) — decisão do Augusto, trocando sigilo por
 * clareza. Aqui a decisão é a oposta, e não é incoerência: no cadastro a pessoa acredita que
 * NÃO tem conta, e a ambiguidade a deixa parada sem entender nada; no reset ela já acredita que
 * TEM, e vai olhar a caixa de entrada de qualquer jeito. Quem for "unificar" as duas rotas está
 * desfazendo uma decisão, não corrigindo um descuido.
 *
 * ## O e-mail não saiu ⇒ a linha volta ao que era (core/0031, #201)
 *
 * O token novo precisa existir antes do envio (o link vai no e-mail), então a rotação acontece antes. Se o teto por
 * destino segurar (`"throttle"`), o Redis estiver fora ou o SMTP recusar, o `desfazer` devolve o token e o prazo de
 * antes: o link que está na caixa da pessoa volta a valer. Até a 0031, três cliques numa queda do Redis matavam o link
 * e gastavam o teto — a conta ficava sem link até a linha vencer. Com isso, "pedir de novo mata o anterior" vale só
 * quando o e-mail novo sai; nunca há dois válidos, só muda qual vale (o reenvio decidiu igual). O `envios` volta só
 * quando o destino não foi gasto (ver o `desfazer`). Roda depois da resposta, então não é oráculo. Resíduo: o processo
 * morrer entre a rotação e o desfazer (#202).
 */
@injectable()
export class SolicitarRedefinicaoSenhaService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EnviarEmailService) private readonly email: EnviarEmailService
  ) {}

  async execute(emailBruto: string): Promise<void> {
    const email = emailBruto.trim().toLowerCase();
    tarefasRedefinicao.disparar(() => this.processar(email), (e) => semDestino(e, email));
  }

  /** O trabalho do pedido, depois da resposta. Nada daqui pode mudar o que o chamador já recebeu. */
  private async processar(email: string): Promise<void> {
    const agora = new Date();

    // (1) Limpeza oportunista, o primeiro passo de todo pedido aceito. Até a 0029 ela ficava ANTES do desvio para que
    // o ramo "sem conta" também a pagasse (ajuste A5 da 0006); com a tarefa inteira depois da resposta, a posição não
    // esconde mais tempo nenhum, mas a limpeza continua precisando rodar — e roda aqui, a cada pedido.
    await this.prisma.tokenRedefinicaoSenha.deleteMany({ where: { expiraEm: { lt: agora } } });

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, nome: true, tenantId: true }
    });

    // (2) Sem conta: sai em silêncio. Nada gravado, nada enviado, e nenhum e-mail explicativo
    // para endereços sem conta — isso custaria reputação de remetente num domínio que ainda
    // não tem SPF/DKIM próprio (#24 do roadmap).
    if (!user) {
      return;
    }

    // `tokenHash` e `expiraEm` são o estado que o desfazer devolve. ⚠️ Sem o `tokenHash` no `select`, ele chega
    // `undefined` ao `where` da rotação — e o Prisma IGNORA filtro `undefined`: a guarda some em silêncio, com os testes
    // verdes. O `core/auth/redefinicaoTeto.gate.spec.ts` trava o `select`.
    const existente = await this.prisma.tokenRedefinicaoSenha.findUnique({
      where: { userId: user.id },
      select: { tokenHash: true, expiraEm: true, envios: true, ultimoEnvioEm: true }
    });

    // Atalho: barrado pelo intervalo ou pelo teto sai sem escrita nenhuma. A VERDADE é a condição da rotação abaixo —
    // isto aqui só poupa a escrita sob abuso.
    if (existente) {
      const desdeUltimo = (agora.getTime() - existente.ultimoEnvioEm.getTime()) / 1000;
      if (desdeUltimo < SEGUNDOS_ENTRE_ENVIOS || existente.envios >= MAX_ENVIOS_REDEFINICAO) {
        return;
      }
    }

    const token = gerarToken();
    const tokenHashNovo = hashToken(token);
    const expiraEm = new Date(agora.getTime() + HORAS_VALIDADE_REDEFINICAO * 60 * 60 * 1000);
    const antes: EstadoAnterior | null = existente
      ? { tokenHash: existente.tokenHash, expiraEm: existente.expiraEm }
      : null;

    // Pedir de novo SOBRESCREVE o token anterior — dois links válidos ao mesmo tempo seriam
    // duas credenciais para a mesma conta, sem ganho nenhum. Mas `envios` é INCREMENTADO,
    // nunca recriado: era exatamente aí que o teto da 0006 virava decorativo (achado A1).
    //
    // ⚠️ E o teto por conta é conferido ANTES do envio. Invertida, a ordem faria requisições já
    // barradas consumirem o contador por DESTINO da vítima no Redis — ou seja, o atacante gastaria
    // o orçamento dela com requisições que nem mandam e-mail. A inversão é uma refatoração
    // plausível; por isso está escrito.
    //
    // Teto e intervalo DENTRO da escrita (core/0031, #204). Até a 0031 eles eram conferidos só em JS sobre a leitura e
    // o `upsert` não os repetia: dois pedidos simultâneos para a mesma conta (de redes diferentes) liam o mesmo estado e
    // gravavam os dois — dois e-mails, `envios` além do teto. Agora o segundo `UPDATE` espera a trava da linha, o
    // Postgres reavalia o `WHERE` sobre a versão nova e o `tokenHash` já mudou: `count: 0`. Erro do banco sobe ao log
    // `falha` do mecanismo.
    if (antes) {
      const { count } = await this.prisma.tokenRedefinicaoSenha.updateMany({
        where: {
          userId: user.id,
          tokenHash: antes.tokenHash,
          envios: { lt: MAX_ENVIOS_REDEFINICAO },
          ultimoEnvioEm: { lte: new Date(agora.getTime() - SEGUNDOS_ENTRE_ENVIOS * 1000) }
        },
        data: { tokenHash: tokenHashNovo, expiraEm, envios: { increment: 1 }, ultimoEnvioEm: agora }
      });
      if (count === 0) return;
    } else {
      try {
        await this.prisma.tokenRedefinicaoSenha.create({
          data: {
            userId: user.id,
            tenantId: user.tenantId, // INVARIANTE 1: do servidor, nunca do corpo da requisição
            tokenHash: tokenHashNovo,
            expiraEm,
            envios: 1,
            ultimoEnvioEm: agora
          }
        });
      } catch (e) {
        // Outro pedido criou a linha entre a leitura e aqui: ele envia, este sai em silêncio (#204).
        if (ehLinhaJaCriada(e)) return;
        throw e;
      }
    }

    // (3) Envio DISPARADO, não aguardado, e fora da vaga do freio (core/0029, D4). A tarefa contada é só de banco: o
    // envio (centenas de milissegundos) seguraria a vaga por um tempo que depende de a conta existir, e um freio cuja
    // ocupação depende do segredo vira oráculo. ⚠️ Por isso o desfazer também fica aqui dentro: aguardar o envio para
    // decidir o desfazer (a forma do cadastro) reabre esse oráculo — o `redefinicaoTeto.gate.spec.ts` trava.
    //
    // O primeiro `.catch` envolve só o envio; um desfazer que falha é logado uma vez, sem segunda tentativa. O log vai
    // sem o destino: é dado pessoal, e nunca o objeto do erro — o `cause` do ioredis leva a chave com o e-mail
    // (core/0026, D6a).
    tarefasRedefinicao.acompanhar(
      Promise.resolve()
        .then(() =>
          this.email.execute(
            email,
            montarEmailRedefinicaoSenha({
              nome: user.nome,
              link: `${env.APP_PAINEL_URL}/redefinir-senha?token=${encodeURIComponent(token)}`
            })
          )
        )
        .then(
          (resultado) =>
            resultado === "throttle" ? this.desfazer(user.id, tokenHashNovo, antes, false) : undefined,
          async (e) => {
            console.warn("[senha:redefinicao] falha no envio", semDestino(e, email));
            await this.desfazer(user.id, tokenHashNovo, antes, !(e instanceof RedisIndisponivel));
          }
        )
        .catch((e) => console.warn("[senha:redefinicao] falha ao desfazer", semDestino(e, email)))
    );
  }

  /**
   * O e-mail não saiu: a linha volta ao que era — só se ainda estiver com o token deste pedido (core/0031, #201).
   *
   * `destinoGasto` diz se o envio chegou a contar o teto por destino e chamar o canal. O `EnviarEmailService` faz o
   * `INCR` antes do canal: `"throttle"` (a janela já estava cheia, e o `INCR` além do teto não a renova) e
   * `RedisIndisponivel` (o `INCR` não respondeu) não gastam; qualquer outro erro veio do canal — e o SMTP pode ter
   * entregado antes de lançar. Erro desconhecido conta como gasto: nunca devolver `envios` sem saber.
   *
   * - Não gasto: devolve token, prazo e `envios`; no ramo de criação, apaga a linha.
   * - Gasto: devolve token e prazo, mas o `envios` fica somado — senão o teto por conta (3) deixaria de limitar o gasto
   *   do orçamento por destino (5) numa queda do SMTP. No ramo de criação a linha fica: não há link anterior a devolver,
   *   e o novo pode ter chegado.
   *
   * O `ultimoEnvioEm` não volta (como no reenvio): o intervalo continua freando cliques em laço.
   */
  private async desfazer(
    userId: string,
    tokenHashNovo: string,
    antes: EstadoAnterior | null,
    destinoGasto: boolean
  ): Promise<void> {
    if (antes) {
      await this.prisma.tokenRedefinicaoSenha.updateMany({
        where: { userId, tokenHash: tokenHashNovo },
        data: {
          tokenHash: antes.tokenHash,
          expiraEm: antes.expiraEm,
          ...(destinoGasto ? {} : { envios: { decrement: 1 } })
        }
      });
    } else if (!destinoGasto) {
      await this.prisma.tokenRedefinicaoSenha.deleteMany({ where: { userId, tokenHash: tokenHashNovo } });
    }
  }
}

/**
 * `P2002` no `userId`: outro pedido criou a linha da conta primeiro. Pelo código e pelo alvo, sem `instanceof` (num
 * monorepo com pnpm ele depende da cópia do `@prisma/client`; ver `AplicarAssinaturaStripeService.ts`). O alvo vem como
 * array de colunas no Postgres; a string cobre o nome do índice. Um `P2002` em `tokenHash` não é isto e vai ao log.
 */
function ehLinhaJaCriada(erro: unknown): boolean {
  if (typeof erro !== "object" || erro === null) return false;
  const e = erro as { code?: unknown; meta?: { target?: unknown } };
  if (e.code !== "P2002") return false;
  const alvo = e.meta?.target;
  return Array.isArray(alvo) ? alvo.includes("userId") : String(alvo ?? "").includes("userId");
}
