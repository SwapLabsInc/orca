import React from 'react'
import SetupScriptPromptCard from '../setup-script-prompts/SetupScriptPromptCard'
import { TeamClaudeLeaderboardSection } from './TeamClaudeLeaderboardSection'

/** The cards above the sidebar toolbar, mounted as one so sidebar/index.tsx stays within its line limit. */
export function SetupPromptAndLeaderboard(): React.JSX.Element {
  return (
    <>
      <SetupScriptPromptCard />
      <TeamClaudeLeaderboardSection />
    </>
  )
}
