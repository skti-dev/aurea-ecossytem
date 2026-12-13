import { generateSecret, generateSync, generateURI, verifySync } from "otplib";

/**
 * Segundo fator TOTP do super-admin (0008, RFC 6238).
 *
 * ## Por que uma biblioteca, e não 40 linhas de `node:crypto`
 *
 * O algoritmo é pequeno (HMAC-SHA1 sobre o passo de tempo, truncamento dinâmico), e a tentação
 * de escrevê-lo é real. Recusada: **segundo fator não é o lugar de estrear código.** O erro
 * típico não é o HMAC — é o base32, o alinhamento do passo ou a comparação, e nenhum deles
 * falha de forma visível. Um TOTP com base32 errado gera códigos que o app do celular nunca
 * confirma, e um com janela errada rejeita gente legítima de forma intermitente.
 *
 * ⚠️ **`otplib` v13 tem API funcional**, e não o singleton `authenticator` do v12 que a maior
 * parte dos exemplos na internet usa. Quem for atualizar exemplo antigo vai encontrar
 * `authenticator.check(...)` e não achar — é `verifySync({ token, secret, strategy })`.
 *
 * ## O relógio entra por parâmetro
 *
 * `agora` é argumento, nunca `new Date()` aqui dentro — mesma lição de
 * `derivarEstadoAssinatura` em `@aurea/contracts`. Sem isso o teste do segundo fator vira
 * refém do relógio: verificar um código gerado "agora" passa por acidente de timing, e o teste
 * que importa (um passo antes / dois passos depois) não é escrevível.
 */

/** Passo do TOTP, em segundos. 30 é o padrão que Google Authenticator e Authy assumem. */
const PERIODO_S = 30;

/**
 * Tolerância de verificação, **em segundos** (é isso que o `otplib` v13 espera — v12 contava
 * em passos, e confundir os dois dá uma janela 30× maior do que se pensa).
 *
 * 30s = um passo para cada lado. Cobre relógio de celular levemente adiantado e a pessoa que
 * digita o código no último segundo da janela.
 *
 * ⚠️ Não alargue "para reduzir suporte": cada passo a mais multiplica por 2 a chance de acerto
 * de quem chuta, e quem segura o chute é o bloqueio POR CONTA (`falhasTotp`), não isto.
 */
const TOLERANCIA_S = PERIODO_S;

/** Emissor mostrado no app autenticador. Fixo: identifica a plataforma, não o tenant. */
const EMISSOR = "Aurea (SeabraTech)";

/** Gera um segredo novo, em base32 — o formato que os apps autenticadores leem. */
export function gerarSegredoTotp(): string {
  return generateSecret();
}

/**
 * URI `otpauth://` do QR code. O rótulo é o e-mail do admin, para quem tem mais de uma conta
 * conseguir distinguir na lista do aplicativo.
 */
export function montarUriTotp(segredo: string, email: string): string {
  return generateURI({ strategy: "totp", issuer: EMISSOR, label: email, secret: segredo });
}

/**
 * O código confere neste instante?
 *
 * `agora` vem de fora (ver o cabeçalho). O `otplib` conta em segundos de época, daí o
 * `Math.floor(ms / 1000)`.
 */
export function conferirCodigoTotp(codigo: string, segredo: string, agora: Date): boolean {
  try {
    return verifySync({
      strategy: "totp",
      token: codigo,
      secret: segredo,
      epoch: Math.floor(agora.getTime() / 1000),
      period: PERIODO_S,
      epochTolerance: TOLERANCIA_S
    }).valid;
  } catch {
    // ⚠️ O `otplib` LANÇA (`TokenLengthError`) em token malformado em vez de devolver `false`.
    // Aqui isso vira `false`, e a conversão é deliberada: "o código não confere" é a resposta
    // certa para qualquer entrada que não seja um código válido, e um `throw` daqui subiria
    // como 500 pelo `errorHandler` — dando a um anônimo uma resposta DIFERENTE para entrada
    // malformada do que para código errado, que é um oráculo de graça numa rota de 2FA.
    //
    // O `AdminCodigoInput` (`^\d{6}$`) já barra isso antes de chegar aqui. Este catch existe
    // para a função ser segura para o PRÓXIMO chamador, que pode não vir pela rota.
    return false;
  }
}

/**
 * Gera o código válido num instante. **Só para teste e para o CLI** — a aplicação nunca gera
 * código, ela só confere. Exportado aqui em vez de duplicado no teste para que a geração e a
 * conferência usem exatamente os mesmos parâmetros: um teste que gera com `period` diferente do
 * de produção passa e não prova nada.
 */
/**
 * Como {@link conferirCodigoTotp}, mas devolve o **passo de tempo** (`floor(epoch / 30)`) que o código casou, ou
 * `null` se não confere (core/0044, anti-replay da reautenticação).
 *
 * O passo é o que permite "um código, uma escrita": quem consome guarda o último passo usado e recusa um passo igual
 * ou anterior. Sem ele, o mesmo código valeria por ~90 s (a janela ± tolerância) — o bastante para um código
 * capturado por XSS virar várias escritas.
 */
export function passoDoCodigoTotp(codigo: string, segredo: string, agora: Date): number | null {
  try {
    const r = verifySync({
      strategy: "totp",
      token: codigo,
      secret: segredo,
      epoch: Math.floor(agora.getTime() / 1000),
      period: PERIODO_S,
      epochTolerance: TOLERANCIA_S
    });
    // `timeStep` existe em runtime no resultado válido (otplib 13), mas o tipo público não o declara.
    const passo = (r as { timeStep?: unknown }).timeStep;
    return r.valid && typeof passo === "number" ? passo : null;
  } catch {
    // Mesmo motivo do `conferirCodigoTotp`: entrada malformada é "não confere", nunca um 500.
    return null;
  }
}

export function gerarCodigoTotp(segredo: string, agora: Date): string {
  return generateSync({
    strategy: "totp",
    secret: segredo,
    epoch: Math.floor(agora.getTime() / 1000),
    period: PERIODO_S
  });
}
