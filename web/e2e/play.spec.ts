import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { changes, match } from '../src/test/league-fixture'
import type { LeagueMatch, LeagueProfile } from '../src/lib/league'

const ownerId = '11111111-1111-4111-8111-111111111111'
const sessionId = '22222222-2222-4222-8222-222222222222'
const at = '2026-12-13T10:00:00Z'
const profile: LeagueProfile = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  platform: 'euw1',
  puuid: 'me',
  gameName: 'Test Player',
  tagLine: 'EUW',
  profileIconId: 1,
  summonerLevel: 120,
  ranks: [],
  syncedAt: '2026-11-10T00:00:00Z',
}
const objective = (id: string, phase: string, title: string, details = '') => ({
  id,
  phase,
  title,
  details,
  revision: 1,
  archivedAt: null,
  editedRole: 'owner',
  editedBy: null,
  createdAt: at,
  updatedAt: at,
})
const objectives = {
  playerName: null,
  objectives: [
    objective(
      'o1',
      'in_game',
      'Track the enemy jungler',
      'Glance at the map after every wave and ping when they show.',
    ),
    objective('o2', 'in_game', 'Back on cooldowns, not on HP'),
    objective('o3', 'post_game', 'Review every death in the VOD'),
  ],
}

/** A simulated backend holding sessions in memory, like the RPCs do. */
async function setup(context: BrowserContext, games: LeagueMatch[]) {
  const user = {
    id: ownerId,
    aud: 'authenticated',
    role: 'authenticated',
    email: 'owner@example.test',
    app_metadata: { provider: 'google' },
    user_metadata: { full_name: 'Test Owner' },
    created_at: '2026-11-09T00:00:00Z',
  }
  const expires = Math.floor(Date.now() / 1000) + 3600
  await context.addInitScript(
    ({ user, expires }) =>
      localStorage.setItem(
        'sb-cloud-coach-test-auth-token',
        JSON.stringify({
          access_token: `${btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${btoa(JSON.stringify({ sub: user.id, exp: expires, role: 'authenticated' }))}.test`,
          refresh_token: 'test-refresh-token',
          token_type: 'bearer',
          expires_at: expires,
          expires_in: 3600,
          user,
        }),
      ),
    { user, expires },
  )
  await context.route('https://ddragon.leagueoflegends.com/api/versions.json', (route) =>
    route.fulfill({ json: ['16.22.1'] }),
  )
  const sessions: Record<string, unknown>[] = [
    {
      id: '33333333-3333-4333-8333-333333333333',
      status: 'ended',
      brief: {
        focus: { objectiveId: null, title: 'Last hit under tower', details: '' },
        postGame: [],
        carryIn: '',
      },
      plannedGames: 2,
      games: [
        {
          id: 'old',
          startedAt: at,
          reflectedAt: at,
          reflection: { answers: [], focusRating: 3 },
          match: null,
        },
      ],
      closing: { next: 'Ping before roaming' },
      revision: 4,
      createdAt: '2026-12-11T19:00:00Z',
      updatedAt: at,
      endedAt: at,
    },
  ]
  await context.route('https://cloud-coach-test.supabase.co/**', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').at(-1)
    const body = route.request().postDataJSON?.() ?? {}
    let result: unknown = null
    if (name === 'user') result = user
    if (name === 'is_library_owner') result = true
    if (name === 'list_league_profiles') result = [profile]
    if (name === 'list_league_match_changes') result = changes(games)
    if (name === 'list_match_recordings') result = { EUW1_9: 'rec-9' }
    if (name === 'get_learning_objectives') result = objectives
    if (name === 'riot')
      result = body.action === 'live-game' ? { inGame: false } : { nextStart: 0, hasMore: false }
    if (name === 'list_play_sessions') result = sessions
    if (name === 'start_play_session') {
      const session = {
        id: sessionId,
        status: 'active',
        brief: { ...body.p_brief, carryIn: 'Ping before roaming' },
        plannedGames: body.p_planned_games,
        games: [{ id: 'g1', startedAt: new Date(Date.now() - 30 * 60000).toISOString() }],
        closing: {},
        revision: 1,
        createdAt: at,
        updatedAt: at,
        endedAt: null,
      }
      sessions.unshift(session)
      result = session
    }
    if (name === 'save_play_session') {
      const row = sessions.find((s) => s.id === body.p_id)!
      Object.assign(row, {
        status: body.p_status,
        plannedGames: body.p_planned_games,
        games: body.p_games,
        closing: body.p_closing,
        revision: (row.revision as number) + 1,
        endedAt: body.p_status === 'ended' ? at : null,
      })
      result = row
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(result),
    })
  })
}

const shots = process.env.PLAY_SHOTS
const shot = async (page: Page, name: string) => {
  if (shots)
    await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true, animations: 'disabled' })
}

test('a session: brief, play, reflect, review', async ({ page }) => {
  const played = match(
    'EUW1_9',
    { deaths: 7, kills: 3, assists: 5, win: false },
    { gameCreation: Date.now() - 25 * 60000 },
  )
  await setup(page.context(), [played, match('EUW1_1')])
  await page.goto('/#/blocks')
  // Old Blocks links land on Play.
  await expect(page).toHaveURL(/#\/play$/)
  await expect(page.getByRole('heading', { name: 'Before you queue' })).toBeVisible()
  await expect(page.getByText('Ping before roaming')).toBeVisible()
  await expect(page.getByRole('radio', { name: /Track the enemy jungler/ })).toBeChecked()
  await shot(page, 'play-brief')
  await page.getByRole('button', { name: /I’m ready, start playing/ }).click()

  await expect(
    page.getByRole('heading', { level: 1, name: 'Track the enemy jungler' }),
  ).toBeVisible()
  await shot(page, 'play-playing')
  await page.getByRole('button', { name: /Game over, reflect now/ }).click()

  await expect(page.getByText('Defeat')).toBeVisible()
  await page.keyboard.press('3')
  await shot(page, 'play-reflect-focus')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('What did you do well?').fill('Saw the level 3 gank coming and backed off')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('What went wrong?').fill('Fought at 14 without vision')
  await shot(page, 'play-reflect-question')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('button', { name: 'Skip' }).click()
  await expect(page.getByText('Asked because: You died 7 times.')).toBeVisible()
  await page.getByLabel(/Pick one death/).fill('Chased Zed into fog')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('radio', { name: /Tilted/ }).click()
  await page.getByLabel('Next game, I will…').fill('Ward before stepping up')
  await shot(page, 'play-reflect-wrap')
  await page.getByRole('button', { name: 'Finish reflection' }).click()

  await expect(page.getByRole('heading', { name: 'Before game 2' })).toBeVisible()
  await expect(page.getByText(/You said you were tilted/)).toBeVisible()
  await shot(page, 'play-between')
  await page.getByRole('button', { name: 'End the session here' }).click()

  await expect(page.getByRole('heading', { name: 'How did the session go?' })).toBeVisible()
  await page.getByLabel(/What did you learn/).fill('I tilt after early deaths')
  await page.getByRole('radio', { name: /Keep working on it/ }).click()
  await shot(page, 'play-closing')
  await page.getByRole('button', { name: /Finish session/ }).click()

  await expect(page).toHaveURL(new RegExp(`#/play/${sessionId}$`))
  await expect(page.getByText('Fought at 14 without vision')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Watch VOD' })).toHaveAttribute(
    'href',
    '#/video/rec-9',
  )
  await shot(page, 'play-summary')
  await page.evaluate(() => localStorage.setItem('league-cloud-coach-theme', 'dark'))
  await page.goto('/#/play')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Before you queue' })).toBeVisible()
  // The note carried in comes from the latest session, which left none.
  await expect(page.getByText('From your last session')).toHaveCount(0)
  await shot(page, 'play-brief-dark')
})
