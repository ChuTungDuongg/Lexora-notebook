"use client";

import * as React from "react";
import * as Primitive from "@radix-ui/react-dropdown-menu";
import { cn } from "@/lib/utils";

// shadcn/ui composition with Radix focus management, arrow keys and Escape.
export const DropdownMenu = Primitive.Root;
export const DropdownMenuTrigger = Primitive.Trigger;
export function DropdownMenuContent({
  className,
  sideOffset = 6,
  ...props
}: React.ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Content
        sideOffset={sideOffset}
        className={cn(
          "z-[80] min-w-48 overflow-hidden rounded-lg border border-border bg-surface p-1 text-sm text-ink shadow-lg",
          className,
        )}
        {...props}
      />
    </Primitive.Portal>
  );
}
export function DropdownMenuItem({
  className,
  ...props
}: React.ComponentProps<typeof Primitive.Item>) {
  return (
    <Primitive.Item
      className={cn(
        "relative flex cursor-default select-none items-center gap-2 rounded-md px-3 py-2.5 text-sm outline-none focus:bg-primary-soft focus:text-primary data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
export function DropdownMenuLabel({
  className,
  ...props
}: React.ComponentProps<typeof Primitive.Label>) {
  return (
    <Primitive.Label
      className={cn(
        "px-3 py-2 text-xs font-semibold text-ink-muted",
        className,
      )}
      {...props}
    />
  );
}
export function DropdownMenuSeparator(
  props: React.ComponentProps<typeof Primitive.Separator>,
) {
  return (
    <Primitive.Separator className="-mx-1 my-1 h-px bg-border" {...props} />
  );
}
