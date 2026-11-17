import type { Dispatch, SetStateAction } from 'react'
import type { Theme } from './theme'
import { defaultTheme } from './theme'
import styles from './appearance.module.css'

const copy = {
  title: 'Оформление',
  background: 'Оттенок фона',
  accent: 'Цвет акцента',
  reset: 'Сбросить цвета',
}

export function AppearanceSettings({ theme, onChange }: { theme: Theme, onChange: Dispatch<SetStateAction<Theme>> }) {
  return (
    <section className={styles.appearance} aria-labelledby="appearance-heading">
      <h2 id="appearance-heading">{copy.title}</h2>
      <div className={styles.colors}>
        {(['background', 'accent'] as const).map(key => (
          <label key={key} className={styles.field}>
            <span>{copy[key]}</span>
            <input type="color" value={theme[key]} onChange={event => {
              const value = event.currentTarget.value
              onChange(previous => ({ ...previous, [key]: value }))
            }} />
          </label>
        ))}
      </div>
      <button type="button"
        disabled={theme.background === defaultTheme.background && theme.accent === defaultTheme.accent}
        onClick={() => onChange(defaultTheme)}>{copy.reset}</button>
    </section>
  )
}
