import { useEffect, useRef } from "react";
import { toast } from "sonner";

import { errorMessage } from "#/lib/session";

/**
 * Forget a dialog's failed save once it closes, so the next time it opens it doesn't
 * show an old error. A save that fails after the dialog was closed is shown as a toast.
 */
export function useClearErrorOnClose(
  open: boolean,
  { error, reset }: { error: Error | null; reset: () => void },
) {
  const wasOpen = useRef(open);
  useEffect(() => {
    if (!open && error) {
      if (!wasOpen.current) toast.error(errorMessage(error));
      reset();
    }
    wasOpen.current = open;
  }, [open, error, reset]);
}
