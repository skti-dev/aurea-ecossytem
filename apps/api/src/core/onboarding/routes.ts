import { Router } from "express";
import {
  ConfirmarCadastroInput,
  DescartarCadastroInput,
  OnboardingInput,
  ReenviarConfirmacaoInput
} from "@aurea/contracts";
import { container } from "../../container";
import { setSessionCookie } from "../auth/http/sessionCookie";
import {
  confirmacaoRateLimiter,
  confirmacaoRateLimiterAgregado,
  onboardingRateLimiter,
  onboardingRateLimiterAgregado,
  reenvioRateLimiter,
  reenvioRateLimiterAgregado
} from "./http/onboardingRateLimiter";
import { ConfirmarCadastroService } from "./services/ConfirmarCadastroService";
import { DescartarCadastroService } from "./services/DescartarCadastroService";
import { IniciarCadastroService } from "./services/IniciarCadastroService";
import { ReenviarConfirmacaoService } from "./services/ReenviarConfirmacaoService";

/**
 * SUPERFÍCIE PÚBLICA e anônima do cadastro (0002, endurecida pela 0006).
 *
 * INVARIANTES:
 * 1) Isolamento — o tenant NASCE aqui, e agora no passo de CONFIRMAÇÃO: `POST /confirmar`
 *    executa a transação única que cria `Tenant` + `User` owner + `Subscription`. Nenhuma
 *    destas rotas lê ou escreve dado de tenant existente.
 * 2) Entitlement — ⚠️ a exceção da 0002 **migrou de rota**, não se multiplicou. Quem *cria* o
 *    entitlement (`trial`) é `POST /confirmar`, e é ela que roda sem `ensureEntitlement`.
 *    `POST /` ficou ainda mais longe do portão: não cria entitlement nenhum.
 *    ⚠️ Ao adicionar rota aqui, note que ela nasce fora de qualquer portão e é ANÔNIMA.
 * 3) Endurecimento — rate-limit por rede nas quatro rotas, validação zod forte, honeypot
 *    `website` no cadastro e no reenvio, token de uso único hasheado em repouso, o teto
 *    por destino no envio e, desde a core/0027, a conta só nasce com o token E a senha do
 *    cadastro na mesma requisição. A exposição das respostas está comentada rota a rota.
 *
 * ⚠️ As quatro são de ESCRITA. A 0006 chegou a ter uma quarta — `GET /planos`, servindo a
 * vitrine para o seletor de plano do formulário — e ela saiu com a emenda de 2026-08-18. O
 * saldo é que este arquivo não expõe nenhuma LEITURA anônima, e é bom que continue assim:
 * uma rota de leitura aqui é uma rota que devolve dado nosso para quem não se identificou.
 */
const onboardingRoutes = Router();

/**
 * Passo 1: grava o cadastro pendente e manda o link. **Não cria nada** no domínio.
 *
 * Exposição: `409 EMAIL_IN_USE` quando o endereço já tem conta, e `202 { email }` em TODO o
 * resto — com ou sem cadastro pendente, dentro ou fora dos limites de envio, com o Redis ou o
 * banco fora (core/0027, #188). O trabalho roda depois da resposta (`IniciarCadastroService`).
 * O 409 é decisão deliberada do Augusto (critério E27 da 0006): ele mantém a rota sendo um
 * oráculo de "este e-mail tem conta no Aurea", limitado pelo rate-limit, e em troca quem
 * simplesmente esqueceu que já se cadastrou entende o que aconteceu.
 */
onboardingRoutes.post("/", onboardingRateLimiter, onboardingRateLimiterAgregado, async (req, res) => {
  const input = OnboardingInput.parse(req.body); // honeypot `website` (max 0) barra bots

  const out = await container.resolve(IniciarCadastroService).execute({
    nomeEstabelecimento: input.nomeEstabelecimento,
    nome: input.nome,
    email: input.email,
    senha: input.senha
  });

  res.status(202).json(out);
});

/**
 * Passo 2: confirma o e-mail, cria o estabelecimento e já deixa o dono logado — se a senha
 * digitada for a do cadastro (core/0027).
 *
 * Exposição: `200 { user, tenant }` + cookie httpOnly, exatamente como a 0002 terminava.
 * Token inválido, expirado ou já usado ⇒ **o mesmo** 400, com a mesma mensagem. Só quem tem
 * um token válido vê o resto: `400 SENHA_CADASTRO_INCORRETA`, `429` do teto de senhas erradas
 * e `503` com o Redis fora — nada disso é sondável sem o token.
 */
onboardingRoutes.post("/confirmar", confirmacaoRateLimiter, confirmacaoRateLimiterAgregado, async (req, res) => {
  const { token: tokenConfirmacao, senha } = ConfirmarCadastroInput.parse(req.body);

  const { token, user, tenant } = await container
    .resolve(ConfirmarCadastroService)
    .execute({ token: tokenConfirmacao, senha });

  setSessionCookie(res, token);
  res.status(200).json({ user, tenant });
});

/**
 * Descarta o cadastro pendente pelo link (core/0027, D8): a saída de quem esqueceu a senha do
 * cadastro e de quem foi alvo de um cadastro feito por outra pessoa. Só o token — não há senha a
 * provar nem nada a escolher.
 *
 * Exposição: `204` sem corpo; token inválido, vencido ou já usado ⇒ o MESMO `400
 * TOKEN_INVALIDO` da confirmação. Monta o par de limitadores da confirmação (o contador é
 * compartilhado entre as duas rotas, de propósito: é o mesmo token sendo usado).
 */
onboardingRoutes.post("/descartar", confirmacaoRateLimiter, confirmacaoRateLimiterAgregado, async (req, res) => {
  const { token } = DescartarCadastroInput.parse(req.body);

  await container.resolve(DescartarCadastroService).execute(token);

  res.status(204).end();
});

/**
 * Reenvio do link.
 *
 * Exposição: **sempre** `202` com corpo vazio — exista ou não cadastro pendente, esteja ou
 * não dentro dos limites. É a rota do trio onde não há usabilidade a ganhar diferenciando
 * (quem pede reenvio já sabe que se cadastrou), então ela não diferencia.
 */
onboardingRoutes.post("/reenviar", reenvioRateLimiter, reenvioRateLimiterAgregado, async (req, res) => {
  const input = ReenviarConfirmacaoInput.parse(req.body); // honeypot também aqui

  await container.resolve(ReenviarConfirmacaoService).execute(input.email);

  res.status(202).json({});
});

export { onboardingRoutes };
