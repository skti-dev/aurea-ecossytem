import { inject, injectable } from "tsyringe";
import { env } from "../../../env";
import type { HoldStore } from "../contadores/HoldStore";
import type { CanalNotificacao, ConteudoNotificacao } from "./CanalNotificacao";

/** Desfecho de um envio (para log/teste). */
export type ResultadoEnvio = "enviada" | "throttle";

/**
 * Orçamento de envios por destino: o prefixo da chave no Redis e o teto na janela
 * (`NOTIF_DESTINO_JANELA_MS`). `limite` é função para ler o `env` na hora do envio, como antes.
 */
export interface OrcamentoEnvio {
  /** Rótulo do log de throttle (sem o destino). */
  rotulo: string;
  prefixo: string;
  limite: () => number;
}

/** O orçamento dos e-mails do core (cadastro, redefinição de senha). O padrão. */
export const ORCAMENTO_CORE: OrcamentoEnvio = {
  rotulo: "email:core",
  prefixo: "email:core:destino:",
  limite: () => env.NOTIF_DESTINO_LIMITE
};

/** O orçamento do código de acesso do consumidor (agendamento/0023), separado do core. */
export const ORCAMENTO_CODIGO_CONSUMIDOR: OrcamentoEnvio = {
  rotulo: "email:consumidor",
  prefixo: "email:consumidor:destino:",
  limite: () => env.CONSUMIDOR_CODIGO_DESTINO_LIMITE
};

/**
 * O orçamento do aviso "sua senha foi alterada" (core/0021, #42), separado do core.
 *
 * Mesmo teto numérico do core, CHAVE separada. No orçamento do core o aviso dividiria a caixa com
 * o pedido de redefinição, que QUALQUER UM dispara para um endereço conhecido: o invasor que sabe
 * a senha poderia gastar o orçamento da vítima antes de trocá-la e calar o aviso. Separado, só uma
 * troca de senha real consome este — e cada troca real merece o seu aviso.
 */
export const ORCAMENTO_AVISO_SENHA: OrcamentoEnvio = {
  rotulo: "email:aviso-senha",
  prefixo: "email:aviso-senha:destino:",
  limite: () => env.NOTIF_DESTINO_LIMITE
};

/**
 * O orçamento dos avisos de CONTA ao dono (core/0035): suspensão e reativação. Separado pelo mesmo motivo
 * do `ORCAMENTO_AVISO_SENHA` — quem gasta o orçamento do core com pedidos de redefinição não pode calar o
 * aviso de que o estabelecimento saiu do ar. Só a alavanca do admin consome este.
 */
export const ORCAMENTO_AVISO_CONTA: OrcamentoEnvio = {
  rotulo: "email:aviso-conta",
  prefixo: "email:aviso-conta:destino:",
  limite: () => env.NOTIF_DESTINO_LIMITE
};

/**
 * O orçamento dos ALERTAS À OPERAÇÃO (core/0035, D7). O destino é nosso e o freio real é o dedupe por
 * chave do `AlertarOperacaoService`; este teto é só a rede contra um laço. O excedente vira log (R-11).
 */
export const ORCAMENTO_ALERTA_OPERACAO: OrcamentoEnvio = {
  rotulo: "email:alerta-operacao",
  prefixo: "email:alerta-operacao:destino:",
  limite: () => 50
};

/**
 * Ponto ÚNICO de envio de e-mail do núcleo (0006), com o teto anti-abuso embutido.
 *
 * INVARIANTE 3 — este serviço existe por causa do **ajuste A1** do `invariantes-guard.md`,
 * que construiu o cenário: o teto de envios morava numa coluna do próprio cadastro pendente,
 * e `POST /onboarding` recria essa linha a cada requisição. Bastava repetir o cadastro em
 * laço para zerar o contador e entupir a caixa de entrada de qualquer endereço — com o
 * rate-limit por IP inútil contra quem rotaciona IP, coisa barata.
 *
 * A correção é onde o contador mora, não quanto ele conta: aqui a chave é o **endereço de
 * destino** e o contador é o Redis (INCR + TTL), fora do alcance de quem dispara o POST.
 *
 * Não é mecanismo novo: é exatamente o que `ProcessarNotificacaoService` já faz para as
 * notificações do agendamento ("teto por DESTINO — fecha e-mail-bombing da mesma vítima
 * across tenants"). Mesmas envs de propósito — é o mesmo teto e a mesma vítima, e duas
 * configurações para a mesma pergunta divergiriam.
 *
 * ⚠️ Nenhum serviço do core deve chamar `CanalNotificacao.enviar` direto. Quem contorna esta
 * classe contorna o teto, e o cenário do A1 volta pela porta nova.
 *
 * ⚠️ **Exceção ao "mesmo teto" (agendamento/0023, ajuste S2 do `invariantes-guard`):** o código de
 * acesso do consumidor tem ORÇAMENTO PRÓPRIO (`orcamento`). Com o orçamento compartilhado, pedir
 * códigos para o e-mail de um lojista, em estabelecimentos diferentes e sem conta nenhuma, calava
 * a redefinição de senha e o onboarding dele por uma hora, indefinidamente. Separados, um não
 * esvazia o outro.
 *
 * ⚠️ **Segunda exceção (core/0021, #42):** o aviso de senha alterada também tem orçamento próprio
 * (`ORCAMENTO_AVISO_SENHA`), para não poder ser calado por quem gasta o do core com pedidos de
 * redefinição. O pior caso por vítima passa a ser a **soma dos três tetos** (ajuste A4 do
 * `invariantes-guard` da 0021: uma conta anterior à 0006 cadastrada com o e-mail de outra pessoa
 * pode trocar a senha em laço e mandar avisos até o teto da janela).
 */
@injectable()
export class EnviarEmailService {
  constructor(
    @inject("CanalNotificacao") private readonly canal: CanalNotificacao,
    @inject("HoldStore") private readonly contadores: HoldStore
  ) {}

  /**
   * Envia respeitando o teto por destino. Devolve `"throttle"` (sem enviar) quando o
   * endereço já recebeu demais na janela.
   *
   * Falha de entrega **propaga** — quem chama decide o que dizer ao usuário. Diferente do
   * agendamento, aqui não há fila com retentativa: o caminho de recuperação é o reenvio
   * pedido pela pessoa, que é honesto e não custa infraestrutura nova.
   */
  async execute(
    destino: string,
    conteudo: ConteudoNotificacao,
    orcamento: OrcamentoEnvio = ORCAMENTO_CORE
  ): Promise<ResultadoEnvio> {
    // Normaliza para que "A@X.com" e "a@x.com" não sejam dois orçamentos de envio distintos —
    // senão o teto cai variando a caixa das letras, e é o primeiro contorno que alguém tenta.
    const chave = `${orcamento.prefixo}${destino.trim().toLowerCase()}`;
    const limite = orcamento.limite();

    const n = await this.contadores.incrementarPorIp(chave, env.NOTIF_DESTINO_JANELA_MS);
    if (n > limite) {
      // Sem o destino no log: é dado pessoal, e a contagem já diz o que precisamos saber.
      console.warn(`[${orcamento.rotulo}:throttle] envios=${n} limite=${limite}`);
      return "throttle";
    }

    await this.canal.enviar(destino, conteudo);
    return "enviada";
  }
}
