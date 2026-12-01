import type { ComponentProps } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import './CommitAccordionButton.css';

type Props = Omit<ComponentProps<'button'>, 'aria-expanded' | 'type'> & { expanded: boolean };

export function CommitAccordionButton({ expanded, className, children, ...props }: Props) {
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <button {...props} type="button" className={`commit-accordion__trigger ${className ?? ''}`} aria-expanded={expanded}>
      <Chevron size={13} className="commit-accordion__chevron" aria-hidden="true" />
      {children}
    </button>
  );
}
