import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { problemasDaSenha } from "@aurea/contracts";
import { AppError } from "../../../shared/errors/AppError";
import { hashToken } from "../../../shared/infra/tokens/tokenOpaco";
import { senhas } from "../../../shared/infra/cripto/senha";
import { AvisarSenhaAlteradaService } from "./AvisarSenhaAlteradaService";

interface Entrada {
  token: string;
  senha: string;
}

/**
 * Mensagem ÚNICA para token inválido, expirado e já usado.
 *
 * INVARIANTE 3: distinguir os três contaria a quem sonda se um token existiu, se acabou de ser
 * gasto ou se venceu. Não há ganho de usabilidade em separá-los — em todos os casos a ação é a
 * mesma: pedir outro link.
 */
const TOKEN_INVALIDO = "Link inválido ou expirado. Peça um novo e-mail de redefinição.";

/**
 * Passo 2 da recuperação de senha (0007): troca a senha e derruba as sessões anteriores.
 *
 * ⚠️ **ESTA ROTA NÃO AUTENTICA.** Ela não emite sessão, não grava cookie e não devolve nada
 * sobre a conta — a pessoa termina na tela de login e entra com a senha nova.
 *
 * O precedente é o ajuste **A2** do `invariantes-guard` da 0006, que proibiu a confirmação de
 * cadastro de emitir sessão para conta pré-existente: seria um login sem senha por rota
 * anônima, fora do `AutenticarAssinanteService` e fora do `authRateLimiter` — um mecanismo de
 * autenticação que ninguém especificou.
 *
 * **E aqui o argumento é mais forte que lá.** Na 0006 a sessão nasceria junto com uma conta
 * recém-criada, que não tem nada dentro. Aqui ela daria acesso imediato a uma conta
 * **existente**: agenda, dados de consumidor final, personalização e o portal de cobrança do
 * Stripe — a partir de um token que trafegou por e-mail e por query string.
 *
 * O passo a mais não é só custo: digitar a senha nova no login **prova que ela funciona**, no
 * minuto seguinte a tê-la escolhido.
 *
 * INVARIANTE 1: o alvo não é escolhido por quem chama. O caminho é `tokenHash → linha →
 * userId`, e o `userId` foi amarrado no servidor quando o link foi pedido. Não existe campo
 * por onde um segundo usuário entraria.
 */
@injectable()
export class RedefinirSenhaService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(AvisarSenhaAlteradaService) private readonly aviso: AvisarSenhaAlteradaService
  ) {}

  async execute({ token, senha }: Entrada): Promise<void> {
    const tokenHash = hashToken(token);

    const registro = await this.prisma.tokenRedefinicaoSenha.findUnique({
      where: { tokenHash },
      include: { user: { include: { tenant: true } } }
    });

    if (!registro || registro.expiraEm.getTime() <= Date.now()) {
      throw new AppError(TOKEN_INVALIDO, 400, "TOKEN_INVALIDO");
    }

    const { user } = registro;

    // ITEM #45 (0008) — a armadilha que a suspensão de tenant criaria.
    //
    // A 0007 decidiu NÃO conferir o status do tenant aqui, e isso era inofensivo enquanto
    // nenhuma linha de produção escrevia `Tenant.status`. A 0008 entrega a alavanca que escreve,
    // então a partir dela existiria o desfecho: a pessoa redefine a senha com sucesso, comemora,
    // e o login recusa com "Credenciais inválidas" — porque o `AutenticarAssinanteService` barra
    // tenant não-ativo. Ela nunca descobriria por quê.
    //
    // ⚠️ A recusa é AQUI, no passo 2, e **não** no pedido do link. As duas razões estão na
    // decisão D6 da spec 0008, e as duas importam:
    //
    // 1. Barrar no passo 1 criaria um beco sem saída — a pessoa pede o link, nada chega, ela
    //    pede de novo, e nenhuma tela diz a verdade. É o defeito C3 que o critique da 0007
    //    encontrou para quem abandonou o cadastro.
    // 2. O passo 1 é a rota que a 0007 desenhou para NÃO ter desfechos distinguíveis (202
    //    sempre, envio disparado sem `await` para o relógio não contar o que a resposta não
    //    conta). Um `if` novo ali é dívida na invariante 3 em troca de nada.
    //
    // Aqui não há enumeração a proteger: chegar neste ponto exige portar o token de 256 bits
    // que foi enviado por e-mail, ou seja, já provou acesso à caixa do dono. Para quem chegou,
    // esta é a única mensagem que ENCERRA o assunto em vez de mandar tentar de novo.
    //
    // ⚠️ ALLOWLIST (`!== "ativo"`), e nunca denylist (`=== "suspenso"`). Hoje o enum tem dois
    // valores, então as duas formas se comportam igual — e é exatamente isso que tornaria a
    // troca invisível. No dia em que `TenantStatus` ganhar um terceiro valor, a denylist deixa
    // passar e esta armadilha volta pela porta que ela veio fechar. Achado CR2 do
    // `critique.md` da 0008; há teste com um terceiro status para travar a diferença.
    //
    // ⚠️ E vem ANTES do `$transaction`: depois dela, o token teria sido consumido por uma
    // requisição que não fez nada.
    if (user.tenant?.status !== "ativo") {
      throw new AppError(
        "Este estabelecimento está suspenso. Fale com o suporte.",
        403,
        "ESTABELECIMENTO_SUSPENSO"
      );
    }

    // A regra de CONTEXTO da senha, e ela só pode ser aplicada AQUI.
    //
    // O piso sem contexto (comprimento, lista de bloqueio, repetição, sequência) já veio do
    // `SenhaForte` no schema. Mas a regra de contexto precisa de nome, e-mail e nome do
    // estabelecimento, e a requisição é ANÔNIMA — não carrega nenhum deles. Sem este bloco,
    // `barbeariadoze1` seria recusada no cadastro e aceita no reset, que é uma porta de
    // rebaixamento da política de senha da 0006.
    //
    // ⚠️ Nada no tipo obriga a passar o contexto: a defesa é o teste. Não corte.
    const problemas = problemasDaSenha(senha, [
      user.email,
      user.nome,
      user.tenant?.nome ?? ""
    ]);
    if (problemas.length > 0) {
      throw new AppError(problemas[0]!, 400, "SENHA_FRACA");
    }

    const senhaHash = await senhas.gerarHash(senha);

    // ⚠️ Relógio da APLICAÇÃO, nunca `now()` do banco.
    //
    // `senhaAlteradaEm` é comparado com o `iat` do JWT, que o `jwt.sign` carimba com o relógio
    // do Node. Se este valor viesse do `@default(now())` — que o Prisma compila para
    // `DEFAULT CURRENT_TIMESTAMP` —, os dois lados da comparação viriam de máquinas
    // diferentes, e com o truncamento ao segundo qualquer atraso que cruze a fronteira do
    // segundo vira uma inversão. Achado C1 do `critique.md`.
    const agora = new Date();

    await this.prisma.$transaction(async (tx) => {
      // ⚠️ PRIMEIRA operação, e é o que torna o token de USO ÚNICO à prova de corrida: quem
      // apagar a linha vence. Duas redefinições simultâneas do mesmo token não podem ambas
      // "encontrar" o registro, porque a deleção é condicional e atômica — e como ela vive na
      // MESMA transação do update, não há desfecho em que o token foi gasto e a senha não
      // mudou (nem o contrário). Mesmo desenho do `ConfirmarCadastroService`.
      const consumido = await tx.tokenRedefinicaoSenha.deleteMany({
        where: { id: registro.id, tokenHash }
      });
      if (consumido.count === 0) {
        throw new AppError(TOKEN_INVALIDO, 400, "TOKEN_INVALIDO");
      }

      await tx.user.update({
        where: { id: user.id },
        data: { senhaHash, senhaAlteradaEm: agora }
      });
    });

    // AVISO "sua senha foi alterada" (core/0021, #42) — DEPOIS do commit, e destacado.
    //
    // ⚠️ `execute()` devolve `void` e não lança: a resposta desta rota continua `200 {}` sem
    // cookie, no mesmo tempo, mesmo se o e-mail falhar. Não ponha `await` aqui — a rota é anônima,
    // e o relógio contaria o que a resposta não conta. Desde a core/0037 o aviso vai para a fila com
    // retentativa, só com os ids; o worker relê o e-mail da LINHA.
    this.aviso.execute({ tenantId: user.tenantId, userId: user.id, via: "redefinicao" });

    // Sem retorno, sem sessão, sem dado da conta. Ver o aviso no topo da classe.
  }
}
