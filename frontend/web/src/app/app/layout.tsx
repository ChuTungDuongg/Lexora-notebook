"use client";

import type { ReactNode } from "react";
import { ChatProvider } from "@/components/chat/ChatProvider";

export default function AppSectionLayout({
  children,
}: {
  children: ReactNode;
}) {
  return <ChatProvider>{children}</ChatProvider>;
}
