import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import {
  CODIGO_SENHA_ALTERADA_AGORA,
  CODIGO_SENHA_ATUAL_INCORRETA,
  CODIGO_SENHA_IGUAL_A_ATUAL,
  MAX_FALHAS_TROCA_SENHA,
  MINUTOS_JANELA_TROCA_SENHA,
  problemasDaSenha
} from "@aurea/contracts";
import { AppError } from "../../../shared/errors/AppError";
import type { HoldStore } from "../../../shared/infra/contadores/HoldStore";
import { emitirTokenSessao } from "./emitirTokenSessao";
import { senhas } from "../../../shared/infra/cripto/senha";
import { AvisarSenhaAlteradaService } from "./AvisarSenhaAlteradaService";

interface Entrada {
  /** De `req.user` — nunca do corpo (o contrato é `.strict()`). */
  userId: string;
  /** De `req.tenant` (resolvido pelo `withTenant` a partir do usuário). */
  tenantId: string;
  senhaAtual: string;
  senha: string;
}

interface Saida {
  /** Sessão NOVA do mesmo usuário, para a rota gravar no cookie (D1). */
  token: string;
}

/** Prefixo do contador de falhas da senha atual, por usuário, no `HoldStore` (Redis). */
const PREFIXO_FALHAS = "auth:senha:troca:";

/**
 * Trocar a senha estando logado (core/0021, item #41).
 *
 * INVARIANTE 1 — o alvo é SEMPRE o usuário da sessão: `userId` de `req.user`, `tenantId` de
 * `req.tenant`, e as duas colunas no `where` da leitura e da escrita. Não existe campo por onde
 * outro usuário (do mesmo tenant ou de outro) entraria. Trocar a senha de um funcionário é outra
 * feature, que não existe.
 *
 * ## A ordem é a defesa (ajuste A2 do `invariantes-guard` / CR1 da crítica)
 *
 * 1. recusas que dependem SÓ do que foi digitado (nova igual à atual digitada, regra de contexto);
 * 2. teto de falhas, RESERVADO antes do `bcrypt`;
 * 3. `senhas.conferir` da senha atual;
 * 4. a partir daqui o único desfecho é a TROCA (ou o `409` de corrida).
 *
 * ⚠️ **Não mova (1) para depois de (3).** Ali elas virariam um oráculo silencioso: quem tem um
 * cookie mandaria `senhaAtual = palpite` e `senha = palpite`, e leria `SENHA_IGUAL_A_ATUAL` no
 * acerto e `SENHA_ATUAL_INCORRETA` no erro — descobrindo a senha sem trocá-la, sem disparar o
 * aviso e com o teto devolvido. Antes do `compare`, elas respondem igual para a senha certa e a
 * errada. Há teste para os dois casos.
 *
 * ## Esta rota compara senha e emite sessão — e não é um segundo login
 *
 * O `AutenticarAssinanteService` continua sendo o único jeito de ENTRAR. Aqui já existe uma sessão
 * válida do MESMO usuário, e o token novo só a mantém depois da revogação que a própria troca
 * causou (`senhaAlteradaEm` > `iat` antigo). O que a rota abre é um oráculo da senha atual para
 * quem tem uma sessão — fechado pelo teto de falhas (aqui) e pelo de requisições (na rota).
 */
@injectable()
export class TrocarSenhaService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("HoldStore") private readonly contadores: HoldStore,
    @inject(AvisarSenhaAlteradaService) private readonly aviso: AvisarSenhaAlteradaService
  ) {}

  async execute({ userId, tenantId, senhaAtual, senha }: Entrada): Promise<Saida> {
    // `findFirst` com as DUAS colunas: o par vem do servidor, e o `where` composto é a forma da
    // invariante 1 (e deixa o `findUnique` só para o `ensureAuthenticated`, o que simplifica os mocks).
    const user = await this.prisma.user.findFirst({
      where: { id: userId, tenantId },
      select: {
        id: true,
        nome: true,
        email: true,
        role: true,
        senhaHash: true,
        senhaAlteradaEm: true,
        tenant: { select: { nome: true } }
      }
    });
    // Não acontece depois do `ensureAuthenticated` (que acabou de ler a linha) — fail-closed.
    if (!user) {
      throw new AppError("Token inválido ou expirado.", 401, "UNAUTHENTICATED");
    }

    // (1) Recusas sobre o que foi DIGITADO, antes de comparar qualquer coisa com o banco.
    if (senha === senhaAtual) {
      throw new AppError(
        "A senha nova precisa ser diferente da atual.",
        400,
        CODIGO_SENHA_IGUAL_A_ATUAL
      );
    }
    const problemas = problemasDaSenha(senha, [user.email, user.nome, user.tenant?.nome ?? ""]);
    if (problemas.length > 0) {
      throw new AppError(problemas[0]!, 400, "SENHA_FRACA");
    }

    // (2) Teto de falhas por usuário — RESERVADO antes de comparar (padrão da 0023,
    // `EntrarConsumidorService`). Contar depois do erro deixaria uma rajada paralela comparar
    // tudo antes de o contador subir; reservando, 20 requisições simultâneas reservam 20 e só
    // `MAX_FALHAS_TROCA_SENHA` chegam ao bcrypt. Em Redis, e não em memória, porque é a defesa
    // principal da rota e não pode zerar a cada deploy. Redis fora ⇒ lança ⇒ 503 (fail-closed,
    // declarado no plano: o reset da 0007 continua disponível).
    const chave = `${PREFIXO_FALHAS}${user.id}`;
    const tentativas = await this.contadores.incrementarPorIp(
      chave,
      MINUTOS_JANELA_TROCA_SENHA * 60 * 1000
    );
    if (tentativas > MAX_FALHAS_TROCA_SENHA) {
      // A saída do dono que ficou preso aqui (inclusive por alguém com o cookie dele) é a
      // redefinição pelo e-mail, que derruba todas as sessões — a mensagem a nomeia (CR3).
      throw new AppError(
        "Muitas tentativas com a senha atual. Espere alguns minutos ou saia e use “Esqueci minha senha”.",
        429,
        "RATE_LIMITED"
      );
    }

    // (3) A senha atual. Errada ⇒ a unidade reservada FICA (é uma falha).
    const confere = await senhas.conferir(senhaAtual, user.senhaHash);
    if (!confere) {
      throw new AppError("A senha atual não confere.", 400, CODIGO_SENHA_ATUAL_INCORRETA);
    }

    // (4) Provada. Acerto não consome o teto. Falhar ao devolver não pode custar a troca.
    try {
      await this.contadores.devolver(chave);
    } catch (e) {
      console.warn("[senha:troca] falha ao devolver o teto", e);
    }

    const senhaHash = await senhas.gerarHash(senha);

    // ⚠️ Relógio da APLICAÇÃO (achado C1 da 0007): é o mesmo do `iat` que o token novo vai levar,
    // então `floor(agora) ≤ iat` e a sessão de quem trocou passa no `ensureAuthenticated`.
    const agora = new Date();

    // Escrita CONDICIONAL ao `senhaAlteradaEm` lido: duas trocas simultâneas com a mesma senha
    // atual não podem as duas vencer (nem uma troca e uma redefinição). A coluna é TIMESTAMP(3),
    // então a igualdade é exata.
    const gravado = await this.prisma.user.updateMany({
      where: { id: user.id, tenantId, senhaAlteradaEm: user.senhaAlteradaEm },
      data: { senhaHash, senhaAlteradaEm: agora }
    });
    if (gravado.count === 0) {
      throw new AppError(
        "A senha acabou de ser alterada. Entre de novo se precisar.",
        409,
        CODIGO_SENHA_ALTERADA_AGORA
      );
    }

    const token = emitirTokenSessao({ id: user.id, role: user.role }, { id: tenantId });

    // DEPOIS do token (A3): nada no aviso pode custar a sessão de quem trocou. `execute()` é
    // `void` e não lança. Vai para a fila com retentativa (core/0037); o worker relê o e-mail da LINHA.
    this.aviso.execute({ tenantId, userId: user.id, via: "troca" });

    return { token };
  }
}
