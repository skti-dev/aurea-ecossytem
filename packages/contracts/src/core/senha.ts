import { z } from "zod";

/**
 * Política de senha do assinante (0006).
 *
 * **Puro e determinístico**, no mesmo espírito de `assinatura.ts` e `slug.ts`: é a MESMA
 * função que o painel usa para desenhar o indicador de força e que a API usa para recusar a
 * senha fraca. Duas implementações divergiriam, e a que divergisse a favor do atacante seria
 * a do servidor — que é a única que importa.
 *
 * ## Por que não há regra de composição obrigatória
 *
 * A tentação é exigir maiúscula + número + símbolo. A NIST SP 800-63B §5.1.1.2 desaconselha
 * isso desde 2017, e o motivo é observável: composição obrigatória empurra todo mundo para
 * `Senha@123` — onze caracteres, quatro classes, e presente em qualquer lista de senhas
 * vazadas. Comprimento + lista de bloqueio + contexto recusa **mais** senhas ruins e recusa
 * **menos** senhas boas (uma frase longa passa, e é mais fácil de lembrar).
 *
 * A divisão de trabalho é o desenho todo:
 * - `problemasDaSenha` é o **piso** — o que a API recusa. Não exige variedade.
 * - `avaliarForcaSenha` é o **indicador** — o que a tela mostra. Premia variedade.
 */

/** Piso de comprimento. Vale só para senhas NOVAS — o login continua aceitando as antigas. */
export const SENHA_MIN = 10;

/**
 * Teto de comprimento. É o limite do **bcrypt** (72 bytes), não uma preferência: acima disso
 * o algoritmo trunca em silêncio, e uma senha truncada é mais fraca do que a pessoa pensa.
 * Herdado da 0002 e intocado.
 */
export const SENHA_MAX = 72;

/** Níveis do indicador, do pior para o melhor. */
export type NivelSenha = "muito_fraca" | "fraca" | "razoavel" | "forte";

/**
 * Senhas mais usadas (PT-BR + EN) e variações óbvias. Não é um Have-I-Been-Pwned — é o piso
 * barato que pega o grosso. Fica aqui, e não numa rede externa, porque a validação precisa
 * ser síncrona, offline e igual nos dois lados.
 *
 * Não exportada de propósito: é detalhe de implementação do piso, não contrato.
 */
const BLOQUEADAS: readonly string[] = [
  "123456", "1234567", "12345678", "123456789", "1234567890", "12345678910",
  "123123123", "111111111", "000000000", "987654321", "1234512345",
  "senha", "senha123", "senha1234", "senha12345", "minhasenha", "suasenha",
  "password", "password1", "password123", "passw0rd", "p@ssword", "p@ssw0rd",
  "qwerty", "qwerty123", "qwertyuiop", "asdfghjkl", "zxcvbnm", "qwertyui",
  "abc123456", "a1b2c3d4", "abcd1234", "abcdefghij", "aaaaaaaaaa",
  "brasil", "brasil123", "saopaulo", "riodejaneiro", "corinthians", "flamengo",
  "palmeiras", "gremio", "internacional", "santos", "vasco", "cruzeiro",
  "administrador", "admin", "admin123", "admin1234", "administrator",
  "usuario", "usuario123", "teste", "teste123", "testando", "teste1234",
  "iloveyou", "welcome", "welcome123", "letmein", "monkey", "dragon",
  "futebol", "futebol123", "amoreterno", "teamo", "euteamo", "familia",
  "deusefiel", "deusnocomando", "jesuscristo", "jesusteama", "deusebom",
  "changeme", "trocaresta", "novasenha", "primeiraacesso", "primeiroacesso",
  "barbearia", "salaodebeleza", "cabeleireiro", "estetica", "manicure",
  "aurea", "aurea123", "seabratech", "seabra123", "agendamento",
  "1q2w3e4r", "1qaz2wsx", "zaq12wsx", "qazwsxedc", "asdasdasd",
  "master", "masterkey", "shadow", "superman", "batman", "pokemon",
  "princess", "sunshine", "football", "baseball", "starwars", "computer",
  "internet", "samsung", "google123", "facebook", "whatsapp", "instagram"
];

/** Minúsculo, sem acento, sem espaço — para comparar senha e contexto na mesma régua. */
function normalizar(texto: string): string {
  return texto
    .normalize("NFD") // separa cada letra do seu diacrítico
    .replace(/[\u0300-\u036f]/g, "") // remove os diacríticos (acentos, cedilha)
    .toLowerCase()
    .replace(/\s+/g, "");
}

/** A senha é um caractere repetido do começo ao fim? (`aaaaaaaaaa`) */
function repeticaoUnica(s: string): boolean {
  return s.length > 0 && new Set(s).size === 1;
}

/** A senha é uma corrida do teclado/alfabeto/números? (`123456789`, `abcdefghij`) */
function sequenciaSimples(s: string): boolean {
  if (s.length < 4) return false;
  let crescente = true;
  let decrescente = true;
  for (let i = 1; i < s.length; i++) {
    const delta = s.charCodeAt(i) - s.charCodeAt(i - 1);
    if (delta !== 1) crescente = false;
    if (delta !== -1) decrescente = false;
  }
  return crescente || decrescente;
}

/**
 * Fatia o contexto (nome, e-mail, nome do estabelecimento) em pedaços comparáveis.
 * Pedaços curtos são descartados: barrar "ana" proibiria metade das senhas do mundo por
 * conter três letras comuns, e a regra viraria ruído em vez de proteção.
 */
function pedacosDoContexto(contexto: readonly string[]): string[] {
  const pedacos = new Set<string>();

  for (const bruto of contexto) {
    if (!bruto) continue;
    const inteiro = normalizar(bruto);
    if (inteiro.length >= 4) pedacos.add(inteiro);

    // Quebra em palavras e nas partes do e-mail: "ze@barbearia.com" vira "ze", "barbearia",
    // "com" — e é "barbearia" que a pessoa vai querer usar de senha.
    for (const parte of bruto.split(/[\s@._\-+]+/)) {
      const p = normalizar(parte);
      if (p.length >= 4) pedacos.add(p);
    }
  }

  // "com", "www" e afins entram como ruído do e-mail e não dizem nada sobre a pessoa.
  for (const inutil of ["com", "www", "mail", "gmail", "hotmail", "outlook", "yahoo"]) {
    pedacos.delete(inutil);
  }

  return [...pedacos];
}

/**
 * O PISO — o que a API recusa. Devolve os motivos em PT-BR (vazio = senha aceita).
 *
 * `contexto` são os outros dados do cadastro (nome, e-mail, nome do estabelecimento). É
 * opcional porque o schema de campo não enxerga os campos vizinhos; a checagem cruzada
 * acontece no `superRefine` do objeto (ver `OnboardingInput`).
 */
export function problemasDaSenha(senha: string, contexto: readonly string[] = []): string[] {
  const motivos: string[] = [];

  if (senha.length < SENHA_MIN) {
    motivos.push(`Use pelo menos ${SENHA_MIN} caracteres.`);
  }
  if (senha.length > SENHA_MAX) {
    motivos.push(`Use no máximo ${SENHA_MAX} caracteres.`);
  }

  const n = normalizar(senha);

  if (BLOQUEADAS.includes(n)) {
    motivos.push("Essa senha é muito comum. Escolha outra.");
  }
  if (repeticaoUnica(n) || sequenciaSimples(n)) {
    motivos.push("Evite repetir o mesmo caractere ou seguir a ordem do teclado.");
  }

  // Senha derivada dos próprios dados do cadastro: qualquer um que veja o estabelecimento
  // adivinha. Vale nos dois sentidos — a senha conter o dado, ou o dado conter a senha.
  const pedacos = pedacosDoContexto(contexto);
  if (n.length > 0 && pedacos.some((p) => n.includes(p) || p.includes(n))) {
    motivos.push("Não use seu nome, seu e-mail ou o nome do estabelecimento na senha.");
  }

  return motivos;
}

/** Quantas classes de caractere a senha usa (minúscula, maiúscula, dígito, símbolo). */
function variedade(senha: string): number {
  let n = 0;
  if (/[a-z]/.test(senha)) n++;
  if (/[A-Z]/.test(senha)) n++;
  if (/[0-9]/.test(senha)) n++;
  if (/[^a-zA-Z0-9]/.test(senha)) n++;
  return n;
}

/**
 * O INDICADOR — o que a tela mostra enquanto a pessoa digita.
 *
 * Premia o que o piso não exige: comprimento acima do mínimo e variedade. Uma senha que só
 * passa raspando no piso sai como `fraca` — aceita, e honestamente rotulada como o degrau
 * mais baixo do que é aceito.
 *
 * `motivos` aqui são **dicas de melhoria**, não recusas — o oposto de `problemasDaSenha`.
 */
export function avaliarForcaSenha(
  senha: string,
  contexto: readonly string[] = []
): { nivel: NivelSenha; pontos: 0 | 1 | 2 | 3 | 4; motivos: string[] } {
  // Enquanto não passa no piso, não há força a exibir: mostrar "razoável" para algo que o
  // servidor vai recusar seria mentir para quem está digitando.
  const problemas = problemasDaSenha(senha, contexto);
  if (problemas.length > 0) {
    return { nivel: "muito_fraca", pontos: 0, motivos: problemas };
  }

  let pontos = 1; // passou no piso
  if (senha.length >= 14) pontos++;
  if (senha.length >= 18) pontos++;
  if (variedade(senha) >= 3) pontos++;
  if (pontos > 4) pontos = 4;

  const motivos: string[] = [];
  if (senha.length < 14) motivos.push("Senhas mais longas são bem mais difíceis de quebrar.");
  if (variedade(senha) < 3) motivos.push("Misturar letras, números e símbolos ajuda.");

  const nivel: NivelSenha =
    pontos >= 3 ? "forte" : pontos === 2 ? "razoavel" : "fraca";

  return { nivel, pontos: pontos as 0 | 1 | 2 | 3 | 4, motivos };
}

/**
 * Schema de campo da senha nova. Aplica o piso que **não** depende dos outros campos.
 *
 * ⚠️ A regra de **contexto** (não usar nome/e-mail/estabelecimento) NÃO cabe aqui: um schema
 * de string não enxerga os campos vizinhos. Ela é aplicada no `superRefine` do objeto que
 * contém os dois — ver `OnboardingInput` em `./index.ts`. Usar só `SenhaForte` e esquecer o
 * refine do objeto deixaria passar `barbeariadoze1`.
 */
export const SenhaForte = z.string().superRefine((valor, ctx) => {
  for (const message of problemasDaSenha(valor)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message });
  }
});
