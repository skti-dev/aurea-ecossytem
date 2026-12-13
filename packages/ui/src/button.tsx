import * as React from "react";
import { cn } from "./cn.js";

type Variant = "primary" | "outline" | "ghost";
type Size = "sm" | "md" | "lg";

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

// O canto é `rounded-forma-botao` (core/0047): sem `--raio-botao` setada (painel, admin) vale 0.375rem, o mesmo
// `rounded-md` de antes; no agendar, segue a forma do estabelecimento.
//
// Consome a rampa `primaria` (temável por tenant). Sem `--cor-primaria-*` setada
// (painel), cada shade cai no valor aurea exato → visual idêntico ao de antes.
//
// A cor do TEXTO do `primary` também vem da rampa (`sobre-primaria`, 0003) e não é fixa: a
// cor é do lojista e pode ser um amarelo, onde branco dá 1.40:1. O hover tem o seu próprio
// token porque o shade 600 pode pedir a cor oposta do 500.
const variants: Record<Variant, string> = {
  primary:
    "bg-primaria-500 text-sobre-primaria hover:bg-primaria-600 hover:text-sobre-primaria-600",
  outline: "border border-primaria-500 text-primaria-600 hover:bg-primaria-50",
  ghost: "text-primaria-600 hover:bg-primaria-50"
};

const sizes: Record<Size, string> = {
  sm: "h-8 px-3 text-sm",
  md: "h-10 px-4 text-sm",
  lg: "h-12 px-6 text-base"
};

/** Botão base do design system Aurea (padrão shadcn, estilizado por Tailwind). */
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "md", ...props }, ref) => (
    <button
      ref={ref}
      className={cn(
        "inline-flex items-center justify-center rounded-forma-botao font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primaria-400 disabled:pointer-events-none disabled:opacity-50",
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    />
  )
);
Button.displayName = "Button";
