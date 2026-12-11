// ⌘ on Apple platforms, Ctrl elsewhere — for shortcut hints.

const MOD_KEY_LABEL: string =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform)
    ? "⌘"
    : typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent)
      ? "⌘"
      : "Ctrl+";

export { MOD_KEY_LABEL };
