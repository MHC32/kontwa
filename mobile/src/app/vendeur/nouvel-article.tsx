import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CameraView } from 'expo-camera'
import { router, useLocalSearchParams } from 'expo-router'
import { type ReactNode, useRef, useState } from 'react'
import { Alert, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { parseDecimal } from '../../../../shared/money'
import { ApiError, api } from '../../lib/api'
import { useBasket } from '../../lib/basket'
import { useRights } from '../../lib/drawer'
import { createItem, MAX_CODE, photoSize, spaced, suggestName } from '../../lib/new-item'
import { useSession } from '../../lib/session'
import { asksFirst, type Category, useCategories } from '../../lib/shelf'
import { font, useColors } from '../../lib/theme'
import { Cta } from '../../ui/CashPad'
import { Icon } from '../../ui/Icon'
import { Title } from '../../ui/Title'

/** The back-office's colours for a category (back-office/src/ui/ColorPicker.tsx), one after the other. */
const SHELF_COLORS = ['#f4a08c', '#f8b347', '#f2d95c', '#9fcf8a', '#7fd3ce', '#93bdf0', '#b9a7ea', '#eda0c4']

const toScanner = () => router.replace('/vendeur/scanner')

/**
 * Screen 37. The item of the code just scanned: its photo, its name proposed by Open Food Facts, its price, its stock and
 * its shelf. Once made it goes into the basket, and the scanner opens again for the next one.
 */
export default function NewItem() {
  const c = useColors()
  const { till, shift, start } = useSession()
  const { add } = useBasket()
  const queryClient = useQueryClient()
  const code = String(useLocalSearchParams<{ code?: string }>().code ?? '').slice(0, MAX_CODE)
  const rights = useRights().data?.rights
  const categories = useCategories().data?.categories ?? []
  const proposed = useQuery({
    queryKey: ['open-food-facts', code],
    queryFn: () => suggestName(code),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  const [typed, setTyped] = useState<string | null>(null) // null: the seller has not touched the name
  const [naming, setNaming] = useState(false)
  const [price, setPrice] = useState('')
  const [stock, setStock] = useState('')
  const [categoryId, setCategoryId] = useState<number | null>(null)
  const [newShelf, setNewShelf] = useState<string | null>(null) // the name of a category being added
  const [photo, setPhoto] = useState<string | null>(null)
  const [shooting, setShooting] = useState(false)
  const tried = useRef({ cut: false })

  const expired = (error: Error) => {
    if (error instanceof ApiError && error.status === 401) {
      start(null)
      router.replace('/vendeur/pin')
    }
  }
  const addShelf = useMutation({
    mutationFn: (name: string) =>
      api<Category>('/categories', {
        method: 'POST',
        body: { name, color: SHELF_COLORS[categories.length % SHELF_COLORS.length] },
        token: shift?.token,
      }),
    onSuccess: (shelf) => {
      setCategoryId(shelf.id)
      setNewShelf(null)
      void queryClient.invalidateQueries({ queryKey: ['categories'] })
    },
    onError: expired,
  })
  const suggestion = proposed.data ?? ''
  const name = (typed ?? suggestion).trim()
  const priceCents = parseDecimal(price, 2)
  const units = stock === '' ? 0 : Number(stock)
  const create = useMutation({
    mutationFn: async () => {
      // A category typed but not yet sent goes first: it is the one the seller sees chosen.
      const shelf = newShelf?.trim() ? (await addShelf.mutateAsync(newShelf.trim())).id : categoryId
      return createItem({ name, priceCents: priceCents!, stock: units, categoryId: shelf, barcode: code }, photo, {
        storeId: till!.storeId,
        token: shift!.token,
        tried: tried.current,
      })
    },
    onSuccess: ({ product, photoFailed }) => {
      if (product && !asksFirst(product)) add(product)
      // The shelf kept on the phone knows it at once, for a sale without network.
      for (const queryKey of [['products'], ['shelf']]) void queryClient.invalidateQueries({ queryKey })
      if (!product) Alert.alert('Article créé', 'Scannez-le pour l’ajouter au panier.')
      else if (photoFailed) Alert.alert('Article créé sans sa photo', 'La photo n’a pas pu être envoyée. Ajoutez-la depuis le back-office.')
      toScanner()
    },
    onError: expired,
  })
  if (!till || !shift) return null

  if (rights && !rights.includes('items')) {
    return (
      <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
        <Title text="Nouvel article" onBack={toScanner} />
        <Text accessibilityRole="alert" style={[styles.error, { color: c.danger }]}>
          Vous n’avez pas le droit de créer un article. Un responsable peut le faire.
        </Text>
      </SafeAreaView>
    )
  }
  if (shooting) {
    const shot = (uri: string) => {
      setPhoto(uri)
      setShooting(false)
    }
    return <Shoot onShot={shot} onCancel={() => setShooting(false)} />
  }

  const ready = !!name && !!priceCents && priceCents > 0 && Number.isInteger(units) && units >= 0 && !!rights
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <Title text="Nouvel article" onBack={toScanner} />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Pressable
          onPress={() => setShooting(true)}
          accessibilityRole="button"
          accessibilityLabel={photo ? 'Reprendre la photo' : 'Prendre une photo'}
          style={styles.shot}
        >
          <View style={[styles.pic, { backgroundColor: photo ? c.surface : c.wall }]}>
            {photo ? <Image source={{ uri: photo }} style={styles.picture} /> : <Icon name="camera" color={c.onWall} size={34} />}
            <View style={[styles.badge, { backgroundColor: c.strong, borderColor: c.bg }]}>
              <Icon name="camera" color={c.onStrong} size={16} />
            </View>
          </View>
          <View style={styles.fill}>
            <Text style={[styles.shotTitle, { color: c.text }]}>{photo ? 'Photo prise' : 'Photo'}</Text>
            <Text style={[styles.shotText, { color: c.muted }]}>
              {photo ? "Avec l'appareil photo. Touchez pour la reprendre." : "Avec l'appareil photo. Touchez pour la prendre."}
            </Text>
          </View>
        </Pressable>

        <Box label="Code-barres">
          <View style={styles.row}>
            <Text style={[styles.strong, styles.fill, { color: c.text }]}>{spaced(code)}</Text>
            <Text style={[styles.lock, { color: c.ok }]}>Scanné</Text>
          </View>
        </Box>
        <Box label="Nom" on={naming}>
          <TextInput
            value={typed ?? suggestion}
            onChangeText={setTyped}
            onFocus={() => setNaming(true)}
            onBlur={() => setNaming(false)}
            maxLength={80}
            accessibilityLabel="Nom"
            placeholder={proposed.isPending ? 'Recherche du nom…' : 'Le nom de l’article'}
            placeholderTextColor={c.muted}
            selectionColor={c.strong}
            style={[styles.strong, styles.input, { color: c.text }]}
          />
          {typed === null && !!suggestion && (
            <View style={styles.src}>
              <Text style={[styles.srcTag, { backgroundColor: c.wall, color: c.onWall }]}>Proposé</Text>
              <Text style={[styles.srcText, { color: c.muted }]}>Trouvé dans Open Food Facts, vous pouvez le changer</Text>
            </View>
          )}
        </Box>
        <View style={styles.two}>
          <Box label="Prix de vente" half>
            <View style={styles.row}>
              <TextInput
                value={price}
                onChangeText={(text) => setPrice(text.replace(/[^\d,.]/g, ''))}
                keyboardType="decimal-pad"
                accessibilityLabel="Prix de vente"
                placeholder="0,00"
                placeholderTextColor={c.muted}
                selectionColor={c.strong}
                style={[styles.strong, styles.input, styles.shrink, { color: c.text }]}
              />
              <Text style={[styles.strong, { color: c.text }]}> HTG</Text>
            </View>
          </Box>
          <Box label="Stock de départ" half>
            <TextInput
              value={stock}
              onChangeText={(text) => setStock(text.replace(/\D/g, '').slice(0, 6))}
              keyboardType="number-pad"
              accessibilityLabel="Stock de départ"
              placeholder="0"
              placeholderTextColor={c.muted}
              selectionColor={c.strong}
              style={[styles.strong, styles.input, { color: c.text }]}
            />
          </Box>
        </View>

        <Text style={[styles.other, { color: c.muted }]}>Catégorie</Text>
        <View style={styles.chips}>
          {categories.map((shelf) => (
            <Chip
              key={shelf.id}
              label={shelf.name}
              on={categoryId === shelf.id}
              onPress={() => setCategoryId(categoryId === shelf.id ? null : shelf.id)}
            />
          ))}
          {newShelf === null ? (
            <Chip label="+ Nouvelle" on={false} onPress={() => setNewShelf('')} />
          ) : (
            <TextInput
              value={newShelf}
              onChangeText={setNewShelf}
              onSubmitEditing={() => newShelf.trim() && addShelf.mutate(newShelf.trim())}
              editable={!addShelf.isPending}
              autoFocus
              maxLength={40}
              returnKeyType="done"
              accessibilityLabel="Nouvelle catégorie"
              placeholder="Nouvelle catégorie"
              placeholderTextColor={c.muted}
              selectionColor={c.strong}
              style={[styles.chip, styles.chipInput, { backgroundColor: c.surface, color: c.text, borderColor: c.strong }]}
            />
          )}
        </View>
        {(create.error ?? addShelf.error) && (
          <Text accessibilityRole="alert" style={[styles.error, { color: c.danger }]}>
            {(create.error ?? addShelf.error)?.message}
          </Text>
        )}
      </ScrollView>
      <Cta
        label={create.isPending ? 'Création…' : "Créer l'article"}
        onPress={() => create.mutate()}
        disabled={!ready || create.isPending || addShelf.isPending}
      />
    </SafeAreaView>
  )
}

/** The prototype's `.k-field`: a small label over what is in it, ringed while it is typed in. */
function Box({ label, on = false, half = false, children }: { label: string; on?: boolean; half?: boolean; children: ReactNode }) {
  const c = useColors()
  return (
    <View style={[styles.box, half && styles.half, { backgroundColor: c.surface, borderColor: on ? c.strong : 'transparent' }]}>
      <Text style={[styles.label, { color: c.muted }]}>{label}</Text>
      {children}
    </View>
  )
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const c = useColors()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={[styles.chip, { backgroundColor: on ? c.strong : c.surface }]}
    >
      <Text style={[styles.chipText, { color: on ? c.onStrong : c.muted }]}>{label}</Text>
    </Pressable>
  )
}

/**
 * The camera, to take the item's photo. Not drawn in the prototype: the whole screen, and one round button.
 * A size near 800 px and a JPEG at 0.7 stay far under the API's 2 MB.
 */
function Shoot({ onShot, onCancel }: { onShot: (uri: string) => void; onCancel: () => void }) {
  const c = useColors()
  const camera = useRef<CameraView>(null)
  // Ready once the size is chosen: a photo taken before would be the camera's largest, over the 2 MB.
  const [size, setSize] = useState<string | null | undefined>() // null: the camera named no size, its own is taken
  const take = useMutation({
    mutationFn: async () => {
      const picture = await camera.current?.takePictureAsync({ quality: 0.7 }).catch(() => null)
      if (!picture) throw new Error('La photo n’a pas pu être prise. Réessayez.')
      return picture.uri
    },
    onSuccess: onShot,
  })
  const ready = async () => setSize(photoSize((await camera.current?.getAvailablePictureSizesAsync().catch(() => [])) ?? []) ?? null)
  return (
    <View style={[styles.screen, styles.dark]}>
      <CameraView ref={camera} style={StyleSheet.absoluteFill} facing="back" pictureSize={size ?? undefined} onCameraReady={ready} />
      <SafeAreaView style={styles.shootBar}>
        {take.error && <Text style={styles.shootError}>{take.error.message}</Text>}
        <View style={styles.shootRow}>
          <Pressable onPress={onCancel} accessibilityRole="button" style={styles.shootCancel}>
            <Text style={styles.shootCancelText}>Annuler</Text>
          </Pressable>
          <Pressable
            onPress={() => take.mutate()}
            disabled={size === undefined || take.isPending}
            accessibilityRole="button"
            accessibilityLabel="Prendre la photo"
            accessibilityState={{ disabled: size === undefined || take.isPending }}
            style={[styles.shutter, { borderColor: c.mango, opacity: size === undefined ? 0.5 : 1 }]}
          />
          <View style={styles.shootCancel} />
        </View>
      </SafeAreaView>
    </View>
  )
}

// Sizes from the prototype's CSS for screen 37 (`.k-shot`, `.k-field`, `.k-two-f`, `.chips`), 16 px base, line height 1.45.
const styles = StyleSheet.create({
  screen: { flex: 1 },
  fill: { flex: 1 },
  body: { paddingBottom: 110 },
  shot: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 12, marginHorizontal: 18 },
  pic: { width: 84, height: 84, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  picture: { width: 84, height: 84, borderRadius: 22 },
  badge: {
    position: 'absolute',
    // The CSS ring is a 3 px shadow outside the 30 px circle: here a border, so the circle is 6 px bigger.
    right: -9,
    bottom: -9,
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shotTitle: { fontFamily: font.bold, fontSize: 16, lineHeight: 23.2 },
  // In a 16 px block: the line keeps the block's 23.2 px.
  shotText: { fontFamily: font.text, fontSize: 13.8, lineHeight: 23.2 },
  // The CSS ring is an inset shadow: a 2 px border always there, clear when off, keeps the box from moving.
  box: { marginTop: 10, marginHorizontal: 18, paddingVertical: 7, paddingHorizontal: 12, borderRadius: 18, borderWidth: 2 },
  half: { flex: 1, marginTop: 0, marginHorizontal: 0 },
  two: { flexDirection: 'row', gap: 8, marginTop: 10, marginHorizontal: 18 },
  label: { fontFamily: font.medium, fontSize: 12.5, lineHeight: 18.1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  strong: { fontFamily: font.bold, fontSize: 16.3, lineHeight: 23.7, fontVariant: ['tabular-nums'] },
  input: { padding: 0, minHeight: 23.7 },
  shrink: { flexShrink: 1, minWidth: 40 },
  lock: { fontFamily: font.bold, fontSize: 12.5 },
  src: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 6 },
  srcTag: { fontFamily: font.bold, fontSize: 12.8, paddingVertical: 2, paddingHorizontal: 8, borderRadius: 8, overflow: 'hidden' },
  srcText: { flex: 1, fontFamily: font.text, fontSize: 12.8, lineHeight: 18.6 },
  other: { marginTop: 12, marginHorizontal: 22, fontFamily: font.medium, fontSize: 14.4, lineHeight: 20.9 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 8, paddingHorizontal: 18, paddingBottom: 4 },
  chip: { height: 36, paddingHorizontal: 15, borderRadius: 18, justifyContent: 'center' },
  chipText: { fontFamily: font.medium, fontSize: 14.7 },
  chipInput: { minWidth: 170, borderWidth: 2, paddingVertical: 0, fontFamily: font.medium, fontSize: 14.7 },
  error: { fontFamily: font.text, fontSize: 15, lineHeight: 21, marginTop: 14, marginHorizontal: 22 },
  dark: { backgroundColor: '#14121f' },
  shootBar: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  shootRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingBottom: 26 },
  shootCancel: { width: 90, height: 48, justifyContent: 'center' },
  shootCancelText: { color: '#fff', fontFamily: font.bold, fontSize: 16 },
  shutter: { width: 76, height: 76, borderRadius: 38, borderWidth: 6, backgroundColor: '#fff' },
  shootError: { color: '#fff', fontFamily: font.medium, fontSize: 15, textAlign: 'center', marginBottom: 12, paddingHorizontal: 24 },
})
