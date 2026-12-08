import React from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from 'next-themes'
import { Globe, Moon, Sun } from 'lucide-react'
import { setAppLanguage } from '@renderer/i18n'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import { cn } from '@renderer/lib/utils'

const LANGUAGES = [
  { code: 'ru-RU', short: 'RU', label: 'Русский' },
  { code: 'en-US', short: 'EN', label: 'English' },
  { code: 'zh-CN', short: '中文', label: '中文' }
] as const

const normalizeLanguage = (language?: string): string => {
  if (!language) return 'ru-RU'
  if (language.startsWith('zh')) return 'zh-CN'
  if (language.startsWith('en')) return 'en-US'
  return 'ru-RU'
}

/**
 * Compact language + theme switcher that lives in the top bar next to the
 * window controls, mirroring the reference layout. Both actions persist:
 * language goes to localStorage (i18n bootstraps from it) and theme goes
 * through the app config so the native window follows.
 */
const QuickSettings: React.FC = () => {
  const { i18n } = useTranslation()
  const { appConfig, patchAppConfig } = useAppConfig()
  const { resolvedTheme, setTheme } = useTheme()

  const current = normalizeLanguage(i18n.language)
  const language = LANGUAGES.find((item) => item.code === current) ?? LANGUAGES[0]
  const isDark = (resolvedTheme ?? appConfig?.appTheme ?? 'dark') !== 'light'

  const cycleLanguage = (): void => {
    const index = LANGUAGES.findIndex((item) => item.code === current)
    const next = LANGUAGES[(index + 1) % LANGUAGES.length]
    setAppLanguage(next.code)
  }

  const toggleTheme = (): void => {
    const next = isDark ? 'light' : 'dark'
    setTheme(next)
    void patchAppConfig({ appTheme: next })
  }

  return (
    <div className="flex items-center gap-0.5 rounded-full border border-stroke/60 bg-card/55 px-1 py-1 shadow-sm backdrop-blur-xl">
      <button
        type="button"
        onClick={cycleLanguage}
        title={language.label}
        aria-label={language.label}
        className="flex h-6 items-center gap-1 rounded-full px-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
      >
        <Globe className="size-3.5" />
        <span>{language.short}</span>
      </button>
      <span aria-hidden className="h-4 w-px bg-stroke/70" />
      <button
        type="button"
        onClick={toggleTheme}
        title={isDark ? 'Светлая тема' : 'Тёмная тема'}
        aria-label={isDark ? 'Светлая тема' : 'Тёмная тема'}
        className={cn(
          'flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors',
          'hover:bg-muted/60 hover:text-foreground'
        )}
      >
        {isDark ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
      </button>
    </div>
  )
}

export default QuickSettings
