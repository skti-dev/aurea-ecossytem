import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import {
  HORAS_VALIDADE_CONFIRMACAO,
  MAX_ENVIOS_CONFIRMACAO,
  SEGUNDOS_ENTRE_ENVIOS
} from "@aurea/contracts";
import { env } from "../../../env";
import { AppError } from "../../../shared/errors/AppError";
import { EnviarEmailService } from "../../../shared/infra/email/EnviarEmailService";
import { semDestino } from "../../../shared/infra/email/semDestino";
import { RedisIndisponivel } from "../../../shared/infra/redis/conexaoRedis";
import { montarEmailConfirmacao } from "../emails/montarEmailConfirmacao";
import { gerarToken, hashToken } from "../../../shared/infra/tokens/tokenOpaco";
import { senhas } from "../../../shared/infra/cripto/senha";
import { TAMANHO_POOL_SENHA } from "../../../shared/infra/cripto/poolBcrypt";
import {
  CONCORRENCIA_POS_RESPOSTA,
  TarefasPosResposta
} from "../../../shared/infra/posResposta/tarefasPosResposta";

/** O pendente como estava antes da sobrescrita — o que o desfazer devolve. */
interface EstadoAnterior {
  nomeEstabelecimento: string;
  nome: string;
  senhaHash: string;
  tokenHash: string;
  expiraEm: Date;
}

interface Entrada {
  nomeEstabelecimento: string;
  nome: string;
  email: string;
  senha: string;
}

/**
 * Admissões do cadastro por segundo, por processo (core/0033, G1 do `invariantes-guard`). Abaixo da vazão garantida ao
 * fundo no pool de senha (≥ ~3,4/s por worker, 1 de cada 4 hashes com a interativa cheia): cada tarefa aguarda um hash
 * de fundo, então admitindo acima disso a fila do `tarefasCadastro` cresceria pelo tempo de um ataque — cada closure
 * com uma senha em claro — até o OOM. Constante sem segredo: o descarte só conta chegadas. Cadastro legítimo fica muito
 * abaixo disto; quem for descartado recebe o mesmo `202` e usa o reenvio.
 */
export const ADMISSOES_CADASTRO_POR_SEGUNDO = 2 * TAMANHO_POOL_SENHA;

/**
 * O trabalho dos cadastros, depois da resposta (core/0033, #205: o mecanismo da core/0029). Exportado para os testes.
 *
 * Até a 0033 o freio era um `Set` de 32 vagas que descartava pela OCUPAÇÃO — e a tarefa segurava a vaga pelo bcrypt E
 * pelo envio, cuja duração dependia de haver pendente nos limites: o e-mail de um canário contava o segredo da vítima.
 * Aqui o descarte depende só das chegadas, a fila não tem teto, e o envio sai da vaga.
 */
export const tarefasCadastro = new TarefasPosResposta({
  admissoesPorSegundo: ADMISSOES_CADASTRO_POR_SEGUNDO,
  concorrencia: CONCORRENCIA_POS_RESPOSTA,
  rotulo: "cadastro:inicio"
});

/**
 * Passo 1 do cadastro (0006): grava o **cadastro pendente** e manda o link de confirmação.
 *
 * ⚠️ Esta rota NÃO cria nada no domínio. Nenhum `Tenant`, `User` ou `Subscription` nasce aqui — quem faz isso é o
 * `ConfirmarCadastroService`, depois da prova de posse da caixa de entrada E da senha do cadastro (core/0027). Em
 * relação à invariante 2, isso deixa esta rota ainda mais longe do portão: ela não cria entitlement nenhum.
 *
 * ## A resposta só depende do 409 (core/0027, #188)
 *
 * Até a 0027, com cadastro pendente vivo, esta rota respondia `429 AGUARDE_PARA_REENVIAR` (menos de 60 s) ou `429
 * LIMITE_DE_ENVIOS` (teto de envios) — e `202` sem pendente. O comentário chamava o 429 de "honesto" pensando em quem
 * acabou de agir, mas quem manda o POST pode ser qualquer um: a resposta contava a um terceiro que alguém tinha tentado
 * se cadastrar com aquele e-mail.
 *
 * Agora a única coisa ANTES da resposta é a leitura do `User` (o 409). Tudo o mais — hash da senha, limpeza dos
 * vencidos, leitura do pendente, limites, escrita, envio e o desfazer — roda no `tarefasCadastro`, depois da escrita da
 * resposta (o mecanismo do reenvio e do esqueci-senha, core/0029; desde a core/0033). Assim não sobra diferença de status, corpo nem TEMPO entre
 * "sem pendente", "pendente nos limites" e "pendente fora dos limites", e nada do que pode falhar depois — Redis fora
 * ou pendurado no teto por destino, banco fora, `P2002` de dois POSTs simultâneos — alcança a resposta. Nos limites, o
 * pedido sai em silêncio: não grava e não envia.
 *
 * ⚠️ Quem "consertar" isto pondo um `await` de volta antes da resposta reabre o oráculo — e o caminho feliz continua
 * verde. Os testes que pegam são os do #188 em `onboarding.http.spec.ts` (Redis fora, banco falhando, `P2002`, limites).
 *
 * INVARIANTE 3 (endurecimento), na ordem em que o trabalho executa:
 * 1. e-mail já cadastrado ⇒ **409**, sem gravar e sem enviar (decisão do Augusto de manter a mensagem clara da 0002 —
 *    a 0006 registra o custo em enumeração no critério E27);
 * 2. limites por cadastro (intervalo e teto de envios) — camada, e silenciosa;
 * 3. teto por DESTINO no `EnviarEmailService` — a defesa real contra e-mail-bombing;
 * 4. só então a rede é tocada.
 *
 * ## O e-mail não saiu ⇒ o pendente volta ao que era
 *
 * O token novo precisa existir antes do envio, então a escrita vem antes. Se o envio falhar ou o teto por destino o
 * segurar (`"throttle"`), o desfazer — só na linha que ainda estiver com o token DESTE pedido e com o mesmo `id` —
 * apaga a linha que este pedido criou, ou devolve à linha sobrescrita a senha, o nome, o estabelecimento, o token e o
 * prazo de antes; a contagem de envios volta só quando o destino não foi gasto (core/0032, ver o `desfazer`). Efeito que importa: uma sobrescrita cujo e-mail o teto por destino segurou NÃO fica —
 * quem gasta o orçamento de envios da vítima não troca o cadastro dela em silêncio.
 *
 * ⚠️ Este serviço **não recebe plano nenhum**, e é assim de propósito (emenda de 2026-08-18). Esta é uma rota
 * **anônima**: qualquer plano que entre por aqui é plano declarado por quem ainda não provou ser ninguém.
 */
@injectable()
export class IniciarCadastroService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(EnviarEmailService) private readonly email: EnviarEmailService
  ) {}

  async execute(entrada: Entrada): Promise<{ email: string }> {
    const emailNormalizado = entrada.email.trim().toLowerCase();

    // (1) E-mail já tem conta ⇒ 409 claro, sem efeito colateral nenhum. Mantido da 0002. É a ÚNICA leitura antes da
    // resposta, e não depende de cadastro pendente.
    const jaCadastrado = await this.prisma.user.findUnique({
      where: { email: emailNormalizado },
      select: { id: true }
    });
    if (jaCadastrado) {
      throw new AppError("Este e-mail já está em uso.", 409, "EMAIL_IN_USE");
    }
    // Sem o destino no log (D6a da 0026): nunca o objeto do erro, cujo `cause` pode levar o e-mail.
    tarefasCadastro.disparar(() => this.processar(emailNormalizado, entrada), (e) => semDestino(e, emailNormalizado));
    return { email: emailNormalizado };
  }

  /**
   * O trabalho do pedido, depois da resposta. Nada daqui pode mudar o que o chamador já recebeu.
   *
   * O hash é o PRIMEIRO passo, em todo ramo — antes da limpeza, da leitura do pendente e dos limites (core/0033, E11; o
   * molde do login da 0028). A tarefa contada custa o mesmo com e sem pendente, nos limites ou fora deles; sobra só a
   * diferença de banco (ms), o resíduo que a 0029 aceitou no reenvio. Fora dos limites, o hash é descartado.
   */
  private async processar(
    emailNormalizado: string,
    { nomeEstabelecimento, nome, senha }: Entrada
  ): Promise<void> {
    const senhaHash = await senhas.gerarHash(senha, "fundo");
    const agora = new Date();

    // (2) Limpeza oportunista: sem job novo, e o índice por `expiraEm` a torna barata. Roda antes da escrita porque
    // um pendente vencido não pode segurar o `email @unique`.
    await this.prisma.cadastroPendente.deleteMany({ where: { expiraEm: { lt: agora } } });

    const existente = await this.prisma.cadastroPendente.findUnique({
      where: { email: emailNormalizado },
      select: {
        id: true,
        nome: true,
        nomeEstabelecimento: true,
        senhaHash: true,
        tokenHash: true,
        expiraEm: true,
        envios: true,
        ultimoEnvioEm: true
      }
    });

    // Limites do cadastro: em SILÊNCIO (#188). Quem acabou de receber um e-mail tem o link dele valendo; quem precisa
    // mudar alguma coisa descarta o cadastro por esse link e refaz (core/0027, D8).
    if (existente) {
      const desdeUltimo = (agora.getTime() - existente.ultimoEnvioEm.getTime()) / 1000;
      if (desdeUltimo < SEGUNDOS_ENTRE_ENVIOS || existente.envios >= MAX_ENVIOS_CONFIRMACAO) {
        return;
      }
    }

    const token = gerarToken();
    const tokenHashNovo = hashToken(token);
    const dados = {
      nomeEstabelecimento: nomeEstabelecimento.trim(),
      nome: nome.trim(),
      senhaHash,
      tokenHash: tokenHashNovo,
      expiraEm: new Date(agora.getTime() + HORAS_VALIDADE_CONFIRMACAO * 60 * 60 * 1000)
    };

    // `antes` é o estado que o desfazer devolve; `null` quando este pedido CRIA a linha.
    let id: string;
    let antes: EstadoAnterior | null;
    if (!existente) {
      try {
        ({ id } = await this.prisma.cadastroPendente.create({
          // `ultimoEnvioEm` explícito (core/0032, G4): o intervalo usa o mesmo relógio que o `where` da sobrescrita.
          data: { email: emailNormalizado, ...dados, ultimoEnvioEm: agora },
          select: { id: true }
        }));
      } catch (e) {
        // Dois pedidos simultâneos para o mesmo endereço: um vence, o outro sai em silêncio.
        if (ehPendenteJaCriado(e)) return;
        throw e;
      }
      antes = null;
    } else {
      // Recadastro SOBRESCREVE o pendente e invalida o token anterior — é o que deixa quem errou o nome refazer. Mas
      // `envios` é INCREMENTADO, nunca recriado: era aí que o teto virava decorativo (achado A1 do guard da 0006).
      //
      // Condicional ao token LIDO (molde da rotação do reenvio): dois pedidos simultâneos não se atropelam, e um
      // pendente que sumiu no meio (confirmação ou descarte) dá `count: 0` — nada a escrever, nada a desfazer.
      //
      // Teto e intervalo também DENTRO da escrita (core/0032, #194). O token lido sozinho não basta: o desfazer de um
      // pedido anterior DEVOLVE o token antigo, e um pedido que leu antes daquela escrita (o hash alarga a janela) o
      // acharia de volta e passaria — furando o intervalo e, com o destino gasto, o teto (o ABA pelo desfazer). O
      // `ultimoEnvioEm`, que o desfazer não devolve, segura esse pedido aqui.
      const { count } = await this.prisma.cadastroPendente.updateMany({
        where: {
          id: existente.id,
          tokenHash: existente.tokenHash,
          envios: { lt: MAX_ENVIOS_CONFIRMACAO },
          ultimoEnvioEm: { lte: new Date(agora.getTime() - SEGUNDOS_ENTRE_ENVIOS * 1000) }
        },
        data: { ...dados, envios: { increment: 1 }, ultimoEnvioEm: agora }
      });
      if (count === 0) return;
      id = existente.id;
      antes = {
        nomeEstabelecimento: existente.nomeEstabelecimento,
        nome: existente.nome,
        senhaHash: existente.senhaHash,
        tokenHash: existente.tokenHash,
        expiraEm: existente.expiraEm
      };
    }

    // (3)+(4) Teto por destino e envio. O `EnviarEmailService` é o único ponto de envio do core justamente para que
    // ninguém contorne o teto por conveniência. Só o link vai no e-mail (core/0027, D9).
    //
    // FORA da tarefa contada (core/0033, E12; o encadeamento do reenvio): o envio não segura a vaga do freio — senão a
    // vaga ficaria presa por um tempo que só existe quando o pendente é elegível. O primeiro `.catch` envolve só o envio:
    // um desfazer que falha é logado uma vez, sem segunda tentativa.
    tarefasCadastro.acompanhar(
      Promise.resolve()
        .then(() =>
          this.email.execute(
            emailNormalizado,
            montarEmailConfirmacao({
              link: `${env.APP_PAINEL_URL}/confirmar-cadastro?token=${encodeURIComponent(token)}`
            })
          )
        )
        .then(
          (resultado) => (resultado === "throttle" ? this.desfazer(id, tokenHashNovo, antes, false) : undefined),
          async (e) => {
            console.warn("[cadastro:inicio] falha no envio", semDestino(e, emailNormalizado));
            await this.desfazer(id, tokenHashNovo, antes, !(e instanceof RedisIndisponivel));
          }
        )
        .catch((e) => console.warn("[cadastro:inicio] falha ao desfazer", semDestino(e, emailNormalizado)))
    );
  }

  /**
   * O e-mail não saiu: o pendente volta ao que era — só se ainda estiver com o `id` e o token DESTE pedido.
   *
   * - Sobrescrita: volta nome, estabelecimento, senha, token e prazo. A senha volta JUNTO do token: o link que está na
   *   caixa da pessoa só confirma com a senha dela (core/0027). O `envios` volta só se o destino não foi gasto
   *   (`destinoGasto`, core/0032, #208: a mesma distinção da 0031 — `"throttle"` e `RedisIndisponivel` não gastam;
   *   qualquer outro erro, inclusive desconhecido, gasta). Gasto, ele fica somado: senão o teto do pendente deixaria
   *   de limitar o gasto do orçamento por destino numa queda do SMTP.
   * - Criação: a linha é apagada SEMPRE, gasto ou não. ⚠️ Diferente da 0031 de propósito (C1 do `invariantes-guard` da
   *   0032): aqui o token vale 24 h e o teto é 5. Mantida com o destino gasto, uma linha cujo link nunca saiu somaria
   *   `envios` a cada POST numa queda do SMTP e travaria o pendente por 24 h sem link nenhum para descartar. Apagada,
   *   todo token que fica na linha saiu como `"enviada"` para aquela caixa — quem está no teto tem o link.
   *
   * O `ultimoEnvioEm` não volta: o intervalo continua freando pedidos em laço e segura o ABA (#194).
   */
  private async desfazer(
    id: string,
    tokenHashNovo: string,
    antes: EstadoAnterior | null,
    destinoGasto: boolean
  ): Promise<void> {
    if (antes) {
      await this.prisma.cadastroPendente.updateMany({
        where: { id, tokenHash: tokenHashNovo },
        data: {
          nomeEstabelecimento: antes.nomeEstabelecimento,
          nome: antes.nome,
          senhaHash: antes.senhaHash,
          tokenHash: antes.tokenHash,
          expiraEm: antes.expiraEm,
          ...(destinoGasto ? {} : { envios: { decrement: 1 } })
        }
      });
    } else {
      await this.prisma.cadastroPendente.deleteMany({ where: { id, tokenHash: tokenHashNovo } });
    }
  }
}

/**
 * `P2002` no `email`: outro POST criou o pendente primeiro (core/0032, como o `ehLinhaJaCriada` da 0031). Pelo código e
 * pelo alvo, sem `instanceof` (num monorepo com pnpm ele depende da cópia do `@prisma/client`). O alvo vem como array
 * de colunas no Postgres; a string cobre o nome do índice. Um `P2002` em `tokenHash` não é isto e vai ao log.
 */
function ehPendenteJaCriado(erro: unknown): boolean {
  if (typeof erro !== "object" || erro === null) return false;
  const e = erro as { code?: unknown; meta?: { target?: unknown } };
  if (e.code !== "P2002") return false;
  const alvo = e.meta?.target;
  return Array.isArray(alvo) ? alvo.includes("email") : String(alvo ?? "").includes("email");
}
