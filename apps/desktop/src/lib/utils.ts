import { type ClassValue, clsx } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// The type scale in index.css adds font sizes tailwind-merge has never heard
// of; unregistered, it files `text-caption` under colours and drops
// whichever colour class shares the element.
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
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
