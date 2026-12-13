import { injectable } from "tsyringe";
import type { FeriadosProvider } from "./FeriadosProvider";

interface FeriadoBrasilApi {
  date: string; // "YYYY-MM-DD"
  name: string;
  type: string;
}

/**
 * Feriados nacionais via BrasilAPI (`/feriados/v1/{ano}`, grátis/sem auth), com cache por
 * ano em memória (singleton no container). Usa o `fetch` global (Node ≥18).
 *
 * MODO DE FALHA — FAIL-OPEN (decisão do gate): se a fonte falhar e não houver cache do ano,
 * devolve conjunto vazio (o dia é tratado como NÃO-feriado) e loga um aviso — nunca quebra
 * a prévia. O vazio NÃO é cacheado, então uma próxima consulta tenta de novo. Deploy
 * multi-instância refaz o fetch por processo (aceitável na v1).
 */
@injectable()
export class BrasilApiFeriadosProvider implements FeriadosProvider {
  private readonly cache = new Map<number, Set<string>>();

  async doAno(ano: number): Promise<Set<string>> {
    const cacheado = this.cache.get(ano);
    if (cacheado) return cacheado;

    try {
      const resp = await fetch(`https://brasilapi.com.br/api/feriados/v1/${ano}`);
      if (!resp.ok) {
        throw new Error(`BrasilAPI respondeu ${resp.status}`);
      }
      const dados = (await resp.json()) as FeriadoBrasilApi[];
      const datas = new Set(dados.map((f) => f.date));
      this.cache.set(ano, datas);
      return datas;
    } catch (erro) {
      console.warn(
        `[agendamento] feriados de ${ano} indisponíveis (fail-open, tratando como sem feriado):`,
        erro
      );
      return new Set<string>();
    }
  }
}
