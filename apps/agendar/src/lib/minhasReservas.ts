import type { MinhasReservasResponse, ReservaResumida } from "@aurea/contracts";
import { diaLongo, horaLocalISO, reais } from "./format";

/** O que um item de "Minhas reservas" mostra (0024, Q1), já formatado. */
export interface ResumoReserva {
  /** "sáb, 27 de set" — o dia NO FUSO do estabelecimento (o ISO já vem com o offset dele). */
  dia: string;
  /** "12:00" */
  hora: string;
  /** "Corte + Barba" */
  servicos: string;
  /** "com Zé" / "com Zé e Lu" / "" */
  profissionais: string;
  /** "R$ 130,00" */
  valor: string;
}

function juntarNomes(nomes: string[]): string {
  const validos = nomes.filter((n) => n.trim() !== "");
  if (validos.length <= 1) return validos[0] ?? "";
  return `${validos.slice(0, -1).join(", ")} e ${validos[validos.length - 1]}`;
}

export function resumoReserva(r: ReservaResumida): ResumoReserva {
  const nomes = juntarNomes(r.profissionais);
  return {
    dia: diaLongo(r.inicio.slice(0, 10)),
    hora: horaLocalISO(r.inicio),
    servicos: r.servicos.filter((s) => s.trim() !== "").join(" + ") || "Serviço",
    profissionais: nomes ? `com ${nomes}` : "",
    valor: reais(r.valorTotalCentavos)
  };
}

/**
 * Junta as páginas do "Ver mais" DEDUPLICANDO por `id`: a api recalcula o recorte a cada pedido, e
 * uma reserva que termina entre dois toques pode mudar de seção ou de página. Mantém a primeira
 * ocorrência (a ordem que a pessoa já estava vendo).
 */
export function juntarPaginas(paginas: MinhasReservasResponse[] | undefined): ReservaResumida[] {
  const vistos = new Set<string>();
  const out: ReservaResumida[] = [];
  for (const p of paginas ?? []) {
    for (const r of p.itens) {
      if (vistos.has(r.id)) continue;
      vistos.add(r.id);
      out.push(r);
    }
  }
  return out;
}
