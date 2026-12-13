/**
 * Folga entre o relógio que emite o `iat` de um JWT (Node) e o que grava o carimbo de
 * revogação (`senhaAlteradaEm`).
 *
 * ## Por que existe (0007)
 *
 * Com os dois carimbos vindo da aplicação — e eles vêm, `ConfirmarCadastroService`,
 * `RedefinirSenhaService` e o CLI de admin escrevem `new Date()` em vez de deixar para o
 * `@default(now())` — a diferença é pequena. Mas o `iat` é truncado ao segundo, então
 * **qualquer** atraso que cruze a fronteira do segundo vira uma inversão: senha gravada em
 * `10:00:00.700`, sessão emitida em `10:00:00.900` com `iat = 10:00:00`, e sem folga a sessão
 * recém-nascida seria recusada.
 *
 * Custo no modelo de ameaça: nenhum. A sessão que se quer derrubar foi emitida **horas ou
 * dias** antes da troca de senha, não 2 segundos antes.
 *
 * ⚠️ Não troque isto por um `+ 2` solto no meio da comparação: sem nome e sem este comentário,
 * ele é apagado na primeira limpeza e o bug volta sem ninguém entender por quê (achado C1 do
 * `critique.md` da 0007).
 *
 * ## Por que mora em `shared/auth` e não no middleware (0008)
 *
 * Nasceu dentro do `ensureAuthenticated` e subiu para cá quando o `ensureAdmin` passou a
 * precisar da mesma folga, pela mesma razão. A alternativa era o middleware do admin importar
 * do middleware do assinante — um portão pegando constante emprestada de outro portão, que é o
 * mesmo formato que a 0007 corrigiu ao promover o `tokenOpaco` de `core/onboarding` para
 * `shared/infra/tokens`.
 */
export const TOLERANCIA_REVOGACAO_S = 2;
