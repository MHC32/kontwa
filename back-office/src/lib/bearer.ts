let token: string | null = null

/** The till speaks for the person who typed a PIN, not for a back-office session open in the same browser. */
export const bearer = () => token
export const setBearer = (next: string | null) => {
  token = next
}
