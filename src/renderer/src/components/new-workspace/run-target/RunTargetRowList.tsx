import React from 'react'
import { Cloud } from 'lucide-react'
import { HostRowIcon } from '../../host-picker/host-row-icon'
import { RunTargetRow } from './RunTargetComboboxRow'
import { RecipesSubmenuRow } from './RunTargetSubmenus'
import type {
  EphemeralVmRecipeOption,
  RunTargetHostOption,
  RunTargetRowModel
} from './run-target-options'

/** The scrolling rows of the run-target picker; Add host is pinned below them. */
export default function RunTargetRowList({
  rows,
  armedKey,
  listId,
  selectedHostId,
  selectedRecipeId,
  matchedRecipes,
  recipesOpen,
  onArm,
  onRecipesOpenChange,
  onSelectHost,
  onSelectRecipe
}: {
  rows: readonly RunTargetRowModel[]
  armedKey: string | null
  listId: string
  selectedHostId: string | null
  selectedRecipeId: string | null
  matchedRecipes: readonly EphemeralVmRecipeOption[]
  recipesOpen: boolean
  onArm: (key: string, submenu: 'recipes' | null) => void
  onRecipesOpenChange: (open: boolean) => void
  onSelectHost: (option: RunTargetHostOption) => void
  onSelectRecipe: (recipeId: string) => void
}): React.JSX.Element {
  const labelCounts = new Map<string, number>()
  for (const row of rows) {
    if (row.kind === 'host') {
      labelCounts.set(row.option.label, (labelCounts.get(row.option.label) ?? 0) + 1)
    }
  }

  return (
    <>
      {rows.map((row) => {
        if (row.kind === 'add-host' || row.kind === 'manage-hosts') {
          return null
        }
        const armed = armedKey === row.key
        const optionId = armed ? `${listId}-armed` : undefined
        if (row.kind === 'luxor') {
          return (
            <RunTargetRow
              key={row.key}
              icon={<Cloud className="size-3.5 shrink-0 text-muted-foreground" />}
              label={row.recipe.name}
              detail={row.recipe.description ?? ''}
              armed={armed}
              stacked={row.recipe.disabled !== undefined}
              disabled={row.recipe.disabled}
              dimmed={row.recipe.disabled}
              current={row.recipe.id === selectedRecipeId}
              optionId={optionId}
              onArm={() => onArm(row.key, null)}
              onCommit={() => {
                if (!row.recipe.disabled) {
                  onSelectRecipe(row.recipe.id)
                }
              }}
            />
          )
        }
        if (row.kind === 'host') {
          const { option } = row
          const select = () => onSelectHost(option)
          return (
            <RunTargetRow
              key={row.key}
              icon={option.icon ?? <HostRowIcon hostId={option.hostId} />}
              label={option.label}
              detail={option.detail}
              description={option.description}
              armed={armed}
              current={option.id === selectedHostId}
              dimmed={!option.available}
              disabled={!option.onSelect && !option.trailing}
              stacked={(labelCounts.get(option.label) ?? 0) > 1}
              optionId={optionId}
              onArm={() => onArm(row.key, null)}
              onCommit={select}
              trailing={option.trailing?.(select)}
            />
          )
        }
        return (
          <RecipesSubmenuRow
            key={row.key}
            open={recipesOpen}
            onOpenChange={onRecipesOpenChange}
            armed={armed}
            optionId={optionId}
            recipes={matchedRecipes}
            selectedRecipeId={
              matchedRecipes.some((recipe) => recipe.id === selectedRecipeId)
                ? selectedRecipeId
                : null
            }
            onArm={() => onArm(row.key, 'recipes')}
            onSelectRecipe={onSelectRecipe}
          />
        )
      })}
    </>
  )
}
