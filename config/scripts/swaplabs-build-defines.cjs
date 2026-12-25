/** The defines only SwapLabs builds set; required inline by `electron.vite.config.ts`, which has no
 *  room for an import under `max-lines` (SwapLabsInc/orca#119). */
module.exports = function swaplabsBuildDefines(env = process.env) {
  return {
    // The key SwapLabs macOS builds verify update manifests with; null leaves their installer off.
    ORCA_SWAPLABS_UPDATE_PUBLIC_KEY: JSON.stringify(env.ORCA_SWAPLABS_UPDATE_PUBLIC_KEY || null)
  }
}
