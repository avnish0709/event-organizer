import type { VenuePhoto } from '../types'

export function VenuePhotoCredit({ photo }: { photo: VenuePhoto }) {
  return (
    <a
      className="text-[10px] font-medium text-ink-subtle underline decoration-brand-border underline-offset-2 transition-colors hover:text-brand-navy"
      href={photo.sourceUrl}
      rel="noreferrer"
      target="_blank"
      title={`Photo by ${photo.author}, licensed ${photo.license}`}
    >
      Photo: {photo.author} · {photo.license}
    </a>
  )
}
