import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import NumberFlow from '@number-flow/react'
import BasePage from '@renderer/components/base/base-page'
import { Spinner } from '@renderer/components/ui/spinner'
import { useTgwsStore } from '@renderer/store/tgws-store'
import { useZapretStore } from '@renderer/store/zapret-store'
import { useZapretTestStore } from '@renderer/store/zapret-test-store'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import {
  tgwsStart,
  tgwsStop,
  tgwsRestart,
  zapretStart,
  zapretStop,
  zapretRestart,
  zapretCheckUpdate,
  tgwsCheckUpdate,
  getAppVersion,
  type ZapretUpdateInfo,
  type TgwsUpdateInfo
} from '@renderer/utils/ipc'
import { Button } from '@renderer/components/ui/button'
import {
  POWER_ON_BANNER_STYLE,
  BUNDLED_TGWS_VERSION,
  BUNDLED_ZAPRET_VERSION,
  cn
} from '@renderer/lib/utils'
import {
  ChevronDown,
  FileText,
  FlaskConical,
  LifeBuoy,
  Power,
  RotateCw,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  X
} from 'lucide-react'
import Pause from '@renderer/assets/pause_icon.svg'
import { StatusChecker } from '@renderer/components/status-checker'
import { TrafficChart } from '@renderer/components/traffic-chart'

interface PowerToggleProps {
  label: string
  status: CoreStatus
  onToggle: (next: boolean) => Promise<void> | void
  onOpen: () => void
  // Currently-installed upstream version of the underlying binary.
  version?: string
  disabled?: boolean
  disabledReason?: string
}

const PowerToggle: React.FC<PowerToggleProps> = ({
  label,
  status,
  onToggle,
  onOpen,
  version,
  disabled = false,
  disabledReason
}) => {
  const { t } = useTranslation()
  const [pending, setPending] = useState<null | boolean>(null)
  const isSelected = pending ?? status.state === 'running'
  const ipcLoading = status.state === 'starting' || status.state === 'stopping'
  const loading = ipcLoading || pending !== null
  const errored = status.state === 'error'
  const loadingDirection: 'connecting' | 'disconnecting' =
    status.state === 'stopping' || pending === false ? 'disconnecting' : 'connecting'

  const handleClick = async (): Promise<void> => {
    if (loading || disabled) return
    const next = !isSelected
    setPending(next)
    try {
      await onToggle(next)
    } finally {
      setPending(null)
    }
  }

  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (!isSelected || !status.startedAt) {
      setElapsed(0)
      return
    }
    const tick = (): void => setElapsed(Math.floor((Date.now() - status.startedAt!) / 1000))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [isSelected, status.startedAt])

  const statusText = loading
    ? loadingDirection === 'connecting'
      ? t('pages.home.connecting', { defaultValue: 'ПОДКЛЮЧЕНИЕ' })
      : t('pages.home.disconnecting', { defaultValue: 'ОТКЛЮЧЕНИЕ' })
    : isSelected
      ? t('pages.home.connected', { defaultValue: 'ПОДКЛЮЧЕНО' })
      : t('pages.home.disconnected', { defaultValue: 'ОТКЛЮЧЕНО' })

  const showTimer = !loading && isSelected
  const h = Math.floor(elapsed / 3600)
  const m = Math.floor((elapsed % 3600) / 60)
  const s = elapsed % 60

  return (
    <section className="flex min-w-0 flex-col items-center text-center">
      <button
        type="button"
        onClick={onOpen}
        title={t('pages.home.configure', { defaultValue: 'Настроить' })}
        className="rounded px-2 text-sm font-bold uppercase tracking-wider hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring"
      >
        {label}
      </button>
      <p role="status" className="mt-1 text-xs font-semibold tracking-wide text-foreground/85">
        {errored && !loading && <TriangleAlert className="mr-1 inline size-3.5 text-stroke-power-off" />}
        {statusText}
      </p>
      <button
        type="button"
        disabled={loading || disabled}
        onClick={handleClick}
        aria-label={label}
        aria-pressed={isSelected}
        title={disabled ? disabledReason : undefined}
        data-active={isSelected}
        className="home-power mt-5 grid shrink-0 cursor-pointer place-items-center rounded-full transition-transform hover:scale-105 active:scale-95 disabled:cursor-not-allowed disabled:transform-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
      >
        {loading ? (
          <Spinner className="size-10" />
        ) : isSelected ? (
          <img src={Pause} alt="" className="size-11" />
        ) : (
          <Power aria-hidden="true" className="size-11" />
        )}
      </button>
      <span className="mt-3 text-xs font-medium tabular-nums text-muted-foreground">
        {version ? 'v' + version : '—'}
      </span>
      <div className="flex w-full flex-col items-center">
        {/* Animated uptime timer */}
        <div className="flex h-6 items-center justify-center">
          <div
            aria-hidden={!showTimer}
            className={cn(
              'inline-flex items-center gap-0.5 text-xs font-medium tabular-nums text-foreground transition-all duration-300 ease-out',
              showTimer ? 'translate-y-0 opacity-100' : 'translate-y-1 opacity-0'
            )}
          >
            <NumberFlow value={h} format={{ minimumIntegerDigits: 2, useGrouping: false }} />
            <span>:</span>
            <NumberFlow value={m} format={{ minimumIntegerDigits: 2, useGrouping: false }} />
            <span>:</span>
            <NumberFlow value={s} format={{ minimumIntegerDigits: 2, useGrouping: false }} />
          </div>
        </div>

        {disabled && disabledReason && (
          <div className="mt-1 max-w-[220px] text-center text-[11px] leading-tight text-foreground/70">
            {disabledReason}
          </div>
        )}

        {status.lastError && (
          <div className="mt-2 flex max-w-full items-start gap-1.5 rounded-lg border border-stroke-power-off/40 bg-stroke-power-off/10 px-2.5 py-1.5 text-[11px] leading-snug text-stroke-power-off">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
            <span className="line-clamp-2 break-words">{status.lastError}</span>
          </div>
        )}
      </div>

    </section>
  )
}

interface UpdateNoticeProps {
  title: string
  subtitle: string
  onDetails: () => void
  onDismiss: () => void
}
const UpdateNotice: React.FC<UpdateNoticeProps> = ({
  title,
  subtitle,
  onDetails,
  onDismiss
}) => (
  <div className="relative flex items-center gap-3 rounded-xl border border-stroke bg-card/70 px-4 py-2.5 backdrop-blur-xl">
    <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
      <Sparkles className="size-4" />
    </div>
    <div className="min-w-0 flex-1">
      <div className="truncate text-sm font-medium text-foreground">{title}</div>
      <div className="truncate text-xs text-muted-foreground">{subtitle}</div>
    </div>
    <div className="flex shrink-0 items-center gap-1">
      <Button size="sm" onClick={onDetails}>
        Подробнее
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        onClick={onDismiss}
        title="Скрыть"
      >
        <X className="size-3.5" />
      </Button>
    </div>
  </div>
)

const HelpPanel: React.FC<{
  onOpenLogs: () => void
  onOpenStrategies: () => void
}> = ({ onOpenLogs, onOpenStrategies }) => {
  const { t } = useTranslation()
  const tips = [
    t('pages.home.helpAdmin', {
      defaultValue: 'Запустите Nexus от имени администратора — без этого Zapret не сможет перехватывать трафик.'
    }),
    t('pages.home.helpStrategy', {
      defaultValue: 'Проверьте выбранную стратегию Zapret: другая стратегия часто решает проблему.'
    }),
    t('pages.home.helpVpn', {
      defaultValue: 'Отключите сторонние VPN, прокси и другие программы обхода блокировок — они конфликтуют.'
    }),
    t('pages.home.helpLogs', {
      defaultValue: 'Загляните в логи: там видно, на каком шаге произошла ошибка.'
    })
  ]

  return (
    <div className="w-full max-w-3xl rounded-2xl border border-stroke/60 bg-card/55 p-4 backdrop-blur-xl">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <LifeBuoy className="size-4 text-primary" />
        {t('pages.home.helpTitle', { defaultValue: 'Если что-то не работает' })}
      </div>
      <ul className="mt-3 grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
        {tips.map((tip) => (
          <li key={tip} className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-primary/80" />
            <span className="leading-snug">{tip}</span>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={onOpenLogs}>
          <FileText className="mr-1.5 size-3.5" />
          {t('pages.home.openLogs', { defaultValue: 'Открыть логи' })}
        </Button>
        <Button size="sm" variant="outline" onClick={onOpenStrategies}>
          <FlaskConical className="mr-1.5 size-3.5" />
          {t('pages.home.checkStrategies', { defaultValue: 'Проверить стратегии' })}
        </Button>
      </div>
    </div>
  )
}

const Home: React.FC = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const tgws = useTgwsStore((s) => s.status)
  const zapret = useZapretStore((s) => s.status)
  // Block the Zapret toggle while the strategy tester is iterating —
  // a click here would race the lock held by zapret-tester.ts in main
  // and queue silently behind the test, which feels like a stuck button.
  const isZapretTesting = useZapretTestStore((s) => s.isRunning)
  const { appConfig } = useAppConfig()

  const zapretStrategy = appConfig?.zapret?.activeStrategy
  const [showHelp, setShowHelp] = useState(false)

  // ---- Update notices (Zapret + TgWsProxy)
  const [zapretUpdate, setZapretUpdate] = useState<ZapretUpdateInfo | null>(null)
  const [tgwsUpdate, setTgwsUpdate] = useState<TgwsUpdateInfo | null>(null)
  const [zapretSessionDismissed, setZapretSessionDismissed] = useState(false)
  const [tgwsSessionDismissed, setTgwsSessionDismissed] = useState(false)
  useEffect(() => {
    zapretCheckUpdate(false).then(setZapretUpdate).catch(() => setZapretUpdate(null))
    tgwsCheckUpdate(false).then(setTgwsUpdate).catch(() => setTgwsUpdate(null))
  }, [])
  const showZapretBanner =
    !!zapretUpdate &&
    zapretUpdate.hasUpdate &&
    !zapretUpdate.dismissed &&
    !!zapretUpdate.assetUrl &&
    !zapretSessionDismissed
  const showTgwsBanner =
    !!tgwsUpdate &&
    tgwsUpdate.hasUpdate &&
    !tgwsUpdate.dismissed &&
    !!tgwsUpdate.assetUrl &&
    !tgwsSessionDismissed

  const toggleTgws = async (next: boolean): Promise<void> => {
    try {
      if (next) await tgwsStart()
      else await tgwsStop()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      toast.error(
        next
          ? t('pages.home.telegramStartFailed', { defaultValue: 'Не удалось запустить Telegram' })
          : t('pages.home.telegramStopFailed', { defaultValue: 'Не удалось остановить Telegram' }),
        { description: msg }
      )
    }
  }
  const toggleZapret = async (next: boolean): Promise<void> => {
    if (next && !zapretStrategy) {
      navigate('/zapret', { state: { autoStart: true } })
      return
    }
    try {
      if (next) await zapretStart()
      else await zapretStop()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      toast.error(
        next
          ? t('pages.home.zapretStartFailed', { defaultValue: 'Не удалось запустить Zapret' })
          : t('pages.home.zapretStopFailed', { defaultValue: 'Не удалось остановить Zapret' }),
        { description: msg }
      )
    }
  }

  // App version pulled from main via IPC (electron's app.getVersion())
  const [appVersion, setAppVersion] = useState<string | null>(null)
  useEffect(() => {
    getAppVersion().then(setAppVersion).catch(() => setAppVersion(null))
  }, [])

  const [reloading, setReloading] = useState(false)
  const handleReloadAll = async (): Promise<void> => {
    if (reloading) return
    setReloading(true)
    try {
      const tasks: Promise<unknown>[] = []
      if (tgws.state === 'running' || tgws.state === 'error') tasks.push(tgwsRestart())
      if (zapret.state === 'running' || zapret.state === 'error') tasks.push(zapretRestart())
      if (tasks.length === 0) {
        // Style the toast with the same red radial gradient + power-off
        // border that the big disabled power buttons use, so the visual
        // language stays consistent: red = "nothing is running".
        toast.info(
          t('pages.home.noActiveProcesses', {
            defaultValue: 'Нет запущенных процессов для перезагрузки'
          }),
          {
            style: {
              background:
                'radial-gradient(at 30% 45%, color-mix(in oklab, var(--gradient-start-power-off) 60%, transparent), color-mix(in oklab, var(--gradient-end-power-off) 60%, transparent))',
              borderColor: 'var(--stroke-power-off)',
              color: 'var(--foreground)'
            }
          }
        )
        return
      }
      await Promise.allSettled(tasks)
      // Mirror the green radial-gradient look of the active power buttons so
      // the success toast reads as "everything is on" at a glance.
      toast.success(
        t('pages.home.processesRestarted', { defaultValue: 'Процессы перезагружены' }),
        { style: POWER_ON_BANNER_STYLE }
      )
    } catch (e) {
      toast.error(
        t('pages.home.restartFailed', { defaultValue: 'Не удалось перезагрузить процессы' }),
        { description: e instanceof Error ? e.message : String(e) }
      )
    } finally {
      setReloading(false)
    }
  }

  return (
    <BasePage>
      <div className="relative flex min-h-full flex-col gap-4 px-5 pb-5 pt-1">
        {(showZapretBanner || showTgwsBanner) && (
          <div className="space-y-2">
            {showZapretBanner && zapretUpdate && (
              <UpdateNotice
                title={`Доступно обновление Zapret — v${zapretUpdate.latest}`}
                subtitle={`Текущая версия: v${zapretUpdate.installed ?? '?'}`}
                onDetails={() => navigate('/zapret')}
                onDismiss={() => setZapretSessionDismissed(true)}
              />
            )}
            {showTgwsBanner && tgwsUpdate && (
              <UpdateNotice
                title={`Доступно обновление TgWsProxy — v${tgwsUpdate.latest}`}
                subtitle={`Текущая версия: v${tgwsUpdate.installed ?? '?'}`}
                onDetails={() => navigate('/telegram')}
                onDismiss={() => setTgwsSessionDismissed(true)}
              />
            )}
          </div>
        )}

        <div className="mx-auto grid min-h-64 w-full max-w-5xl flex-1 grid-cols-2 content-center gap-5 pt-4 pb-14">
          <PowerToggle
            label="Telegram"
            status={tgws}
            onToggle={toggleTgws}
            onOpen={() => navigate('/telegram')}
            version={
              appConfig?.tgws?.installedVersion ??
              tgwsUpdate?.installed ??
              BUNDLED_TGWS_VERSION
            }
          />
          <PowerToggle
            label="Zapret"
            status={zapret}
            onToggle={toggleZapret}
            onOpen={() => navigate('/zapret')}
            version={
              appConfig?.zapret?.installedVersion ??
              zapretUpdate?.installed ??
              BUNDLED_ZAPRET_VERSION
            }
            disabled={isZapretTesting}
            disabledReason={
              isZapretTesting
                ? t('pages.home.testingLocked', {
                    defaultValue: 'Идёт тестирование стратегий — переключатель заблокирован'
                  })
                : undefined
            }
          />
        </div>

        <div className="flex flex-col items-center gap-3">
          <div className="flex flex-col items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleReloadAll}
              disabled={reloading}
              className="home-action h-8 gap-1.5 rounded-lg px-3"
            >
              {reloading ? (
                <Spinner className="size-4" />
              ) : (
                <RotateCw className="size-4" />
              )}
              {t('pages.home.restartProcesses', { defaultValue: 'Перезапустить процессы' })}
            </Button>
            <Button
              variant="outline"
              size="sm"
              aria-expanded={showHelp}
              onClick={() => setShowHelp((value) => !value)}
              className="home-action h-8 gap-1.5 rounded-lg px-3"
            >
              <LifeBuoy className="size-4" />
              {t('pages.home.whyNotWorking', { defaultValue: 'Почему может не работать?' })}
              <ChevronDown
                className={cn('size-3.5 transition-transform', showHelp && 'rotate-180')}
              />
            </Button>
          </div>
          {showHelp && (
            <div className="flex w-full max-w-3xl flex-col gap-3">
              <HelpPanel
                onOpenLogs={() => navigate('/logs')}
                onOpenStrategies={() => navigate('/zapret')}
              />
              <div className="grid gap-3 lg:grid-cols-2">
                <StatusChecker />
                <TrafficChart />
              </div>
            </div>
          )}
        </div>

        {appVersion && (
          <span className="self-end font-mono text-[11px] text-muted-foreground">
            v{appVersion}
          </span>
        )}
      </div>
    </BasePage>
  )
}

export default Home
