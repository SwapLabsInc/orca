import React from 'react'
import { LazySetupScriptPromptCard } from '../setup-script-prompts/LazySetupScriptPromptCard'
import { TeamClaudeLeaderboardSection } from './TeamClaudeLeaderboardSection'

/** The cards above the sidebar toolbar, mounted as one so sidebar/index.tsx stays within its line limit. */
export function SetupPromptAndLeaderboard(): React.JSX.Element {
  return (
    <>
      <LazySetupScriptPromptCard />
      <TeamClaudeLeaderboardSection />
    </>
  )
}
