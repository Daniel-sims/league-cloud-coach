import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
  type FormEvent,
  type LazyExoticComponent,
} from 'react'
import type { Session } from '@supabase/supabase-js'
import {
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Cloud,
  Copy,
  ExternalLink,
  Film,
  Gamepad2,
  FileVideo,
  House,
  Link2,
  LoaderCircle,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Swords,
  Target,
  Unlink,
  UserPlus,
  X,
} from 'lucide-react'
import { Dialog } from './components/Dialog'
import { Player } from './components/Player'
import { RecordingThumbnail } from './components/RecordingThumbnail'
import { AccessDeniedError } from './lib/supabase'
import {
  clearLibraryCaches,
  selectLibraryCacheAccount,
  invalidateLibraryCache,
  libraryCacheEpoch,
  readLibraryCache,
  saveLibraryCache,
} from './lib/library-cache'
import { StreamPlayer } from './components/StreamPlayer'
import { VideoReview } from './components/VideoReview'
import { useReviewNotebook } from './components/ReviewNotebook'
import { LearningObjectives, ObjectivesBriefing } from './components/LearningObjectives'
import { ownerReview, sharedReview } from './lib/review'
import { leagueRepository } from './lib/league-repository'
import { useTheme } from './lib/theme'
import { appURL, cloudRepository, configured, resolveShare, rpc, supabase } from './lib/supabase'
import { localRepository } from './lib/local'
import { parseYouTubeId, youtubeURL } from './lib/youtube'
import type {
  Guest,
  LibraryRepository,
  Recording,
  RecordingGame,
  WatchVideo,
  UploadSync,
} from './lib/types'
import { championLabel } from './lib/champions'
import { championIcon, queues } from './lib/league'
// League styles are shared by eager screens too (Settings, the review's game picker,
// library rows), so they stay in the main stylesheet while the pages load lazily.
import './league.css'

// Owner pages load on demand, so a coach's watch link (and the review page)
// don't download Home, Summoners, Play or the markdown renderer. A tab opened
// before a deploy can't fetch the old chunk, so ask for a reload instead of crashing.
function lazyPage<P extends object>(
  load: () => Promise<ComponentType<P>>,
  what: string,
): LazyExoticComponent<ComponentType<P>> {
  return lazy(() =>
    load()
      .then((component) => ({ default: component }))
      .catch(() => ({
        default: (() => (
          <div className="notice error">
            The app was updated since this tab opened.{' '}
            <button className="text-link" onClick={() => window.location.reload()}>
              Reload to open {what}
            </button>
          </div>
        )) as ComponentType<P>,
      })),
  )
}
const Home = lazyPage(() => import('./components/Home').then((m) => m.Home), 'Home')
const SummonerProfile = lazyPage(
  () => import('./components/Summoners').then((m) => m.SummonerProfile),
  'this player',
)
const SummonerSearch = lazyPage(
  () => import('./components/Summoners').then((m) => m.SummonerSearch),
  'Summoners',
)
const PlaySessionView = lazyPage(
  () => import('./components/Play').then((m) => m.PlaySessionView),
  'this session',
)
const PlayHome = lazyPage(() => import('./components/Play').then((m) => m.PlayHome), 'Play')
const MatchupsHome = lazyPage(
  () => import('./components/Matchups').then((m) => m.MatchupsHome),
  'Matchups',
)
const MatchupView = lazyPage(
  () => import('./components/Matchups').then((m) => m.MatchupView),
  'this matchup',
)
const CompanionConnection = lazyPage(
  () => import('./components/CompanionConnection').then((m) => m.CompanionConnection),
  'Connected apps',
)
const Settings = lazyPage(() => import('./components/Settings').then((m) => m.Settings), 'Settings')
const UploadDialog = lazyPage(
  () => import('./components/UploadDialog').then((m) => m.UploadDialog),
  'Upload video',
)
const pageLoading = (
  <div className="loading-state" role="status">
    <LoaderCircle className="spin" />
    Loading…
  </div>
)

const isDev = import.meta.env.DEV
function useRoute() {
  const [route, setRoute] = useState(window.location.hash.slice(1) || '/home')
  useEffect(() => {
    const update = () => setRoute(window.location.hash.slice(1) || '/home')
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  return route
}
function Brand() {
  return (
    <a href="#/home" className="brand" aria-label="League Cloud Coach home">
      <span className="brand-symbol">
        <span>L</span>
        <i />
      </span>
      <span>
        League Cloud
        <span className="brand-second">
          Coach<span className="brand-dot">.</span>
        </span>
      </span>
    </a>
  )
}
function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M21.6 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.24c1.9-1.75 2.98-4.32 2.98-7.36Z"
      />
      <path
        fill="#34A853"
        d="M12 22c2.7 0 4.96-.9 6.62-2.41l-3.24-2.51c-.9.6-2.04.97-3.38.97-2.61 0-4.83-1.77-5.62-4.15H3.04v2.59A10 10 0 0 0 12 22Z"
      />
      <path
        fill="#FBBC05"
        d="M6.38 13.9A6 6 0 0 1 6.05 12c0-.66.12-1.3.33-1.9V7.51H3.04A10 10 0 0 0 2 12c0 1.61.39 3.14 1.04 4.49l3.34-2.59Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.95c1.47 0 2.79.51 3.83 1.51l2.87-2.87A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.96 5.51l3.34 2.59A5.93 5.93 0 0 1 12 5.95Z"
      />
    </svg>
  )
}
function ErrorNotice({ message }: { message: string }) {
  return (
    <div className="notice error" role="alert">
      {message}
    </div>
  )
}
function formatDate(value: string | null) {
  return value
    ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(
        new Date(`${value.slice(0, 10)}T12:00:00`),
      )
    : 'Date not added'
}

export function App({ authError = null }: { authError?: string | null }) {
  const [theme, setTheme] = useTheme()
  const route = useRoute()
  const [session, setSession] = useState<Session | null>(null)
  const [authLoading, setAuthLoading] = useState(Boolean(supabase))
  const [member, setMember] = useState(false)
  const [accessLoading, setAccessLoading] = useState(false)
  const [authMessage, setAuthMessage] = useState(authError || '')
  const [signingIn, setSigningIn] = useState(false)
  const [help, setHelp] = useState(false)
  // Reviews never show the sidebar (you go back to reach it) so the video gets
  // the width. Other pages remember their own choice.
  const [pageCollapsed, setPageCollapsed] = useState(() => {
    try {
      return localStorage.getItem('league-cloud-coach-sidebar') === 'collapsed'
    } catch {
      return false
    }
  })
  const videoRoute = /^\/(?:preview\/)?video\/[a-f0-9-]+$/.test(route)
  const collapsed = videoRoute || pageCollapsed
  function toggleSidebar() {
    if (videoRoute) return
    const next = !collapsed
    setPageCollapsed(next)
    try {
      localStorage.setItem('league-cloud-coach-sidebar', next ? 'collapsed' : 'open')
    } catch {
      // Layout preference only.
    }
  }

  const [setup, setSetup] = useState(false)
  const [settings, setSettings] = useState(false)
  const [settingsVersion, setSettingsVersion] = useState(0)
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  const local = isDev && route.startsWith('/preview')
  const home = route === '/home'
  const summoners = route === '/summoners' || route.startsWith('/summoners/')
  const play = route === '/play' || route.startsWith('/play/')
  const objectives = route === '/objectives'
  const matchups = route === '/matchups' || route.startsWith('/matchups/')
  const library = route === '/library' || (local && route === '/preview')
  const connect = route === '/connect' || route.startsWith('/connect/')
  // Anything else (an old bookmark, a typo, a bare `#/`) goes Home rather than
  // silently showing the library under the wrong address.
  const knownRoute =
    home ||
    summoners ||
    play ||
    objectives ||
    matchups ||
    library ||
    connect ||
    videoRoute ||
    route.startsWith('/watch/')
  useEffect(() => {
    // Play replaced Blocks: old bookmarks land on it.
    if (route === '/blocks' || route.startsWith('/blocks/')) window.location.replace('#/play')
    else if (!knownRoute) window.location.replace('#/home')
  }, [knownRoute, route])
  const playId = route.match(/^\/play\/([a-f0-9-]{36})$/)?.[1]
  const matchupRoute = route.match(/^\/matchups\/(\d{1,6})\/(\d{1,6})(\/stats)?$/)
  const summonerRoute = route.match(/^\/summoners\/([a-z0-9]+)\/([A-Za-z0-9_-]{20,100})$/)

  useEffect(() => {
    if (!supabase) return
    let active = true
    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active) return
        if (error) setAuthMessage('Could not restore your session. Please sign in again.')
        selectLibraryCacheAccount(data.session?.user.id ?? null)
        setSession(data.session)
        setAuthLoading(false)
      })
      .catch(() => {
        if (active) {
          setAuthMessage('Could not connect to sign-in. Please try again.')
          setAuthLoading(false)
        }
      })
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, next) => {
      selectLibraryCacheAccount(next?.user.id ?? null)
      setSession(next)
      setAuthLoading(false)
    })
    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])
  useEffect(() => {
    setMember(false)
    if (!session) {
      setAccessLoading(false)
      return
    }
    let active = true
    setAccessLoading(true)
    rpc<boolean>('is_library_owner')
      .then((enabled) => {
        if (active) setMember(enabled)
      })
      .catch((error: Error) => {
        if (active) setAuthMessage(error.message)
      })
      .finally(() => {
        if (active) setAccessLoading(false)
      })
    return () => {
      active = false
    }
  }, [session?.user.id])

  async function signIn() {
    if (!supabase) {
      setSetup(true)
      return
    }
    setSigningIn(true)
    setAuthMessage('')
    try {
      if (/^\/connect\/[a-f0-9]{64}$/.test(route))
        sessionStorage.setItem('league-cloud-coach-connect', route)
      const redirect = new URL(import.meta.env.BASE_URL, window.location.origin).href
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: redirect },
      })
      if (error) throw error
    } catch {
      setAuthMessage('Google sign-in could not start. Check your connection and try again.')
      setSigningIn(false)
    }
  }
  async function signOut() {
    setSigningOut(true)
    setSignOutError('')
    try {
      const { error } = await supabase!.auth.signOut()
      if (error) throw error
      setConfirmSignOut(false)
      setMember(false)
      window.location.hash = '/home'
    } catch {
      setSignOutError('Could not sign out. Please try again.')
    } finally {
      setSigningOut(false)
    }
  }
  if (route.startsWith('/watch/')) {
    // A moment link carries where to start: /watch/<token>?t=<seconds>.
    const [token, query] = route.slice('/watch/'.length).split('?')
    const t = new URLSearchParams(query).get('t') ?? ''
    return <Watch key={route} token={token} startAt={/^\d{1,6}$/.test(t) ? Number(t) : 0} />
  }

  const userName =
    session?.user.user_metadata?.full_name || session?.user.email?.split('@')[0] || 'Your account'
  const ownVideoId = route.match(/^\/(?:preview\/)?video\/([a-f0-9-]+)$/)?.[1]
  return (
    <div
      className={`app-shell ${collapsed ? 'sidebar-collapsed' : ''} ${ownVideoId ? 'video-workspace' : ''}`}
    >
      <aside className="sidebar" id="app-sidebar">
        <div className="sidebar-head">
          <Brand />
          {session && member && !local && (
            <button
              className="icon-button sidebar-hide"
              onClick={toggleSidebar}
              aria-controls="app-sidebar"
              aria-label="Hide sidebar"
              title="Hide sidebar"
            >
              <PanelLeftClose size={18} />
            </button>
          )}
        </div>
        <div className="workspace-label">YOUR WORKSPACE</div>
        <nav aria-label="Main navigation">
          <a className={`nav-item ${home ? 'active' : ''}`} href="#/home">
            <House size={18} />
            Home
            {home && <ChevronRight size={14} className="nav-chevron" />}
          </a>
          {!local && (
            <a className={`nav-item ${play ? 'active' : ''}`} href="#/play">
              <Gamepad2 size={18} />
              Play
              {play && <ChevronRight size={14} className="nav-chevron" />}
            </a>
          )}
          {!local && (
            <a className={`nav-item ${objectives ? 'active' : ''}`} href="#/objectives">
              <Target size={18} />
              Learning objectives
              {objectives && <ChevronRight size={14} className="nav-chevron" />}
            </a>
          )}
          {!local && (
            <a className={`nav-item ${matchups ? 'active' : ''}`} href="#/matchups">
              <Swords size={18} />
              Matchups
              {matchups && <ChevronRight size={14} className="nav-chevron" />}
            </a>
          )}
          {!local && (
            <a className={`nav-item ${summoners ? 'active' : ''}`} href="#/summoners">
              <Search size={18} />
              Summoners
              {summoners && <ChevronRight size={14} className="nav-chevron" />}
            </a>
          )}
          <a
            className={`nav-item ${library || videoRoute ? 'active' : ''}`}
            href={local ? '#/preview' : '#/library'}
          >
            <FileVideo size={18} />
            Video library
            {(library || videoRoute) && <ChevronRight size={14} className="nav-chevron" />}
          </a>
          <button className="nav-item" onClick={() => setHelp(true)}>
            <CircleHelp size={18} />
            How it works
          </button>
        </nav>
        {session && member && (
          <nav className="sidebar-settings" aria-label="Settings navigation">
            {member && (
              <a className={`nav-item ${connect ? 'active' : ''}`} href="#/connect">
                <Link2 size={18} />
                Connected apps
                {connect && <ChevronRight size={14} className="nav-chevron" />}
              </a>
            )}
            <button className="nav-item" onClick={() => setSettings(true)}>
              <Settings2 size={18} />
              Settings
            </button>
          </nav>
        )}
        <div className="sidebar-bottom">
          <span className="status-dot" />
          {local ? 'Local preview' : 'League Cloud Coach'}
          <span className="version">V.01</span>
        </div>
      </aside>
      <div className="main-shell">
        {session && member && !local && collapsed && !videoRoute && (
          <button
            className="icon-button sidebar-reveal"
            onClick={toggleSidebar}
            aria-controls="app-sidebar"
            aria-label="Show sidebar"
            title="Show sidebar"
          >
            <PanelLeftOpen size={18} />
          </button>
        )}
        {!(session && member && !local) && (
          <header className="topbar">
            {!videoRoute && (
              <button
                className="icon-button sidebar-toggle"
                onClick={toggleSidebar}
                aria-controls="app-sidebar"
                aria-expanded={!collapsed}
                aria-label={collapsed ? 'Show sidebar' : 'Hide sidebar'}
                title={collapsed ? 'Show sidebar' : 'Hide sidebar'}
              >
                {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
              </button>
            )}
            <div className="breadcrumb">
              <Cloud size={16} />
              <span>Workspace</span>
              <span className="crumb-slash">/</span>
              <strong>
                {home
                  ? 'Home'
                  : summoners
                    ? 'Summoners'
                    : play
                      ? 'Play'
                      : objectives
                        ? 'Learning objectives'
                        : matchups
                          ? 'Matchups'
                          : connect
                            ? 'Connected apps'
                            : 'Video library'}
              </strong>
            </div>
            <div className="topbar-actions">
              {local ? (
                <>
                  <span className="preview-label">LOCAL PREVIEW</span>
                  <a className="text-link" href="#/library">
                    Exit preview <X size={14} />
                  </a>
                </>
              ) : session ? (
                <>
                  <span className="account-avatar">
                    {String(userName).slice(0, 1).toUpperCase()}
                  </span>
                  <span className="account-name">{userName}</span>
                  <button
                    className="button button-small secondary"
                    onClick={() => {
                      setSignOutError('')
                      setConfirmSignOut(true)
                    }}
                  >
                    Sign out
                  </button>
                </>
              ) : (
                <button className="button button-small" onClick={signIn} disabled={signingIn}>
                  <GoogleIcon />
                  {signingIn ? 'Connecting…' : 'Sign in'}
                  <ArrowRight size={14} />
                </button>
              )}
            </div>
          </header>
        )}
        <main className={`main-content ${ownVideoId ? 'wide' : ''}`}>
          {authMessage && <ErrorNotice message={authMessage} />}
          {local && (
            <div className="notice preview-notice">
              <Settings2 size={16} />
              <span>
                <strong>Local preview.</strong> Videos stay in this browser. Google accounts and
                shared watch pages need the cloud connection.
              </span>
            </div>
          )}
          {authLoading || accessLoading ? (
            <div className="loading-state" role="status">
              <LoaderCircle className="spin" />
              Opening your workspace…
            </div>
          ) : local || (session && member) ? (
            <Suspense fallback={pageLoading}>
              {connect ? (
                <CompanionConnection
                  key={route}
                  hash={route.startsWith('/connect/') ? route.slice(9) : undefined}
                />
              ) : ownVideoId ? (
                <OwnVideo
                  key={ownVideoId}
                  id={ownVideoId}
                  ownerId={session?.user.id}
                  repository={local ? localRepository : cloudRepository}
                  local={local}
                />
              ) : home && session ? (
                <Home key={`${session.user.id}:${settingsVersion}`} ownerId={session.user.id} />
              ) : objectives && session ? (
                <LearningObjectives key={session.user.id} />
              ) : matchups && session && matchupRoute ? (
                <MatchupView
                  key={`${session.user.id}:${matchupRoute[1]}:${matchupRoute[2]}`}
                  championId={Number(matchupRoute[1])}
                  opponentId={Number(matchupRoute[2])}
                  tab={matchupRoute[3] ? 'stats' : 'notes'}
                />
              ) : matchups && session ? (
                <MatchupsHome key={session.user.id} />
              ) : play && session && playId ? (
                <PlaySessionView key={`${session.user.id}:${playId}`} id={playId} />
              ) : play && session ? (
                <PlayHome key={session.user.id} />
              ) : summoners && session && summonerRoute ? (
                <SummonerProfile
                  key={`${session.user.id}:${summonerRoute[1]}:${summonerRoute[2]}`}
                  ownerId={session.user.id}
                  platform={summonerRoute[1]}
                  puuid={summonerRoute[2]}
                />
              ) : summoners && session ? (
                <SummonerSearch key={session.user.id} ownerId={session.user.id} />
              ) : (
                <Library
                  key={local ? 'local' : session!.user.id}
                  ownerId={session?.user.id}
                  repository={local ? localRepository : cloudRepository}
                  local={local}
                />
              )}
            </Suspense>
          ) : session ? (
            <div className="access-state">
              <ShieldCheck size={34} />
              <span className="eyebrow">PERSONAL WORKSPACE</span>
              <h1>You’re signed in.</h1>
              <p>
                This library is currently open to its owner only. Your account hasn’t been given
                access yet.
              </p>
              <button
                className="button secondary"
                onClick={() => {
                  setSignOutError('')
                  setConfirmSignOut(true)
                }}
              >
                Use a different Google account
              </button>
            </div>
          ) : (
            <Welcome onSignIn={signIn} signingIn={signingIn} />
          )}
        </main>
        <footer className="main-footer">
          <span>LEAGUE CLOUD COACH</span>
          <span>A little reflection. A better next game.</span>
        </footer>
      </div>
      {settings && session && member && (
        <Suspense fallback={null}>
          <Settings
            key={session.user.id}
            theme={theme}
            onThemeChange={setTheme}
            onClose={() => setSettings(false)}
            userName={String(userName)}
            onSignOut={() => {
              setSignOutError('')
              setConfirmSignOut(true)
            }}
            onSaved={() => setSettingsVersion((old) => old + 1)}
          />
        </Suspense>
      )}
      {confirmSignOut && (
        <Dialog
          title="Sign out?"
          onClose={() => {
            if (!signingOut) setConfirmSignOut(false)
          }}
        >
          <p className="dialog-intro">You’ll need to sign in again to open your workspace.</p>
          {signOutError && <ErrorNotice message={signOutError} />}
          <div className="dialog-actions">
            <button
              className="button secondary"
              onClick={() => setConfirmSignOut(false)}
              disabled={signingOut}
            >
              Cancel
            </button>
            <button className="button" onClick={() => void signOut()} disabled={signingOut}>
              {signingOut ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        </Dialog>
      )}
      {help && (
        <Dialog title="From your game to your coach" onClose={() => setHelp(false)}>
          <p className="dialog-intro">Four steps. Your coach doesn’t need an account.</p>
          <ol className="steps">
            <li>
              <span>01</span>
              <div>
                <h3>Get your game in</h3>
                <p>
                  In League Helper, choose Push to web: it uploads the recording with its review
                  timeline already prepared. You can also choose Upload video for a file on your
                  computer, or Add existing video for Cloudflare Stream or a YouTube video that is
                  Unlisted with embedding allowed.
                </p>
                <a
                  className="text-link"
                  href="https://studio.youtube.com"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open YouTube Studio <ExternalLink size={13} />
                </a>
              </div>
            </li>
            <li>
              <span>02</span>
              <div>
                <h3>Line up the timeline</h3>
                <p>
                  Open the recording. If it didn’t come from League Helper, attach the game and sync
                  the game clock from the timeline’s settings, so kills, fights, recalls and the
                  board (B) match the video.
                </p>
              </div>
            </li>
            <li>
              <span>03</span>
              <div>
                <h3>Share it with your coach</h3>
                <p>
                  Choose Share video, type who it’s for and choose Create link. Each person gets
                  their own link, and everything they add carries their name.
                </p>
              </div>
            </li>
            <li>
              <span>04</span>
              <div>
                <h3>Review together</h3>
                <p>
                  Your coach opens the link without signing in; a guest link to a private recording
                  asks them to choose Start session first. They add comments and drawings at any
                  moment and keep running notes, which you can follow live; Complete review shares
                  their finished notes.
                </p>
              </div>
            </li>
          </ol>
          <div className="notice">
            Stream guest links allow one two-hour browser session; the link for anyone lets any
            number of people watch until you stop sharing it. YouTube links remain unlisted sharing:
            anyone with the YouTube link can watch. To stop YouTube access, make it Private or
            delete it in YouTube Studio.
          </div>
        </Dialog>
      )}
      {setup && (
        <Dialog title="Sign-in unavailable" onClose={() => setSetup(false)}>
          <p className="dialog-intro">
            Sign-in is temporarily unavailable. Please try again later.
          </p>
          {isDev && (
            <>
              <p className="muted">
                For local development, follow the cloud setup instructions in{' '}
                <code>web/README.md</code>.
              </p>
              <a className="button" href="#/preview" onClick={() => setSetup(false)}>
                Open local preview <ArrowRight size={16} />
              </a>
            </>
          )}
        </Dialog>
      )}
    </div>
  )
}

function Welcome({ onSignIn, signingIn }: { onSignIn(): void; signingIn: boolean }) {
  return (
    <>
      <section className="welcome-hero">
        <div className="eyebrow">
          <span className="tiny-rule" /> ROOM TO IMPROVE
        </div>
        <h1>
          Your games.
          <br />
          <span>A clearer perspective.</span>
        </h1>
        <p>
          Your recordings, ready for a second pair of eyes.
          <br className="desktop-break" /> Bring your coach into the game.
        </p>
        <div className="hero-actions">
          <button className="button" onClick={onSignIn} disabled={signingIn}>
            <GoogleIcon />
            {signingIn ? 'Connecting…' : 'Continue with Google'}
            <ArrowRight size={16} />
          </button>
        </div>
        <div className="hero-assurance">
          <ShieldCheck size={14} />
          Your library stays yours. You choose what to share.
        </div>
      </section>
      <section className="welcome-overview" aria-label="How sharing works">
        <div className="overview-heading">
          <span className="eyebrow">A SIMPLE WAY TO SHARE</span>
          <span>Less setup. More perspective.</span>
        </div>
        <div className="overview-grid">
          <Feature
            number="01"
            icon={<Film size={20} />}
            title="Keep your games together"
            text="Upload a recording directly to Cloudflare, or add an existing video link."
          />
          <Feature
            number="02"
            icon={<Link2 size={20} />}
            title="One link. Another perspective."
            text="Give your coach a watch page they can open without an account."
          />
          <Feature
            number="03"
            icon={<Play size={20} />}
            title="Review with your coach"
            text="Watch the recording together and discuss what to try next game."
          />
        </div>
      </section>
      {isDev && !configured && (
        <div className="local-preview-entry">
          <span>Building your workspace? Try the interface before connecting an account.</span>
          <a className="text-link" href="#/preview">
            Open local preview <ArrowRight size={14} />
          </a>
        </div>
      )}
    </>
  )
}
function Feature({
  number,
  icon,
  title,
  text,
}: {
  number: string
  icon: React.ReactNode
  title: string
  text: string
}) {
  return (
    <article className="feature">
      <div className="feature-top">
        <span className="feature-icon">{icon}</span>
        <span>{number}</span>
      </div>
      <h2>{title}</h2>
      <p>{text}</p>
    </article>
  )
}

function Library({
  repository,
  local,
  ownerId,
}: {
  repository: LibraryRepository
  local: boolean
  ownerId?: string
}) {
  const [cached] = useState(() => (local ? null : readLibraryCache(ownerId)))
  const [records, setRecords] = useState<Recording[]>(cached ?? [])
  const [loading, setLoading] = useState(cached === null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState<'all' | 'shared'>('all')
  const [oldest, setOldest] = useState(false)
  const [modal, setModal] = useState<'add' | 'upload' | null>(null)
  const [selected, setSelected] = useState<{
    record: Recording
    action: 'share' | 'rename' | 'remove'
  } | null>(null)
  const [notice, setNotice] = useState('')
  const [uploads, setUploads] = useState<UploadSync['pending']>([])
  const [uploadError, setUploadError] = useState('')
  function loadFailed(reason: unknown) {
    if (reason instanceof AccessDeniedError) {
      clearLibraryCaches()
      setRecords([])
    }
    setError(reason instanceof Error ? reason.message : 'Could not refresh the library.')
  }
  /** Asks Cloudflare about uploads; null when it couldn't be reached. */
  async function syncUploads(): Promise<UploadSync | null> {
    if (!repository.syncUploads) return null
    try {
      const result = await repository.syncUploads()
      setUploads(result?.pending || [])
      setUploadError('')
      if (result?.imported > 0) {
        setTab('all')
        setQuery('')
        setNotice('Your completed upload has been added to the library.')
      }
      return result
    } catch {
      setUploadError('Could not refresh uploads. Your saved library is still available.')
      return null
    }
  }
  async function refresh() {
    await syncUploads()
    await reloadList()
  }
  async function reloadList() {
    const epoch = libraryCacheEpoch()
    let next: Recording[]
    try {
      next = await repository.list()
    } catch (error) {
      loadFailed(error)
      throw error
    }
    if (epoch !== libraryCacheEpoch()) return
    setError('')
    setRecords(next)
    if (!local) saveLibraryCache(ownerId, next, epoch)
  }
  useEffect(() => {
    let active = true
    const epoch = libraryCacheEpoch()
    async function loadList() {
      const next = await repository.list()
      if (active && epoch === libraryCacheEpoch()) {
        setRecords(next)
        setError('')
        if (!local) saveLibraryCache(ownerId, next, epoch)
      }
    }
    async function open() {
      // List metadata is independent of Cloudflare reconciliation: show it first.
      try {
        await loadList()
      } catch (e) {
        if (active && epoch === libraryCacheEpoch()) loadFailed(e)
      } finally {
        if (active) setLoading(false)
      }
      if (!active || !repository.syncUploads) return
      try {
        const result = await repository.syncUploads()
        if (!active || epoch !== libraryCacheEpoch()) return
        setUploads(result?.pending || [])
        if (result?.imported > 0) {
          setTab('all')
          setQuery('')
          setNotice('Your completed upload has been added to the library.')
          await loadList()
        }
      } catch {
        if (active)
          setUploadError('Could not refresh uploads. Your saved library is still available.')
      }
    }
    void open()
    return () => {
      active = false
    }
  }, [repository])
  useEffect(() => {
    if (!uploads.some((upload) => upload.state !== 'error')) return
    const waiting = uploads.map((upload) => upload.videoId)
    const check = async () => {
      if (document.visibilityState !== 'visible') return
      // The library only changes when an upload finishes, here or in another tab
      // (then it has simply left the list).
      const result = await syncUploads()
      const left = new Set(result?.pending.map((upload) => upload.videoId))
      if (result && (result.imported > 0 || waiting.some((id) => !left.has(id)))) await reloadList()
    }
    const run = () => void check().catch((e: Error) => setError(e.message))
    const timer = window.setInterval(run, 15000)
    document.addEventListener('visibilitychange', run)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', run)
    }
  }, [repository, uploads.length, uploads.some((upload) => upload.state !== 'error')])
  async function changed(message: string) {
    if (!local) {
      invalidateLibraryCache(ownerId)
      if (selected?.action === 'remove') {
        const next = records.filter((r) => r.id !== selected.record.id)
        setRecords(next)
        saveLibraryCache(ownerId, next)
      }
    }
    setModal(null)
    setSelected(null)
    setNotice(message)
    try {
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const shared = records.filter((r) => r.has_share).length
  const filtered = records
    .filter((r) => (tab === 'all' || r.has_share) && searchText(r).includes(query.toLowerCase()))
    .sort((a, b) =>
      oldest ? a.created_at.localeCompare(b.created_at) : b.created_at.localeCompare(a.created_at),
    )
  return (
    <>
      <section className="library-heading">
        <div>
          <div className="eyebrow">YOUR PERSONAL WORKSPACE</div>
          <h1>
            Video library<span className="heading-dot">.</span>
          </h1>
          <p>Upload recordings and share them with your coach.</p>
        </div>
        <div className="library-heading-actions">
          <button className="button secondary" onClick={() => setModal('add')}>
            <Plus size={17} />
            Add existing video
          </button>
          {!local && (
            <button className="button" onClick={() => setModal('upload')}>
              <Plus size={17} />
              Upload video
            </button>
          )}
        </div>
      </section>
      {(uploadError || uploads.length > 0) && (
        <div className="notice" role="status">
          <div>
            {uploadError ||
              uploads.map((upload) => (
                <p key={upload.videoId}>
                  <strong>{upload.title}</strong>:{' '}
                  {upload.state === 'processing'
                    ? 'Processing your video. It will appear here automatically.'
                    : upload.state === 'uploading'
                      ? 'Upload awaiting completion. Open Upload video to resume.'
                      : upload.message || 'Upload needs attention.'}
                </p>
              ))}
          </div>
          <button
            className="text-link"
            onClick={() => {
              void refresh().catch((e: Error) => setError(e.message))
            }}
          >
            Refresh uploads
          </button>
        </div>
      )}
      {error && (
        <div className="notice error" role="alert">
          {error}
          <button
            className="text-link"
            onClick={async () => {
              setError('')
              setLoading(records.length === 0 && cached === null)
              try {
                await refresh()
              } catch (e) {
                setError((e as Error).message)
              } finally {
                setLoading(false)
              }
            }}
          >
            Try again
          </button>
        </div>
      )}
      {notice && (
        <div className="notice success" role="status">
          <CheckCircle2 size={16} />
          {notice}
          <button
            className="icon-button"
            aria-label="Dismiss notification"
            onClick={() => setNotice('')}
          >
            <X size={15} />
          </button>
        </div>
      )}
      <div className="library-controls">
        <div className="tabs" role="tablist" aria-label="Filter recordings">
          <button
            role="tab"
            aria-selected={tab === 'all'}
            className={tab === 'all' ? 'selected' : ''}
            onClick={() => setTab('all')}
          >
            All recordings <span>{records.length}</span>
          </button>
          <button
            role="tab"
            aria-selected={tab === 'shared'}
            className={tab === 'shared' ? 'selected' : ''}
            onClick={() => setTab('shared')}
          >
            Shared <span>{shared}</span>
          </button>
        </div>
        <div className="filter-actions">
          <label className="search-field">
            <Search size={15} />
            <input
              type="search"
              aria-label="Search videos"
              placeholder="Search your games…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <button className="sort-button" onClick={() => setOldest(!oldest)}>
            <ArrowDownUp size={14} />
            {oldest ? 'Oldest first' : 'Newest first'}
            <ChevronDown size={12} />
          </button>
        </div>
      </div>
      {loading ? (
        <div className="loading-state" role="status">
          <LoaderCircle className="spin" size={20} />
          Loading your games…
        </div>
      ) : filtered.length ? (
        <div className="recording-list">
          {filtered.map((record) => (
            <RecordingRow
              key={record.id}
              record={record}
              ownerId={local ? undefined : ownerId}
              local={local}
              onAction={(action) => setSelected({ record, action })}
            />
          ))}
        </div>
      ) : (
        <section className="empty-state">
          <div className="empty-art">
            <div className="empty-art-back" />
            <div className="empty-art-front">
              <Film size={31} strokeWidth={1.3} />
              <span className="empty-play">
                <Play size={12} fill="currentColor" />
              </span>
            </div>
            <span className="empty-spark">+</span>
          </div>
          <span className="eyebrow">
            {query
              ? 'NO MATCHES'
              : tab === 'shared'
                ? 'READY WHEN YOU ARE'
                : 'EVERY GAME IS A CHANCE TO LEARN'}
          </span>
          <h2>
            {query
              ? 'No games found'
              : tab === 'shared'
                ? 'A perspective worth sharing'
                : 'Your next review starts here'}
          </h2>
          <p>
            {query
              ? 'Try another title, or clear your search to see all your games.'
              : tab === 'shared'
                ? 'Create a share link for a recording and it will appear here.'
                : 'Add your first recording. Keep it here for yourself, or share a link with your coach.'}
          </p>
          {query || tab === 'shared' ? (
            <button
              className="button secondary"
              onClick={() => {
                setQuery('')
                setTab('all')
              }}
            >
              Show all recordings
            </button>
          ) : (
            <button className="button" onClick={() => setModal(local ? 'add' : 'upload')}>
              <Plus size={16} />
              {local ? 'Add your first video' : 'Upload your first video'}
            </button>
          )}
          <span className="empty-footnote">
            <ShieldCheck size={13} />
            {local ? 'Stored in this browser only' : 'Only you can manage your library'}
          </span>
        </section>
      )}
      <div className="library-bottom">
        <span>
          {records.length} {records.length === 1 ? 'recording' : 'recordings'} in your library
        </span>
        <span>
          <span className="status-dot" />
          Cloudflare Stream and YouTube
        </span>
      </div>
      {modal === 'upload' && ownerId && (
        <Suspense fallback={null}>
          <UploadDialog
            ownerId={ownerId}
            onClose={() => {
              setModal(null)
              void refresh().catch((e: Error) => setError(e.message))
            }}
            onSaved={async () => {
              setTab('all')
              setQuery('')
              setNotice('Video uploaded and added to your library.')
              try {
                await refresh()
              } catch (e) {
                setError((e as Error).message)
              }
            }}
          />
        </Suspense>
      )}
      {modal === 'add' && (
        <AddDialog
          local={local}
          repository={repository}
          onClose={() => setModal(null)}
          onSaved={() => changed('Video added to your library.')}
        />
      )}
      {selected?.action === 'share' && (
        <ShareDialog
          record={selected.record}
          repository={repository}
          local={local}
          onClose={() => {
            setSelected(null)
            refresh().catch((e: Error) => setError(e.message))
          }}
        />
      )}
      {selected?.action === 'rename' && (
        <RenameDialog
          record={selected.record}
          repository={repository}
          onClose={() => setSelected(null)}
          onSaved={() => changed('Title updated.')}
        />
      )}
      {selected?.action === 'remove' && (
        <RemoveDialog
          record={selected.record}
          repository={repository}
          onClose={() => setSelected(null)}
          onRemoved={(message) => changed(message)}
        />
      )}
    </>
  )
}

function RecordingRow({
  record,
  ownerId,
  local,
  onAction,
}: {
  record: Recording
  ownerId?: string
  local: boolean
  onAction(action: 'share' | 'rename' | 'remove'): void
}) {
  return (
    <article className="recording-row">
      <a
        className="recording-thumbnail"
        href={`#/${local ? 'preview/' : ''}video/${record.id}`}
        aria-label={`Watch ${record.title}`}
      >
        <RecordingThumbnail record={record} ownerId={ownerId} />
        <span className="thumbnail-play">
          <Play size={17} fill="currentColor" />
        </span>
      </a>
      <div className="recording-details">
        <a className="recording-title" href={`#/${local ? 'preview/' : ''}video/${record.id}`}>
          {record.title}
        </a>
        {record.game?.championId ? <RecordingGameLine game={record.game} /> : null}
        <div className="recording-meta">
          <span>{formatDate(record.recorded_on)}</span>
          <span className="meta-dot">·</span>
          <span>{record.provider === 'stream' ? 'Cloudflare Stream' : 'YouTube'}</span>
        </div>
      </div>
      {record.has_share && (
        <span className="share-status is-shared">
          <Link2 size={12} />
          Shared
        </span>
      )}
      <button
        className="button secondary button-small share-row-button"
        onClick={() => onAction('share')}
      >
        <Link2 size={14} />
        Share
      </button>
      <details className="row-menu">
        <summary className="icon-button" aria-label={`More actions for ${record.title}`}>
          <MoreHorizontal size={19} />
        </summary>
        <div className="row-menu-content">
          <button
            onClick={(e) => {
              e.currentTarget.closest('details')?.removeAttribute('open')
              onAction('rename')
            }}
          >
            Rename
          </button>
          {record.provider !== 'stream' && (
            <a
              href={youtubeURL(record.youtube_video_id ?? '')}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open on YouTube <ExternalLink size={12} />
            </a>
          )}
          <button
            className="danger-text"
            onClick={(e) => {
              e.currentTarget.closest('details')?.removeAttribute('open')
              onAction('remove')
            }}
          >
            {record.provider === 'stream' ? 'Delete video' : 'Remove from library'}
          </button>
        </div>
      </details>
    </article>
  )
}

function AddDialog({
  local,
  repository,
  onClose,
  onSaved,
}: {
  repository: LibraryRepository
  onClose(): void
  onSaved(): void
  local: boolean
}) {
  const [provider, setProvider] = useState<'youtube' | 'stream'>('youtube')
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [date, setDate] = useState('')
  const [preview, setPreview] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const id =
    provider === 'stream'
      ? /^[a-f0-9]{32}$/.test(url.trim())
        ? url.trim()
        : null
      : parseYouTubeId(url)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (!id) {
      setError(
        provider === 'stream'
          ? 'Enter the 32-character Stream video ID from Cloudflare.'
          : 'Paste a valid YouTube video link, such as youtube.com/watch?v=… or youtu.be/…',
      )
      return
    }
    if (!title.trim()) {
      setError('Give your game a title.')
      return
    }
    setSaving(true)
    try {
      await repository.add({
        title: title.trim(),
        youtube_video_id: provider === 'youtube' ? id : null,
        ...(provider === 'stream' ? { provider, stream_video_id: id } : {}),
        recorded_on: date || null,
      })
      onSaved()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog
      title="Add a game to your library"
      onClose={() => {
        if (!saving) onClose()
      }}
      wide
    >
      <p className="dialog-intro">
        Add an existing video from Cloudflare Stream or YouTube. To choose a file from your
        computer, use Upload video in your library.
      </p>
      {!local && (
        <label className="form-label">
          Video hosting
          <select
            aria-label="Video hosting"
            value={provider}
            onChange={(e) => {
              setProvider(e.target.value as 'youtube' | 'stream')
              setUrl('')
              setPreview(false)
              setError('')
            }}
          >
            <option value="youtube">YouTube</option>
            <option value="stream">Cloudflare Stream</option>
          </select>
        </label>
      )}
      {provider === 'stream' ? (
        <div className="notice">
          Upload in Cloudflare Stream, wait for processing, and enable Require signed URLs. Paste
          its video ID below.
        </div>
      ) : (
        <div className="add-instructions">
          <span className="feature-icon">
            <Film size={19} />
          </span>
          <p>
            Upload your recording as <strong>Unlisted</strong> and allow embedding.
            <a href="https://studio.youtube.com" target="_blank" rel="noopener noreferrer">
              Open YouTube Studio <ExternalLink size={12} />
            </a>
          </p>
        </div>
      )}
      <form onSubmit={submit}>
        <label className="form-label" htmlFor="video-url">
          {provider === 'stream' ? 'Stream video ID' : 'YouTube link'}
        </label>
        <div className="url-input">
          <Link2 size={17} />
          <input
            id="video-url"
            required
            value={url}
            onChange={(e) => {
              setUrl(e.target.value)
              setPreview(false)
            }}
            placeholder={
              provider === 'stream' ? '32-character video ID' : 'https://www.youtube.com/watch?v=…'
            }
            autoComplete="off"
          />
        </div>
        {url && !id && (
          <p className="field-hint danger-text">
            {provider === 'stream'
              ? 'Enter the 32-character video ID.'
              : 'Enter a YouTube video link, rather than a channel or playlist.'}
          </p>
        )}
        {id && (
          <div className="validated-link">
            <CheckCircle2 size={13} />
            {provider === 'stream' ? 'Stream video ID recognised' : 'YouTube link recognised'}
            {provider === 'youtube' && (
              <button className="text-link" type="button" onClick={() => setPreview(!preview)}>
                {preview ? 'Hide preview' : 'Preview video'}
              </button>
            )}
          </div>
        )}
        {preview && id && (
          <div className="add-preview">
            <Player videoId={id} title={title || 'Video preview'} />
            <p className="field-hint">
              Check the video plays before sharing. This preview cannot verify its Unlisted setting
              or channel ownership.
            </p>
          </div>
        )}
        <label className="form-label" htmlFor="video-title">
          Title
        </label>
        <input
          id="video-title"
          required
          maxLength={160}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Twisted Fate vs Ahri · Mid lane review"
        />
        <div className="date-field">
          <label className="form-label" htmlFor="recorded-on">
            Game date <span>Optional</span>
          </label>
          <input
            id="recorded-on"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        {error && <ErrorNotice message={error} />}
        <div className="form-footer">
          <span>
            <ShieldCheck size={13} />
            Sharing is your next choice.
          </span>
          <button type="button" className="button secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button className="button" disabled={saving}>
            {saving ? <LoaderCircle size={16} className="spin" /> : <Plus size={16} />}
            {saving ? 'Adding…' : 'Add video'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function ShareDialog({
  record,
  repository,
  local,
  onClose,
}: {
  record: Recording
  repository: LibraryRepository
  local: boolean
  onClose(): void
}) {
  const [link, setLink] = useState('')
  const [active, setActive] = useState(record.has_share)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  // Cloud recordings can only be shared once the game clock is synced.
  const [synced, setSynced] = useState<boolean | null>(local ? true : null)
  useEffect(() => {
    if (local) return
    let alive = true
    ownerReview(record.id)
      .load()
      .then((data) => alive && setSynced(Boolean(data?.anchor)))
      .catch(() => alive && setSynced(false))
    return () => {
      alive = false
    }
  }, [local, record.id])
  async function create() {
    setBusy(true)
    setError('')
    try {
      const token = await repository.share(record.id)
      setCopied(false)
      setLink(appURL(`/watch/${token}`))
      setActive(true)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function revoke() {
    setBusy(true)
    setError('')
    try {
      await repository.revoke(record.id)
      setLink('')
      setActive(false)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(local ? youtubeURL(record.youtube_video_id ?? '') : link)
      setCopied(true)
    } catch {
      setError('Clipboard access was blocked. Select the link and copy it manually.')
    }
  }
  return (
    <Dialog
      title="Share recording"
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <p className="dialog-intro">
        Share “{record.title}”. Give each person their own link and their comments and notes arrive
        under their name.
      </p>
      {synced !== true ? (
        synced === null ? (
          <div className="loading-state" role="status">
            <LoaderCircle className="spin" size={18} />
            Checking the game clock…
          </div>
        ) : (
          <div className="notice" role="alert">
            Sync the game clock before sharing this video, so your coach’s events jump to the right
            moment.{' '}
            <a className="text-link" href={`#/video/${record.id}`} onClick={onClose}>
              Open the recording to sync
            </a>
          </div>
        )
      ) : (
        <>
          <div className="share-illustration">
            <span>
              <Film size={23} />
            </span>
            <i />
            <Link2 size={20} />
            <i />
            <span>
              <Play size={23} />
            </span>
          </div>
          {local ? (
            <>
              <div className="notice">
                This is a local preview. Cloud watch pages need Supabase. You can share the original
                YouTube video now.
              </div>
              <label className="form-label" htmlFor="share-link">
                YouTube link
              </label>
              <input
                id="share-link"
                readOnly
                value={youtubeURL(record.youtube_video_id ?? '')}
                onFocus={(e) => e.target.select()}
              />
              <button className="button share-primary" onClick={copy}>
                {copied ? <Check size={16} /> : <Copy size={16} />}
                {copied ? 'Copied YouTube link' : 'Copy YouTube link'}
              </button>
            </>
          ) : (
            <>
              {repository.guests && <GuestLinks record={record} repository={repository} />}
              <details className="anyone-link" open={!repository.guests}>
                <summary>Link for anyone</summary>
                {link ? (
                  <>
                    <label className="form-label" htmlFor="share-link">
                      Your watch link
                    </label>
                    <div className="copy-field">
                      <input
                        id="share-link"
                        readOnly
                        value={link}
                        onFocus={(e) => e.target.select()}
                      />
                      <button className="button" onClick={copy}>
                        {copied ? <Check size={16} /> : <Copy size={16} />}
                        {copied ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <p className="field-hint">
                      Save this link now. For privacy, it’s shown only when created.
                    </p>
                    <a className="text-link" href={link} target="_blank" rel="noopener noreferrer">
                      Open watch page <ExternalLink size={13} />
                    </a>
                  </>
                ) : (
                  <>
                    <p>
                      {record.provider === 'stream'
                        ? 'Anyone with this link can watch: as many people as you like, with no time limit, until you stop sharing it.'
                        : 'Create a watch page that anyone with the link can open.'}
                      {active &&
                        ' This video is already shared. Creating a new link turns off the old one, and any links to a moment, for everyone.'}
                    </p>
                    <button className="button share-primary" onClick={create} disabled={busy}>
                      {busy ? <LoaderCircle className="spin" size={16} /> : <Link2 size={16} />}
                      {active ? 'Replace existing share link' : 'Create share link'}
                    </button>
                  </>
                )}
              </details>
            </>
          )}
        </>
      )}
      {error && <ErrorNotice message={error} />}
      {!local && active && (
        <button className="text-link danger-text revoke-button" disabled={busy} onClick={revoke}>
          <Unlink size={14} />
          Stop sharing this app link
        </button>
      )}
      <p className="share-fineprint">
        {record.provider === 'stream'
          ? 'A guest link works in one browser for two hours, and must be started within seven days. The link for anyone has no limits. Stopping or replacing a link can take up to five minutes to stop access; buffered video may continue playing.'
          : 'Anyone with the underlying YouTube link can still watch. To stop access to the video itself, make it Private or delete it in YouTube Studio.'}
      </p>
    </Dialog>
  )
}

/// One link per person. The link, not the browser, says who is writing, so a
/// coach's comments carry their name from any device.
function GuestLinks({ record, repository }: { record: Recording; repository: LibraryRepository }) {
  const guests = repository.guests!
  const [list, setList] = useState<Guest[] | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('')
  const refresh = () =>
    guests
      .list(record.id)
      .then(setList)
      .catch((e: Error) => setError(e.message))
  useEffect(() => {
    void refresh()
  }, [record.id])
  async function run(work: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await work()
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const create = (guestName: string) =>
    run(async () => {
      await guests.link(record.id, guestName)
      setCopied('')
      setName('')
    })
  async function copy(guest: Guest) {
    setError('')
    try {
      await navigator.clipboard.writeText(appURL(`/watch/${guest.token}`))
      setCopied(guest.id)
    } catch {
      setError('Clipboard access was blocked. Select the link and copy it manually.')
    }
  }
  return (
    <section className="guest-links" aria-label="Guest links">
      <form
        className="guest-add"
        onSubmit={(event) => {
          event.preventDefault()
          if (name.trim() && !busy) void create(name)
        }}
      >
        <label className="form-label" htmlFor="guest-name">
          Who is this link for?
        </label>
        <div className="copy-field">
          <input
            id="guest-name"
            value={name}
            maxLength={40}
            placeholder="Coach, Sam, …"
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
          <button className="button" disabled={busy || !name.trim()}>
            <UserPlus size={15} />
            Create link
          </button>
        </div>
      </form>
      {list && list.length > 0 && (
        <ul className="guest-list">
          {list.map((guest) => (
            <li key={guest.id}>
              <div>
                <strong>{guest.name}</strong>
                <small>
                  {!guest.active
                    ? 'Link stopped'
                    : guest.expired
                      ? 'Link expired'
                      : guest.started_at
                        ? `Watching since ${new Date(guest.started_at).toLocaleString()}`
                        : 'Link active'}
                </small>
              </div>
              <button
                className="button secondary button-small"
                disabled={busy}
                onClick={() => void create(guest.name)}
                title="Make a new link for this person. The old link stops working."
              >
                New link
              </button>
              {guest.active && (
                <button
                  className="button secondary button-small"
                  disabled={busy}
                  onClick={() => void run(() => guests.revoke(record.id, guest.id))}
                >
                  Stop
                </button>
              )}
              <button
                className="icon-button"
                disabled={busy}
                aria-label={`Remove ${guest.name}`}
                title="Remove this guest. Their comments stay."
                onClick={() => void run(() => guests.remove(record.id, guest.id))}
              >
                <X size={14} />
              </button>
              {guest.token ? (
                <div className="copy-field">
                  <input
                    aria-label={`Watch link for ${guest.name}`}
                    readOnly
                    value={appURL(`/watch/${guest.token}`)}
                    onFocus={(event) => event.target.select()}
                  />
                  <button
                    className="button"
                    aria-label={`Copy link for ${guest.name}`}
                    onClick={() => void copy(guest)}
                  >
                    {copied === guest.id ? <Check size={16} /> : <Copy size={16} />}
                    {copied === guest.id ? 'Copied' : 'Copy'}
                  </button>
                </div>
              ) : (
                guest.active &&
                !guest.expired && (
                  <small className="guest-older-link">
                    This link still works, but was made before links could be copied again. New link
                    replaces it with one you can copy.
                  </small>
                )
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <ErrorNotice message={error} />}
    </section>
  )
}

function RenameDialog({
  record,
  repository,
  onClose,
  onSaved,
}: {
  record: Recording
  repository: LibraryRepository
  onClose(): void
  onSaved(): void
}) {
  const [title, setTitle] = useState(record.title)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!title.trim()) return
    setBusy(true)
    try {
      await repository.rename(record.id, title.trim())
      onSaved()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      title="Rename recording"
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <form onSubmit={submit}>
        <p className="dialog-intro">
          This updates the title in your library and shared watch page.
        </p>
        <label className="form-label" htmlFor="rename-title">
          Title
        </label>
        <input
          required
          maxLength={160}
          id="rename-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        {error && <ErrorNotice message={error} />}
        <div className="form-footer">
          <button type="button" className="button secondary" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="button" disabled={busy}>
            {busy ? 'Saving…' : 'Save title'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
function RemoveDialog({
  record,
  repository,
  onClose,
  onRemoved,
}: {
  record: Recording
  repository: LibraryRepository
  onClose(): void
  onRemoved(message: string): void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const stream = record.provider === 'stream'
  async function remove() {
    setBusy(true)
    try {
      const { kept } = await repository.remove(record)
      onRemoved(
        !stream
          ? 'Video removed from your library. The YouTube original has been kept.'
          : kept
            ? 'Video removed from your library. Cloudflare kept it because it wasn’t uploaded from this account or another library still uses it.'
            : 'Video deleted from your library and Cloudflare.',
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      title={stream ? 'Delete this video?' : 'Remove from your library?'}
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <p className="dialog-intro">
        {stream
          ? `“${record.title}” will be deleted from Cloudflare Stream along with its review, and its share links will stop working. This can’t be undone.`
          : `“${record.title}” will be removed and its app share links will stop working. The original video stays on YouTube.`}
      </p>
      {error && <ErrorNotice message={error} />}
      <div className="form-footer">
        <button className="button secondary" disabled={busy} onClick={onClose}>
          Keep video
        </button>
        <button className="button danger" disabled={busy} onClick={remove}>
          {stream
            ? busy
              ? 'Deleting…'
              : 'Delete video'
            : busy
              ? 'Removing…'
              : 'Remove from library'}
        </button>
      </div>
    </Dialog>
  )
}

function OwnVideo({
  id,
  ownerId,
  repository,
  local,
}: {
  id: string
  ownerId?: string
  repository: LibraryRepository
  local: boolean
}) {
  // Open straight away from the library this browser already holds; the fresh
  // list below then corrects it.
  const [record, setRecord] = useState<Recording | null>(() =>
    local ? null : (readLibraryCache(ownerId)?.find((r) => r.id === id) ?? null),
  )
  const [loading, setLoading] = useState(!record)
  const [error, setError] = useState('')
  const [share, setShare] = useState(false)
  // Sharing needs the game clock synced so the coach's events jump to the right frame.
  const [synced, setSynced] = useState<boolean | null>(null)
  const [syncRequest, setSyncRequest] = useState(0)
  const [wantsShare, setWantsShare] = useState(false)
  useEffect(() => {
    if (wantsShare && synced) {
      setWantsShare(false)
      setShare(true)
    }
  }, [wantsShare, synced])
  const review = useMemo(() => (local ? null : ownerReview(id)), [id, local])
  const notebook = useReviewNotebook(review)
  useEffect(() => {
    let active = true
    repository
      .list()
      .then((rows) => {
        if (active) setRecord(rows.find((r) => r.id === id) ?? null)
      })
      .catch((e: Error) => {
        if (active) setError(e.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [id, repository])
  const back = (
    <a
      className="icon-button video-back"
      href={local ? '#/preview' : '#/library'}
      aria-label="Back to library"
      title="Back to library"
    >
      <ArrowLeft size={17} />
    </a>
  )
  return (
    <>
      {!record && <div className="video-bar">{back}</div>}
      {loading ? (
        <div className="loading-state" role="status">
          <LoaderCircle className="spin" />
          Opening recording…
        </div>
      ) : error && !record ? (
        <ErrorNotice message={error} />
      ) : record ? (
        <>
          <div className="video-bar">
            {back}
            <h1 className="sr-only">{record.title}</h1>
            <div className="video-actions">
              <button
                className="button button-small"
                onClick={() => {
                  if (local || synced) setShare(true)
                  else {
                    setWantsShare(true)
                    setSyncRequest((n) => n + 1)
                  }
                }}
              >
                <Link2 size={15} />
                Share video
              </button>
            </div>
          </div>
          {wantsShare && !synced && (
            <div className="notice" role="status">
              Sync the game clock before sharing, so your coach’s events jump to the right moment.
              Pause on a frame where the in-game timer is readable, type it, then save. Sharing
              opens right after.
              <button className="text-link" onClick={() => setWantsShare(false)}>
                Cancel
              </button>
            </div>
          )}
          {local ? (
            <Player videoId={record.youtube_video_id!} title={record.title} />
          ) : (
            <VideoReview
              repository={review!}
              notebook={notebook}
              league={leagueRepository}
              recordedOn={record.recorded_on}
              syncRequest={syncRequest}
              onSyncState={setSynced}
              onShare={() => {
                if (synced) setShare(true)
                else {
                  setWantsShare(true)
                  setSyncRequest((n) => n + 1)
                }
              }}
              onShareMoment={
                repository.shareMoment &&
                (async (seconds) => {
                  const token = await repository.shareMoment!(record.id)
                  setRecord((r) => r && { ...r, has_share: true })
                  return appURL(`/watch/${token}?t=${seconds}`)
                })
              }
              renderPlayer={(onController) =>
                record.provider === 'stream' ? (
                  <StreamPlayer
                    key={record.id}
                    recordingId={record.id}
                    title={record.title}
                    onController={onController}
                    showSeekControls={false}
                    nativeControls={false}
                  />
                ) : (
                  <Player
                    videoId={record.youtube_video_id!}
                    title={record.title}
                    onController={onController}
                    showSeekControls={false}
                    nativeControls={false}
                  />
                )
              }
            />
          )}
          {share && (
            <ShareDialog
              record={record}
              repository={repository}
              local={local}
              onClose={() => setShare(false)}
            />
          )}
        </>
      ) : (
        <Unavailable />
      )}
    </>
  )
}
function Unavailable() {
  return (
    <div className="unavailable">
      <span className="empty-icon">
        <Unlink size={27} />
      </span>
      <span className="eyebrow">WATCH LINK UNAVAILABLE</span>
      <h1>This game isn’t shared here.</h1>
      <p>The link may have been removed or replaced. Ask the owner for a new watch link.</p>
      <a className="button secondary" href="#/library">
        Go to League Cloud Coach <ArrowRight size={15} />
      </a>
    </div>
  )
}
function Watch({ token, startAt }: { token: string; startAt: number }) {
  const [video, setVideo] = useState<WatchVideo | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  // The link may belong to a named guest, so the repository waits for resolution.
  const review = useMemo(
    () =>
      video
        ? sharedReview(
            token,
            video.guest_name && video.guest_key
              ? { name: video.guest_name, key: video.guest_key }
              : null,
          )
        : null,
    [token, video],
  )
  const notebook = useReviewNotebook(review)
  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    resolveShare(token)
      .then((result) => {
        if (active) setVideo(result)
      })
      .catch(() => {
        if (active)
          setError(
            configured
              ? 'We couldn’t open this watch page. Check your connection and try again.'
              : 'This site’s cloud connection has not been configured yet.',
          )
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [token, attempt])
  useEffect(() => {
    document.title = video ? `${video.title} · League Cloud Coach` : 'Watch · League Cloud Coach'
    return () => {
      document.title = 'League Cloud Coach'
    }
  }, [video])
  return (
    <div className="watch-shell">
      <main className="watch-main">
        {loading ? (
          <div className="loading-state" role="status">
            <LoaderCircle className="spin" size={22} />
            Opening shared recording…
          </div>
        ) : error ? (
          <div className="unavailable">
            <Cloud size={30} />
            <h1>Couldn’t open this recording.</h1>
            <ErrorNotice message={error} />
            {configured && (
              <button className="button secondary" onClick={() => setAttempt(attempt + 1)}>
                Try again
              </button>
            )}
          </div>
        ) : video && review ? (
          <>
            <h1 className="sr-only">{video.title}</h1>
            {review.objectives && <ObjectivesBriefing repository={review.objectives} />}
            <VideoReview
              repository={review}
              notebook={notebook}
              renderPlayer={(onController) =>
                video.provider === 'stream' ? (
                  <StreamPlayer
                    key={token}
                    shareToken={token}
                    unlimited={Boolean(video.unlimited)}
                    startAt={startAt}
                    title={video.title}
                    onController={onController}
                    showSeekControls={false}
                    nativeControls={false}
                  />
                ) : (
                  <Player
                    videoId={video.youtube_video_id!}
                    startAt={startAt}
                    title={video.title}
                    onController={onController}
                    showSeekControls={false}
                    nativeControls={false}
                  />
                )
              }
            />
          </>
        ) : (
          <Unavailable />
        )}
      </main>
      <footer className="watch-footer">
        <span>LEAGUE CLOUD COACH</span>
        <span>A little reflection. A better next game.</span>
      </footer>
    </div>
  )
}

// Title plus the game's champions, so "TF vs Syndra" finds an untitled upload.
function searchText(record: Recording) {
  const g = record.game
  return [record.title, championLabel(g?.championName), championLabel(g?.opponentChampionName)]
    .join(' ')
    .toLowerCase()
}

/** Champion, lane opponent and, when the match is synced, result and score. */
function RecordingGameLine({ game }: { game: RecordingGame }) {
  const champion = championLabel(game.championName)
  const opponent = championLabel(game.opponentChampionName)
  const outcome =
    game.remake === true
      ? 'Remake'
      : game.win === true
        ? 'Victory'
        : game.win === false
          ? 'Defeat'
          : ''
  const score =
    game.kills !== undefined && game.deaths !== undefined && game.assists !== undefined
      ? `${game.kills}/${game.deaths}/${game.assists}`
      : ''
  const queue = game.queueId !== undefined ? queues[game.queueId] : undefined
  return (
    <div className="recording-game">
      <img
        className="champion-icon"
        src={championIcon(game.championId!)}
        alt=""
        width={18}
        height={18}
        loading="lazy"
      />
      <span className="recording-game-names">
        {champion}
        {opponent && ` vs ${opponent}`}
      </span>
      {outcome && (
        <span className={`recording-game-outcome ${outcome.toLowerCase()}`}>{outcome}</span>
      )}
      {score && <span>{score}</span>}
      {queue && <span className="recording-game-queue">{queue}</span>}
    </div>
  )
}
