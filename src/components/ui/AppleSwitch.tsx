import React from 'react';

interface AppleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  ariaLabel?: string;
  disabled?: boolean;
  accent?: 'orange' | 'green' | 'emerald';
  size?: 'sm' | 'md';
  labelPosition?: 'left' | 'right';
  className?: string;
}

export const AppleSwitch: React.FC<AppleSwitchProps> = ({
  checked,
  onChange,
  label,
  description,
  ariaLabel,
  disabled = false,
  accent = 'orange',
  size = 'md',
  labelPosition = 'right',
  className = '',
}) => {
  const isSmall = size === 'sm';
  const trackClasses = isSmall ? 'w-9 h-5' : 'w-11 h-6';
  const thumbClasses = isSmall ? 'w-4 h-4' : 'w-5 h-5';
  const translateClass = checked
    ? isSmall
      ? 'translate-x-4'
      : 'translate-x-5'
    : 'translate-x-0';

  const activeTrackColor =
    accent === 'green' || accent === 'emerald' ? 'bg-[#0C831F]' : 'bg-[#0C831F]';

  const switchButton = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel || label || 'Toggle option'}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`group relative inline-flex shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shadow-[inset_0_1px_2px_rgba(15,23,42,0.12)] ${trackClasses} ${
        checked ? activeTrackColor : 'bg-neutral-200/95 hover:bg-neutral-300/90'
      }`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none block rounded-full bg-white shadow-[0_1px_2px_rgba(15,23,42,0.16),0_2px_6px_rgba(15,23,42,0.12)] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-active:scale-95 ${thumbClasses} ${translateClass}`}
      />
    </button>
  );

  if (!label && !description) {
    return <span className={className}>{switchButton}</span>;
  }

  return (
    <div
      className={`inline-flex items-center gap-3 select-none ${
        labelPosition === 'left' ? 'justify-between w-full' : ''
      } ${disabled ? 'opacity-50' : ''} ${className}`}
    >
      {labelPosition === 'left' && (
        <div
          onClick={() => !disabled && onChange(!checked)}
          className="min-w-0 flex-1 cursor-pointer"
        >
          {label && <p className="text-xs font-semibold text-neutral-900 leading-snug">{label}</p>}
          {description && (
            <p className="text-[11px] text-neutral-500 mt-0.5 leading-relaxed">{description}</p>
          )}
        </div>
      )}

      {switchButton}

      {labelPosition === 'right' && (
        <div
          onClick={() => !disabled && onChange(!checked)}
          className="min-w-0 cursor-pointer"
        >
          {label && <span className="block text-xs font-semibold text-neutral-800 leading-snug">{label}</span>}
          {description && (
            <span className="block text-[11px] text-neutral-500 mt-0.5 leading-relaxed">{description}</span>
          )}
        </div>
      )}
    </div>
  );
};
