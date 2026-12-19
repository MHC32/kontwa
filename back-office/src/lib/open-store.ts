const KEY = 'kontwa-open-store'

const saved = () => {
  try {
    return Number(localStorage.getItem(KEY)) || null
  } catch {
    return null // storage refused (private window): the person's own shop opens
  }
}

// Kept in memory, not read from storage at each call: with two tabs open, each stays in the shop it shows.
let open = saved()

/** The shop every request is about; null leaves the choice to the API (the shop the person is attached to). */
export const openStore = () => open

export function setOpenStore(id: number | null) {
  open = id
  try {
    id === null ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, String(id))
  } catch {
    // Same as above: the choice lasts until the tab is closed.
  }
}
