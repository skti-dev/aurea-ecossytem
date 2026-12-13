/**
 * Aviso alto de boot quando a cobrança está configurada mas o **recebimento de eventos** não
 * está (0013).
 *
 * ## Por que existe
 *
 * A 0006 criou o precedente: o fail-open do `EMAIL_TRANSPORTE=log` sempre foi a escolha certa
 * para o dev, mas em produção ele deixou de custar uma notificação e passou a impedir que
 * qualquer conta nascesse — **e nada denunciava**. A resposta não foi derrubar o arranque (isso
 * tornaria o dev refém de um provedor); foi deixar de ser mudo. (Aquele aviso virou recusa no boot na
 * core/0034, #111: o `log` em produção também imprimia códigos e links — o custo deixou de ser só
 * disponibilidade. Este aqui continua aviso: a falta dele não vaza nada.)
 *
 * Aqui é a mesma forma para o mesmo tipo de falha: uma peça de infraestrutura ausente cuja
 * consequência é invisível até alguém perder dinheiro.
 *
 * ## ⚠️ O que este aviso NÃO cobre, e por que
 *
 * Ele **não** teria pego o incidente de 2026-09-24. Naquele caso o `STRIPE_WEBHOOK_SECRET`
 * estava configurado; o que faltava era o **endpoint na conta do Stripe** — configuração do
 * lado deles, que só uma chamada de API revelaria.
 *
 * Duas decisões decorrem disso, e as duas são deliberadas:
 *
 * 1. **nenhuma chamada ao Stripe no arranque.** Ela gastaria uma ida à rede no boot, falharia
 *    em conta com chave restrita, e — pior — "lista vazia" é indistinguível de "não consegui
 *    conferir", que é justamente a confusão que tornaria o aviso pior que inútil. Essa
 *    conferência mora no `ressincronizar diagnostico`, que sabe separar os dois casos;
 * 2. **o silêncio do ledger é medido na RODADA da reconciliação, não aqui.** Um processo que
 *    fica dias no ar avalia o boot uma vez: no incidente real a api tinha subido em 18/08,
 *    quando ainda estava tudo bem — o aviso teria saído naquele dia e nunca mais.
 *
 * O que sobra para o boot é o que é barato e estático: as duas peças cuja ausência é
 * verificável sem sair da máquina.
 */

export interface EstadoDaCobranca {
  /** Há `STRIPE_SECRET_KEY`? Sem ela o ambiente simplesmente não vende, e isso é legítimo. */
  configurada: boolean;
  /** Há `STRIPE_WEBHOOK_SECRET`? Sem ele o webhook RECUSA tudo (503). */
  temSegredoDeWebhook: boolean;
  /**
   * O Redis está alcançável?
   *
   * ⚠️ Esta condição é a mitigação nº 1 do risco declarado da spec, e ela chegou a sumir entre
   * o plano e as tarefas na 1ª redação. Sem Redis o job repetível não sobe, a reconciliação
   * **não existe**, e o sistema volta a depender inteiramente de entrega de webhook — em
   * silêncio, que é o defeito que a 0013 veio consertar.
   */
  redisAlcancavel: boolean;
}

/**
 * Devolve o aviso, ou `null` quando não há o que avisar. Separado do `console` para ser
 * testável: importar `server.ts` num teste abriria porta e conexão com o Redis, e é por isso
 * que o aviso análogo da 0006 nunca teve teste.
 */
export function avisoDeConfiguracaoCobranca(estado: EstadoDaCobranca): string | null {
  // Ambiente que não vende (dev offline, CI): nada a avisar. É o fail-closed da 0005 operando
  // como projetado, não uma falha.
  if (!estado.configurada) {
    return null;
  }

  const faltando: string[] = [];

  if (!estado.temSegredoDeWebhook) {
    faltando.push(
      "  • STRIPE_WEBHOOK_SECRET ausente ⇒ o webhook RECUSA todo evento (503).\n" +
        "    Nada do Stripe chega: nem pagamento confirmado, nem renovação, nem cancelamento."
    );
  }

  if (!estado.redisAlcancavel) {
    faltando.push(
      "  • Redis inalcançável ⇒ a RECONCILIAÇÃO não sobe.\n" +
        "    Sem ela, um webhook perdido não é corrigido sozinho — e o teto do período pago\n" +
        "    corta o acesso de quem está pagando. Rode à mão: pnpm --filter @aurea/api reconciliar"
    );
  }

  if (faltando.length === 0) {
    return null;
  }

  return (
    "\n[aurea-api] ⚠️  A COBRANÇA ESTÁ LIGADA, MAS O RECEBIMENTO DE EVENTOS NÃO ESTÁ.\n" +
    faltando.join("\n") +
    "\n  ⚠️ Isto NÃO cobre o endpoint cadastrado na conta do Stripe — que foi a causa do\n" +
    "  incidente de 2026-09-24. Para conferir:\n" +
    "    pnpm --filter @aurea/api ressincronizar diagnostico\n"
  );
}
