import { Button } from "@cloudflare/kumo/components/button";
import { ArrowUUpLeftIcon, XIcon } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { useT } from "~/lib/i18n";
import { dismissUndo, runUndo, useUndo } from "~/lib/undo";

// Bottom-centre "undo" bar for the latest destructive action: a countdown
// strip shows how long the action can still be reverted.
export function UndoToast() {
  const t = useT();
  const entry = useUndo();
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!entry) {
      setProgress(0);
      return;
    }
    const total = Math.max(1, entry.expiresAt - Date.now());
    const start = Date.now();
    let frame = 0;
    const tick = () => {
      const elapsed = Date.now() - start;
      setProgress(Math.min(100, (elapsed / total) * 100));
      if (elapsed < total) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [entry]);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center">
      <AnimatePresence>
        {entry && (
          <motion.div
            key={entry.id}
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ duration: 0.2 }}
            className="pointer-events-auto overflow-hidden rounded-lg bg-kumo-base text-kumo-default shadow-lg ring ring-kumo-line"
          >
            <div className="flex items-center gap-3 px-4 py-2.5">
              <span className="text-sm">{entry.label}</span>
              <Button variant="primary" size="sm" icon={<ArrowUUpLeftIcon />} onClick={() => void runUndo()}>
                {t("common.undo")}
              </Button>
              <button
                type="button"
                className="text-kumo-subtle hover:text-kumo-default"
                onClick={dismissUndo}
                aria-label="dismiss"
              >
                <XIcon className="size-3.5" />
              </button>
            </div>
            <div className="h-0.5 bg-kumo-fill">
              <div className="h-full bg-kumo-brand" style={{ width: `${progress}%` }} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
