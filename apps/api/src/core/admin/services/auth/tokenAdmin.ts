import jwt, { type SignOptions } from "jsonwebtoken";
import { MINUTOS_DESAFIO_ADMIN } from "@aurea/contracts";
import { env } from "../../../../env";
import { AppError } from "../../../../shared/errors/AppError";
import { segredosAdmin } from "../../http/exigeConfiguracaoAdmin";

/**
 * Tokens da área administrativa (0008) — **sessão** e **desafio**, e a diferença entre eles é
 * de segurança, não de conveniência.
 *
 * ## Dois tipos, um segredo, e o `typ` os separa
 *
 * - `typ: "admin"` — a **sessão**. Vale `ADMIN_JWT_EXPIRES_IN` e abre `/admin/*`.
 * - `typ: "desafio"` — o **meio do login**. Vale `MINUTOS_DESAFIO_ADMIN` (5 minutos, `@aurea/contracts`) e não abre
 *   absolutamente nada: ele
 *   só prova que a senha daquela conta já conferiu, e é aceito pelas rotas do segundo fator.
 *
 * ⚠️ O `ensureAdmin` recusa qualquer token cujo `typ` não seja `"admin"`. Sem essa checagem,
 * um `desafioToken` — que é emitido ANTES do segundo fator — seria uma sessão, e o TOTP viraria
 * decoração: bastaria parar no meio do login e usar o que veio na resposta.
 *
 * ## Por que o segredo é próprio, e não o `JWT_SECRET` com uma claim
 *
 * Com segredo distinto, um token do painel **não passa nem no `jwt.verify`** — a separação é
 * criptográfica e não depende de ninguém lembrar de comparar um campo numa refatoração futura.
 * É a decisão **D8**, e o `exigeConfiguracaoAdmin` a torna verificada em vez de pretendida ao
 * recusar a superfície inteira quando os dois segredos coincidem.
 */

interface PayloadAdmin {
  sub: string;
  typ: "admin" | "desafio";
  iat?: number;
}

/** Emite a sessão do admin. Vai no CORPO da resposta — nunca em cookie (decisão **D1**). */
export function emitirTokenAdmin(adminId: string): string {
  const opcoes: SignOptions = {
    subject: adminId,
    // Mesmo `as` que `emitirTokenSessao` usa: os tipos do `jsonwebtoken` querem o literal
    // (`"8h"`), e o valor vem do ambiente como `string`.
    expiresIn: env.ADMIN_JWT_EXPIRES_IN as SignOptions["expiresIn"]
  };
  return jwt.sign({ typ: "admin" }, segredosAdmin().jwt, opcoes);
}

/** Emite o desafio de segundo fator. **Não é sessão.** */
export function emitirDesafioAdmin(adminId: string): string {
  const opcoes: SignOptions = {
    subject: adminId,
    expiresIn: `${MINUTOS_DESAFIO_ADMIN}m`
  };
  return jwt.sign({ typ: "desafio" }, segredosAdmin().jwt, opcoes);
}

/**
 * Lê o `sub` de um desafio válido.
 *
 * Expirado, forjado ou com `typ` errado colapsam no MESMO erro: quem está no meio do login não
 * tem ação diferente a tomar em cada caso — recomeça —, e distinguir contaria a quem sonda se
 * um desafio existiu.
 *
 * ⚠️ Recusar `typ: "admin"` aqui fecha o sentido inverso: uma sessão válida não pode ser usada
 * como desafio para, por exemplo, reativar o TOTP sem passar pela senha.
 */
export function lerDesafioAdmin(token: string): string {
  const invalido = new AppError(
    "Desafio inválido ou expirado. Entre novamente.",
    401,
    "DESAFIO_INVALIDO"
  );

  let payload: PayloadAdmin;
  try {
    payload = jwt.verify(token, segredosAdmin().jwt) as PayloadAdmin;
  } catch {
    throw invalido;
  }

  if (payload.typ !== "desafio" || !payload.sub) {
    throw invalido;
  }

  return payload.sub;
}

/** Lê a sessão. Usado só pelo `ensureAdmin`; erros de verificação são dele. */
export function verificarTokenAdmin(token: string): PayloadAdmin {
  return jwt.verify(token, segredosAdmin().jwt) as PayloadAdmin;
}
