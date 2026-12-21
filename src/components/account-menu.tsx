"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Building2, ChevronDown, LogOut } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ROLE_LABELS,
  accountLinkSections,
  type HeaderViewer,
} from "./account-links";

export function AccountMenu({ viewer }: { viewer: HeaderViewer }) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState("");
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function logout() {
    setLeaving(true);
    setError("");
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error();
      setOpen(false);
      router.replace("/");
      router.refresh();
    } catch {
      setError("Não foi possível sair. Tente novamente.");
    } finally {
      setLeaving(false);
    }
  }

  return (
    <div ref={container} className="relative flex items-center gap-1">
      <div>
        <Button
          variant="outline"
          size="sm"
          aria-haspopup="true"
          aria-expanded={open}
          aria-controls="account-menu"
          onClick={() => setOpen((value) => !value)}
          className="max-w-[min(8rem,30vw)] sm:max-w-[min(12rem,38vw)]"
        >
          <Building2 />
          <span className="truncate">{viewer.organizationName}</span>
          <ChevronDown />
        </Button>
        {open && (
          <div
            id="account-menu"
            className="absolute right-0 z-50 mt-2 w-72 max-w-[calc(100vw-3rem)] rounded-xl border bg-background p-2 text-sm shadow-lg"
          >
            <div className="space-y-1 border-b px-2 pt-1 pb-3">
              <p className="font-medium wrap-anywhere">
                {viewer.organizationName}
              </p>
              <p className="truncate text-muted-foreground">
                {viewer.userName} · {viewer.email}
              </p>
              <div className="flex flex-wrap gap-1 pt-1">
                <Badge variant="secondary">{ROLE_LABELS[viewer.role]}</Badge>
                {viewer.organizationStatus === "PENDING" && (
                  <Badge variant="outline">Em verificação</Badge>
                )}
                {viewer.isPlatformAdmin && <Badge>Admin da plataforma</Badge>}
              </div>
            </div>
            <nav aria-label="Menu da empresa" className="py-1">
              {accountLinkSections(viewer).map((section) => (
                <div key={section.title} className="py-1">
                  <p className="px-2 py-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    {section.title}
                  </p>
                  {section.links.map((link) => (
                    <Link
                      key={link.href}
                      href={link.href}
                      onClick={() => setOpen(false)}
                      className="block rounded-md px-2 py-1.5 hover:bg-muted"
                    >
                      {link.label}
                    </Link>
                  ))}
                </div>
              ))}
            </nav>
          </div>
        )}
      </div>
      <Button
        variant="outline"
        size="sm"
        onClick={logout}
        disabled={leaving}
        className="px-2"
      >
        <LogOut />
        {leaving ? "Saindo…" : "Sair"}
      </Button>
      {error && (
        <p
          role="alert"
          className="absolute top-full right-0 z-50 mt-2 w-64 rounded-lg border border-destructive/40 bg-background px-3 py-2 text-xs text-destructive shadow-lg"
        >
          {error}
        </p>
      )}
    </div>
  );
}
