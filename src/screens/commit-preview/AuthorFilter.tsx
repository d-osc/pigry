import { UserRound } from 'lucide-react';
import { AuthorAvatar, type AuthorIdentity } from '../../lib/AuthorAvatar';
import { FilterDropdown } from './FilterDropdown';

export function AuthorFilter({ authors, selected, onChange, avatarMap }: {
  authors: ReadonlyMap<string, AuthorIdentity>;
  selected: string;
  onChange: (author: string) => void;
  avatarMap?: Record<string, string>;
}) {
  const icon = (name: string) => name
    ? <AuthorAvatar author={authors.get(name) ?? { name }} avatarMap={avatarMap} className="author-avatar--compact" size={32} decorative />
    : <UserRound size={16} strokeWidth={1.25} aria-hidden="true" />;

  const names = ['', ...Array.from(authors.keys()).sort()];

  return (
    <FilterDropdown icon={icon(selected)} label={selected || 'All authors'} active={!!selected} closeOnSelect>
      {names.map(name => (
        <button key={name} type="button" role="menuitemradio" aria-checked={selected === name}
          className={`filter-dd__item${selected === name ? ' filter-dd__item--active' : ''}`}
          onClick={() => onChange(name)}>
          {icon(name)}
          <span>{name || 'All authors'}</span>
        </button>
      ))}
    </FilterDropdown>
  );
}
