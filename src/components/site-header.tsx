import Link from "next/link";
import { Boxes } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

export const navItems = [
  { href: "/buscar", label: "Buscar produtos" },
  { href: "/segmentos", label: "Segmentos" },
  { href: "/cotacoes", label: "Minhas cotações" },
  { href: "/fornecedores", label: "Para fornecedores" },
];

export function SiteHeader() {
  return (
    <header className="border-b bg-background/95 backdrop-blur">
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
          <Link
            href="/fornecedores"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Sou fornecedor
          </Link>
          <Link href="/buscar" className={buttonVariants({ size: "sm" })}>
            Pedir cotação
          </Link>
        </div>
      </div>
    </header>
  );
}
