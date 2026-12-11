import { Banner } from "@cloudflare/kumo/components/banner";
import { Button } from "@cloudflare/kumo/components/button";
import { Dialog, DialogClose, DialogRoot, DialogTitle } from "@cloudflare/kumo/components/dialog";
import { Input } from "@cloudflare/kumo/components/input";
import { Text } from "@cloudflare/kumo/components/text";
import { cn } from "@cloudflare/kumo/utils";
import { CheckIcon, CopyIcon, WarningCircleIcon, XIcon } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "~/lib/i18n";
import { useCopyFeedback } from "./use-copy-feedback";

/**
 * Kumo "Delete Resource" block, copied from
 * `@cloudflare/kumo/dist/blocks-source/delete-resource/delete-resource.tsx`.
 * Changes against upstream: imports go through the public entry points, the
 * internal `useCopyFeedback` hook is a local copy, and every user-facing string
 * comes from the console dictionary.
 */

export const KUMO_DELETE_RESOURCE_VARIANTS = {
  size: {
    sm: {
      classes: "",
      description: "Small dialog for simple delete confirmations",
    },
    base: {
      classes: "",
      description: "Default delete confirmation dialog size",
    },
  },
} as const;

export const KUMO_DELETE_RESOURCE_DEFAULT_VARIANTS = {
  size: "base",
} as const;

export type KumoDeleteResourceSize = keyof typeof KUMO_DELETE_RESOURCE_VARIANTS.size;

export interface KumoDeleteResourceVariantsProps {
  size?: KumoDeleteResourceSize;
}

export interface DeleteResourceProps extends KumoDeleteResourceVariantsProps {
  /** Whether the dialog is open */
  open: boolean;
  /** Callback when open state changes */
  onOpenChange: (open: boolean) => void;
  /** The name of the specific resource being deleted */
  resourceName: string;
  /** Callback when delete is confirmed */
  onDelete: () => void | Promise<void>;
  /** Whether the delete action is in progress */
  isDeleting?: boolean;
  /** Whether the confirmation input should be case-sensitive (default: true) */
  caseSensitive?: boolean;
  /** Custom delete button text (defaults to the console's generic "delete" label) */
  deleteButtonText?: string;
  /** Additional className for the dialog */
  className?: string;
  /** Error message to display if the delete action fails */
  errorMessage?: string | null;
}

/** Stands in for the resource name inside a translated sentence; see `aroundName`. */
const NAME_SLOT = "\uFFFC";

/**
 * Splits a translated template (rendered with `name: NAME_SLOT`) into the text
 * before and after the resource name, so the name can stay an inline control.
 */
function aroundName(template: string): [string, string] {
  const [before = "", after = ""] = template.split(NAME_SLOT);
  return [before, after];
}

export function DeleteResource({
  open,
  onOpenChange,
  resourceName,
  onDelete,
  isDeleting = false,
  caseSensitive = true,
  deleteButtonText,
  size = KUMO_DELETE_RESOURCE_DEFAULT_VARIANTS.size,
  errorMessage,
  className,
}: DeleteResourceProps) {
  const t = useT();
  const [confirmationInput, setConfirmationInput] = useState("");
  const { copied, runCopy, reset: resetCopyFeedback } = useCopyFeedback(1500);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    if (!open) {
      resetCopyFeedback();
      setConfirmationInput("");
    }
  }, [open, resetCopyFeedback]);

  const normalizeForComparison = useCallback(
    (str: string) => (caseSensitive ? str : str.toLowerCase()),
    [caseSensitive],
  );

  const isConfirmed = normalizeForComparison(confirmationInput) === normalizeForComparison(resourceName);

  const handleDelete = useCallback(async () => {
    if (!isConfirmed || isDeleting) return;
    await onDelete();
  }, [isConfirmed, isDeleting, onDelete]);

  const handleCopy = useCallback(async () => {
    if (!openRef.current) return;

    await runCopy(
      () => navigator.clipboard.writeText(resourceName),
      (error) => console.warn("Clipboard copy failed", error),
    );
  }, [resourceName, runCopy]);

  const [bodyBefore, bodyAfter] = aroundName(t("del.body", { name: NAME_SLOT }));
  const [promptBefore, promptAfter] = aroundName(t("del.type_to_confirm", { name: NAME_SLOT }));

  return (
    <DialogRoot open={open} onOpenChange={onOpenChange}>
      <Dialog size={size} className={cn("p-0", className)}>
        <div className="flex items-center justify-between border-b border-kumo-line px-6 py-4">
          <DialogTitle className="text-lg font-semibold">
            {t("del.title", { name: resourceName })}
          </DialogTitle>
          <DialogClose
            render={(props) => (
              <Button
                {...props}
                variant="ghost"
                shape="square"
                size="sm"
                aria-label={t("kumo.close")}
                disabled={isDeleting}
              >
                <XIcon size={18} />
              </Button>
            )}
          />
        </div>

        <div className="flex flex-col gap-4 p-6">
          <div className="flex flex-col gap-2">
            {errorMessage && (
              <Banner icon={<WarningCircleIcon />} variant="error">
                {errorMessage}
              </Banner>
            )}
            <div className="max-w-prose text-pretty">
              <Text variant="secondary" as="p">
                {bodyBefore}
                <span className="font-medium text-kumo-default">{resourceName}</span>
                {bodyAfter}
              </Text>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5 text-base">
              <span>
                {promptBefore}
                <button
                  type="button"
                  className="group inline rounded-md bg-kumo-tint px-2 py-1 font-mono text-sm font-semibold hover:cursor-pointer hover:bg-kumo-fill"
                  onClick={handleCopy}
                  aria-label={t("del.copy", { name: resourceName })}
                >
                  {resourceName}

                  {copied ? (
                    <CheckIcon size={12} weight="bold" className="ml-1.5 inline" />
                  ) : (
                    <CopyIcon
                      size={12}
                      weight="bold"
                      className="ml-1.5 inline text-kumo-subtle group-hover:text-kumo-default"
                    />
                  )}
                </button>
                {promptAfter}
              </span>
            </div>
            <Input
              placeholder={resourceName}
              value={confirmationInput}
              onChange={(e) => setConfirmationInput(e.target.value)}
              disabled={isDeleting}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label={t("del.input_label", { name: resourceName })}
              className="w-full"
            />
          </div>
        </div>

        <div className="flex justify-end gap-3 border-t border-kumo-line px-6 py-4">
          <DialogClose
            render={(props) => (
              <Button {...props} variant="secondary" disabled={isDeleting}>
                {t("common.cancel")}
              </Button>
            )}
          />
          <Button
            variant="destructive"
            onClick={handleDelete}
            disabled={!isConfirmed || isDeleting}
            loading={isDeleting}
          >
            {deleteButtonText ?? t("common.delete")}
          </Button>
        </div>
      </Dialog>
    </DialogRoot>
  );
}

DeleteResource.displayName = "DeleteResource";
