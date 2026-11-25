"use client"

import type { ReactNode } from "react"
import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CheckIcon, InfoIcon, TriangleAlertIcon, XIcon, Loader2Icon } from "lucide-react"

/**
 * A small raised tile (like an app icon): light top edge, soft gradient, drop shadow. Neutral silver in both
 * themes; only the glyph carries the status colour.
 */
function Icon3D({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={
        "flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-gradient-to-b from-white to-zinc-200 " +
        "shadow-[inset_0_1px_0_rgba(255,255,255,.9),inset_0_-1px_1px_rgba(0,0,0,.12),0_1px_2px_rgba(0,0,0,.25),0_3px_8px_-2px_rgba(0,0,0,.25)] " +
        "dark:from-zinc-500 dark:to-zinc-700 dark:shadow-[inset_0_1px_0_rgba(255,255,255,.25),inset_0_-1px_1px_rgba(0,0,0,.4),0_1px_2px_rgba(0,0,0,.5),0_3px_8px_-2px_rgba(0,0,0,.6)] " +
        "[&_svg]:size-[18px] [&_svg]:drop-shadow-[0_1px_0_rgba(255,255,255,.6)] dark:[&_svg]:drop-shadow-[0_1px_0_rgba(0,0,0,.5)] " +
        (className ?? "")
      }
      aria-hidden
    >
      {children}
    </span>
  )
}

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      closeButton
      icons={{
        success: <Icon3D className="text-emerald-600 dark:text-emerald-300"><CheckIcon strokeWidth={2.75} /></Icon3D>,
        info: <Icon3D className="text-zinc-700 dark:text-zinc-100"><InfoIcon strokeWidth={2.25} /></Icon3D>,
        warning: <Icon3D className="text-amber-600 dark:text-amber-300"><TriangleAlertIcon strokeWidth={2.25} /></Icon3D>,
        error: <Icon3D className="text-red-600 dark:text-red-300"><XIcon strokeWidth={2.75} /></Icon3D>,
        loading: <Icon3D className="text-zinc-600 dark:text-zinc-200"><Loader2Icon className="animate-spin motion-reduce:animate-none" /></Icon3D>,
        close: <XIcon />,
      }}
      style={{ "--normal-bg": "var(--popover)", "--normal-text": "var(--popover-foreground)", "--normal-border": "var(--border)" } as React.CSSProperties}
      toastOptions={{
        unstyled: true,
        classNames: {
          // Icon, then title + description; the action wraps onto its own line under the text (like the reference).
          toast:
            "cn-toast relative flex w-[356px] flex-wrap items-start gap-x-3 gap-y-3 rounded-2xl border border-black/5 bg-popover/95 p-3.5 pr-10 " +
            "text-popover-foreground shadow-[0_16px_40px_-12px_rgba(0,0,0,.3),0_2px_6px_rgba(0,0,0,.08)] backdrop-blur-xl dark:border-white/10",
          icon: "shrink-0",
          content: "min-w-0 flex-1 pt-px",
          title: "text-sm leading-5 font-semibold",
          description: "mt-0.5 text-sm leading-5 text-muted-foreground!", // ! beats sonner's own colour for its theme
          actionButton:
            "ml-12 h-8 rounded-lg border border-border bg-background/70 px-3 text-sm font-medium shadow-xs " +
            "transition-[background-color] duration-150 hover:bg-accent motion-reduce:transition-none",
          cancelButton: "h-8 rounded-lg px-3 text-sm font-medium text-muted-foreground hover:text-foreground",
          // sonner styles its close button itself (a round chip on the corner): override that.
          closeButton:
            "absolute! top-3! right-3! left-auto! size-6! transform-none! rounded-md! border-0! bg-transparent! p-1 text-muted-foreground! " +
            "transition-[background-color,color] duration-150 hover:bg-accent! hover:text-foreground! motion-reduce:transition-none [&_svg]:size-4",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
