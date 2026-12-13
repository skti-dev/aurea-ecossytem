import jwt from "jsonwebtoken";
import { env } from "../../env";

/**
 * Sessão de teste para as rotas PRIVADAS — o par `{ JWT, linha de usuário }`.
 *
 * ## Por que isto existe (0007)
 *
 * O `ensureAuthenticated` deixou de ser zero-DB: ele agora consulta `user.findUnique` para
 * conferir `senhaAlteradaEm` contra o `iat` do token. Todo `.http.spec.ts` de rota privada
 * mocka o Prisma inteiro, e **nenhum deles tinha a chave `user`** — o desfecho era
 * `Cannot read properties of undefined (reading 'findUnique')`, ou seja, 500 em toda rota
 * privada testada. Foram 51 testes em 6 arquivos (achado **C2** do `critique.md`).
 *
 * Seis cópias do mesmo mock divergiriam, e a primeira a divergir passaria a testar outra coisa
 * sem ninguém notar. Então o par mora aqui, num lugar só.
 *
 * ⚠️ **`senhaAlteradaEm` tem que ser anterior ao `iat`**, senão o middleware revoga a sessão e
 * o teste "sem relação nenhuma com senha" quebra de um jeito difícil de ler. A data fixa lá
 * atrás resolve isso de uma vez, para todos os casos.
 */

/** Identidade padrão usada pelos testes de rota privada. Bate com os mocks de tenant já existentes. */
export const SESSAO = {
  userId: "u1",
  tenantId: "t1",
  role: "owner"
} as const;

/**
 * Bem antes de qualquer `iat` que um teste vá gerar. É o equivalente ao que o backfill da
 * migration produz em produção (`senhaAlteradaEm = createdAt`): a conta existe há tempos e a
 * senha nunca foi trocada depois da sessão ter sido emitida.
 */
const SENHA_ALTERADA_EM = new Date("2020-01-01T00:00:00.000Z");

/** JWT no formato que `emitirTokenSessao` produz: `sub`, `tenantId`, `role`. */
export function tokenDeSessao(
  overrides: Partial<{ userId: string; tenantId: string; role: string }> = {}
): string {
  const { userId, tenantId, role } = { ...SESSAO, ...overrides };
  return jwt.sign({ tenantId, role }, env.JWT_SECRET, { subject: userId });
}

/**
 * O que `prisma.user.findUnique` deve devolver para o middleware deixar passar.
 *
 * Devolve `tenantId` e `role` além do `senhaAlteradaEm` de propósito: são verdade sobre o
 * usuário, e é o que o middleware passa a ler quando o `tenantId` da sessão deixa de vir do
 * payload do JWT. Assim aquela mudança fica num arquivo só, sem voltar aqui.
 */
export function usuarioDaSessao(
  overrides: Partial<{ senhaAlteradaEm: Date; tenantId: string; role: string }> = {}
) {
  return {
    senhaAlteradaEm: SENHA_ALTERADA_EM,
    tenantId: SESSAO.tenantId,
    role: SESSAO.role,
    ...overrides
  };
}
