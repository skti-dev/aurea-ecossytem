import type {
  CadastroPendenteResponse,
  OnboardingInput,
  OnboardingResponse
} from "@aurea/contracts";
import { api } from "../api";

/**
 * Passo 1 do cadastro (0006): grava o cadastro pendente e dispara o e-mail de confirmação.
 *
 * ⚠️ **Não** estabelece sessão e **não** cria o estabelecimento — isso mudou em relação à
 * 0002. Quem termina o cadastro é `confirmarCadastro`, com o token do e-mail.
 */
export async function onboarding(input: OnboardingInput): Promise<CadastroPendenteResponse> {
  const { data } = await api.post<CadastroPendenteResponse>("/onboarding", input);
  return data;
}

/**
 * Passo 2: confirma o e-mail, cria tenant+owner+trial e já emite a sessão num cookie
 * httpOnly (`withCredentials`); o corpo devolve user+tenant, igual ao login.
 *
 * Exige a senha criada no cadastro (core/0027): o link sozinho não cria a conta.
 */
export async function confirmarCadastro(token: string, senha: string): Promise<OnboardingResponse> {
  const { data } = await api.post<OnboardingResponse>("/onboarding/confirmar", { token, senha });
  return data;
}

/**
 * Descarta o cadastro pendente pelo link (core/0027): para quem esqueceu a senha do cadastro ou
 * não foi quem o fez. Não pede senha e não abre sessão; a pessoa faz o cadastro de novo.
 */
export async function descartarCadastro(token: string): Promise<void> {
  await api.post("/onboarding/descartar", { token });
}

/**
 * Reenvia o link de confirmação. Responde 202 em todo desfecho — a tela não tem como (nem
 * deve) saber se havia cadastro pendente para aquele endereço.
 */
export async function reenviarConfirmacao(email: string): Promise<void> {
  await api.post("/onboarding/reenviar", { email });
}
