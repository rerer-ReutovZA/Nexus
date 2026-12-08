import { Button } from '@renderer/components/ui/button'
import { platform } from '@renderer/utils/init'
import WindowControls from '@renderer/components/window-controls'
import QuickSettings from '@renderer/components/quick-settings'
import React, { forwardRef, useImperativeHandle, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { cn } from '@renderer/lib/utils'
import { ChevronLeft } from 'lucide-react'

const sidebarPaths = new Set([
  '/home',
  '/telegram',
  '/zapret',
  '/accelerator',
  '/plugins',
  '/profiles',
  '/proxies',
  '/connections',
  '/rules',
  '/logs',
  '/settings',
  '/about'
])
const isMac = platform === 'darwin'

interface Props {
  title?: React.ReactNode
  header?: React.ReactNode
  headerExtra?: React.ReactNode
  children?: React.ReactNode
  contentClassName?: string
  showBackButton?: boolean
}

const BasePage = forwardRef<HTMLDivElement, Props>((props, ref) => {
  const location = useLocation()
  const navigate = useNavigate()
  const isSubPage = !sidebarPaths.has(location.pathname)

  const contentRef = useRef<HTMLDivElement>(null)
  useImperativeHandle(ref, () => {
    return contentRef.current as HTMLDivElement
  })

  return (
    <div ref={contentRef} className="flex h-full w-full flex-col">
      <div className="z-40 h-14.25 w-full shrink-0">
        <div className="app-drag flex h-full items-center justify-between gap-3 px-4">
          <div className="title flex min-w-0 items-center gap-1 text-base font-semibold leading-8">
            {(isSubPage || props.showBackButton) && (
              <Button
                size="icon-sm"
                variant="ghost"
                className="app-nodrag"
                onClick={() => navigate(-1)}
              >
                <ChevronLeft className="size-5" />
              </Button>
            )}
            {props.title}
          </div>
          <div className="header flex gap-2 h-full items-center app-nodrag">
            {props.headerExtra}
            {props.header}
            <QuickSettings />
            {!isMac && <WindowControls />}
          </div>
        </div>
      </div>
      <div className={cn("content min-h-0 flex-1 overflow-y-auto custom-scrollbar", props.contentClassName)}>
        {props.children}
      </div>
    </div>
  )
})

BasePage.displayName = 'BasePage'
export default BasePage
