/**
 * O `detalhes` de um erro, serializado no corpo só quando presente. União FECHADA de propósito (agendamento/0052,
 * guard A1): o `errorHandler` global o manda em qualquer rota — pública, privada, admin —, então um `detalhes` novo
 * precisa mudar este tipo, à vista na revisão. Hoje: o índice do item do carrinho recusado por opção no hold (#125).
 */
export type DetalhesAppError = { item: number };

/** Erro de aplicação com status HTTP e código opcional. Mensagens em PT-BR. */
export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code?: string;
  public readonly detalhes?: DetalhesAppError;

  constructor(message: string, statusCode = 400, code?: string, detalhes?: DetalhesAppError) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.detalhes = detalhes;
  }
}
