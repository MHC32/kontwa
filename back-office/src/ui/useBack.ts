import { useNavigate } from 'react-router'

/** Back keeps the filters of the list; a page opened from a link has no list behind it. */
export function useBack(list: string) {
  const navigate = useNavigate()
  return () => (window.history.state?.idx > 0 ? navigate(-1) : navigate(list))
}
