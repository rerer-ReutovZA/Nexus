import { useEffect, type CSSProperties } from 'react'
import { useRoutes } from 'react-router-dom'
import { toast } from 'sonner'
import { useTheme } from 'next-themes'
import './i18n'
import routes from '@renderer/routes'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import { useSounds } from '@renderer/hooks/use-sounds'
import { applyTheme, setNativeTheme } from '@renderer/utils/ipc'
import { SidebarProvider } from '@renderer/components/ui/sidebar'
import AppSidebar from '@renderer/components/app-sidebar'
import AppUpdateOverlay from '@renderer/components/app-update-overlay'
import WindowControls from '@renderer/components/window-controls'
import { platform } from '@renderer/utils/init'
import { attachLogsStore } from '@renderer/store/logs-store'
import { attachTgwsStore } from '@renderer/store/tgws-store'
import { attachZapretStore } from '@renderer/store/zapret-store'
import { attachZapretTestStore } from '@renderer/store/zapret-test-store'

const App: React.FC = () => {
  const { appConfig } = useAppConfig()
  const configuredTheme = appConfig?.appTheme
  const {
    appTheme = 'dark',
    customTheme,
    enableVibrancy = false,
    backgroundImageOpacity = 65,
    backgroundBlur = 48
  } = appConfig || {}
  const { setTheme } = useTheme()
  const page = useRoutes(routes)
  const ambientOpacity = Math.min(100, Math.max(0, backgroundImageOpacity)) / 100
  const ambientBlur = Math.min(96, Math.max(0, backgroundBlur))

  useSounds()

  useEffect(() => {
    const d1 = attachLogsStore()
    const d2 = attachTgwsStore()
    const d3 = attachZapretStore()
    const d4 = attachZapretTestStore()
    return () => {
      d1()
      d2()
      d3()
      d4()
    }
  }, [])

  useEffect(() => {
    if (!configuredTheme) return
    void setNativeTheme(configuredTheme)
    setTheme(configuredTheme)
  }, [configuredTheme, setTheme])

  useEffect(() => {
    applyTheme(customTheme || 'default.css').catch(() => {
      /* noop */
    })
  }, [customTheme])

  useEffect(() => {
    const handleShowError = (_e: unknown, title: string, message: string): void => {
      toast.error(title, { description: message })
    }
    window.electron.ipcRenderer.on('showError', handleShowError)
    return () => {
      window.electron.ipcRenderer.removeAllListeners('showError')
    }
  }, [])

  // Fix the classic Electron "sticky hover/focus" bug.
  useEffect(() => {
    let resetTimer: ReturnType<typeof setTimeout> | null = null

    const clearStuckState = (): void => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur()
      }
      const body = document.body
      body.classList.add('hover-reset')
      if (resetTimer) clearTimeout(resetTimer)
      // 120 ms is empirically reliable across 60/120/144 Hz displays. The
      resetTimer = setTimeout(() => body.classList.remove('hover-reset'), 120)
    }

    window.addEventListener('blur', clearStuckState)
    window.addEventListener('focus', clearStuckState)
    const handleVisibilityIpc = (): void => clearStuckState()
    window.electron.ipcRenderer.on('window:visibility', handleVisibilityIpc)

    return () => {
      window.removeEventListener('blur', clearStuckState)
      window.removeEventListener('focus', clearStuckState)
      window.electron.ipcRenderer.removeAllListeners('window:visibility')
      if (resetTimer) clearTimeout(resetTimer)
    }
  }, [])

  const customThemeObj = appConfig?.customThemes?.find((t) => t.id === appTheme)

  const dynamicCustomCss = customThemeObj
    ? `
    .${customThemeObj.id} {
      --background: ${customThemeObj.bgColor};
      --card: ${customThemeObj.cardColor};
      --popover: ${customThemeObj.cardColor};
      --primary: ${customThemeObj.primaryColor};
      --primary-foreground: ${customThemeObj.bgColor};
      --foreground: ${customThemeObj.textColor};
      --card-foreground: ${customThemeObj.textColor};
      --popover-foreground: ${customThemeObj.textColor};
      --muted: color-mix(in srgb, ${customThemeObj.cardColor} 85%, ${customThemeObj.textColor});
      --muted-foreground: color-mix(in srgb, ${customThemeObj.textColor} 70%, transparent);
      --border: color-mix(in srgb, ${customThemeObj.cardColor} 80%, ${customThemeObj.textColor});
      --stroke: color-mix(in srgb, ${customThemeObj.cardColor} 80%, ${customThemeObj.textColor});
      --input: color-mix(in srgb, ${customThemeObj.cardColor} 80%, ${customThemeObj.textColor});
      --ring: ${customThemeObj.primaryColor};
      --stroke-power-on: ${customThemeObj.primaryColor};
      --gradient-start-power-on: ${customThemeObj.primaryColor};
      --gradient-end-power-on: color-mix(in srgb, ${customThemeObj.primaryColor} 70%, transparent);
      --profile-active: color-mix(in srgb, ${customThemeObj.primaryColor} 20%, transparent);
      --stroke-profile-active: ${customThemeObj.primaryColor};
      --sidebar: ${customThemeObj.bgColor};
      --sidebar-foreground: ${customThemeObj.textColor};
      --sidebar-border: color-mix(in srgb, ${customThemeObj.bgColor} 80%, ${customThemeObj.textColor});
    }
  `
    : ''

  return (
    <SidebarProvider
      defaultOpen
      style={{ '--sidebar-width': '12rem' } as CSSProperties}
      className={`nexus-shell relative h-screen w-full overflow-hidden bg-background ${
        enableVibrancy ? 'nexus-glass' : ''
      }`}
    >
      {appTheme === 'custom' && appConfig?.customThemeCss && (
        <style dangerouslySetInnerHTML={{ __html: appConfig.customThemeCss }} />
      )}
      {customThemeObj && <style dangerouslySetInnerHTML={{ __html: dynamicCustomCss }} />}
      <div
        aria-hidden="true"
        className="nexus-ambient"
        style={{
          opacity: ambientOpacity,
          filter: ambientBlur > 0 ? 'blur(' + ambientBlur + 'px)' : undefined
        }}
      />
      {platform === 'darwin' && (
        <div className="fixed top-0.5 -left-1 h-14.25 flex items-center pl-3 z-100 app-drag">
          <WindowControls />
        </div>
      )}
      <AppSidebar />
      <div className="main relative z-10 h-full min-w-0 grow overflow-y-auto">{page}</div>
      <AppUpdateOverlay />
    </SidebarProvider>
  )
}

export default App
