/**
 * Link de conversa do WhatsApp (`wa.me`) — 0016.
 *
 * NÃO é um canal de notificação. Nada é enviado pela infra do Aurea: isto só monta a URL que
 * abre a conversa no aplicativo do usuário, com um texto sugerido. Quem envia é a pessoa, do
 * próprio número dela. Por isso não há custo, template aprovado, WABA nem opt-in da Meta —
 * ver `specs/system/spikes/0017-motor-whatsapp/decisao.md`.
 */

/** Menor quantidade de dígitos que ainda pode ser um telefone internacional (E.164 mín. 8). */
const MIN_DIGITOS = 8;
/** Teto de dígitos do E.164 (15) — acima disso o número está corrompido, não "longo". */
const MAX_DIGITOS = 15;

/**
 * Limite de caracteres do texto sugerido. URLs muito longas são truncadas ou recusadas por
 * navegadores e pelo próprio WhatsApp; 1.000 caracteres deixa margem confortável mesmo depois
 * do percent-encoding (que pode triplicar o tamanho de um texto acentuado).
 */
export const LIMITE_TEXTO_WHATSAPP = 1000;

/**
 * Deixa só os dígitos do telefone. O `wa.me` **não aceita o `+`** do E.164 (nem espaço,
 * parêntese ou hífen) — `+55 (21) 99999-0000` tem de virar `5521999990000`. Esta é a pegadinha
 * número um do recurso: com o `+` o link abre uma conversa vazia, sem erro visível.
 */
export function somenteDigitos(telefone: string): string {
  return telefone.replace(/\D/g, "");
}

/**
 * Monta `https://wa.me/<digitos>?text=<texto>`.
 *
 * Devolve `null` — em vez de uma URL quebrada — quando o número não sobrevive à normalização
 * (vazio, curto ou longo demais). Quem chama usa isso para simplesmente não renderizar o botão,
 * de modo que um dado ruim no banco nunca vira um link que abre conversa com o número errado.
 *
 * O texto vai por `encodeURIComponent`, que codifica `&`, `#`, `?`, `=` e `/`. Isso é o que
 * impede que um texto de origem não confiável (ex.: o nome que o consumidor anônimo digitou na
 * tela pública) injete parâmetros na query string. O esquema é fixo em `https://`, então não há
 * caminho para `javascript:` nem para outro host.
 */
export function montarLinkWhatsApp(telefone: string, texto = ""): string | null {
  const digitos = somenteDigitos(telefone);
  if (digitos.length < MIN_DIGITOS || digitos.length > MAX_DIGITOS) return null;

  const base = `https://wa.me/${digitos}`;
  const limitado = texto.slice(0, LIMITE_TEXTO_WHATSAPP);
  return limitado ? `${base}?text=${encodeURIComponent(limitado)}` : base;
}

/**
 * Telefone para LER (agendamento/0043): o E.164 que o banco guarda (`+5521999990000`) vira `+55 (21) 99999-0000` —
 * 13 dígitos com o celular de 9, 12 com o fixo de 8 (`+55 (21) 3333-4444`). Só o Brasil (`55`): um português
 * (`+351 912 345 678`) também tem 12 dígitos e sairia `+35 (19)…`. Outro país ou dado antigo volta como veio —
 * melhor um número cru do que um agrupado errado. Só exibição — o que se guarda e o
 * que vai no link continua sendo o E.164.
 */
export function formatarTelefone(telefone: string): string {
  const d = somenteDigitos(telefone);
  if (!d.startsWith("55") || (d.length !== 12 && d.length !== 13)) return telefone;
  const corte = d.length === 13 ? 9 : 8;
  return `+${d.slice(0, 2)} (${d.slice(2, 4)}) ${d.slice(4, corte)}-${d.slice(corte)}`;
}
