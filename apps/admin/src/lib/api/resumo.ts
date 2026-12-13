import { ResumoPlataforma } from "@aurea/contracts";
import { api } from "../api.js";
import { ROTAS_ADMIN } from "../rotasAdmin.js";

/**
 * **L3** — a plataforma em números.
 *
 * ⚠️ **Só números, e isso é a garantia, não o estilo.** Nenhum campo aqui é `string` vinda de
 * linha de dado: um agregado não tem como vazar linha de tenant nenhum. `reservas30d` é o único
 * contato desta superfície com um modelo de módulo, e é `count` — é o que mantém a invariante 2
 * sem exceção aqui.
 *
 * O `parse` garante os **cinco** estados de assinatura, zerados inclusive: desde a 0010 o
 * `assinaturasPorEstado` é `z.object` e não `z.record`, porque `z.record` de enum inferia
 * `Partial<Record<>>` e a tela renderizaria vazio onde deve haver `0`.
 */
export async function buscarResumo() {
  const res = await api.get(ROTAS_ADMIN.resumo);
  return ResumoPlataforma.parse(res.data);
}
