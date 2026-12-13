import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Cifra simétrica autenticada para segredo em repouso (0008).
 *
 * ## Por que existe
 *
 * O segredo TOTP do super-admin não pode ficar em claro no banco: um dump entregaria o segundo
 * fator de todos os admins, e o 2FA passaria a proteger só contra senha vazada — metade do que
 * ele existe para fazer. Note o contraste com o resto do sistema, que é deliberado:
 *
 * - **senha** → `bcrypt`. Hash de mão única, porque nunca precisamos do valor de volta.
 * - **token de link** → `SHA-256`. Idem, e a entrada já tem 256 bits.
 * - **segredo TOTP** → **cifra**, porque ele é o único que precisa ser **recuperado** para
 *   validar o código a cada login. Hash não serve aqui, e é por isso que a chave existe.
 *
 * ## AES-256-GCM, não CBC
 *
 * GCM é cifra **autenticada**: a tag de 16 bytes faz a decifragem FALHAR se o texto cifrado for
 * adulterado. Com CBC, trocar bytes no banco produziria um "segredo" diferente e silencioso —
 * e um segredo TOTP silenciosamente trocado é uma conta que ninguém mais consegue abrir, sem
 * erro nenhum apontando para a causa.
 *
 * ## Formato em repouso
 *
 * `base64(iv) . base64(tag) . base64(cifrado)`, separados por `.` — três campos numa coluna só,
 * porque três colunas para um valor indivisível convidam alguém a atualizar duas e esquecer a
 * terceira. O IV é **aleatório por registro**: reusar IV em GCM quebra a cifra, não só a
 * privacidade daquele registro.
 *
 * ⚠️ **Limitação declarada:** a chave vive no ambiente da própria aplicação. Isto protege
 * **dump de banco**, que é a ameaça realista (backup vazado, réplica mal configurada, acesso de
 * leitura a mais). Não protege comprometimento do host — quem executa código no servidor lê a
 * env. Um KMS resolveria, e não existe no projeto; dizer isso é melhor que sugerir uma garantia
 * que não temos.
 */

const ALGORITMO = "aes-256-gcm";
/** 96 bits — o tamanho recomendado para GCM (evita o rederivamento interno do IV). */
const BYTES_IV = 12;
const BYTES_TAG = 16;
const BYTES_CHAVE = 32;

/**
 * Deriva a chave da env. Lançar aqui é intencional: sem chave não existe cifra, e o caminho de
 * chamada já está atrás do `exigeConfiguracaoAdmin` (503).
 *
 * ⚠️ Chave de tamanho errado é erro de configuração, não de entrada — e recusar no ato é o que
 * impede um `ADMIN_TOTP_KEY` truncado de virar "funciona hoje, não decifra amanhã".
 */
function chaveDe(chaveBase64: string): Buffer {
  const chave = Buffer.from(chaveBase64, "base64");
  if (chave.length !== BYTES_CHAVE) {
    throw new Error(
      `ADMIN_TOTP_KEY precisa ter ${BYTES_CHAVE} bytes em base64 (tem ${chave.length}).`
    );
  }
  return chave;
}

/** Cifra um texto. Cada chamada usa um IV novo, então o mesmo valor nunca produz a mesma saída. */
export function cifrar(texto: string, chaveBase64: string): string {
  const iv = randomBytes(BYTES_IV);
  const cipher = createCipheriv(ALGORITMO, chaveDe(chaveBase64), iv);
  const cifrado = Buffer.concat([cipher.update(texto, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString("base64"), tag.toString("base64"), cifrado.toString("base64")].join(".");
}

/**
 * Decifra. **Lança** se o valor foi adulterado, se a chave é outra ou se o formato não bate —
 * os três colapsam no mesmo erro de propósito: quem chama não tem nada a fazer de diferente em
 * cada caso, e distinguir só daria a um atacante com acesso de escrita ao banco um oráculo
 * sobre a chave.
 */
export function decifrar(valor: string, chaveBase64: string): string {
  const partes = valor.split(".");
  if (partes.length !== 3) {
    throw new Error("Valor cifrado em formato inválido.");
  }

  const [ivB64, tagB64, cifradoB64] = partes as [string, string, string];
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");

  if (iv.length !== BYTES_IV || tag.length !== BYTES_TAG) {
    throw new Error("Valor cifrado em formato inválido.");
  }

  const decipher = createDecipheriv(ALGORITMO, chaveDe(chaveBase64), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(Buffer.from(cifradoB64, "base64")),
    decipher.final()
  ]).toString("utf8");
}
