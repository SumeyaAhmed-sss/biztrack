import { Link, createFileRoute, redirect } from "@tanstack/react-router";

import { Wordmark } from "#/components/brand";
import { MoneyFigure } from "#/components/metric";
import { ThemeMenu } from "#/components/theme";
import { Button } from "#/components/ui/button";
import { homeFor } from "#/lib/session";
import { getSessionFn } from "#/server/auth.functions";

export const Route = createFileRoute("/")({
  beforeLoad: async () => {
    const session = await getSessionFn();
    if (session) throw redirect({ to: homeFor(session.user.role) });
  },
  component: Landing,
});

const FEATURES = [
  { title: "Sales and expenses", text: "Record money in and out in a few taps." },
  { title: "Profit, every day", text: "Today, this week and this month, side by side." },
  { title: "Stock", text: "Know what's running low and what isn't selling." },
  { title: "Customer credit", text: "See who owes you, and get reminded when it's due." },
];

/** Example figures for the preview card; not real data. */
const SAMPLE = [
  { label: "Revenue", value: "ETB 12,480.00" },
  { label: "Expenses", value: "ETB 3,215.00" },
];

function Landing() {
  return (
    <div className="flex min-h-svh flex-col bg-canvas">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
        <Wordmark className="text-base" />
        <div className="flex items-center gap-1">
          <ThemeMenu />
          <Button asChild variant="ghost">
            <Link to="/login">Sign in</Link>
          </Button>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-12 px-4 py-12 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:gap-16">
        <div className="max-w-xl">
          <h1 className="text-4xl leading-[1.08] font-semibold tracking-[-0.025em] sm:text-5xl">
            Know your shop's profit at the end of every day.
          </h1>
          <p className="mt-5 text-lg text-muted-foreground">
            Record sales and expenses, keep track of stock and customer credit, and get clear
            reports. On your phone or your computer.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg" className="h-11 px-6 text-[0.9375rem]">
              <Link to="/register">Register your business</Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="h-11 px-6 text-[0.9375rem]">
              <Link to="/login">Sign in</Link>
            </Button>
          </div>
        </div>

        <figure
          aria-label="Example of the daily summary"
          className="w-full max-w-md lg:justify-self-end"
        >
          <div className="rounded-2xl bg-card p-6 shadow-raised">
            <div className="flex items-baseline justify-between">
              <span className="font-semibold">Today</span>
              <span className="text-sm text-muted-foreground">Example</span>
            </div>
            <div className="mt-6 text-sm text-muted-foreground">Net profit</div>
            <div className="text-5xl leading-tight font-semibold text-primary">
              <MoneyFigure value="ETB 9,265.00" />
            </div>
            <dl className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-border">
              {SAMPLE.map((s) => (
                <div key={s.label} className="bg-card py-3 pr-3 first:pl-0 last:pl-4">
                  <dt className="text-sm text-muted-foreground">{s.label}</dt>
                  <dd className="text-xl font-semibold">
                    <MoneyFigure value={s.value} />
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </figure>
      </main>

      <section className="border-t bg-card/60">
        <ul className="mx-auto grid max-w-6xl gap-x-8 gap-y-6 px-4 py-10 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
          {FEATURES.map((f) => (
            <li key={f.title}>
              <div className="font-semibold">{f.title}</div>
              <div className="mt-1 text-sm text-muted-foreground">{f.text}</div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
