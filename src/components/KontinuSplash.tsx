'use client';

/**
 * Kontinu POS · splash screen animasi (logo arah B: cincin 16 modul + node hijau).
 *
 * Pakai:
 *   const [ready, setReady] = useState(false);
 *   const [splash, setSplash] = useState(true);
 *   // setReady(true) setelah sesi, outlet, dan menu selesai dimuat
 *   {splash && <KontinuSplash ready={ready} onDone={() => setSplash(false)} />}
 *
 * Splash tampil minimal `minDuration` (intro 2,2 dtk). Bila aplikasi belum siap,
 * tiga piksel muat tampil sampai `ready` bernilai true, lalu splash memudar
 * dalam 0,34 dtk dan `onDone` dipanggil.
 *
 * Font: Plus Jakarta Sans dan JetBrains Mono (lewat next/font atau <link>).
 * Wordmark sudah berupa outline, jadi logo tidak bergantung pada font.
 */

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import './kontinu-splash.css'; // App Router: boleh di sini. Pages Router: impor di _app.tsx.

type Props = {
  /** true bila aplikasi sudah siap dipakai. Default true (splash tutup setelah intro). */
  ready?: boolean;
  /** Dipanggil setelah splash selesai memudar; lepas komponen di sini. */
  onDone?: () => void;
  /** 'auto' mengikuti tema perangkat. */
  theme?: 'light' | 'dark' | 'auto';
  /** Label produk di samping tagline. */
  label?: string;
  /** Opsional: baris kecil di samping label, mis. nama klien. Tidak tampil bila kosong. */
  tagline?: string;
  /** Teks kecil di kiri bawah, mis. "v1.4.0". */
  version?: string;
  /** Paksa tanpa gerakan (mis. perangkat kasir yang lambat). */
  still?: boolean;
  /** Lama minimum splash dalam ms. */
  minDuration?: number;
};

/** Modul cincin dalam urutan putaran: mulai di sebelah node, berlawanan arah jarum jam. */
const RING: Array<[number, number]> = [
  [42, 0], [28, 0], [14, 0], [0, 0],
  [0, 14], [0, 28], [0, 42], [0, 56],
  [14, 56], [28, 56], [42, 56], [56, 56],
  [56, 42], [56, 28], [56, 14],
];

const WORDMARK = 'M94.62 65.79V2.21H107.22V42.95L102.52 41.43L122.76 19.93H138.3L121.67 38.41L138.22 65.79H123.94L110.08 42.53L117.38 40.68L103.36 55.97L107.22 48.66V65.79Z M165.77 66.8Q158.96 66.8 153.38 63.69Q147.79 60.59 144.47 55.17Q141.16 49.75 141.16 42.86Q141.16 35.89 144.47 30.51Q147.79 25.14 153.38 22.03Q158.96 18.92 165.77 18.92Q172.57 18.92 178.12 22.03Q183.66 25.14 186.98 30.51Q190.3 35.89 190.3 42.86Q190.3 49.75 186.98 55.17Q183.66 60.59 178.12 63.69Q172.57 66.8 165.77 66.8ZM165.77 55.46Q169.21 55.46 171.77 53.87Q174.34 52.27 175.81 49.41Q177.28 46.56 177.28 42.86Q177.28 39.17 175.81 36.35Q174.34 33.54 171.77 31.9Q169.21 30.26 165.77 30.26Q162.32 30.26 159.72 31.9Q157.12 33.54 155.65 36.35Q154.18 39.17 154.18 42.86Q154.18 46.56 155.65 49.41Q157.12 52.27 159.72 53.87Q162.32 55.46 165.77 55.46Z M196.85 65.79V19.93H208.61V29L207.94 26.99Q209.53 22.87 213.1 20.9Q216.67 18.92 221.46 18.92Q226.67 18.92 230.57 21.11Q234.48 23.29 236.66 27.2Q238.85 31.1 238.85 36.31V65.79H226.25V39Q226.25 36.31 225.2 34.38Q224.15 32.45 222.26 31.35Q220.37 30.26 217.85 30.26Q215.41 30.26 213.48 31.35Q211.55 32.45 210.5 34.38Q209.45 36.31 209.45 39V65.79Z M268.42 66.3Q260.1 66.3 255.52 61.8Q250.94 57.31 250.94 49.25V30.85H243.22V19.93H243.64Q247.16 19.93 249.05 18.17Q250.94 16.4 250.94 12.87V9.51H263.54V19.93H274.3V30.85H263.54V48.41Q263.54 50.76 264.38 52.31Q265.22 53.87 266.99 54.62Q268.75 55.38 271.36 55.38Q271.94 55.38 272.7 55.29Q273.46 55.21 274.3 55.13V65.79Q273.04 65.96 271.44 66.13Q269.84 66.3 268.42 66.3Z M280.85 65.79V19.93H293.45V65.79ZM280.85 15.81V3.21H293.45V15.81Z M301.85 65.79V19.93H313.61V29L312.94 26.99Q314.53 22.87 318.1 20.9Q321.67 18.92 326.46 18.92Q331.67 18.92 335.57 21.11Q339.48 23.29 341.66 27.2Q343.85 31.1 343.85 36.31V65.79H331.25V39Q331.25 36.31 330.2 34.38Q329.15 32.45 327.26 31.35Q325.37 30.26 322.85 30.26Q320.41 30.26 318.48 31.35Q316.55 32.45 315.5 34.38Q314.45 36.31 314.45 39V65.79Z M367.79 66.8Q362.24 66.8 358.34 64.41Q354.43 62.01 352.42 57.73Q350.4 53.45 350.4 47.73V19.93H363V46.73Q363 49.33 364.05 51.3Q365.1 53.28 367.03 54.37Q368.96 55.46 371.4 55.46Q373.92 55.46 375.81 54.37Q377.7 53.28 378.75 51.3Q379.8 49.33 379.8 46.73V19.93H392.4V65.79H380.64V56.72L381.31 58.74Q379.72 62.85 376.15 64.83Q372.58 66.8 367.79 66.8Z';

const STEPS = [0, 1, 2, 3, 4];

export default function KontinuSplash({
  ready = true,
  onDone,
  theme = 'auto',
  label = 'POS',
  tagline,
  version,
  still = false,
  minDuration = 2200,
}: Props) {
  const [introDone, setIntroDone] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const onDoneRef = useRef(onDone);

  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const reduce = still || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = window.setTimeout(() => setIntroDone(true), reduce ? 500 : minDuration);
    return () => window.clearTimeout(t);
  }, [still, minDuration]);

  useEffect(() => {
    if (!introDone || !ready) return;
    setLeaving(true);
    const t = window.setTimeout(() => onDoneRef.current?.(), 360);
    return () => window.clearTimeout(t);
  }, [introDone, ready]);

  return (
    <div
      className="ks"
      data-theme={theme}
      data-state={leaving ? 'leaving' : 'playing'}
      data-motion={still ? 'reduce' : undefined}
      role="status"
      aria-live="polite"
      aria-busy={!leaving}
    >
      <span className="ks-sr">Memuat Kontinu {label}</span>

      <svg className="ks-steps" viewBox="0 0 68 68" aria-hidden="true">
        {STEPS.map((c) => (
          <g key={c} style={{ '--c': c } as CSSProperties}>
            {Array.from({ length: c + 1 }, (_, r) => (
              <rect
                key={r}
                className={r === c ? 'top' : undefined}
                x={c * 14}
                y={56 - r * 14}
                width={12}
                height={12}
                opacity={0.07 + 0.93 * ((c + r) / 8)}
              />
            ))}
          </g>
        ))}
      </svg>

      <div className="ks-center" aria-hidden="true">
        <div className="ks-lockup">
          <svg className="ks-mark" viewBox="0 0 68 68">
            {RING.map(([x, y], i) => (
              <rect
                key={i}
                className="ks-m"
                x={x}
                y={y}
                width={12}
                height={12}
                style={{ '--i': i } as CSSProperties}
              />
            ))}
            <rect className="ks-ripple" x={56} y={0} width={12} height={12} />
            <rect className="ks-node" x={56} y={0} width={12} height={12} />
          </svg>
          <div className="ks-word">
            <svg viewBox="94 0 299 74">
              <path d={WORDMARK} />
            </svg>
          </div>
        </div>

        <div className="ks-meta">
          <span className="ks-tag">{label}</span>
          {tagline ? <span className="ks-tagline">{tagline}</span> : null}
        </div>

        <div className="ks-load">
          {[0, 1, 2].map((d) => (
            <i key={d} style={{ '--d': `${d * 0.35}s` } as CSSProperties} />
          ))}
        </div>
      </div>

      {version ? <span className="ks-foot">{version}</span> : null}
    </div>
  );
}
