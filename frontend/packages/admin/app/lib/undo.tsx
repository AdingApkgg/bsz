// Undo affordance for destructive actions: the latest action is offered as a
// Kumo toast with an "Undo" action that disappears after UNDO_WINDOW_MS.

import { createKumoToastManager } from "@cloudflare/kumo/components/toast";
import { ArrowUUpLeftIcon } from "@phosphor-icons/react";
import { t } from "~/lib/i18n";

const UNDO_WINDOW_MS = 6000;

/** Shared toast manager: `<Toasty>` renders it and non-React code dispatches through it. */
export const toastManager = createKumoToastManager();

export function offerUndo(label: string, undo: () => Promise<void>): void {
  const id = toastManager.add({
    title: label,
    variant: "success",
    timeout: UNDO_WINDOW_MS,
    actions: [
      {
        variant: "primary",
        size: "sm",
        icon: <ArrowUUpLeftIcon />,
        children: t("common.undo"),
        onClick: () => {
          toastManager.close(id);
          void undo();
        },
      },
    ],
  });
}
