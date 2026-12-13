import { createHash, randomBytes } from "node:crypto";

/**
 * Token opaco **portador** enviado por e-mail (0006, promovido para `shared` pela 0007).
 *
 * Nasceu como token do link de confirmação de cadastro e subiu para cá quando a recuperação
 * de senha passou a precisar do mesmo mecanismo. A alternativa era `core/auth` importar de
 * `core/onboarding` — um domínio pegando infraestrutura emprestada de um irmão, que é o mesmo
 * formato que a 0006 corrigiu ao promover o transporte de e-mail para `shared/infra/email`.
 *
 * **Usos hoje:** confirmação de cadastro (0006) · redefinição de senha (0007) · **códigos de
 * recuperação do super-admin (0008)**. Os três compartilham as funções, e **só** elas: prazo,
 * uso único e teto de envio são de quem consome, porque são decisões de domínio e nos três
 * casos são diferentes (24h × 1h × sem prazo).
 *
 * ⚠️ O terceiro uso tem uma diferença que vale nomear: o código de recuperação **não viaja por
 * e-mail** — ele é exibido uma única vez na tela de ativação do TOTP e a pessoa o guarda. As
 * três propriedades abaixo continuam valendo (é por isso que ele reusa isto em vez de inventar
 * um mecanismo), mas o canal é outro, e por isso ele não tem prazo: o portador é o dono.
 *
 * INVARIANTE 3 — o token é um **portador**: quem o tem exerce o poder que ele carrega. Três
 * propriedades o seguram, e as três são exercidas por teste:
 *
 * 1. **Entropia** — 32 bytes (256 bits) de `randomBytes`. Adivinhar não é um ataque viável,
 *    então não existe "tentar de novo" a ser limitado.
 * 2. **Hasheado em repouso** — o banco guarda só o SHA-256. Um dump não permite confirmar
 *    cadastro nem redefinir senha de ninguém, e o valor em claro existe apenas dentro do
 *    e-mail enviado.
 * 3. **Uso único com prazo** — garantidos por quem consome, sempre pelo mesmo desenho: uma
 *    deleção **condicional** dentro da própria transação que aplica o efeito
 *    (`ConfirmarCadastroService` cria o tenant; `RedefinirSenhaService` grava a senha). Assim
 *    não existe desfecho em que o token foi gasto e o efeito não aconteceu.
 *
 * ⚠️ O valor em claro **nunca** vai para log, métrica, mensagem de erro ou corpo de resposta.
 */

/** Bytes de aleatoriedade do token. 32 = 256 bits. */
const BYTES_TOKEN = 32;

/**
 * Gera o token em claro — o único lugar onde ele existe fora do e-mail.
 *
 * `base64url` porque o token viaja na query string do link: sem `+`, `/` ou `=`, não há
 * escape a errar no meio do caminho (e-mail → navegador → nossa rota).
 */
export function gerarToken(): string {
  return randomBytes(BYTES_TOKEN).toString("base64url");
}

/**
 * Hash de armazenamento e de busca.
 *
 * SHA-256 sem sal de propósito: o token já é aleatório de 256 bits, então não há dicionário
 * a construir e o sal só impediria a busca por igualdade. Não confundir com senha — ali o
 * bcrypt é obrigatório justamente porque a entrada é de baixa entropia.
 *
 * A consulta é `findUnique({ tokenHash })`: ou o hash inteiro casa, ou não existe linha. Não
 * há oráculo de prefixo, então comparação de tempo constante seria cerimônia sem ganho.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
