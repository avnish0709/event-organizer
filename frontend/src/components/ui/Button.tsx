import type { ButtonHTMLAttributes, ReactNode } from 'react'

type ButtonVariant = 'primary' | 'accent' | 'secondary'

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-brand-navy text-brand-cream hover:-translate-y-0.5 hover:bg-brand-navy/95',
  accent: 'bg-brand-coral text-brand-navy hover:-translate-y-0.5 hover:brightness-[0.98]',
  secondary: 'border border-brand-border bg-brand-white text-brand-navy hover:border-brand-navy/30',
}

export function Button({
  children,
  className = '',
  variant = 'primary',
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; children: ReactNode }) {
  return <button className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-bold transition focus-visible:outline disabled:cursor-not-allowed disabled:opacity-40 ${variants[variant]} ${className}`} type={type} {...props}>{children}</button>
}
