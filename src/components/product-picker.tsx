import { SearchIcon } from "lucide-react";
import { useId, useState } from "react";

import { Badge } from "#/components/ui/badge";
import { Input } from "#/components/ui/input";
import { cn } from "cn";

export type PickableProduct = {
  id: number;
  name: string;
  hint: string;
  expired?: boolean;
};

const MAX_SHOWN = 50;

/** Find a product by typing part of its name. Arrow keys and Enter work too. */
export function ProductPicker({
  products,
  onPick,
  placeholder = "Search products…",
  autoFocus,
}: {
  products: PickableProduct[];
  onPick: (id: number) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = products.filter((p) => words.every((w) => p.name.toLowerCase().includes(w)));
  const shown = found.slice(0, MAX_SHOWN);
  const current = Math.min(active, shown.length - 1);

  const pick = (productId: number) => {
    onPick(productId);
    setQuery("");
    setActive(0);
    setOpen(false);
  };
  const move = (to: number) => {
    setOpen(true);
    setActive(to);
    document.getElementById(`${id}-${to}`)?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div className="relative">
      <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        role="combobox"
        aria-label="Search products"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open && shown[current] ? `${id}-${current}` : undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        className="h-11 pl-9"
        placeholder={placeholder}
        value={query}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            move(Math.min(current + 1, shown.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            move(Math.max(current - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (open && shown[current]) pick(shown[current].id);
          } else if (e.key === "Escape" && open) {
            e.stopPropagation();
            setOpen(false);
          }
        }}
      />
      {open && (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label="Products"
          className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {shown.map((p, i) => (
            <li
              key={p.id}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === current}
              className={cn(
                "flex cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2.5 text-sm",
                i === current && "bg-accent text-accent-foreground",
              )}
              // keep focus in the search box, so its blur doesn't close the list first
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setActive(i)}
              onClick={() => pick(p.id)}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate font-medium">{p.name}</span>
                {p.expired && <Badge variant="danger">Expired</Badge>}
              </span>
              <span className="shrink-0 text-muted-foreground">{p.hint}</span>
            </li>
          ))}
          {found.length === 0 && (
            <li className="px-3 py-2.5 text-sm text-muted-foreground">
              {products.length === 0
                ? "No products to choose from."
                : `No product matches “${query}”.`}
            </li>
          )}
          {found.length > MAX_SHOWN && (
            <li className="px-3 py-2 text-xs text-muted-foreground">
              {found.length - MAX_SHOWN} more. Type more of the name.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
