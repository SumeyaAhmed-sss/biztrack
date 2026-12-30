import { useEffect } from "react";

import { watchIdle } from "#/lib/idle-timer";
import { signOutFn } from "#/server/auth.functions";

/**
 * Client half of NFR-10: sign out after `ms` without user input in any tab. The
 * server session also expires after 30 idle minutes, so this just keeps the UI
 * honest (e.g. a shop computer left open).
 */
export function useIdleLogout(ms: number) {
  useEffect(
    () =>
      watchIdle(ms, () => {
        // server already expires idle sessions; sign out anyway and reload to clear cached data
        void signOutFn()
          .catch(() => undefined)
          .then(() => window.location.assign("/login?reason=idle"));
      }),
    [ms],
  );
}
