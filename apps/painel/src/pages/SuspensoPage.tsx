import { Ban, MessageCircle } from "lucide-react";
import { Button } from "@aurea/ui";
import { linkWhatsapp } from "../lib/suporte";

/**
 * "Estabelecimento suspenso" (0008).
 *
 * ## Por que esta tela passou a ser necessária
 *
 * `TenantStatus` sempre existiu e sempre foi aplicado: o `withTenant` recusa toda rota privada
 * de um tenant não-ativo com `404 TENANT_NOT_FOUND`. Mas **nada em produção escrevia aquela
 * coluna** — nascia `ativo` e ficava —, então ninguém nunca viu esse 404. A 0008 entrega a
 * alavanca que escreve, e a partir dela o lojista suspenso com sessão aberta veria as telas
 * falhando uma a uma, cada uma num toast genérico, sem nunca descobrir o motivo.
 *
 * É o mesmo problema que a 0004 resolveu para a assinatura vencida com a tela de Assinatura, e
 * a resposta é a mesma: **uma tela que explica, em vez de N telas que falham.**
 *
 * ## Por que dizer "suspenso" aqui NÃO é vazamento
 *
 * A mensagem do **login** continua genérica ("Credenciais inválidas") — decisão da 0001,
 * reafirmada na 0008: ali quem pergunta é anônimo. Aqui não: quem chega nesta tela tem uma
 * sessão válida, ou seja, **já provou ser dono da conta**. Contar a ele o estado da própria
 * conta não revela nada a ninguém que não pudesse saber.
 *
 * ## O que ela NÃO diz
 *
 * Não diz o motivo da suspensão, e isso é deliberado. O motivo é obrigatório na trilha, mas ele
 * é escrito para a SeabraTech, não para o lojista — e um texto de auditoria ("fraude
 * confirmada") exibido cru numa tela é a pior forma possível de dar essa notícia. O canal certo
 * é o humano, e é ele que a tela oferece.
 */
export function SuspensoPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 p-6">
      <div className="w-full max-w-md rounded-xl border border-gray-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-red-50">
          <Ban className="h-7 w-7 text-red-500" aria-hidden />
        </div>

        <h1 className="text-xl font-semibold text-gray-900">
          Este estabelecimento está suspenso
        </h1>

        {/* Linguagem leiga: ele não precisa saber o que é "tenant" nem "suspensão de
            plataforma" — precisa saber que o acesso parou, que não foi ele que quebrou nada, e
            com quem falar. */}
        <p className="mt-3 text-sm leading-relaxed text-gray-600">
          O acesso ao painel foi interrompido pela SeabraTech. Isso não tem relação com o seu
          pagamento — para entender o motivo e resolver, fale com a gente.
        </p>

        <a
          href={linkWhatsapp(
            "Olá! O painel do meu estabelecimento está aparecendo como suspenso. Podem me ajudar?"
          )}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-6 inline-block w-full"
        >
          <Button className="w-full">
            <MessageCircle className="mr-2 h-4 w-4" aria-hidden />
            Falar com o suporte
          </Button>
        </a>
      </div>
    </div>
  );
}
