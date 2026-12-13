import axios from "axios";
import { HEADER_REQUISICAO_PROPRIA } from "@aurea/contracts";

/**
 * Cliente HTTP público. O tenant é identificado pelo slug do link (`/:tenantSlug`), que vai no
 * path e também no header `x-tenant-slug` (ver `lib/api/agendamento.ts`).
 *
 * `withCredentials` (0023): a sessão do consumidor é o cookie httpOnly `aurea.consumidor`, gravado
 * pela api (outra origem). Sem isto o navegador nem guarda nem manda o cookie. O JS nunca lê a
 * sessão: quem diz se há uma é `GET /consumidor/sessao` (`useSessaoConsumidor`). A api já responde
 * com `credentials: true` para as origens de `CORS_ORIGINS`, e todo pedido daqui já tinha preflight
 * pelo header `x-tenant-slug` — o CORS não muda.
 */
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? "http://localhost:3333",
  withCredentials: true,
  // core/0034 (#158): em TODA requisição. Força o preflight; sem ele, mutação com cookie é recusada (403).
  headers: { [HEADER_REQUISICAO_PROPRIA]: "1" }
});
