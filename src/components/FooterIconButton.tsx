import type { LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title" | "children" | "aria-label"> & {
  icon: LucideIcon;
  /** Accessible name and tooltip, e.g. "Delete". */
  label: string;
  /** Keyboard shortcut shown in the tooltip, e.g. "Ctrl+Del". */
  shortcut?: string;
  primary?: boolean;
  danger?: boolean;
};

/** Icon-only button for transaction footers. The name and shortcut live in the tooltip and the accessible name. */
export function FooterIconButton({ icon: Icon, label, shortcut, primary, danger, className, type = "button", ...rest }: Props) {
  const tip = shortcut ? `${label} (${shortcut})` : label;
  const ariaShortcut = shortcut?.replace(/\bCtrl\b/g, "Control").replace(/\bDel\b/g, "Delete").replace(/\bEsc\b/g, "Escape");
  return (
    <button data-nav type={type} aria-label={label} aria-keyshortcuts={ariaShortcut} title={tip}
      className={`btn !w-9 !gap-0 !justify-center !px-0 ${primary ? "btn-primary" : ""} ${danger ? "btn-danger" : ""} ${className ?? ""}`} {...rest}>
      <Icon size={16} aria-hidden="true" />
    </button>
  );
}
