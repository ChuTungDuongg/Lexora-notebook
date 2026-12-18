"use client";
import { ReactNode } from "react";
import {
  LogOut,
  Library,
  Settings,
  Download,
  ShieldCheck,
  LayoutDashboard,
  Users,
  KeyRound,
  Cpu,
  Layers,
  ScrollText,
  type LucideIcon,
} from "lucide-react";
import { Avatar, Button, Header, Sidebar } from "@/components/ui";
import { AuthMeResponse } from "@/lib/api";
import { LanguageToggle, useLocale } from "@/lib/i18n";
import { ThemeToggle } from "@/lib/theme";
import "./workspaces.css";

const ICON_BY_ITEM: Record<string, LucideIcon> = {
  "Thư viện": Library,
  "Tài khoản": Settings,
  "Lexora Desktop": Download,
  "Tổng quan": LayoutDashboard,
  "Người dùng": Users,
  "Nhân viên và quyền": KeyRound,
  "Mô hình AI": Cpu,
  "Gói và hạn mức": Layers,
  "Phiên bản Desktop": Download,
  "Nhật ký kiểm toán": ScrollText,
  "Công việc được giao": ShieldCheck,
};

export function WorkspaceShell({
  title,
  session,
  items,
  selected,
  onSelect,
  logout,
  children,
}: {
  title: string;
  session: AuthMeResponse;
  items: string[];
  selected: string;
  onSelect: (v: string) => void;
  logout: () => Promise<void>;
  children: ReactNode;
}) {
  const { locale } = useLocale();
  return (
    <div className="lx-shell">
      <Sidebar>
        {items.map((item) => {
          const Icon = ICON_BY_ITEM[item] || ShieldCheck;
          return (
            <button
              key={item}
              aria-current={selected === item ? "page" : undefined}
              onClick={() => onSelect(item)}
            >
              <Icon size={18} aria-hidden="true" />
              {item}
            </button>
          );
        })}
      </Sidebar>
      <main className="lx-main">
        <Header title={title}>
          <ThemeToggle />
          <LanguageToggle compact />
          <Avatar name={session.user.display_name} />
          <span>{session.user.display_name}</span>
          <Button
            variant="secondary"
            style={{ minWidth: 126 }}
            onClick={() => void logout()}
          >
            <LogOut size={16} aria-hidden="true" />
            {locale === "vi" ? "Đăng xuất" : "Sign out"}
          </Button>
        </Header>
        {children}
      </main>
    </div>
  );
}
