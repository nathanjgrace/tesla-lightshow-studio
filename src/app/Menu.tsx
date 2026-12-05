import { ChevronDown, Check } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useDismiss } from './useDismiss';

export interface MenuItem {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  /** A shortcut, shown at the right. */
  keys?: string;
  /** Defined on items that are one of a set of choices. */
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

export interface MenuSection {
  label?: string;
  items: MenuItem[];
}

/**
 * A button that opens a list of sections. Arrow keys move through the items,
 * Home and End jump, Esc closes and returns focus to the button.
 */
export function Menu({
  label,
  tip,
  ariaLabel,
  sections,
  align = 'left',
  className = '',
  plain,
}: {
  label: ReactNode;
  tip?: string;
  ariaLabel?: string;
  sections: MenuSection[];
  align?: 'left' | 'right';
  className?: string;
  /** No chevron and no button chrome: for an icon. */
  plain?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, ref, close);

  const items = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>('.menu-item:not(:disabled)') ?? [])];
  useEffect(() => {
    if (!open) return;
    // Start on the current choice if there is one.
    const list = items();
    (list.find((el) => el.classList.contains('checked')) ?? list[0])?.focus({ preventScroll: false });
  }, [open]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (!open) return;
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const go = (n: number) => {
      e.preventDefault();
      list[(n + list.length) % list.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i < 0 ? list.length - 1 : i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(list.length - 1);
    else if (e.key === 'Escape') {
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    } else if (e.key === 'Tab') setOpen(false);
  }

  return (
    <div className={`menu ${className}`} ref={ref} onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        className={`menu-trigger${plain ? ' plain' : ''}${open ? ' open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        data-tip={open ? undefined : tip}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {label}
        {!plain && <ChevronDown size={14} className="menu-chevron" />}
      </button>
      {open && (
        <div className={`menu-panel ${align}`} role="menu">
          {sections
            .filter((s) => s.items.length)
            .map((section, i) => (
              <div key={i} className="menu-section" role="group" aria-label={section.label}>
                {section.label && <div className="menu-header">{section.label}</div>}
                {section.items.map((item) => (
                  <button
                    key={item.id}
                    role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
                    aria-checked={item.checked}
                    className={`menu-item${item.checked ? ' checked' : ''}${item.danger ? ' danger' : ''}`}
                    disabled={item.disabled}
                    onClick={() => {
                      setOpen(false);
                      item.onSelect();
                    }}
                  >
                    <span className="menu-icon">{item.checked ? <Check size={14} /> : item.icon}</span>
                    <span className="menu-text">
                      <span className="menu-label">{item.label}</span>
                      {item.hint && <span className="menu-hint">{item.hint}</span>}
                    </span>
                    {item.keys && <kbd>{item.keys}</kbd>}
                  </button>
                ))}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
