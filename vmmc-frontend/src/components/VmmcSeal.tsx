export default function VmmcSeal({ size = 40, className }: { size?: number | string; className?: string }) {
  return (
    <img
      src="/vmmc_logo.webp"
      alt="VMMC Seal"
      className={className}
      style={{ width: size, height: size, objectFit: 'contain', flexShrink: 0 }}
    />
  )
}
