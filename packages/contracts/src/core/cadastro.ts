import { z } from "zod";
import { SENHA_MAX } from "./senha.js";

/**
 * Confirmação de e-mail do cadastro (0006).
 *
 * O cadastro deixou de ser um POST que cria tudo: `POST /onboarding` grava um **cadastro
 * pendente** e manda um link; `POST /onboarding/confirmar` é que executa a transação da 0002
 * (tenant + owner + trial) e devolve a sessão.
 *
 * **Por que pendente em vez de "criar e barrar":** `User.email` é `@unique` GLOBAL. No
 * desenho "cria o tenant e bloqueia até confirmar", um POST anônimo com o e-mail de outra
 * pessoa **queimaria aquele endereço para sempre** — o dono real nunca mais conseguiria se
 * cadastrar. O mesmo valeria para agachar o slug. Aqui nada nasce antes da prova de posse.
 *
 * ⚠️ **A prova de posse sozinha não basta (core/0027, #186).** A senha do pendente é de quem fez o
 * ÚLTIMO `POST /onboarding` para o endereço — qualquer anônimo —, e o link é de quem tem a caixa.
 * Até a 0027 a confirmação criava a conta com a senha gravada sem conferir que as duas provas
 * vinham da mesma pessoa: o atacante sobrescrevia a senha do pendente da vítima, ela clicava no
 * link, e a conta nascia com a senha dele. Agora a conta só nasce quando a MESMA requisição traz o
 * token e a senha gravada (`ConfirmarCadastroInput.senha`) — e o e-mail que leva o link não carrega
 * texto nenhum escolhido por quem fez o cadastro, senão bastaria escrever no nome "sua senha
 * provisória é X".
 */

/**
 * Validade do link de confirmação. Curto o bastante para o token não virar credencial
 * esquecida numa caixa de entrada; longo o bastante para caber "vi no celular, confirmo
 * amanhã no computador".
 */
export const HORAS_VALIDADE_CONFIRMACAO = 24;

/**
 * Teto de envios para o MESMO cadastro pendente. É camada, não a defesa principal — o que
 * fecha e-mail-bombing é o teto por **destino** no servidor (`EnviarEmailService`), porque
 * este contador aqui vive numa linha que quem ataca consegue recriar.
 *
 * No `POST /onboarding` o teto e o intervalo abaixo são **silenciosos** desde a core/0027 (#188):
 * a resposta é o mesmo `202` com ou sem cadastro pendente, senão o `429` contaria a um terceiro
 * que alguém tentou se cadastrar com aquele e-mail.
 */
export const MAX_ENVIOS_CONFIRMACAO = 5;

/**
 * Intervalo mínimo entre dois envios para a mesma pessoa.
 *
 * Vale nas duas rotas do cadastro (0006) **e** no pedido de recuperação de senha (0007) — a
 * constante é uma só porque a pergunta é uma só: quanto tempo esperar antes de mandar outro
 * e-mail para quem acabou de receber um. Dois números para a mesma pergunta divergiriam, e o
 * menor deles viraria o limite real.
 */
export const SEGUNDOS_ENTRE_ENVIOS = 60;

/**
 * Entrada da confirmação. O token é opaco (32 bytes em base64url ≈ 43 chars); os limites são
 * sanidade de borda, não validação de formato — quem decide se ele vale é o banco, comparando
 * o **hash**.
 */
export const ConfirmarCadastroInput = z.object({
  token: z.string().min(20).max(200),
  /**
   * A senha criada no cadastro (core/0027). Sem `SenhaForte`, de propósito: quem decide é o
   * `bcrypt.compare` contra o hash gravado, e repetir a política aqui só daria a quem errou a
   * senha uma mensagem sobre força. O teto é o do bcrypt (ignora além de 72 bytes).
   */
  senha: z.string().min(1).max(SENHA_MAX)
});
export type ConfirmarCadastroInput = z.infer<typeof ConfirmarCadastroInput>;

/**
 * Teto de senhas ERRADAS na confirmação, por link (core/0027, D3), pela vida inteira do link
 * (`HORAS_VALIDADE_CONFIRMACAO`). Por link, e não por cadastro: um link novo traz teto novo, e um
 * link vazado que alguém queimou não tranca o dono — ele descarta o cadastro ou pede outro link.
 * Pela vida do link, e não por janela curta: um link vazado vale 5 palpites no total.
 */
export const MAX_FALHAS_CONFIRMACAO = 5;

/** A senha digitada na confirmação não é a do cadastro pendente. `400`; o link NÃO é gasto. */
export const CODIGO_SENHA_CADASTRO_INCORRETA = "SENHA_CADASTRO_INCORRETA";

/**
 * Entrada do descarte do cadastro pendente pelo link (core/0027, D8). Só o token: descartar não
 * prova senha nem escolhe nada — a posse da caixa basta para apagar um pedido feito em nome dela.
 */
export const DescartarCadastroInput = z.object({
  token: z.string().min(20).max(200)
});
export type DescartarCadastroInput = z.infer<typeof DescartarCadastroInput>;

/**
 * Entrada do reenvio. Mantém o honeypot `website` (padrão da casa): rota anônima que dispara
 * e-mail é alvo natural de bot.
 */
export const ReenviarConfirmacaoInput = z.object({
  email: z.string().email().max(160),
  website: z.string().max(0).optional()
});
export type ReenviarConfirmacaoInput = z.infer<typeof ReenviarConfirmacaoInput>;

/**
 * Resposta do `POST /onboarding` no caminho feliz: só o endereço para onde o link foi.
 *
 * Exposição mínima levada a sério — nada do cadastro pendente atravessa a borda, e **o token
 * jamais**. O e-mail volta porque a tela seguinte precisa dizer "enviamos para fulano@x.com",
 * e ele é o dado que a própria pessoa acabou de digitar.
 */
export const CadastroPendenteResponse = z.object({
  email: z.string().email()
});
export type CadastroPendenteResponse = z.infer<typeof CadastroPendenteResponse>;
