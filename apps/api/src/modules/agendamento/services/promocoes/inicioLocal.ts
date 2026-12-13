import { DateTime } from "luxon";
import { diaSemanaDoDia, type InicioLocal } from "@aurea/contracts";

/**
 * O início de um item no fuso do estabelecimento (agendamento/0044), a partir do INSTANTE (epoch ms) — nunca da string
 * que o cliente mandou (G4): `14:00-03:00` e `17:00Z` são o mesmo instante e caem na mesma promoção.
 */
export function inicioLocalDoInstante(ms: number, tz: string): InicioLocal {
  const dt = DateTime.fromMillis(ms, { zone: tz });
  const dia = dt.toFormat("yyyy-MM-dd");
  return { dia, diaSemana: diaSemanaDoDia(dia), hora: dt.toFormat("HH:mm") };
}
