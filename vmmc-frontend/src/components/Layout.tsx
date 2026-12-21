'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, usePathname } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import VmmcSeal from './VmmcSeal'
import NotificationBell from './NotificationBell'
import ProfileMenu from './ProfileMenu'
import { Home, ClipboardList, UserCircle, Menu, X, Folder, Bell, Users, FileText, TrendingUp, CheckSquare, Briefcase, CircleUserRound } from 'lucide-react'
import { getRole, getPreciseRole, getUser, getInitials, logout, USER_UPDATED_EVENT, type PreciseRole } from '@/lib/auth'
import { useNotifications } from '@/lib/useNotifications'
import { useDismiss } from '@/lib/useDismiss'
import { isActivePath } from '@/lib/navigation'

const navItems = [
  { label: 'My Health Profile', shortLabel: 'Health', path: '/dashboard', icon: TrendingUp, mobileIcon: Home, accent: '#4ade80' },
  { label: 'Submit Health Documents', shortLabel: 'Submit', path: '/upload', icon: CheckSquare, mobileIcon: Folder, accent: '#e1a13c' },
  { label: 'My Clearance & Logs', shortLabel: 'Clearance', path: '/compliance', icon: Briefcase, mobileIcon: ClipboardList, accent: '#80d4aa' },
  { label: 'Profile', shortLabel: 'Profile', path: '/profile', icon: CircleUserRound, mobileIcon: UserCircle, accent: '#85bcff' },
]

/** All five admin nav items now have real destinations, each reusing the
 * matching staff route with content branched by role (see Dashboard.tsx /
 * Compliance.tsx / Upload.tsx / Profile.tsx) — except notifications, which
 * is its own page (everyone can open it; only the admin nav links to it). */
const adminMobileNavItems = [
  { shortLabel: 'Home', path: '/dashboard', icon: Home },
  { shortLabel: 'Staff', path: '/compliance', icon: Users },
  { shortLabel: 'Queue', path: '/upload', icon: FileText },
  { shortLabel: 'Alerts', path: '/notifications', icon: Bell },
  { shortLabel: 'Admin', path: '/profile', icon: UserCircle },
]

/** Desktop sidebar equivalent of adminMobileNavItems — same 5 destinations,
 * full labels matching each screen's actual admin heading (Compliance.tsx's
 * admin heading is "Staff Directory", Upload.tsx's is "Review Queue", etc.)
 * rather than reusing staff's `navItems` labels, which describe different
 * content at the same routes. */
const adminNavItems = [
  { label: 'Health Overview', path: '/dashboard', icon: TrendingUp, accent: '#4ade80' },
  { label: 'Document Verification', path: '/upload', icon: CheckSquare, accent: '#e1a13c' },
  { label: 'Modules Registry', path: '/compliance', icon: Briefcase, accent: '#80d4aa' },
  { label: 'Notifications', path: '/notifications', icon: Bell, accent: '#7cc4ff' },
  { label: 'Profile', path: '/profile', icon: CircleUserRound, accent: '#85bcff' },
]

/**
 * Where the links sit in the header and where the hamburger takes over. Staff have four links, so they get the inline links
 * earlier than admin (five links, from 1280px). Measured on 7 December 2026 with the real fonts loaded: at 1024px the four
 * staff links do not fit beside the brand and the full-name pill without cutting the name (even "Pio Ramirez" got an
 * ellipsis up to about 1080px), so 1024 was not possible. From 1152px they fit with gaps of 28px, but only because the
 * brand's third line (the hospital name) is hidden for staff below 1280px (see the brand block). Admin is unchanged.
 * (Whole class names, so Tailwind can see them.)
 */
const NAV_CLASSES = {
  staff: { links: 'hidden min-[1152px]:flex', burger: 'flex min-[1152px]:hidden', drop: 'min-[1152px]:hidden' },
  admin: { links: 'hidden xl:flex', burger: 'flex xl:hidden', drop: 'xl:hidden' },
} as const

// The phone header and the desktop header each hold a bell (CSS shows one of them), so each gets its own entry: a single
// 'bell' would open both at once.
type OpenMenu = 'bell-phone' | 'bell-desktop' | 'profile' | 'nav' | null

export default function Layout({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  // One menu open at a time: the bell, the account menu and the tablet nav replace each other.
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null)
  const [role, setRole] = useState<'staff' | 'admin'>('staff')
  // The exact role (staff, unit head, administrator): the bell's Escalation Alert leads each of them to a different page.
  const [preciseRole, setPreciseRole] = useState<PreciseRole | null>(null)
  const [fullName, setFullName] = useState('')
  const [jobTitle, setJobTitle] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const headerRef = useRef<HTMLElement>(null)
  const burgerRef = useRef<HTMLButtonElement>(null)
  const notifications = useNotifications(pathname, openMenu === 'bell-phone' || openMenu === 'bell-desktop')

  useEffect(() => {
    const readUser = () => {
      setRole(getRole())
      setPreciseRole(getPreciseRole())
      const user = getUser()
      setFullName(user?.fullName ?? '')
      setJobTitle(user?.jobTitle ?? '')
      setEmployeeId(user?.employeeId ?? '')
    }
    readUser()
    // Re-read when the profile is saved, so the navbar name changes without a navigation or a re-login.
    window.addEventListener(USER_UPDATED_EVENT, readUser)
    return () => window.removeEventListener(USER_UPDATED_EVENT, readUser)
  }, [pathname])

  // A new page closes whatever menu was open.
  useEffect(() => {
    setOpenMenu(null)
  }, [pathname])

  const toggleMenu = (menu: Exclude<OpenMenu, null>) => setOpenMenu((current) => (current === menu ? null : menu))
  const closePhoneBell = useCallback(() => setOpenMenu((current) => (current === 'bell-phone' ? null : current)), [])
  const closeDesktopBell = useCallback(() => setOpenMenu((current) => (current === 'bell-desktop' ? null : current)), [])
  const closeProfile = useCallback(() => setOpenMenu((current) => (current === 'profile' ? null : current)), [])
  const closeNav = useCallback(() => setOpenMenu((current) => (current === 'nav' ? null : current)), [])
  useDismiss(openMenu === 'nav', closeNav, headerRef, burgerRef)

  const viewAllNotifications = () => goFromBell('/notifications')
  const goFromBell = (href: string) => {
    setOpenMenu(null)
    router.push(href)
  }

  const handleLogout = () => {
    setOpenMenu(null)
    logout()
    router.push('/login')
  }

  /** The "Skip to main content" link: moves focus to the page body without putting #main-content in the address. */
  const skipToMain = (event: React.MouseEvent) => {
    event.preventDefault()
    document.getElementById('main-content')?.focus()
  }

  const nav = NAV_CLASSES[role]
  const phoneTabs =
    role === 'admin'
      ? adminMobileNavItems
      : navItems.map(({ shortLabel, path, mobileIcon }) => ({ shortLabel, path, icon: mobileIcon }))
  const avatarBackground =
    role === 'admin' ? 'linear-gradient(135deg, #2b6cb0 0%, #1b2a47 100%)' : 'linear-gradient(135deg, #1b2a47 0%, #29623a 100%)'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', overflow: 'hidden' }}>
      <a href="#main-content" className="skip-link" onClick={skipToMain}>
        Skip to main content
      </a>

      {/* Phone-only mini header (< sm) */}
      <header className="flex sm:hidden" style={{ background: '#fff', height: 64, alignItems: 'center', padding: '0 20px', flexShrink: 0, borderBottom: '1px solid #e2e8f0' }}>
        <div aria-hidden="true" style={{ width: 38, height: 38, borderRadius: '50%', background: avatarBackground, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontFamily: 'Poppins,sans-serif', fontWeight: 700, fontSize: 14, color: '#fff' }}>
          {getInitials(fullName)}
        </div>
        <div style={{ marginLeft: 12, flex: 1, minWidth: 0 }}>
          {role === 'admin' ? (
            <>
              <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 800, color: '#1f3151', letterSpacing: '0.01em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>ADMIN PANEL</div>
              <div style={{ fontSize: 12, color: '#5f6b7d', marginTop: 2 }}>Management Portal</div>
            </>
          ) : (
            <>
              <div style={{ fontFamily: 'Poppins,sans-serif', fontSize: 13, fontWeight: 800, color: '#1f3151', letterSpacing: '0.01em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fullName}</div>
              <div style={{ fontSize: 12, color: '#5f6b7d', marginTop: 2 }}>VMMC Staff ID: {employeeId}</div>
            </>
          )}
        </div>
        <NotificationBell
          variant="phone"
          state={notifications}
          role={preciseRole}
          open={openMenu === 'bell-phone'}
          onToggle={() => toggleMenu('bell-phone')}
          onClose={closePhoneBell}
          onViewAll={viewAllNotifications} onNavigate={goFromBell}
        />
      </header>

      {/* Tablet / desktop top bar — no sidebar: logo+brand, nav links inline, bell, profile pill, all in one row,
          matching the redesigned mockup's single-top-bar chrome. Below the inline-nav breakpoint (NAV_CLASSES) the
          links collapse behind a hamburger that opens a dropdown panel (not a side drawer — there's no sidebar left
          to drawer out from). */}
      <header ref={headerRef} className="hidden sm:block" style={{ background: 'linear-gradient(90deg, #1b2a47 0%, #265d4c 100%)', flexShrink: 0, position: 'relative' }}>
        {/* Three columns from xl: equal 1fr sides keep the nav at the true center regardless of logo/profile widths.
            Below xl it is a flex row with space-between, which centers the links between the brand and the right side. */}
        <div className="flex justify-between xl:grid xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-4 min-[1440px]:gap-6 h-[72px] xl:h-[80px] px-4 sm:px-6 lg:px-[2.7vw]" style={{ alignItems: 'center' }}>
          {/* The logo and the name lead home (the dashboard, for both roles), as on most sites. The phone header has no logo:
              phones have the Health / Home tab in the bottom bar instead. The label starts with the visible words, so a
              voice-control user who says "VMMC Surveillance" reaches it. */}
          <Link
            href="/dashboard"
            aria-label="VMMC Surveillance, go to the dashboard"
            aria-current={isActivePath(pathname, '/dashboard') ? 'page' : undefined}
            style={{ display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0, minHeight: 44, textDecoration: 'none' }}
          >
            <VmmcSeal size={40} />
            <div style={{ fontFamily: 'Poppins,sans-serif' }}>
              <div style={{ fontSize: 14, fontWeight: 800, lineHeight: '16px', color: '#55c93f' }}>VMMC</div>
              <div style={{ fontSize: 14, fontWeight: 800, lineHeight: '16px', color: '#fff' }}>SURVEILLANCE</div>
              <div className={role === 'admin' ? 'hidden lg:block' : 'hidden xl:block'} style={{ fontSize: 11, fontWeight: 600, lineHeight: '14px', color: '#e7edf5', marginTop: 2 }}>Veterans Memorial Medical Center</div>
            </div>
          </Link>

          {/* Centering makes both side columns equal, so the right side (bell + full-name pill, ~280px) sets the
              budget. At 1280–1439 the nav drops to 13px with tighter gaps so that budget fits; see PROGRESS_REPORT_3. */}
          <nav aria-label="Main" className={`${nav.links} ${role === 'admin' ? 'gap-2 min-[1440px]:gap-4' : 'gap-3 min-[1440px]:gap-6'}`} style={{ alignItems: 'center' }}>
            {(role === 'admin' ? adminNavItems : navItems).map(({ label, path, icon: Icon, accent }) => {
              const isActive = isActivePath(pathname, path)
              return (
                <Link
                  key={path}
                  href={path}
                  aria-current={isActive ? 'page' : undefined}
                  className="gap-2 text-[13px] min-[1440px]:gap-[10px] min-[1440px]:text-[14px]"
                  style={{ display: 'flex', alignItems: 'center', padding: 0, minHeight: 44, textDecoration: 'none', color: isActive ? '#fff' : '#d7dce7', fontWeight: isActive ? 600 : 400, fontFamily: 'Poppins,sans-serif', whiteSpace: 'nowrap', transition: 'color 0.15s' }}
                  onMouseEnter={e => { if (!isActive) e.currentTarget.style.color = '#fff' }}
                  onMouseLeave={e => { if (!isActive) e.currentTarget.style.color = '#d7dce7' }}
                >
                  {isActive ? (
                    <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 18, height: 20, borderRadius: 4, background: accent, color: '#1b2a47', flexShrink: 0 }}>
                      <Icon size={13} strokeWidth={3} />
                    </span>
                  ) : (
                    <Icon size={18} color={accent} style={{ flexShrink: 0 }} />
                  )}
                  {label}
                </Link>
              )
            })}
          </nav>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, maxWidth: '100%', justifySelf: 'end' }}>
            <button
              ref={burgerRef}
              type="button"
              onClick={() => toggleMenu('nav')}
              className={nav.burger}
              aria-label="Toggle navigation menu"
              aria-expanded={openMenu === 'nav'}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#fff', width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
            >
              {openMenu === 'nav' ? <X size={22} /> : <Menu size={22} />}
            </button>

            <NotificationBell
              variant="desktop"
              state={notifications}
              role={preciseRole}
              open={openMenu === 'bell-desktop'}
              onToggle={() => toggleMenu('bell-desktop')}
              onClose={closeDesktopBell}
              onViewAll={viewAllNotifications} onNavigate={goFromBell}
            />

            <ProfileMenu
              role={role}
              fullName={fullName}
              jobTitle={jobTitle}
              employeeId={employeeId}
              open={openMenu === 'profile'}
              onToggle={() => toggleMenu('profile')}
              onClose={closeProfile}
              onLogout={handleLogout}
            />
          </div>
        </div>

        {/* Narrow-width nav dropdown — the inline links above only show from the breakpoint in NAV_CLASSES, so the
            widths in between need some way to navigate; a dropdown panel under the header rather than a side
            drawer, since there's no sidebar left to drawer out from. */}
        <AnimatePresence>
          {openMenu === 'nav' && (
            <motion.div
              className={nav.drop}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              style={{ background: '#1b2a47', overflow: 'hidden' }}
            >
              <nav aria-label="Main" style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                {(role === 'admin' ? adminNavItems : navItems).map(({ label, path, icon: Icon, accent }) => {
                  const isActive = isActivePath(pathname, path)
                  return (
                    <Link
                      key={path}
                      href={path}
                      onClick={closeNav}
                      aria-current={isActive ? 'page' : undefined}
                      style={{ display: 'flex', alignItems: 'center', gap: 14, width: '100%', padding: '10px 14px', minHeight: 48, borderRadius: 12, textDecoration: 'none', background: isActive ? 'rgba(255,255,255,0.06)' : 'transparent', color: isActive ? '#fff' : '#d7dce7', fontSize: 14, fontWeight: isActive ? 700 : 500, fontFamily: 'Poppins, sans-serif', textAlign: 'left' }}
                    >
                      {isActive ? (
                        <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, borderRadius: 8, background: accent, color: '#1c2538', flexShrink: 0 }}>
                          <Icon size={16} strokeWidth={2.5} />
                        </span>
                      ) : (
                        <Icon size={20} color={accent} style={{ flexShrink: 0 }} />
                      )}
                      {label}
                    </Link>
                  )
                })}
              </nav>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {/* Content canvas — full width now that there's no sidebar to share it with */}
      {/* position: relative makes <main> the containing block for absolutely positioned descendants (e.g. Tailwind's
          .sr-only data tables). Without it they escape main's overflow clipping and stretch the document itself,
          which shows up as a second scrollbar next to main's own. */}
      {/* id + tabIndex=-1: the target of the skip link. It is only ever focused by that link, so no focus ring is drawn
          around the whole page. */}
      <main id="main-content" tabIndex={-1} className="p-4 pb-28 sm:p-6 lg:p-12 focus:outline-none" style={{ position: 'relative', flex: 1, background: '#f4f7f6', overflowY: 'auto' }}>
        {children}
      </main>

      {/* Phone-only bottom tab bar (< sm): every tab shows its name, so nobody has to guess what an icon means. */}
      <nav aria-label="Main" className="flex sm:hidden" style={{ position: 'fixed', bottom: 16, left: 16, right: 16, background: '#1f3151', borderRadius: 20, padding: 8, alignItems: 'stretch', justifyContent: 'space-around', gap: 4, boxShadow: '0 12px 28px rgba(0,0,0,0.2)', zIndex: 30 }}>
        {phoneTabs.map(({ shortLabel, path, icon: Icon }) => {
          const isActive = isActivePath(pathname, path)
          return (
            <Link
              key={path}
              href={path}
              aria-current={isActive ? 'page' : undefined}
              style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2, minHeight: 52, padding: '6px 4px', borderRadius: 16, textDecoration: 'none', background: isActive ? '#008541' : 'transparent', color: isActive ? '#fff' : '#d7dce7', transition: 'background 0.2s' }}
            >
              <Icon size={20} />
              <span style={{ fontSize: 12, fontWeight: isActive ? 700 : 500, fontFamily: 'Poppins,sans-serif', lineHeight: '16px', whiteSpace: 'nowrap' }}>{shortLabel}</span>
            </Link>
          )
        })}
      </nav>
    </div>
  )
}
