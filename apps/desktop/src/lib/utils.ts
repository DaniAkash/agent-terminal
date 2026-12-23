import { type ClassValue, clsx } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// The type scale and elevations in index.css are names tailwind-merge has
// never heard of; unregistered, it files `text-caption` under colours and
// drops whichever colour class shares the element.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: [
        'caption',
        'label',
        'body',
        'title',
        'display',
        'mono-label',
        'mono-caption',
      ],
      shadow: ['popover', 'dialog'],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
