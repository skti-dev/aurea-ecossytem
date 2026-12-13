import { z } from "zod";

/**
 * Regra de um NOME EXIBÍVEL (core/0016 → agendamento/0020) — fonte ÚNICA, usada por:
 * - `NomeEstabelecimento` (`core/estabelecimento.ts`): cadastro e alteração do nome do
 *   estabelecimento, escrito numa rota privada;
 * - `ConfirmarReservaInput.nome` (`modules/agendamento`): o nome do consumidor-final, escrito
 *   numa rota **pública e anônima**.
 *
 * ## Por que a validação é dura para um campo de texto "comum"
 *
 * Os dois nomes são **exibidos a outras pessoas** e vão para o **corpo de e-mails em texto puro**
 * que saem do domínio do Aurea (`RenderizarNotificacaoService`), além das mensagens de WhatsApp.
 * No caso do consumidor, quem escolhe o nome é o MESMO anônimo que escolhe o e-mail de destino, no
 * mesmo `POST`. Por isso a regra recusa:
 *
 * - **controles** (`\p{Cc}`, que inclui `\r \n \t`) e os **separadores de linha/parágrafo**
 *   (`U+2028`/`U+2029`): um nome com quebra de linha forja linhas "do sistema" num e-mail em
 *   texto puro;
 * - **controles bidirecionais** (`U+202A–U+202E`, `U+2066–U+2069`) e as **marcas** `U+200E`,
 *   `U+200F`, `U+061C`: fazem o texto ser LIDO diferente de como está GRAVADO — o truque clássico
 *   de disfarce;
 * - **invisíveis** (`U+200B`, `U+2060`, `U+FEFF`): um nome só deles passaria no mínimo de 2
 *   caracteres e apareceria em branco, ou idêntico a outro.
 *
 * **Continuam aceitos** o ZWJ `U+200D` (compõe emojis de família, profissão…) e o ZWNJ `U+200C`
 * (necessário em escritas como o persa). Acentos, emojis e pontuação comum passam.
 *
 * E exige **ao menos uma letra ou dígito** — um nome feito só de pontuação ou de espaços não
 * identifica ninguém.
 *
 * ⚠️ **Os caracteres proibidos estão escritos como ESCAPE (`\uXXXX`) no fonte, nunca literais.**
 * Um caractere bidi literal num fonte é o ataque "Trojan Source": o editor mostra uma coisa e o
 * compilador lê outra. `texto.spec.ts` lê este arquivo e reprova qualquer invisível literal.
 */
const PROIBIDOS =
  /[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C\u200B\u2060\uFEFF]/u;

/** Os mesmos `PROIBIDOS`, global — para LIMPAR na leitura em vez de recusar na escrita. */
const PROIBIDOS_GLOBAL = new RegExp(PROIBIDOS.source, "gu");

/**
 * Limpa um texto exibível na LEITURA (agendamento/0032): troca os caracteres de `PROIBIDOS` por espaço e
 * colapsa os espaços. Para linhas gravadas antes de a escrita recusá-los (o nome do consumidor só é
 * validado desde a 0020) que vão para um e-mail. A escrita continua RECUSANDO, com `nomeExibivel`.
 */
export function limparTextoExibivel(s: string): string {
  return s.replace(PROIBIDOS_GLOBAL, " ").replace(/\s+/g, " ").trim();
}

/** Ao menos um caractere que identifica alguma coisa. */
const TEM_LETRA_OU_DIGITO = /[\p{L}\p{N}]/u;

/**
 * O schema de um nome exibível entre `min` e `max` caracteres, medidos DEPOIS do `trim`.
 *
 * `trim` NO schema (e não só no service): o mínimo e o máximo medem o texto que de fato é
 * gravado, e quem escreve não tem como divergir de quem valida.
 */
export function nomeExibivel(min: number, max: number) {
  return z
    .string()
    .trim()
    .min(min, `Informe um nome com ao menos ${min} caracteres.`)
    .max(max, `O nome pode ter no máximo ${max} caracteres.`)
    .refine((v) => !PROIBIDOS.test(v), {
      message: "O nome não pode ter quebras de linha, tabulações nem caracteres invisíveis."
    })
    .refine((v) => TEM_LETRA_OU_DIGITO.test(v), {
      message: "O nome precisa ter ao menos uma letra ou número."
    });
}

/**
 * Regra de um TEXTO EXIBÍVEL curto (agendamento/0025 — a observação de uma opção): os MESMOS
 * caracteres proibidos do `nomeExibivel` (controles, quebras de linha, bidi, invisíveis), com
 * mensagens de texto, e sem exigir letra ou dígito ("#FF00AA" é uma cor válida de se escrever).
 *
 * O texto é escrito por um consumidor ANÔNIMO. Ele não vai para e-mail nenhum (0021, #85), mas
 * aparece para o lojista no painel e na página da reserva, e em nenhum lugar pode forjar linhas.
 */
export function textoExibivel(min: number, max: number) {
  return z
    .string()
    .trim()
    .min(min, min === 1 ? "Escreva a observação." : `Escreva ao menos ${min} caracteres.`)
    .max(max, `A observação pode ter no máximo ${max} caracteres.`)
    .refine((v) => !PROIBIDOS.test(v), {
      message: "A observação não pode ter quebras de linha nem caracteres invisíveis."
    });
}
