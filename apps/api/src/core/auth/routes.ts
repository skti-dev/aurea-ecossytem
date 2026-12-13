import { Router } from "express";
import {
  EsqueciSenhaInput,
  LoginInput,
  RedefinirSenhaInput,
  TrocarSenhaInput
} from "@aurea/contracts";
import { container } from "../../container";
import { AppError } from "../../shared/errors/AppError";
import { prisma } from "../../shared/infra/prisma/client";
import {
  ensureAuthenticated,
  ensureAuthenticatedSemSessaoEsperada
} from "../../shared/http/middlewares/ensureAuthenticated";
import { withTenant } from "../../shared/http/middlewares/withTenant";
import { AutenticarAssinanteService } from "./services/AutenticarAssinanteService";
import { RedefinirSenhaService } from "./services/RedefinirSenhaService";
import { SolicitarRedefinicaoSenhaService } from "./services/SolicitarRedefinicaoSenhaService";
import { TrocarSenhaService } from "./services/TrocarSenhaService";
import {
  authRateLimiter,
  authRateLimiterAgregado,
  esqueciSenhaRateLimiter,
  esqueciSenhaRateLimiterAgregado,
  redefinirSenhaRateLimiter,
  redefinirSenhaRateLimiterAgregado,
  trocarSenhaRateLimiter
} from "./http/authRateLimiter";
import { clearSessionCookie, setSessionCookie } from "./http/sessionCookie";

/**
 * Rotas de conta do assinante.
 *
 * ⚠️ **Três destas rotas são ANÔNIMAS e nascem fora de qualquer portão**: `/login` (0001) e as
 * duas de recuperação de senha (0007). Quem acrescentar rota aqui precisa decidir
 * explicitamente de que lado da sessão ela fica.
 *
 * INVARIANTES:
 * 1) Isolamento — nenhuma rota anônima daqui aceita tenant ou usuário como ENTRADA. O caminho
 *    é sempre `credencial → conta` ou `token → linha → conta`, resolvido no servidor.
 * 2) Entitlement — nenhuma exceção nova e nenhuma usada: são rotas de **conta**, não de
 *    produto. Recuperar a senha não concede nada que a assinatura não concedesse; quem entra
 *    com assinatura vencida encontra o paywall igual.
 * 3) Endurecimento — rate-limit pela rede /64 + bloco /56 nas três anônimas (core/0026), validação zod forte, honeypot no
 *    pedido de link, e exposição mínima comentada rota a rota.
 *
 * ⚠️ **`POST /senha/redefinir` NÃO é rota de login.** Ela não compara hash de senha e não emite
 * sessão. O `AutenticarAssinanteService` é o único emissor de sessão a partir de credencial no
 * sistema inteiro, e é o que mantém o `authRateLimiter` sendo o único limitador de tentativa
 * de entrada.
 *
 * ⚠️ **`POST /senha/trocar` (core/0021) compara senha E emite sessão — e também não é login.** É
 * PRIVADA: só quem já tem uma sessão válida chega nela, e o token novo é do MESMO usuário, para a
 * sessão sobreviver à revogação que a própria troca causa. Não dá a ninguém um acesso que não
 * tinha. O que ela abre é um oráculo da senha atual para quem tem um cookie, e por isso tem dois
 * tetos próprios (falhas por usuário no serviço, requisições por usuário aqui).
 */
const authRoutes = Router();

// Pública (sem token), endurecida: zod + resposta genérica + rate-limit.
// O token vai num cookie httpOnly — o corpo devolve só user + tenant.
authRoutes.post("/login", authRateLimiter, authRateLimiterAgregado, async (req, res) => {
  const input = LoginInput.parse(req.body);
  const { token, user, tenant } = await container
    .resolve(AutenticarAssinanteService)
    .execute(input);

  setSessionCookie(res, token);
  res.json({ user, tenant });
});

/**
 * Recuperação de senha, passo 1 (0007): pede o link. **Pública e anônima.**
 *
 * Exposição: **`202 {}` em TODO desfecho** — exista ou não conta, esteja ou não dentro dos
 * limites, tenha ou não o envio saído. A rota não tem nada de útil a dizer, então não diz.
 *
 * ⚠️ Assimetria deliberada com `POST /onboarding`, que devolve `409 EMAIL_IN_USE` (critério
 * E27 da 0006). Lá a pessoa acredita que NÃO tem conta e a ambiguidade a deixa parada; aqui
 * ela já acredita que TEM, e vai olhar a caixa de entrada de qualquer jeito. Mesma troca,
 * preços diferentes — não é incoerência a ser "corrigida".
 */
authRoutes.post("/senha/esquecida", esqueciSenhaRateLimiter, esqueciSenhaRateLimiterAgregado, async (req, res) => {
  const input = EsqueciSenhaInput.parse(req.body); // honeypot `website` (max 0) barra bots

  await container.resolve(SolicitarRedefinicaoSenhaService).execute(input.email);

  res.status(202).json({});
});

/**
 * Recuperação de senha, passo 2 (0007): grava a senha nova. **Pública e anônima.**
 *
 * Exposição: `200 {}` — nem e-mail, nem nome, nem nada da conta. Token inválido, expirado ou
 * já usado produzem o mesmo 400 com a mesma mensagem.
 *
 * ⚠️ **Nenhum `Set-Cookie` sai daqui, em desfecho nenhum.** A pessoa termina na tela de login.
 * Ver o aviso no topo do arquivo e o `RedefinirSenhaService`.
 */
authRoutes.post("/senha/redefinir", redefinirSenhaRateLimiter, redefinirSenhaRateLimiterAgregado, async (req, res) => {
  const input = RedefinirSenhaInput.parse(req.body);

  await container.resolve(RedefinirSenhaService).execute({
    token: input.token,
    senha: input.senha
  });

  res.status(200).json({});
});

/**
 * Trocar a senha estando logado (core/0021, #41). **PRIVADA.**
 *
 * ⚠️ **ORDEM:** `ensureAuthenticated → withTenant → trocarSenhaRateLimiter → parse`.
 * - `ensureAuthenticated` primeiro: confere a sessão esperada (0018) antes de qualquer outra coisa;
 * - `withTenant`: tenant suspenso ⇒ 404 de sempre; o tenant vem do usuário, nunca do corpo;
 * - o limiter depois dos dois, porque a chave é `req.user.id`.
 *
 * **Sem `ensureEntitlement`, de propósito** — gestão de conta, como `/assinatura`,
 * `/estabelecimento` e `/recebimentos`: quem está com a assinatura vencida e desconfia de uma
 * invasão precisa poder trocar a senha. Travado por `senhaAlterada.gate.spec.ts` (G3).
 *
 * Exposição: `200 {}` + `Set-Cookie` com a sessão NOVA do mesmo usuário (D1): as outras sessões
 * caem pelo `senhaAlteradaEm`, esta continua. Corpo `.strict()` — `userId`/`tenantId` recusados.
 */
authRoutes.post(
  "/senha/trocar",
  ensureAuthenticated,
  withTenant,
  trocarSenhaRateLimiter,
  async (req, res) => {
    const input = TrocarSenhaInput.parse(req.body);

    const { token } = await container.resolve(TrocarSenhaService).execute({
      userId: req.user!.id,
      tenantId: req.tenant!.id,
      senhaAtual: input.senhaAtual,
      senha: input.senha
    });

    setSessionCookie(res, token);
    res.status(200).json({});
  }
);

// Encerra a sessão: apaga o cookie httpOnly.
authRoutes.post("/logout", (_req, res) => {
  clearSessionCookie(res);
  res.status(204).end();
});

/**
 * Privada: devolve o usuário da sessão (resolvido dentro do tenant do token).
 *
 * ⚠️ **A única rota privada que NÃO confere a sessão esperada** (core/0018). É por ela que a aba
 * que recebeu `409 SESSAO_DIVERGENTE` descobre quem é o dono do cookie; conferindo, ela receberia
 * `409` para sempre. Só lê a identidade do próprio cookie, então não há o que proteger. Travado
 * por `sessaoEsperada.gate.spec.ts`.
 */
authRoutes.get("/me", ensureAuthenticatedSemSessaoEsperada, async (req, res) => {
  const user = await prisma.user.findFirst({
    where: { id: req.user!.id, tenantId: req.user!.tenantId }
  });
  if (!user) {
    throw new AppError("Usuário não encontrado.", 404, "USER_NOT_FOUND");
  }
  res.json({ id: user.id, nome: user.nome, email: user.email, role: user.role });
});

export { authRoutes };
