import React, { useMemo } from 'react';
import { Clock } from 'lucide-react';
import { formatTimeDisplay, generateTimeSlots } from '../../utils/calendar';
import { SelectDropdown } from './SelectDropdown';

interface TimePickerProps {
  id?: string;
  value: string; // HH:mm
  onChange: (value: string) => void;
  ariaLabel?: string;
  className?: string;
}

export const TimePicker: React.FC<TimePickerProps> = ({
  id,
  value,
  onChange,
  ariaLabel = 'Select time',
  className = '',
}) => {
  const options = useMemo(() => {
    const base = generateTimeSlots(30);
    if (value && !base.some((slot) => slot.value === value)) {
      return [
        { value, label: formatTimeDisplay(value) },
        ...base,
      ].sort((a, b) => a.value.localeCompare(b.value));
    }
    return base;
  }, [value]);

  return (
    <div className={`relative flex items-center ${className}`}>
      <Clock className="w-3.5 h-3.5 text-neutral-400 absolute left-3 pointer-events-none z-[1]" />
      <SelectDropdown
        id={id}
        value={value}
        onChange={onChange}
        options={options}
        ariaLabel={ariaLabel}
        className="w-full pl-8"
      />
    </div>
  );
};
