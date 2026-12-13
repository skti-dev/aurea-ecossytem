import type { Promocao, PromocaoInputEntrada } from "@aurea/contracts";
import { api } from "../api";

/** Promoções (agendamento/0044). Listar com o módulo; escrever com o Premium (a api barra com `402`). */
const base = "/modules/agendamento/promocoes";

export const listarPromocoes = () => api.get<Promocao[]>(base).then((r) => r.data);
export const criarPromocao = (input: PromocaoInputEntrada) => api.post<Promocao>(base, input).then((r) => r.data);
export const atualizarPromocao = (id: string, input: PromocaoInputEntrada) =>
  api.put<Promocao>(`${base}/${id}`, input).then((r) => r.data);
export const pausarPromocao = (id: string) => api.post<Promocao>(`${base}/${id}/pausar`).then((r) => r.data);
export const retomarPromocao = (id: string) => api.post<Promocao>(`${base}/${id}/retomar`).then((r) => r.data);
export const excluirPromocao = (id: string) => api.delete(`${base}/${id}`).then(() => undefined);
