"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const tabs = [
  { href: "/admin", label: "Monitor e planos" },
  { href: "/admin/empresas", label: "Moderação de empresas" },
  { href: "/admin/categorias", label: "Categorias e restrições" },
];

export function AdminNav() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Administração"
      className="mx-auto flex max-w-6xl gap-2 overflow-x-auto px-4 pt-6 text-sm"
    >
      {tabs.map((tab) => {
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "rounded-lg border px-3 py-1.5 whitespace-nowrap",
              active
                ? "border-primary bg-primary text-primary-foreground"
                : "hover:bg-muted",
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
