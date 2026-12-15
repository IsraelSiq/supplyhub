import Link from "next/link";
import { Boxes } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import type { HeaderViewer } from "./account-links";
import { AccountMenu } from "./account-menu";

export const navItems = [
  { href: "/buscar", label: "Buscar produtos" },
  { href: "/segmentos", label: "Segmentos" },
  { href: "/cotacoes", label: "Minhas cotações" },
  { href: "/fornecedores", label: "Para fornecedores" },
];

export function SiteHeaderView({ viewer }: { viewer: HeaderViewer | null }) {
  return (
    <header className="relative z-10 border-b bg-background/95 backdrop-blur">
      <div className="mx-auto flex min-h-14 max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2 lg:gap-x-6">
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2 font-semibold"
        >
          <Boxes className="size-5 text-primary" />
          SupplyHub
        </Link>
        <nav
          aria-label="Navegação principal"
          className="hidden flex-1 items-center gap-4 text-sm text-muted-foreground lg:flex"
        >
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="hover:text-foreground"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {viewer ? (
            <AccountMenu viewer={viewer} />
          ) : (
            <>
              <Link
                href="/login"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Entrar
              </Link>
              <Link href="/cadastro" className={buttonVariants({ size: "sm" })}>
                Cadastrar empresa
              </Link>
            </>
          )}
        </div>
      </div>
      <nav
        aria-label="Navegação principal"
        className="border-t text-sm text-muted-foreground lg:hidden"
      >
        <div className="mx-auto grid max-w-6xl grid-cols-2 px-2 py-1 sm:grid-cols-4">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-md px-2 py-2 hover:bg-muted hover:text-foreground"
            >
              {item.label}
            </Link>
          ))}
        </div>
      </nav>
    </header>
  );
}
