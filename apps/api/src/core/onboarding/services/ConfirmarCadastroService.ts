import { inject, injectable } from "tsyringe";
import { Prisma, type PrismaClient } from "@prisma/client";
import {
  CODIGO_SENHA_CADASTRO_INCORRETA,
  DIAS_TRIAL,
  HORAS_VALIDADE_CONFIRMACAO,
  MAX_FALHAS_CONFIRMACAO,
  NomeEstabelecimento,
  PLANO_TRIAL
} from "@aurea/contracts";
import { AppError } from "../../../shared/errors/AppError";
import type { HoldStore } from "../../../shared/infra/contadores/HoldStore";
import { emitirTokenSessao } from "../../auth/services/emitirTokenSessao";
import { resolverSlugUnico } from "./resolverSlugUnico";
import { hashToken } from "../../../shared/infra/tokens/tokenOpaco";
import { tokenInvalido } from "./tokenInvalido";
import { senhas } from "../../../shared/infra/cripto/senha";

interface Entrada {
  token: string;
  /** A senha criada no cadastro — conferida contra o hash do pendente (core/0027). */
  senha: string;
}

interface Saida {
  token: string;
  user: { id: string; nome: string; email: string; role: string };
  tenant: { id: string; nome: string; slug: string; status: string };
}

/** Módulo liberado em trial no cadastro (v1: só agendamento). */
const MODULO_INICIAL = "agendamento";
/** Tentativas extras se a corrida no slug estourar o @unique (P2002). */
const MAX_RETRY_SLUG = 4;

/**
 * Prefixo do teto de senhas erradas, por TOKEN, no `HoldStore` (core/0027, D3).
 *
 * Por token, e não por `pendente.id`: o recadastro mantém o `id` da linha, e quem seguisse "faça o cadastro de novo"
 * continuaria trancado; um link vazado queimado também trancaria o dono. Link novo, teto novo.
 */
const PREFIXO_FALHAS = "cadastro:confirmar:falhas:";

/** Retorna o alvo do P2002 como texto ("slug"/"email" aparecem no nome da constraint). */
function alvoConflito(e: unknown): string {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
    const target = e.meta?.target;
    return Array.isArray(target) ? target.join(",") : String(target ?? "");
  }
  return "";
}

/**
 * Passo 2 do cadastro (0006): a confirmação, que é onde o estabelecimento realmente nasce.
 *
 * INVARIANTE 1 (isolamento): esta é a ORIGEM do tenant, e a transação atômica da 0002 foi
 * preservada inteira — só mudou de rota. Uma ÚNICA transação cria o `Tenant` e amarra
 * `User.tenantId` e `Subscription.tenantId` ao id recém-gerado; falha no meio faz rollback
 * dos três. O serviço só executa `create`: não existe caminho, nem teórico, para escrever
 * num tenant que já existia.
 *
 * INVARIANTE 2: é a EXCEÇÃO que *cria* o entitlement (`trial`), herdada da 0002 — não passa
 * por `ensureEntitlement` porque é ela que produz o direito.
 *
 * INVARIANTE 3: o consumo do token e a criação do tenant são a MESMA unidade atômica (ver
 * `execute`), então não existe janela em que o token foi gasto e o tenant não nasceu.
 *
 * ## O link sozinho não cria a conta (core/0027, #186)
 *
 * A senha do pendente é de quem fez o ÚLTIMO `POST /onboarding` para o endereço — qualquer anônimo —, e o token é de
 * quem tem a caixa. Até a 0027 este serviço criava o `User` com a senha gravada sem conferir que as duas provas vinham
 * da mesma pessoa. O atacante sobrescrevia o pendente da vítima com a senha dele; ela clicava no link (o único vivo) e
 * entrava logada numa conta cuja senha ele sabia. O inverso também: ele cadastrava primeiro, e ela confirmava a conta
 * dele.
 *
 * Agora a conta só nasce quando a MESMA requisição traz o token e a senha gravada no pendente:
 * 1. token ⇒ pendente (inválido ⇒ o `TOKEN_INVALIDO` de sempre, ANTES do Redis e do bcrypt — não há oráculo para quem
 *    não tem um token de 256 bits);
 * 2. teto de senhas erradas, RESERVADO antes do bcrypt (molde do `TrocarSenhaService`) — 5 pela vida inteira do link;
 * 3. `senhas.conferir` — errada ⇒ `400 SENHA_CADASTRO_INCORRETA`, e o token NÃO é gasto;
 * 4. a transação consome a linha condicionada ao hash que foi COMPARADO, e o `User` nasce com ele.
 *
 * Por que não "a senha é escolhida aqui, na confirmação" (a opção (b′) da spec): aí quem tivesse o link escolheria a
 * senha, e um link vazado (Referer, e-mail encaminhado) voltaria a valer uma conta. Assim, vale no máximo 5 palpites.
 */
@injectable()
export class ConfirmarCadastroService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject("HoldStore") private readonly contadores: HoldStore
  ) {}

  async execute({ token: tokenEmClaro, senha }: Entrada): Promise<Saida> {
    const tokenHash = hashToken(tokenEmClaro);

    const pendente = await this.prisma.cadastroPendente.findUnique({ where: { tokenHash } });
    if (!pendente || pendente.expiraEm.getTime() <= Date.now()) {
      throw tokenInvalido();
    }

    /**
     * Revalida o nome com a regra de HOJE (core/0016, critique 8). Um cadastro pendente criado
     * antes de a regra endurecer carrega o nome como foi aceito na época — e ele vira
     * `Tenant.nome`, exibido ao público, sem passar por mais nada. A janela é estreita (o link
     * vale 24h), e travar é melhor que gravar um nome com quebra de linha ou bidi. O token NÃO
     * é consumido: a pessoa refaz o cadastro com o mesmo e-mail.
     */
    if (!NomeEstabelecimento.safeParse(pendente.nomeEstabelecimento).success) {
      throw new AppError(
        "O nome do estabelecimento deste cadastro não é mais aceito. Refaça o cadastro.",
        400,
        "NOME_INVALIDO"
      );
    }

    // (2) Teto de senhas erradas por link — RESERVADO antes de comparar: uma rajada paralela reserva tudo e só
    // `MAX_FALHAS_CONFIRMACAO` chegam ao bcrypt. Redis fora ⇒ `RedisIndisponivel` ⇒ 503 (fail-closed, como a troca de
    // senha). Só chega aqui quem tem um token válido, então o 503 não diz nada a quem sonda.
    const chave = `${PREFIXO_FALHAS}${tokenHash}`;
    const tentativas = await this.contadores.incrementarPorIp(
      chave,
      HORAS_VALIDADE_CONFIRMACAO * 60 * 60 * 1000
    );
    if (tentativas > MAX_FALHAS_CONFIRMACAO) {
      // A saída não depende de senha: descartar o cadastro pelo mesmo link e fazer de novo (D8).
      throw new AppError(
        "Muitas tentativas com este link. Descarte este cadastro e faça de novo.",
        429,
        "RATE_LIMITED"
      );
    }

    // (3) A senha. ⚠️ O MESMO identificador vai ao `compare`, à condição do `deleteMany` e ao `user.create` — o gate
    // `cadastroPendente.gate.spec.ts` (E9 ii) confere. Errada ⇒ a unidade reservada FICA (é uma falha).
    const senhaConferida = pendente.senhaHash;
    if (!(await senhas.conferir(senha, senhaConferida))) {
      throw new AppError("Essa não é a senha deste cadastro.", 400, CODIGO_SENHA_CADASTRO_INCORRETA);
    }

    // Acerto não consome o teto. Falhar ao devolver não pode custar a conta.
    try {
      await this.contadores.devolver(chave);
    } catch (e) {
      console.warn("[cadastro:confirmar] falha ao devolver o teto", e instanceof Error ? e.message : e);
    }

    for (let tentativa = 0; ; tentativa++) {
      try {
        const { user, tenant } = await this.prisma.$transaction(async (tx) => {
          // ⚠️ PRIMEIRA operação da transação, e é o que torna o token de USO ÚNICO à prova
          // de corrida: quem apagar a linha vence. Duas confirmações simultâneas do mesmo
          // token não podem ambas "encontrar" o registro, porque a deleção é condicional e
          // atômica — e como ela vive na MESMA transação dos `create`, não há desfecho em que
          // o token foi gasto sem o tenant nascer (nem o contrário).
          //
          // Condicional também ao hash CONFERIDO (core/0027, D2): se a linha mudou entre o `compare` e aqui — um
          // recadastro, o desfazer de um envio que não saiu —, ela não casa e nada nasce. Hoje todo escritor que troca a
          // senha troca o token junto, então o token bastaria; a condição amarra a garantia ao que importa, e não ao
          // hábito de quem escreve.
          const consumido = await tx.cadastroPendente.deleteMany({
            where: { id: pendente.id, tokenHash, senhaHash: senhaConferida }
          });
          if (consumido.count === 0) {
            throw tokenInvalido();
          }

          const slug = await resolverSlugUnico(tx, pendente.nomeEstabelecimento);

          const tenant = await tx.tenant.create({
            data: { nome: pendente.nomeEstabelecimento, slug }
          });

          const user = await tx.user.create({
            data: {
              tenantId: tenant.id,
              nome: pendente.nome,
              email: pendente.email,
              // A senha nunca esteve em claro: veio hasheada do cadastro pendente — e acabou de ser conferida.
              senhaHash: senhaConferida,
              // ⚠️ Carimbado pela APLICAÇÃO, e não deixado para o `@default(now())` (0007).
              //
              // Não é redundância com o default: ele vira `DEFAULT CURRENT_TIMESTAMP`, ou seja,
              // é carimbado pelo POSTGRES — enquanto o `iat` do JWT que sai três linhas abaixo
              // (`emitirTokenSessao`) é carimbado pelo NODE. O `ensureAuthenticated` compara os
              // dois truncados ao segundo, então dois relógios fazem qualquer atraso que cruze
              // a fronteira do segundo virar uma inversão — e o desfecho seria a conta
              // recém-criada ser EXPULSA na primeira requisição privada, sem ninguém ter
              // trocado senha nenhuma. Achado C1 do `critique.md` da 0007.
              senhaAlteradaEm: new Date(),
              role: "owner"
            }
          });

          await tx.subscription.create({
            data: {
              tenantId: tenant.id,
              moduleKey: MODULO_INICIAL,
              status: "trial",
              trialEndsAt: new Date(Date.now() + DIAS_TRIAL * 24 * 60 * 60 * 1000),
              // O teste roda SEMPRE no plano de entrada (decisão da 0005: nunca tirar recurso
              // de ninguém depois), e este é o ÚNICO campo de plano que esta rota escreve.
              //
              // ⚠️ A 0006 chegou a gravar `planoPretendido` aqui, com o degrau escolhido no
              // formulário; o campo saiu na emenda de 2026-08-18. Note o que a remoção dá de
              // graça: sendo a rota anônima, um plano vindo do corpo seria plano declarado por
              // quem ainda não provou ser ninguém — e ele ficaria vizinho deste `planoKey`,
              // esperando ser confundido com ele quando as travas por plano existirem. Quem
              // manda no plano em vigor é, e segue sendo, o `price_…` do evento do Stripe.
              planoKey: PLANO_TRIAL
            }
          });

          return { user, tenant };
        });

        const token = emitirTokenSessao(user, tenant);
        return {
          token,
          user: { id: user.id, nome: user.nome, email: user.email, role: user.role },
          tenant: {
            id: tenant.id,
            nome: tenant.nome,
            slug: tenant.slug,
            status: tenant.status
          }
        };
      } catch (e) {
        if (e instanceof AppError) throw e;

        const alvo = alvoConflito(e);

        // O e-mail foi registrado ENTRE o pendente e o clique. Aqui a mensagem PODE ser
        // específica — quem chegou com token válido já provou controlar a caixa, então não há
        // o que esconder dele.
        //
        // ⚠️ E o desfecho é ERRO, nunca sessão. O atalho "já tem conta, então loga essa
        // conta" criaria um login sem senha por rota anônima, fora do
        // `AutenticarAssinanteService` e fora do `authRateLimiter` — um mecanismo de
        // autenticação que ninguém especificou (ajuste A2 do invariantes-guard).
        if (alvo.includes("email")) {
          throw new AppError(
            "Este e-mail já tem uma conta. Faça login para entrar.",
            409,
            "EMAIL_IN_USE"
          );
        }

        // Corrida no slug: outro tenant nasceu com o mesmo slug. Tenta de novo (novo sufixo).
        if (alvo.includes("slug") && tentativa < MAX_RETRY_SLUG) {
          continue;
        }

        // FK do módulo ausente: catálogo não semeado no ambiente.
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") {
          throw new AppError(
            "Catálogo de módulos indisponível. Contate o suporte.",
            503,
            "MODULE_CATALOG_MISSING"
          );
        }

        throw e;
      }
    }
  }
}
