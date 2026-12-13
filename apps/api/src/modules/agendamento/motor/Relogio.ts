import { injectable } from "tsyringe";

/**
 * Abstração de "agora" — injetada para tornar antecedência mín/máx determinística nos
 * testes do motor (0002). Registrada no container sob o token "Relogio".
 */
export interface Relogio {
  agora(): Date;
}

@injectable()
export class RelogioSistema implements Relogio {
  agora(): Date {
    return new Date();
  }
}
