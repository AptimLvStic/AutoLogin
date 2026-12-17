import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { GROUP_MAX_DEPTH, type AppSettings } from '@shared/types'
import { groupLevel, type GroupSummary } from '@shared/group-tree'

type Translate = (zhCN: string, en: string, zhTW: string, variables?: Record<string, string | number>) => string

export function GroupParentPicker({
  groups,
  value,
  onChange,
  tr,
  language
}: {
  groups: GroupSummary[]
  value: GroupSummary | null
  onChange: (group: GroupSummary | null) => void
  tr: Translate
  language: AppSettings['language']
}): React.JSX.Element {
  const listboxId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const availableParents = useMemo(
    () =>
      groups
        .filter(
          (group) =>
            group.actualName &&
            groupLevel(group.actualName ?? group.key) < GROUP_MAX_DEPTH
        )
        .sort((left, right) =>
          (left.actualName ?? '').localeCompare(right.actualName ?? '', language, {
            sensitivity: 'accent'
          })
        ),
    [groups, language]
  )
  const options = useMemo<(GroupSummary | null)[]>(
    () => [null, ...availableParents],
    [availableParents]
  )
  const filteredOptions = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase(language)
    if (!normalizedQuery) return options
    return options.filter((option) =>
      (option?.actualName ?? tr('无（一级分组）', 'None (top-level group)', '無（第一層分組）'))
        .toLocaleLowerCase(language)
        .includes(normalizedQuery)
    )
  }, [language, options, query, tr])
  const selectedPath = value?.actualName ?? ''
  const selectedLabel =
    value?.actualName ??
    tr('无（一级分组）', 'None (top-level group)', '無（第一層分組）')

  useEffect(() => {
    if (!open) return
    const focusFrame = window.requestAnimationFrame(() => searchRef.current?.focus())
    const closeOnOutsidePointer = (event: PointerEvent): void => {
      if (
        event.target instanceof Node &&
        !triggerRef.current?.parentElement?.contains(event.target)
      ) {
        setOpen(false)
        setQuery('')
      }
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    return () => {
      window.cancelAnimationFrame(focusFrame)
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    setActiveIndex((current) =>
      filteredOptions.length === 0 ? 0 : Math.min(current, filteredOptions.length - 1)
    )
  }, [filteredOptions.length, open])

  useEffect(() => {
    if (!open || filteredOptions.length === 0) return
    listRef.current
      ?.querySelector<HTMLElement>(`[data-parent-option-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, filteredOptions.length, open])

  function openMenu(): void {
    const selectedIndex = options.findIndex(
      (option) => (option?.actualName ?? '') === selectedPath
    )
    setQuery('')
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0)
    setOpen(true)
  }

  function closeMenu(restoreFocus = true): void {
    setOpen(false)
    setQuery('')
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus())
    }
  }

  function chooseParent(option: GroupSummary | null): void {
    onChange(option)
    closeMenu()
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (!open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeMenu()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (filteredOptions.length === 0) return
      const direction = event.key === 'ArrowDown' ? 1 : -1
      setActiveIndex(
        (current) =>
          (current + direction + filteredOptions.length) % filteredOptions.length
      )
      return
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      if (filteredOptions.length === 0) return
      setActiveIndex(event.key === 'Home' ? 0 : filteredOptions.length - 1)
      return
    }
    if (event.key === 'Enter' && filteredOptions.length > 0) {
      event.preventDefault()
      chooseParent(filteredOptions[activeIndex] ?? null)
    }
  }

  return (
    <div
      className={`group-parent-picker${open ? ' is-open' : ''}`}
      onKeyDown={handleKeyDown}
    >
      <button
        ref={triggerRef}
        type="button"
        className="group-parent-picker__trigger"
        onClick={() => (open ? closeMenu(false) : openMenu())}
        onKeyDown={(event) => {
          if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault()
            openMenu()
          }
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-labelledby="group-parent-label"
      >
        <span>{selectedLabel}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="group-parent-picker__menu">
          <label className="group-parent-picker__search">
            <Search size={13} aria-hidden="true" />
            <input
              ref={searchRef}
              value={query}
              data-app-search
              data-app-search-priority={40}
              aria-keyshortcuts="Control+F"
              onChange={(event) => {
                setQuery(event.target.value)
                setActiveIndex(0)
              }}
              placeholder={tr('搜索父级分组', 'Search parent groups', '搜尋父群組')}
              aria-label={tr('搜索父级分组', 'Search parent groups', '搜尋父群組')}
              autoComplete="off"
            />
          </label>
          <div
            ref={listRef}
            id={listboxId}
            className="group-parent-picker__options"
            role="listbox"
            aria-labelledby="group-parent-label"
            aria-activedescendant={
              filteredOptions.length > 0
                ? `${listboxId}-option-${activeIndex}`
                : undefined
            }
            tabIndex={-1}
          >
            {filteredOptions.map((option, index) => {
              const optionPath = option?.actualName ?? ''
              const isSelected = optionPath === selectedPath
              return (
                <button
                  type="button"
                  role="option"
                  id={`${listboxId}-option-${index}`}
                  data-parent-option-index={index}
                  className={`group-parent-picker__option${
                    index === activeIndex ? ' is-active' : ''
                  }${isSelected ? ' is-selected' : ''}`}
                  key={option?.key ?? '__top-level__'}
                  aria-selected={isSelected}
                  tabIndex={-1}
                  onPointerEnter={() => setActiveIndex(index)}
                  onClick={() => chooseParent(option)}
                >
                  <span>
                    {option?.actualName ??
                      tr(
                        '无（一级分组）',
                        'None (top-level group)',
                        '無（第一層分組）'
                      )}
                  </span>
                  {isSelected && <Check size={13} aria-hidden="true" />}
                </button>
              )
            })}
            {filteredOptions.length === 0 && (
              <p className="group-parent-picker__empty">
                {tr('没有匹配的分组', 'No matching groups', '沒有相符的群組')}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
