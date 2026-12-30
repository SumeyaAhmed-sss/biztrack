import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Wordmark } from "#/components/brand";
import { ThemeMenu } from "#/components/theme";

export function AuthLayout({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex min-h-svh flex-col bg-canvas">
      <header className="flex items-center justify-between px-4 py-4 sm:px-6">
        <Link to="/" className="rounded-lg text-base text-foreground">
          <Wordmark />
        </Link>
        <ThemeMenu />
      </header>
      <main className="flex flex-1 flex-col items-center justify-center px-4 pb-16">
        <div className="w-full max-w-[25rem]">
          <div className="rounded-2xl bg-card p-6 shadow-card sm:p-8">
            <h1 className="text-xl font-semibold">{title}</h1>
            {description && <p className="mt-1 text-muted-foreground">{description}</p>}
            <div className="mt-6">{children}</div>
          </div>
          {footer && <div className="mt-5 text-center text-sm text-muted-foreground">{footer}</div>}
        </div>
      </main>
    </div>
  );
}
