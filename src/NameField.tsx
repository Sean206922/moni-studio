interface Props {
  name: string
  label: string
  hint: string
  onRename: (name: string) => void
}

/** Text that turns into a field on click. Enter keeps the new name, Esc the old one. */
export function NameField({ name, label, hint, onRename }: Props) {
  return (
    <input
      key={name}
      className="name"
      aria-label={label}
      data-hint={hint}
      defaultValue={name}
      spellCheck={false}
      onBlur={(e) => {
        const wanted = e.target.value.trim()
        e.target.value = name
        if (wanted && wanted !== name) onRename(wanted)
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') e.currentTarget.value = name
        if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur()
      }}
    />
  )
}
