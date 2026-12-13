/**
 * Espera `promessa` por até `ms` (agendamento/0036, CR1). Estourou ⇒ chama `aoEstourar` e devolve `"estourou"`; a
 * promessa segue em segundo plano (o que ela fizer depois, faz sem ninguém esperar).
 *
 * Para efeito PÓS-COMMIT que não pode pendurar a resposta: a fila de notificações espera o Redis voltar
 * (`maxRetriesPerRequest: null`), e um `await` direto deixaria o cliente sem resposta durante a queda inteira.
 * Uma rejeição depois do prazo é engolida aqui — quem chamou já seguiu, e ela não pode virar `unhandledRejection`.
 */
export async function comPrazo<T>(promessa: Promise<T>, ms: number, aoEstourar: () => void): Promise<T | "estourou"> {
  promessa.catch(() => undefined);
  let timer: NodeJS.Timeout | undefined;
  const prazo = new Promise<"estourou">((resolve) => {
    timer = setTimeout(() => resolve("estourou"), ms);
    // Não segura o desligamento do processo (core/0024).
    timer.unref?.();
  });
  try {
    const r = await Promise.race([promessa, prazo]);
    if (r === "estourou") aoEstourar();
    return r;
  } finally {
    clearTimeout(timer);
  }
}
