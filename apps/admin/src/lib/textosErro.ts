import { codigoErro, mensagemErro, statusErro } from "./erros.js";

/**
 * Os textos dos desfechos que a área administrativa devolve — **mapeados por `code`, nunca por
 * status**.
 *
 * ## Por que num arquivo só, e testado
 *
 * Porque a superfície tem **dois `429` diferentes**, e eles significam coisas opostas para quem
 * está olhando a tela:
 *
 * - `ADMIN_BLOQUEADO` — **a conta** travou, depois de 5 códigos errados no segundo fator;
 * - `RATE_LIMITED` — **o IP** estourou a cota (5 tentativas de login a cada 15 minutos).
 *
 * Mapear por status manda "esta conta foi bloqueada" para quem só recarregou a página cinco
 * vezes. E a mensagem que a api devolve no `RATE_LIMITED` é "Muitas tentativas. Tente novamente
 * mais tarde." (`adminRateLimiter.ts:20-24`) — **"mais tarde" não é prazo**, e numa tela de
 * login isso é a diferença entre esperar e achar que quebrou. Por decisão do gate, a tela
 * **diz os 15 minutos** nos dois casos.
 *
 * ⚠️ **"Até" 15 minutos, não "15 minutos".** A janela do `express-rate-limit` é fixa: quem
 * estoura a cota no minuto 14 espera 1, não 15. O número é o **teto**. Prometer o teto como se
 * fosse o prazo seria mentir para cima — e o tempo exato não é mostrável, porque o `cors()` da
 * api não expõe os headers `RateLimit-*` ao JavaScript (`app.ts:26`, sem `exposedHeaders`).
 */
const TEXTOS: Record<string, string> = {
  INVALID_CREDENTIALS: "E-mail ou senha incorretos.",

  DESAFIO_INVALIDO: "O desafio expirou. Entre de novo.",

  CODIGO_INVALIDO: "Código incorreto. Confira o app autenticador e tente de novo.",

  // Os dois 429 — ver o docstring. Os dois dizem "15 minutos", e dizem coisas diferentes.
  ADMIN_BLOQUEADO: "Esta conta foi bloqueada por 15 minutos após 5 códigos errados.",
  RATE_LIMITED:
    "Você atingiu o limite de 5 tentativas erradas de entrada. Aguarde até 15 minutos e tente de novo.",

  // ⚠️ Sem este ramo, faltar `ADMIN_JWT_SECRET`/`ADMIN_TOTP_KEY` no servidor — ou os dois
  // segredos serem iguais, que a api recusa de propósito — aparece como "não foi possível
  // concluir" e parece api fora do ar.
  ADMIN_INDISPONIVEL: "A área administrativa não está configurada neste servidor.",

  TENANT_NOT_FOUND: "Estabelecimento não encontrado.",

  // core/0050 (C5): a repetição da alavanca chegou com o status já mudado por outra sessão. Nada foi gravado.
  STATUS_MUDOU: "O status deste estabelecimento mudou desde que a tela foi aberta. Confira e tente de novo.",

  // core/0044 — gestão das contas de super-admin.
  CODIGO_JA_USADO: "Este código já foi usado. Espere o próximo código do autenticador (até 30 segundos).",
  EMAIL_EM_USO:
    "Já existe um administrador com este e-mail. Se a criação anterior não mostrou a senha, use \"Redefinir senha\" nessa conta.",
  AUTO_DESATIVACAO: "Você não pode desativar a própria conta. Peça a outro administrador.",
  ADMIN_INATIVO: "Esta conta está desativada. Reative-a — a reativação já gera uma senha nova.",
  ADMIN_ATIVO: "Esta conta já está ativa.",
  ADMIN_NAO_ENCONTRADO: "Administrador não encontrado.",

  // core/0043 (CR11): a mensagem da api é a do lojista ("iniciar a cobrança"), que não descreve a
  // ressincronização. Aqui é o Stripe que não respondeu, ou a cobrança não está configurada no servidor.
  COBRANCA_INDISPONIVEL:
    "O Stripe não respondeu agora (ou a cobrança não está configurada neste servidor). Tente de novo em instantes.",

  UNAUTHENTICATED: "Sua sessão expirou. Entre de novo.",
  SESSAO_REVOGADA: "Sua sessão foi encerrada. Entre de novo."
};

/**
 * Texto amigável para um erro da área administrativa.
 *
 * Ordem: o `code` conhecido primeiro; depois a mensagem que a api mandou (o `VALIDATION_ERROR`
 * do zod cai aqui, e o texto dele já é específico do campo); e só então um genérico.
 *
 * ⚠️ **Não existe ramo para `403`** — não existe um único `403` em `/admin`. O bloqueio por
 * conta é `429`. Escrever um ramo para 403 seria código morto que esconde o 429 real.
 */
export function textoDoErro(e: unknown, padrao = "Não foi possível concluir."): string {
  const code = codigoErro(e);
  if (code && TEXTOS[code]) {
    return TEXTOS[code];
  }

  // Erro de rede: não houve resposta, então não há code nem mensagem da api.
  if (statusErro(e) === undefined) {
    return "Não foi possível falar com o servidor. Confira sua conexão.";
  }

  return mensagemErro(e, padrao);
}

/** O erro pede voltar ao passo da senha? (o desafio de 5 minutos morreu) */
export function pedeRecomecar(e: unknown): boolean {
  return codigoErro(e) === "DESAFIO_INVALIDO";
}

/** O erro trava o campo do código? (bloqueio de conta ou cota de IP) */
export function travaTentativas(e: unknown): boolean {
  const code = codigoErro(e);
  return code === "ADMIN_BLOQUEADO" || code === "RATE_LIMITED";
}
