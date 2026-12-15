import { CloudOff } from 'lucide-react'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { useNow } from '@/lib/window-activity/use-now'
import { useTranslate } from '@/i18n/use-translate'
import { swapLabsString } from '@/swaplabs/swaplabs-strings'
import { formatUiRelativeTime } from '@/i18n/relative-time-format'
import { cn } from '@/lib/class-names'
import { formatTokens } from '@/components/stats/usage-formatters'
import type { TeamClaudeLeaderboardEntry } from '../../../../../shared/teamclaude-leaderboard/teamclaude-leaderboard-types'
import { TeamClaudeLeaderboardRankCell } from './TeamClaudeLeaderboardMedal'
import type { TeamClaudeLeaderboardOkSnapshot } from './teamclaude-leaderboard-standing'

const READ_TIME_TICK_MS = 30_000
const BOARD_GRID_CLASS =
  'grid grid-cols-[1rem_minmax(0,1fr)_2.75rem_2.75rem] items-center gap-x-1.5'

function LeaderboardRow({ entry }: { entry: TeamClaudeLeaderboardEntry }): React.JSX.Element {
  const t = useTranslate()
  return (
    <HoverCard>
      <HoverCardTrigger asChild>
        <div
          role="row"
          tabIndex={0}
          data-current={entry.isSelf ? 'true' : undefined}
          className={cn(
            BOARD_GRID_CLASS,
            'rounded-md px-1.5 py-0.5 text-xs outline-none hover:bg-worktree-sidebar-accent focus-visible:ring-[3px] focus-visible:ring-worktree-sidebar-ring/50',
            entry.isSelf &&
              'bg-worktree-sidebar-accent font-medium text-worktree-sidebar-accent-foreground'
          )}
        >
          <span role="cell">
            <TeamClaudeLeaderboardRankCell rank={entry.rank} />
          </span>
          <span role="cell" className="truncate">
            {entry.person}
          </span>
          <span role="cell" className="text-right tabular-nums">
            {formatTokens(entry.tokens)}
          </span>
          <span role="cell" className="text-right tabular-nums text-muted-foreground">
            {formatTokens(entry.outputTokens)}
          </span>
        </div>
      </HoverCardTrigger>
      <HoverCardContent side="right" sideOffset={8}>
        {entry.clients.map((client) => (
          <div key={client} className="break-all">
            {client}
          </div>
        ))}
        <div className="text-muted-foreground">
          {swapLabsString(t, 'leaderboardRawTotal', { tokens: formatTokens(entry.totalTokens) })}
        </div>
      </HoverCardContent>
    </HoverCard>
  )
}

function ReadTimeFooter({
  fetchedAt,
  staleSince
}: {
  fetchedAt: number
  staleSince: number | null
}): React.JSX.Element {
  const t = useTranslate()
  const now = useNow(READ_TIME_TICK_MS)
  // Why: a host clock ahead of this one must not render a future read.
  const updated = swapLabsString(t, 'leaderboardUpdated', {
    age: formatUiRelativeTime(Math.min(0, fetchedAt - now))
  })
  return (
    <div
      data-stale={staleSince === null ? undefined : 'true'}
      className="flex min-w-0 items-center gap-1 px-1.5 pt-1 text-3xs text-muted-foreground"
    >
      {staleSince === null ? null : (
        <>
          <CloudOff className="size-3 shrink-0 text-status-warning" aria-hidden="true" />
          <span className="shrink-0 font-medium">{swapLabsString(t, 'leaderboardStale')}</span>
          <span aria-hidden="true">·</span>
        </>
      )}
      <span className="truncate">{updated}</span>
    </div>
  )
}

export function TeamClaudeLeaderboardBoard({
  snapshot,
  staleSince
}: {
  snapshot: TeamClaudeLeaderboardOkSnapshot
  staleSince: number | null
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="pb-1 pt-1.5">
      <div className="px-1.5 pb-1 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
        {swapLabsString(t, 'leaderboardTitle')}
      </div>
      {snapshot.entries.length === 0 ? (
        <div className="px-1.5 py-1 text-xs text-muted-foreground">
          {swapLabsString(t, 'leaderboardEmpty')}
        </div>
      ) : (
        <div role="table" aria-label={swapLabsString(t, 'leaderboardAriaLabel')}>
          <div
            role="row"
            className={cn(
              BOARD_GRID_CLASS,
              'px-1.5 pb-0.5 text-3xs uppercase tracking-wider text-muted-foreground'
            )}
          >
            <span role="columnheader">#</span>
            <span role="columnheader" className="truncate">
              {swapLabsString(t, 'leaderboardPerson')}
            </span>
            <span role="columnheader" className="truncate text-right">
              {swapLabsString(t, 'leaderboardFreshTokens')}
            </span>
            <span role="columnheader" className="truncate text-right">
              {swapLabsString(t, 'leaderboardOutputTokens')}
            </span>
          </div>
          <div role="rowgroup" className="worktree-sidebar-scrollbar max-h-56 overflow-y-auto">
            {snapshot.entries.map((entry) => (
              <LeaderboardRow key={entry.person} entry={entry} />
            ))}
          </div>
        </div>
      )}
      <ReadTimeFooter fetchedAt={snapshot.fetchedAt} staleSince={staleSince} />
    </div>
  )
}
