import type { MensagemSugerida } from "@aurea/ui";
import { descreverServicoComEscolhas, type ReservaPainel } from "@aurea/contracts";
import { diaCivilDoISO, horaDoISO, rotuloDiaCivil } from "./horario";
import { nomeDoCliente } from "./nomeCliente";

/**
 * Mensagens sugeridas para o lojista falar com o cliente pelo WhatsApp (0016).
 *
 * ⚠️ NÃO é um canal de notificação — de propósito não mora em `services/notificacoes` nem carrega
 * "canal" no nome. Nada sai pela infra do Aurea: isto só monta o texto que vai pré-preenchido na
 * conversa que o lojista abre no WhatsApp dele. Ver `specs/system/spikes/0017-motor-whatsapp/`.
 *
 * 🔒 EXPOSIÇÃO MÍNIMA: o texto usa apenas nome, serviço, profissional, data/hora e o nome do
 * estabelecimento. **Nenhum identificador interno** (`reserva.id`, `item.id`, `tenantId`, token
 * do self-service) pode entrar aqui — a mensagem sai do nosso controle no instante em que o
 * lojista a envia.
 */

/**
 * Pontos que separam um domínio — o ASCII e os que o IDNA trata como ponto (`U+3002`, `U+FF0E`, `U+FF61`). Escritos
 * como ESCAPE, nunca literais (A3 do guard da core/0042).
 */
const PONTO = "[.\u3002\uFF0E\uFF61]";

/**
 * Parece endereço (core/0042, #100): `://`, começa com `www.`, ou tem um ponto entre letras/dígitos (`golpe.example`,
 * `bit.ly`). O nome é escrito por um anônimo na rota pública, e esta mensagem sai do número do lojista.
 */
const PARECE_ENDERECO = new RegExp(String.raw`://|^www${PONTO}|[\p{L}\p{N}]${PONTO}[\p{L}\p{N}]`, "iu");

/** ZWJ/ZWNJ (aceitos pelo `nomeExibivel`) e marcas combinantes, que separariam o ponto das letras no teste. */
const COLA = /[\u200C\u200D\p{M}]/gu;

/**
 * Primeiro nome — "Olá, João" soa melhor que "Olá, João Pedro da Silva". `null` quando não há nome ou quando a primeira
 * palavra parece um endereço ("Olá, https://golpe.example!"): aí a saudação fica sem nome.
 */
function primeiroNome(nome: string | null | undefined): string | null {
  const limpo = nomeDoCliente(nome);
  if (!limpo) return null;
  const primeiro = limpo.split(/\s+/)[0];
  if (!primeiro || PARECE_ENDERECO.test(primeiro.replace(COLA, ""))) return null;
  return primeiro;
}

/** "qui, 10 jul às 09:00" a partir do instante ISO (já no fuso do tenant). */
function quando(inicioISO: string): string {
  return `${rotuloDiaCivil(diaCivilDoISO(inicioISO))} às ${horaDoISO(inicioISO)}`;
}

/**
 * As três mensagens, montadas a partir do item MAIS CEDO da reserva. Um carrinho com N serviços
 * vira uma mensagem só, ancorada no horário de início — mandar uma mensagem por item seria ruído
 * para o cliente.
 *
 * `estabelecimento` vem de `useEstabelecimento()` (core/0016) — antes vinha do `tenant` do
 * `AuthContext`, que ficava `null` depois de um F5. Quando ainda não carregou, as frases são
 * construídas sem ele em vez de deixar um buraco no texto.
 */
export function mensagensDaReserva(
  reserva: ReservaPainel,
  estabelecimento?: string | null
): MensagemSugerida[] {
  const cliente = primeiroNome(reserva.consumidor?.nome);
  const saudacao = cliente ? `Olá, ${cliente}!` : "Olá!";

  const primeiro = [...reserva.itens].sort((a, b) => a.inicio.localeCompare(b.inicio))[0];
  if (!primeiro) return [];

  const horario = quando(primeiro.inicio);
  // 0025: com a escolha do cliente — "Pintar o cabelo (Cor: Loiro)". SEM a observação (G-2): é
  // texto livre do anônimo, e esta mensagem sai do número do lojista para um telefone que o mesmo
  // anônimo digitou. O lojista lê a observação no detalhe da reserva.
  const servico = descreverServicoComEscolhas(primeiro.servico.nome, primeiro.escolhas);
  const profissional = primeiro.profissional.nome;
  // "em {estabelecimento}" — mesma construção do e-mail (`RenderizarNotificacaoService`), que
  // evita ter de adivinhar o gênero do nome próprio ("da Barbearia" vs. "do Salão"): qualquer
  // heurística erra em nomes como "Studio Bella".
  const naCasa = estabelecimento ? ` em ${estabelecimento}` : "";
  const assinatura = estabelecimento ? `\n\n${estabelecimento}` : "";

  return [
    {
      rotulo: "Lembrete",
      texto:
        `${saudacao} Passando para lembrar do seu agendamento${naCasa}: ` +
        `${servico} com ${profissional}, ${horario}. Até lá!${assinatura}`
    },
    {
      rotulo: "Confirmar presença",
      texto:
        `${saudacao} Você confirma seu agendamento de ${servico} com ${profissional}, ` +
        `${horario}? É só responder por aqui.${assinatura}`
    },
    {
      rotulo: "Remarcar",
      texto:
        `${saudacao} Precisamos remarcar seu agendamento de ${servico}, que estava para ` +
        `${horario}. Qual outro dia e horário ficam bons para você?${assinatura}`
    }
  ];
}

/**
 * Mensagem sugerida a partir da área de clientes (agendamento/0043): sem reserva em foco, só a saudação — o lojista
 * escreve o resto. Mesma exposição mínima: nome do cliente e do estabelecimento.
 */
export function mensagensDoCliente(nome: string, estabelecimento?: string | null): MensagemSugerida[] {
  const cliente = primeiroNome(nome);
  const saudacao = cliente ? `Olá, ${cliente}!` : "Olá!";
  const assinatura = estabelecimento ? `\n\n${estabelecimento}` : "";
  return [{ rotulo: "Saudação", texto: `${saudacao}${assinatura}` }];
}
