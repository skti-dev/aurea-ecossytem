/**
 * Apoio a TESTES de unidade (agendamento/0034): o que a trava da ocupação usa num fake do Prisma.
 *
 * - `clienteDeTransacao(fake)`: a visão "de transação" do fake — o mesmo objeto, sem `$transaction` (o
 *   `garantirOcupacaoLivre` recusa o cliente raiz, como o Prisma de verdade, cujo cliente de transação não o tem).
 * - `instalarOcupacaoFake(fake)`: acrescenta, só onde faltar, `$transaction` (interativa, com o cliente de transação),
 *   `$queryRaw` (trava concedida) e `reservaServico.findFirst`/`findMany` (nada ocupado, nenhum item).
 *
 * Sem `vitest` aqui: quem quiser espionar põe o próprio `vi.fn` antes de instalar, e ele é mantido.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Qualquer = any;

export function clienteDeTransacao<T extends object>(fake: T): T {
  return new Proxy(fake, {
    has: (alvo, chave) => (chave === "$transaction" ? false : chave in alvo),
    get: (alvo, chave, receptor) => (chave === "$transaction" ? undefined : Reflect.get(alvo, chave, receptor))
  });
}

export function instalarOcupacaoFake<T extends object>(fake: T): T {
  const f = fake as Qualquer;
  f.$queryRaw ??= async () => [{ ok: true }];
  f.reservaServico ??= {};
  f.reservaServico.findFirst ??= async () => null;
  f.reservaServico.findMany ??= async () => [];
  f.$transaction ??= async (corpo: (tx: unknown) => unknown) => corpo(clienteDeTransacao(fake));
  return fake;
}
