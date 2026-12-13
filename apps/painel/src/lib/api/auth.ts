import type { LoginInput, LoginResponse, UserPublic } from "@aurea/contracts";
import { api, ROTA_ME } from "../api";

export async function login(input: LoginInput): Promise<LoginResponse> {
  const { data } = await api.post<LoginResponse>("/auth/login", input);
  return data;
}

export async function me(): Promise<UserPublic> {
  const { data } = await api.get<UserPublic>(ROTA_ME);
  return data;
}

export async function logout(): Promise<void> {
  await api.post("/auth/logout");
}
