import type { TerminalTypedInput } from '../../../terminal/lifecycle/terminal-run-facts'

/** Keys this recent mean the user is typing to the agent now. */
export const POINTER_TYPING_QUIET_MS = 4_000

/** How long after its last key an unsent draft holds the pointer unless the screen shows the composer
 *  empty: long enough for a pause to think mid-prompt, short enough that keys misread as a draft
 *  delay mail by at most this. */
export const POINTER_UNSUBMITTED_DRAFT_HOLD_MS = 2 * 60_000

/** Whether typing the pointer now would land in what the user is typing to the agent. */
export function isUserTypingToPointerTarget(
  input: Readonly<TerminalTypedInput> | null,
  composerSeenEmpty: boolean,
  now: number
): boolean {
  const sinceLastKey = input ? now - input.at : -1
  // A clock stepped back past the last key proves nothing either way; deliver as without the signal.
  if (!input || sinceLastKey < 0) {
    return false
  }
  return (
    sinceLastKey < POINTER_TYPING_QUIET_MS ||
    (!composerSeenEmpty && input.unsubmitted && sinceLastKey <= POINTER_UNSUBMITTED_DRAFT_HOLD_MS)
  )
}
