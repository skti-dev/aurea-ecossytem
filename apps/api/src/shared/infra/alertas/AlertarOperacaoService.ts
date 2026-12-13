import { inject, injectable } from "tsyringe";
import { env } from "../../../env";
import type { HoldStore } from "../contadores/HoldStore";
import type { ConteudoNotificacao } from "../email/CanalNotificacao";
import { EnviarEmailService, ORCAMENTO_ALERTA_OPERACAO } from "../email/EnviarEmailService";

/** Janela do dedupe: um e-mail por chave a cada 24 h (D7). Constante, não env — env só se o volume pedir. */
const JANELA_DEDUPE_MS = 24 * 60 * 60 * 1000;

export interface AlertaOperacao {
  /**
   * O que identifica o FATO, para o dedupe: `contestacao:<dp_…>`, `convergencia:<tenantId>`, `silencio`…
   * Dois alertas com a mesma chave em 24 h são o mesmo alerta.
   */
  chave: string;
  assunto: string;
  /**
   * O corpo, linha a linha. ⚠️ Texto NOSSO: slug, ids, valores, o motivo do Stripe. Nunca o nome do
   * estabelecimento nem o e-mail do lojista (I3 do guard): o slug basta para achar no admin, e texto
   * digitado pelo lojista não tem por que ir parar num e-mail interno.
   */
  linhas: string[];
}

/**
 * Alerta à OPERAÇÃO — a SeabraTech, nunca o lojista (core/0035, D7, #73).
 *
 * Só para estados que não se resolvem sozinhos e que antes ficavam no log, que precisa de alguém
 * olhando: contestação aberta, pausa que não convergiu, webhook recusado por divergência, assinatura presa
 * em `customer_divergente`/`sub_de_outra_linha`, silêncio do webhook, rodada com erros.
 *
 * ## Dedupe
 *
 * O contador atômico do Redis (`incrementarPorIp`, o mesmo do teto de e-mail), com janela de 24 h por
 * chave: só o primeiro da janela envia. ⚠️ Se o envio FALHA (ou dá `throttle`), a chave é devolvida (C1 do
 * critique): sem isso, um SES fora por um minuto calaria aquele alerta por um dia inteiro — e a contestação,
 * que é evento único e tem prazo, nunca mais seria avisada.
 *
 * ## Sem Redis, sem destinatário
 *
 * Viram `console.warn("[alerta-operacao] …")` e não lançam. Sem Redis o próprio envio também não sai (o
 * teto por destino do `EnviarEmailService` depende dele), então o log é o que sobra. Sem
 * `ALERTA_OPERACAO_EMAIL` só acontece fora de produção (D9).
 *
 * ## Duas formas de chamar
 *
 * - `execute` — destacado (`void`), para quem não pode falhar por causa do alerta (a rodada, o webhook nos
 *   ramos de recusa);
 * - `executeAguardando` — para a contestação: a falha de ENVIO propaga, o webhook devolve a reivindicação
 *   do ledger e o Stripe reentrega. Redis fora e destinatário ausente continuam virando log (reentregar não
 *   ajudaria, e o e-mail de disputa do próprio Stripe à conta é a rede de segurança).
 */
@injectable()
export class AlertarOperacaoService {
  constructor(
    @inject("HoldStore") private readonly contadores: HoldStore,
    @inject(EnviarEmailService) private readonly email: EnviarEmailService
  ) {}

  execute(alerta: AlertaOperacao): void {
    void Promise.resolve()
      .then(() => this.alertar(alerta))
      .catch((e) => logar(alerta, `falha no envio: ${(e as Error)?.message ?? String(e)}`));
  }

  async executeAguardando(alerta: AlertaOperacao): Promise<void> {
    await this.alertar(alerta);
  }

  private async alertar(alerta: AlertaOperacao): Promise<void> {
    const chave = `alerta:operacao:${alerta.chave}`;

    let n: number;
    try {
      n = await this.contadores.incrementarPorIp(chave, JANELA_DEDUPE_MS);
    } catch {
      logar(alerta, "sem Redis: sem dedupe e sem envio");
      return;
    }
    if (n > 1) {
      return;
    }

    const destino = env.ALERTA_OPERACAO_EMAIL;
    if (!destino) {
      logar(alerta, "ALERTA_OPERACAO_EMAIL ausente");
      return;
    }

    let resultado;
    try {
      resultado = await this.email.execute(destino, montarEmailAlerta(alerta), ORCAMENTO_ALERTA_OPERACAO);
    } catch (e) {
      await this.devolver(chave);
      throw e;
    }
    if (resultado === "throttle") {
      await this.devolver(chave);
      logar(alerta, "teto de alertas da janela");
    }
  }

  private async devolver(chave: string): Promise<void> {
    await this.contadores.devolver(chave).catch(() => undefined);
  }
}

function logar(alerta: AlertaOperacao, porque: string): void {
  console.warn(`[alerta-operacao] (${porque}) ${alerta.assunto}\n  ${alerta.linhas.join("\n  ")}`);
}

/** Conteúdo do alerta. Interno e sem identidade visual: é um e-mail para a gente, não para o cliente. */
export function montarEmailAlerta({ assunto, linhas }: AlertaOperacao): ConteudoNotificacao {
  const titulo = `[Aurea · operação] ${assunto}`;
  return {
    assunto: titulo,
    texto: [assunto, "", ...linhas].join("\n"),
    html: [
      `<div style="font:14px/1.5 system-ui,Arial,sans-serif;color:#111">`,
      `<p style="margin:0 0 12px;font-weight:600">${escapar(assunto)}</p>`,
      ...linhas.map((l) => `<p style="margin:0 0 4px">${escapar(l)}</p>`),
      `</div>`
    ].join("")
  };
}

function escapar(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
