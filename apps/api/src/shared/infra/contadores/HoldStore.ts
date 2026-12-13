/**
 * Trava atômica do hold de reserva (0003). Token DI: "HoldStore".
 *
 * A OCUPAÇÃO (fonte de verdade) fica no Postgres (`Reserva`); este store é só a **trava
 * atômica** da seção crítica do hold — impede que dois pedidos simultâneos segurem o mesmo
 * `(profissional, instante)`. Impl de produção: Redis (`SET NX PX`). Fake em memória p/ testes.
 *
 * Redis fora ⇒ todo método rejeita com `RedisIndisponivel` (agendamento/0036), que o `errorHandler` responde com `503`.
 * Qualquer outro erro (`ReplyError` de script, bug) sobe como veio.
 */
export interface HoldStore {
  /** Trava a chave se estiver livre (SET NX + TTL). `true` = segurou; `false` = já estava tomada. */
  tentarSegurar(chave: string, segredo: string, ttlMs: number): Promise<boolean>;
  /** Dono atual da chave (o segredo gravado), ou `null` se expirou/inexistente. */
  dono(chave: string): Promise<string | null>;
  /**
   * Libera a chave apenas se o segredo confere (compare-and-delete). `true` = era o dono e apagou; `false` = a chave
   * já tinha expirado ou era de outro (agendamento/0033: é assim que o `comTrava` sabe que perdeu a trava).
   */
  liberar(chave: string, segredo: string): Promise<boolean>;
  /**
   * Muda o prazo da chave para `ttlMs` a partir de agora, apenas se o segredo confere
   * (compare-and-PEXPIRE atômico). `false` = chave ausente/vencida ou de outro dono. Usado pelo
   * pagamento online (0029) para segurar o horário enquanto o cliente paga.
   */
  prolongar(chave: string, segredo: string, ttlMs: number): Promise<boolean>;
  /**
   * Incrementa (e expira) um contador — anti-abuso por IP. `incremento` permite contar por
   * SLOTS (um carrinho de N itens conta N), não por operação — default 1. Retorna o valor final.
   *
   * Janela FIXA: o prazo é gravado quando a chave não tem prazo, e nunca renovado. ⚠️ Incremento
   * e prazo são UMA operação atômica (0023, D2c): se fossem dois comandos, uma queda de conexão
   * entre eles deixaria a chave sem prazo, e um teto viraria bloqueio permanente e silencioso.
   */
  incrementarPorIp(chaveIp: string, ttlMs: number, incremento?: number): Promise<number>;
  /**
   * Devolve UMA unidade a um contador (0023: a entrada certa não gasta o teto por e-mail).
   * Piso zero, **não cria** a chave e não mexe no prazo: devolver para um contador que já expirou
   * não pode virar crédito para a próxima janela.
   */
  devolver(chave: string): Promise<void>;
  /**
   * Como `incrementarPorIp` (mesma janela fixa, mesmo script atômico), e diz a JANELA: o instante absoluto, em ms do
   * relógio do próprio Redis, em que a chave expira (agendamento/0036). É o que permite devolver sem tocar a janela
   * seguinte.
   */
  incrementarNaJanela(chave: string, ttlMs: number, incremento: number): Promise<{ n: number; janela: number }>;
  /**
   * Desconta `min(quantidade, valor)` num comando só, **apenas se** a chave expira em `janela` (±1 s; duas janelas da
   * mesma chave distam o prazo inteiro). Janela que virou, chave inexistente ou zerada ⇒ nada. Não cria a chave e não
   * mexe no prazo (agendamento/0036, guard A2: devolver a uma janela nova seria crédito).
   */
  devolverNaJanela(chave: string, quantidade: number, janela: number): Promise<void>;
}
