import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { MINUTOS_VALIDADE_CODIGO, SEGUNDOS_ENTRE_CODIGOS } from "@aurea/contracts";
import { env } from "../../../../env";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import {
  EnviarEmailService,
  ORCAMENTO_CODIGO_CONSUMIDOR
} from "../../../../shared/infra/email/EnviarEmailService";
import type { Relogio } from "../../motor/Relogio";
import { montarEmailCodigoAcesso } from "../../emails/montarEmailCodigoAcesso";
import { gerarCodigo, hashCodigo } from "./codigoAcesso";

interface Entrada {
  /** Do `req.tenant.id` (slug) — nunca do corpo. */
  tenantId: string;
  /** Já normalizado pelo contrato (`EmailConsumidor`). */
  email: string;
}

/**
 * Pedir o código de acesso (agendamento/0023, D2).
 *
 * INVARIANTE 3 — **nada daqui chega à resposta.** A rota responde `202` logo depois do zod e
 * dispara este serviço sem aguardar (sob o `LimiteEmVoo`). Por isso ele pode desviar à vontade —
 * sair por intervalo, por teto, por Redis fora do ar, por `P2002` numa corrida de upsert — sem
 * que nenhum desfecho vire oráculo de "esse e-mail tem código/cadastro aqui". ⚠️ Quem puser
 * `await` nele, na rota, reabre os três oráculos (tempo, Redis, erro) com a suíte verde; o teste
 * que pega é o do `consumidor.http.spec.ts` com o serviço preso numa promessa pendente.
 *
 * Ordem: o que é barato e barra vem primeiro, a escrita por último — requisição barrada não gasta
 * orçamento de ninguém nem escreve no banco.
 */
@injectable()
export class SolicitarCodigoConsumidorService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("HoldStore") private readonly contadores: HoldStore,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject(EnviarEmailService) private readonly email: EnviarEmailService
  ) {}

  async execute({ tenantId, email }: Entrada): Promise<void> {
    const agora = this.relogio.agora();
    const chave = { tenantId_email: { tenantId, email } };

    // (1) Intervalo entre envios, por (estabelecimento, e-mail).
    const existente = await this.prisma.codigoAcessoConsumidor.findUnique({
      where: chave,
      select: { ultimoEnvioEm: true }
    });
    if (
      existente &&
      agora.getTime() - existente.ultimoEnvioEm.getTime() < SEGUNDOS_ENTRE_CODIGOS * 1000
    ) {
      return;
    }

    // (2) Já é consumidor daqui? Decide o balde global e a isenção do teto do tenant. Não é
    // oráculo: nada deste serviço aparece na resposta.
    const conhecido =
      (await this.prisma.consumidor.findUnique({ where: chave, select: { id: true } })) !== null;

    // (3)(4) Tetos que valem com rotação de IP. Dois baldes globais: esgotar o dos NOVOS com
    // endereços aleatórios não tira o acesso de quem já é cliente (N1 da 2ª passada). O teto por
    // estabelecimento só conta novos, pelo mesmo motivo (S1 da 1ª).
    if (conhecido) {
      if (await this.estourou("consumidor:codigo:global:conhecidos", env.CONSUMIDOR_CODIGO_CONHECIDOS_LIMITE)) {
        return;
      }
    } else {
      if (await this.estourou("consumidor:codigo:global:novos", env.CONSUMIDOR_CODIGO_GLOBAL_LIMITE)) {
        return;
      }
      if (await this.estourou(`consumidor:codigo:tenant:${tenantId}`, env.NOTIF_TENANT_LIMITE)) {
        return;
      }
    }

    // (5) Limpeza oportunista — só do próprio estabelecimento (invariante 1: toda mutação filtra
    // `tenantId`), e depois dos tetos (requisição barrada não escreve).
    await this.prisma.codigoAcessoConsumidor.deleteMany({
      where: { tenantId, expiraEm: { lt: agora } }
    });

    // (6)(7) Um código vivo por par: pedir de novo SOBRESCREVE e mata o anterior. Zerar
    // `tentativas` é seguro porque o teto que segura a adivinhação ENTRE códigos é o do
    // `EntrarConsumidorService`, por e-mail, no Redis.
    const codigo = gerarCodigo();
    const dados = {
      codigoHash: hashCodigo(tenantId, email, codigo),
      expiraEm: new Date(agora.getTime() + MINUTOS_VALIDADE_CODIGO * 60 * 1000),
      tentativas: 0,
      ultimoEnvioEm: agora
    };
    await this.prisma.codigoAcessoConsumidor.upsert({
      where: chave,
      create: { tenantId, email, ...dados },
      update: dados
    });

    // (8) Orçamento de envio PRÓPRIO por destino (S2): não esvazia o do core.
    await this.email.execute(email, montarEmailCodigoAcesso({ codigo }), ORCAMENTO_CODIGO_CONSUMIDOR);
  }

  private async estourou(chave: string, limite: number): Promise<boolean> {
    const n = await this.contadores.incrementarPorIp(chave, env.NOTIF_DESTINO_JANELA_MS);
    return n > limite;
  }
}
