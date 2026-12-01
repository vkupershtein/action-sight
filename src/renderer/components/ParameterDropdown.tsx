import { useLayoutEffect, useRef } from 'preact/hooks';

export interface ParameterDropdownProps {
  name: string;
  options: string[];
  value: string;
  isOpen: boolean;
  onToggle: () => void;
  onSelect: (option: string) => void;
}

/**
 * Render a themed custom parameter dropdown with viewport-clamped fixed positioning.
 * @param {ParameterDropdownProps} props - Dropdown state and callbacks.
 * @returns {import('preact').JSX.Element}
 */
export function ParameterDropdown({
  name,
  options,
  value,
  isOpen,
  onToggle,
  onSelect
}: ParameterDropdownProps) {
  const pillRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const pill = pillRef.current;
    const menu = menuRef.current;
    if (!isOpen || !pill || !menu) {
      return;
    }

    const rect = pill.getBoundingClientRect();
    const width = Math.max(rect.width, menu.scrollWidth);
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const openBelow = below >= Math.min(menu.scrollHeight, 180) || below >= above;

    menu.style.width = `${Math.min(width, window.innerWidth - 24)}px`;
    menu.style.maxHeight = `${Math.max(28, Math.min(180, openBelow ? below : above))}px`;
    menu.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 12))}px`;
    menu.style.top = `${openBelow ? rect.bottom + 4 : rect.top - menu.offsetHeight - 4}px`;
  }, [isOpen, options, value]);

  return (
    <div class="param-dropdown-wrap">
      <button
        ref={pillRef}
        type="button"
        class="param-dropdown-pill"
        aria-label={name}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}
      >
        <span class="param-dropdown-value">{value}</span>
        <span class="param-dropdown-arrow">
          <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
            <path
              d="M2.5 4.5L6 8L9.5 4.5"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              fill="none"
            />
          </svg>
        </span>
      </button>
      <div
        ref={menuRef}
        class={isOpen ? 'param-dropdown-menu is-open' : 'param-dropdown-menu'}
        role="listbox"
        aria-label={name}
      >
        {options.map((option) => {
          const isSelected = option === value;
          return (
            <button
              key={option}
              type="button"
              class={isSelected ? 'param-dropdown-item is-selected' : 'param-dropdown-item'}
              role="option"
              aria-selected={isSelected}
              onClick={(event) => {
                event.stopPropagation();
                onSelect(option);
              }}
            >
              {option}
            </button>
          );
        })}
      </div>
    </div>
  );
}
