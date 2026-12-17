/**
 * Stall (Tahap K1): tempat CO dicetak di dalam satu outlet. Satu kiriman ke dapur menjadi satu
 * tiket per stall yang punya item. Stall hanya tempat cetak; tidak ada laporan per stall.
 */

/** Item yang dicetak di satu stall. key: id stall, atau '' untuk item tanpa stall (tiket lama). */
export interface StationGroup<L> {
  key: string
  name: string | null
  lines: L[]
}

/** Kelompokkan item per stall, urut kemunculan pertama. */
export function stationGroups<L extends { station_id?: string | null; station_name?: string | null }>(lines: readonly L[]): StationGroup<L>[] {
  const out = new Map<string, StationGroup<L>>()
  for (const l of lines) {
    const key = l.station_id ?? ''
    const group = out.get(key) ?? { key, name: l.station_name ?? null, lines: [] }
    group.lines.push(l)
    out.set(key, group)
  }
  return [...out.values()]
}

/** Judul tiket: nama stall, atau TIKET DAPUR untuk tiket tanpa stall. */
export const ticketTitle = (station: string | null | undefined) => (station ? station.toUpperCase() : 'TIKET DAPUR')

/** Nama stall untuk layar; tiket tanpa stall disebut Dapur. */
export const stationLabel = (station: string | null | undefined) => station || 'Dapur'

interface StationRow {
  id: string
  name: string
}

/**
 * Stall satu menu di satu outlet, sama dengan aturan server (app.item_station): pengecualian menu,
 * kalau tidak ada stall kategori, kalau tidak ada stall aktif pertama. stations: stall aktif, urut.
 */
export function resolveStation(
  stations: readonly StationRow[],
  categoryStation: ReadonlyMap<string, string>,
  item: { category_id: string; station_id?: string | null },
): StationRow | undefined {
  const active = new Map(stations.map(s => [s.id, s]))
  return (item.station_id ? active.get(item.station_id) : undefined) ?? active.get(categoryStation.get(item.category_id) ?? '') ?? stations[0]
}
