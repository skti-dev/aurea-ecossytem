import { z } from "zod";
import { SenhaForte } from "./senha.js";

/**
 * Recuperação de senha (0007).
 *
 * Fluxo em três atos, e o terceiro é a constatação de que não construímos um segundo caminho
 * de entrada:
 *
 * 1. `POST /auth/senha/esquecida` → e-mail com link (1h, uso único). Responde **202 sempre**.
 * 2. `POST /auth/senha/redefinir` → troca a senha. **Não emite sessão.**
 * 3. `POST /auth/login` → o caminho de entrada, intocado desde a 0001.
 *
 * ## A assimetria com o cadastro é deliberada
 *
 * `POST /onboarding` devolve `409 EMAIL_IN_USE` quando o endereço já tem conta (critério E27
 * da 0006, item #40 do roadmap) — decisão do Augusto, trocando sigilo por clareza. Aqui a
 * decisão é a **oposta**, e não é incoerência: é a mesma troca avaliada em dois pontos onde o
 * preço é diferente.
 *
 * - No **cadastro**, a pessoa acredita que NÃO tem conta. Resposta ambígua a deixa parada sem
 *   entender nada, e esse é o caso comum.
 * - No **reset**, a pessoa já acredita que TEM conta. "Se existir, enviamos" não a confunde:
 *   ela vai olhar a caixa de entrada de qualquer jeito.
 *
 * ⚠️ Quem for "unificar" as duas rotas em nome da coerência está desfazendo uma decisão, não
 * corrigindo um descuido.
 */

/**
 * Validade do link de redefinição. **1 hora, não as 24h da confirmação de cadastro**
 * (`HORAS_VALIDADE_CONFIRMACAO`), e a diferença é de modelo de ameaça, não de gosto:
 *
 * - o token de **cadastro** cria uma conta nova — um vazamento não abre nada que já existisse;
 * - o token de **reset** abre uma conta **existente**, com agenda, dados de consumidor final e
 *   portal de cobrança dentro.
 *
 * Encurtar reduz o tempo em que um e-mail já entregue segue sendo credencial viva: caixa
 * aberta num computador compartilhado, mensagem encaminhada por engano, aparelho perdido com a
 * caixa sincronizada.
 */
export const HORAS_VALIDADE_REDEFINICAO = 1;

/**
 * Teto de envios do mesmo pedido de reset.
 *
 * ⚠️ **3 e não 5, e o número precisa continuar menor que `NOTIF_DESTINO_LIMITE`** (5, em
 * `apps/api/src/env.ts`). O motivo é a vítima, não o servidor: o teto por destino do
 * `EnviarEmailService` é chaveado pelo **endereço**, então o e-mail de reset divide orçamento
 * com o de confirmação de cadastro — o que está certo (é a mesma vítima), mas cria uma
 * superfície nova. Um atacante que martele o reset de um endereço que ele conhece queima no
 * máximo 3 dos 5 envios da pessoa na janela, deixando 2 para o que ela realmente precise
 * receber. Subir este número para 5 entregaria a caixa dela inteira ao atacante.
 *
 * Diferente do contador da 0006 que o ajuste A1 derrubou, esta linha **não é recriável** por
 * quem ataca: ela é única por `userId` e o upsert incrementa, nunca recria.
 */
export const MAX_ENVIOS_REDEFINICAO = 3;

/**
 * Pedido do link. Mantém o honeypot `website` (padrão da casa): rota anônima que dispara
 * e-mail é alvo natural de bot.
 */
export const EsqueciSenhaInput = z.object({
  email: z.string().email().max(160),
  website: z.string().max(0).optional()
});
export type EsqueciSenhaInput = z.infer<typeof EsqueciSenhaInput>;

/**
 * Campos do **formulário** de redefinição. Usa a MESMA `SenhaForte` do cadastro (0006) — piso
 * 10, teto 72, lista de bloqueio, recusa de repetição e sequência. Uma implementação só.
 *
 * ⚠️ A regra de **contexto** (não usar nome, e-mail ou nome do estabelecimento na senha) NÃO
 * cabe aqui: a requisição é anônima e não carrega esses campos para o schema conferir. Ela é
 * aplicada no servidor, em `RedefinirSenhaService`. Quem ler só este schema e concluir que a
 * validação está completa deixa passar `barbeariadoze1` no reset — recusado no cadastro e
 * aceito aqui, que é uma porta de rebaixamento da política.
 */
export const RedefinirSenhaCampos = z
  .object({
    senha: SenhaForte,
    confirmacaoSenha: z.string()
  })
  .superRefine((valor, ctx) => {
    if (valor.senha !== valor.confirmacaoSenha) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["confirmacaoSenha"],
        message: "As senhas não conferem."
      });
    }
  });
export type RedefinirSenhaCampos = z.infer<typeof RedefinirSenhaCampos>;

/**
 * Entrada da **rota**: os campos do formulário mais o `token`, que vem da query string do
 * link e não de campo digitado.
 *
 * ⚠️ **São dois schemas de propósito, e não é asseio.** O painel valida o formulário com
 * `RedefinirSenhaCampos`; usar este aqui no `zodResolver` reprovaria TODO submit por falta de
 * um campo que nunca vai estar no formulário — e o desfecho provável, na hora do aperto, seria
 * afrouxar `token` para `.optional()` **no contrato da API**, fazendo a rota passar a aceitar
 * requisição sem token.
 *
 * E `.omit({ token: true })` não é saída: o `superRefine` faz destes schemas `ZodEffects`, que
 * não aceita `.omit()`/`.pick()`/`.extend()`. É a mesma armadilha que `OnboardingInput` já
 * documenta — e aqui o conselho dela ("exporte o objeto base separado") está sendo seguido.
 *
 * Os limites do token são sanidade de borda, não validação de formato: quem decide se ele vale
 * é o banco, comparando o **hash**.
 */
export const RedefinirSenhaInput = z
  .object({
    token: z.string().min(20).max(200),
    senha: SenhaForte,
    confirmacaoSenha: z.string()
  })
  .superRefine((valor, ctx) => {
    if (valor.senha !== valor.confirmacaoSenha) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["confirmacaoSenha"],
        message: "As senhas não conferem."
      });
    }
  });
export type RedefinirSenhaInput = z.infer<typeof RedefinirSenhaInput>;
