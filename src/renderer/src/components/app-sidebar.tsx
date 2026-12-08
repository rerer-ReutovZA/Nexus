import React from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import { useTheme } from 'next-themes'
import { Collapsible } from 'radix-ui'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import {
  ChevronDown,
  Home,
  Info,
  Network,
  PanelLeft,
  PanelLeftClose,
  Puzzle,
  ScrollText,
  Settings,
  UserRound,
  Wrench,
  Zap
} from 'lucide-react'
import ZapretIcon from '@renderer/components/zapret-icon'
import TelegramIcon from '@renderer/components/telegram-icon'
import logoDark from '@renderer/assets/logo.png'
import logoLight from '@renderer/assets/logo_white.png'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar
} from '@renderer/components/ui/sidebar'

interface NavItem {
  path: string
  icon: React.ComponentType<{ className?: string }>
  label: string
}

interface NavGroup {
  label: string
  icon: NavItem['icon']
  items: NavItem[]
  defaultOpen?: boolean
}

function NavigationItem({ item, active }: { item: NavItem; active: boolean }): React.JSX.Element {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild tooltip={item.label} isActive={active} className="h-8">
        <Link to={item.path} aria-current={active ? 'page' : undefined}>
          <item.icon className="size-4" />
          <span>{item.label}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

function NavigationGroup({
  group,
  activePath
}: {
  group: NavGroup
  activePath: string
}): React.JSX.Element {
  const hasActiveItem = group.items.some((item) => item.path === activePath)
  const [open, setOpen] = React.useState(group.defaultOpen || hasActiveItem)

  React.useEffect(() => {
    if (hasActiveItem) setOpen(true)
  }, [hasActiveItem])

  return (
    <Collapsible.Root asChild open={open} onOpenChange={setOpen}>
      <SidebarMenuItem>
        <Collapsible.Trigger asChild>
          <SidebarMenuButton
            type="button"
            className="group/nav-trigger h-8"
            isActive={hasActiveItem}
          >
            <group.icon className="size-4" />
            <span>{group.label}</span>
            <ChevronDown className="ml-auto size-3.5 -rotate-90 opacity-75 transition-transform group-data-[state=open]/nav-trigger:rotate-0" />
          </SidebarMenuButton>
        </Collapsible.Trigger>
        <Collapsible.Content asChild>
          <SidebarMenuSub className="nexus-nav-children mx-4 gap-0 border-0 py-0 pr-0 pl-3">
            {group.items.map((item) => (
              <SidebarMenuSubItem key={item.path}>
                <SidebarMenuSubButton asChild isActive={activePath === item.path}>
                  <Link to={item.path} aria-current={activePath === item.path ? 'page' : undefined}>
                    <item.icon className="size-4" />
                    <span>{item.label}</span>
                  </Link>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
          </SidebarMenuSub>
        </Collapsible.Content>
      </SidebarMenuItem>
    </Collapsible.Root>
  )
}

const AppSidebar: React.FC = () => {
  const { t } = useTranslation()
  const { appConfig } = useAppConfig()
  const { pathname } = useLocation()
  const { toggleSidebar, setOpenMobile, isMobile, state } = useSidebar()
  const { resolvedTheme } = useTheme()
  const collapsed = state === 'collapsed' && !isMobile
  const path = pathname === '/' ? '/home' : pathname
  const logoSrc = resolvedTheme === 'light' ? logoLight : logoDark

  const home = { path: '/home', icon: Home, label: t('sider.home') }
  const connections: NavGroup = {
    label: t('sider.groups.connections', { defaultValue: 'Подключения' }),
    icon: Network,
    defaultOpen: true,
    items: [
      { path: '/telegram', icon: TelegramIcon, label: t('sider.telegram') },
      { path: '/zapret', icon: ZapretIcon, label: t('sider.zapret') }
    ]
  }
  const tools: NavGroup = {
    label: t('sider.groups.tools', { defaultValue: 'Инструменты' }),
    icon: Wrench,
    items: [
      ...(appConfig?.enabledPlugins?.includes('nexus-accelerator')
        ? [{ path: '/accelerator', icon: Zap, label: t('sider.accelerator', { defaultValue: 'Ускоритель' }) }]
        : []),
      { path: '/plugins', icon: Puzzle, label: t('sider.plugins', { defaultValue: 'Плагины' }) },
      { path: '/logs', icon: ScrollText, label: t('sider.logs') }
    ]
  }
  const links = [
    { path: '/settings', icon: Settings, label: t('sider.settings') },
    { path: '/about', icon: Info, label: t('sider.about') }
  ]
  const collapseLabel = collapsed
    ? t('sider.expand', { defaultValue: 'Развернуть' })
    : t('sider.collapse', { defaultValue: 'Свернуть' })

  React.useEffect(() => {
    if (isMobile) setOpenMobile(false)
  }, [path, isMobile, setOpenMobile])

  return (
    <Sidebar collapsible="icon" side="left" variant="floating">
      <SidebarHeader className="h-14.25 shrink-0 justify-center">
        <div className="flex items-center gap-2 px-1 group-data-[collapsible=icon]:justify-center">
          <img
            src={logoSrc}
            alt={collapsed ? 'Nexus' : ''}
            draggable={false}
            className="pointer-events-none size-7 shrink-0 select-none object-contain"
          />
          {!collapsed && <span className="text-sm font-bold tracking-wide">Nexus</span>}
        </div>
      </SidebarHeader>

      <SidebarContent className="px-1">
        <nav aria-label={t('sider.navigation', { defaultValue: 'Навигация' })}>
          <SidebarMenu className="gap-0.5">
            <NavigationItem item={home} active={home.path === path} />
            {[connections, tools].map((group) =>
              collapsed ? (
                group.items.map((item) => (
                  <NavigationItem key={item.path} item={item} active={item.path === path} />
                ))
              ) : (
                <NavigationGroup key={group.label} group={group} activePath={path} />
              )
            )}
            {links.map((item) => (
              <NavigationItem key={item.path} item={item} active={item.path === path} />
            ))}
          </SidebarMenu>
        </nav>
      </SidebarContent>

      <SidebarFooter className="gap-2">
        {!collapsed && (
          <div className="flex items-center gap-2.5 px-2 py-1.5">
            <UserRound className="size-4 shrink-0" />
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold">
                {t('sider.userName', { defaultValue: 'Nexus' })}
              </div>
              <div className="truncate text-[11px] text-muted-foreground">
                {t('sider.localProfile', { defaultValue: 'Локальный профиль' })}
              </div>
            </div>
          </div>
        )}
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton type="button" tooltip={collapseLabel} onClick={toggleSidebar}>
              {collapsed ? <PanelLeft className="size-4" /> : <PanelLeftClose className="size-4" />}
              <span>{collapseLabel}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  )
}

export default AppSidebar
