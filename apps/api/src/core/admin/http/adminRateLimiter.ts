import rateLimit from "express-rate-limit";
import { chaveDoIp, chaveDoIp56, FATOR_AGREGADO_56 } from "../../../shared/http/ipAnonimo";

/**
 * INVARIANTE 3 — limites das rotas anônimas da área administrativa (0008).
 *
 * `/admin/*` é superfície **privada**, mas o login dela é anônimo e é o alvo mais valioso do
 * sistema: uma conta que enxerga todos os tenants. Por isso ela recebe o mesmo tratamento de
 * endurecimento da superfície pública.
 *
 * ⚠️ **Nenhum destes limites fecha o segundo fator, e isso precisa estar dito para ninguém
 * confiar neles como se fechasse.** São 10^6 combinações de 6 dígitos numa janela de 30
 * segundos, e rotacionar IP é barato. Quem fecha o TOTP é o bloqueio **POR CONTA**
 * (`PlatformAdmin.falhasTotp` + `bloqueadoAte`, decisão **D9**) — fora do alcance de quem
 * ataca, porque ele não escolhe qual conta está atacando sem saber a senha dela.
 *
 * Estes limites existem para **custo** (bcrypt, banco, CPU) e para conter varredura de e-mails.
 * Mesma forma do aviso que o `core/auth/http/authRateLimiter.ts` carrega sobre e-mail-bombing.
 *
 * Chave (core/0026, D2): a REDE /64 do IPv6 (`chaveDoIp`; IPv4 segue o endereço) com o teto de sempre (contando só
 * ERRO desde a core/0043 — ver `SO_ERRO_CONTA`), e um AGREGADO
 * pelo bloco /56 (`chaveDoIp56`, teto `FATOR_AGREGADO_56` vezes o da rede) logo depois na rota. Também aqui: sem o
 * agregado, quem tem um /56 tentaria 256 × 5 senhas por janela contra a conta que vê todos os tenants, e um punhado de
 * operadores internos não chega a 20 tentativas em 15 min. O `core/limitadoresAnonimos.gate.spec.ts` trava.
 */

/**
 * ⚠️ **Só ERRO conta** (`skipSuccessfulRequests`, core/0043, #57, D3).
 *
 * A sessão do admin é um bearer em memória (D1 da 0008): recarregar a página desloga, e cada recarga custa
 * um login inteiro (senha + código). Contando os acertos, cinco F5 esgotavam a cota de 5 por 15 min e o
 * operador ficava trancado fora — sem ninguém atacando. A saída **não** é guardar o token (regra 1 do
 * `apps/admin/CLAUDE.md`); é parar de cobrar pelo acerto.
 *
 * O que isto afrouxa, por escrito: quem **já tem a senha** pode pedir desafios sem teto por IP — e, numa
 * conta ainda sem TOTP, girar o segredo pendente a cada login. Nenhum dos dois dá sessão: o código errado
 * continua contando (10/15 min por rede) e o bloqueio **por conta** (D9) é o que fecha o segundo fator.
 * Quem não tem a senha recebe `401` em todo ramo (`AutenticarAdminService`), e o `401` continua contando.
 * ⚠️ "Sucesso" é status `< 400`: se o login um dia responder `200` para senha errada, este limitador
 * deixa de contar o erro em silêncio (R2 da spec — o teste HTTP do D3 é quem avisa).
 */
const SO_ERRO_CONTA = true;

const resposta = {
  status: "error",
  message: "Muitas tentativas. Tente novamente mais tarde.",
  code: "RATE_LIMITED"
};

/**
 * Login: 5 por rede a cada 15 minutos.
 *
 * Mais apertado que o do assinante (10/15min) de propósito: lá existem milhares de contas
 * legítimas errando a senha; aqui existe um punhado de operadores internos, e uma rajada de
 * tentativas é anomalia, não uso.
 */
export const adminLoginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp,
  skipSuccessfulRequests: SO_ERRO_CONTA,
  message: resposta
});

export const adminLoginRateLimiterAgregado = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5 * FATOR_AGREGADO_56,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp56,
  skipSuccessfulRequests: SO_ERRO_CONTA,
  message: resposta
});

/**
 * Rotas de desafio (TOTP, ativação, código de recuperação): 10 por rede a cada 15 minutos.
 *
 * Mais folgado que o login porque quem chegou aqui **já provou a senha** e pode legitimamente
 * errar o código: relógio dessincronizado, dígito trocado, código que virou entre ler e digitar.
 */
export const adminDesafioRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp,
  skipSuccessfulRequests: SO_ERRO_CONTA,
  message: resposta
});

export const adminDesafioRateLimiterAgregado = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10 * FATOR_AGREGADO_56,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: chaveDoIp56,
  skipSuccessfulRequests: SO_ERRO_CONTA,
  message: resposta
});

/** Só para testes: zera a rede e o bloco de cada IP nos limitadores do admin (o `resetKey` quer a CHAVE). */
export async function reiniciarLimitadoresAdminParaTestes(
  ips: readonly string[] = ["::ffff:127.0.0.1", "127.0.0.1", "::1"]
): Promise<void> {
  for (const ip of ips) {
    for (const l of [adminLoginRateLimiter, adminDesafioRateLimiter]) await l.resetKey(chaveDoIp({ ip }));
    for (const l of [adminLoginRateLimiterAgregado, adminDesafioRateLimiterAgregado]) await l.resetKey(chaveDoIp56({ ip }));
  }
}
