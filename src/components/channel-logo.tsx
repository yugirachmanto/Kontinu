import { isChannelLogo } from '@/lib/channels'

/** Logo kanal bawaan, atau huruf awal untuk kanal buatan sendiri. */
export function ChannelLogo({ logo, name, size = 32 }: { logo: string | null; name: string; size?: number }) {
  if (isChannelLogo(logo)) {
    // eslint-disable-next-line @next/next/no-img-element -- ikon kecil statis dari /public
    return <img src={`/kanal/${logo}.png`} alt="" width={size} height={size} className="shrink-0 rounded-md" />
  }
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className="grid shrink-0 place-items-center rounded-md bg-surface-300 text-sm font-bold text-ink-muted"
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  )
}
