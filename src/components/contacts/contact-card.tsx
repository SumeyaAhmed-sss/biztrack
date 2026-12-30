import { MailIcon, MapPinIcon, PhoneIcon } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { cn } from "cn";

/** Phone, email and address of a customer or supplier. */
export function ContactCard({
  contact,
}: {
  contact: { phone: string; email: string | null; address: string | null };
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Contact</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 text-sm">
        <a href={`tel:${contact.phone}`} className="flex items-center gap-2 hover:underline">
          <PhoneIcon className="size-4 text-muted-foreground" /> {contact.phone}
        </a>
        {contact.email && (
          <a href={`mailto:${contact.email}`} className="flex items-center gap-2 hover:underline">
            <MailIcon className="size-4 text-muted-foreground" /> {contact.email}
          </a>
        )}
        {contact.address && (
          <span className="flex items-center gap-2">
            <MapPinIcon className="size-4 text-muted-foreground" /> {contact.address}
          </span>
        )}
      </CardContent>
    </Card>
  );
}

/** One figure in a profile's summary list. */
export function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("tabular-nums", strong ? "text-lg font-bold" : "font-medium")}>{value}</dd>
    </div>
  );
}
