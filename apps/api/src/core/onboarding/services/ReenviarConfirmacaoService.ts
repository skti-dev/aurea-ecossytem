import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import {
  HORAS_VALIDADE_CONFIRMACAO,
  MAX_ENVIOS_CONFIRMACAO,
  SEGUNDOS_ENTRE_ENVIOS
} from "@aurea/contracts";
import { env } from "../../../env";
import { EnviarEmailService } from "../../../shared/infra/email/EnviarEmailService";
import { semDestino } from "../../../shared/infra/email/semDestino";
import { montarEmailConfirmacao } from "../emails/montarEmailConfirmacao";
import { gerarToken, hashToken } from "../../../shared/infra/tokens/tokenOpaco";
import {
  ADMISSOES_POR_SEGUNDO,
  CONCORRENCIA_POS_RESPOSTA,
  TarefasPosResposta
} from "../../../shared/infra/posResposta/tarefasPosResposta";
import { RedisIndisponivel } from "../../../shared/infra/redis/conexaoRedis";

/** O trabalho dos reenvios, depois da resposta (core/0029, D4). Exportado para os testes esperarem. */
export const tarefasReenvio = new TarefasPosResposta({
  admissoesPorSegundo: ADMISSOES_POR_SEGUNDO,
  concorrencia: CONCORRENCIA_POS_RESPOSTA,
  rotulo: "cadastro:reenvio"
});

/** O pendente como estava antes do reenvio — o que o desfazer devolve. */
interface EstadoAnterior {
  tokenHash: string;
  expiraEm: Date;
}

/**
 * Reenvio do link de confirmação (0006).
 *
 * INVARIANTE 3 — **esta rota nunca diferencia desfechos**. Sempre 202, sempre o mesmo corpo,
 * exista ou não cadastro pendente para o endereço, esteja ou não dentro dos limites.
 *
 * Note a assimetria proposital com o `POST /onboarding`: lá o `409 EMAIL_IN_USE` é
 * deliberado (decisão do Augusto, critério E27 — clareza vale mais no caso comum de quem
 * esqueceu que já tinha conta). Aqui não há esse caso comum: quem pede reenvio já sabe que se
 * cadastrou. Como não existe usabilidade a ganhar diferenciando, a rota não diferencia — e
 * por isso ela devolve `void`, não um resultado que alguém possa vazar na resposta por
 * descuido.
 *
 * Nenhum `AppError` sai daqui: um 429 já seria a diferença que a rota existe para não ter.
 *
 * ## Nada roda antes da resposta (core/0026, #177; core/0029, #199)
 *
 * Até a 0026 o envio era aguardado: com o Redis fora, o teto por destino respondia `503` só para quem tinha cadastro
 * pendente, e o SMTP fazia o caminho com pendente demorar centenas de milissegundos. A 0026 tirou o envio da resposta,
 * mas a rotação do token ainda era aguardada antes dela — só com pendente elegível (~2,9 ms contra ~1,3 ms): o relógio
 * contava que o e-mail tinha cadastro pendente, o que a 0027 quis esconder no `POST /onboarding`. Agora o `execute` só
 * normaliza o e-mail e entrega o trabalho inteiro (leitura, limites, rotação) ao `tarefasReenvio`, que o roda depois da
 * escrita da resposta; o envio e o desfazer saem dela por `acompanhar`, fora da vaga do freio (D4 da 0029).
 *
 * ⚠️ Quem pôr um `await` (ou qualquer chamada) antes do `disparar` reabre o oráculo — e o caminho feliz continua verde.
 * Quem pega é o `core/posResposta.gate.spec.ts` e o teste de ordem do reenvio em `onboarding.http.spec.ts`.
 *
 * ## O e-mail não saiu ⇒ o pendente volta ao que era
 *
 * O token novo precisa existir antes do envio (o link vai no e-mail), então a rotação acontece antes. Se o envio falhar
 * ou o teto por destino o segurar (`"throttle"`), o desfazer devolve o token e o prazo de antes: o link anterior, que
 * está na caixa da pessoa, volta a valer. Sem isso, numa queda do Redis cada clique em "reenviar" gastava um dos
 * envios e matava o link — e a pessoa ficava presa até o pendente vencer. A contagem de envios volta só quando o
 * destino não foi gasto (`"throttle"`, `RedisIndisponivel`; core/0032, #208): numa queda do SMTP ela fica somada, e o
 * teto do pendente continua limitando o gasto do orçamento por destino. O desfazer só pega a linha pelo token NOVO: um
 * recadastro ou reenvio que veio depois não é desfeito.
 * Roda depois da resposta, então não é oráculo. Resíduo: o processo morrer entre a rotação e o desfazer (#202).
 */
@injectable()
export class ReenviarConfirmacaoService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EnviarEmailService) private readonly email: EnviarEmailService
  ) {}

  async execute(email: string): Promise<void> {
    const emailNormalizado = email.trim().toLowerCase();
    tarefasReenvio.disparar(() => this.processar(emailNormalizado), (e) => semDestino(e, emailNormalizado));
  }

  /** O trabalho do pedido, depois da resposta. Nada daqui pode mudar o que o chamador já recebeu. */
  private async processar(emailNormalizado: string): Promise<void> {
    const agora = new Date();

    // `tokenHash` e `expiraEm` são o estado que o desfazer devolve. ⚠️ Sem o `tokenHash` no `select`, ele chega
    // `undefined` ao `where` da rotação — e o Prisma IGNORA filtro `undefined`: a guarda some em silêncio, com os testes
    // verdes. O `core/onboarding/pendenteTeto.gate.spec.ts` trava o `select`.
    const pendente = await this.prisma.cadastroPendente.findUnique({
      where: { email: emailNormalizado },
      select: { id: true, tokenHash: true, expiraEm: true, envios: true, ultimoEnvioEm: true }
    });

    // Sem cadastro pendente, vencido, cedo demais ou acima do teto: todos saem por aqui, em
    // silêncio. O chamador já respondeu 202, igual para todos. Atalho: a VERDADE é a condição da rotação abaixo.
    if (
      !pendente ||
      pendente.expiraEm.getTime() <= agora.getTime() ||
      (agora.getTime() - pendente.ultimoEnvioEm.getTime()) / 1000 < SEGUNDOS_ENTRE_ENVIOS ||
      pendente.envios >= MAX_ENVIOS_CONFIRMACAO
    ) {
      return;
    }

    // Token NOVO a cada reenvio, e o anterior morre junto: dois links válidos ao mesmo tempo
    // seriam duas credenciais vivas para a mesma conta, sem ganho nenhum.
    //
    // Condicional ao token LIDO (core/0026): dois reenvios simultâneos não rotacionam duas vezes, e um pendente que
    // sumiu no meio (confirmação concorrente) dá `count: 0` em vez de `P2025` — um 500 só para quem tem pendente.
    //
    // Prazo, teto e intervalo também DENTRO da escrita (core/0032, #194). O token lido sozinho não basta: o desfazer
    // de um reenvio anterior DEVOLVE o token antigo, e um pedido que leu antes daquela rotação o acharia de volta e
    // passaria — furando o intervalo e, com o destino gasto, o teto (o ABA pelo desfazer). O `ultimoEnvioEm`, que o
    // desfazer não devolve, segura esse pedido aqui.
    const antes: EstadoAnterior = { tokenHash: pendente.tokenHash, expiraEm: pendente.expiraEm };
    const token = gerarToken();
    const tokenHashNovo = hashToken(token);
    let rotacionou: number;
    try {
      ({ count: rotacionou } = await this.prisma.cadastroPendente.updateMany({
        where: {
          id: pendente.id,
          tokenHash: antes.tokenHash,
          expiraEm: { gt: agora },
          envios: { lt: MAX_ENVIOS_CONFIRMACAO },
          ultimoEnvioEm: { lte: new Date(agora.getTime() - SEGUNDOS_ENTRE_ENVIOS * 1000) }
        },
        data: {
          tokenHash: tokenHashNovo,
          expiraEm: new Date(agora.getTime() + HORAS_VALIDADE_CONFIRMACAO * 60 * 60 * 1000),
          envios: { increment: 1 },
          ultimoEnvioEm: agora
        }
      }));
    } catch (e) {
      console.warn("[cadastro:reenvio] falha ao rotacionar", semDestino(e, emailNormalizado));
      return;
    }
    if (rotacionou === 0) return;

    // O envio e o desfazer, fora da vaga do freio (core/0029, D4): a tarefa contada é só de banco. O envio seguraria a
    // vaga por um tempo que só existe com pendente elegível, e um freio cuja ocupação depende do segredo vira oráculo.
    // O primeiro `.catch` envolve só o envio: um desfazer que falha é logado uma vez, sem segunda tentativa (C13).
    tarefasReenvio.acompanhar(
      Promise.resolve()
        .then(() =>
          this.email.execute(
            emailNormalizado,
            // Só o link (core/0027, D9): o nome e o estabelecimento do pendente foram escritos por quem fez o cadastro.
            montarEmailConfirmacao({
              link: `${env.APP_PAINEL_URL}/confirmar-cadastro?token=${encodeURIComponent(token)}`
            })
          )
        )
        .then(
          (resultado) =>
            resultado === "throttle" ? this.desfazer(pendente.id, tokenHashNovo, antes, false) : undefined,
          async (e) => {
            // Sem o destino no log (D6a): nunca o objeto do erro, cujo `cause` pode levar a chave com o e-mail.
            console.warn("[cadastro:reenvio] falha no envio", semDestino(e, emailNormalizado));
            await this.desfazer(pendente.id, tokenHashNovo, antes, !(e instanceof RedisIndisponivel));
          }
        )
        .catch((e) => console.warn("[cadastro:reenvio] falha ao desfazer", semDestino(e, emailNormalizado)))
    );
  }

  /**
   * Devolve o pendente ao token e ao prazo de antes — só se ele ainda estiver com o token deste reenvio.
   *
   * `destinoGasto` diz se o envio chegou a contar o teto por destino e chamar o canal (core/0032, #208; a mesma
   * distinção da 0031). O `EnviarEmailService` faz o `INCR` antes do canal: `"throttle"` e `RedisIndisponivel` não
   * gastam; qualquer outro erro veio do canal (o SMTP pode ter entregado antes de lançar) ou é desconhecido — e conta
   * como gasto: nunca devolver `envios` sem saber. Gasto, o `envios` fica somado: senão o teto do pendente deixaria de
   * limitar o gasto do orçamento por destino numa queda do SMTP.
   */
  private async desfazer(
    id: string,
    tokenHashNovo: string,
    antes: EstadoAnterior,
    destinoGasto: boolean
  ): Promise<void> {
    await this.prisma.cadastroPendente.updateMany({
      where: { id, tokenHash: tokenHashNovo },
      data: {
        tokenHash: antes.tokenHash,
        expiraEm: antes.expiraEm,
        ...(destinoGasto ? {} : { envios: { decrement: 1 } })
      }
    });
  }
}
