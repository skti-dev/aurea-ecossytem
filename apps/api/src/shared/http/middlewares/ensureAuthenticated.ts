import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { CODIGO_SESSAO_DIVERGENTE, HEADER_SESSAO_ESPERADA } from "@aurea/contracts";
import { env } from "../../../env";
import { AppError } from "../../errors/AppError";
import { prisma } from "../../infra/prisma/client";
import { SESSION_COOKIE } from "../../../core/auth/http/sessionCookie";
import { TOLERANCIA_REVOGACAO_S } from "../../auth/toleranciaRevogacao";

interface TokenPayload {
  sub: string;
  tenantId: string;
  role: string;
  /** Emitido por `jwt.sign`, em **segundos** inteiros. Ver `TOLERANCIA_REVOGACAO_S`. */
  iat?: number;
}

/**
 * Lê o token da sessão: primeiro do cookie httpOnly (fluxo do painel), depois do
 * header `Authorization: Bearer` (clientes de API / integrações).
 */
function extrairToken(req: Request): string | undefined {
  const doCookie = (req.cookies as Record<string, string> | undefined)?.[
    SESSION_COOKIE
  ];
  if (doCookie) {
    return doCookie;
  }
  const header = req.header("authorization");
  return header?.startsWith("Bearer ") ? header.slice(7) : undefined;
}

/**
 * Núcleo da superfície PRIVADA: valida o JWT do assinante e popula `req.user`. Quem monta rota
 * usa `ensureAuthenticated` (abaixo), que também confere a sessão esperada (core/0018).
 *
 * ⚠️ **Deixou de ser zero-DB na 0007**, e o custo é deliberado. Antes o middleware fazia só
 * `jwt.verify`; agora ele consulta o usuário em toda requisição privada. O motivo é que a
 * sessão é um JWT de 7 dias sem lista de revogação — então, sem esta consulta, **trocar a senha
 * não derrubaria sessão nenhuma**, inclusive a de quem roubou a conta, que é justamente o caso
 * em que a pessoa está trocando a senha. Uma recuperação de senha assim troca a fechadura e
 * deixa a outra chave funcionando.
 *
 * É `findUnique` por chave primária com `select` de uma coluna. Não há como pagar menos e ter a
 * garantia: a lista de revogação tem que morar em algum lugar que o portador do token não
 * controla. (Redis foi considerado e recusado — põe uma decisão fail-open/fail-closed no
 * caminho de autenticação; ver `spec.md` §Decisão 3 da 0007.)
 *
 * **Efeito colateral bem-vindo:** o JWT de um usuário apagado também para de valer. Antes ele
 * valia os 7 dias inteiros.
 */
async function autenticar(req: Request): Promise<void> {
  const token = extrairToken(req);
  if (!token) {
    throw new AppError("Token de autenticação ausente.", 401, "UNAUTHENTICATED");
  }

  let payload: TokenPayload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET) as TokenPayload;
  } catch {
    throw new AppError("Token inválido ou expirado.", 401, "UNAUTHENTICATED");
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    // `tenantId` e `role` entram junto por causa do ajuste A1 — ver o bloco abaixo. São duas
    // colunas a mais na MESMA linha que a revogação já obriga a buscar: custo zero.
    select: { senhaAlteradaEm: true, tenantId: true, role: true }
  });

  // Usuário apagado: o token continua criptograficamente válido, mas não há mais conta atrás
  // dele. Mesma resposta de token inválido — não há o que distinguir para quem chama.
  if (!user) {
    throw new AppError("Token inválido ou expirado.", 401, "UNAUTHENTICATED");
  }

  // REVOGAÇÃO POR TROCA DE SENHA (0007). Os dois lados truncados ao segundo, com a folga de
  // `TOLERANCIA_REVOGACAO_S`. `iat` ausente é FAIL-CLOSED: um token que não prova ser posterior
  // à troca não pode valer.
  const alteradaEmS = Math.floor(user.senhaAlteradaEm.getTime() / 1000);
  if (payload.iat === undefined || alteradaEmS > payload.iat + TOLERANCIA_REVOGACAO_S) {
    throw new AppError(
      "Sua senha foi alterada. Entre novamente.",
      401,
      // Código PRÓPRIO, distinto de UNAUTHENTICATED, para o painel poder explicar em vez de
      // mostrar um 401 mudo a quem acabou de redefinir a senha em outro aparelho.
      "SESSAO_REVOGADA"
    );
  }

  // INVARIANTE 1 — o tenant da sessão vem da LINHA DO BANCO, não do payload do token.
  //
  // A invariante manda a rota privada resolver o tenant do "usuário autenticado, nunca de
  // header/param", e o payload de um JWT é um artefato PORTADOR — mais perto de "param" do que
  // de "usuário". Até a 0007 o `tenantId` era copiado do token e nada conferia se ele batia com
  // o banco; o `withTenant`, e com ele toda a superfície privada, herdava essa premissa.
  //
  // Nunca foi explorável (forjar o payload exige o `JWT_SECRET`, e quem o tem forja qualquer
  // coisa), e por isso nunca valeu uma ida ao banco só para fechar. O que mudou é o preço: a
  // consulta acima passou a existir de qualquer forma pela revogação, então a garantia sai de
  // graça — e a chance de fechar isto barato não volta.
  //
  // Divergência ⇒ 401, FAIL-CLOSED: significa token forjado ou estado inconsistente, e nenhum
  // dos dois deve seguir para o handler.
  if (user.tenantId !== payload.tenantId) {
    throw new AppError("Token inválido ou expirado.", 401, "UNAUTHENTICATED");
  }

  req.user = {
    id: payload.sub,
    tenantId: user.tenantId,
    role: user.role
  };
}

/** Leiga e neutra: não diz nada de quem é o dono do cookie, e serve para leitura e escrita. */
const MENSAGEM_SESSAO_DIVERGENTE =
  "A conta conectada mudou. Nada foi feito; a tela vai ser atualizada.";

/**
 * A SESSÃO ESPERADA (core/0018) — INVARIANTE 1 contra o cookie que muda por baixo da aba.
 *
 * O cookie é do navegador: quando B entra numa aba, a outra aba ainda mostra A por um instante
 * (ou por muito tempo, se o aviso entre abas se perder), e o que ela disparar sai com o cookie de
 * B. Uma ação que não depende de `id` (salvar a Configuração, criar um serviço) gravaria valores
 * de A no tenant de B. Nenhum mecanismo do cliente fecha isso; só aqui se vê, na mesma
 * requisição, a sessão real e a sessão em que a tela acredita.
 *
 * - **Só `undefined` é ausência**, e ausência passa (abas abertas antes do deploy, integrações por
 *   bearer). Qualquer outro valor diferente do `id` — vazio, com espaço, duplicado (o Node junta
 *   com `", "`) — é divergência: fail-closed.
 * - **Todo método**, não só mutações: uma leitura divergente poria dados de B na tela de A.
 * - **O header nunca resolve nada.** Ele só é comparado; usuário e tenant continuam vindo da linha
 *   do banco, acima. Não vai para log nem volta na resposta.
 * - Roda **depois** das checagens de `401` (sem sessão, não há o que conferir) e **antes** de
 *   `withTenant`/`ensurePapel`/`ensureEntitlement`: uma requisição que nem é da sessão certa não
 *   recebe veredito nenhum sobre o tenant do cookie.
 */
function conferirSessaoEsperada(req: Request, userId: string): void {
  const esperada = req.header(HEADER_SESSAO_ESPERADA);
  if (esperada === undefined) return;
  if (esperada !== userId) {
    throw new AppError(MENSAGEM_SESSAO_DIVERGENTE, 409, CODIGO_SESSAO_DIVERGENTE);
  }
}

/**
 * O portão de TODA rota privada do assinante: autentica e confere a sessão esperada (core/0018).
 * A conferência mora aqui dentro, e não num middleware à parte, para a próxima rota nascer
 * coberta sem ninguém precisar lembrar.
 */
export async function ensureAuthenticated(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  await autenticar(req);
  conferirSessaoEsperada(req, req.user!.id);
  next();
}

/**
 * ⚠️ **Uso EXCLUSIVO do `GET /auth/me`** (travado por `sessaoEsperada.gate.spec.ts`).
 *
 * O `me` é a porta pela qual a aba descobre quem é o dono do cookie quando a api recusa com
 * `SESSAO_DIVERGENTE`. Se ele também conferisse, a aba que acredita em A com o cookie de B
 * receberia `409` para sempre e nunca se reconciliaria. A isenção é SÓ da conferência: sem sessão
 * válida continua `401`.
 */
export async function ensureAuthenticatedSemSessaoEsperada(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  await autenticar(req);
  next();
}
