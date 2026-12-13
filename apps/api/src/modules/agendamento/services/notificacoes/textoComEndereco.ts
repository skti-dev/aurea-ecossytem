import { limparTextoExibivel } from "@aurea/contracts";

/** Pontos que os navegadores tratam como ponto num domínio (IDNA): o ASCII e os ideográficos/largos. */
const PONTOS = "." + String.fromCharCode(0x3002, 0xff0e, 0xff61);
/**
 * Um domínio `x.tld`: o TLD vem COLADO no ponto e termina numa fronteira Unicode (lookahead, porque o `\b` do JS
 * não reconhece letra não ASCII). É o espaço depois do ponto que deixa "J. Silva" passar — não um mínimo antes
 * dele, que deixaria `t.ly` passar.
 */
const DOMINIO = new RegExp(`[\\p{L}\\p{N}-]+[${PONTOS}][\\p{L}]{2,}(?![\\p{L}\\p{N}])`, "u");

/**
 * O nome parece um endereço (URL, domínio ou e-mail)? (0032, D12, guard B1/R2-B1). Os clientes de e-mail
 * transformam domínios em link sozinhos, e o remetente é o da plataforma: um nome assim, no e-mail ao dono, é
 * phishing com o nosso remetente. Normaliza em NFKC antes (pontos e letras de largura cheia viram ASCII).
 * Falso positivo aceito: "Maria.Clara".
 */
export function pareceEndereco(nome: string): boolean {
  const s = nome.normalize("NFKC");
  return s.includes("://") || /www\./i.test(s) || s.includes("@") || DOMINIO.test(s);
}

/** Teto do nome do estabelecimento no "De:" (o nome vai até 120; o cliente de e-mail corta bem antes). */
export const MAX_NOME_REMETENTE = 60;

/**
 * O nome do estabelecimento para o remetente dos e-mails da reserva ao consumidor (core/0037, D5, #24) — ou `undefined`
 * (o `EMAIL_FROM` de sempre).
 *
 * ⚠️ **A ordem é a defesa** (G1 do `invariantes-guard` da 0037): limpar → cortar → `trim` → `pareceEndereco` sobre o
 * texto FINAL. Conferir antes do corte deixava o corte CRIAR um domínio: `…pix-banco.com1 hoje` não casa (o TLD não
 * termina em fronteira), mas cortado vira `…pix-banco.com`, e sairia no "De:" com o nosso domínio. O corte é por ponto
 * de código (`Array.from`), para não partir um emoji ao meio.
 */
export function nomeParaRemetente(nome: string | null | undefined): string | undefined {
  if (!nome) return undefined;
  const final = Array.from(limparTextoExibivel(nome)).slice(0, MAX_NOME_REMETENTE).join("").trim();
  if (!final || pareceEndereco(final)) return undefined;
  return final;
}
