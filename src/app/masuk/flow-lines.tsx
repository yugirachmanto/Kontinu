/** Dua garis bersambung yang terus tergambar dan terhapus: hiasan halaman masuk. */
export function FlowLines({ className }: { className: string }) {
  return (
    <svg className={`flow-lines ${className}`} viewBox="0 0 600 800" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <path
        pathLength={1}
        d="M-40 640 C 80 560, 140 700, 240 620 S 360 420, 300 360 S 140 380, 190 470 S 420 520, 470 400 S 420 180, 520 140 S 680 220, 640 80"
      />
      <path
        className="echo"
        pathLength={1}
        d="M-40 690 C 90 600, 170 760, 280 660 S 400 460, 340 400 S 180 420, 230 510 S 460 560, 510 440 S 460 220, 560 180 S 720 260, 680 120"
      />
    </svg>
  )
}
