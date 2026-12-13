import type { ReactNode } from 'react'
import { Play } from 'lucide-react'
import { Champion } from './LeagueParts'
import { ItemBuild } from './Loadout'
import { duration, kda, number, queues, roleNames, timeAgo } from '../lib/league'
import { championLabel } from '../lib/champions'
import type { GameSnapshot, SnapshotPlayer } from '../lib/play'

const short = (n: number) => (n >= 1000 ? `${number(n / 1000, 1)}k` : String(n))

function Roster({ players, side }: { players: SnapshotPlayer[]; side: 'ally' | 'enemy' }) {
  return (
    <ul
      className={`game-card-roster ${side}`}
      aria-label={side === 'ally' ? 'Your team' : 'Enemy team'}
    >
      {players.map((p, i) => (
        <li
          key={i}
          className={p.you ? 'you' : p.lane ? 'lane' : undefined}
          title={`${championLabel(p.championName)}${roleNames[p.role] ? ` · ${roleNames[p.role]}` : ''}`}
        >
          <Champion id={p.championId} name={championLabel(p.championName)} size={26} />
        </li>
      ))}
    </ul>
  )
}

/** One played game: result, matchup, KDA and, unless compact, teams, stats and items. */
export function GameCard({
  match: m,
  recordingId,
  actions,
  compact = false,
}: {
  match: GameSnapshot
  recordingId?: string
  actions?: ReactNode
  compact?: boolean
}) {
  const outcome = m.remake ? 'Remake' : m.win ? 'Victory' : 'Defeat'
  const minutes = Math.max(m.gameDuration / 60, 1)
  const me = championLabel(m.championName)
  const lane = m.enemies?.find((p) => p.lane)
  const stats: [string, string][] = [['KDA', kda(m)]]
  if (m.cs !== undefined) stats.push(['CS', `${m.cs} · ${number(m.cs / minutes)}/m`])
  if (m.gold !== undefined) stats.push(['Gold', short(m.gold)])
  if (m.damage !== undefined) stats.push(['Damage', short(m.damage)])
  if (m.vision !== undefined) stats.push(['Vision', String(m.vision)])
  if (m.teamKills)
    stats.push(['Kill part.', `${Math.round(((m.kills + m.assists) / m.teamKills) * 100)}%`])
  return (
    <div
      className={`game-card ${m.remake ? 'remake' : m.win ? 'win' : 'loss'} ${compact ? 'compact' : ''}`}
    >
      <div className="game-card-top">
        <span className="game-card-result">{outcome}</span>
        <span className="game-card-meta">
          {queues[m.queueId] || `Queue ${m.queueId}`} · {duration(m.gameDuration)} ·{' '}
          {timeAgo(m.gameCreation)}
        </span>
        <span className="game-card-actions">
          {recordingId ? (
            <a className="game-card-vod" href={`#/video/${recordingId}`}>
              <Play size={12} /> Watch VOD
            </a>
          ) : (
            !compact && <span className="game-card-no-vod">No VOD</span>
          )}
          {actions}
        </span>
      </div>
      <div className="game-card-matchup">
        <div className="game-card-side">
          <span className="game-card-portrait">
            <Champion id={m.championId} name={me} size={compact ? 40 : 52} />
            {m.champLevel ? <b>{m.champLevel}</b> : null}
          </span>
          <span className="pick-main">
            <strong>{me}</strong>
            <small>{roleNames[m.role ?? ''] ?? 'You'}</small>
          </span>
        </div>
        {m.opponentName && (
          <>
            <span className="game-card-vs">vs</span>
            <div className="game-card-side">
              {lane && (
                <span className="game-card-portrait">
                  <Champion
                    id={lane.championId}
                    name={championLabel(m.opponentName)}
                    size={compact ? 40 : 52}
                  />
                </span>
              )}
              <span className="pick-main">
                <strong>{championLabel(m.opponentName)}</strong>
                <small>Lane opponent</small>
              </span>
            </div>
          </>
        )}
        <span className="game-card-kda">
          {m.kills} / <b>{m.deaths}</b> / {m.assists}
        </span>
      </div>
      {!compact && m.allies && m.enemies && (
        <div className="game-card-teams">
          <Roster players={m.allies} side="ally" />
          <span className="game-card-vs">vs</span>
          <Roster players={m.enemies} side="enemy" />
        </div>
      )}
      {!compact && (
        <dl className="game-card-stats">
          {stats.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {!compact && m.items?.some(Boolean) && m.gameVersion && (
        <ItemBuild
          player={{
            item0: m.items[0],
            item1: m.items[1],
            item2: m.items[2],
            item3: m.items[3],
            item4: m.items[4],
            item5: m.items[5],
            item6: m.items[6],
          }}
          version={m.gameVersion}
          size={26}
        />
      )}
    </div>
  )
}
