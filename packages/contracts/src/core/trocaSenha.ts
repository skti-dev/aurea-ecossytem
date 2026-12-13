import { z } from "zod";
import { SENHA_MAX, SenhaForte } from "./senha.js";

/**
 * Trocar a senha estando logado (core/0021, item #41).
 *
 * Outro fluxo que a recuperação da 0007, e a diferença é quem prova o quê: lá a pessoa prova a
 * posse do e-mail (token de 1h) porque PERDEU a senha; aqui ela já está logada e prova que SABE a
 * senha atual. Sem token e sem e-mail — e por isso a rota é privada e tem teto próprio contra
 * força bruta na senha atual.
 *
 * ⚠️ **A regra de contexto não cabe aqui**, como na 0007: o schema não conhece o nome, o e-mail
 * nem o estabelecimento da conta. O servidor a aplica (`TrocarSenhaService`), e ANTES de comparar
 * a senha atual — ver o docstring do serviço (ajuste A2 do `invariantes-guard`).
 */

/**
 * Teto de FALHAS da senha atual, por usuário, na janela de `MINUTOS_JANELA_TROCA_SENHA`.
 *
 * O modelo de ameaça é quem tem um cookie válido (computador destrancado, sessão roubada) e usa a
 * troca para descobrir a senha. 5 a cada 15 min ≈ 480 palpites por dia, contra o piso de 10
 * caracteres com lista de bloqueio da 0006. Acerto não consome o teto.
 */
export const MAX_FALHAS_TROCA_SENHA = 5;
export const MINUTOS_JANELA_TROCA_SENHA = 15;

/** A senha atual digitada não confere. `400`, não `401`: a sessão está viva. */
export const CODIGO_SENHA_ATUAL_INCORRETA = "SENHA_ATUAL_INCORRETA";
/** A senha nova é igual à atual digitada. Conferido sem comparar nada com o banco. */
export const CODIGO_SENHA_IGUAL_A_ATUAL = "SENHA_IGUAL_A_ATUAL";
/** Outra troca gravou primeiro (escrita condicional ao `senhaAlteradaEm` lido). */
export const CODIGO_SENHA_ALTERADA_AGORA = "SENHA_ALTERADA_AGORA";

/**
 * Os campos, num objeto SEM refine — o `superRefine` transforma o schema em `ZodEffects`, que não
 * aceita `.strict()` depois. Mesma armadilha que `redefinicaoSenha.ts` e `OnboardingInput` documentam.
 *
 * `senhaAtual` **não** passa pela `SenhaForte`: ela pode ser anterior à 0006 (piso antigo de 8), e
 * exigir força dela trancaria as contas legadas fora da troca — mesmo princípio do
 * `LoginInput.senha: min(1)`. O teto (`SENHA_MAX`) é porque o bcrypt ignora além de 72 bytes, e um
 * corpo enorme só gastaria CPU.
 */
const campos = {
  senhaAtual: z.string().min(1).max(SENHA_MAX),
  senha: SenhaForte,
  confirmacaoSenha: z.string()
};

function confere(
  valor: { senha: string; confirmacaoSenha: string },
  ctx: z.RefinementCtx
): void {
  if (valor.senha !== valor.confirmacaoSenha) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["confirmacaoSenha"],
      message: "As senhas não conferem."
    });
  }
}

/** Formulário do painel (`CardSenha`). */
export const TrocarSenhaCampos = z.object(campos).superRefine(confere);
export type TrocarSenhaCampos = z.infer<typeof TrocarSenhaCampos>;

/**
 * Entrada da ROTA (`POST /auth/senha/trocar`). Os mesmos campos, **`.strict()`**: o alvo da troca é
 * sempre o usuário da sessão, e um `userId` ou `tenantId` no corpo é RECUSADO, não ignorado —
 * ignorar deixaria parecer que o campo funciona.
 */
export const TrocarSenhaInput = z.object(campos).strict().superRefine(confere);
export type TrocarSenhaInput = z.infer<typeof TrocarSenhaInput>;
