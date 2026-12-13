import { ConfirmarReservaInput } from "@aurea/contracts";

/** Texto de hoje (antes da 0020) — mantido: o `TelefoneInput` só emite E.164 quando o número fecha. */
export const MSG_TELEFONE = "Informe um telefone válido para a confirmação.";
/** Texto de hoje (0016) — o e-mail é o destino do único canal automático. */
export const MSG_EMAIL_VAZIO = "Informe um e-mail para receber a confirmação e o lembrete.";
export const MSG_EMAIL_INVALIDO = "Confira o e-mail: ele parece incompleto.";
export const MSG_GENERICA = "Confira os dados informados.";

export type ResultadoDados =
  | { ok: true; dados: ConfirmarReservaInput }
  | { ok: false; mensagem: string };

/**
 * Valida os dados do consumidor-final antes do `confirmar` (0020) e diz O CAMPO que falhou.
 *
 * O servidor faz o mesmo `ConfirmarReservaInput.parse` e é a barreira real — mas responde "Dados
 * inválidos." sem apontar o campo, e a pessoa, anônima e no celular, não sabe o que corrigir. Aqui
 * o schema é o MESMO (de `@aurea/contracts`), então o que passa aqui passa lá.
 *
 * - **Ordem da tela** (nome → telefone → e-mail): é a ordem das chaves do schema, e o zod reporta
 *   os `issues` nessa ordem. Por isso o telefone ausente entra como `""` no parse, e não num `if`
 *   antes: senão ele "furaria a fila" na frente de um nome inválido.
 * - **Nome:** a mensagem do próprio issue — as da regra `nomeExibivel` já são PT-BR e dizem o que
 *   corrigir (curto, longo, quebra/invisível, sem letra).
 * - **E-mail vazio × inválido:** o zod não tem código próprio para vazio, então a decisão é pelo
 *   valor APARADO.
 * - **Sucesso:** devolve a SAÍDA do parse (nome e e-mail aparados) — é ela que vai para a mutação.
 */
export function validarDadosConsumidor(bruto: {
  nome: string;
  telefone: string | null;
  email: string;
  segredoHold: string;
}): ResultadoDados {
  const r = ConfirmarReservaInput.safeParse({ ...bruto, telefone: bruto.telefone ?? "" });
  if (r.success) return { ok: true, dados: r.data };

  const issue = r.error.issues[0];
  switch (issue?.path[0]) {
    case "nome":
      return { ok: false, mensagem: issue.message };
    case "telefone":
      return { ok: false, mensagem: MSG_TELEFONE };
    case "email":
      return {
        ok: false,
        mensagem: bruto.email.trim() === "" ? MSG_EMAIL_VAZIO : MSG_EMAIL_INVALIDO
      };
    default:
      return { ok: false, mensagem: MSG_GENERICA };
  }
}
