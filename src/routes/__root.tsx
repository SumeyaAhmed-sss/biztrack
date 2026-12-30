import { HeadContent, Scripts, createRootRouteWithContext } from "@tanstack/react-router";

import { NavigationProgress } from "#/components/loading";
import { THEME_INIT_SCRIPT } from "#/components/theme";
import { Toaster } from "#/components/ui/sonner";
import { TooltipProvider } from "#/components/ui/tooltip";
import type { RouterContext } from "#/router";

import appCss from "../styles.css?url";

export const Route = createRootRouteWithContext<RouterContext>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#f2f3f1" },
      { title: "BizTrack" },
      {
        name: "description",
        content: "Track your shop's expenses, revenue, stock and customer credit.",
      },
    ],
    links: [{ rel: "stylesheet", href: appCss }],
  }),
  shellComponent: RootDocument,
});

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <HeadContent />
      </head>
      <body className="bg-canvas font-sans antialiased [overflow-wrap:anywhere]">
        <NavigationProgress />
        <TooltipProvider>{children}</TooltipProvider>
        <Toaster position="top-center" />
        <Scripts />
      </body>
    </html>
  );
}
