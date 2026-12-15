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
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4">
        <Link href="/" className="flex items-center gap-2 font-semibold">
          <Boxes className="size-5 text-primary" />
          SupplyHub
        </Link>
        <nav className="hidden flex-1 items-center gap-4 text-sm text-muted-foreground md:flex">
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
      <nav className="flex gap-4 overflow-x-auto border-t px-4 py-2 text-sm whitespace-nowrap text-muted-foreground md:hidden">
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
    </header>
  );
}
