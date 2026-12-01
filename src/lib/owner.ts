/**
 * Whose likes this app shows. Set at build time so a fork shows its own
 * profile: VITE_OWNER_HANDLE (X handle, no @) and optional VITE_OWNER_AVATAR.
 */
const handle = import.meta.env.VITE_OWNER_HANDLE || "me"

export const owner = {
  name: handle,
  profileUrl: `https://x.com/${handle}`,
  avatar:
    import.meta.env.VITE_OWNER_AVATAR || `https://unavatar.io/x/${handle}`,
}
