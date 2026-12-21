import { useQuery } from '@tanstack/react-query'
import type { Option } from '../../../shared/basket'
import { api } from '../lib/api'
import { useCatalogChange } from './catalog'

export type { Option }
/** A question the till asks about an item: "Cuisson" (one answer needed) or "Suppléments" (as many as wanted). */
export type Modifier = { id: number; name: string; required: boolean; multiple: boolean; itemCount: number; options: Option[] }
export type ModifierBody = Pick<Modifier, 'name' | 'required' | 'multiple'> & { options: Array<{ id?: number; name: string; priceCents: number }> }

export const useModifiers = () => useQuery({ queryKey: ['modifiers'], queryFn: () => api<{ modifiers: Modifier[] }>('/modifiers') })
export const useSaveModifier = (id: number | undefined) =>
  useCatalogChange((body: ModifierBody) =>
    id === undefined ? api('/modifiers', { method: 'POST', body }) : api(`/modifiers/${id}`, { method: 'PUT', body }),
  )
export const useDeleteModifier = (id: number) => useCatalogChange((_: undefined) => api(`/modifiers/${id}`, { method: 'DELETE' }))

/** "Au choix", "Un choix obligatoire": what the seller will have to do. */
export const ruleOf = ({ required, multiple }: Pick<Modifier, 'required' | 'multiple'>) =>
  multiple
    ? required
      ? 'Un choix ou plusieurs, obligatoire'
      : 'Autant que le client veut'
    : required
      ? 'Un seul choix, obligatoire'
      : 'Un seul choix, facultatif'
