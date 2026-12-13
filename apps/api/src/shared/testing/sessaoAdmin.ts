import jwt from "jsonwebtoken";

/**
 * Sessão de teste da ÁREA ADMINISTRATIVA — o par `{ JWT, linha de PlatformAdmin }`.
 *
 * Irmão de `sessao.ts`, e existe pelo mesmo motivo que ele: o `ensureAdmin` consulta o banco em
 * toda requisição, então cada `.http.spec.ts` de admin precisa do mock coerente com o token que
 * assinou. Seis cópias do mesmo par divergiriam, e a primeira a divergir passaria a testar outra
 * coisa sem ninguém notar — foi exatamente o achado **C2** do `critique.md` da 0007, quando 51
 * testes em 6 arquivos quebraram de uma vez.
 *
 * Este nasce **antes** do primeiro teste de admin, em vez de depois das seis cópias.
 *
 * ⚠️ **O segredo é o de admin, e ele NÃO pode ser igual ao `JWT_SECRET`** — o
 * `exigeConfiguracaoAdmin` recusa a superfície inteira nesse caso (achado A3). O `.env` de teste
 * precisa dos dois distintos, e é isso que torna verificável a promessa de que um token do
 * painel não passa aqui.
 */

/** Identidade padrão dos testes de admin. */
export const ADMIN = {
  id: "adm1",
  nome: "Operador SeabraTech",
  email: "admin@seabratech.com"
} as const;

/**
 * Bem antes de qualquer `iat` que um teste vá gerar — a conta existe há tempos e a senha nunca
 * foi trocada depois da sessão ter sido emitida. Sem isto, o `ensureAdmin` revogaria a sessão e
 * o teste "sem relação nenhuma com senha" quebraria de um jeito difícil de ler.
 */
const SENHA_ALTERADA_EM = new Date("2020-01-01T00:00:00.000Z");

/** JWT no formato que `emitirTokenAdmin` produz: `sub` + `typ: "admin"`. */
export function tokenDeAdmin(
  segredo: string,
  overrides: Partial<{ adminId: string; typ: string }> = {}
): string {
  const { adminId, typ } = { adminId: ADMIN.id, typ: "admin", ...overrides };
  return jwt.sign({ typ }, segredo, { subject: adminId });
}

/** O que `prisma.platformAdmin.findUnique` deve devolver para o middleware deixar passar. */
export function adminDaSessao(
  overrides: Partial<{ ativo: boolean; senhaAlteradaEm: Date; email: string }> = {}
) {
  return {
    id: ADMIN.id,
    nome: ADMIN.nome,
    email: ADMIN.email,
    ativo: true,
    senhaAlteradaEm: SENHA_ALTERADA_EM,
    ...overrides
  };
}
