<script lang="ts">
let {
  light,
  dark,
  alt,
  width,
  height,
  priority = false,
  class: className = '',
}: {
  light: string
  dark: string
  alt: string
  width: number
  height: number
  priority?: boolean
  class?: string
} = $props()
</script>
<img
  src={light}
  {alt}
  {width}
  {height}
  loading={priority ? 'eager' : 'lazy'}
  fetchpriority={priority ? 'high' : undefined}
  decoding="async"
  class={`h-auto w-full dark:hidden ${className}`}
>
<img
  src={dark}
  {alt}
  {width}
  {height}
  loading={priority ? 'eager' : 'lazy'}
  decoding="async"
  class={`hidden h-auto w-full dark:block ${className}`}
>
