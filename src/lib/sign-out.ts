import { toast } from "sonner";

import { errorMessage } from "#/lib/session";
import { signOutFn } from "#/server/auth.functions";

/**
 * Sign out, then do a full page load so no cached data from the previous
 * user (React Query cache, router state) survives in this tab.
 */
export async function signOutAndLeave(to: string): Promise<void> {
  try {
    await signOutFn();
  } catch (err) {
    toast.error(errorMessage(err, "Could not sign out. Please try again."));
    return;
  }
  window.location.assign(to);
}
