import addressparser from "nodemailer/lib/addressparser";
import { limparTextoExibivel } from "@aurea/contracts";

/** O nome de exibição da plataforma quando o `EMAIL_FROM` não traz um. */
const MARCA_PADRAO = "Aurea";

/** O `from` que o nodemailer aceita: a string de hoje, ou o objeto com nome e endereço (ele codifica o nome). */
export type Remetente = string | { name: string; address: string };

/**
 * O remetente de um e-mail (core/0037, D5, #24).
 *
 * Sem `nome`, devolve o `EMAIL_FROM` como está — é o remetente de todo e-mail do núcleo e dos avisos ao dono. Com
 * `nome` (o do estabelecimento, nos e-mails da reserva ao consumidor), o ENDEREÇO continua o do `EMAIL_FROM` — o SPF e o
 * DKIM são os nossos — e só o nome de exibição muda: `"<nome> via <marca>"`. O "via" fica sempre: o domínio é nosso, e
 * quem recebe precisa saber quem envia.
 *
 * ⚠️ A neutralização do nome (limpar → cortar → `pareceEndereco`) é de quem RENDERIZA (`nomeParaRemetente`, no
 * agendamento), num lugar só e nessa ordem (G1 do `invariantes-guard`). Aqui o `limparTextoExibivel` é só defesa: um
 * chamador futuro que esqueça a neutralização ainda não põe quebra de linha no cabeçalho.
 *
 * O `EMAIL_FROM` é lido pelo `addressparser` do próprio nodemailer (CR11): `Nome <x>`, `"Nome" <x>` e `x` puro.
 */
export function montarRemetente(emailFrom: string, nome?: string): Remetente {
  const limpo = nome ? limparTextoExibivel(nome) : "";
  if (!limpo) return emailFrom;

  const [primeiro] = addressparser(emailFrom, { flatten: true });
  if (!primeiro?.address) return emailFrom;

  const marca = primeiro.name ? limparTextoExibivel(primeiro.name) || MARCA_PADRAO : MARCA_PADRAO;
  return { name: `${limpo} via ${marca}`, address: primeiro.address };
}
