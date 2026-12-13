import { injectable } from "tsyringe";
import type { HoldStore } from "./HoldStore";

/**
 * Fake em memória do `HoldStore` para os testes — sem Redis, com a MESMA semântica atômica
 * (`SET NX` + TTL + compare-and-delete). O event loop single-thread do Node garante a
 * atomicidade suficiente para exercitar a corrida de hold nos specs.
 */
@injectable()
export class HoldStoreMemoria implements HoldStore {
  private readonly locks = new Map<string, { segredo: string; expiraMs: number }>();
  private readonly contadores = new Map<string, { valor: number; expiraMs: number }>();

  private vivo(entrada?: { expiraMs: number }): boolean {
    return !!entrada && entrada.expiraMs > Date.now();
  }

  async tentarSegurar(chave: string, segredo: string, ttlMs: number): Promise<boolean> {
    const atual = this.locks.get(chave);
    if (this.vivo(atual)) return false;
    this.locks.set(chave, { segredo, expiraMs: Date.now() + ttlMs });
    return true;
  }

  async dono(chave: string): Promise<string | null> {
    const atual = this.locks.get(chave);
    return this.vivo(atual) ? atual!.segredo : null;
  }

  async liberar(chave: string, segredo: string): Promise<boolean> {
    const atual = this.locks.get(chave);
    if (!atual || atual.segredo !== segredo) return false;
    this.locks.delete(chave);
    // Vencida ⇒ `false`, como no Redis (lá a chave expirada já não existe).
    return this.vivo(atual);
  }

  async prolongar(chave: string, segredo: string, ttlMs: number): Promise<boolean> {
    const atual = this.locks.get(chave);
    if (!this.vivo(atual) || atual!.segredo !== segredo) return false;
    atual!.expiraMs = Date.now() + ttlMs;
    return true;
  }

  async incrementarPorIp(chaveIp: string, ttlMs: number, incremento = 1): Promise<number> {
    const atual = this.contadores.get(chaveIp);
    if (!this.vivo(atual)) {
      this.contadores.set(chaveIp, { valor: incremento, expiraMs: Date.now() + ttlMs });
      return incremento;
    }
    atual!.valor += incremento;
    return atual!.valor;
  }

  async devolver(chave: string): Promise<void> {
    // Mesma semântica do script Redis: piso zero, sem criar a chave, sem mexer no prazo.
    const atual = this.contadores.get(chave);
    if (this.vivo(atual) && atual!.valor > 0) atual!.valor -= 1;
  }

  async incrementarNaJanela(chave: string, ttlMs: number, incremento: number): Promise<{ n: number; janela: number }> {
    const n = await this.incrementarPorIp(chave, ttlMs, incremento);
    return { n, janela: this.contadores.get(chave)!.expiraMs };
  }

  async devolverNaJanela(chave: string, quantidade: number, janela: number): Promise<void> {
    // Mesma semântica do script Redis: só na mesma janela (±1 s), piso zero, sem criar a chave, sem mexer no prazo.
    const atual = this.contadores.get(chave);
    if (!this.vivo(atual) || atual!.valor <= 0 || Math.abs(atual!.expiraMs - janela) > 1000) return;
    atual!.valor -= Math.min(atual!.valor, quantidade);
  }
}
